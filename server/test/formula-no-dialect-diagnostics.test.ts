import { expect, it } from 'vitest'
import { evaluateOnBars, validateSource } from '../src/formulas/evaluate.js'
import { bundleEngineProvider } from '../src/formulas/engine.js'

const dates = ['2024-01-02', '2024-01-03']
const bars = dates.map((date, index) => ({
  timestamp: Date.parse(date + 'T00:00:00Z'),
  open: 10 + index,
  high: 13 + index,
  low: 8 + index,
  close: 11 + index,
  volume: 100,
  amount: 1100 + index * 100,
}))
const dialectWarning = /口径|通达信|[78]\s*位/

async function evaluate(source: string) {
  return evaluateOnBars(await bundleEngineProvider(), { source, bars, dates, limit: bars.length })
}

it('校验周期、成交量、日期和财务编号时不再返回方言提示', async () => {
  const engine = await bundleEngineProvider()
  for (const source of ['A:PERIOD=5; B:VOL*100; C:DATE>=1200101; D:FINANCE(3);', 'TRACK:DATE>=20200101;']) {
    const result = validateSource(engine, source)
    expect(result.ok).toBe(true)
    expect(result.warnings.join()).not.toMatch(dialectWarning)
    expect(result).not.toHaveProperty('dialectHints')
  }
})

it('八位 DATE 比较仍按默认方言求值，不再提示日期位数', async () => {
  const result = await evaluate('TRACK:IF(DATE>=20200101,CLOSE,LOW);')
  expect(result).toMatchObject({ ok: true, outputs: [{ name: 'TRACK', data: [11, 12] }] })
  expect(result.warnings.join()).not.toMatch(dialectWarning)
})

it('恒定输出只提示一次，不包含隐藏输出或方言说明', async () => {
  const result = await evaluate('MASK:0,NODRAW; FLAT:0;')
  expect(result.ok).toBe(true)
  expect(result.warnings).toHaveLength(1)
  expect(result.warnings[0]).toContain('FLAT')
  expect(result.warnings[0]).toContain('恒为 0')
  expect(result.warnings[0]).toContain('不参与主图纵轴')
  expect(result.warnings[0]).not.toMatch(/口径|MASK/)
})
