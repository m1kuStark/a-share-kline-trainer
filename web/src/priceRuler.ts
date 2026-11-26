/** X is a continuous bar index (integer = candle centre), never a future timestamp. */
export interface RulerPoint { position: number; price: number; field?: string }
export interface SnapCandidate { field: string; price: number; y: number }
export function resolveRulerSnap(candidates: SnapCandidate[], y: number, dx: number, barWidth: number, preferredPrice?: number): SnapCandidate | null {
  // The whole candle body is a valid target, not just its exact centre.
  if (Math.abs(dx) > barWidth / 2 + 1) return null
  const ranked = candidates.filter(c => Number.isFinite(c.price) && Math.abs(c.y - y) <= 10)
    .sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))
  const nearest = ranked[0]
  if (!nearest) return null
  const tied = ranked.filter(c => Math.abs(Math.abs(c.y - y) - Math.abs(nearest.y - y)) < 0.5)
  if (tied.length > 1) {
    // Several OHLC values can rasterise to the same pixel. The point being placed or
    // dragged is the tie-breaker; without one, never claim an arbitrary field.
    if (preferredPrice === undefined || !Number.isFinite(preferredPrice)) return null
    return tied.reduce((best, c) => Math.abs(c.price - preferredPrice) < Math.abs(best.price - preferredPrice) ? c : best)
  }
  return nearest
}
export function priceDifference(a: number, b: number) {
  const change = b - a
  return { change, pct: a === 0 ? null : change / a * 100 }
}
