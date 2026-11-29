import { describe, expect, it } from 'vitest'
import { resolveRulerSnap, priceDifference } from '../../web/src/priceRuler'

describe('CHART-RULER-02 price geometry', () => {
  const close = { field: '收', price: 12, y: 32 } as const, high = { field: '高', price: 12.02, y: 30 } as const
  it('uses nearest unambiguous OHLC; ties need an existing price, distant points and the neighbouring column are rejected', () => {
    expect(resolveRulerSnap([high, close], 32, 0, 6)).toEqual(close)
    expect(resolveRulerSnap([close, high], 30, 0, 6)).toEqual(high)
    expect(resolveRulerSnap([close, high], 31, 0, 6)).toBeNull()
    expect(resolveRulerSnap([close, high], 50, 0, 6)).toBeNull()
    // The whole candle column is targetable, not only the exact centre pixel.
    expect(resolveRulerSnap([close, high], 32, 4, 6)).toEqual(close)
    expect(resolveRulerSnap([close, high], 32, 6, 6)).toBeNull()
  })
  it('breaks same-pixel OHLC ties with the price already being placed or dragged', () => {
    const tied = [{ ...close, y: 32 }, { ...high, y: 32 }]
    expect(resolveRulerSnap(tied, 32, 0, 6)).toBeNull()
    expect(resolveRulerSnap(tied, 32, 0, 6, 12)?.field).toBe('收')
    expect(resolveRulerSnap(tied, 32, 0, 6, 12.02)?.field).toBe('高')
  })
  it('keeps A→B sign independent of horizontal direction and refuses zero denominator', () => {
    expect(priceDifference(20, 15)).toEqual({ change: -5, pct: -25 })
    expect(priceDifference(15, 20).change).toBe(5)
    expect(priceDifference(0, 20)).toEqual({ change: 20, pct: null })
  })
})
