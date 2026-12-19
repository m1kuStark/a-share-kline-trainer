import { describe, expect, it } from 'vitest'
import type { TradeView } from '../../web/src/api'
import { type BadgeBox, groupTradeMarkers, placeTradeBadge } from '../../web/src/tradeMarkerLayout'

const day = (date: string) => Date.parse(`${date}T00:00:00Z`)
const trade = (seq: number, date: string, side: TradeView['side'] = 'buy'): TradeView => ({
  seq, date, side, price: 12.34, shares: 100, amount: 1234, fee: 5,
})

describe('wick marker layout', () => {
  it('keeps opposing side leaders independently clickable at the centre of an 800x200 pane', () => {
    for (const [firstX, secondX] of [[373, 427], [427, 373]] as const) {
      const wick = (x: number) => ({ x, y: 195, top: 0, height: 200 })
      const first = placeTradeBadge(wick(firstX), 'buy', 22, 800)!
      expect(first.y).toBe(180)
      expect(first.x + (first.leaderSide === 'left' ? -1 : 1) * (11 + first.length)).toBe(firstX)
      expect(first.length).toBeGreaterThanOrEqual(8)
      const second = placeTradeBadge(wick(secondX), 'buy', 22, 800, [{ ...first, width: 22 }])!
      expect(Math.abs(second.x - first.x)).toBeGreaterThanOrEqual(22)
      expect(second).toMatchObject({ y: 180, leaderY: 15 })
      expect(second.length).toBeGreaterThanOrEqual(8)
      expect(second.x + (second.leaderSide === 'left' ? -1 : 1) * (11 + second.length)).toBe(secondX)
    }
  })

  it('keeps the original side when a distant occupied box leaves the full leader clear', () => {
    const wick = { x: 373, y: 195, top: 0, height: 200 }
    const badge = placeTradeBadge(wick, 'buy', 22, 800, [{ x: 600, y: 180, width: 22 }])
    expect(badge).toEqual(placeTradeBadge(wick, 'buy', 22, 800))
    expect(badge).toMatchObject({ y: 180, leaderSide: 'left' })
  })

  it('avoids partially overlapping aggregate boxes without flipping outside the pane', () => {
    const wick = { x: 42, y: 3, top: 0, height: 200 }
    const badge = placeTradeBadge(wick, 'sell', 38, 800, [{ x: 100, y: 0, width: 22 }])!
    expect(badge.x - 19).toBeGreaterThanOrEqual(0)
    expect(badge.x + 19).toBeLessThanOrEqual(89)
    expect(badge.y + badge.leaderY!).toBe(3)
    expect(badge.x + (badge.leaderSide === 'left' ? -1 : 1) * (19 + badge.length)).toBe(42)
  })

  it('contracts the leader at either vertical edge before moving the badge sideways', () => {
    const place = (side: 'buy' | 'sell', y: number, x = 90) =>
      placeTradeBadge({ x, y, top: 30, height: 160 }, side, 28, 180)
    const buy = place('buy', 90)!, sell = place('sell', 90)!
    expect(buy).toMatchObject({ x: 90, y: 90 + buy.length })
    expect(sell).toMatchObject({ x: 90, y: 70 - sell.length })
    expect(Math.min(buy.length, sell.length)).toBeGreaterThanOrEqual(8)
    expect(place('buy', 165)).toMatchObject({ x: 90, y: 170, length: 5 })
    expect(place('sell', 55)).toMatchObject({ x: 90, y: 30, length: 5 })
    for (const side of ['buy', 'sell'] as const) {
      for (const x of [14, 166]) {
        const y = side === 'buy' ? 189 : 31
        const badge = place(side, y, x)!
        expect(badge.x - 14).toBeGreaterThanOrEqual(0)
        expect(badge.x + 14).toBeLessThanOrEqual(180)
        expect(Math.abs(badge.x - x)).toBe(14 + badge.length)
        expect(badge.length).toBeGreaterThanOrEqual(8)
        expect(badge.y).toBeGreaterThanOrEqual(30)
        expect(badge.y + 20).toBeLessThanOrEqual(190)
        expect(badge.y + badge.leaderY!).toBe(y)
      }
    }
    expect(place('buy', 191)).toBeNull()
    expect(place('sell', 29)).toBeNull()
    expect(place('buy', NaN)).toBeNull()
  })

  it('preserves an isolated marker at x=102 on a 1020px chart instead of snapping to a bin', () => {
    const clusters = groupTradeMarkers([trade(1, '2026-09-01')], '1D', () => 102, 1020)
    expect(clusters).toHaveLength(1)
    expect(clusters[0]?.x).toBe(102)
  })

  it('never groups distinct bars merely because they share a pixel', () => {
    const trades = [trade(1, '2026-09-01'), trade(2, '2026-09-02'), trade(3, '2026-09-01')]
    const clusters = groupTradeMarkers(trades, '1D', () => 102, 1020)
    expect(clusters.map(c => c.trades.map(t => t.seq))).toEqual([[1, 3], [2]])
  })
  it('retains every dense execution under its own period key', () => {
    const trades = Array.from({length:1000}, (_,i) => trade(i,new Date(day('2020-01-01')+86400000*i).toISOString().slice(0,10)))
    const clusters = groupTradeMarkers(trades, '1M', () => 90, 500)
    expect(clusters.flatMap(c=>c.trades)).toEqual(trades)
    for (const c of clusters) expect(new Set(c.trades.map(t=>t.date.slice(0,7))).size).toBe(1)
  })

  it('keeps buy and sell clusters separate at the same chart position', () => {
    const trades = [trade(1, '2026-09-07'), trade(2, '2026-09-07', 'sell'), trade(3, '2026-09-07')]
    const clusters = groupTradeMarkers(trades, '1D', () => 80, 300)
    expect(clusters).toHaveLength(2)
    expect(clusters.find(cluster => cluster.side === 'buy')).toMatchObject({ count: 2, trades: [trades[0], trades[2]] })
    expect(clusters.find(cluster => cluster.side === 'sell')).toMatchObject({ count: 1, trades: [trades[1]] })
  })

  it.each([
    ['1D', ['2026-09-07', '2026-09-11'], ['2026-09-07', '2026-09-11']],
    ['1W', ['2026-09-07', '2026-09-11', '2026-09-13'], ['2026-09-07']],
    ['1M', ['2026-09-01', '2026-09-11', '2026-09-30'], ['2026-09-01']],
  ] as const)('projects %s markers using the matching candle timestamp', (timeframe, dates, projectedDates) => {
    const projected: number[] = []
    const clusters = groupTradeMarkers(dates.map((date, index) => trade(index, date)), timeframe, timestamp => {
      projected.push(timestamp)
      return 100
    }, 400)
    expect([...new Set(projected)]).toEqual(projectedDates.map(day))
    expect(clusters).toHaveLength(projectedDates.length)
    expect(clusters.reduce((n, c) => n + c.count, 0)).toBe(dates.length)
  })

  it('excludes invalid and offscreen coordinates without piling them on either edge', () => {
    // 22px 单笔徽标：左/右边缘各留 11px 半宽，不能把芯片裁掉一半。
    const positions = [-0.01, 0, 160, 160.01, null, Number.NaN, Number.POSITIVE_INFINITY, 11, 149]
    const trades = positions.map((_, index) => trade(index, `2026-09-${String(index + 1).padStart(2, '0')}`))
    const clusters = groupTradeMarkers(trades, '1D', timestamp => positions[(timestamp - day('2026-09-01')) / 86_400_000]!, 160)
    expect(clusters.flatMap(cluster => cluster.trades).map(item => item.seq)).toEqual([7, 8])
    expect(clusters.map(c => c.x)).toEqual([11, 149])
  })

  it('reprojects and reclusters after resizing or panning', () => {
    const trades = [trade(1, '2026-09-01'), trade(2, '2026-09-02'), trade(3, '2026-09-03')]
    const index = (timestamp: number) => (timestamp - day('2026-09-01')) / 86_400_000
    expect(groupTradeMarkers(trades, '1D', timestamp => 40 + index(timestamp) * 70, 240)).toHaveLength(3)
    const narrow = groupTradeMarkers(trades, '1D', timestamp => 12 + index(timestamp) * 5, 32)
    expect(narrow).toHaveLength(2)
    expect(narrow.map(c => c.x)).toEqual([12,17])
    expect(narrow[0]!.width).toBeLessThanOrEqual(22)
    expect(groupTradeMarkers(trades, '1D', timestamp => index(timestamp) * 70 - 40, 100)
      .flatMap(cluster => cluster.trades).map(item => item.seq)).toEqual([2])
  })

  it('culls the complete badge footprint after grouping at both horizontal edges', () => {
    for (const count of [1, 2, 10, 100]) {
      const trades = Array.from({length:count}, (_,i) => trade(i, '2026-09-01'))
      const group = groupTradeMarkers(trades, '1D', () => 486, 972)[0]!
      const half = group.width / 2
      for (const x of [half - 0.1, 972 - half + 0.1]) expect(groupTradeMarkers(trades, '1D', () => x, 972)).toEqual([])
      for (const x of [half, 972 - half]) expect(groupTradeMarkers(trades, '1D', () => x, 972)[0]?.count).toBe(count)
    }
  })

  it.each([0, -1, 17, Number.NaN, Number.POSITIVE_INFINITY])('renders no markers in an unusable width %s', width => {
    expect(groupTradeMarkers([trade(1, '2026-09-01')], '1D', () => 10, width)).toEqual([])
  })
})

