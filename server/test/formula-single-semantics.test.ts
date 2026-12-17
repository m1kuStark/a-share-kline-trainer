import { describe, expect, it } from 'vitest'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import type { FormulaEvaluationOptions } from '../../web/src/formula-engine/crossPeriod'
import { evaluateFormulaChart } from '../../web/src/formulaIndicators'
import type { Bar, FormulaView } from '../../web/src/api'

const engine = new FormulaEngine()

/** 本地时间 09:30 的柱；DATE 取本地日历日，避免 UTC 偏移干扰。 */
const at = (date: string, close = 1, volume = 100) => ({
  timestamp: new Date(`${date}T09:30:00`).getTime(),
  open: close, high: close, low: close, close, volume, amount: volume * 10,
})

const series = (closes: number[], volumes?: number[]) =>
  closes.map((close, index) => at(`2025-01-${String(15 + index).padStart(2, '0')}`, close, volumes?.[index] ?? 100))

const evaluate = (source: string, bars = series([1]), options?: FormulaEvaluationOptions) =>
  engine.evaluate(source, bars, options).outputs

const chartBar = (close: number, index: number): Bar => ({
  date: `2025-01-${String(6 + index).padStart(2, '0')}`,
  open: close - 0.5, high: close + 1, low: close - 1, close,
  volume: 100 + index, amount: 1000 + index,
})

const chartFormula = (source: string): FormulaView => ({
  id: 1, name: 'FIXED', description: '', placement: 'main', source,
  enabled: true, builtin: false, futureFunctions: [], createdAt: '', updatedAt: '',
})

describe('单一语义固定点（P0 冻结）', () => {
  it('DATE 固定为八位 YYYYMMDD，数值等于 年*10000+月*100+日', () => {
    const dates = ['2024-01-15', '2024-02-29', '2025-12-31']
    const bars = dates.map(date => at(date))
    const [bare, called] = evaluate('D:DATE; C:DATE();', bars)
    const expected = [20240115, 20240229, 20251231]
    expect(bare.data).toEqual(expected)
    expect(called.data).toEqual(expected)
    for (const [index, text] of dates.entries()) {
      const [year, month, day] = text.split('-').map(Number)
      expect(bare.data[index]).toBe(year * 10000 + month * 100 + day)
    }
    // 周/月柱由图表层提供周一/月初键，DATE 原样返回该键，不再二次聚合。
    expect(evaluate('D:DATE;', [at('2025-01-06'), at('2025-01-13')], { seriesTimeframe: '1W' })[0].data)
      .toEqual([20250106, 20250113])
    expect(evaluate('D:DATE;', [at('2025-01-01'), at('2025-02-01')], { seriesTimeframe: '1M' })[0].data)
      .toEqual([20250101, 20250201])
  })

  it('PERIOD 固定为 101/102/103，按已披露间隔推断，单柱按日', () => {
    const daily = evaluate('P:PERIOD; C:PERIOD();', series([1, 2, 3]))
    expect(daily.map(line => line.data)).toEqual([[101, 101, 101], [101, 101, 101]])
    const weekly = evaluate('P:PERIOD; C:PERIOD();', [at('2025-01-06'), at('2025-01-13'), at('2025-01-20')], { seriesTimeframe: '1W' })
    expect(weekly.map(line => line.data)).toEqual([[102, 102, 102], [102, 102, 102]])
    const monthly = evaluate('P:PERIOD; C:PERIOD();', [at('2025-01-01'), at('2025-02-01'), at('2025-03-01')], { seriesTimeframe: '1M' })
    expect(monthly.map(line => line.data)).toEqual([[103, 103, 103], [103, 103, 103]])
    const single = evaluate('P:PERIOD; C:PERIOD();', [at('2025-01-15')])
    expect(single.map(line => line.data)).toEqual([[101], [101]])
  })

  it('VOL/V/VOLUME/VOL() 固定为原始股数，不做手数换算', () => {
    const volumes = [16_777_217, 100, 0]
    const bars = series([1, 2, 3], volumes)
    const lines = evaluate('A:VOL; B:V; C:VOLUME; D:VOL();', bars)
    for (const line of lines) expect(line.data).toEqual(volumes)
    expect(bars.map(bar => bar.volume)).toEqual(volumes)
  })

  it('FINANCE(3) 固定为主板1/创业板2/科创3/北证4，未知身份留空不猜', () => {
    const cases = [
      ['600036', 'sh', 1], ['000001', 'sz', 1], ['300750', 'sz', 2],
      ['688981', 'sh', 3], ['920002', 'bj', 4], ['831961', 'bj', 4],
    ] as const
    for (const [code, market, expected] of cases) {
      const result = engine.evaluate('K:FINANCE(3);', series([1, 2, 3]), {
        stockContext: { code, market, name: '', industry: null },
      })
      expect(result.outputs[0].data, code).toEqual([expected, expected, expected])
    }
    const unknown = engine.evaluate('K:FINANCE(3);', series([1, 2, 3]), {
      stockContext: { code: '510300', market: 'sh', name: '', industry: null },
    })
    expect(unknown.outputs[0].data.every(value => Number.isNaN(value))).toBe(true)
    expect(unknown.unsupported?.some(item => item.kind === 'runtime')).toBe(true)
  })

  it('精度固定为一条：双精度普通运算与默认 MA/EMA/SUM，不套用迁移期单精度分支', () => {
    const [quotient, ma, ema, sum] = evaluate('Q:C/3; M:MA(C,3); E:EMA(C,3); S:SUM(C,3);', series([1, 2, 2]))
    expect(quotient.data).toEqual([1 / 3, 2 / 3, 2 / 3])
    expect(ma.data).toEqual([NaN, NaN, 1.6666666666666667])
    expect(ema.data).toEqual([NaN, NaN, 1.6666666666666667])
    expect(sum.data).toEqual([NaN, NaN, 5])
    // 2^24 边界：双精度 MA 保留 16777217 的加法结果，单精度会舍成 16777216。
    const [bigMa] = evaluate('M:MA(C,3);', series([1, 1, 16_777_216]))
    expect(bigMa.data).toEqual([NaN, NaN, 5_592_406])
    // SUM 同样按双精度累加；单精度先舍入会得到 16777218。
    const [bigSum] = evaluate('S:SUM(C,3);', series([16_777_217, 1, 1]))
    expect(bigSum.data).toEqual([NaN, NaN, 16_777_219])
  })

  it('空值固定为一条：内部 NaN，投影一律 null 断线，不回填 0 或插值', () => {
    const bars = series([1, 2, 3, 4, 5])
    const [ma, ref, drawNull, zeroOverZero] = evaluate('M:MA(C,3); R:REF(C,5); N:DRAWNULL; Z:0/0;', bars)
    expect(ma.data).toEqual([NaN, NaN, 2, 3, 4])
    expect(ref.data).toEqual([NaN, NaN, NaN, NaN, NaN])
    expect(drawNull.data.every(value => Number.isNaN(value))).toBe(true)
    expect(zeroOverZero.data.every(value => Number.isNaN(value))).toBe(true)

    const chart = evaluateFormulaChart({
      bars: bars.map((bar, index) => chartBar(bar.close, index)),
      formulas: [chartFormula('M:MA(C,3); P:1/0;')],
    })
    expect(chart[0].error).toBeNull()
    expect(chart[0].lines[0].points.map(point => point.value)).toEqual([null, null, 2, 3, 4])
    expect(chart[0].lines[1].points.map(point => point.value)).toEqual([null, null, null, null, null])
  })
})
