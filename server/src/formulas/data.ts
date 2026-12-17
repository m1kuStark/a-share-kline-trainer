import type { DatabaseSync } from 'node:sqlite'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { AppConfig } from '../config.js'
import type { MarketDataReader } from '../data/reader.js'
import { blindObservationVersion, hasTrainingDateOffset, trainingBars, trainingBarsBefore, trainingLoadBars, type TrainingPhase } from '../train/engine.js'
import { HttpError } from '../train/http-error.js'
import { snapshotMarketDataOf, type SnapshotBearingRow } from '../train/snapshot-access.js'
import { randomSessionOf, shiftDate } from '../train/random-mode.js'
import { aggregateBars, type KlineBar, type Timeframe } from '../tdx/kline.js'
import { readDayFileRange, type DayBar } from '../tdx/dayfile.js'
import { loadAdjustmentEvents } from '../tdx/adjustment-cache.js'
import { applyForwardAdjustment } from '../tdx/gbbq.js'
import { ensureAdjustmentCache } from '../train/engine.js'
import { parseTdxSymbol } from '../tdx/symbol.js'
import { industryByCode, loadIndustryCatalog } from '../tdx/industry.js'
import { blockNamesByCategory, loadBlockSnapshot, type BlockSnapshot } from '../tdx/blocks.js'
import { loadFinanceSnapshot, type FinanceSnapshot } from '../tdx/finance.js'
import type { TdxMarket } from '../tdx/stocks.js'
import { FormulaStoreError } from './storage.js'
import type { ChartObservation, FormulaBar } from './types.js'

/** 被求值证券的身份（市场 + 6 位代码）：训练取训练行，独立取 parseTdxSymbol 的结果。 */
export interface FormulaSecurityIdentity {
  market: TdxMarket
  code: string
}

/** 训练上下文的推进时点：跨品种引用按此截断（open＝不含当日，close＝含当日）。 */
export interface FormulaObservationPoint {
  currentDate: string
  currentPhase: TrainingPhase
}

/** 独立预览取数结果：带总根数与是否截断，响应必须显式自报（不得静默截断）。 */
export interface IndependentFormulaData {
  bars: FormulaBar[]
  dates: string[]
  totalBars: number
  returnedBars: number
  truncated: boolean
  /**
   * 本次结果是否来自显式 limit 造成的**实际裁短**窗口重算。
   * 口径：显式传了 limit 且该 limit 小于该周期的全量根数才算窗口（窗口内指标暖机起点改变，数值与全历史口径不可直接比较）；
   * 未传 limit 或 limit 不小于全量根数时，窗口等于全历史，不算窗口重算（数值与全历史同源）。
   */
  windowed: boolean
  contextMode: 'standalone'
  note: string
  stockContext: StockContext | null
  /** 被求值证券的身份（独立预览＝parseTdxSymbol 的结果）。 */
  identity: FormulaSecurityIdentity | null
  /** 独立预览没有训练推进时点。 */
  observation: FormulaObservationPoint | null
  /** 独立预览没有训练日期偏移（恒为 null）：跨品种序列按真实日历日对齐。 */
  dateOffsetDays: number | null
  warnings: string[]
}

export interface FormulaData {
  bars: FormulaBar[]
  dates: string[]
  source: 'training' | 'tdx'
  contextMode: 'training' | 'masked' | 'standalone'
  note: string
  stockContext: StockContext | null
  /** 被求值证券的身份（训练＝训练行的市场与代码；独立＝parseTdxSymbol 的结果）。 */
  identity: FormulaSecurityIdentity | null
  /** 训练推进时点（独立上下文为 null）：跨品种引用按此截断。 */
  observation: FormulaObservationPoint | null
  /** 随机训练（隐藏时间）会话的日期偏移天数：主图与跨品种序列都按它平移日历标签；其余一律 null。 */
  dateOffsetDays: number | null
  warnings: string[]
}

/** 本地日历日 → 本地午夜毫秒（引擎 HY_INDEX 系列/跨周期按本地日历日对齐的配套约定） */
export function timestampOfDate(date: string): number {
  const [year, month, day = 1] = date.split('-').map(Number)
  return new Date(year, month - 1, day).getTime()
}

