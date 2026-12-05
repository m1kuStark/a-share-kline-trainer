import type { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import type { AppConfig } from '../config.js'
import { blindObservationVersion, hasTrainingDateOffset, trainingBars, trainingBarsBefore, trainingLoadBars, type TrainingPhase } from '../train/engine.js'
import { HttpError } from '../train/http-error.js'
import { snapshotMarketDataOf, type SnapshotBearingRow } from '../train/snapshot-access.js'
import { randomSessionOf, shiftDate } from '../train/random-mode.js'
import type { KlineBar, Timeframe } from '../tdx/kline.js'
import { readDayFileRange, type DayBar } from '../tdx/dayfile.js'
import { parseTdxSymbol } from '../tdx/symbol.js'
import { industryByCode, loadIndustryCatalog } from '../tdx/industry.js'
import { FormulaStoreError } from './storage.js'
import type { ChartObservation, FormulaBar } from './types.js'

export interface FormulaData {
  bars: FormulaBar[]
  dates: string[]
  source: 'training' | 'tdx'
  contextMode: 'training' | 'masked' | 'standalone'
  note: string
  stockContext: StockContext | null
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
  const result = await buildStockContext(config, row, row)
  assertSameObservation(database, row)
  return { ...result, observation: { trainingId, currentDate: row.currentDate, currentPhase: row.currentPhase } }
}

/** 训练上下文：必须先截断至推进日、再复权、再聚合（trainingBars 既有唯一链路） */
export async function trainingFormulaData(database: DatabaseSync, config: AppConfig, trainingId: number, timeframe: Timeframe, limit: number, preview?: { observation?: ChartObservation }): Promise<FormulaData> {
  const row = readTrainingObservation(database, trainingId)
  const session = randomSessionOf(database, trainingId)
  const at = preview?.observation
  const days = session?.hideTime ? session.offsetDays : null
  if (session?.hideTime && !hasTrainingDateOffset(days)) throw new FormulaStoreError('训练时间遮蔽不可用，无法试算', 409)
  const publicDate = row.status === 'running' && row.blind === 1 ? null
    : days === null ? row.currentDate : shiftDate(row.currentDate, days)
  if (at && (at.status !== row.status || at.blind !== (row.blind === 1) ||
      at.randomMode !== (row.status === 'running' ? row.randomMode : null) || at.currentPhase !== row.currentPhase || at.currentDate !== publicDate ||
      (publicDate === null && at.blindStep !== blindObservationVersion(row, row.currentPhase, row.offsetDays)))) {
    throw new FormulaStoreError('训练时点或披露状态已变化，请刷新图表后再预览', 409)
  }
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
  const context = isMasked(row) ? null : await buildStockContext(config, row, row)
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
    warnings: [...(context?.warnings ?? []), ...warnings],
  }
}

/** 独立证券上下文：TDX 日线最近 N 根（不复权；响应显式声明，避免冒充训练空间） */
export async function tdxFormulaData(database: DatabaseSync, config: AppConfig, symbol: string, limit: number): Promise<FormulaData> {
  assertFormulaDataAccess(database, null)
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
  const rows = daily.slice(-limit)
  const name = (database.prepare('SELECT name FROM stocks WHERE market = ? AND code = ?').get(parsed.market, parsed.code) as unknown as { name: string } | undefined)?.name ?? ''
  const context = await buildStockContext(config, standaloneIdentity(parsed, symbol, name))
  assertFormulaDataAccess(database, null)
  return {
    bars: toFormulaBars(rows),
    dates: rows.map(bar => bar.date),
    source: 'tdx', contextMode:'standalone',
    note: '独立证券上下文：TDX 日线最近 ' + rows.length + ' 根，不复权（未经过训练截断/复权链）',
    stockContext: context.context,
    warnings: context.warnings,
  }
}

/** A bare symbol selects a data-file route; that default is not independent proof of a venue. */
export function standaloneIdentity(parsed: ReturnType<typeof parseTdxSymbol>, input: string, name: string) {
  return { code: parsed.code, name, ...(input.trim().toLowerCase() === parsed.symbol ? { market: parsed.market } : {}) }
}

type StockContext = {
  code: string
  market?: string
  name: string
  industry: { name: string; blockCode: string | null; indexCode: string | null } | null
  industryIndexBars?: FormulaBar[]
}

type StockContextResult = { context: StockContext; warnings: string[]; reason?: string }

/** 独立证券与训练共用行业降级语义；仅训练路径带观察时点并截断指数。 */
export async function buildStockContext(config: AppConfig, identity: Pick<StockContext,'code'|'market'|'name'>, at?: TrainingObservation): Promise<StockContextResult> {
  const { code, market, name } = identity
  const context: StockContext = { code, name, ...(market === undefined ? {} : {market}), industry: null }
  const unavailable = (reason: string, warning = reason): StockContextResult => ({ context, reason, warnings: [warning] })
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
    return { context, warnings: [] }
  } catch {
    return unavailable('行业指数日线缺失或不可读：vipdoc/sh/lday/' + indexCode + '.day')
  }
}
