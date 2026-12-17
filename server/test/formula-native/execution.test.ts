import { afterEach, expect, it, vi } from 'vitest'
import { FormulaEngine } from '../../../web/src/formula-engine/FormulaEngine'
import { Interpreter } from '../../../web/src/formula-engine/interpreter/Interpreter'
import { bars, snapshot } from './samples'
import { cases, fallback } from './cases'
import frozen from './bc69aa47.json'

const flag = 'TRAINER_FORMULA_NATIVE_ENGINE'
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

it.each(cases)('$name: native-ir/1 与 bc69aa47 及显式关闭后逐柱相同', ({ name, source, options }) => {
  const engine = new FormulaEngine()
  const visitor = vi.spyOn(Interpreter.prototype, 'visitProgram')
  vi.stubEnv(flag, undefined)
  const actual = engine.evaluate(source, bars, options)
  expect(engine.lastRun).toMatchObject({ path: 'native', version: 'native-ir/1' })
  expect(engine.lastRun?.executedNodes).toBeGreaterThan(0)
  expect(visitor).not.toHaveBeenCalled()
  expect(snapshot(actual)).toStrictEqual(frozen[name as keyof typeof frozen])
  vi.stubEnv(flag, '0')
  const old = engine.evaluate(source, bars, options)
  expect(engine.lastRun).toMatchObject({ path: 'legacy', fallbackReason: 'disabled' })
  expect(visitor).toHaveBeenCalled()
  expect(actual).toStrictEqual(old)
})

it('省略样式逗号：完整回退，原因可定位，下次调用不沿用', () => {
  const engine = new FormulaEngine()
  const visitor = vi.spyOn(Interpreter.prototype, 'visitProgram')
  const result = engine.evaluate(fallback.source, bars)
  expect(visitor).toHaveBeenCalledOnce()
  expect(engine.lastRun).toMatchObject({ path: 'legacy', fallbackReason: 'SYN001' })
  expect(engine.lastRun?.diagnostics).toContainEqual(expect.objectContaining({ code: 'COMPAT010', severity: 'info' }))
  expect(snapshot(result)).toStrictEqual(frozen.styleWithoutComma)
  vi.stubEnv(flag, '0')
  expect(engine.evaluate(fallback.source, bars)).toStrictEqual(result)
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === flag ? '1' : null })
  engine.evaluate('A:C;', bars)
  expect(engine.lastRun?.path).toBe('native')
  expect(engine.lastRun?.fallbackReason).toBeUndefined()
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === flag ? '0' : null })
  vi.stubEnv(flag, '1')
  engine.evaluate('A:C;', bars)
  expect(engine.lastRun?.path).toBe('legacy')
})

it('额外括号不能把 unsupported 的列号提前到左括号，也不能让数据源执行两次', () => {
  const source = `A:(FINANCE(999)); B:((INBLOCK('X'))); D:("SZ000001$CLOSE"); E:FINANCE(1);`
  const engine = new FormulaEngine()
  const financeValue = vi.fn(() => 12)
  const options = { contextMode: 'provided' as const, financeValue }
  const result = engine.evaluate(source, bars, options)
  expect(engine.lastRun?.path).toBe('native')
  expect(financeValue).toHaveBeenCalledOnce()
  vi.stubEnv(flag, '0')
  expect(result).toStrictEqual(engine.evaluate(source, bars, options))
})

it('编译后可脱离语法树执行，常量和输入连线取自 IR', async () => {
  const { compile } = await import('../../../web/src/formula-engine/native/compile')
  const { NativeEvaluator } = await import('../../../web/src/formula-engine/native/evaluator')
  const { ExecutionContext, FunctionRegistry } = await import('../../../web/src/formula-engine')
  const source = 'A:MA(C,2)+1;'
  const ast = new FormulaEngine().parse(source)
  const result = compile(source, 'main', ast, 'DAY', new Map())
  if (!('ir' in result)) throw Error(result.reason)
  ast.body.length = 0
  const ir: typeof result.ir = JSON.parse(JSON.stringify(result.ir))
  const sum = ir.nodes[ir.outputs[0].nodeId - 1]
  const literal = ir.nodes[sum.inputs[1] - 1]
  literal.data.value = '7'
  const context = new ExecutionContext(bars, new FunctionRegistry())
  new NativeEvaluator(context, ir).execute()
  expect(context.getOutputs().get('A')).toStrictEqual(bars.map((b, i) => i ? (b.close + bars[i-1].close) / 2 + 7 : NaN))
})