it('keeps a normal leader off a side leader regardless of trade order', () => {
  const wicks = [{x:373,y:195,top:0,height:200},{x:400,y:164,top:0,height:200}]
  for (const [a,b] of [wicks,[...wicks].reverse()]) {
    const first = placeTradeBadge(a,'buy',22,800)!
    const next = placeTradeBadge(b,'buy',22,800,[{...first,width:22}])!
    expect(Math.abs(first.x-next.x)>=22 || Math.abs(first.y-next.y)>=20).toBe(true)
  }
})

it('C-BADGE clears adjacent wicks on both sides at dense and wide zoom', () => {
  for (const side of ['buy', 'sell'] as const) {
    for (const gap of [1, 6, 18]) {
      const wick = { x: 100, y: 110, top: 10, height: 220 }
      const width = gap > 10 ? 17 : 1
      const candles = [-1, 1].map(sign => ({ x: 100 + sign * gap, width, y: 65, height: 90 }))
      const badge = placeTradeBadge(wick, side, 28, 220, [], candles)!
      expect(badge).not.toBeNull()
      for (const c of candles) {
        expect(Math.abs(badge.x - c.x) >= (28 + width) / 2 || badge.y + 20 < 65 || badge.y > 155).toBe(true)
      }
      expect(badge.y >= 10 && badge.y + 20 <= 230).toBe(true)
      expect(badge).toMatchObject({ anchorX: 100, anchorY: 110 })
      expect(side === 'buy' ? badge.y > 110 : badge.y + 20 < 110).toBe(true)
    }
  }
})

