import { expect, it } from 'vitest'
import * as engine from '../../../web/src/formula-engine'
import type { Diagnostic } from '../../../web/src/formula-engine/native'
import { evaluateOnBars, evaluatePreviewBars, validateSource } from '../../src/formulas/evaluate.js'
import { bars } from './samples'
import { evaluateFormulaChart } from '../../../web/src/formulaIndicators'
import { formulaPaneFailures, formulaPaneNotices } from '../../../web/src/formulaStudio'

const source = '{😀}\r\n  A:=MISSING;\r\nB:A+1;\r\nX:C/0;\r\nY:MA(C,4);'
const input = { source, bars, dates: bars.map(b => new Date(b.timestamp).toISOString().slice(0,10)), limit: 10, totalBars: bars.length, truncated: false }
function slice(text: string, d: Diagnostic) {
  expect(d).toMatchObject({ code: expect.any(String), severity: expect.stringMatching(/^(error|warning|info)$/), stage: expect.any(String),
    revision: expect.stringMatching(/.+/), related: expect.any(Array), message: expect.stringMatching(/.+/), fix: expect.stringMatching(/.+/) })
  expect(d).toHaveProperty('nodeId')
  expect(d.message + d.fix).not.toMatch(/口径|方言|dialect|native-ir|options\.|StockContext/i)
  for (const pos of [d.span.start, d.span.end]) {
    const lines = text.slice(0,pos.offset).split(/\r\n?|\n/)
    expect([pos.line,pos.column]).toEqual([lines.length, lines.at(-1)!.length + 1])
  }
  return text.slice(d.span.start.offset,d.span.end.offset)
}

it('校验：错误、未来函数和同名提醒均可按 UTF-16 坐标回查', () => {
  const text = '{😀}  A:MA(C,;'
  const failure = validateSource(engine, text)
  expect(failure.ok).toBe(false)
  const d = failure.diagnostics![0]
  expect(d).toMatchObject({ code: 'SYN001', severity: 'error', span: { source: 'main' } })
  expect(slice(text,d)).toBe(';')
  const valid = 'C:=2;\r\nX:REFX(C,1);'
  const report = validateSource(engine, valid)
  expect(report.ok).toBe(true)
  expect(report.diagnostics!.map(d => [d.severity, slice(valid,d)])).toEqual([['info','C'],['warning','REFX(C,1)']])
})
it.each([evaluatePreviewBars, evaluateOnBars])('试算与图表：按行、关联上游、除零不报暖机', run => {
  const r = run(engine, input)
  expect(r.ok).toBe(true)
  const ds = r.diagnostics as Diagnostic[]
  expect(ds.map(d => [d.code, slice(source,d)])).toEqual([['DATA101','MISSING'],['DEP104','A'],['NUM102','C/0']])
  expect(ds[1].related).toEqual([ds[0].span])
  expect(ds.every(d => d.nodeId !== null)).toBe(true)
  const failure = run(engine, { ...input, source: 'X:MISSING;\nZ:BADFUNC(1);' })
  expect(failure.ok).toBe(false)
  expect(failure.diagnostics?.map(d => d.code)).toEqual(['DATA101','TYPE002'])
})
it('不同辅助源码各留一条诊断，不把周内重复计算当成多行', () => {
  const aux = 'X:MISSING;'
  const r = evaluateOnBars(engine, { ...input, source: 'V:"AUX.X#WEEK"; W:MISSING;', auxiliaryFormulas: { AUX: aux } })
  expect(r.diagnostics?.map(d => d.span.source)).toEqual(['AUX', 'main'])
  expect(slice(aux, r.diagnostics![0] as Diagnostic)).toBe('MISSING')
})

it('同一行多个变量与多个缺项：关联真正的上游；非有限值不在引用处重复告警', () => {
  const src = 'A:=MISSING; B:=OTHER; X:A; Y:EXP(1000); Z:Y+1;'
  const instance = new engine.FormulaEngine()
  instance.evaluate(src, bars)
  const issues = instance.lastRun!.diagnostics
  expect(issues[2].related).toEqual([issues[0].span])
  expect(issues.filter(d => d.code === 'NUM103').map(d => slice(src, d))).toEqual(['EXP(1000)'])
})

it('辅助语法错误归到辅助源码，参数试算错误回到参数所在位置而不是公式开头', () => {
  const helper = 'X:C;\nY:MA(C,;'
  const broken = evaluateOnBars(engine, { ...input, source: 'A:"AUX.X#DAY";', auxiliaryFormulas: { AUX: helper } })
  const err = broken.diagnostics?.filter(d => d.severity === 'error') ?? []
  expect(err).toHaveLength(1)
  expect(err[0].span.source).toBe('AUX')
  expect(slice(helper, err[0] as Diagnostic)).toBe(';')
  const src = 'A:MA(C,N);'
  const invalid = evaluatePreviewBars(engine, { ...input, source: src,
    parameters: [{ name: 'N', min: 1, max: 5, defaultValue: 2 }], parameterOverrides: { N: 2.5 } })
  expect(invalid.diagnostics?.[0]).toMatchObject({ code: 'TYPE002', stage: 'parameters' })
  expect(slice(src, invalid.diagnostics![0] as Diagnostic)).toBe('N')
})

