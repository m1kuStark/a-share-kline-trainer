import type { MarketData } from '../../types/MarketData'

/** `toMarketData` tags the evaluated series with its chart timeframe; resampled cross-period bars carry no tag. */
type TaggedBar = MarketData & { chartTimeframe?: unknown }

/**
 * Quoted formula reference. Non-flat first bar follows the archived TDX outputs; flat starts retain the local fallback.
 * Exception: a series explicitly tagged monthly and evaluated at 9/3/3 follows the terminal natively
 * (M9-NATIVE-PARITY-01, two V7.71 month tables and one archived table, every row): leading flat bars stay empty
 * (NaN, like MA warm-up), the first bar with a range seeds K=D=RSV, and each step is evaluated in single precision
 * with the smoothing split into two rounded thirds. Daily, weekly, other parameters and untagged series keep the archived rule.
 */
export function kdjReference(bars: readonly MarketData[], n: number, m1: number, m2: number) {
  const nativeMonthly = (bars[0] as TaggedBar | undefined)?.chartTimeframe === '1M' && n === 9 && m1 === 3 && m2 === 3
  const f = Math.fround
  let k = 50, d = 50, seeded = false, hiHead = 0, loHead = 0
  const highs: number[] = [], lows: number[] = []
  return bars.map((b, i) => {
    while (hiHead < highs.length && highs[hiHead] <= i - n) hiHead++
    while (loHead < lows.length && lows[loHead] <= i - n) loHead++
    while (highs.length > hiHead && bars[highs[highs.length - 1]].high <= b.high) highs.pop()
    while (lows.length > loHead && bars[lows[lows.length - 1]].low >= b.low) lows.pop()
    highs.push(i); lows.push(i)
    const high = bars[highs[hiHead]].high, low = bars[lows[loHead]].low
    if (nativeMonthly) {
      const low32 = f(low), span = f(f(high) - low32)
      if (!seeded && span === 0) return { K: NaN, D: NaN, J: NaN }
      const rsv = span === 0 ? 100 : f(f(100 * f(f(b.close) - low32)) / span)
      if (!seeded) {
        k = rsv
        d = rsv
        seeded = true
      } else {
        k = f(f(f((m1 - 1) * k) / m1) + f(rsv / m1))
        d = f(f(f((m2 - 1) * d) / m2) + f(k / m2))
      }
      return { K: k, D: d, J: f(f(3 * k) - f(2 * d)) }
    }
    const span = high - low
    const rsv = span === 0 ? 100 : 100 * (b.close - low) / span
    if (i === 0 && span !== 0) {
      k = d = rsv
    } else {
      k = (rsv + (m1 - 1) * k) / m1
      d = (k + (m2 - 1) * d) / m2
    }
    return { K: k, D: d, J: 3 * k - 2 * d }
  })
}
