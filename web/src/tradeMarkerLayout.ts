import type { Timeframe, TradeView } from './api'

export interface TradeMarkerCluster {
  side: TradeView['side']
  x: number
  width: number
  count: number
  trades: TradeView[]
}

export function tradePeriodTimestamp(dateText: string, timeframe: Timeframe): number {
  const date = new Date(`${dateText}T00:00:00Z`)
  if (timeframe === '1W') date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  if (timeframe === '1M') date.setUTCDate(1)
  return date.getTime()
}

export function groupTradeMarkers(
  trades: readonly TradeView[],
  timeframe: Timeframe,
  project: (timestamp: number) => number | null,
  width: number,
): TradeMarkerCluster[] {
  if (!Number.isFinite(width) || width < 18) return []

  const groups = new Map<string, TradeMarkerCluster>()
  for (const trade of trades) {
    const ts = tradePeriodTimestamp(trade.date, timeframe)
    if (!Number.isFinite(ts)) continue
    const key = `${ts}:${trade.side}`
    const group = groups.get(key)
    if (group) { group.trades.push(trade); group.count++; continue }
    const x = project(ts)
    if (x === null || !Number.isFinite(x) || x < 0 || x > width) continue
    groups.set(key, {side: trade.side, x, width: 0, count: 1, trades: [trade]})
  }
  // The DOM uses this same border-box width. Decide after aggregation: B, B2, B10 and B99+ differ.
  return [...groups.values()].filter(group => {
    group.width = group.count === 1 ? 22 : group.count < 10 ? 28 : group.count < 100 ? 32 : 38
    const half = group.width / 2
    return group.x >= half && group.x + half <= width
  })
}

/** Pixel conversion can snap absent timestamps. Resolve the actual disclosed bar first. */
export function exactBar<T extends {timestamp:number}>(bars: readonly T[], timestamp: number): T | undefined {
  let lo = 0, hi = bars.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1, bar = bars[mid]!
    if (bar.timestamp === timestamp) return bar
    if (bar.timestamp < timestamp) lo = mid + 1; else hi = mid - 1
  }
}
