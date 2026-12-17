import { expect, it } from 'vitest'
import * as engine from '../../../web/src/formula-engine'
import type { Diagnostic } from '../../../web/src/formula-engine/native'
import { evaluatePreviewBars, validateSource } from '../../src/formulas/evaluate.js'
import { blankRows } from '../../../web/src/formulaDiagnostics'
import { evaluateFormulaChart } from '../../../web/src/formulaIndicators'
import { formulaPaneNotices, studioFailureLines, studioProprietaryHints, studioUnrenderableSummary } from '../../../web/src/formulaStudio'
import { bars } from './samples'

const dates = bars.map(b => new Date(b.timestamp).toISOString().slice(0, 10))
const bindings = [{ pane: 'sub' as const, slot: 0, formulaId: 1 }]
function chart(source: string) {
  return evaluateFormulaChart({ bars: bars.map((b, i) => ({ ...b, date: dates[i] })),
    formulas: [{ id: 1, name: 'TEST', description: '', placement: 'sub', source, enabled: true, builtin: false,
      futureFunctions: [], createdAt: '', updatedAt: '' }] })
}
function preview(raw: string, auxiliaryFormulas?: Record<string, string>) {
  const source = raw.trim().replace(/\r\n?/g, '\n')
  const result = evaluatePreviewBars(engine, { source, bars, dates, totalBars: bars.length, truncated: false, auxiliaryFormulas })
  if (!result.ok) throw Error(result.error.message)
  const diagnostics = engine.FormulaEngine.draftDiagnostics(result.diagnostics as Diagnostic[], raw)
  const rows = blankRows(result.unsupported, diagnostics, true)
  return { ...result, diagnostics, failures: studioFailureLines(raw, rows) }
}

it('FEV-DIAG-VALUE distinguishes retained results from genuinely blank statements', () => {
  const source = 'A:IF(1,5,FINANCE(999));\nB:CLOSE/300;'
  const r = preview(source)
  expect(r.outputs[0].data).toEqual(bars.map(() => 5))
  expect(r.unsupported).toMatchObject([{ name: 'FINANCE(999)', line: 1, column: 10 }])
  expect(r.diagnostics.some(d => d.code === 'DATA101' && d.message.includes('FINANCE'))).toBe(true)
  expect(r.failures).toEqual([])
  const renders = chart(source)
  const [notice] = formulaPaneNotices(bindings, renders)
  expect(notice.text).toContain('FINANCE')
  const hints = studioProprietaryHints(source)
  expect(hints[0].text).toContain('FINANCE')
  expect([...r.warnings, ...renders[0].warnings, notice.headline, notice.text, notice.guidance, hints[0].text].join('\n'))
    .not.toMatch(/已留空|行不生效|删掉|注释掉/)
  for (const expr of ['FINANCE(999)', 'FINANCE(REF(C,1))']) {
    const direct = preview(`A:${expr}; B:C;`)
    expect(direct.outputs[0].data).toEqual(bars.map(() => null))
    expect(direct.outputs[1].data).toEqual(bars.map(b => b.close))
    expect(direct.failures).toHaveLength(1)
    expect(direct.warnings.join()).toContain('已留空')
  }
})

it('never labels a partially valid series or a compatibility result as all blank', () => {
  for (const style of ['', ' COLORRED']) {
    const r = preview(`A:IF(C>14,5,FINANCE(999))${style}; B:FINANCE(999);`)
    expect(r.outputs[0].data).toEqual(bars.map(b => b.close > 14 ? 5 : null))
    expect(r.failures).toHaveLength(1)
    expect(r.failures[0].column).toBe(30 + style.length)
  }
  let reads = 0
  const instance = new engine.FormulaEngine()
  const result = instance.evaluate('A:IF(1,5,FINANCE(1)); B:FINANCE(1);', bars, {
    contextMode: 'masked', financeValue: () => { reads++; return 42 },
  })
  expect(reads).toBe(0)
  expect(result.outputs[0].data.every(v => v === 5)).toBe(true)
  expect(result.outputs[1].data.every(Number.isNaN)).toBe(true)
  expect(result.unsupported).toHaveLength(2)
  expect(blankRows(result.unsupported, instance.lastRun!.diagnostics)).toHaveLength(1)
})