it('C-BADGE bounds repeated candle scans for 200 fills across 840 bars without sacrificing clearance', () => {
  // Count geometry reads, not milliseconds: CI load must not decide pass/fail.
  let reads = 0
  const bars = Array.from({ length: 840 }, (_, i) => ({
    x: i * 1.25, width: 1, y: 130 + (i * 37 % 48), height: 12 + (i * 23 % 32),
  }))
  const candles = bars.map(bar => ({ ...bar, get x() { reads++; return bar.x } }))
  const placed: BadgeBox[] = []
  for (let i = 0; i < 200; i++) {
    const bar = bars[20 + 4 * i]
    const side = i % 2 ? 'buy' : 'sell'
    const wick = { x: bar.x, y: side === 'buy' ? bar.y + bar.height : bar.y, top: 0, height: 420 }
    const point = placeTradeBadge(wick, side, 22, 1050, placed, candles, i % 3 === 0)!
    expect(point).toMatchObject({ anchorX: wick.x, anchorY: wick.y })
    const box = point.box
    expect(box.width).toBe(i % 3 === 0 ? 42 : 22)
    expect(box.x - box.width / 2 >= 0 && box.x + box.width / 2 <= 1050 && box.y >= 0 && box.y + 20 <= 420).toBe(true)
    const clear = (b: BadgeBox, height: number) =>
      Math.abs(box.x - b.x) >= (box.width + b.width) / 2 + 3 || box.y >= b.y + height + 3 || box.y + 23 <= b.y
    expect(bars.every(b => clear(b, b.height)) && placed.every(b => clear(b, 20))).toBe(true)
    placed.push(box)
  }
  expect(reads).toBeLessThanOrEqual(4 * bars.length * placed.length)
})

