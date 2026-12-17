// 统一日线刷新协调器：手动按钮、启动检查、窗口激活与内部调用共用。
// 单飞行任务：同一来源同一时刻最多一个扫描任务，重复触发复用（joined=true）。
// 流程：扫描目录与日线（稳定读取）→ 目录扫描（只读）→ 权息扫描（只读）→ 发布屏障 →
// 单事务整批提交（目录＋权息＋文件快照＋成功日志＋批次标识）；任一步失败任务置 failed
// （中文可行动原因），上一份完整批次原样保留。目录扫描不完整（failures 非空）同样整批失败。
// 迟到写入屏障：看门狗超时或任务被结束后，任何迟到的异步步骤都不得再写库；新任务可安全开始。
// 任务状态只在内存，服务重启自然回到 idle，绝不从库里恢复出 running。

import { randomUUID } from 'node:crypto'
import { dirname, join, relative } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { AppConfig } from '../config.js'
import { applyCatalogChanges, scanCatalogChanges, type CatalogChanges } from '../tdx/catalog.js'
import { applyAdjustmentChanges, scanAdjustmentChanges, type AdjustmentChanges } from '../tdx/adjustment-cache.js'
import { OFFICIAL_SSE_2026_BUNDLE, type CalendarBundle } from './calendar.js'
import { assessFreshness, COMPLETENESS_NOTE, type FreshnessResult } from './freshness.js'
import { HistoryStore, mergeScanBaselineWithFingerprints } from './history/store.js'
import { selectSource } from './selection.js'
import { createTdxSource, probeTdxDayDirectories } from './tdxSource.js'
import { appendFailureLog, applyScanResult, loadRefreshLog, loadScanBaseline, publishBatchVersion, type RefreshLogEntry, type RefreshOutcome } from './snapshot.js'
import type { DailySource, ScanOutcome } from './source.js'

/** 单次刷新任务的看门狗超时（毫秒） */
export const REFRESH_TIMEOUT_MS = 120_000

export type RefreshState = 'idle' | 'running' | 'unchanged' | 'updated' | 'failed'

export interface DataRefreshStart {
  taskId: string
  state: 'running'
  joined: boolean
}

export interface DataSourceInfoPayload {
  kind: 'tdx' | 'online' | 'none'
  name: string
  available: boolean
}

export interface DataStatusPayload {
  state: RefreshState
  needsUpdate: boolean
  /** 中文一句话，可直接展示 */
  reason: string
  source: DataSourceInfoPayload
  /** 隐私边界（SETUP-01）：开放端点只给可用性，不给本机绝对路径 */
  tdx: { available: boolean }
  online: { configured: boolean; provider: string | null }
  sourceMaxDate: string | null
  lastCheckedAt: string | null
  lastResult: {
    finishedAt: string
    outcome: RefreshOutcome
    added: number
    removed: number
    revised: number
    message: string
  } | null
  revisionWarning: string | null
  /**
   * 市场数据新鲜度（FRESH-01 纯模块，每次 getStatus 用注入时钟重算）：
   * current 才可显示绿色已最新；unknown 表示无法确认应收收盘日；stale 表示落后。
   * needsUpdate 保留为兼容提示（最近工作日启发），界面不得再用它断言"已最新"。
   */
  freshness: FreshnessResult
  /** 注入日历的来源元信息；null＝未注入可信日历（freshness 必为 unknown） */
  calendar: {
    id: string
    from: string
    through: string
    sourceUrl: string
    version: string
  } | null
}

export interface CreateRefreshCoordinatorOptions {
  /** 目录整批落库后，通知搜索端作废发布前的缓存和在途扫描。 */
  onCatalogPublished?: () => void
  /** 测试可注入极短超时；默认 REFRESH_TIMEOUT_MS */
  timeoutMs?: number
  /** 测试注入：替换默认 TDX 来源（包装真实扫描、在扫描后变更夹具） */
  tdxSource?: DailySource
  /** 测试注入：发布屏障前最后一次 await，用于把看门狗超时插到目录/权息扫描之后 */
  beforePublish?: () => Promise<void>
  /** 测试注入时钟：getStatus 每次用它重算 freshness；默认取系统当前时间 */
  now?: () => Date
  /**
   * 交易日历捆绑：undefined＝内置上交所2026离线官方日历；null＝显式无日历
   * （freshness 保守 unknown）。生产不联网，日历来自 server/src/data/calendar.ts。
   */
  calendar?: CalendarBundle | null
  /**
   * 历史版本保护库（DATA-03）：undefined＝按 config.databasePath 派生（同目录 history-versions/；
   * 内存库无数据目录则禁用版本记录）；null＝显式禁用；传入实例＝测试注入。
   * 打开失败会使刷新任务失败（明确暴露，不静默放弃版本记录）。
   */
  historyStore?: HistoryStore | null
}

