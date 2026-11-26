import { describe, expect, it } from 'vitest'
import type { TradeView } from '../../web/src/api'
import { groupTradeMarkers } from '../../web/src/tradeMarkerLayout'

const day = (date: string) => Date.parse(`${date}T00:00:00Z`)
const trade = (seq: number, date: string, side: TradeView['side'] = 'buy'): TradeView => ({
  seq, date, side, price: 12.34, shares: 100, amount: 1234, fee: 5,
})

describe('wick marker layout', () => {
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
