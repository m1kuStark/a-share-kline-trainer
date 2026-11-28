import type { DayBar } from '../tdx/dayfile.js'
import type { AdjustmentEvent } from '../tdx/gbbq.js'

/** 涨停起点模式固定推进根数（用户 2026-11-28 口径：不额外限制事件前可见 K 线）。 */
export const LIMIT_UP_START_BARS = 20
/** 事件日前至少保留的本地日 K 根数（B 筛选口径）。 */
export const LIMIT_UP_MIN_HISTORY = 20

export type LimitUpBoard = 'sh_main' | 'sz_main' | 'chinext' | 'star' | 'bse' | 'other'

export interface LimitUpEvent {
  /** 涨停日 E 在 bars 中的下标 */
  eventIndex: number
  /** 起点 S＝E 的下一交易日在下标 */
  startIndex: number
  eventDate: string
  startDate: string
  limitPct: number
  /** E 为一字板（开高低收均为涨停价） */
  oneWord: boolean
}

export interface FindLimitUpOptions {
  /** 只保留事件日不早于该日期的涨停（最近 5 年等窗口由调用方计算） */
  fromDate?: string
  /** 事件日之前至少多少根本地日 K；默认 LIMIT_UP_MIN_HISTORY */
  minHistory?: number
  /** 起点之后必须存在的可推进根数；默认 LIMIT_UP_START_BARS */
  tradeBars?: number
}

/** A 股板块口径（B 筛选：北交所整体排除，ST 由名称过滤，不进入本函数）。 */
export function boardOf(code: string): LimitUpBoard {
  if (/^(600|601|603|605)\d{3}$/.test(code)) return 'sh_main'
  if (/^(000|001|002|003)\d{3}$/.test(code)) return 'sz_main'
  if (/^(300|301)\d{3}$/.test(code)) return 'chinext'
  if (/^(688|689)\d{3}$/.test(code)) return 'star'
  if (/^(?:[48]\d{5}|92\d{4})$/.test(code)) return 'bse'
  return 'other'
}

/**
 * 按用户拍板口径取当日涨跌幅限制：沪/深主板 10%；创业板 2020-08-24 前 10%、之后 20%；
 * 科创板 20%；北交所 30%（整体排除，仅保留函数完整性）；其他品种返回 null。
 */
export function limitPctFor(code: string, date: string): number | null {
  switch (boardOf(code)) {
    case 'sh_main':
    case 'sz_main':
      return 10
    case 'chinext':
      return date < '2020-08-24' ? 10 : 20
    case 'star':
      return 20
    case 'bse':
      return 30
    default:
      return null
  }
}

/** 交易所口径的涨停价：以前收为基准按分为单位四舍五入。 */
export function limitPriceCents(prevClose: number, pct: number): number {
  if (!Number.isFinite(prevClose) || prevClose <= 0) return Number.NaN
  return Math.round(Math.round(prevClose * 100) * (100 + pct) / 100)
}

function closedAtLimit(prevClose: number, bar: DayBar, pct: number): boolean {
  const limit = limitPriceCents(prevClose, pct)
  return Number.isFinite(limit) && Math.round(bar.close * 100) === limit
}

/**
 * 找出可用的涨停事件：E 收盘封板、S＝E 下一交易日收盘可交易（非停牌、非收盘封板、非权息日），
 * 且 S 之后有足够推进根数。连续板只把首板作为事件；E 为一字板时标记但保留。
 * 结果按时间升序返回，事件间互不重叠不需要，由调用方抽样。
 */
export function findLimitUpEvents(
  code: string,
  bars: DayBar[],
  actions: AdjustmentEvent[],
  options: FindLimitUpOptions = {},
): LimitUpEvent[] {
  if (boardOf(code) === 'bse' || boardOf(code) === 'other') return []
  const minHistory = options.minHistory ?? LIMIT_UP_MIN_HISTORY
  const tradeBars = options.tradeBars ?? LIMIT_UP_START_BARS
  const actionDates = new Set(actions.map(item => item.date))
  const out: LimitUpEvent[] = []
  for (let index = Math.max(1, minHistory); index < bars.length - tradeBars; index++) {
    const event = bars[index]
    const prev = bars[index - 1]
    if (!event || !prev || event.volume <= 0 || prev.close <= 0) continue
    if (actionDates.has(event.date)) continue
    const pct = limitPctFor(code, event.date)
    if (pct === null || !closedAtLimit(prev.close, event, pct)) continue
    // 连续板：E 的前一根已是涨停，则 E 不是首板，不作为事件。
    if (index >= 2) {
      const prevPct = limitPctFor(code, prev.date)
      if (prevPct !== null && prev.volume > 0 && closedAtLimit(bars[index - 2].close, prev, prevPct)) continue
    }
    const startIndex = index + 1
    if (startIndex + tradeBars > bars.length) continue
    const start = bars[startIndex]
    if (!start || start.volume <= 0 || actionDates.has(start.date)) continue
    const startPct = limitPctFor(code, start.date)
    if (startPct !== null && closedAtLimit(event.close, start, startPct)) continue
    if (options.fromDate !== undefined && event.date < options.fromDate) continue
    const limit = limitPriceCents(prev.close, pct)
    out.push({
      eventIndex: index,
      startIndex,
      eventDate: event.date,
      startDate: start.date,
      limitPct: pct,
      oneWord: Math.round(event.open * 100) === limit
        && Math.round(event.high * 100) === limit
        && Math.round(event.low * 100) === limit
        && Math.round(event.close * 100) === limit,
    })
  }
  return out
}