it('FEV-DIAG-BLOCKER reports the actual parse blocker past a compatible style', () => {
  const source = 'A:C COLORRED;\nB:KDJ.K(9);'
  for (const s of [source, source.replace('C COLOR', 'C,COLOR')]) {
    const result = validateSource(engine, s)
    expect(result.ok).toBe(false)
    const issues = result.diagnostics!.filter(d => d.severity === 'error')
    expect(issues).toHaveLength(1)
    expect(issues[0].message).toMatch(/KDJ.*需要 3 个参数/)
    expect(issues[0].span.start).toMatchObject({ line: 2, column: 3 })
    expect(chart(s)[0].error).toMatch(/KDJ.*3 个参数/)
  }
  expect(validateSource(engine, source.replace('K(9)', 'K(9,3,3)')).ok).toBe(true)
  const broken = validateSource(engine, 'A:C COLORRED;\nB:MA(C,;')
  expect(broken.diagnostics!.filter(d => d.severity === 'error').map(d => d.span.start.line)).toEqual([2])
})

it('FEV-DIAG-DRAFT locates the failing tokens in the original draft exactly once', () => {
  const multi = '甲:CLOSE+\n  FINANCE(999);\n乙:OPEN+\n MISSING;\n有效:C;'
  for (const raw of [multi, '\ufeff \r\n  {😀} ' + multi.replaceAll('\n','\r\n')]) {
    const { failures, diagnostics } = preview(raw)
    const shift = raw === multi ? 0 : 1
    expect(failures.map(f => [f.line, f.column])).toEqual([[2 + shift, 3], [4 + shift, 2]])
    expect(diagnostics.map(d => raw.slice(d.span.start.offset, d.span.end.offset))).toEqual(['FINANCE(999)', 'MISSING'])
  }
  const first = preview('\ufeff  A:MISSING;\r\nB:A;')
  expect(first.failures[0]).toMatchObject({ line: 1, column: 6 })
  expect(first.failures[1]).toMatchObject({ line: 2, column: 3, upstreamLine: 1 })
  const aux = preview('V:"AUX.X#WEEK"; W:C;', { AUX: 'X:MISSING;' })
  expect(aux.failures[0]).toMatchObject({ line: null, column: null })
  expect(aux.failures[0].text).toContain('AUX')
})

it('FEV-DIAG-SIBLINGS keeps both tokens but counts each failed statement once', () => {
  const source = '甲:FINANCE(999)+MISSING;\n乙:CLOSE;'
  const { diagnostics, failures } = preview(source)
  expect(diagnostics.map(d => [d.span.start.line, d.span.start.column, source.slice(d.span.start.offset, d.span.end.offset)]))
    .toEqual([[1, 3, 'FINANCE(999)'], [1, 16, 'MISSING']])
  expect(new Set(diagnostics.map(d => d.nodeId)).size).toBe(2)
  expect(failures.map(f => [f.line,f.column])).toEqual([[1,3],[1,16]])
  expect(studioUnrenderableSummary(failures)).toEqual({ lines: 1, located: 1, unknown: 0 })
  const [notice] = formulaPaneNotices(bindings, chart(source))
  expect(notice.headline).toContain('1 行')
  expect(notice.details).toHaveLength(2)
  expect(studioUnrenderableSummary(preview('A:FINANCE(999); B:MISSING; C1:C;').failures).lines).toBe(2)
})

