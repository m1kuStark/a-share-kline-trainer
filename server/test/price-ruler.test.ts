import { describe, expect, it } from 'vitest'
import { resolveRulerSnap, priceDifference } from '../../web/src/priceRuler'

describe('CHART-RULER-02 price geometry', () => {
  const close = { field: '收', price: 12, y: 32 } as const, high = { field: '高', price: 12.02, y: 30 } as const
  it('uses nearest unambiguous OHLC, rejects ties, distant points and the neighbouring column', () => {
    expect(resolveRulerSnap([high, close], 32, 0, 6)).toEqual(close)
    expect(resolveRulerSnap([close, high], 30, 0, 6)).toEqual(high)
    expect(resolveRulerSnap([close, high], 31, 0, 6)).toBeNull()
    expect(resolveRulerSnap([close, high], 50, 0, 6)).toBeNull()
    expect(resolveRulerSnap([close, high], 32, 4, 6)).toBeNull()
    expect(resolveRulerSnap([{ ...close, y: 30 }, { ...high, y: 32 }], 32, 0, 6)?.field).toBe('高')
  })
  it('keeps A→B sign independent of horizontal direction and refuses zero denominator', () => {
    expect(priceDifference(20, 15)).toEqual({ change: -5, pct: -25 })
    expect(priceDifference(15, 20).change).toBe(5)
    expect(priceDifference(0, 20)).toEqual({ change: 20, pct: null })
  })
})
