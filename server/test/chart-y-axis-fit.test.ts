import { describe, expect, it } from 'vitest'
import { fitPriceRange, priceBandOf, PRICE_FIT_RATIO } from '../../web/src/chartYAxisFit'

const base = { from: 0, to: 2000, range: 2000, realFrom: 0, realTo: 2000, realRange: 2000, displayFrom: 0, displayTo: 2000, displayRange: 2000 }
describe('预览主图可见价格带', () => {
  const bars = [{ low: 1, high: 2000 }, { low: 99, high: 103 }, { low: 100, high: 105 }, { low: 3, high: 1800 }]
  it('只取 [from, to)；越界钳制，不让屏外极值挤压价格', () => {
    expect(priceBandOf(bars, { from: 1, to: 3 })).toEqual({ low: 99, high: 105 })
    expect(priceBandOf(bars, { from: -2, to: 20 })).toEqual({ low: 1, high: 2000 })
    expect(priceBandOf(bars, { from: 4, to: 8 })).toBeNull()
    expect(priceBandOf([], { from: 0, to: 0 })).toBeNull()
    expect(priceBandOf([{ low: NaN, high: Infinity }, ...bars], { from: 0, to: 2 })).toEqual({ low: 1, high: 2000 })
  })
  it('价格带上下各留 5%，同步实际/显示/价格范围，不修改输入', () => {
    expect(PRICE_FIT_RATIO).toBe(1.6)
    expect(fitPriceRange(base, 100, 120)).toEqual({ from: 99, to: 121, range: 22, realFrom: 99, realTo: 121, realRange: 22, displayFrom: 99, displayTo: 121, displayRange: 22 })
    expect(base.range).toBe(2000)
  })
  it.each([[100, 100], [100, 90], [NaN, 110], [100, Infinity]])('非法或退化价格带保持原范围', (low, high) => {
    expect(fitPriceRange(base, low, high)).toBe(base)
  })
})


describe('automatic price range protection', () => {
  const bars = [{ low: 100, high: 120 }, { low: 105, high: 115 }]
  const visible = { from: 0, to: 2 }

  it('shrinks a training-chart range that is far outside visible prices', async () => {
    const { protectAutomaticPriceRange } = await import('../../web/src/chartYAxisFit')
    expect(protectAutomaticPriceRange(base, bars, visible)).toEqual(fitPriceRange(base, 100, 120))
  })

  it('leaves a normal price-indicator range unchanged below the threshold', async () => {
    const { protectAutomaticPriceRange } = await import('../../web/src/chartYAxisFit')
    const normal = { ...base, from: 96, to: 124, range: 28, realFrom: 96, realTo: 124, realRange: 28, displayFrom: 96, displayTo: 124, displayRange: 28 }
    expect(protectAutomaticPriceRange(normal, bars, visible)).toBe(normal)
  })

  it('includes the latest phase execution price before fitting', async () => {
    const { protectAutomaticPriceRange } = await import('../../web/src/chartYAxisFit')
    const withPhase = { ...base, from: 0, to: 130, range: 130, realFrom: 0, realTo: 130, realRange: 130, displayFrom: 0, displayTo: 130, displayRange: 130 }
    const fitted = protectAutomaticPriceRange(withPhase, bars, visible, 130)
    expect(fitted).toEqual(fitPriceRange(withPhase, 100, 130))
    expect(fitted.from).toBeLessThan(130)
    expect(fitted.to).toBeGreaterThan(130)
  })

  it('keeps the original range for degenerate or unusable price bands', async () => {
    const { protectAutomaticPriceRange } = await import('../../web/src/chartYAxisFit')
    expect(protectAutomaticPriceRange(base, [{ low: 100, high: 100 }], { from: 0, to: 1 })).toBe(base)
    expect(protectAutomaticPriceRange(base, [{ low: NaN, high: Infinity }], { from: 0, to: 1 })).toBe(base)
  })
})
