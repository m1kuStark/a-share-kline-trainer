import { isDayDate, type DayBar } from './dayfile.js'
import { applyForwardAdjustment, type AdjustmentEvent } from './gbbq.js'
import { aggregateBars, type Timeframe } from './kline.js'
import type { MarketDataReader } from '../data/reader.js'
import type { TdxMarket } from './stocks.js'
import { toFormulaBars } from '../formulas/data.js'
import type { FormulaBar } from '../formulas/types.js'

/**
 * 跨品种引用（公式里引用另一个品种的日线）。
 *
 * 口径链与被评估的主证券完全一致：
 * 1. 取该品种的原始日线（未复权、未聚合），走与主证券同一个 MarketDataReader；
 * 2. 按推进日/截止日截断（open 阶段不含当日，close 阶段含当日）；
 * 3. 前复权（基准＝截断日），权息事件同样来自该 reader；
 * 4. 按周期聚合（周/月口径与 [kline.ts](./kline.ts) 的 aggregateBars 一致）。
 *
 * 返回的 bar 形状与引擎的 FormulaBar 一致（open/high/low/close/volume/amount/timestamp），
 * 成交量单位与主证券相同（.day 原始整数股数，不做换手或取单精度）。
 */

/** 跨品种行情不可用：品种不存在、不可读，或截断之后没有数据。 */
export class CrossSymbolUnavailableError extends Error {
  readonly code = 'CROSS_SYMBOL_UNAVAILABLE'
  constructor(message: string) {
    super(message)
    this.name = 'CrossSymbolUnavailableError'
  }
}

export interface CrossSymbolQuery {
  /** 截断日（含），YYYY-MM-DD；缺省＝不截断。 */
  cutoff?: string
  /** 截断口径：open＝只含截断日之前的日线，close＝含截断日（与训练推进阶段一致）。 */
  phase?: 'open' | 'close'
  /** 聚合周期；缺省 1D。 */
  timeframe?: Timeframe
  /** 复权方式；缺省 forward（与训练默认复权一致）。 */
  adjust?: 'forward' | 'raw'
  /** 只保留最近 N 根（聚合之后）。 */
  limit?: number
}

export interface CrossSymbolSeries {
  market: TdxMarket
  code: string
  /** 引擎可直接消费的 bar 序列。 */
  bars: FormulaBar[]
  /** 截断聚合后的总根数。 */
  totalBars: number
  /** 是否按 limit 裁短。 */
  truncated: boolean
}

/**
 * 读取另一个品种的日线序列。
 * 品种不存在或截断后无数据时抛 CrossSymbolUnavailableError（不返回空数组冒充）。
 */
export async function readCrossSymbolSeries(
  reader: MarketDataReader,
  market: TdxMarket,
  code: string,
  query: CrossSymbolQuery = {},
): Promise<CrossSymbolSeries> {
  const timeframe = query.timeframe ?? '1D'
  const phase = query.phase ?? 'close'
  const cutoff = query.cutoff
  if (cutoff !== undefined && !isDayDate(cutoff)) {
    throw new CrossSymbolUnavailableError('跨品种截断日非法：' + cutoff)
  }

  let daily: DayBar[]
  try {
    daily = await reader.readBars(market, code)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new CrossSymbolUnavailableError('跨品种行情不可读：' + market + code + '（' + detail + '）')
  }
  if (!daily.length) {
    throw new CrossSymbolUnavailableError('跨品种行情无记录：' + market + code)
  }

  const upto = cutoff === undefined
    ? daily
    : daily.filter(bar => (phase === 'open' ? bar.date < cutoff : bar.date <= cutoff))
  if (!upto.length) {
    throw new CrossSymbolUnavailableError(
      '跨品种行情在截断日之前没有可用的日线：' + market + code + '（' + (cutoff ?? '') + '）',
    )
  }

  let adjusted = upto
  if (query.adjust !== 'raw') {
    // 与训练链同口径：先保证权息缓存新鲜，再取该品种自己的权息事件。
    await reader.ensureCaches()
    const events: AdjustmentEvent[] = await reader.readActions(market, code)
    adjusted = applyForwardAdjustment(upto, events, cutoff ?? upto.at(-1)?.date)
  }

  const aggregated = aggregateBars(adjusted, timeframe, true)
  const totalBars = aggregated.length
  const limited = query.limit !== undefined && query.limit >= 0 && query.limit < totalBars
    ? aggregated.slice(-query.limit)
    : aggregated

  return {
    market,
    code,
    bars: toFormulaBars(limited, timeframe),
    totalBars,
    truncated: limited.length < totalBars,
  }
}