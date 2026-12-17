import { describe, expect, it } from 'vitest'
import { analyzeFormula, builtinTargets, type NativeConfig, type Span } from '../../../web/src/formula-engine/native'
import { samples } from './samples'

const config: NativeConfig = { axis: 'DAY', adjustment: 'forward', parameters: [], targets: builtinTargets }
const analyze = (source: string, patch: NativeConfig = {}) => analyzeFormula(source, { ...config, ...patch })

describe('词法与语法', () => {
  it('保留原始 CRLF、空白和两种注释；UTF-16 偏移、行列和尾开区间对应', () => {
    const source = '{注释🌱}\r\n // 一行\r\n信号: MA(\n C, 2), COLORRED;'
    const result = analyze(source)
    expect(result.blocked).toBe(false)
    expect(result.tokens.map(t => t.raw).join('')).toBe(source)
    expect(result.tokens.filter(t => t.kind === 'comment').map(t => t.raw)).toEqual(['{注释🌱}', '// 一行'])
    expect(result.tokens.filter(t => t.kind === 'newline').map(t => t.raw)).toEqual(['\r\n', '\r\n', '\n'])
    const span = result.ast[0].expression.span
    expect(span.start).toEqual({ line: 3, column: 5, offset: source.indexOf('MA') })
    expect(span.end).toEqual({ line: 4, column: 7, offset: source.indexOf(')') + 1 })
    expect(result.ast[0].styles).toEqual(['COLORRED'])
  })
  it('词法、语法错可定位；跳到下一语句，不把坏语句放进 IR', () => {
    const result = analyze('X:MA(C,);\r\nY:1; Z:C')
    expect(result.blocked).toBe(true)
    expect(result.diagnostics.map(d => [d.code, d.span.start.line, d.span.start.column])).toEqual([['SYN001', 1, 8], ['SYN001', 2, 9]])
    expect(result.ir.outputs.map(o => o.name)).toEqual(['Y'])
    expect(analyze('X:1;\r\n {未闭合').diagnostics[0]).toMatchObject({ stage: 'lexer', span: { start: { line: 2, column: 2 } } })
    expect(analyze('X:@;').diagnostics).toHaveLength(1)
  })
})