it('C-BADGE keeps edge fills clickable when both direct side slots are occupied', () => {
  const wick = { x: 90, y: 187, top: 30, height: 160 }
  const taken = [{ x: 62, width: 28, y: 170 }, { x: 118, width: 28, y: 170 }]
  const candles = [{ x: 90, width: 11, y: 115, height: 72 }]
  const badge = placeTradeBadge(wick, 'buy', 28, 180, taken, candles)!
  expect(badge).not.toBeNull()
  expect(badge).toMatchObject({ anchorX: 90, anchorY: 187 })
  expect(badge.x >= 14 && badge.x <= 166 && badge.y >= 30 && badge.y <= 170).toBe(true)
  for (const box of taken) expect(Math.abs(badge.x - box.x) >= 28 || badge.y <= 150).toBe(true)
  expect(Math.abs(badge.x - 90) >= 20 || badge.y + 20 < 115).toBe(true)
})

it('C-NOTE reserves the bubble against candles and the next marker', () => {
  const wick = { x: 156, y: 80, top: 0, height: 200 }
  const candles = [{ x: 128, width: 8, y: 65, height: 75 }]
  const first = placeTradeBadge(wick, 'buy', 28, 180, [], candles, true)!
  expect(first.noteSide).toMatch(/^(left|right)$/)
  const start = first.x - 14 - (first.noteSide === 'left' ? 20 : 0)
  expect(start >= 0 && start + 48 <= 180).toBe(true)
  expect(start >= 132 || start + 48 <= 124 || first.y >= 140 || first.y + 20 <= 65).toBe(true)
  expect(first.box).toMatchObject({ x: start + 24, width: 48, y: first.y })
  const next = placeTradeBadge({ ...wick, x: start + 12 }, 'buy', 22, 180, [first.box], candles)!
  expect(next.x + 11 <= start || next.x - 11 >= start + 48 || Math.abs(next.y - first.y) >= 20).toBe(true)
})

it('C-BADGE avoids drawing a leader through an earlier badge when another lane is clear', () => {
  const wick = { x: 95, y: 50, top: 0, height: 180 }
  const occupied = [{ x: 95, y: 62, width: 42 }]
  const badge = placeTradeBadge(wick, 'buy', 22, 200, occupied)!
  for (let i = 0; i <= 100; i++) {
    const x = 95 + (badge.endX - 95) * i / 100
    const y = 50 + (badge.endY - 50) * i / 100
    expect(x <= 74 || x >= 116 || y <= 62 || y >= 82).toBe(true)
  }
})

it('C-BADGE keeps new marker faces off previously placed leaders', () => {
  const first = placeTradeBadge({ x: 90, y: 25, top: 0, height: 200 }, 'buy', 22, 210, [],
    [{ x: 100, y: 25, width: 8, height: 40 }, { x: 80, y: 25, width: 8, height: 40 }])!
  expect(first.y).toBeGreaterThan(65)
  expect(first.x).toBe(90)
  const next = placeTradeBadge({ x: 90, y: 20, top: 0, height: 200 }, 'buy', 22, 210, [first.box])!
  expect(next.x + 11 <= 90 || next.x - 11 >= 90 || next.y >= first.y + 20 || next.y + 20 <= 25).toBe(true)
})