it('combines repeated helper prefixes without contradicting a partially valid result', () => {
  const sample = [10,11].map((close,i) => ({ ...bars[i], timestamp: new Date(2024,0,1+i,10).getTime(), open:close,high:close,low:close,close }))
  const r = evaluatePreviewBars(engine, { source:'A:"AUX.X#WEEK";', bars:sample, dates:['2024-01-01','2024-01-02'],
    totalBars:2, truncated:false, auxiliaryFormulas:{ AUX:'X:IF(C>10,5,FINANCE(999));' } })
  if (!r.ok) throw Error(r.error.message)
  expect(r.outputs[0].data).toEqual([null,5])
  expect(r.diagnostics!.filter(d => d.code === 'DATA101')).toHaveLength(1)
  expect(r.diagnostics![0]).toMatchObject({ severity: 'info', span: { source: 'AUX' } })
  expect(blankRows(r.unsupported, r.diagnostics as Diagnostic[])).toHaveLength(0)
  expect(r.warnings.join()).not.toMatch(/已留空|删掉/)
  const reverse = evaluatePreviewBars(engine, { source:'A:"AUX.X#WEEK";', bars:sample, dates:['2024-01-01','2024-01-02'],
    totalBars:2, truncated:false, auxiliaryFormulas:{ AUX:'X:IF(C<11,5,FINANCE(999));' } })
  if (!reverse.ok) throw Error(reverse.error.message)
  expect(reverse.outputs[0].data).toEqual([5,null])
  expect(reverse.diagnostics!.filter(d => d.code === 'DATA101').map(d => d.severity)).toEqual(['info'])
})

it('keeps a lexer blocker apart from an earlier accepted style', () => {
  const s = 'A:C COLORRED;\nB:@;'
  const r = validateSource(engine,s)
  expect(r.ok).toBe(false)
  expect(r.diagnostics!.filter(d => d.severity === 'error').map(d => d.span.start)).toEqual([{line:2,column:3,offset:s.indexOf('@')}])
  const bad = validateSource(engine,'A:C COLORRED;\nB:KDJ.K(9);')
  expect(bad.diagnostics![0].fix).toContain('参数')
  const syntax = validateSource(engine, 'A:MA(C,;\nB:C COLORRED;\nX:IF(C,1,;')
  expect(syntax.diagnostics!.filter(d => d.severity === 'error').map(d => d.span.start.line)).toEqual([1,3])
})

it('keeps original operand positions on the compatibility path too', () => {
  const r = preview('A:FINANCE(999)+\n MISSING COLORRED;B:C;')
  expect(r.diagnostics.map(d => d.code)).toContain('COMPAT010')
  expect(r.failures.map(f => [f.line, f.column])).toEqual([[1,3],[2,2]])
  expect(studioUnrenderableSummary(r.failures).lines).toBe(1)
  expect(r.unsupported?.[1]).toMatchObject({line:1,column:1,kind:'runtime'})
})

it('identifies two unbound operands without evaluating skipped inputs or changing legacy calls', () => {
  for (const suffix of ['', ' COLORRED']) {
    const src = `P:=2; A:FOO+BAR+P+C+OBV+CURRBARSCOUNT+HYBLOCK+FINANCE(1)${suffix};B:C;`
    let reads = 0
    const instance = new engine.FormulaEngine()
    const result = instance.evaluate(src,bars,{ financeValue: () => { reads++;return 9 } })
    expect(reads).toBe(0)
    expect(result.unsupported).toHaveLength(1)
    expect(result.outputs[0].data.every(Number.isNaN)).toBe(true)
    const reports = instance.lastRun!.diagnostics.filter(d => d.code === 'DATA101')
    expect(reports.map(d => src.slice(d.span.start.offset,d.span.end.offset))).toEqual(['FOO','BAR'])
    expect(reports[1].message).toContain('BAR')
    const nested = preview(`A:FOO+FINANCE(SKIPPED)+(-OTHER)${suffix};B:C;`)
    expect(nested.failures.map(f => f.column)).toEqual([3,26])
    const failures = preview(src).failures
    expect(failures.map(f => [f.column,f.kind])).toEqual([[9,'runtime'],[13,'runtime']])
    expect(studioUnrenderableSummary(failures).lines).toBe(1)
  }
})