describe('规范化 DAG 与绑定', () => {
  it('同源同配置稳定、可序列化，列别名及等价窗口唯一化，保留所有来源', () => {
    const source = '短:=MA(C, 2);\nA:短+1; B:ma(CLOSE,2); D:MA(C#WEEK,2);'
    const { ir, bindings, blocked } = analyze(source)
    expect(blocked).toBe(false)
    expect(JSON.parse(JSON.stringify(ir))).toStrictEqual(ir)
    expect(analyze(source).ir).toStrictEqual(ir)
    const text = (span: Span) => source.slice(span.start.offset, span.end.offset)
    expect(ir.nodes.map(n => n.id)).toEqual(ir.nodes.map((_, i) => i + 1))
    for (const node of ir.nodes) {
      expect(node.inputs.every(id => id > 0 && id < node.id)).toBe(true)
      expect(node.version).toBe(ir.version)
      expect(node.precision).toBe('float64')
      expect(node.nullPolicy).toBeTruthy()
      expect(text(node.span)).toBeTruthy()
    }
    expect(ir.nodes.filter(n => n.op === 'resample')).toHaveLength(1)
    const windows = ir.nodes.filter(n => n.op === 'window')
    expect(windows.map(n => n.type.axis)).toEqual(['DAY', 'WEEK'])
    expect(windows[0].origins.map(text)).toEqual(expect.arrayContaining(['MA(C, 2)', 'ma(CLOSE,2)']))
    expect(windows[0].type).toMatchObject({ shape: 'series', dimension: 'price', adjustment: 'forward', nullable: true })
    expect(ir.nodes[ir.outputs[1].nodeId - 1]).toEqual(windows[0])
    expect(bindings.find(b => text(b.span) === '短')).toMatchObject({ kind: 'local', nodeId: windows[0].id })
  })
  it('量纲、优先级、固定参数、专用递推、选择和回填各自落到真实节点', () => {
    const source = 'T:=N+2*3; A:EMA(C,T); B:C*V; D:AMOUNT/V; E:IF(C>O,H,L); F:BACKSET(C>O,2);'
    const result = analyze(source, { parameters: [{ name: 'N', min: 1, max: 10, defaultValue: 4 }] })
    expect(result.blocked).toBe(false)
    const { nodes, outputs } = result.ir
    const out = outputs.map(o => nodes[o.nodeId - 1])
    expect(out.map(n => n.op)).toEqual(['recurrence', 'binary', 'binary', 'select', 'backfill'])
    expect(out.map(n => n.type.dimension)).toEqual(['price', 'amount', 'price', 'price', 'boolean'])
    expect(out[0].data).toMatchObject({ name: 'EMA', state: 'per-series' })
    expect(out[4].causality).toBe('future')
    const size = nodes[out[0].inputs[1] - 1]
    expect(size.constant).toBe(true)
    expect(nodes[size.inputs[1] - 1].data.operator).toBe('*')
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ severity: 'warning', code: 'LOOK006', nodeId: out[4].id }))
    expect(result.symbols.find(s => s.name === 'N')?.kind).toBe('parameter')
  })
  it('重名、参数遮蔽、未定义与类型错误被阻断；局部覆盖内置别名有信息提示', () => {
    const parameters = [{ name: 'N', min: 1, max: 10, defaultValue: 4 }]
    for (const source of ['A:=1; a:C;', 'N:=3; A:N;', 'A:UNKNOWN;', 'A:MA(C,0);', 'A:EMA(C,C);',
      'A:REF(C,-1);', 'A:IF(C,H,L);', "A:'text';", 'A:C+V;', 'A:MACD.DIF(C,2,3);']) {
      expect(analyze(source, { parameters }).blocked, source).toBe(true)
    }
    const shadow = analyze('DIF:EMA(C,12)-EMA(C,26); A:DIF; B:REF(C,0);')
    expect(shadow.blocked).toBe(false)
    expect(shadow.diagnostics[0]).toMatchObject({ code: 'BIND009', severity: 'info' })
    expect(shadow.ir.outputs[0].nodeId).toBe(shadow.ir.outputs[1].nodeId)
  })
  it('带参辅助公式按实参绑定；循环和超深依赖有界；重复错误只报一次', () => {
    const helper = (source: string) => ({ kind: 'formula' as const, parameters: [], revision: '1', source })
    const targets = { AUX: { ...helper('结果:C*N;'), parameters: [{ name: 'N', min: 1, max: 9, defaultValue: 2 }] } }
    expect(analyze('A:"AUX.结果"(2+1);', { targets }).blocked).toBe(false)
    expect(analyze('A:AUX.结果(C);', { targets }).blocked).toBe(true)
    const cycle = analyze('X:AUX.X#DAY;', { targets: { AUX: helper('X:AUX.X#DAY;') } })
    expect(cycle.diagnostics.some(d => d.code === 'BIND009' && d.message.includes('循环'))).toBe(true)
    const chain = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`T${i}`, helper(i === 8 ? 'X:C;' : `X:T${i + 1}.X#DAY;`)]))
    expect(analyze('A:T0.X#DAY;', { targets: chain }).diagnostics.some(d => d.message.includes('深度'))).toBe(true)
    const repeated = analyze('X:AUX.X#DAY; Y:AUX.X#DAY;', { targets: { AUX: helper('X:DATE=241213;') } })
    expect(repeated.diagnostics.filter(d => d.code === 'DATE004')).toHaveLength(1)
  })
  it.each(samples.slice(0, 3))('内置 $name 都形成可用的静态输出', ({ source }) => {
    const result = analyze(source)
    expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([])
    expect(result.ir.outputs.length).toBeGreaterThan(0)
  })
  it('函数名、引用目标与参数不得同名；位置参数需符合定义，缺少定义不是空参数表', () => {
    for (const name of ['MA', 'KDJ', 'CLOSE', 'TOLOTS']) {
      const result = analyze('A:1;', { parameters: [{ name, min: 1, max: 2, defaultValue: 2 }] })
      expect(result.diagnostics, name).toContainEqual(expect.objectContaining({ code: 'BIND009', severity: 'error' }))
    }
    const target = { kind: 'formula', revision: '1', source: 'X:C;', parameters: [] } as const
    const missing = analyze('A:AUX.X#DAY;', { targets: { AUX: { ...target, source: '' } } })
    expect(missing.diagnostics).toContainEqual(expect.objectContaining({ code: 'CFG008', evidence: 'targets.AUX.source' }))
    expect(analyze('A:MACD.DIF(1.5,2,3);').blocked).toBe(true)
  })
  it('按调用点定位诊断，文本不能混入数值位，选择条件和偏移检查不退化', () => {
    for (const source of ["DRAWICON(C>O,'text',1);", 'A:IF(C>O,1,LOTS(1));', 'A:REF(C,1.5);', 'A:MA(V,SHARES(2));']) {
      expect(analyze(source).blocked, source).toBe(true)
    }
    const source = 'X:C;\nY:DATE=241213;'
    const { diagnostics, ir } = analyze(source, { revision: 'edit-2' })
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({ code: 'DATE004', severity: 'error', stage: 'units', revision: 'edit-2', span: { start: { line: 2, column: 8 } } })
    expect(ir.nodes[diagnostics[0].nodeId! - 1].span).toEqual(diagnostics[0].span)
  })
})
