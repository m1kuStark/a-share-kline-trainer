import { describe, expect, it } from 'vitest'
import { analyzeFormula, builtinTargets, type NativeConfig } from '../../../web/src/formula-engine/native'

const config: NativeConfig = {
  axis: 'DAY', adjustment: 'forward', parameters: [], targets: builtinTargets, contextMode: 'provided',
}
const check = (source: string, patch: NativeConfig = {}) => analyzeFormula(source, { ...config, ...patch })
function blocked(source: string, code: string, patch?: NativeConfig) {
  const result = check(source, patch)
  expect(result.blocked).toBe(true)
  const errors = result.diagnostics.filter(d => d.code === code && d.severity === 'error')
  expect(errors, JSON.stringify(result.diagnostics)).not.toHaveLength(0)
  expect(errors[0].fix).toBeTruthy()
  return errors[0]
}
function valid(source: string, patch?: NativeConfig) {
  const result = check(source, patch)
  expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([])
  expect(result.blocked).toBe(false)
  return result
}

describe('显式配置 / CFG008', () => {
  it('分别指出缺项，空定义必须显式提供，不用收盘价或首柱推断配置', () => {
    const result = analyzeFormula('A:C; B:MA(C,2);')
    expect(result.blocked).toBe(true)
    expect(result.diagnostics.filter(d => d.code === 'CFG008').map(d => d.evidence).sort())
      .toEqual(['adjustment', 'axis', 'parameters'])
    valid('A:C; B:MA(C,2);')
    blocked('A:C;', 'CFG008', { adjustment: ' ' })
    blocked('A:C;', 'CFG008', { axis: 'YEAR' as never })
  })
  it('引用须绑定到选定版本、存在的输出线和参数定义', () => {
    const source = 'A:"AUX.UP#WEEK";'
    expect(blocked(source, 'CFG008').message).toContain('AUX')
    blocked('A:MACD.DIF#DAY;', 'CFG008', { targets: undefined })
    const target = { kind: 'formula', revision: 'r7', source: 'UP:MA(C,3);', parameters: [] } as const
    blocked(source, 'CFG008', { targets: { AUX: { ...target, revision: '' } } })
    blocked(source, 'CFG008', { targets: { AUX: { ...target, parameters: undefined } } })
    blocked('A:AUX.BAD#DAY;', 'BIND009', { targets: { AUX: target } })
    const result = valid(source, { targets: { aux: target } })
    expect(result.ir.nodes.find(n => n.op === 'reference')?.data).toMatchObject({ target: 'AUX.UP', revision: 'r7' })
    expect(result.ir.nodes.find(n => n.op === 'window')?.span.source).toContain('AUX')
  })
})

describe('成交量 / UNIT003', () => {
  const rate = { sharesPerLot: 100 }
  it.each(['+', '-', '=', '<>', '>=', '<'])('股 %s 手：标出运算符和两个操作数', op => {
    const source = `A:VOL ${op} TOLOTS(V);`
    const d = blocked(source, 'UNIT003', rate)
    const slice = (s: typeof d.span) => source.slice(s.start.offset, s.end.offset)
    expect(slice(d.span)).toBe(op)
    expect(d.related.map(slice)).toEqual(['VOL', 'TOLOTS(V)'])
    expect(d.stage).toBe('units')
  })
  it('保持列单位到窗口、引用和分支；转换必须有可信正整数绑定', () => {
    blocked('手量:=TOLOTS(V); A:MA(手量,2)+REF(V,1);', 'UNIT003', rate)
    blocked('A:IF(C>O,V,TOLOTS(V));', 'UNIT003', rate)
    for (const sharesPerLot of [undefined, 0, -1, 0.5, NaN]) blocked('A:TOLOTS(VOLUME);', 'UNIT003', { sharesPerLot })
    const result = valid('手量:=TOLOTS(VOL()); A:手量>LOTS(8); B:TOSHARES(手量)+V; D:V>SHARES(100);', rate)
    expect(result.ir.nodes.filter(n => n.op === 'convert').map(n => [n.type.unit, n.data.sharesPerLot]))
      .toEqual([['lot', 100], ['share', 100]])
  })
})

describe('日历码 / DATE004', () => {
  it.each(['241213', '2024-12-13', '20241332', '20230229', '19000229', '20240101.0', "'20240101'"])('比较和日期赋值拒绝 %s', text => {
    for (const source of [`A:DATE() >= ${text};`, `A:${text}=DATE;`, `DATE:=${text};`, `D:=DATEVALUE(${text});`]) {
      const d = blocked(source, 'DATE004')
      expect(source.slice(d.span.start.offset, d.span.end.offset)).toBe(text)
      expect(d.fix).toContain('YYYYMMDD')
    }
  })
  it('识别别名、条件与闰年，不把普通数字当日期', () => {
    blocked('D:=DATE; N:=241213; A:D<N;', 'DATE004')
    blocked('A:IF(C>O,DATE,20240230);', 'DATE004')
    valid('D:=DATEVALUE(20240229); A:D=DATE; B:DATE>=20000229; X:241213;')
    valid('DATE:=20241213; A:DATE()=DATE;')
  })
})