it('同一辅助公式的 +0 和 -0 实参不能在缓存中合并', () => {
  const engine = new FormulaEngine()
  const source = 'A:AUX.UP(-0); B:AUX.UP(0);'
  const options = { auxiliaryFormulas: { AUX: { source: 'UP:1/N;', parameters: [{ name: 'N', min: -1, max: 2, defaultValue: 1 }] } } }
  const result = engine.evaluate(source, bars, options)
  expect(engine.lastRun?.path).toBe('native')
  expect(result.outputs.map(o => o.data[0])).toEqual([-Infinity, Infinity])
  vi.stubEnv(flag, '0')
  expect(engine.evaluate(source, bars, options)).toStrictEqual(result)
})

it('P1 的纯窗口图可直接执行，别名复用；绘图和数据源不能按同名合并', async () => {
  const { analyzeFormula } = await import('../../../web/src/formula-engine/native')
  const { compile } = await import('../../../web/src/formula-engine/native/compile')
  const source = 'A:MA(C,2); B:MA(CLOSE,2);'
  const analysis = analyzeFormula(source, { axis: 'DAY', adjustment: 'forward', parameters: [] })
  const engine = new FormulaEngine()
  const program = compile(source, 'main', engine.parse(source), 'DAY', new Map())
  if (!('ir' in program)) throw Error(program.reason)
  const describe = (n: typeof analysis.ir.nodes[number]) => [n.op, n.id, n.inputs, n.type.unit, n.origins]
  expect(program.ir.nodes.map(describe)).toEqual(analysis.ir.nodes.map(describe))
  const r = engine.evaluate(source, bars)
  expect(engine.lastRun?.executedNodes).toBe(3)
  expect(r.outputs[0].data).toEqual(r.outputs[1].data)
  const financeValue = vi.fn().mockReturnValueOnce(3).mockReturnValueOnce(7)
  const observable = engine.evaluate(`A:FINANCE(1); B:FINANCE(1); DRAWTEXT(ISLASTBAR,H,'A'); DRAWTEXT(ISLASTBAR,H,'A');`, bars,
    { contextMode: 'provided', financeValue })
  expect(observable.outputs.map(o => o.data.at(-1))).toEqual([3,7])
  expect(observable.drawings).toHaveLength(2)
})

it('DRAWNULL 是逐柱空值，不是可用来折叠固定参数的常量', () => {
  const engine = new FormulaEngine()
  const source = 'A:FINANCE(IF(DRAWNULL,1,2)); B:IF(DRAWNULL,1,2);'
  const financeValue = vi.fn(() => 7)
  const options = { contextMode: 'provided' as const, financeValue }
  const actual = engine.evaluate(source, bars, options)
  expect(engine.lastRun?.path).toBe('native')
  vi.stubEnv(flag, '0')
  const old = engine.evaluate(source, bars, options)
  expect(financeValue).not.toHaveBeenCalled()
  expect(actual).toStrictEqual(old)
})

it('辅助公式有兼容写法时记录来源，不能把父级数据读两次', () => {
  const engine = new FormulaEngine()
  const source = 'A:FINANCE(1); B:AUX.UP();'
  const helper = 'UP:C COLORRED;'
  const financeValue = vi.fn(() => 7)
  const options = { contextMode: 'provided' as const, financeValue, auxiliaryFormulas: { AUX: helper } }
  const actual = engine.evaluate(source, bars, options)
  expect(engine.lastRun).toMatchObject({ path: 'legacy', fallbackReason: 'SYN001' })
  const info = engine.lastRun!.diagnostics.find(d => d.code === 'COMPAT010')!
  expect(info.span.source).toBe('AUX')
  expect(helper.slice(info.span.start.offset, info.span.end.offset)).toBe('COLORRED')
  expect(financeValue).toHaveBeenCalledOnce()
  vi.stubEnv(flag, '0')
  expect(engine.evaluate(source, bars, options)).toStrictEqual(actual)
})
