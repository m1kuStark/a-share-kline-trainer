import { expect, it, vi } from 'vitest'
import { FormulaEngine } from '../../../web/src/formula-engine/FormulaEngine'
import { Interpreter } from '../../../web/src/formula-engine/interpreter/Interpreter'
import type { FormulaEvaluationOptions } from '../../../web/src/formula-engine/crossPeriod'

const bars = [10, 14, 22, 30].map((close, i) => ({
  timestamp: new Date(2026, 10, 2 + i).getTime(),
  open: close, high: close, low: close, close, volume: 1,
}))
const range = Object.freeze({ name: 'N', min: 2, max: 60, defaultValue: 3 })
const definitions = Object.freeze([range])
const source = 'MID:MA(CLOSE,n);'

it('evaluates default and temporary numeric parameters without changing later evaluations', () => {
  const engine = new FormulaEngine()
  const overrides = Object.freeze({ n: 2 })
  const original = engine.evaluate(source, bars, { parameters: definitions })
  const preview = engine.evaluate(source, bars, { parameters: definitions, parameterOverrides: overrides })
  expect(original.outputs[0].data).toEqual([NaN, NaN, 46 / 3, 22])
  expect(preview.outputs[0].data).toEqual([NaN, 12, 18, 26])
  expect(engine.evaluate(source, bars, { parameters: definitions }).outputs).toEqual(original.outputs)
  expect(engine.evaluate('MID:MA(CLOSE,3);', bars).outputs).toEqual(original.outputs)
  // 未绑定参数时这一行整段留空并按行说明「未定义」——不得套用缺省值或返回假值。
  const unbound = engine.evaluate(source, bars)
  expect(unbound.outputs[0].data.every(value => Number.isNaN(value)), '未绑定参数应整行留空').toBe(true)
  expect(unbound.unsupported?.map(item => item.name)).toEqual(['MID'])
  expect(unbound.unsupported?.[0].kind).toBe('runtime')
  expect(unbound.unsupported?.[0].reason).toMatch(/未定义/)
  expect(unbound.unsupported?.[0].reason).toMatch(/\bn\b/)
  expect(original.variables).not.toHaveProperty('N')
  expect(preview.variables).not.toHaveProperty('n')
  expect(range.defaultValue).toBe(3)
})

it('binds ordinary finite decimal parameters and accepts inclusive range endpoints', () => {
  const engine = new FormulaEngine()
  const parameters = [{ name: 'FaCTor', min: -0.5, max: 1.25, defaultValue: -0.5 }]
  expect(engine.evaluate('A:CLOSE*factor;', bars, { parameters }).outputs[0].data).toEqual([-5, -7, -11, -15])
  expect(engine.evaluate('A:CLOSE*FACTOR;', bars, {
    parameters, parameterOverrides: { Factor: 1.25 },
  }).outputs[0].data).toEqual([12.5, 17.5, 27.5, 37.5])
})

it('rejects invalid definitions and overrides before executing the formula', () => {
  const engine = new FormulaEngine()
  const interpreter = vi.spyOn(Interpreter.prototype, 'visitProgram')
  try {
    const check = (formula: string, options: unknown, text: RegExp) => {
      expect(() => engine.evaluate(formula, bars, options as FormulaEvaluationOptions)).toThrow(text)
    }
    check(source, { parameters: {} }, /参数表.*数组/)
    check(source, { parameters: [null] }, /参数定义/)
    for (const name of ['AND', 'COLORRED', 'CLOSE', 'c', 'AMO', 'DATE', 'MA', 'MACD', 'FINANCE', 'HY_INDEXC']) {
      check(source, { parameters: [{ ...range, name }] }, /保留名称/)
    }
    for (const name of [' N', '1N', 'N:=999', 'N\n']) {
      check(source, { parameters: [{ ...range, name }] }, /标识符/)
    }
    check(source, { parameters: [range, { ...range, name: 'n' }] }, /重复/)
    check('n:=2; A:n;', { parameters: definitions }, /已在源码中定义/)
    check('n:2;', { parameters: definitions }, /已在源码中定义/)
    check(source, { parameters: [{ ...range, min: 70 }] }, /最小值.*最大值/)
    check(source, { parameters: [{ ...range, defaultValue: 61 }] }, /缺省值.*范围/)
    for (const defaultValue of [Infinity, NaN, '3', null]) {
      check(source, { parameters: [{ ...range, defaultValue }] }, /必须是有限数值/)
    }
    check(source, { parameters: definitions, parameterOverrides: null }, /试算参数.*对象/)
    check(source, { parameters: definitions, parameterOverrides: [] }, /试算参数.*对象/)
    check(source, { parameters: definitions, parameterOverrides: { n: '2' } }, /必须是有限数值/)
    check(source, { parameters: definitions, parameterOverrides: { n: Infinity } }, /必须是有限数值/)
    check(source, { parameters: definitions, parameterOverrides: { n: 61 } }, /试算值.*范围/)
    check(source, { parameters: definitions, parameterOverrides: { N: 2, n: 3 } }, /重复/)
    check(source, { parameters: definitions, parameterOverrides: { M: 2 } }, /未声明/)
    check('A:1;', { parameterOverrides: { N: 2 } }, /未声明/)
    expect(interpreter).not.toHaveBeenCalled()
  } finally {
    interpreter.mockRestore()
  }
})

