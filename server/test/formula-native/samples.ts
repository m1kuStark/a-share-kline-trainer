import { BUILTIN_FORMULAS } from '../../src/formulas/seed.js'
import type { FormulaEvaluationOptions } from '../../../web/src/formula-engine/crossPeriod'

// 36 weeks, two observations per week. Both weekly MACD and MA60 leave warm-up.
export const bars = Array.from({ length: 72 }, (_, i) => {
  const close = 12 + i / 17 + ((i * 7) % 13) / 10
  const volume = 16_777_217 + i * 37
  return {
    timestamp: new Date(2024, 0, 1 + Math.floor(i / 2) * 7 + (i % 2) * 2, 10).getTime(),
    open: close - 0.2, high: close + 1, low: close - 1, close, volume, amount: close * volume,
  }
})

export const samples: Array<{ name: string; source: string; options?: FormulaEvaluationOptions }> = [
  ...BUILTIN_FORMULAS,
  {
    name: 'calendar',
    source: 'D:DATE; P:PERIOD(); Q:V; R:REF(C,2); S:IF(C>13.5,C,DRAWNULL),COLORRED; DRAWTEXT(C>17,H,\'H\');',
  },
  {
    name: 'gaps',
    source: 'A:=FINANCE(1); B:A+1; T:INBLOCK(\'test\'); U:"SZ000001$CLOSE"; Z:MA(V,3);',
    options: { contextMode: 'masked' },
  },
  {
    name: 'legacy',
    source: 'M:MA(C,N); S:SUM(V,2); D:DATE; P:PERIOD; X:"AUX.UP#WEEK";',
    options: {
      dialect: 'tdx-a-share-v1', seriesTimeframe: '1D',
      parameters: [{ name: 'N', min: 1, max: 10, defaultValue: 4 }], parameterOverrides: { N: 3 },
      auxiliaryFormulas: { AUX: 'UP:EMA(C,2);' },
    },
  },
]

// Preserve NaN, infinities, negative zero and absent-vs-undefined properties across JSON.
export function snapshot(result: unknown) {
  return JSON.parse(JSON.stringify(result, (_, value) => {
    if (value === undefined) return '<undefined>'
    if (typeof value === 'number' && !Number.isFinite(value)) return `<${value}>`
    return Object.is(value, -0) ? '<-0>' : value
  }))
}
