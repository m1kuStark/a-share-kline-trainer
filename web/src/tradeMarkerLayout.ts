import type { Timeframe, TradeView } from './api'

export interface TradeMarkerCluster {
  side: TradeView['side']
  x: number
  width: number
  count: number
  trades: TradeView[]
}

export interface TradeWick { x: number; y: number; top: number; height: number }
/** x is the centre, y the top, in absolute chart pixels. */
type Leader = { anchorX: number; anchorY: number; endX: number; endY: number }
export type BadgeBox = { x: number; y: number; width: number; leader?: Leader }
export type CandleBox = BadgeBox & { height: number }
export const BADGE_HEIGHT = 20
export const NOTE_WIDTH = 20
const GAP = 3
const LEADER = 16
const STRIP_WIDTH = 32
type NoteSide = 'left' | 'right'
type Placement = Leader & {
  x: number; y: number; box: BadgeBox; noteSide?: NoteSide
  length: number; leaderSide?: 'left' | 'right'; leaderY?: number
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max))

// Index the columns blocked by each obstacle for this footprint. A strip is
// only a shortlist: keep the exact subpixel test and the original probe order.
type Block = { x: number; radius: number; start: number; end: number }
function blockedColumns(span: number, paneWidth: number, occupied: readonly BadgeBox[], candles: readonly CandleBox[]) {
  const strips: { blocks: Block[]; sorted: boolean }[] = []
  const last = Math.floor(paneWidth / STRIP_WIDTH)
  function add({ x, width, y }: BadgeBox, height: number) {
    const radius = (span + width) / 2 + GAP
    const block = { x, radius, start: y - BADGE_HEIGHT - GAP, end: y + height + GAP }
    const from = Math.max(0, Math.floor((x - radius) / STRIP_WIDTH))
    const to = Math.min(last, Math.floor((x + radius) / STRIP_WIDTH))
    for (let i = from; i <= to; i++) {
      const strip = strips[i] ??= { blocks: [], sorted: false }
      strip.blocks.push(block)
    }
  }
  for (const b of occupied) add(b, BADGE_HEIGHT)
  for (const c of candles) add(c, c.height)
  return (centre: number) => {
    const strip = strips[Math.floor(centre / STRIP_WIDTH)]
    if (!strip) return []
    if (!strip.sorted) {
      strip.blocks.sort((a, b) => a.start - b.start)
      strip.sorted = true
    }
    return strip.blocks
  }
}

// Separating axes: the two box axes and the normal to the connector.
function crossesBadge({ anchorX, anchorY, endX, endY }: Leader, box: BadgeBox): boolean {
  const hw = box.width / 2, hh = BADGE_HEIGHT / 2
  const dx = endX - anchorX, dy = endY - anchorY
  const x = box.x - (anchorX + endX) / 2, y = box.y + hh - (anchorY + endY) / 2
  return Math.abs(x) < hw + Math.abs(dx) / 2 && Math.abs(y) < hh + Math.abs(dy) / 2
    && Math.abs(x * dy - y * dx) < hw * Math.abs(dy) + hh * Math.abs(dx)
}

/** Reserve the complete hit target. Find free vertical intervals at each candidate x;
 * a busy neighbour can extend the leader instead of forcing a badge onto its wick.
 * The anchor is immutable even when the only available lane is diagonal. */
export function placeTradeBadge(wick: TradeWick, side: TradeView['side'], width: number, paneWidth: number,
  occupied: readonly BadgeBox[] = [], candles: readonly CandleBox[] = [], noted = false): Placement | null {
  const { x, y, top, height } = wick
  const bottom = top + height
  const extra = noted ? NOTE_WIDTH : 0
  const span = width + extra
  if (![x, y, top, height, width, paneWidth].every(Number.isFinite) || height < BADGE_HEIGHT ||
      y < top || y > bottom || x < 0 || x > paneWidth || paneWidth < span) return null

  const buy = side === 'buy', half = width / 2
  const preferredY = buy ? y + LEADER : y - LEADER - BADGE_HEIGHT
  const sideY = clamp(y - BADGE_HEIGHT / 2, top, bottom - BADGE_HEIGHT)
  const direction = x < paneWidth / 2 ? 1 : -1
  const blocksAt = blockedColumns(span, paneWidth, occupied, candles)
  let best: Placement | null = null
  let bestScore = Infinity

  function column(cx: number, noteSide?: NoteSide) {
    const dx = cx - x
    const offset = noteSide === 'left' ? -extra / 2 : extra / 2
    const centre = cx + offset
    const left = centre - span / 2, right = centre + span / 2
    if (left < 0 || right > paneWidth) return
    // A side connector must not pass through the balloon. Keep the latter on the far side.
    const lateral = left >= x + GAP || right <= x - GAP
    const minY = lateral || !buy ? top : Math.max(top, y + GAP)
    const maxY = lateral || buy ? bottom - BADGE_HEIGHT : Math.min(bottom, y - GAP) - BADGE_HEIGHT
    if (minY > maxY) return
    const aim = lateral ? sideY : preferredY
    const cost = lateral ? 40 + Math.abs(Math.abs(dx) - half - LEADER) : Math.abs(dx) * 1.4
    if (cost >= bestScore) return

    // The nearest free top is the ideal top or a boundary of a blocked interval.
    function tryGap(lo: number, hi: number) {
      if (hi < lo) return
      const cy = clamp(aim, lo, hi)
      let score = cost + Math.abs(cy - aim)
      if (score >= bestScore) return
      const endX = clamp(x, cx - half, cx + half)
      const endY = clamp(y, cy, cy + BADGE_HEIGHT)
      const leader = { anchorX: x, anchorY: y, endX, endY }
      const box = { x: centre, y: cy, width: span, leader }
      // Prefer a clear connector in either direction, but do not drop the fill
      // if dense or coincident anchors make a crossing unavoidable.
      if (occupied.some(b => crossesBadge(leader, b) || (b.leader && crossesBadge(b.leader, box)))) {
        score += 100
        if (score >= bestScore) return
      }
      bestScore = score
      best = { x: cx, y: cy, noteSide, box, ...leader, length: Math.hypot(endX - x, endY - y),
        ...(lateral && endY === y ? { leaderY: y - cy, leaderSide: dx > 0 ? 'left' : 'right' } : {}) }
    }
    let lo = minY
    for (const block of blocksAt(centre)) {
      const { start, end } = block
      if (start > maxY) break
      if (end <= lo || Math.abs(block.x - centre) >= block.radius) continue
      tryGap(lo, start)
      lo = end
      if (lo > maxY) break
    }
    tryGap(lo, maxY)
  }

  function probe(cx: number) {
    if (!noted) return column(cx)
    if (cx + half > x - GAP) column(cx, 'right')
    if (cx - half < x + GAP) column(cx, 'left')
  }

  probe(x)
  if (bestScore === 0) return best
  // Prefer an unobstructed short side leader at the vertical edges.
  for (const sign of [direction, -direction]) {
    probe(x + sign * (half + LEADER))
    probe(sign > 0 ? paneWidth - half - extra : half + extra)
  }
  for (let delta = 3; delta <= paneWidth && delta <= bestScore + half; delta += 3) {
    probe(x + direction * delta)
    probe(x - direction * delta)
  }
  if (best) return best

  // No candle-free slot: keep the trade clickable before sacrificing another
  // marker. Never move the true wick to manufacture room.
  if (candles.length) return placeTradeBadge(wick, side, width, paneWidth, occupied, [], noted)
  if (occupied.length) return placeTradeBadge(wick, side, width, paneWidth, [], [], noted)
  return null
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