export function toFormulaBars(rows: KlineBar[], timeframe: Timeframe = '1D', publishedLabelOnly = false): FormulaBar[] {
  return rows.map(bar => ({
    timestamp: timestampOfDate(bar.date),
    ...(timeframe === '1D' ? {} : { periodEndTimestamp: publishedLabelOnly ? timestampOfDate(bar.date) : bar.periodEndDate ? timestampOfDate(bar.periodEndDate) : null }),
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    amount: bar.amount,
  }))
}

/** 本地午夜毫秒 → 本地日历日（timestampOfDate 的逆运算；补零成 ISO 形状供 shiftDate 解析）。 */
export function dateOfTimestamp(ms: number): string {
  const d = new Date(ms)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

/**
 * 随机训练（隐藏时间）下的序列标签平移：把 bar 的日历标签按与主图相同的偏移整体平移。
 *
 * 只平移**标签**，不改变取数范围——调用方仍按真实推进日截断，否则会把推进日之后的数据带进训练。
 * 与主图同口径：主图在隐藏时间的会话里按「只披露标签」处理（periodEndTimestamp＝该柱的平移后标签），
 * 这里对跨品种序列取同一口径，保证两条序列同轴。
 */
export function shiftFormulaBars(bars: FormulaBar[], offsetDays: number | null | undefined): FormulaBar[] {
  if (!hasTrainingDateOffset(offsetDays ?? null)) return bars
  const days = offsetDays as number
  return bars.map(bar => {
    const timestamp = timestampOfDate(shiftDate(dateOfTimestamp(bar.timestamp), days))
    return {
      ...bar,
      timestamp,
      ...(bar.periodEndTimestamp === undefined ? {} : { periodEndTimestamp: timestamp }),
    }
  })
}

interface TrainingObservation {
  trainingId: number
  currentDate: string
  currentPhase: TrainingPhase
}

type TrainingFormulaRow = TrainingObservation & SnapshotBearingRow & {
  name: string
  status: string
  blind: number
  randomMode: string | null
  offsetDays: number | null
}

/** 与原始行情接口同一边界：运行中只允许读取当前局已披露的行情。 */
export function assertFormulaDataAccess(database: DatabaseSync, trainingId: number | null): void {
  const active = database.prepare("SELECT id FROM trainings WHERE status = 'running' ORDER BY id DESC LIMIT 1").get()
  if (active && Number(active.id) !== trainingId) {
    throw new FormulaStoreError('训练进行中，公式只能读取当前训练已披露的行情', 409)
  }
}

function readTrainingObservation(database: DatabaseSync, trainingId: number): TrainingFormulaRow {
  assertFormulaDataAccess(database, trainingId)
  const row = database.prepare(`
    SELECT id, id AS trainingId, code, market, name, status, blind, start_date,
      "current_date", planned_end, created_at, snapshot_id,
      COALESCE("current_date", start_date) AS currentDate, current_phase AS currentPhase,
      random_mode AS randomMode, random_time_offset_days AS offsetDays
    FROM trainings WHERE id = ?
  `).get(trainingId) as unknown as TrainingFormulaRow | undefined
  if (!row) throw new FormulaStoreError('训练不存在', 404)
  return row
}

/** 拒绝跨越推进或揭示时点的读取，避免把两次观察混进同一个结果。 */
function assertSameObservation(database: DatabaseSync, before: TrainingFormulaRow): void {
  const after = readTrainingObservation(database, before.trainingId)
  if (after.status !== before.status || after.currentDate !== before.currentDate || after.currentPhase !== before.currentPhase ||
      after.blind !== before.blind || after.randomMode !== before.randomMode || after.offsetDays !== before.offsetDays ||
      after.snapshot_id !== before.snapshot_id || after.market !== before.market || after.code !== before.code || after.name !== before.name) {
    throw new FormulaStoreError('训练观察时点已变化，请重试公式求值', 409)
  }
}

function isMasked(row: TrainingFormulaRow): boolean {
  return row.status === 'running' && (row.blind === 1 || row.randomMode !== null)
}

function rethrowTrainingReadFailure(error: unknown, row: TrainingFormulaRow): never {
  const masked = isMasked(row)
  // Keep the chart's status/code but never forward the persisted facts on formula routes.
  // The random-training response hook only covers /api/trainings, not /api/formulas.
  if (error instanceof HttpError && error.code?.startsWith('TRAINING_SNAPSHOT_')) {
    throw new HttpError(error.statusCode, masked ? '训练行情快照不可用，无法求值或读取公式证券上下文' : error.message, error.code)
  }
  const detail = masked ? '' : '：' + (error instanceof Error ? error.message : String(error))
  throw new FormulaStoreError('训练行情读取失败' + detail, 422)
}

export async function trainingFormulaContext(database: DatabaseSync, config: AppConfig, trainingId: number) {
  const row = readTrainingObservation(database, trainingId)
  if (isMasked(row)) throw new FormulaStoreError('随机训练或盲训中不提供证券上下文', 403)
  try {
    snapshotMarketDataOf(database, config, row)
  } catch (error) {
    rethrowTrainingReadFailure(error, row)
  }
  const result = await buildStockContext(config, row, row, row.market as TdxMarket)
  assertSameObservation(database, row)
  return { ...result, observation: { trainingId, currentDate: row.currentDate, currentPhase: row.currentPhase } }
}

/**
 * 训练图公式数据源上下文（V14-FORMULA-12）：只取训练行的身份、推进时点与随机偏移，不取行情。
 * 闸门与 trainingFormulaData 同源：readTrainingObservation 内含 assertFormulaDataAccess。
 */
export interface TrainingFormulaSourceContext {
  contextMode: 'training' | 'masked'
  identity: FormulaSecurityIdentity
  observation: FormulaObservationPoint
  /** 随机训练（隐藏时间）的日期偏移天数；其余为 null。 */
  dateOffsetDays: number | null
}

function assertChartObservation(row: TrainingFormulaRow, days: number | null, at?: ChartObservation): void {
  const publicDate = row.status === 'running' && row.blind === 1 ? null
    : days === null ? row.currentDate : shiftDate(row.currentDate, days)
  if (at && (at.status !== row.status || at.blind !== (row.blind === 1) ||
      at.randomMode !== (row.status === 'running' ? row.randomMode : null) || at.currentPhase !== row.currentPhase || at.currentDate !== publicDate ||
      (publicDate === null && at.blindStep !== blindObservationVersion(row, row.currentPhase, row.offsetDays)))) {
    throw new FormulaStoreError('训练时点或披露状态已变化，请刷新图表后再预览', 409)
  }
}

export function trainingFormulaSourceContext(database: DatabaseSync, trainingId: number, at?: ChartObservation): TrainingFormulaSourceContext {
  const row = readTrainingObservation(database, trainingId)
  const session = randomSessionOf(database, trainingId)
  const days = session?.hideTime ? session.offsetDays : null
  if (session?.hideTime && !hasTrainingDateOffset(days)) throw new FormulaStoreError('训练时间遮蔽不可用，无法取公式数据源', 409)
  assertChartObservation(row, days, at)
  return {
    contextMode: isMasked(row) ? 'masked' : 'training',
    identity: { market: row.market as TdxMarket, code: row.code },
    observation: { currentDate: row.currentDate, currentPhase: row.currentPhase },
    dateOffsetDays: days,
  }
}

/** 训练上下文：必须先截断至推进日、再复权、再聚合（trainingBars 既有唯一链路） */
export async function trainingFormulaData(database: DatabaseSync, config: AppConfig, trainingId: number, timeframe: Timeframe, limit: number, preview?: { observation?: ChartObservation }): Promise<FormulaData> {
  const row = readTrainingObservation(database, trainingId)
  const session = randomSessionOf(database, trainingId)
  const at = preview?.observation
  const days = session?.hideTime ? session.offsetDays : null
  if (session?.hideTime && !hasTrainingDateOffset(days)) throw new FormulaStoreError('训练时间遮蔽不可用，无法试算', 409)
  assertChartObservation(row, days, at)
  // Rounding a shifted calendar day back to YYYY-MM can reproduce the original month key.
  if (session?.hideTime && timeframe === '1M') {
    throw new FormulaStoreError('隐藏时间的训练中月线公式暂不可用，请切到日线或周线', 403)
  }
  let series: Awaited<ReturnType<typeof trainingBars>>
  try {
    series = await trainingBars(database, config, trainingId, timeframe, 250)
    const count = preview?.observation?.count ?? (preview ? limit : 0)
    if (count > series.length && series.length === trainingLoadBars(250)) {
      const earlier = await trainingBarsBefore(database, config, trainingId, timeframe, series[0].date, count-series.length)
      series = [...earlier.bars, ...series]
    }
  } catch (error) {
    rethrowTrainingReadFailure(error, row)
  }
  const bars = at?.count !== undefined ? series.slice(-at.count) : preview ? series : series.slice(-limit)
  const warnings: string[] = []
  if (limit > bars.length) warnings.push('训练上下文本次最多返回 ' + bars.length + ' 根（请求 limit=' + limit + '，已按实际行情截断）')
  const context = isMasked(row) ? null : await buildStockContext(config, row, row, row.market as TdxMarket)
  assertSameObservation(database, row)
  const publishedLabelOnly = session?.hideTime || (row.status === 'running' && row.blind === 1)
  if (publishedLabelOnly && timeframe !== '1D') warnings.push(`日期字段按已披露的${timeframe === '1W' ? '周' : '月'}标签计算，不提供该柱末交易日`)
  if (session) warnings.push('随机训练会话：公式按会话已披露的行情和日历求值，不注入证券上下文')
  // DATE/MONTH 等会把时间转成数字。输入必须和训练图表用同一个偏移后的日历，不能只遮蔽响应日期。
  const disclosed = days === null ? bars : bars.map(bar => ({
    ...bar,
    date: shiftDate(bar.date, days),
  }))
  if (at?.count !== undefined && (at.count !== disclosed.length ||
    at.firstDate !== disclosed[0]?.date || at.lastDate !== disclosed.at(-1)?.date)) {
    throw new FormulaStoreError('图表周期、历史窗口或训练时点已变化，请刷新图表后再预览', 409)
  }
  return {
    bars: toFormulaBars(disclosed, timeframe, publishedLabelOnly),
    dates: disclosed.map(bar => bar.date),
    source: 'training', contextMode:isMasked(row) ? 'masked' : 'training',
    note: '训练上下文：已按推进日截断→复权→聚合（trainingBars 唯一链路）',
    stockContext: context?.context ?? null,
    identity: { market: row.market as TdxMarket, code: row.code },
    observation: { currentDate: row.currentDate, currentPhase: row.currentPhase },
    dateOffsetDays: days,
    warnings: [...(context?.warnings ?? []), ...warnings],
  }
}

/**
 * 前复权完整日线（V14-PREVIEW-MERGE-01，用户 2026-12-08 拍板）。
 * 基准日＝本机该品种自己最后一根日线的日期：独立预览与独立行情接口必须同一价格基准，
 * 不借用训练推进日，也不新增显式基准日参数。权息事件先确保缓存新鲜再取，与训练链同一来源。
 */
async function forwardAdjustedDaily(
  database: DatabaseSync, config: AppConfig, market: TdxMarket, code: string, daily: DayBar[],
): Promise<DayBar[]> {
  if (!daily.length) return daily
  try {
    await ensureAdjustmentCache(database, config)
  } catch {
    // 本机权息缓存不可读（例如没有 T0002/hq_cache/gbbq）：不阻断预览，按库里已有的事件复权；
    // 没有事件时前复权是恒等变换，与「不复权」同值——绝不用未来事件或别的品种的事件顶替。
  }
  const events = loadAdjustmentEvents(database, market, code)
  return applyForwardAdjustment(daily, events, daily[daily.length - 1].date)
}

/** 唯一的本机日线读取点：独立证券求值与独立预览共用（周/月聚合统一走 aggregateBars）。 */
async function readStockDayFile(config: AppConfig, symbol: string): Promise<{ parsed: ReturnType<typeof parseTdxSymbol>; daily: DayBar[] }> {
  if (!config.tdxRoot) throw new FormulaStoreError('TDX 目录未配置；独立证券求值不可用', 503)
  let parsed: ReturnType<typeof parseTdxSymbol>
  try {
    parsed = parseTdxSymbol(symbol)
  } catch (error) {
    throw new FormulaStoreError('code 非法：' + (error instanceof Error ? error.message : String(error)), 400)
  }
  const dayPath = join(config.tdxRoot, 'vipdoc', parsed.market, 'lday', parsed.market + parsed.code + '.day')
  let daily: DayBar[]
  try {
    daily = await readDayFileRange(dayPath)
  } catch {
    throw new FormulaStoreError('日线缺失或不可读：vipdoc/' + parsed.market + '/lday/' + parsed.market + parsed.code + '.day', 404)
  }
  return { parsed, daily }
}

/** 独立证券上下文：TDX 日线最近 N 根（不复权；响应显式声明，避免冒充训练空间） */
export async function tdxFormulaData(database: DatabaseSync, config: AppConfig, symbol: string, limit: number): Promise<FormulaData> {
  assertFormulaDataAccess(database, null)
  const { parsed, daily } = await readStockDayFile(config, symbol)
  const rows = daily.slice(-limit)
  const name = (database.prepare('SELECT name FROM stocks WHERE market = ? AND code = ?').get(parsed.market, parsed.code) as unknown as { name: string } | undefined)?.name ?? ''
  const context = await buildStockContext(config, standaloneIdentity(parsed, symbol, name), undefined, parsed.market)
  assertFormulaDataAccess(database, null)
  return {
    bars: toFormulaBars(rows),
    dates: rows.map(bar => bar.date),
    source: 'tdx', contextMode:'standalone',
    note: '独立证券上下文：TDX 日线最近 ' + rows.length + ' 根，不复权（未经过训练截断/复权链）',
    stockContext: context.context,
    identity: { market: parsed.market, code: parsed.code },
    observation: null,
    dateOffsetDays: null,
    warnings: context.warnings,
  }
}

/**
 * 独立预览取数（V14-PREVIEW-02）：与训练完全解耦的只读路径。
 * 不读训练状态、不用训练快照、不回落训练已披露行情；覆盖该证券全部历史日线，
 * 周/月由同一份日线经 aggregateBars 聚合。省略 limit 即取全历史（不得静默截断）。
 */
export async function independentFormulaData(
  database: DatabaseSync, config: AppConfig, symbol: string, timeframe: Timeframe, limit?: number,
): Promise<IndependentFormulaData> {
  const { parsed, daily } = await readStockDayFile(config, symbol)
  // V14-PREVIEW-MERGE-01：全量日线先按该品种自己的末日做前复权，再聚合——
  // 周/月口径与行情接口一致（同一 aggregateBars，includePeriodEnd 只补柱末交易日，不改日期键）。
  const adjusted = await forwardAdjustedDaily(database, config, parsed.market, parsed.code, daily)
  const aggregated = aggregateBars(adjusted, timeframe, true)
  const totalBars = aggregated.length
  const window = limit === undefined || limit >= totalBars ? aggregated : aggregated.slice(-limit)
  const name = (database.prepare('SELECT name FROM stocks WHERE market = ? AND code = ?').get(parsed.market, parsed.code) as unknown as { name: string } | undefined)?.name ?? ''
  const context = await buildStockContext(config, standaloneIdentity(parsed, symbol, name), undefined, parsed.market)
  return {
    bars: toFormulaBars(window, timeframe),
    dates: window.map(bar => bar.date),
    totalBars,
    returnedBars: window.length,
    truncated: window.length < totalBars,
    // 口径（第五轮按 root 裁决）：实际裁短才算窗口——显式传了 limit 且该 limit 小于全量根数。
    // limit 不小于全量根数时窗口等于全历史，不算窗口重算（数值与全历史同源）。
    windowed: limit !== undefined && limit < totalBars,
    contextMode: 'standalone',
    note: '独立预览：TDX 全部历史日线（前复权，基准日＝本机该品种最后一根日线）→ aggregateBars 聚合；与训练完全解耦（不读训练状态/快照/已披露行情）',
    stockContext: context.context,
    identity: { market: parsed.market, code: parsed.code },
    observation: null,
    dateOffsetDays: null,
    warnings: context.warnings,
  }
}

/** A bare symbol selects a data-file route; that default is not independent proof of a venue. */
export function standaloneIdentity(parsed: ReturnType<typeof parseTdxSymbol>, input: string, name: string) {
  return { code: parsed.code, name, ...(input.trim().toLowerCase() === parsed.symbol ? { market: parsed.market } : {}) }
}

export type StockContext = {
  code: string
  market?: string
  name: string
  industry: { name: string; blockCode: string | null; indexCode: string | null } | null
  industryIndexBars?: FormulaBar[]
  /** 地域名（DYBLOCK）：本机板块成员表的现势归属。 */
  regionName?: string
  /** 概念名（GNBLOCK）：本机板块成员表的现势归属；一只证券属于多个概念板块时取定义顺序里的第一个。 */
  conceptName?: string
  /** 风格名（FGBLOCK）：口径同概念名。 */
  styleName?: string
}

type StockContextResult = { context: StockContext; warnings: string[]; reason?: string }

/**
 * 独立证券与训练共用行业降级语义；仅训练路径带观察时点并截断指数。
 *
 * 地域/概念/风格名（DYBLOCK/GNBLOCK/FGBLOCK）与 INBLOCK 同源：读本机板块成员表（现势归属），
 * 与行业目录互不依赖——行业目录不可读时这三项照常提供。是否允许用现势数据由引擎按 contextMode
 * 与方言施加闸门（见 web/src/formula-engine/capabilities.ts），这里只负责如实提供。
 *
 * blockMarket：本次行情实际取自哪个市场（训练行或日线文件路由的结果）。上下文里的 market 字段
 * 仍按既有口径省略（裸代码的路由默认值不是市场归属的独立证据），但板块成员表按「市场+代码」建索引，
 * 必须用实际读到日线的那个市场，否则概念/风格名会整片取不到。
 */
export async function buildStockContext(config: AppConfig, identity: Pick<StockContext,'code'|'market'|'name'>, at?: TrainingObservation, blockMarket?: TdxMarket): Promise<StockContextResult> {
  const { code, market, name } = identity
  const context: StockContext = { code, name, ...(market === undefined ? {} : {market}), industry: null }
  const warnings: string[] = []
  if (config.tdxRoot) {
    try {
      const snapshot = await loadCachedBlockSnapshot(config.tdxRoot)
      for (const warning of snapshot.warnings) if (!warnings.includes(warning)) warnings.push(warning)
      const regionName = snapshot.regionNames.get(code)
      if (regionName) context.regionName = regionName
      const venue = blockMarket ?? (market as TdxMarket | undefined)
      if (venue) {
        const concepts = blockNamesByCategory(snapshot, venue, code, 'concept')
        if (concepts.length > 0) context.conceptName = concepts[0]
        if (concepts.length > 1) {
          warnings.push(`该证券属于 ${concepts.length} 个概念板块，GNBLOCK 只返回定义顺序里的第一个「${concepts[0]}」（通达信另有 GNBLOCKNUM 等个数函数，本训练器未实现）`)
        }
        const styles = blockNamesByCategory(snapshot, venue, code, 'style')
        if (styles.length > 0) context.styleName = styles[0]
        if (styles.length > 1) {
          warnings.push(`该证券属于 ${styles.length} 个风格板块，FGBLOCK 只返回定义顺序里的第一个「${styles[0]}」（通达信另有 FGBLOCKNUM 等个数函数，本训练器未实现）`)
        }
      } else {
        warnings.push('未确认该证券的市场归属：概念/风格板块名不可用（GNBLOCK/FGBLOCK 将如实报缺）')
      }
    } catch {
      warnings.push('本机板块成员表读取失败：地域/概念/风格名不可用（DYBLOCK/GNBLOCK/FGBLOCK 将如实报缺）')
    }
  }
  const unavailable = (reason: string, warning = reason): StockContextResult => ({ context, reason, warnings: [...warnings, warning] })
  if (!config.tdxRoot) return unavailable('未配置 TDX 目录；证券代码不依赖行业目录；行业上下文函数不可用')
  const catalog = await loadIndustryCatalog(config)
  if (!catalog.ok) return unavailable(catalog.reason, '行业目录不可读：' + catalog.reason)
  const entry = industryByCode(catalog.catalog).get(code)
  if (!entry) return unavailable(`行业目录中未找到 ${code} 的行业归属（tdxhy.cfg 无该代码的成员行）`)
  const indexCode = /^880\d{3}$/.test(entry.id) ? 'sh' + entry.id : null
  context.industry = { name: entry.name, blockCode: entry.blockCode ?? null, indexCode }
  if (!indexCode) return unavailable(`行业 ${entry.name} 的目录 id（${entry.id}）不是 880 指数代码，无法定位行业指数日线`)
  try {
    const daily = await readDayFileRange(join(config.tdxRoot, 'vipdoc', 'sh', 'lday', indexCode + '.day'))
    // .day range lookup assumes sorted records; the training cutoff must hold even when a file is not sorted.
    const disclosed = at
      ? daily.filter(bar => at.currentPhase === 'open' ? bar.date < at.currentDate : bar.date <= at.currentDate)
        .sort((a, b) => a.date.localeCompare(b.date))
      : daily
    context.industryIndexBars = toFormulaBars(disclosed)
    return { context, warnings }
  } catch {
    return unavailable('行业指数日线缺失或不可读：vipdoc/sh/lday/' + indexCode + '.day')
  }
}

/**
 * 本机现势快照（财务 base.dbf、板块成员表）的进程内缓存。
 *
 * 通达信运行时会改写这些文件，因此只做短 TTL 复用，不做永久快照；
 * 读取成功才写缓存，读取失败不写（下次请求重试），绝不伪造数值。
 */
export const SNAPSHOT_TTL_MS = 5 * 60 * 1000

interface SnapshotCacheEntry<T> {
  value?: T
  loadedAt: number
  inflight?: Promise<T>
}

function cachedSnapshot<T>(cache: Map<string, SnapshotCacheEntry<T>>, key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now()
  const entry = cache.get(key)
  if (entry?.value !== undefined && now - entry.loadedAt < SNAPSHOT_TTL_MS) return Promise.resolve(entry.value)
  if (entry?.inflight) return entry.inflight
  const inflight = load()
    .then(value => { cache.set(key, { value, loadedAt: Date.now() }); return value })
    .catch(error => { cache.set(key, { loadedAt: 0 }); throw error })
  cache.set(key, { loadedAt: 0, inflight })
  return inflight
}

const financeSnapshotCache = new Map<string, SnapshotCacheEntry<FinanceSnapshot>>()
const blockSnapshotCache = new Map<string, SnapshotCacheEntry<BlockSnapshot>>()

/** 本机财务快照（base.dbf）进程内缓存；读取失败不缓存，允许下次重试。 */
export function loadCachedFinanceSnapshot(tdxRoot: string): Promise<FinanceSnapshot> {
  return cachedSnapshot(financeSnapshotCache, tdxRoot, () => loadFinanceSnapshot(tdxRoot))
}

/** 本机板块快照进程内缓存；读取失败不缓存，允许下次重试。 */
export function loadCachedBlockSnapshot(tdxRoot: string): Promise<BlockSnapshot> {
  return cachedSnapshot(blockSnapshotCache, tdxRoot, () => loadBlockSnapshot(tdxRoot))
}

/**
 * 该 6 位代码在本机哪些市场有日线（sz/sh/bj）：跨品种引用的市场解析依据。
 * TDX 目录按日线文件判存在（与 MarketDataReader 的读取路径同源，不必整文件读一遍）；
 * 没有 TDX 目录时退化为用读取器探测。
 */
export async function marketsWithDailyFile(tdxRoot: string | null, reader: MarketDataReader, code: string): Promise<TdxMarket[]> {
  const found: TdxMarket[] = []
  for (const market of ['sz', 'sh', 'bj'] as const) {
    if (tdxRoot) {
      const path = join(tdxRoot, 'vipdoc', market, 'lday', market + code + '.day')
      try {
        const info = await stat(path)
        if (info.isFile()) found.push(market)
      } catch {
        // 该市场没有该代码的日线
      }
      continue
    }
    try {
      const bars = await reader.readBars(market, code)
      if (bars.length) found.push(market)
    } catch {
      // 该市场没有该代码的日线
    }
  }
  return found
}