it('已有可解析的短日期不改数值；校验只给日期提示，不把配置缺省误报为用户错误', () => {
  const src = 'A:DATE=241213; B:MA(C,3);'
  const valid = validateSource(engine, src)
  expect(valid.ok).toBe(true)
  expect(valid.diagnostics?.map(d => [d.code, d.severity, slice(src, d as Diagnostic)])).toEqual([['DATE004','warning','241213']])
  const trial = evaluateOnBars(engine, { ...input, source: src })
  expect(trial.diagnostics?.map(d => d.code)).toContain('DATE004')
  expect(trial.ok && trial.outputs[0].data.every(n => n === 0)).toBe(true)
})

it('校验提示参数个数，保留原来可以保存但不能运行的草稿；多条错误各有范围', () => {
  const src = 'A:MA(C);\nB:IF(C,1);'
  const valid = validateSource(engine, src)
  expect(valid.ok).toBe(true)
  expect(valid.diagnostics?.map(d => [d.code, d.severity, slice(src, d as Diagnostic)])).toEqual([
    ['TYPE002','warning','MA(C)'], ['TYPE002','warning','IF(C,1)'],
  ])
  const result = evaluateOnBars(engine, { ...input, source: src })
  expect(result.ok).toBe(false)
  expect(result.diagnostics?.[0]).toMatchObject({ code: 'TYPE002', severity: 'error', message: expect.stringContaining('需要 2 个参数') })
})
it.each(['training', 'masked', 'replay'] as const)('%s：回退时错误可定位，不把拒绝的现势数据改成有效数', contextMode => {
  const fallback = 'A:FINANCE(1) COLORRED;\nB:C;'
  const instance = new engine.FormulaEngine()
  const r = instance.evaluate(fallback, bars, { contextMode, dialect: contextMode === 'training' ? 'tdx-a-share-v1' : 'trainer-legacy', financeValue: () => { throw Error('must not read') } })
  expect(instance.lastRun?.path).toBe('legacy')
  expect(instance.lastRun!.diagnostics.map(d => [d.code, slice(fallback,d)])).toEqual([['COMPAT010','COLORRED'],['DATA101','FINANCE']])
  expect(instance.lastRun!.diagnostics[0].fix).toMatch(/逗号/)
  expect(r.outputs[0].data.every(Number.isNaN)).toBe(true)
})

it('两参数 SMA 与四参数 DRAWNUMBER 都能执行，不能误报参数个数', () => {
  const src = 'A:SMA(C,4); DRAWNUMBER(C>0,H,C,2);'
  expect(validateSource(engine, src).diagnostics).toEqual([])
  const instance = new engine.FormulaEngine()
  expect(instance.evaluate(src, bars).drawings).toHaveLength(bars.length)
  expect(instance.lastRun?.path).toBe('native')
})

it('STICKLINE 开头的新语句不是样式，跨行漏分号要提示补分号', () => {
  const src = 'A:C\nSTICKLINE(1,C,O,2,0);'
  const d = validateSource(engine, src).diagnostics![0]
  expect(slice(src, d as Diagnostic)).toBe('STICKLINE')
  expect(d.message).toBe('缺少 ;')
  expect(d.fix).toContain('补上 ;')
})

it('未选中的条件分支可以出现除零，不能说有效的输出已留空', () => {
  const instance = new engine.FormulaEngine()
  const result = instance.evaluate('A:IF(1,5,C/0);', bars)
  expect(result.outputs[0].data.every(v => v === 5)).toBe(true)
  const issue = instance.lastRun!.diagnostics.find(d => d.code === 'NUM102')!
  expect(issue.message).not.toContain('已留空')
})

it('挂图把语法错误定位到源码，未选中分支的计算提示不宣称图中有空值', () => {
  const bindings = [{ pane: 'sub' as const, slot: 0, formulaId: 1 }]
  const chart = (source: string) => evaluateFormulaChart({
    bars: bars.map((b,i) => ({ ...b, date: input.dates[i] })),
    formulas: [{ id: 1, name: 'TEST', description: '', placement: 'sub', source, enabled: true, builtin: false,
      futureFunctions: [], createdAt: '', updatedAt: '' }],
  })
  const problem = formulaPaneFailures(bindings, chart('A:C;\nB:MA(C,;'))[0]
  expect(problem.text).toContain('第 2 行')
  expect(problem.text).toContain('缺少表达式')
  expect(problem.text).not.toMatch(/Parser error|Lexer error|Expected expression/)
  const notice = formulaPaneNotices(bindings, chart('A:IF(1,5,C/0);'))[0]
  expect(notice.text).toContain('除数')
  expect(notice.text).not.toMatch(/存在空值|已留空/)
})
