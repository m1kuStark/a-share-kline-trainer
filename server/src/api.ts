import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readDayFileRange, readLastDayDate, isDayDate, sliceDayRange } from './tdx/dayfile.js'
import { aggregateBars, type Timeframe } from './tdx/kline.js'
import type { AppConfig } from './config.js'
import { refreshStockCatalog } from './tdx/catalog.js'
import { loadAdjustmentEvents, refreshAdjustmentCache } from './tdx/adjustment-cache.js'
import { trainingLoadBars } from './train/engine.js'
import { applyForwardAdjustment } from './tdx/gbbq.js'
import { parseTdxSymbol } from './tdx/symbol.js'
import { buildStockSearchIndex, searchStockIndex, type StockSearchIndex } from './tdx/stock-search.js'
import { getActiveTraining } from './train/engine.js'
import { registerTrainingSettingsRoutes } from './settings/training.js'
import { registerTrainingFavoritesRoutes } from './settings/training-favorites.js'
// M5-01 集成接线（卡面"注册/App接线待集成"——模块头注明的集成人单写行）：
// 应用偏好与 TDX 路径设置端点注册进统一 registerApi，自动进入业务 admission 门闩（draining 503）
import { registerAppSettingsRoutes } from './settings/app.js'
import { registerShortcutSettingsRoutes } from './settings/shortcuts.js'
import { registerTdxPathSettingsRoutes } from './settings/tdx-path.js'
import { registerDataDirSettingsRoutes } from './settings/data-dir.js'
// M9-04A：公式库/校验/只读求值（agent 只读接口；不写训练/画单）
import { registerFormulaRoutes } from './formulas/api.js'
import { ensureRecordingNamespace } from './db.js'
import { DRAWINGS_BODY_LIMIT, readDrawings, writeDrawings } from './drawings.js'
import { createDataRefreshCoordinator } from './data/refresh.js'
import { registerFeedback, type FeedbackTarget } from './feedback.js'
import { registerRecordingContextRoutes } from './recording-context.js'
// M7-01 随机训练模式：POST /api/trainings/random＋隐藏层钩子（经统一注册进入 drain 门闩）
import { readWeekCursor } from './train/week.js'
import { registerRandomTrainingSupport, randomSessionOf, shiftDate } from './train/random-mode.js'
import {
  HttpError, TIERS, abandonTraining, advanceTraining, buildChartSpace, createTraining, retrainTraining,
  cancelOrder, equityCurveOf, ordersOf, placeOrder, previewTrainingRange, settleTraining, tradeTraining, trainingBars, trainingBarsBefore, trainingSnapshot,
} from './train/engine.js'
import { drawingPriceBasis } from './train/drawing-price-basis.js'
import { assertNoActiveTraining, historyList, historyReport, parseHistoryListQuery } from './train/history-report.js'
import { deleteSettledTrainings, parseHistoryDeleteIds } from './train/history-delete.js'
import { historyCollections, updateHistoryCollections } from './train/history-collections.js'
import { industryRankingsPayload, parseRankingsQuery, rangeRankingsPayload, rankingsPayload, stockRankingsPayload } from './train/rankings.js'
import { assertFormulaDataAccess, buildStockContext, standaloneIdentity, trainingFormulaContext } from './formulas/data.js'
import { FormulaStoreError } from './formulas/storage.js'
import { equityComparison } from './train/equity-comparison.js'
import { readTradeNote, readTradeNoteSeqs, writeTradeNote } from './train/trade-notes.js'
import { validateSetupRequest } from './setup/control-guard.js'
import { appendBounded, appendBoundedChunk, flushBoundedChunk, type BoundedOutput } from './tdx/process-clues.js'
import type { DrainGate } from './setup/drain-controller.js'
import { inspectTdxCandidate, type TdxCandidateCheck } from './tdx/inspect.js'
import { readSavedTdxChoice, saveTdxChoice, type SavedTdxChoice, type TdxRootSource } from './setup/saved-choice.js'
import { spawn } from 'node:child_process'

// ===== 受保护 setup 能力（SETUP-01 接线）=====
// 这些端点全部经 validateSetupRequest 防护（Host/Origin/Sec-Fetch-Site/控制令牌），
// 只服务本应用页面与本机助手；浏览器路径不要求令牌，助手路径要求逐字令牌。

const TRAINER_APP_ID = 'a-share-kline-trainer'
const ATTEMPT_FILE = 'setup-restart-attempt.json'
const RESTART_STATUS_FILE = 'setup-restart-status.json'
const SETUP_ROOT_MAX_LENGTH = 500
/** 原生目录选择框的有界等待：超时结束子进程并按 timeout 上报，不无限等待 */
const DIRECTORY_PICKER_TIMEOUT_MS = 300_000
let activeDirectoryPickerCancel: (() => void) | null = null

export interface DirectoryPickerResult {
  status: 'selected' | 'cancelled' | 'timeout' | 'denied' | 'unavailable' | 'not_applicable'
  /** 仅在 selected 时返回用户自己选择的目录；其余状态绝不携带路径 */
  path?: string
  reason?: string
}

/** Cancel a native picker before lifecycle drain so its request lease can release. */
export function cancelActiveDirectoryPicker(): void {
  activeDirectoryPickerCancel?.()
}

/** 受控本机桥：固定字面 PowerShell 脚本弹出 Windows 原生目录选择框。
 * 只接收选择动作，不拼接任何用户输入；输出有界、超时有限、失败分态。 */
export function defaultDirectoryPicker(): Promise<DirectoryPickerResult> {
  if (process.platform !== 'win32') {
    return Promise.resolve({ status: 'not_applicable' })
  }
  const script = [
    '$owner = [Win32]::GetForegroundWindow()',
    '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
    "$dialog.Description = '请选择通达信安装根目录（包含 vipdoc 与 T0002 文件夹的目录）'",
    '$dialog.ShowNewFolderButton = $false',
    'if ($owner -ne [IntPtr]::Zero) { [Win32]::SetForegroundWindow($owner) | Out-Null }',
    'if ($dialog.ShowDialog([HwndOwner]::new($owner)) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }',
  ].join('\n')
  const ownerTypes = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$formsAssembly = (Add-Type -AssemblyName System.Windows.Forms -PassThru)[0].Assembly.Location',
    "Add-Type @'",
    'using System;',
    'using System.Windows.Forms;',
    'using System.Runtime.InteropServices;',
    'public sealed class HwndOwner : IWin32Window { private readonly IntPtr handle; public IntPtr Handle { get { return handle; } } public HwndOwner(IntPtr handle) { this.handle = handle; } }',
    'public static class Win32 { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); }',
    "'@ -ReferencedAssemblies $formsAssembly",
  ].join('\n')
  const fullScript = `${ownerTypes}\n${script}`
  return new Promise(resolve => {
    let settled = false
    let timedOut = false
    const output: BoundedOutput = { stdout: '', stderr: '', byteTotal: 0, truncated: false }
    const deadline = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, DIRECTORY_PICKER_TIMEOUT_MS)
    const settle = (result: DirectoryPickerResult): void => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      if (activeDirectoryPickerCancel === cancel) activeDirectoryPickerCancel = null
      resolve(result)
    }
    const child = spawn('powershell', ['-NoProfile', '-STA', '-Command', fullScript], { windowsHide: true })
    const cancel = (): void => {
      if (settled) return
      timedOut = false
      child.kill('SIGTERM')
      settle({ status: 'cancelled', reason: '目录选择已因退出请求取消' })
    }
    activeDirectoryPickerCancel = cancel
    const boundedAppend = (target: 'stdout' | 'stderr', chunk: Buffer | string): void => {
      if (typeof chunk === 'string') appendBounded(output, target, chunk)
      else appendBoundedChunk(output, target, chunk)
      if (output.truncated) child.kill('SIGTERM')
    }
    child.stdout.on('data', chunk => boundedAppend('stdout', chunk))
    child.stderr.on('data', chunk => boundedAppend('stderr', chunk))
    child.on('error', error => {
      settle({ status: 'unavailable', reason: `目录选择组件启动失败：${error.message}` })
    })
    child.on('close', (exitCode, signal) => {
      flushBoundedChunk(output, 'stdout')
      flushBoundedChunk(output, 'stderr')
      if (output.truncated) {
        settle({ status: 'unavailable', reason: '目录选择输出超过有界上限，结果不完整' })
        return
      }
      if (timedOut) {
        settle({ status: 'timeout', reason: '目录选择框超时未返回（超过 5 分钟），已自动取消' })
        return
      }
      const detail = output.stderr.trim().slice(0, 200)
      if (exitCode !== 0) {
        const denied = /拒绝|denied|access/i.test(detail)
        settle({ status: denied ? 'denied' : 'unavailable', reason: detail || `目录选择未完成（exit ${exitCode ?? signal}）` })
        return
      }
      const selected = output.stdout.split(/\r?\n/).map(line => line.trim()).find(line => line.length > 0)
      if (!selected) {
        settle({ status: 'cancelled' })
        return
      }
      if (selected.length > SETUP_ROOT_MAX_LENGTH || (!selected.includes('\\') && !selected.includes('/'))) {
        settle({ status: 'unavailable', reason: '目录选择返回了意外内容，已忽略' })
        return
      }
      settle({ status: 'selected', path: selected })
    })
  })
}

/** 原子写小文件：同目录随机临时文件（wx）+ rename；失败保留旧目标（与 saved-choice 同口径）。 */
async function writeFileAtomic(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, content, { flag: 'wx', encoding: 'utf8' })
  await rename(temporary, path)
}

export interface RegisterApiOptions {
  feedback?: FeedbackTarget
  /** 受保护 setup 端点的可注入依赖（测试用合成 stub，生产缺省走真实查询） */
  setup?: {
    processQuery?: () => Promise<import('./tdx/process-clues.js').ProcessQueryResult>
    inspect?: (roots: readonly string[]) => Promise<import('./tdx/inspect.js').TdxCandidateCheck[]>
    /** 单目录复验（保存/检查端点用）；默认 inspectTdxCandidate */
    inspectOne?: (root: string) => Promise<import('./tdx/inspect.js').TdxCandidateCheck>
    /** 原生目录选择桥；默认 defaultDirectoryPicker */
    directoryPicker?: () => Promise<DirectoryPickerResult>
    cancelDirectoryPicker?: () => void
    /** apply 的可注入实现（测试用）；默认走启动器监管进程 */
    applyRestart?: (attempt: SetupRestartAttempt) => Promise<{ started: boolean }>
  }
  /** REL-LAUNCH-UX-01：页面"保存并退出"生命周期协议。controller/shutdown 与
   * /api/setup/control/* 共用同一冻结排空实现（index.ts 注入）；now 可注入时钟。 */
  lifecycle?: {
    controller: import('./setup/drain-controller.js').DrainController
    shutdown: () => void | Promise<void>
    now?: () => number
  }
  /** SETUP-DRAIN-01：业务接纳 gate。提供时全部 /api/ 业务路由（含 GET 隐式缓存写）
   * 在注册阶段统一包装：gate 关闭后新业务 503 SERVER_DRAINING；已接纳 handler 在其
   * Promise 真正完成前持有租约（客户端 abort 不提前放行）。/api/health、
   * /api/setup/control/* 与 /api/lifecycle/* 豁免；非 /api/ 路径（静态资源）不受
   * gate 影响。 */
  drain?: DrainGate
}

