/** X is a continuous bar index (integer = candle centre), never a future timestamp. */
export interface RulerPoint { position: number; price: number; field?: string }
export interface SnapCandidate { field: string; price: number; y: number }
export function resolveRulerSnap(candidates: SnapCandidate[], y: number, dx: number, barWidth: number): SnapCandidate | null {
  if (Math.abs(dx) > Math.min(6, barWidth / 2)) return null
  const ranked = candidates.filter(c => Number.isFinite(c.price) && Math.abs(c.y - y) <= 6)
    .sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))
  const nearest = ranked[0]
  if (!nearest) return null
  // Two distinct prices may rasterise to the very same pixel. Do not claim either one.
  if (ranked.some(c => c.price !== nearest.price && Math.abs(c.y - y) - Math.abs(nearest.y - y) < 0.5)) return null
  return nearest
}
export function priceDifference(a: number, b: number) {
  const change = b - a
  return { change, pct: a === 0 ? null : change / a * 100 }
}