interface RunningTask { id: string }

/** E＝今天之前最近的工作日（跳过周六周日即可；节假日休市可能误报，由文案兜底）。 */
export function lastWeekdayBeforeToday(now: Date = new Date()): string {
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  do {
    cursor.setDate(cursor.getDate() - 1)
  } while (cursor.getDay() === 0 || cursor.getDay() === 6)
  const year = cursor.getFullYear()
  const month = `${cursor.getMonth() + 1}`.padStart(2, '0')
  const day = `${cursor.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createDataRefreshCoordinator(
  database: DatabaseSync,
  config: AppConfig,
  options: CreateRefreshCoordinatorOptions = {},
) {
  const timeoutMs = options.timeoutMs ?? REFRESH_TIMEOUT_MS
  // Getter, not the startup value: saving a new data directory in a hot-switch preview
  // must affect the next status query and refresh without rebuilding the coordinator.
  const tdxSource = options.tdxSource ?? createTdxSource(() => config.tdxRoot)
  const nowFn = options.now ?? (() => new Date())
  // undefined=内置官方2026离线日历；null=显式无日历（freshness 保守 unknown）
  const calendarBundle: CalendarBundle | null = options.calendar === undefined ? OFFICIAL_SSE_2026_BUNDLE : options.calendar
  let running: RunningTask | null = null
  let lastState: Exclude<RefreshState, 'running'> = 'idle'
  // 数据代际：热切换数据根后递增，旧根扫描的迟到写入与旧状态一并作废。
  let dataGeneration = 0
  // 切换数据根后、新任务成功发布前的状态保护：旧 refresh log 已不代表当前根。
  // 日线快照与成功日志同事务整批替换，所有路径来自同一根目录。启动只查一条，
  // 兼容旧库，不复制目录、不重扫磁盘，也不把 A 的截止日带到首扫中断的 B。
  function differentSavedMarket(): boolean {
    if (!config.desktopTdx && !config.tdxHotSwitch) return false
    const row = database.prepare('SELECT path FROM data_file_state LIMIT 1').get() as { path: string } | undefined
    if (!row) return false
    return !config.tdxRoot || relative(join(config.tdxRoot, 'vipdoc'), dirname(dirname(dirname(row.path)))) !== ''
  }
  let statusInvalidated = differentSavedMarket()
  // 换源后至首次成功之间，不能复用上个目录的日志，但要能解释本轮扫描失败。
  let firstScanError: RefreshLogEntry | null = null
  // SETUP-DRAIN-01：在途刷新任务完整生命周期（含 202 返回后的 watchdog/catch/finally 写库）
  // 的可观测 Promise；排空控制器据此等待真实完成。running 置 null 不等于任务结束。
  const inFlightTaskPromises = new Set<Promise<void>>()

  // DATA-03 历史版本保护库：惰性解析一次并缓存；undefined=未决定，null=显式禁用/内存库。
  let historyStore: HistoryStore | null | undefined = options.historyStore
  async function resolveHistoryStore(): Promise<HistoryStore | null> {
    if (historyStore !== undefined) return historyStore
    if (config.databasePath === ':memory:') {
      historyStore = null
      return null
    }
    try {
      historyStore = await HistoryStore.open(join(dirname(config.databasePath), 'history-versions'))
    } catch (error) {
      throw new Error(`历史版本保护存储无法初始化（${join(dirname(config.databasePath), 'history-versions')}）：${errorMessage(error)}。请检查数据目录磁盘与权限后重试`)
    }
    return historyStore
  }
  function complete(taskId: string, state: RefreshState, entry: RefreshLogEntry | null): void {
    if (running?.id !== taskId) return
    running = null
    if (entry && state !== 'running') {
      lastState = state as Exclude<RefreshState, 'running'>
      // 新数据根的首个完整批次成功后，状态才重新以当前根为准；失败则继续保护态。
      if (state !== 'failed') statusInvalidated = false
      firstScanError = statusInvalidated ? entry : null
    }
  }

  /** 热切换数据根：作废旧任务屏障、旧状态与在途结果，下一次状态查询不再读旧根日志。 */
  function invalidate(): void {
    dataGeneration++
    running = null
    lastState = 'idle'
    statusInvalidated = true
    firstScanError = null
  }

  function entryToLastResult(entry: RefreshLogEntry): NonNullable<DataStatusPayload['lastResult']> {
    return {
      finishedAt: entry.finishedAt,
      outcome: entry.outcome,
      added: entry.added,
      removed: entry.removed,
      revised: entry.revised,
      message: entry.message,
    }
  }

  async function runTask(taskId: string, source: DailySource): Promise<void> {
    let timedOut = false
    const runGeneration = dataGeneration
    // 迟到写入屏障：超时、任务已结束或数据根已热切换后，任何迟到步骤一律不得再写库。
    // 检查与整批事务之间没有任何 await（node:sqlite 同步执行），事件循环不会插入其他写入。
    const barrierOpen = (): boolean => !timedOut && running?.id === taskId && dataGeneration === runGeneration
    const watchdog = setTimeout(() => {
      // 热切换后旧任务已被作废：超时也不得再写失败日志，否则会盖掉新根的成功批次。
      if (running?.id !== taskId || dataGeneration !== runGeneration) return
      timedOut = true
      const entry: RefreshLogEntry = {
        finishedAt: new Date().toISOString(),
        outcome: 'failed',
        added: 0,
        removed: 0,
        revised: 0,
        sourceKind: source.kind,
        sourceMaxDate: null,
        message: `扫描超时（超过 ${Math.round(timeoutMs / 1000)} 秒），已保留原有数据与快照，请检查磁盘状态后重试`,
      }
      try {
        appendFailureLog(database, entry)
      } finally {
        complete(taskId, 'failed', entry)
      }
    }, timeoutMs)
    watchdog.unref()

    try {
      // DATA-03：保护库先行解析（失败＝任务失败，明确暴露，不在扫描完成后才放弃版本记录）
      const history = await resolveHistoryStore()
      // 扫描基线＝主库 data_file_state 叠加保护库内容指纹（sha256）；有指纹才做内容级差异分类
      const previous = history
        ? mergeScanBaselineWithFingerprints(loadScanBaseline(database), history.latestFingerprints())
        : loadScanBaseline(database)
      const outcome = await source.scan(previous)
      if (!barrierOpen()) return
      let catalogChanges: CatalogChanges | null = null
      let adjustmentChanges: AdjustmentChanges | null = null
      if (source.kind === 'tdx') {
        if (!config.tdxRoot) throw new Error('未检测到通达信数据目录，无法刷新股票目录与权息缓存')
        try {
          catalogChanges = await scanCatalogChanges(database, config.tdxRoot)
        } catch (error) {
          throw new Error(`刷新股票目录失败：${errorMessage(error)}。请检查通达信数据目录后重试`)
        }
        if (catalogChanges.failures.length > 0) {
          // 目录扫描不完整＝本批不可发布：整体按失败处理，保留上一份完整批次，绝不发布半批
          throw new Error(`刷新股票目录失败：${catalogChanges.failures.map(item => item.message).join('；')}。本次不发布任何变更，请检查磁盘状态后重试`)
        }
        if (!barrierOpen()) return
        try {
          adjustmentChanges = await scanAdjustmentChanges(database, config.tdxRoot)
        } catch (error) {
          throw new Error(`刷新权息缓存失败：无法读取 ${join(config.tdxRoot, 'T0002', 'hq_cache', 'gbbq')} —— ${errorMessage(error)}。请确认通达信已完成盘后数据下载后重试`)
        }
        if (!barrierOpen()) return
      }
      if (options.beforePublish) await options.beforePublish()
      if (!barrierOpen()) return

      const finishedAt = new Date().toISOString()
      const resultOutcome: RefreshOutcome = outcome.baseline || outcome.added > 0 || outcome.removed > 0 || outcome.revised > 0
        ? 'updated'
        : 'unchanged'
      const entry: RefreshLogEntry = {
        finishedAt,
        outcome: resultOutcome,
        added: outcome.added,
        removed: outcome.removed,
        revised: outcome.revised,
        sourceKind: source.kind,
        sourceMaxDate: outcome.sourceMaxDate,
        message: describeOutcome(outcome),
      }
      // 发布屏障：目录、权息、文件快照、成功日志与批次标识在同一事务内一次性生效；
      // 任一环节失败整体回滚，上一份完整批次原样保留。
      const batchId = randomUUID()
      database.exec('BEGIN IMMEDIATE')
      try {
        if (catalogChanges) applyCatalogChanges(database, catalogChanges)
        if (adjustmentChanges) applyAdjustmentChanges(database, adjustmentChanges)
        applyScanResult(database, outcome, entry)
        publishBatchVersion(database, batchId)
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
      if (catalogChanges) options.onCatalogPublished?.()
      // DATA-03：主库整批提交成功后记录市场版本（迁移时首版即基线；内容指纹差异在保护库分层记账）。
      // 记录失败＝任务失败：行情已更新但版本未记账，下次扫描将以最近成功版本做内容校验（跨批可验），
      // 明确报错而非静默放弃。
      if (history) {
        try {
          history.recordMarketVersion({ batchId, finishedAt, outcome })
        } catch (error) {
          throw new Error(`历史版本记录失败：${errorMessage(error)}。行情数据已更新，但本批未记入历史版本基线；请检查磁盘与权限后重试，下次刷新将以最近成功版本重新校验并补记`)
        }
      }
      complete(taskId, resultOutcome, entry)
    } catch (error) {
      if (!barrierOpen()) return
      const entry: RefreshLogEntry = {
        finishedAt: new Date().toISOString(),
        outcome: 'failed',
        added: 0,
        removed: 0,
        revised: 0,
        sourceKind: source.kind,
        sourceMaxDate: null,
        message: `${errorMessage(error)}（已保留原有数据与快照，可重试）`,
      }
      try {
        appendFailureLog(database, entry)
      } finally {
        complete(taskId, 'failed', entry)
      }
    } finally {
      clearTimeout(watchdog)
    }
  }

  function describeOutcome(outcome: ScanOutcome): string {
    const until = outcome.sourceMaxDate ? `，数据截至 ${outcome.sourceMaxDate}` : ''
    if (outcome.baseline) return `已完成首次数据扫描并建立基线：共 ${outcome.totalStocks} 只股票${until}`
    if (outcome.added > 0 || outcome.removed > 0 || outcome.revised > 0) {
      return `更新完成：新增 ${outcome.added} 只、移除 ${outcome.removed} 只、疑似历史修订 ${outcome.revised} 只${until}`
    }
    return `检查完成：与上次快照一致，暂无新数据${until}`
  }

  async function start(): Promise<DataRefreshStart | null> {
    // 同步占位，防并发重复建任务；无可用来源时回滚占位并返回 null（由路由映射 409）
    if (running) return { taskId: running.id, state: 'running', joined: true }
    const taskId = randomUUID()
    running = { id: taskId }
    const startGeneration = dataGeneration
    const selection = await selectSource(tdxSource)
    // 选择来源期间可能发生热切换：不能用旧根来源启动任务。
    if (dataGeneration !== startGeneration || running?.id !== taskId) {
      if (running?.id === taskId) running = null
      return null
    }
    if (!selection.source) {
      running = null
      return null
    }
    const taskPromise: Promise<void> = runTask(taskId, selection.source)
    inFlightTaskPromises.add(taskPromise)
    void taskPromise.then(
      () => { inFlightTaskPromises.delete(taskPromise) },
      () => { inFlightTaskPromises.delete(taskPromise) },
    )
    return { taskId, state: 'running', joined: false }
  }

  async function getStatus(): Promise<DataStatusPayload> {
    const selection = await selectSource(tdxSource)
    // 切换数据根后旧日志属于上一份行情目录，不能继续驱动 lastResult/新鲜度。
    const log = statusInvalidated
      ? { last: firstScanError, lastSuccess: null }
      : loadRefreshLog(database)
    const { last, lastSuccess } = log
    const state: RefreshState = running ? 'running' : lastState
    const source: DataSourceInfoPayload = selection.source
      ? { kind: selection.source.kind, name: selection.source.name, available: true }
      : { kind: 'none', name: '无可用数据源', available: false }

    let needsUpdate: boolean
    let reason: string
    if (!selection.source) {
      needsUpdate = false
      reason = '未检测到可用数据源：通达信数据目录不可用，且未配置在线数据源'
    } else if (statusInvalidated) {
      needsUpdate = true
      reason = firstScanError?.message ?? '已切换数据目录，请更新日线以建立新的数据基线'
    } else if (lastSuccess?.sourceMaxDate == null) {
      needsUpdate = true
      reason = '尚未完成首次数据扫描，建议执行一次“更新日线”'
    } else {
      const expected = lastWeekdayBeforeToday()
      const sourceMaxDate = lastSuccess.sourceMaxDate
      if (sourceMaxDate < expected) {
        needsUpdate = true
        reason = `本地日线数据截至 ${sourceMaxDate}，落后于最近交易日 ${expected}，建议更新（若当日为节假日休市，属正常现象）`
      } else {
        needsUpdate = false
        reason = `当前数据已达到最新（截至 ${sourceMaxDate}）`
      }
    }

    const revisionWarning = lastSuccess && lastSuccess.revised > 0
      ? `检测到 ${lastSuccess.revised} 只股票历史日线疑似修订，已有训练按旧数据口径继续，建议核对`
      : null

    // 市场新鲜度：每次状态查询用注入时钟与官方离线日历重算（廉价GET即可跨15:00/跨日/跨休市重判）。
    // sourceMaxDate 是目录最大日，不证明每股完整；首次未扫描时 freshness 亦为 unknown。
    let freshness = assessFreshness({
      now: nowFn(),
      sourceMaxDate: lastSuccess?.sourceMaxDate ?? null,
      calendar: calendarBundle?.calendar,
    })
    if (statusInvalidated) {
      freshness = {
        ...freshness,
        reason: `已切换数据目录，尚未完成新的数据扫描，无法确认新鲜度。${COMPLETENESS_NOTE}。`,
      }
    }
    // 来源失效降级（有界结构探测，非全盘扫描）：配置了 TDX 来源且已有成功扫描时，
    // 只要当前 vipdoc 不可达（selection 退化为 none）或日线目录结构不可读，
    // 沿用上次扫描的结果宣称 current/stale 都会误导（来源失效≠市场数据过期，
    // 历史末日不能证明当前来源已验证），明确降级为"可读性未知"；
    // 目录恢复后探测通过即自动回到正常判定。
    if (config.tdxRoot && lastSuccess) {
      const structuredOk = await probeTdxDayDirectories(config.tdxRoot)
      if (!selection.tdxAvailable || !structuredOk) {
        freshness = {
          ...freshness,
          state: 'unknown',
          reason: `本地数据来源当前不可用或日线目录不可读（整个数据目录缺失、目录结构损坏或权限不足），数据可读性未知，无法确认新鲜度。${COMPLETENESS_NOTE}。`,
        }
      }
    }

    return {
      state,
      needsUpdate,
      reason,
      source,
      tdx: { available: selection.tdxAvailable },
      online: { configured: selection.onlineConfigured, provider: selection.onlineProvider },
      sourceMaxDate: lastSuccess?.sourceMaxDate ?? null,
      lastCheckedAt: last?.finishedAt ?? null,
      lastResult: last ? entryToLastResult(last) : null,
      revisionWarning,
      freshness,
      calendar: calendarBundle
        ? {
            id: calendarBundle.source.id,
            from: calendarBundle.source.from,
            through: calendarBundle.source.through,
            sourceUrl: calendarBundle.source.sourceUrl,
            version: calendarBundle.source.version,
          }
        : null,
    }
  }

  return {
    start,
    getStatus,
    async close() {
      await Promise.allSettled(inFlightTaskPromises)
      if (options.historyStore === undefined) historyStore?.close()
    },
    /** 数据根热切换：旧任务与新状态不得再发布。 */
    invalidate,
    /** 当前在途刷新任务的完整 Promise 快照（SETUP-DRAIN-01 排空观测用） */
    pendingTasks: (): readonly Promise<void>[] => [...inFlightTaskPromises],
  }
}

export type DataRefreshCoordinator = ReturnType<typeof createDataRefreshCoordinator>
