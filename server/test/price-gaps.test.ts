import { it, expect } from 'vitest'
import { remainingPriceGaps, paintPriceGaps } from '../../web/src/priceGaps'

const bars = (...ranges: number[][]) => ranges.map(([low, high]) => ({ low, high }))
it('跳空双向逐段回补，触边和同根回补不留假缺口，镜像完全对称', () => {
  const data = bars([10, 12], [16, 18], [15, 19], [15, 15], [20, 21], [14, 20], [12, 14])
  const expected = [[], [[1, 12, 16]], [[1, 12, 15]], [[1, 12, 15]], [[1, 12, 15], [4, 15, 20]], [[1, 12, 14]], []]
  for (let n = 1; n <= data.length; n++) {
    const seen = data.slice(0, n)
    expect(remainingPriceGaps(seen)).toEqual(expected[n - 1].map(([start, low, high]) => ({ start, low, high })))
    expect(remainingPriceGaps(seen.map(({low, high}) => ({ low: 40 - high, high: 40 - low })))).toEqual(expected[n - 1].map(([start, low, high]) => ({ start, low: 40 - high, high: 40 - low })))
  }
  expect(remainingPriceGaps(bars([5, 8], [8, 10], [9, 13]))).toEqual([])
})

it('开盘只看阶段价，收盘再以当日区间取代临时缺口', () => {
  const closed = bars([10, 12])
  expect(remainingPriceGaps(closed, 15)).toEqual([{ start: 1, low: 12, high: 15 }])
  expect(remainingPriceGaps(closed, 8)).toEqual([{ start: 1, low: 8, high: 10 }])
  expect(remainingPriceGaps([...closed, { low: 13, high: 17 }])).toEqual([{ start: 1, low: 12, high: 13 }])
  expect(remainingPriceGaps([...closed, { low: 11, high: 17 }])).toEqual([])
  expect(remainingPriceGaps(closed)).toEqual([])
})

it('灰带左边随起点柱定位，右边随已知末端延伸并截在窗格内', () => {
  const calls: number[][] = []
  const ctx = { save() {}, restore() {}, fillRect(...args: number[]) { calls.push(args) } } as unknown as CanvasRenderingContext2D
  const gaps = [{start: 1, low: 20, high: 24}]
  for (const n of [2, 5, 20]) paintPriceGaps(ctx, gaps, i => i * 10, p => 80 - p, n, 10, 100)
  expect(calls).toEqual([[5, 56, 10, 4], [5, 56, 40, 4], [5, 56, 95, 4]])
})

it('开盘缩放只在日线最新且有阶段价时保留实时边距', async () => {
  const { exerciseChartZoom } = await import('./helpers/chart-zoom')
  const live = { timeframe: '1D', openingPhase: true, currentPrice: 18, count: 50 }
  const options = [live, { ...live, count: 90 }, { ...live, openingPhase: false },
    { ...live, currentPrice: 0 }, { ...live, timeframe: '1W' }]
  for (const opt of options) {
    const { actions } = await exerciseChartZoom(1 / 1.3, 50, opt)
    expect(actions).toEqual(['auto-fit', 'spacing', opt === live ? 'live' : 'anchor:49', 'visible-count', 'viewport'])
  }
})
