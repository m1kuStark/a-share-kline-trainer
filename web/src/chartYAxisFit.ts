import type { AxisRange } from 'klinecharts'

export const PRICE_FIT_RATIO = 1.6

/** 可见范围右端不包含在内；不从屏外、公式输出或缺失的行情推测价格。 */
export function priceBandOf(bars: readonly { low: number; high: number }[], range: { from: number; to: number }): { low: number; high: number } | null {
  let low = Infinity, high = -Infinity
  const stop = Math.min(bars.length, Math.ceil(range.to))
  for (let i = Math.max(0, Math.floor(range.from)); i < stop; i++) {
    const bar = bars[i]
    if (!bar || !Number.isFinite(bar.low) || !Number.isFinite(bar.high) || bar.high < bar.low) continue
    low = Math.min(low, bar.low)
    high = Math.max(high, bar.high)
  }
  return high >= low ? { low, high } : null
}

export function fitPriceRange(range: AxisRange, low: number, high: number, options: { padding?: number } = {}): AxisRange {
  const span = high - low, padding = options.padding ?? 0.05
  if (!Number.isFinite(span) || span <= 0 || !Number.isFinite(padding) || padding < 0) return range
  const from = low - span * padding, to = high + span * padding, size = to - from
  if (!Number.isFinite(size)) return range
  return { ...range, from, to, range: size, realFrom: from, realTo: to, realRange: size, displayFrom: from, displayTo: to, displayRange: size }
}


/** Protect an automatically calculated main-pane range from distant formula outputs. */
export function protectAutomaticPriceRange(
  range: AxisRange,
  bars: readonly { low: number; high: number }[],
  visibleRange: { from: number; to: number },
  phasePrice?: number | null,
): AxisRange {
  const visibleBand = priceBandOf(bars, visibleRange)
  if (!visibleBand) return range

  const includePhase = typeof phasePrice === 'number' && Number.isFinite(phasePrice)
  const low = includePhase ? Math.min(visibleBand.low, phasePrice) : visibleBand.low
  const high = includePhase ? Math.max(visibleBand.high, phasePrice) : visibleBand.high
  const span = high - low
  if (!Number.isFinite(span) || span <= 0 || !Number.isFinite(range.range)) return range
  return range.range > span * PRICE_FIT_RATIO ? fitPriceRange(range, low, high) : range
}