/** 受控重启交接文件（写入 dataDir，由启动器监管模式消费；不含控制令牌） */
export interface SetupRestartAttempt {
  version: 1
  appId: string
  attemptId: string
  createdAt: string
  old: {
    runId: string
    pid: number
    port: number
    databasePath: string
    origin: string
    dataDir: string
  }
  planned: {
    dataDir: string
    databasePath: string
    port: number
    origin: string
    tdxRoot: string
    source: 'explicit-env' | 'recalculate'
  }
  target: { runId: string; port: number; origin: string }
  /** 本次保存前的旧选择（可能为 null）；回滚时按它原样恢复或删除 */
  previousSavedChoice: SavedTdxChoice | null
  /** 旧生效来源（仅解释用；回滚恢复服务时参考） */
  oldEffective: { tdxRoot: string | null; source: TdxRootSource | null }
}

export async function registerApi(
  app: FastifyInstance,
  config: AppConfig,
  database: DatabaseSync,
  options: RegisterApiOptions = {},
): Promise<void> {
  const drainGate = options.drain ?? null
  const exemptFromGate = (url: string): boolean =>
    url === '/api/health' || url.startsWith('/api/setup/control/')
    || url.startsWith('/api/lifecycle/') || !url.startsWith('/api/')
  const restoreRouteDecorators = (() => {
    if (!drainGate) return () => {}
    const methods = ['get', 'post', 'put', 'delete'] as const
    const restores: Array<() => void> = []
    for (const method of methods) {
      const instance = app as unknown as Record<string, unknown>
      const original = instance[method]
      if (typeof original !== 'function') continue
      const bound = (original as (...args: unknown[]) => unknown).bind(app)
      const wrapper = (url: string, opts: unknown, handler?: unknown) => {
        const actualHandler = typeof opts === 'function' ? opts : handler
        const routeOptions = typeof opts === 'function' ? undefined : opts
        if (typeof actualHandler !== 'function' || exemptFromGate(url)) {
          return routeOptions === undefined
            ? bound(url, actualHandler)
            : bound(url, routeOptions, actualHandler)
        }
        const gated = async (request: unknown, reply: {
          code(statusCode: number): { send(payload: unknown): unknown }
        }) => {
          const admission = drainGate.admit()
          if (!admission.ok) {
            return reply.code(503).send({ error: 'SERVER_DRAINING' })
          }
          try {
            return await (actualHandler as (request: unknown, reply: unknown) => unknown)(request, reply)
          } finally {
            admission.release()
          }
        }
        return routeOptions === undefined
          ? bound(url, gated)
          : bound(url, routeOptions, gated)
      }
      instance[method] = wrapper
      restores.push(() => { instance[method] = original })
    }
    return () => { for (const restore of restores) restore() }
  })()
  if (config.desktopTdx === 'selectable') {
    // 目录复验、原子保存和建立训练快照都有异步窗口。只互斥这几条写操作，
    // 包括另行注册的随机开局和旧设置接口。只读查询和行情更新不必等待。
    const changes = new Set([
      'POST /api/setup/save-choice', 'PUT /api/settings/tdx-path',
      'POST /api/trainings', 'POST /api/trainings/random', 'POST /api/trainings/:id/retrain',
      'POST /api/trainings/random/:draftId/reroll', 'POST /api/trainings/random/:draftId/confirm',
    ])
    let busy = false
    app.addHook('onRoute', route => {
      if (!changes.has(`${route.method} ${route.url}`)) return
      const handler = route.handler
      route.handler = async function (request, reply) {
        if (busy) {
          return reply.code(409).send({ error: 'TDX_CHANGE_BUSY', message: '正在切换行情目录或创建训练，请稍后重试。' })
        }
        if (route.method === 'PUT' && getActiveTraining(database)) {
          return reply.code(409).send({ error: 'ACTIVE_TRAINING', message: '有进行中的训练，未更改通达信目录。请结束训练后再保存。' })
        }
        busy = true
        try { return await handler.call(this, request, reply) } finally { busy = false }
      }
    })
  }
  registerFeedback(app, options.feedback)
  await registerRecordingContextRoutes(app, config, database)
  // TRAIN-01：训练默认设置（费用/T+1）GET/PUT；经统一注册进入 drain 门闩
  registerTrainingSettingsRoutes(app, database)
  registerTrainingFavoritesRoutes(app, database)
  // M5-01 集成接线（模块头指定的注册行）：应用偏好 GET/PUT /api/settings/app 与
  // TDX 路径设置 GET/PUT/validate /api/settings/tdx-path（dataDir 与保存选择文件同目录）
  registerAppSettingsRoutes(app, database)
  registerShortcutSettingsRoutes(app, database)
  registerTdxPathSettingsRoutes(app, config, { dataDir: dirname(config.databasePath) })
  // V1.2.6：训练数据目录设置（写回启动器配置 dataDir，重启生效；独立运行 409）
  registerDataDirSettingsRoutes(app, config)
  // M9-04A：公式库 CRUD / validate / evaluate（只读公式与行情，不写训练）
  registerFormulaRoutes(app, config, database)
  // DATA-ARCH-01：录像归档目录只读信息（<dataDir>/recordings；写入走桌面 IPC 不经 HTTP）。
  // 供前端/设置页提示与校验；查询本身不创建目录。
  app.get('/api/settings/recordings-dir', async () => ({
    recordingsDir: join(dirname(config.databasePath), 'recordings'),
  }))
  // M7-01 随机训练模式：创建端点＋preHandler（请求侧去偏移）/onSend（响应侧遮蔽）钩子
  registerRandomTrainingSupport(app, database, config)
  let stockCache: Awaited<ReturnType<typeof refreshStockCatalog>>['stocks'] | null = null
  let stockRefresh: Promise<Awaited<ReturnType<typeof refreshStockCatalog>>> | null = null
  let adjustmentRefresh: Promise<Awaited<ReturnType<typeof refreshAdjustmentCache>>> | null = null
  // 搜索索引随目录引用一次构建（UI-03）：目录刷新整体替换引用后下一次查询才重建
  let searchIndexCache: { source: unknown; index: StockSearchIndex } | null = null
  // 数据根代际：热切换后递增，旧根的目录/权息扫描不得再提交或回填缓存。
  let dataGeneration = 0
  // R1 协调器必须早于 save-choice 注册：保存后的即时切换要在同一请求内作废旧任务与旧状态。
  function invalidateCatalog() {
    dataGeneration++
    stockCache = null
    searchIndexCache = null
  }
  const dataRefresh = createDataRefreshCoordinator(database, config, { onCatalogPublished: invalidateCatalog })
  app.addHook('onClose', () => dataRefresh.close())

  function searchIndexFor(stocks: NonNullable<typeof stockCache>): StockSearchIndex {
    if (!searchIndexCache || searchIndexCache.source !== stocks) {
      searchIndexCache = { source: stocks, index: buildStockSearchIndex(stocks) }
    }
    return searchIndexCache.index
  }

  async function getStocks(): Promise<Awaited<ReturnType<typeof refreshStockCatalog>>['stocks']> {
    if (!config.tdxRoot) return []
    // Catalog refresh scans every market file and is only needed on the first
    // request after startup, a directory change or a published refresh. Reusing the immutable
    // snapshot keeps successive typeahead requests in memory and lets the
    // already-built pinyin index serve them without disk I/O.
    for (;;) {
      if (!config.tdxRoot) return []
      if (stockCache) return stockCache
      const generation = dataGeneration
      const root = config.tdxRoot
      if (!stockRefresh) {
        stockRefresh = refreshStockCatalog(database, root, { beforeCommit: () => dataGeneration === generation })
          .then(result => {
            // 扫描跨过了热切换：旧根结果既不落库也不回填缓存，由循环以新根重试。
            if (dataGeneration === generation && !result.cancelled) stockCache = result.stocks
            return result
          })
          .finally(() => { stockRefresh = null })
      }
      const result = await stockRefresh
      if (result.cancelled || dataGeneration !== generation) continue
      return stockCache ?? result.stocks
    }
  }

  async function ensureAdjustmentCache() {
    for (;;) {
      if (!config.tdxRoot) return { refreshed: false, events: 0 }
      const generation = dataGeneration
      const root = config.tdxRoot
      if (!adjustmentRefresh) {
        adjustmentRefresh = refreshAdjustmentCache(database, root, { beforeCommit: () => dataGeneration === generation })
          .finally(() => { adjustmentRefresh = null })
      }
      const result = await adjustmentRefresh
      if (result.cancelled || dataGeneration !== generation) continue
      return result
    }
  }

  // 全局错误映射：业务错误（HttpError）与 Fastify 内建 4xx 都返回真实 message，
  // 否则前端只能看到默认的 "Bad Request"，丢失具体原因。
  // 训练历史快照缺失/损坏等失败：错误体除 error/code 外再下发持久事实（训练 id、代码、
  // 起始日、推进日、创建时间、快照 ID），前端据此展示「在册记录」并阻断行情派生操作。
  function failureBody(error: HttpError): Record<string, unknown> {
    return {
      error: error.message,
      ...(error.code ? { code: error.code } : {}),
      ...(error.facts ? { facts: error.facts } : {}),
    }
  }

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      // 携带业务错误码的失败（如 RANGE 预览/RANGE_PREVIEW_STALE）把 code 一并下发，前端据此分流
      return reply.code(error.statusCode).send(failureBody(error))
    }
    const statusCode = (error as { statusCode?: number }).statusCode
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send({ error: (error as Error).message || 'Bad Request' })
    }
    app.log.error(error)
    return reply.code(500).send({ error: '服务器内部错误' })
  })

  // ===== 受保护 setup 防护（SETUP-API-01 冻结合同的共享封装）=====
  // guard 先行，失败不调用任何诊断/文件操作；expectedHost 由配置监听地址构造，
  // 不从请求 Host 反推。响应绝不回显控制令牌。失败值由调用方以
  // `return reply.code(status).send({error})` 的冻结合同原型回写（不在本函数内
  // 发送），保证与 SETUP-API-01 冻结实现逐字同形。
  function setupGuardFailure(
    request: { host: string; headers: Record<string, unknown> },
  ): { statusCode: number; code: string } | null {
    const expectedHost = `${config.host}:${config.port}`
    const guard = validateSetupRequest({
      host: request.host,
      origin: request.headers.origin as string | undefined,
      // 这两个头是单值语义；Fastify 类型给 string|string[]，取首值并按 undefined 保留
      secFetchSite: Array.isArray(request.headers['sec-fetch-site'])
        ? (request.headers['sec-fetch-site'] as string[])[0]
        : request.headers['sec-fetch-site'] as string | undefined,
      controlToken: Array.isArray(request.headers['x-control-token'])
        ? (request.headers['x-control-token'] as string[])[0]
        : request.headers['x-control-token'] as string | undefined,
      expectedHost,
      expectedOrigin: `http://${expectedHost}`,
      expectedToken: config.controlToken ?? '',
    })
    if (guard.ok) return null
    return { statusCode: guard.statusCode, code: guard.code }
  }

  /** REL-LAUNCH-UX-01 lifecycle 端点共用 setup 请求守卫（判定复用 setupGuardFailure）：
   *  失败时守卫内回结构化拒绝并返回 false，调用方按 `if (!setupGuard(request, reply)) return reply` 原样返回。
   *  集成层修复：该定义在 SETUP-01 与 REL-LAUNCH-UX-01 两分支文本合并时丢失，致 lifecycle 端点 ReferenceError→500。 */
  function setupGuard(
    request: { host: string; headers: Record<string, unknown> },
    reply: { code(statusCode: number): { send(payload: unknown): unknown } },
  ): boolean {
    const failure = setupGuardFailure(request)
    if (!failure) return true
    reply.code(failure.statusCode).send({ error: failure.code })
    return false
  }

  /** 请求体目录字段校验：非空字符串、长度有界；失败返回 null（由调用方回 400） */
  function parseRootBody(body: unknown): string | null {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null
    const root = (body as Record<string, unknown>).root
    if (typeof root !== 'string') return null
    const trimmed = root.trim()
    if (!trimmed || trimmed.length > SETUP_ROOT_MAX_LENGTH) return null
    return trimmed
  }

  // 兼容旧客户端的候选端点。自动发现已关闭：首次连接必须由用户点击原生目录选择器，
  // 这里不查询进程、不扫描默认安装目录，只返回可行动的迁移提示。
  app.get('/api/setup/candidates', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    return {
      processStatus: 'disabled',
      processReason: '自动检测已关闭，请点击“连接通达信”并在资源管理器中选择安装目录',
      candidates: [],
    }
  })

  // 原生目录选择桥（SETUP-01）：固定字面脚本弹 Windows 原生目录选择框，只接收
  // 选择动作。取消是正常结果（不报错）；结果不做任何自动采用——用户必须经
  // /api/setup/inspect 看到检查结果并确认后才可能保存。
  app.post('/api/setup/select-directory', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    const picker = options.setup?.directoryPicker ?? defaultDirectoryPicker
    try {
      return await picker()
    } catch (error) {
      return { status: 'unavailable', reason: `目录选择组件调用失败：${error instanceof Error ? error.message : String(error)}` }
    }
  })

  // 检查用户通过选择器确认的单个目录：返回完整检查结果，不扫描附近目录、不猜测安装位置。
  app.post('/api/setup/inspect', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    const root = parseRootBody(request.body)
    if (root === null) {
      return reply.code(400).send({ error: 'root 必须是 1~500 字符的目录路径' })
    }
    const inspectOne = options.setup?.inspectOne ?? inspectTdxCandidate
    let check: TdxCandidateCheck
    try {
      check = await inspectOne(root)
    } catch {
      return reply.code(503).send({ error: 'SETUP_DIAGNOSTICS_UNAVAILABLE' })
    }
    return { check, suggestions: [] }
  })

  // 保存用户确认的目录（SETUP-SAVE-01 冻结模块）：保存前复验，原子写入 dataDir；
  // 失败保留旧选择并返回可行动错误。响应不含除用户自选目录以外的本机路径。
  const fixedTdx = config.desktopTdx === 'fixed' || config.tdxSource === 'env' || config.tdxSource === 'explicit-config'
  let lastSavedChoice: { root: string; previous: SavedTdxChoice | null } | null = null
  app.post('/api/setup/save-choice', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    const root = parseRootBody(request.body)
    if (root === null) {
      return reply.code(400).send({ error: 'root 必须是 1~500 字符的目录路径' })
    }
    if (!config.dataDir) {
      return reply.code(503).send({ error: 'SETUP_SAVE_UNAVAILABLE', message: '当前运行未配置数据目录，无法保存选择' })
    }
    // 桌面版下次启动也读取这个文件。不能先写入再声称「本局未切换」。
    if (config.desktopTdx === 'selectable' && getActiveTraining(database)) {
      return reply.code(409).send({ error: 'ACTIVE_TRAINING', message: '有进行中的训练，未更改通达信目录。请结束训练后再保存。' })
    }
    let previous: SavedTdxChoice | null
    try {
      previous = await readSavedTdxChoice(config.dataDir)
    } catch {
      previous = null
    }
    try {
      const saved = await saveTdxChoice(config.dataDir, root, options.setup?.inspectOne)
      lastSavedChoice = { root: saved.root, previous }
      // Electron 与预览共用切换屏障。当前局仍绑定原行情，不得在推进中换源。
      const applied = !fixedTdx && (config.desktopTdx === 'selectable' || !!config.tdxHotSwitch) && !getActiveTraining(database)
      if (applied) {
        config.tdxRoot = saved.root
        config.tdxSource = 'saved-choice'
        // 旧根的目录/权息扫描与刷新任务不能跨切换继续发布；已在途的 promise 由各自
        // beforeCommit/generation 屏障自行作废，保留槽位以免新请求取到半成品缓存。
        invalidateCatalog()
        dataRefresh.invalidate()
      }
      return {
        saved: true,
        root: saved.root,
        savedAt: saved.savedAt,
        apply: applied ? { available: false, reason: '已即时生效，无需重启' } : describeApplyAvailability(),
        ...(applied ? { applied: true } : {}),
      }
    } catch (error) {
      // saveTdxChoice 复验失败：旧文件原样保留，错误信息已含具体问题
      throw new HttpError(400, error instanceof Error ? error.message : '保存选择失败')
    }
  })

  /** 保存后能否在本会话内完成受控重启生效；不能时给出一句话原因 */
  function describeApplyAvailability(): { available: boolean; reason?: string } {
    if (fixedTdx) {
      return { available: false, reason: '当前行情目录来自环境变量/配置文件的显式指定，保存的选择不会覆盖它' }
    }
    if (config.desktopTdx === 'selectable') {
      return { available: false, reason: '有进行中的训练，本局继续使用原目录。结束训练后请在设置中再次保存，即可切换。' }
    }
    if (config.tdxHotSwitch) {
      // 隔离预览的 saved-choice 属于本次 runDir；重启换新 runDir 后不会自动继承，
      // 所以不能承诺“下次启动生效”，只承诺结束当前训练后再次保存即时生效。
      if (getActiveTraining(database)) {
        return { available: false, reason: '有进行中的训练，结束后再保存即可立即生效；重启预览不会保留这次选择' }
      }
      return { available: false, reason: '当前热切换运行方式未应用这次保存，请重新保存或重启后在设置中确认' }
    }
    if (!config.runId || !process.env.TRAINER_LAUNCHER_CJS) {
      return { available: false, reason: '当前为手动/开发运行方式，保存的目录不会自动采用；请在安装版或托管启动器中应用' }
    }
    if (getActiveTraining(database)) {
      return { available: false, reason: '有进行中的训练，结束后再切换数据目录' }
    }
    return { available: true }
  }

  // 受控重启受理（SETUP-01）：仅启动器托管的会话可用。受理后写入交接文件并拉起
  // 启动器监管模式（detached），由监管进程按 restart-plan 冻结状态机完成
  // 复验→排空→优雅退出→拉起新服务→健康确认（失败回滚）。202 只表示已受理。
  let restartAttemptActive: string | null = null
  app.post('/api/setup/apply', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    if (!config.runId) {
      return reply.code(503).send({ error: 'SETUP_RESTART_UNAVAILABLE', message: '当前为手动/开发运行方式，请重启开发服务使保存的目录生效' })
    }
    // 语义冲突先于能力缺失：显式覆盖/活动训练下任何重启都不被允许（409），
    // 之后才判断本会话是否具备自动重启能力（503）
    if (fixedTdx) {
      return reply.code(409).send({ error: 'SETUP_SOURCE_EXPLICIT', message: '当前行情目录来自环境变量/配置文件的显式指定，保存的选择不会生效' })
    }
    if (getActiveTraining(database)) {
      return reply.code(409).send({ error: 'ACTIVE_TRAINING', message: '有进行中的训练，结束后再切换数据目录' })
    }
    const launcherPath = process.env.TRAINER_LAUNCHER_CJS?.trim() || ''
    if (!launcherPath || !(await access(launcherPath).then(() => true, () => false)) || !config.dataDir) {
      return reply.code(503).send({ error: 'SETUP_RESTART_UNAVAILABLE', message: '当前运行方式不支持自动重启；保存的目录将在下次启动服务时生效' })
    }
    if (restartAttemptActive) {
      // 上一次受理若已到达终态（监管进程写 done），允许发起新的受理；仍在进行中则拒绝
      const previous = await readFile(join(config.dataDir, RESTART_STATUS_FILE), 'utf8')
        .then(raw => JSON.parse(raw) as Record<string, unknown>)
        .catch(() => null)
      if (previous && previous.attemptId === restartAttemptActive && previous.done !== true) {
        return reply.code(409).send({ error: 'CONTROL_BUSY', message: '已有一个重启流程在进行中' })
      }
      restartAttemptActive = null
    }
    const body = request.body as { attemptId?: unknown; root?: unknown }
    const attemptId = typeof body?.attemptId === 'string' && body.attemptId.trim() && body.attemptId.length <= 128
      ? body.attemptId.trim()
      : null
    const root = parseRootBody(body)
    if (attemptId === null || root === null) {
      return reply.code(400).send({ error: 'attemptId 与 root 必填（root 为 1~500 字符目录路径）' })
    }
    // 必须先保存过且磁盘上的选择与请求一致：apply 不隐式落盘
    const savedOnDisk = await readSavedTdxChoice(config.dataDir).catch(() => null)
    if (!lastSavedChoice || !savedOnDisk
      || lastSavedChoice.root.toLowerCase() !== root.trim().toLowerCase()
      || savedOnDisk.root.toLowerCase() !== root.trim().toLowerCase()) {
      return reply.code(409).send({ error: 'SETUP_SAVE_MISMATCH', message: '请先保存该目录，再执行生效' })
    }

    const port = config.port
    const origin = `http://127.0.0.1:${port}`
    const attempt: SetupRestartAttempt = {
      version: 1,
      appId: TRAINER_APP_ID,
      attemptId,
      createdAt: new Date().toISOString(),
      old: {
        runId: config.runId,
        pid: process.pid,
        port,
        databasePath: config.databasePath,
        origin,
        dataDir: config.dataDir,
      },
      planned: {
        dataDir: config.dataDir,
        databasePath: config.databasePath,
        port,
        origin,
        tdxRoot: savedOnDisk.root,
        source: 'explicit-env',
      },
      target: { runId: `run-${randomUUID()}`, port, origin },
      previousSavedChoice: lastSavedChoice.previous,
      oldEffective: { tdxRoot: config.tdxRoot, source: config.tdxSource },
    }
    const attemptPath = join(config.dataDir, ATTEMPT_FILE)
    const statusPath = join(config.dataDir, RESTART_STATUS_FILE)
    try {
      await writeFileAtomic(attemptPath, `${JSON.stringify(attempt, null, 2)}\n`)
      await writeFileAtomic(statusPath, `${JSON.stringify({
        version: 1, appId: TRAINER_APP_ID, attemptId,
        phase: 'preflight', stage: 'preflight', reason: '已受理重启请求，正在核对身份', updatedAt: new Date().toISOString(), done: false,
      }, null, 2)}\n`)
    } catch (error) {
      return reply.code(503).send({ error: 'SETUP_RESTART_UNAVAILABLE', message: `无法写入重启交接文件：${error instanceof Error ? error.message : String(error)}` })
    }
    const apply = options.setup?.applyRestart
      ? await options.setup.applyRestart(attempt)
      : await spawnRestartSupervisor(launcherPath, attemptPath)
    if (!apply.started) {
      restartAttemptActive = null
      return reply.code(503).send({ error: 'SETUP_RESTART_UNAVAILABLE', message: '无法启动重启监管进程，保存已生效但需手动重启训练器' })
    }
    restartAttemptActive = attemptId
    return reply.code(202).send({ phase: 'restart-initiated', attemptId, runId: config.runId })
  })

  /** 拉起 detached 监管进程（启动器 --setup-restart-attempt 模式）；env 原样继承
   * （含控制令牌，不落盘、不回显）；spawn 失败只影响本次受理，不抛出。 */
  function spawnRestartSupervisor(launcherPath: string, attemptPath: string): Promise<{ started: boolean }> {
    return new Promise(resolve => {
      let settled = false
      const finish = (started: boolean): void => {
        if (settled) return
        settled = true
        resolve({ started })
      }
      try {
        const child = spawn(process.execPath, [launcherPath, '--setup-restart-attempt', attemptPath], {
          detached: true,
          windowsHide: true,
          stdio: 'ignore',
          env: process.env,
        })
        child.once('error', () => finish(false))
        child.once('spawn', () => finish(true))
        child.unref()
      } catch {
        finish(false)
      }
    })
  }

  // 重启状态查询：读监管进程写入的状态文件（旧/新服务指向同一 dataDir，重启窗口
  // 前后都可读）。无文件时按 idle 报告；文件内容不含路径与令牌。
  app.get('/api/setup/restart-status', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    if (!config.dataDir) return { phase: 'idle', done: false }
    try {
      const raw = await readFile(join(config.dataDir, RESTART_STATUS_FILE), 'utf8')
      const value = JSON.parse(raw) as Record<string, unknown>
      if (!value || typeof value !== 'object') return { phase: 'idle', done: false }
      return {
        attemptId: typeof value.attemptId === 'string' ? value.attemptId : null,
        phase: typeof value.phase === 'string' ? value.phase : 'unknown',
        stage: typeof value.stage === 'string' ? value.stage : null,
        // 有界透出：状态原因面向进度解释，不携带完整本机路径或令牌
        reason: typeof value.reason === 'string' ? value.reason.slice(0, 300) : null,
        updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
        done: value.done === true,
      }
    } catch {
      return { phase: 'idle', done: false }
    }
  })

  // ===== 页面"保存并退出"生命周期（REL-LAUNCH-UX-01） =====
  // 与 /api/setup/control/* 复用同一冻结排空控制器：退出不结算、不放弃训练；
  // 排空控制器对活动训练的阻断是唯一权威。多页协调：会话注册＋续约；有其他
  // 活跃页面时广播退出请求、逐页确认保存，拒绝或限时无响应一律不停止服务。
  // 会话令牌是每会话随机串，公开 /api/health 里的 runId 不能替代它。
  // 本组端点豁免业务 gate（排空期间心跳/状态/确认必须可达）。
  const lifecycleNow = options.lifecycle?.now ?? Date.now
  const LIFECYCLE_HEARTBEAT_MS = 15_000
  // 活跃判定窗：必须覆盖后台标签被浏览器节流到每分钟一次心跳的情形
  const LIFECYCLE_FRESH_MS = 90_000
  // 其他页面确认限时：超时如实判失败，绝不转强制结束
  const LIFECYCLE_EXIT_TTL_MS = 120_000
  // PORT-GHOST-SESSION-QUIT：注册代际标记。v1.3.0 客户端注册时携带 clientProtocol>=2；
  // v1.2.7 页面（dist 实证：rc()＝POST /api/lifecycle/session，无 body 无任何版本字段）
  // 在端口易主后于心跳 catch 里反复重注册为活跃会话，把页内退出协调拖进 awaiting 直到
  // 120s TTL（S1 repro2，2026-10-11）。缺失标记＝旧代际客户端：拒绝注册（不进活跃集，
  // 退出不再被僵尸会话拖拽）；旧页按其既有 catch 链收敛——重注册再失败即停心跳，
  // 不再无限重试。协议不兼容变更时提升该值。
  // EXIT-SESSION-RACE-01：v3＝登记协议加入窗口维度幂等键（windowKey）与文档实例标识
  // （instanceId）。旧代际页面（v1.2.7 遗留页、v1.3.0/v1.4.0 页面）不带这两个字段：
  // 继续按 426 拒绝并提示刷新，避免它们既拿不到幂等语义、又以僵尸身份拖拽退出协调。
  const LIFECYCLE_CLIENT_PROTOCOL = 3
  const LIFECYCLE_UPGRADE_MESSAGE = '当前页面来自旧版本训练器：服务已更换或升级，请刷新本页（F5）后重试，或关闭后重新打开'
  const LIFECYCLE_STALE_SESSION_MESSAGE = '页面会话已失效（训练器服务已重启或已升级）：请刷新本页（F5）后重试'
  // EXIT-SESSION-RACE-01：客户端登记幂等标识（按顶层窗口维度）。
  // 刷新竞态的根因是"服务端已登记、页面还没收到回包"：旧文档的会话既没被页面持有，
  // 也没进任何可回收的位置，于是留在活跃集合里被退出协调当成"另一个页面"。
  // 客户端为每个顶层窗口生成一个 windowKey（复制标签页继承 sessionStorage 时仍各自
  // 不同，见 web/src/lifecycleIdentity.ts），登记时带上它；服务端按 windowKey 幂等：
  // 同一 windowKey 重复登记返回同一会话 ID，并让旧登记被同一窗口的新登记取代。
  // 标识只是幂等键，不承载权限：会话令牌仍是服务端随机签发、每次登记不同。
  const LIFECYCLE_WINDOW_KEY_MAX = 128
  interface LifecycleSession {
    id: string
    token: string
    createdAt: number
    lastSeenAt: number
    /** 窗口维度的登记幂等键：同一窗口重复登记返回同一会话 ID */
    windowKey?: string
    /** 当前持有者（最近一次登记的文档实例）：卸载注销只对持有者生效 */
    instanceId?: string
    /** 已确认存活（收到过心跳）：登记后一直没心跳的，是"回包前就离开"的残留登记 */
    confirmed?: boolean
    /** 持有者已声明离开：不再计入活跃页面，但会话 ID 与窗口索引都保留给继任文档复用 */
    released?: boolean
  }
  interface LifecycleExitRequest {
    id: string
    requestedBy: string
    requestedAt: number
    live: string[]
    confirmed: Set<string>
  }
  type LifecycleExitState =
    | { phase: 'idle' }
    | { phase: 'awaiting'; request: LifecycleExitRequest }
    | { phase: 'draining'; request: LifecycleExitRequest | null; attemptId: string }
    | { phase: 'failed' | 'cancelled'; request: LifecycleExitRequest | null; reason: string }
  const lifecycleSessions = new Map<string, LifecycleSession>()
  /** 窗口幂等索引：windowKey → sessionId。同一窗口重复登记命中这里就复用同一会话。 */
  const lifecycleWindowIndex = new Map<string, string>()
  let lifecycleExit: LifecycleExitState = { phase: 'idle' }
  let lifecycleShutdownInvokedAttempt: string | null = null

  function indexLifecycleSession(session: LifecycleSession, requestedKey: string): string {
    // 复制页可能带着原窗口的键来登记或迁移。覆盖别人的索引会让原页刷新时接管错会话，
    // 退出还得等一个没人能确认的成员；只能用未被占用的键或本会话自己的键。
    let key = requestedKey
    for (;;) {
      const ownerId = lifecycleWindowIndex.get(key)
      if (!ownerId || ownerId === session.id || !lifecycleSessions.has(ownerId)) break
      key = randomUUID()
    }
    if (session.windowKey && session.windowKey !== key && lifecycleWindowIndex.get(session.windowKey) === session.id) {
      lifecycleWindowIndex.delete(session.windowKey)
    }
    session.windowKey = key
    lifecycleWindowIndex.set(key, session.id)
    return key
  }

  function lifecycleGcSessions(now: number): void {
    for (const [id, session] of lifecycleSessions) {
      if (now - session.lastSeenAt > 3 * LIFECYCLE_FRESH_MS) {
        lifecycleSessions.delete(id)
        if (session.windowKey && lifecycleWindowIndex.get(session.windowKey) === id) lifecycleWindowIndex.delete(session.windowKey)
      }
    }
  }

  /** 读取当前退出状态（函数边界规避控制流收窄：evaluate 会在内部改写状态）。 */
  function lifecycleCurrent(): LifecycleExitState {
    return lifecycleExit
  }

  /** 协调看门狗：请求超时、发起页失联，或活跃成员的会话已被垃圾回收（长时间静默，
   * 只能是页面已关闭或浏览器整体冻结）时，保守取消本次退出；确认例外见实现。 */
  function lifecycleEvaluate(now: number): void {
    if (lifecycleExit.phase !== 'awaiting') return
    const request = lifecycleExit.request
    const requester = lifecycleSessions.get(request.requestedBy)
    if (now - request.requestedAt > LIFECYCLE_EXIT_TTL_MS) {
      lifecycleExit = { phase: 'failed', request: null, reason: `其他页面未在 ${Math.round(LIFECYCLE_EXIT_TTL_MS / 1000)} 秒内确认保存，已停止本次退出（服务未停止）` }
      return
    }
    if (!requester || now - requester.lastSeenAt > LIFECYCLE_FRESH_MS) {
      lifecycleExit = { phase: 'cancelled', request: null, reason: '发起退出的页面已关闭或失联，已停止本次退出（服务未停止）' }
      return
    }
    // 已被 GC 的成员（静默远超节流上限）视为已关闭页面，不再阻塞；其余成员必须显式确认
    for (const memberId of [...request.live]) {
      if (memberId === request.requestedBy || request.confirmed.has(memberId)) continue
      const member = lifecycleSessions.get(memberId)
      // 已离开（声明过离开或已被回收）的成员不再阻塞：它不会再来确认。
      if (!member || member.released === true) request.live = request.live.filter(id => id !== memberId)
    }
    if (request.live.every(id => id === request.requestedBy || request.confirmed.has(id))) {
      lifecycleExit = { phase: 'draining', request, attemptId: `lifecycle-${request.id}` }
    }
  }

  /** 进入排空：状态置 draining，真正的 prepare→shutdown 在本次响应完成后触发
   * （202 先可读）。prepare 的活动训练/超时结果如实写回状态；任何失败都不转强制结束。 */
  function lifecycleBeginDraining(request: LifecycleExitRequest | null): string {
    if (lifecycleExit.phase === 'draining') return lifecycleExit.attemptId
    const attemptId = `lifecycle-${request?.id ?? randomUUID()}`
    lifecycleExit = { phase: 'draining', request, attemptId }
    return attemptId
  }

  /** 若当前处于 draining，则在本响应完成后触发一次排空+关闭（幂等）。 */
  function lifecycleArmShutdown(reply: { raw: { once(event: string, listener: () => void): unknown } }): void {
    if (lifecycleExit.phase !== 'draining') return
    const attemptId = lifecycleExit.attemptId
    let scheduled = false
    const schedule = (): void => {
      if (scheduled) return
      scheduled = true
      lifecycleInvokeShutdownOnce(attemptId)
    }
    reply.raw.once('finish', schedule)
    reply.raw.once('close', schedule)
  }

  function lifecycleInvokeShutdownOnce(attemptId: string): void {
    if (lifecycleShutdownInvokedAttempt === attemptId) return
    lifecycleShutdownInvokedAttempt = attemptId
    const controller = options.lifecycle!.controller
    const shutdown = options.lifecycle!.shutdown
    Promise.resolve()
      .then(() => {
        options.setup?.cancelDirectoryPicker?.()
        cancelActiveDirectoryPicker()
        // The in-app exit preserves an unfinished training in SQLite. The
        // emergency/control helper keeps the stricter active-training guard.
        return controller.prepare(attemptId, { allowActiveTraining: true })
      })
      .then(outcome => {
        if (outcome.kind !== 'prepared') {
          const reason = outcome.kind === 'active-training'
            ? '有进行中的训练，已停止退出（本局进度保留）'
            : outcome.kind === 'drain-timeout'
              ? '在途请求未能在限时内排空，已停止退出（服务未停止）'
              : '排空控制器拒绝本次退出，服务未停止'
          lifecycleExit = { phase: 'failed', request: null, reason }
          return
        }
        return Promise.resolve()
          .then(() => shutdown())
          .catch(error => {
            lifecycleExit = { phase: 'failed', request: null, reason: `关闭服务失败：${error instanceof Error ? error.message : String(error)}` }
          })
      })
      .catch(error => {
        lifecycleExit = { phase: 'failed', request: null, reason: `排空过程发生错误：${error instanceof Error ? error.message : String(error)}` }
      })
  }

  /** 窗口幂等键：只作窗口标识（同一窗口的登记归属），不承载任何权限。 */
  function lifecycleWindowKey(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const key = value.trim()
    if (key.length === 0 || key.length > LIFECYCLE_WINDOW_KEY_MAX) return null
    return key
  }

  /** 文档实例标识：区分同一窗口内的不同文档（刷新前后、复制标签页）。 */
  function lifecycleInstanceId(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const id = value.trim()
    if (id.length === 0 || id.length > LIFECYCLE_WINDOW_KEY_MAX) return null
    return id
  }

  function lifecycleBody<T extends { sessionId?: unknown; exitToken?: unknown; requestId?: unknown }>(body: unknown): T | null {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null
    const record = body as Record<string, unknown>
    for (const key of ['sessionId', 'exitToken', 'requestId'] as const) {
      const value = record[key]
      if (value !== undefined && (typeof value !== 'string' || value.length === 0 || value.length > 128)) return null
    }
    return record as T
  }

  function lifecycleAuth(body: { sessionId?: string; exitToken?: string } | null): LifecycleSession | null {
    if (!body?.sessionId || !body.exitToken) return null
    const session = lifecycleSessions.get(body.sessionId)
    if (!session || session.token !== body.exitToken) return null
    return session
  }

  function lifecycleView(): Record<string, unknown> {
    const now = lifecycleNow()
    lifecycleEvaluate(now)
    if (lifecycleExit.phase === 'awaiting') {
      const request = lifecycleExit.request
      const remaining = request.live.filter(id => id !== request.requestedBy && !request.confirmed.has(id)).length
      return { phase: 'awaiting', requestId: request.id, remaining }
    }
    if (lifecycleExit.phase === 'draining') return { phase: 'draining', requestId: lifecycleExit.request?.id ?? null }
    if (lifecycleExit.phase === 'failed' || lifecycleExit.phase === 'cancelled') {
      return { phase: lifecycleExit.phase, reason: lifecycleExit.reason }
    }
    return { phase: 'idle' }
  }

  app.post('/api/lifecycle/session', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    if (!options.lifecycle) {
      return reply.code(503).send({ error: 'LIFECYCLE_UNAVAILABLE', message: '当前运行方式未启用生命周期管理' })
    }
    // PORT-GHOST-SESSION-QUIT：代际门——旧客户端（v1.2.7 遗留页等）注册不带 clientProtocol，
    // 一律拒绝（426＋请刷新文案）。会话表在进程内存中，旧页因此永远无法进入活跃集，
    // 退出协调的 live set 只含当前代际页面；对 v1.3.0 自身页面无影响（注册带标记）。
    const rawBody = request.body
    const record = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody) ? rawBody as Record<string, unknown> : null
    const clientProtocol = record?.clientProtocol
    if (typeof clientProtocol !== 'number' || !Number.isFinite(clientProtocol) || clientProtocol < LIFECYCLE_CLIENT_PROTOCOL) {
      return reply.code(426).send({ error: 'CLIENT_UPGRADE_REQUIRED', message: LIFECYCLE_UPGRADE_MESSAGE })
    }
    const now = lifecycleNow()
    lifecycleGcSessions(now)
    // EXIT-SESSION-RACE-01：窗口维度幂等登记。
    // 同一窗口重复登记（刷新竞态、并发重复登记）返回同一会话 ID：旧文档留下的会话被
    // 这次登记接管，不会在活跃集合里多出一个"幽灵页面"让退出协调一直等待。
    // 幂等键只是窗口标识，不承载权限：会话令牌仍是服务端随机签发、每次接管换发。
    const windowKey = lifecycleWindowKey(record?.windowKey)
    const instanceId = lifecycleInstanceId(record?.instanceId)
    if (!windowKey || !instanceId) {
      return reply.code(400).send({ error: 'CLIENT_REGISTRATION_INVALID', message: '登记缺少窗口标识或文档实例标识，请刷新页面重试' })
    }
    // leaseHeld：客户端是否持有该窗口键的独占租约。持有 ⇒ 前一个持有者已随文档销毁离开，
    // 其留下的会话可被本次登记接管（同一窗口刷新）；未持有 ⇒ 另有活窗口占着这把键。
    const leaseHeld = record?.leaseHeld === true
    // reclaimWindowKey：抢不到租约时，客户端把原键报上来，服务端先按原键回收残留会话，
    // 回收得到就复用它的会话 ID（不产生幽灵会话），回收不到（真·另一个活窗口）才另发会话。
    const reclaimKey = leaseHeld ? null : lifecycleWindowKey(record?.reclaimWindowKey)
    const takeover = (session: LifecycleSession): void => {
      session.lastSeenAt = now
      session.instanceId = instanceId
      session.token = randomUUID()
      session.released = false
    }
    if (leaseHeld) {
      // 本窗口持有该键的租约 ⇒ 前一个持有者已经离开，它留下的会话由本次登记接管。
      const existingId = lifecycleWindowIndex.get(windowKey)
      const existing = existingId ? lifecycleSessions.get(existingId) : undefined
      if (existing) {
        takeover(existing)
        return {
          sessionId: existing.id,
          exitToken: existing.token,
          windowKey,
          heartbeatIntervalMs: LIFECYCLE_HEARTBEAT_MS,
          freshWindowMs: LIFECYCLE_FRESH_MS,
        }
      }
    } else if (reclaimKey) {
      // 抢不到租约：原键的会话若是"回包前就离开"的残留（没有心跳确认过，或已声明离开），
      // 就回收它并复用其会话 ID；否则那是另一个活窗口的会话，不碰它。
      const reclaimId = lifecycleWindowIndex.get(reclaimKey)
      const reclaim = reclaimId ? lifecycleSessions.get(reclaimId) : undefined
      if (reclaim && (reclaim.confirmed !== true || reclaim.released === true)) {
        takeover(reclaim)
        const effectiveKey = indexLifecycleSession(reclaim, windowKey)
        return {
          sessionId: reclaim.id,
          exitToken: reclaim.token,
          windowKey: effectiveKey,
          heartbeatIntervalMs: LIFECYCLE_HEARTBEAT_MS,
          freshWindowMs: LIFECYCLE_FRESH_MS,
        }
      }
    }
    const session: LifecycleSession = {
      id: randomUUID(),
      token: randomUUID(),
      createdAt: now,
      lastSeenAt: now,
      instanceId,
    }
    lifecycleSessions.set(session.id, session)
    const effectiveKey = indexLifecycleSession(session, windowKey)
    return {
      sessionId: session.id,
      exitToken: session.token,
      windowKey: effectiveKey,
      heartbeatIntervalMs: LIFECYCLE_HEARTBEAT_MS,
      freshWindowMs: LIFECYCLE_FRESH_MS,
    }
  })

  // EXIT-SESSION-RACE-01：页面卸载时的尽力注销（辅助手段）。
  // 刷新竞态下旧文档带着"它自己那份"会话离开页面：注销请求若晚于新文档的登记到达，
  // 会把新文档正在用的会话删掉——所以这里按"当前持有实例"判定：只有仍是该实例持有的
  // 会话才删除，否则不动。真正的兜底仍是登记幂等 + 活跃窗 GC。
  app.post('/api/lifecycle/unregister', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    if (!options.lifecycle) {
      return reply.code(503).send({ error: 'LIFECYCLE_UNAVAILABLE', message: '当前运行方式未启用生命周期管理' })
    }
    // 代际口径与登记端一致：旧代际页面（不带 clientProtocol）同样拒绝。
    const rawBody = request.body
    const record = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody) ? rawBody as Record<string, unknown> : null
    const clientProtocol = record?.clientProtocol
    if (typeof clientProtocol !== 'number' || !Number.isFinite(clientProtocol) || clientProtocol < LIFECYCLE_CLIENT_PROTOCOL) {
      return reply.code(426).send({ error: 'CLIENT_UPGRADE_REQUIRED', message: LIFECYCLE_UPGRADE_MESSAGE })
    }
    const body = lifecycleBody<{ sessionId?: string; exitToken?: string; windowKey?: string; instanceId?: string }>(request.body)
    if (!body?.sessionId || !body.exitToken) {
      return reply.code(403).send({ error: 'SESSION_TOKEN_INVALID', message: LIFECYCLE_STALE_SESSION_MESSAGE })
    }
    const session = lifecycleAuth(body)
    if (!session) return { released: false }
    const instanceId = lifecycleInstanceId(body.instanceId)
    // 注销必须能证明"我仍是持有者"：缺实例标识、或实例已被继任文档接管，一律不动会话。
    // 缺 instanceId 时不能凭令牌就删：旧文档的注销可能早于新文档的登记到达，
    // 那时删掉会话会让新文档另建会话，同窗口复用同一会话 ID 的保证就失效了。
    if (!instanceId || !session.instanceId || session.instanceId !== instanceId) return { released: false }
    // 标记离开而不是删除：会话 ID 与窗口索引都留着，继任文档登记时仍能接管同一会话。
    session.released = true
    return { released: true }
  })

  app.post('/api/lifecycle/heartbeat', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    if (!options.lifecycle) {
      return reply.code(503).send({ error: 'LIFECYCLE_UNAVAILABLE', message: '当前运行方式未启用生命周期管理' })
    }
    const body = lifecycleBody<{ sessionId: string; exitToken: string }>(request.body)
    const session = lifecycleAuth(body)
    if (!session) return reply.code(403).send({ error: 'SESSION_TOKEN_INVALID', message: LIFECYCLE_STALE_SESSION_MESSAGE })
    session.lastSeenAt = lifecycleNow()
    // 心跳证明这一页确实活着：登记后还没心跳过的会话只是"回包前就离开"的残留登记。
    session.confirmed = true
    // 心跳同样说明持有者还在：撤销先前"已离开"的标记，避免把活页面当成已关闭。
    session.released = false
    lifecycleGcSessions(session.lastSeenAt)
    const view = lifecycleView()
    lifecycleArmShutdown(reply)
    const pending = lifecycleExit.phase === 'awaiting' && lifecycleExit.request.live.includes(session.id)
      && !lifecycleExit.request.confirmed.has(session.id)
      ? { requestId: lifecycleExit.request.id, requestedByMe: lifecycleExit.request.requestedBy === session.id }
      : null
    return { ok: true, phase: view.phase, pendingExit: pending }
  })

  app.post('/api/lifecycle/exit', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    if (!options.lifecycle) {
      return reply.code(503).send({ error: 'LIFECYCLE_UNAVAILABLE', message: '当前运行方式未启用生命周期管理' })
    }
    const body = lifecycleBody<{ sessionId: string; exitToken: string }>(request.body)
    const session = lifecycleAuth(body)
    if (!session) return reply.code(403).send({ error: 'SESSION_TOKEN_INVALID', message: LIFECYCLE_STALE_SESSION_MESSAGE })
    const now = lifecycleNow()
    session.lastSeenAt = now
    lifecycleGcSessions(now)
    if (lifecycleExit.phase === 'draining') {
      return reply.code(202).send({ phase: 'draining', requestId: lifecycleExit.request?.id ?? null })
    }
    if (lifecycleExit.phase === 'awaiting') {
      const view = lifecycleView()
      return reply.code(202).send({ phase: 'awaiting', requestId: lifecycleExit.request.id, remaining: view.remaining })
    }
    // 冻结"请求时刻的活跃页面集合"：其中每一页都必须显式确认；不因超时自动放行
    const live = [...lifecycleSessions.values()]
      .filter(candidate => now - candidate.lastSeenAt <= LIFECYCLE_FRESH_MS)
      .filter(candidate => candidate.released !== true)
      .map(candidate => candidate.id)
    const others = live.filter(id => id !== session.id)
    const exitRequest: LifecycleExitRequest = {
      id: randomUUID(),
      requestedBy: session.id,
      requestedAt: now,
      live,
      confirmed: new Set([session.id]),
    }
    if (others.length === 0) {
      lifecycleBeginDraining(exitRequest)
      lifecycleArmShutdown(reply)
      return reply.code(202).send({ phase: 'draining', requestId: exitRequest.id, remaining: 0 })
    }
    lifecycleExit = { phase: 'awaiting', request: exitRequest }
    return reply.code(202).send({ phase: 'awaiting', requestId: exitRequest.id, remaining: others.length })
  })

  app.post('/api/lifecycle/confirm', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    if (!options.lifecycle) {
      return reply.code(503).send({ error: 'LIFECYCLE_UNAVAILABLE', message: '当前运行方式未启用生命周期管理' })
    }
    const body = lifecycleBody<{ sessionId: string; exitToken: string; requestId: string }>(request.body)
    if (!body) return reply.code(403).send({ error: 'SESSION_TOKEN_INVALID', message: LIFECYCLE_STALE_SESSION_MESSAGE })
    const session = lifecycleAuth(body)
    if (!session) return reply.code(403).send({ error: 'SESSION_TOKEN_INVALID', message: LIFECYCLE_STALE_SESSION_MESSAGE })
    session.lastSeenAt = lifecycleNow()
    if (lifecycleExit.phase !== 'awaiting' || !body.requestId || lifecycleExit.request.id !== body.requestId) {
      return { phase: lifecycleExit.phase === 'draining' ? 'draining' : 'idle' }
    }
    const exitRequest = lifecycleExit.request
    if (!exitRequest.live.includes(session.id)) {
      return reply.code(409).send({ error: 'NOT_PARTICIPATING', message: '本页面不在本次退出协调范围内' })
    }
    exitRequest.confirmed.add(session.id)
    lifecycleEvaluate(lifecycleNow())
    if (lifecycleCurrent().phase === 'draining') {
      lifecycleArmShutdown(reply)
      return { phase: 'draining', requestId: exitRequest.id }
    }
    const view = lifecycleView()
    return { phase: view.phase, requestId: exitRequest.id, remaining: view.remaining }
  })

  app.post('/api/lifecycle/cancel-exit', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    if (!options.lifecycle) {
      return reply.code(503).send({ error: 'LIFECYCLE_UNAVAILABLE', message: '当前运行方式未启用生命周期管理' })
    }
    const body = lifecycleBody<{ sessionId: string; exitToken: string; requestId: string }>(request.body)
    const session = lifecycleAuth(body)
    if (!session) return reply.code(403).send({ error: 'SESSION_TOKEN_INVALID', message: LIFECYCLE_STALE_SESSION_MESSAGE })
    session.lastSeenAt = lifecycleNow()
    if (lifecycleExit.phase !== 'awaiting') return { phase: lifecycleExit.phase }
    lifecycleExit = { phase: 'cancelled', request: null, reason: '有页面拒绝了退出，已停止本次退出（服务未停止）' }
    return { phase: 'cancelled' }
  })

  app.get('/api/lifecycle/status', async (request, reply) => {
    const guardFailure = setupGuardFailure(request)
    if (guardFailure) return reply.code(guardFailure.statusCode).send({ error: guardFailure.code })
    if (!options.lifecycle) {
      return reply.code(503).send({ error: 'LIFECYCLE_UNAVAILABLE', message: '当前运行方式未启用生命周期管理' })
    }
    const view = lifecycleView()
    lifecycleArmShutdown(reply)
    return view
  })

  app.get('/api/env', async () => {
    // /api/env is the explicit freshness boundary used by the UI after a
    // local data refresh. Invalidate the catalog there, while keeping every
    // /api/stocks keystroke on the in-memory snapshot.
    stockCache = null
    searchIndexCache = null
    const [stocks] = await Promise.all([getStocks(), ensureAdjustmentCache()])
    const active = getActiveTraining(database)
    return {
      status: 'ok',
      recordingNamespace: ensureRecordingNamespace(database),
      // 隐私边界（SETUP-01）：开放端点只返回连接状态与来源标签，不回传完整本机路径
      tdx: { connected: config.tdxRoot !== null, source: config.tdxSource ?? null },
      // PORT-01（REL-LAUNCH-UX-01 增量）：端口回退说明——只有数字与原因枚举，无路径；
      // 页面据此常驻提示"实际使用的端口"（默认端口被系统保留/占用时自动改用）
      launcher: {
        port: config.port,
        fallbackFrom: config.portFallback?.from ?? null,
        fallbackReason: config.portFallback?.reason ?? null,
      },
      dataCutoff: stocks.map(stock => stock.lastDate).filter(Boolean).sort().at(-1) ?? null,
      stockCount: stocks.length,
      capabilities: { day: true, forwardAdjust: true, benchmark: true, catalogCache: true, training: true },
      activeTrainingId: active?.id ?? null,
    }
  })

  app.get('/api/stocks', async request => {
    if (!config.tdxRoot) return { items: [], total: 0, error: 'TDX directory not found' }
    const stocks = await getStocks()
    const query = request.query as { market?: string; q?: string }
    const items = searchStockIndex(searchIndexFor(stocks), query.q ?? '', query.market)
    return { items: items.slice(0, 100), total: items.length }
  })

  // 训练图只允许按训练 id 请求已披露的行业上下文；独立证券路径保持行情工具语义。
  app.get('/api/formulas/context', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const query = request.query as { code?: string; trainingId?: string }
    try {
      if (query.trainingId !== undefined) {
        if (query.code !== undefined) throw new FormulaStoreError('trainingId 与 code 只能二选一')
        if (typeof query.trainingId !== 'string' || !/^\d+$/.test(query.trainingId)) throw new FormulaStoreError('trainingId 必须是正整数')
        const id = Number(query.trainingId)
        if (!Number.isSafeInteger(id) || id <= 0) throw new FormulaStoreError('trainingId 必须是正整数')
        const { context, observation, reason } = await trainingFormulaContext(database, config, id)
        return { ...context, industryIndexBars: context.industryIndexBars ?? null, observation, ...(reason ? { reason } : {}) }
      }
      assertFormulaDataAccess(database, null)
      if (!config.tdxRoot) return reply.code(503).send({ error: 'TDX directory not found' })
      if (typeof query.code !== 'string' || !query.code) throw new FormulaStoreError('code 参数必填（6 位代码或带 sh/sz/bj 前缀）')
      let parsed
      try { parsed = parseTdxSymbol(query.code) } catch (error) {
        throw new FormulaStoreError(error instanceof Error ? error.message : 'Invalid symbol')
      }
      // 名称取目录扫描；无名称文件时回退为代码本身。
      const stocks = await getStocks()
      const name = stocks.find(item => item.market === parsed.market && item.code === parsed.code)?.name ?? parsed.code
      const { context, reason } = await buildStockContext(config, standaloneIdentity(parsed, query.code, name), undefined, parsed.market)
      assertFormulaDataAccess(database, null)
      return { ...context, industryIndexBars: context.industryIndexBars ?? null, ...(reason ? { reason } : {}) }
    } catch (error) {
      if (error instanceof FormulaStoreError) return reply.code(error.statusCode).send({ error: error.message })
      throw error
    }
  })

  // 原始行情接口：训练进行中关闭，保证前端拿不到任何训练日之后的 K 线（防未来的根）
  // 独立预览行情（V14-PREVIEW-02）：显式 scope=independent 时与训练解耦（用户 2026-12-06 拍板，
  // 独立预览任何时候都可用，含随机/盲训进行中）；不带 scope 的既有调用口径一字不变。
  app.get('/api/kline/:code', async (request, reply) => {
    const params = request.params as { code: string }
    const query = request.query as { from?: string; to?: string; tf?: Timeframe; adjust?: 'forward' | 'raw'; scope?: string }
    const independent = query.scope === 'independent'
    if (query.scope !== undefined && !independent) {
      return reply.code(400).send({ error: `Unsupported scope: ${query.scope}` })
    }
    if (!independent && getActiveTraining(database)) {
      return reply.code(409).send({ error: '训练进行中，原始行情接口已关闭；训练行情请使用训练接口' })
    }
    if (!config.tdxRoot) return reply.code(503).send({ error: 'TDX directory not found' })
    if (query.tf && !['1D', '1W', '1M'].includes(query.tf)) {
      return reply.code(400).send({ error: `Unsupported timeframe: ${query.tf}` })
    }
    // 独立口径：周/月由日线聚合，先按 from/to 截日线再聚合会得到只剩部分交易日的半根柱（同一键的数值与全历史柱不同）
    if (independent && (query.from || query.to) && (query.tf ?? '1D') !== '1D') {
      return reply.code(400).send({ error: '独立行情的 from/to 只支持日线：周/月由日线聚合，按日期截取日线再聚合会产生只剩部分交易日的半根柱，与全历史口径不可比；请用 tf=1D 或省略 from/to。' })
    }
    if (query.adjust && !['forward', 'raw'].includes(query.adjust)) {
      return reply.code(400).send({ error: `Unsupported adjustment mode: ${query.adjust}` })
    }
    if ((query.from && !isDayDate(query.from)) || (query.to && !isDayDate(query.to))) {
      return reply.code(400).send({ error: 'from and to must be valid dates in YYYY-MM-DD format' })
    }
    if (query.from && query.to && query.from > query.to) {
      return reply.code(400).send({ error: `from date ${query.from} must not be after to date ${query.to}` })
    }
    let parsed
    try {
      parsed = parseTdxSymbol(params.code)
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Invalid symbol' })
    }
    const path = join(config.tdxRoot, 'vipdoc', parsed.market, 'lday', `${parsed.symbol}.day`)
    try {
      const all = await readDayFileRange(path)
      const daily = sliceDayRange(all, query.from, query.to)
      // V14-PREVIEW-MERGE-01：独立预览与公式预览同一价格基准——都前复权，
      // 基准日＝本机该品种最后一根日线（不新增显式基准日参数）；训练原始行情仍默认前复权，行为不变。
      const adjustmentMode = query.adjust ?? 'forward'
      let adjusted = daily
      let adjustedFull = all
      if (adjustmentMode === 'forward') {
        // 独立口径：权息缓存不可读（本机无 gbbq 等）不阻断，按库里已有事件复权；训练口径保持既有报错。
        if (independent) await ensureAdjustmentCache().catch(() => undefined)
        else await ensureAdjustmentCache()
        const baseDate = await readLastDayDate(path)
        const events = loadAdjustmentEvents(database, parsed.market, parsed.code)
        adjusted = applyForwardAdjustment(daily, events, baseDate ?? undefined)
        if (independent) adjustedFull = applyForwardAdjustment(all, events, baseDate ?? undefined)
      }
      const timeframe = query.tf ?? '1D'
      const bars = aggregateBars(adjusted, timeframe)
      // 独立口径的 totalBars 必须与返回序列同一复权口径下的全量根数（不得拿未复权全量对复权窗口）
      const totalBars = independent ? aggregateBars(adjustedFull, timeframe).length : bars.length
      return {
        code: parsed.code,
        market: parsed.market,
        symbol: parsed.symbol,
        timeframe,
        adjustmentMode,
        bars,
        ...(independent ? { independent: true, totalBars, returnedBars: bars.length, windowTruncated: bars.length < totalBars } : {}),
      }
    } catch (error) {
      const nodeError = error as NodeJS.ErrnoException
      if (nodeError.code === 'ENOENT') return reply.code(404).send({ error: `TDX data not found for ${parsed.symbol}` })
      throw error
    }
  })

  // TRAIN-02 范围预览：只返回日期元信息与指纹，不含任何OHLC/收益；创建时据此复核。
  app.post('/api/training-ranges/preview', async (request, reply) => {
    if (!config.tdxRoot) return reply.code(503).send({ error: 'TDX directory not found' })
    const body = request.body as { code?: string; market?: string; range?: unknown; adjustMode?: string }
    return previewTrainingRange(database, config, body)
  })

  app.post('/api/trainings', async (request, reply) => {
    if (!config.tdxRoot) return reply.code(503).send({ error: 'TDX directory not found' })
    const body = request.body as {
      tier?: string; code?: string; start_date?: string
      initial_cash?: number; blind?: boolean; adjust_mode?: string
      clock_mode?: string; orders_enabled?: boolean
      range?: unknown; previewId?: string
    }
    // 新范围模式：range/previewId 与 tier 互斥，复核失败返回 409 RANGE_PREVIEW_STALE
    if (body.range !== undefined || body.previewId !== undefined) {
      const training = await createTraining(database, config, {
        tier: body.tier,
        range: body.range,
        previewId: body.previewId,
        code: body.code,
        initial_cash: body.initial_cash,
        blind: body.blind,
        adjust_mode: body.adjust_mode,
        clock_mode: body.clock_mode,
        orders_enabled: body.orders_enabled,
      })
      return reply.code(201).send({ training })
    }
    if (!body.tier || !TIERS.includes(body.tier as never)) {
      return reply.code(400).send({ error: `tier 必须是 ${TIERS.join(' / ')} 之一` })
    }
    if (!body.code || !body.start_date) {
      return reply.code(400).send({ error: 'code 与 start_date 必填' })
    }
    const training = await createTraining(database, config, {
      tier: body.tier,
      code: body.code,
      start_date: body.start_date,
      initial_cash: body.initial_cash,
      blind: body.blind,
      adjust_mode: body.adjust_mode,
      clock_mode: body.clock_mode,
      orders_enabled: body.orders_enabled,
    })
    return reply.code(201).send({ training })
  })

  app.get('/api/trainings/active', async () => {
    const training = getActiveTraining(database, config)
    if (!training) return { training: null }
    const snapshot = trainingSnapshot(database, training.id, config)
    return snapshot
  })

  // M4-HISTORY-01 历史训练：只读事实查询。存在 running 训练时先 409 拒答（防旧局记录
  // 泄漏当前局未来）；守卫与读取是同一同步调用内的只读 SQL，无 await 间隙，不读行情。
  app.get('/api/trainings/history', async request => {
    assertNoActiveTraining(database)
    return historyList(database, parseHistoryListQuery(request.query as Record<string, unknown>))
  })

  app.get('/api/trainings/collections', async () => {
    assertNoActiveTraining(database)
    return historyCollections(database)
  })

  // 写操作在取得 SQLite 写锁后先检查进行中训练，再解析指令。
  app.post('/api/trainings/collections', async request => updateHistoryCollections(database, request.body))

  app.get('/api/trainings/:id/report', async request => {
    const { id } = request.params as { id: string }
    const trainingId = Number(id)
    if (!Number.isSafeInteger(trainingId) || trainingId < 1) throw new HttpError(400, 'id 必须是正整数')
    assertNoActiveTraining(database)
    return historyReport(database, trainingId)
  })

  app.get('/api/trainings/:id/equity-comparison', async request => {
    const { id } = request.params as { id: string }
    const trainingId = Number(id)
    if (!Number.isSafeInteger(trainingId) || trainingId < 1) throw new HttpError(400, 'id 必须是正整数')
    assertNoActiveTraining(database)
    const raw = (request.query as { benchmarks?: unknown }).benchmarks
    const requested = typeof raw === 'string' ? raw.split(',').map(value => value.trim()).filter(Boolean) : []
    return equityComparison(database, config, trainingId, requested)
  })

  // 历史清理：只接受已结算训练；先完成 no-future 守卫和整批状态校验，
  // 再由 history-delete 在一个事务中清理全部训练事实。
  app.delete('/api/trainings/history', async request => {
    assertNoActiveTraining(database)
    const ids = parseHistoryDeleteIds(request.body)
    return { deleted: deleteSettledTrainings(database, ids) }
  })

  app.delete('/api/trainings/:id', async request => {
    const { id } = request.params as { id: string }
    const trainingId = Number(id)
    if (!/^\d+$/.test(id) || !Number.isSafeInteger(trainingId) || trainingId < 1) throw new HttpError(400, 'id 必须是正整数')
    assertNoActiveTraining(database)
    return { deleted: deleteSettledTrainings(database, [trainingId]) }
  })

  // M4-01 历史排行（旧称五档排行）：按档独立分组（完整/提前结算），放弃与 RANGE 不入榜；
  // 行级不可认证（坏规则/legacy-raw/结算点缺失）不入榜并如实计数。守卫与历史同一口径：
  // 存在 running 训练时 409 拒答（防旧局记录泄漏当前局未来），并在异步基准读取后复守卫。
  app.get('/api/rankings', async request => {
    const query = parseRankingsQuery(request.query as Record<string, unknown>)
    assertNoActiveTraining(database)
    if (query.view === 'range') return rangeRankingsPayload(database, config)
    if (query.view === 'industry') return industryRankingsPayload(database, config, query.industry)
    if (query.view === 'stock') return stockRankingsPayload(database, config, query.code)
    return rankingsPayload(database, config, query.tier)
  })

  app.get('/api/trainings/:id', async request => {
    const { id } = request.params as { id: string }
    const trainingId = Number(id)
    if (!Number.isSafeInteger(trainingId) || trainingId < 1) throw new HttpError(400, 'id 必须是正整数')
    return trainingSnapshot(database, trainingId, config)
  })

  app.get('/api/trainings/:id/drawings', async request => {
    const { id } = request.params as { id: string }
    return { drawings: readDrawings(database, Number(id)) }
  })

  app.get('/api/trainings/:id/trade-note-seqs', async request => {
    const { id } = request.params as { id: string }
    return readTradeNoteSeqs(database, Number(id))
  })

  app.get('/api/trainings/:id/trades/:seq/note', async request => {
    const params = request.params as { id: string; seq: string }
    return readTradeNote(database, Number(params.id), Number(params.seq))
  })

  app.put('/api/trainings/:id/trades/:seq/note', async request => {
    const params = request.params as { id: string; seq: string }
    const body = request.body as { note?: unknown } | null
    return writeTradeNote(database, Number(params.id), Number(params.seq), body?.note)
  })

  app.put('/api/trainings/:id/drawings', { bodyLimit: DRAWINGS_BODY_LIMIT }, async request => {
    const { id } = request.params as { id: string }
    return { drawings: writeDrawings(database, Number(id), request.body) }
  })

  app.get('/api/trainings/:id/bars', async (request, reply) => {
    const params = request.params as { id: string }
    const id = Number(params.id)
    if (!Number.isInteger(id)) return reply.code(400).send({ error: 'id 必须是整数' })
    // M4-01 复盘防未来（roadmap §2.7）：进行中训练存在时，只允许访问它自己的 K 线
    // （推进日截断，天然无未来）；其他任何训练的历史 K 线一律 409 与历史/成绩单同一守卫码，
    // 杜绝经由旧局复盘旁路看到当前局盲区的行情。
    const active = getActiveTraining(database, config)
    if (active && active.id !== id) {
      return reply.code(409).send({ error: '当前有进行中的训练，结束当前训练后可查看历史', code: 'HISTORY_ACTIVE_TRAINING' })
    }
    const query = request.query as { tf?: Timeframe; before?: string; count?: string; warmup?: string }
    const timeframe = query.tf ?? '1D'
    if (!['1D', '1W', '1M'].includes(timeframe)) {
      return reply.code(400).send({ error: `Unsupported timeframe: ${timeframe}` })
    }
    const warmup = query.warmup === undefined ? undefined : Number(query.warmup)
    if (query.warmup !== undefined && (!/^\d+$/.test(query.warmup) || !Number.isInteger(warmup) || warmup! < 0 || warmup! > 999)) {
      return reply.code(400).send({ error: 'warmup 必须是 0~999 的整数' })
    }
    // 动态历史加载：before/count 分批取更早历史；before 接受 YYYY-MM（月 K）或 YYYY-MM-DD
    let chunk: { bars: Awaited<ReturnType<typeof trainingBars>>; hasMore: boolean } | null = null
    if (query.before !== undefined) {
      if (!/^\d{4}-\d{2}(-\d{2})?$/.test(query.before)) {
        return reply.code(400).send({ error: 'before 必须是 YYYY-MM 或 YYYY-MM-DD 格式' })
      }
      const count = query.count === undefined ? 300 : Number(query.count)
      if (!Number.isInteger(count) || count < 1 || count > 1000) {
        return reply.code(400).send({ error: 'count 必须是 1~1000 的整数' })
      }
      try {
        chunk = await trainingBarsBefore(database, config, id, timeframe, query.before, count)
      } catch (error) {
        if (error instanceof HttpError) return reply.code(error.statusCode).send(failureBody(error))
        throw error
      }
    }
    try {
      const snapshot = trainingSnapshot(database, id, config)
      const bars = chunk ? chunk.bars : await trainingBars(database, config, id, timeframe, warmup)
      const chart = buildChartSpace(database, id, snapshot.trades, config)
      return {
        ...snapshot,
        trades: chart.trades,
        chartCostPrice: chart.costPrice,
        timeframe,
        bars,
        // 画线前复权基准：bars 计算后读取（权息缓存已刷新）；与 bars 同次返回，不含未来权息。
        drawingPriceBasis: drawingPriceBasis(database, id, config),
        hasMore: chunk ? chunk.hasMore : bars.length >= trainingLoadBars(warmup),
      }
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send(failureBody(error))
      throw error
    }
  })

  app.post('/api/trainings/:id/next', async (request, reply) => {
    const params = request.params as { id: string }
    const id = Number(params.id)
    if (!Number.isInteger(id)) return reply.code(400).send({ error: 'id 必须是整数' })
    try {
      const body = request.body as { week?: unknown } | undefined
      if (body?.week === undefined) return await advanceTraining(database, config, id)
      const week = readWeekCursor(body.week)
      const session = randomSessionOf(database, id)
      if (session?.hideTime && week.date !== null) {
        if (!session.offsetDays) throw new HttpError(409, '训练时间遮蔽不可用')
        week.date = shiftDate(week.date, -session.offsetDays)
      }
      return await advanceTraining(database, config, id, { week })
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send(failureBody(error))
      throw error
    }
  })

  app.post('/api/trainings/:id/trade', async (request, reply) => {
    const params = request.params as { id: string }
    const id = Number(params.id)
    if (!Number.isInteger(id)) return reply.code(400).send({ error: 'id 必须是整数' })
    const body = request.body as { side?: string; shares?: number; weightPct?: number }
    try {
      return await tradeTraining(database, id, {
        side: body.side,
        shares: body.shares === undefined ? undefined : Number(body.shares),
        weightPct: body.weightPct === undefined ? undefined : Number(body.weightPct),
      }, config)
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send(failureBody(error))
      throw error
    }
  })

  app.post('/api/trainings/:id/settle', async (request, reply) => {
    const params = request.params as { id: string }
    const id = Number(params.id)
    if (!Number.isInteger(id)) return reply.code(400).send({ error: 'id 必须是整数' })
    try {
      const training = settleTraining(database, id, config)
      void training
      return { ...trainingSnapshot(database, id, config), equityCurve: equityCurveOf(database, id) }
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send(failureBody(error))
      throw error
    }
  })

  app.get('/api/trainings/:id/orders', async request => {
    const id = Number((request.params as { id: string }).id)
    if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'id 必须是正整数')
    return { orders: ordersOf(database, id) }
  })

  app.post('/api/trainings/:id/orders', async (request, reply) => {
    const id = Number((request.params as { id: string }).id)
    if (!Number.isSafeInteger(id) || id < 1) return reply.code(400).send({ error: 'id 必须是正整数' })
    try {
      const order = placeOrder(database, id, request.body as { side?: string; order_type?: string; trigger_price?: number; shares?: number; reason?: string }, config)
      return reply.code(201).send({ order, snapshot: trainingSnapshot(database, id, config) })
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send(failureBody(error))
      throw error
    }
  })

  app.post('/api/trainings/:id/orders/:orderId/cancel', async (request, reply) => {
    const params = request.params as { id: string; orderId: string }
    const id = Number(params.id); const orderId = Number(params.orderId)
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(orderId) || id < 1 || orderId < 1) return reply.code(400).send({ error: 'id 与 orderId 必须是正整数' })
    try {
      const order = cancelOrder(database, id, orderId)
      return { order, snapshot: trainingSnapshot(database, id, config) }
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send(failureBody(error))
      throw error
    }
  })

  app.post('/api/trainings/:id/retrain', async (request, reply) => {
    const id = Number((request.params as { id: string }).id)
    if (!Number.isSafeInteger(id) || id < 1) return reply.code(400).send({ error: 'id 必须是正整数' })
    try {
      const snapshot = await retrainTraining(database, config, id)
      return reply.code(201).send(snapshot)
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send(failureBody(error))
      throw error
    }
  })

  app.post('/api/trainings/:id/abandon', async (request, reply) => {
    const params = request.params as { id: string }
    const id = Number(params.id)
    if (!Number.isInteger(id)) return reply.code(400).send({ error: 'id 必须是整数' })
    try {
      abandonTraining(database, id)
      // P0（V14-ABANDON-FIX-01）：放弃与结算同形返回完整快照。只回 training 会逼前端把
      // 「真实日 meta」合并进仍在随机平移空间的旧快照，录制的终末检查点遂成混合坐标系
      // （导出校验必然报「成交事实晚于当前检查点」）；快照必须整体同源。
      return { ...trainingSnapshot(database, id, config), equityCurve: equityCurveOf(database, id) }
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.message })
      throw error
    }
  })

  // ===== R1 统一日线更新服务：状态查询 + 手动/启动/激活共用的单飞行刷新任务 =====
  // SETUP-DRAIN-01：202 返回后的完整刷新任务纳入排空等待（源头 track，无竞态窗口）
  drainGate?.registerTaskSource(() => dataRefresh.pendingTasks())

  app.get('/api/data/status', async () => dataRefresh.getStatus())

  app.post('/api/data/refresh', async (_request, reply) => {
    const started = await dataRefresh.start()
    if (!started) return reply.code(409).send({ error: '未检测到通达信数据目录，且未配置在线数据源' })
    return reply.code(started.joined ? 200 : 202).send({ taskId: started.taskId, state: started.state, joined: started.joined })
  })

  restoreRouteDecorators()
}