describe('轴 / AXIS005', () => {
  it.each(['X:C#DAY+C#WEEK;', 'X:MACD.DIF#MONTH="MACD.DIF#WEEK";', 'X:CROSS(C,MACD.DIF#WEEK);',
    'X:HY_INDEXC#WEEK;', 'Y:=V#MONTH; X:IF(C>O,Y,Y);'])('拒绝 %s', source => {
    blocked(source, 'AXIS005', { sources: ['industryIndex'] })
  })
  it('聚合柱不能拆轴；日线专用字段在辅助公式内也要检查', () => {
    for (const axis of ['WEEK', 'MONTH'] as const) {
      blocked('X:HY_INDEXC;', 'AXIS005', { axis, sources: ['industryIndex'] })
      blocked('X:C#DAY;', 'AXIS005', { axis })
    }
    blocked('X:AUX.A#WEEK;', 'AXIS005', {
      targets: { AUX: { kind: 'formula', revision: 'r1', parameters: [], source: 'A:HY_INDEXC;' } }, sources: ['industryIndex'],
    })
    valid('X:HY_INDEXC+C#DAY; Y:MACD.DIF#WEEK-MACD.DEA#WEEK;', { sources: ['industryIndex'] })
    valid('X:C#MONTH+O;', { axis: 'MONTH' })
  })
})

describe('现势权限 / CAP007', () => {
  it.each([
    ['A:FINANCE(1);', 'finance'], ['A:INBLOCK(\'test\');', 'blocks'], ['A:="SZ000001$CLOSE";', 'crossSymbol'],
    ['T:=HYBLOCK;', 'HYBLOCK'], ['T:=GNBLOCK();', 'GNBLOCK'], ['T:=FGBLOCK;', 'FGBLOCK'], ['T:=DYBLOCK;', 'DYBLOCK'],
    ['A:HY_INDEXV;', 'industryIndex'],
  ] as const)('不读取、不补值：%s', (source, capability) => {
    const sources = [capability]
    for (const contextMode of ['masked', 'replay', 'training'] as const) {
      const result = check(source, { contextMode, sources })
      expect(result.blocked).toBe(true)
      expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'CAP007', evidence: 'forbidden' }))
      expect(result.ir.nodes.some(n => n.op === 'readCurrent')).toBe(false)
      expect(result.ir.outputs).toEqual([])
    }
    expect(blocked(source, 'CAP007').evidence).toBe('missing-source')
    blocked(source, 'CAP007', { contextMode: undefined, sources })
    valid(source, { sources })
  })
  it('不能借死分支、辅助引用、动态财务编号或板块名绕过许可', () => {
    blocked('A:IF(C>O,FINANCE(2),0);', 'CAP007')
    blocked('A:FINANCE(C);', 'CAP007')
    blocked('A:AUX.X#DAY;', 'CAP007', { contextMode: 'replay', sources: ['finance'], targets: {
      AUX: { kind: 'formula', revision: 'r1', parameters: [], source: 'X:FINANCE(4);' },
    } })
    blocked('A:FINANCE(3);', 'CAP007', { contextMode: 'masked', stockCode: '600000' })
    blocked('A:FINANCE(3);', 'CAP007', { stockCode: '999999' })
    valid('A:FINANCE(3);', { contextMode: 'training', stockCode: '600000' })
  })
  it('注入不等于已具备任意编号或未知身份；有来源的股本和金额仍保留量纲', () => {
    const finance: NativeConfig = { sources: ['finance'], sharesPerLot: 10 }
    blocked('X:FINANCE(99);', 'CAP007', finance)
    blocked('X:FINANCE(3);', 'CAP007', { stockCode: '60' })
    blocked('X:FINANCE(7)>TOLOTS(V);', 'UNIT003', finance)
    valid('X:FINANCE(7)>V; Y:FINANCE(10)+AMOUNT; Z:FINANCE(3)=1;', { ...finance, stockCode: '600000' })
  })
  it('现势函数接收文本列时不能把另一根轴的值当作本轴参数', () => {
    const sources: NativeConfig['sources'] = ['blocks', 'HYBLOCK']
    blocked('X:INBLOCK(HYBLOCK#WEEK);', 'AXIS005', { sources })
    valid('X:INBLOCK(HYBLOCK);', { sources })
  })
})