it('accepts Chinese parameter names while keeping leading-digit and system-name rejections', () => {
  const engine = new FormulaEngine()
  const chinese = Object.freeze([{ name: '周期', min: 2, max: 60, defaultValue: 3 }])
  expect(engine.evaluate('MID:MA(CLOSE,周期);', bars, { parameters: chinese }).outputs[0].data).toEqual([NaN, NaN, 46 / 3, 22])
  expect(engine.evaluate('MID:MA(CLOSE,周期);', bars, {
    parameters: chinese, parameterOverrides: { 周期: 2 },
  }).outputs[0].data).toEqual([NaN, 12, 18, 26])
  // 字母、数字与汉字可混排；下划线仍可用（既有口径未收紧）。
  for (const name of ['均线周期', '周期N', 'N周期2', '_周期', '参数_A1']) {
    expect(() => engine.evaluate('A:CLOSE*2;', bars, { parameters: [{ ...range, name }] }), name).not.toThrow()
  }
  // 首字符不能是数字（含全角数字）；空格与符号仍拒绝。
  for (const name of ['1周期', '9', '0N', '１周期', '周期 1', '周期-1', '周期.1']) {
    expect(() => engine.evaluate(source, bars, { parameters: [{ ...range, name }] }), name).toThrow(/标识符/)
  }
  // 系统函数、内置指标与本机取不到的通达信函数名一律保留。
  for (const name of ['MA', 'KDJ', 'MACD', 'CLOSE', 'DYNAINFO', 'FROMOPEN', 'ZSBLOCK', 'HY_INDEXADV', 'INDEXC', 'INSUM', 'FINVALUE']) {
    expect(() => engine.evaluate(source, bars, { parameters: [{ ...range, name }] }), name).toThrow(/保留名称/)
  }
  // 既有校验不因汉字放宽：重复、与源码同名、上下限与缺省值范围。
  expect(() => engine.evaluate(source, bars, { parameters: [chinese[0], { ...chinese[0] }] })).toThrow(/重复/)
  expect(() => engine.evaluate('周期:=2; A:周期;', bars, { parameters: chinese })).toThrow(/已在源码中定义/)
  expect(() => engine.evaluate('MID:MA(CLOSE,周期);', bars, { parameters: [{ ...chinese[0], min: 70 }] })).toThrow(/最小值.*最大值/)
  expect(() => engine.evaluate('MID:MA(CLOSE,周期);', bars, { parameters: [{ ...chinese[0], defaultValue: 61 }] })).toThrow(/缺省值.*范围/)
  expect(() => engine.evaluate('MID:MA(CLOSE,周期);', bars, {
    parameters: chinese, parameterOverrides: { 周期: 61 },
  })).toThrow(/试算值.*范围/)
})

it('does not inherit caller parameters when evaluating auxiliary formulas', () => {
  const engine = new FormulaEngine()
  const options = { parameters: definitions, parameterOverrides: { N: 2 } }
  const result = engine.evaluate('A:N; B:"PHELP.B#DAY";', bars, {
    ...options, auxiliaryFormulas: { PHELP: 'B:7;' },
  })
  expect(result.outputs.map(line => line.data)).toEqual([[2, 2, 2, 2], [7, 7, 7, 7]])
  // 辅助公式不继承调用方的参数：辅助里的 N 未定义 → 该行留空并按行说明，不得借用调用方的 N。
  const inherited = engine.evaluate('B:"PHELP.B#WEEK";', bars, {
    ...options, auxiliaryFormulas: { PHELP: 'B:N;' },
  })
  expect(inherited.outputs[0].data.every(value => Number.isNaN(value)), '辅助公式不得借用调用方参数').toBe(true)
  expect(inherited.unsupported?.length ?? 0).toBeGreaterThan(0)
  expect(inherited.unsupported?.every(item => item.kind === 'runtime')).toBe(true)
  expect(inherited.unsupported?.every(item => /未定义/.test(item.reason) && /\bN\b/.test(item.reason))).toBe(true)
})

it('rejects nonpositive or fractional named MA periods in validation and evaluation', () => {
  const engine = new FormulaEngine()
  const valid = [{ name: 'N', min: 0, max: 20, defaultValue: 3 }]
  const nested = 'TWICE:=CLOSE*2; MID:IF(CLOSE>0,MA(TWICE,n),0);'
  for (const bad of [0, 2.5]) {
    const parameters = [{ ...valid[0], defaultValue: bad }]
    expect(() => engine.parse(nested, parameters)).toThrow(/MA.*正整数/)
    expect(() => engine.evaluate(nested, bars, { parameters, parameterOverrides: { N: 2 } })).toThrow(/MA.*正整数/)
    expect(() => engine.evaluate(nested, bars, { parameters: valid, parameterOverrides: { N: bad } })).toThrow(/MA.*正整数/)
  }
  expect(engine.evaluate(nested, bars, { parameters: valid }).outputs[0].data).toEqual([NaN, NaN, 92 / 3, 44])
  expect(() => engine.parse('MID:MA(CLOSE,2.5);')).not.toThrow()
})