it('FEV-DIAG-CAUSE keeps extra unknown names distinct from their downstream users', () => {
  for (const style of ['', ' COLORRED']) {
    const s = `\r\n A:FOO+BAR${style};\r\nB:A;\r\nZ:C;`
    const r = preview(s)
    expect(r.unsupported?.map(c => c.kind)).toEqual(['runtime','downstream'])
    expect(r.failures.map(f => [f.kind,f.line,f.upstreamLine])).toEqual([
      ['runtime',2,null], ['runtime',2,null], ['downstream',3,2],
    ])
    expect(r.failures[1].text).toContain('BAR')
    expect(r.failures[2].text).toContain('引用了第 2 行')
    expect(studioUnrenderableSummary(r.failures).lines).toBe(2)
    const projected = blankRows([...r.unsupported!].reverse(), r.diagnostics)
    expect(projected.map(x => x.kind)).toEqual(['runtime','runtime','downstream'])
  }
})

it('FEV-DIAG-MIXED preserves real lexer and parser failures across statements', () => {
  for (const s of ['A:@;\nB:MA(C,;', 'B:MA(C,;\nA:@;', 'A:@;\nV:C COLORRED;\nB:MA(C,;']) {
    const r = validateSource(engine,s)
    expect(r.ok).toBe(false)
    const errors = r.diagnostics!.filter(d => d.severity === 'error')
    expect(errors.map(d => d.span.start.offset)).toEqual([s.indexOf('@'),s.indexOf(',;')+1].sort((a,b) => a-b))
    expect(errors.map(d => d.stage).sort()).toEqual(['lexer','parser'])
  }
})

it('FEV-DIAG-CONTEXT reports unknown names after a missing context without invoking providers', () => {
  for (const style of ['', ' COLORRED']) {
    const s = `A:FROMOPEN+FOO+BAR+FINANCE(1)${style};B:C;`
    const instance = new engine.FormulaEngine()
    let reads = 0
    const r = instance.evaluate(s,bars,{dialect:'tdx-a-share-v1', financeValue: () => { reads++; return 1 }})
    expect(reads).toBe(0)
    expect(r.unsupported).toHaveLength(1)
    expect(r.outputs[1].data).toEqual(bars.map(b => b.close))
    const issues = instance.lastRun!.diagnostics.filter(d => d.code === 'DATA101')
    expect(issues.map(d => s.slice(d.span.start.offset,d.span.end.offset))).toEqual(['FROMOPEN','FOO','BAR'])
    expect(issues.map(d => d.message)).toEqual([expect.stringContaining('FROMOPEN'),expect.stringContaining('FOO'),expect.stringContaining('BAR')])
    expect(studioUnrenderableSummary(blankRows(r.unsupported,issues)).lines).toBe(1)
  }
})

it('FEV-DIAG-RECOVER checks recovered syntax against actually accepted statements', () => {
  for (const valid of ['A:C,;', 'A:C COLORRED;', 'A:C,;{分号;不是分隔符}', 'A:C,;\n// ;\n']) {
    expect(validateSource(engine, valid + 'B:C;').ok).toBe(true)
    for (const s of [valid + '\nB:@;', 'B:@; ' + valid, 'B:MA(C,; ' + valid]) {
      const result = validateSource(engine, s)
      expect(result.ok).toBe(false)
      expect(result.diagnostics!.filter(d => d.severity === 'error').map(d => d.span.start.offset))
        .toEqual([s.includes('@') ? s.indexOf('@') : s.indexOf(',;')+1])
      expect(chart(s)[0].error).toMatch(s.includes('@') ? /无法识别/ : /表达式/)
    }
  }
  const more = 'X:C,;{;}A:@; B:MA(C,; C1:C COLORRED; D:IF(C,1,;'
  expect(validateSource(engine,more).diagnostics!.filter(d => d.severity === 'error').map(d => d.span.start.offset))
    .toEqual([more.indexOf('@'),more.indexOf(',;',more.indexOf('@'))+1,more.lastIndexOf(';')])
})
