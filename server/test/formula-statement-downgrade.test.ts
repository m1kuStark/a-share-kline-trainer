import { describe, expect, it } from 'vitest'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { ENGINE_FUNCTION_NAMES } from '../../web/src/formula-engine/capabilities'
import { scanFutureFunctions } from '../../web/src/formula-engine/futureFunctions'
import type { MarketData } from '../../web/src/formula-engine/types/MarketData'
import type { FormulaEngineModule } from '../src/formulas/engine.js'
import { evaluateOnBars, unsupportedCallsOf, unsupportedWarningText } from '../src/formulas/evaluate.js'
import { timestampOfDate } from '../src/formulas/data.js'
import type { FormulaBar } from '../src/formulas/types.js'

// V14-FORMULA-CTX-01 回归：语句级运行期失败的按行降级、致命类仍整条报错，
// 以及本卡新增的 FILTERX / TR 与 REF 非整数周期口径。
//
// 夹具全部是合成行情与合成公式，不含任何本机私有公式名或源码。
// 期望值一律手算（oracle 写在用例里），不引用产品实现算出的值当期望。

const engine = new FormulaEngine()

/**
 * 6 根合成日线。逐根设计：
 * - 第 2 根（index 1）跳空高开：真实波幅由「最高-昨收」决定，而不是「最高-最低」；
 * - 第 4 根（index 3）十字星：真实波幅取最小值；
 * - 收盘>开盘 的阳线落在 index 0/1/2/4，用于 FILTERX 的簇内取舍。
 */
const ROWS = [
  { open: 10, high: 12, low: 9, close: 11 },
  { open: 11, high: 13, low: 12.5, close: 12.8 },
  { open: 12.8, high: 14.5, low: 12, close: 14 },
  { open: 14, high: 14.2, low: 13.9, close: 14 },
  { open: 14, high: 16, low: 13, close: 15 },
  { open: 15, high: 15.2, low: 14, close: 14.4 },
]

const bars: MarketData[] = ROWS.map((row, index) => ({
  ...row,
  volume: 1000 + index * 10,
  timestamp: new Date('2025-01-06').getTime() + index * 86400000,
}))

interface Diagnostic {
  name: string
  line: number | null
  column: number | null
  reason: string
  kind?: 'unsupported' | 'runtime' | 'downstream'
  upstreamLine?: number | null
}

function diagnosticsOf(result: unknown): Diagnostic[] {
  return (result as { unsupported?: Diagnostic[] }).unsupported ?? []
}

function seriesOf(source: string, name: string, data: MarketData[] = bars): number[] {
  const result = engine.evaluate(source, data)
  const output = result.outputs.find(item => item.name === name)
  if (!output) throw new Error(`公式没有输出线 ${name}：${source}`)
  return output.data
}

/** 逐根断言（含 NaN），避免 toEqual 把 NaN 与 undefined 混为一谈。 */
function expectSeries(actual: number[], expected: number[]): void {
  expect(actual).toHaveLength(expected.length)
  expected.forEach((value, index) => {
    if (Number.isNaN(value)) expect(Number.isNaN(actual[index]), `第 ${index + 1} 根应为空值`).toBe(true)
    else expect(actual[index], `第 ${index + 1} 根`).toBeCloseTo(value, 9)
  })
}

/** 阳线信号：CLOSE>OPEN → 1，否则 0。 */
const SIGNALS = ROWS.map(row => (row.close > row.open ? 1 : 0))

describe('V14-FORMULA-CTX-01 语句级按行降级', () => {
  it('未定义标识符只让该行与下游留空，其余语句照常出值', () => {
    const source = [
      'A:=CLOSE*2;',        // 第 1 行：正常
      'B:=NOSUCHNAME+1;',   // 第 2 行：未定义标识符 → 按行留空
      'C:=B*2;',            // 第 3 行：引用了留空的上游 → 跟着留空
      'D:MA(CLOSE,2);',     // 第 4 行：正常
    ].join('\n')
    const result = engine.evaluate(source, bars)

    // 整条公式不再失败：正常语句照常出值。
    expect(result.outputs.map(line => line.name)).toEqual(['D'])
    expectSeries(result.outputs[0].data, [NaN, 11.9, 13.4, 14, 14.5, 14.7])
    expectSeries(result.variables.A, ROWS.map(row => row.close * 2))

    // 留空的语句不得出现假值：整段是空值，不是 0。
    expect(result.variables.B.every(value => Number.isNaN(value))).toBe(true)
    expect(result.variables.C.every(value => Number.isNaN(value))).toBe(true)

    const calls = diagnosticsOf(result)
    expect(calls).toHaveLength(2)
    expect(calls[0].kind).toBe('runtime')
    expect(calls[0].line).toBe(2)
    expect(calls[0].name).toBe('B')
    expect(calls[0].reason).toContain('NOSUCHNAME')
    expect(calls[0].upstreamLine).toBeUndefined()
    // 下游诊断：行号是下游语句的行，名字与原因指向上游。
    expect(calls[1].kind).toBe('downstream')
    expect(calls[1].line).toBe(3)
    expect(calls[1].name).toBe('B')
    expect(calls[1].upstreamLine).toBe(2)
    expect(calls[1].reason).toContain('受第 2 行影响')
  })

  it('出错的输出行仍出现在结果里，但整段是空值而不是假值', () => {
    const result = engine.evaluate('X:NOSUCHNAME;', bars)
    expect(result.outputs.map(line => line.name)).toEqual(['X'])
    expect(result.outputs[0].data).toHaveLength(bars.length)
    expect(result.outputs[0].data.every(value => Number.isNaN(value))).toBe(true)
    expect(result.outputs[0].data.some(value => value === 0)).toBe(false)
    expect(diagnosticsOf(result).map(call => [call.kind, call.line, call.name])).toEqual([['runtime', 1, 'X']])
  })

  it('pending 能力（如 FROMOPEN）按行留空，不让整条公式失败', () => {
    const source = ['A:FROMOPEN;', 'B:MA(CLOSE,2);'].join('\n')
    const result = engine.evaluate(source, bars)
    expect(result.outputs.map(line => line.name)).toEqual(['A', 'B'])
    expect(result.outputs[0].data.every(value => Number.isNaN(value))).toBe(true)
    expectSeries(result.outputs[1].data, [NaN, 11.9, 13.4, 14, 14.5, 14.7])
    const calls = diagnosticsOf(result)
    expect(calls).toHaveLength(1)
    expect(calls[0].kind).toBe('runtime')
    expect(calls[0].line).toBe(1)
    expect(calls[0].reason).toContain('FROMOPEN')
  })

  it('本机取不到的专有数据仍是「不生效」提示（kind 缺省＝unsupported），不是运行期出错', () => {
    // DYNAINFO 在 pending 表里；GNBLOCKNUM 属专有数据名单（无括号写法）。
    const result = engine.evaluate(['A:GNBLOCKNUM;', 'B:MA(CLOSE,2);'].join('\n'), bars)
    expect(result.outputs.map(line => line.name)).toEqual(['A', 'B'])
    expect(result.outputs[0].data.every(value => Number.isNaN(value))).toBe(true)
    const calls = diagnosticsOf(result)
    expect(calls).toHaveLength(1)
    expect(calls[0].kind).toBeUndefined()
    expect(calls[0].reason).toContain('本机取不到')
  })

  it('语法错、未知函数、参数个数错、类型错仍然整条报错', () => {
    const fatal: Array<[string, RegExp]> = [
      ['A:MA(CLOSE,2', /./],                              // 语法错
      ['A:NOSUCHFUNC(CLOSE);', /Unknown function/],       // 未知函数
      ['A:MA(CLOSE);', /MA/],                             // 参数个数错
      ['A:TR(1);', /TR/],                                 // 参数个数错（新增函数同口径）
      ['A:FILTERX(CLOSE>OPEN);', /FILTERX/],              // 参数个数错（新增函数同口径）
      ['A:CON2STR(CLOSE,2);', /numeric|数值/],            // 类型错：字符串进了数值输出位
    ]
    for (const [source, pattern] of fatal) {
      expect(() => engine.evaluate(source, bars), source).toThrow(pattern)
    }
  })

  it('致命错与可留空行同现时仍整条报错，并带上出错行号', () => {
    const source = ['B:=NOSUCHNAME;', 'A:MA(CLOSE);'].join('\n')
    let thrown: unknown
    try {
      engine.evaluate(source, bars)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(Error)
    expect(String((thrown as Error).message)).toMatch(/MA/)
    // 语句位置已补到错误对象上，界面才能定位到第 2 行。
    expect((thrown as { line?: number }).line).toBe(2)
  })

  it('REF 周期不是非负整数时整段留空，且不再产生 undefined 元素', () => {
    const result = engine.evaluate(['A:REF(CLOSE,1.5);', 'B:A*2;'].join('\n'), bars)
    expect(result.outputs.map(line => line.name)).toEqual(['A', 'B'])
    for (const line of result.outputs) {
      expect(line.data).toHaveLength(bars.length)
      expect(line.data.every(value => typeof value === 'number')).toBe(true)
      expect(line.data.every(value => Number.isNaN(value))).toBe(true)
    }
    // 负周期同样留空而不是报错或假值。
    expect(seriesOf('A:REF(CLOSE,-1);', 'A').every(value => Number.isNaN(value))).toBe(true)
    // 正常整数周期不受影响。
    expectSeries(seriesOf('A:REF(CLOSE,1);', 'A'), [NaN, 11, 12.8, 14, 14, 15])
  })

  it('辅助公式按广播分组重算时，同一条按行诊断只记一条', () => {
    // 跨周期引用会把辅助公式按组重算（6 根行情＝6 组）：同一条失败语句不得被记成 6 行出错。
    const result = engine.evaluate('B:"PHELP.B#WEEK";', bars, {
      auxiliaryFormulas: { PHELP: 'B:NOSUCHNAME;' },
    } as never)
    expect(result.outputs.map(line => line.name)).toEqual(['B'])
    expect(result.outputs[0].data.every(value => Number.isNaN(value))).toBe(true)
    const calls = diagnosticsOf(result)
    expect(calls).toHaveLength(1)
    expect(calls[0].kind).toBe('runtime')
    expect(calls[0].reason).toContain('NOSUCHNAME')
  })
})

describe('V14-FORMULA-CTX-01 板块名（DYBLOCK/GNBLOCK/FGBLOCK）', () => {
  const stockContext = {
    code: '000001',
    name: '测试证券',
    industry: { name: '测试行业', blockCode: null, indexCode: null },
    regionName: '测试地域',
    conceptName: '测试概念',
    styleName: '测试风格',
  }

  function textsOf(source: string, options: Record<string, unknown> = {}): string[] {
    const result = engine.evaluate(source, bars, { stockContext, ...options } as never)
    return (result.drawings ?? []).map(event => event.text ?? '')
  }

  it('注入的地域/概念/风格/行业名真的参与计算', () => {
    expect(textsOf("T:DRAWTEXT(1,CLOSE,STRCAT('地域：',DYBLOCK));")[0]).toBe('地域：测试地域')
    expect(textsOf("T:DRAWTEXT(1,CLOSE,STRCAT('概念：',GNBLOCK));")[0]).toBe('概念：测试概念')
    expect(textsOf("T:DRAWTEXT(1,CLOSE,STRCAT('风格：',FGBLOCK));")[0]).toBe('风格：测试风格')
    expect(textsOf("T:DRAWTEXT(1,CLOSE,STRCAT('行业：',HYBLOCK));")[0]).toBe('行业：测试行业')
    // 裸标识符形态（无括号）与带括号形态同值。
    expect(textsOf("T:DRAWTEXT(1,CLOSE,STRCAT('地域：',DYBLOCK()));")[0]).toBe('地域：测试地域')
  })

  it('上下文缺某一项板块名时该行留空并按行标出，其余语句照常出值', () => {
    const source = [
      "T:DRAWTEXT(1,CLOSE,STRCAT('地域：',DYBLOCK));", // 第 1 行：上下文没有地域名
      'D:MA(CLOSE,2);',                                // 第 2 行：正常
    ].join('\n')
    const result = engine.evaluate(source, bars, { stockContext: { ...stockContext, regionName: undefined } } as never)
    // T 是绘图语句声明的输出行：留空后整段是空值；D 不受影响。
    expect(result.outputs.map(line => line.name)).toEqual(['T', 'D'])
    expect(result.outputs[0].data.every(value => Number.isNaN(value))).toBe(true)
    expectSeries(result.outputs[1].data, [NaN, 11.9, 13.4, 14, 14.5, 14.7])
    // 出错行的绘图必须回滚：不能留下一个空文本的假标注。
    expect(result.drawings ?? []).toEqual([])
    const calls = diagnosticsOf(result)
    expect(calls).toHaveLength(1)
    expect(calls[0].kind).toBe('runtime')
    expect(calls[0].line).toBe(1)
    expect(calls[0].reason).toContain('DYBLOCK')
  })

  it('完全没有注入上下文时同样按行留空，不整条报错', () => {
    const result = engine.evaluate(['A:DYBLOCK;', 'B:MA(CLOSE,2);'].join('\n'), bars)
    expect(result.outputs.map(line => line.name)).toEqual(['A', 'B'])
    expect(result.outputs[0].data.every(value => Number.isNaN(value))).toBe(true)
    expect(diagnosticsOf(result)[0].kind).toBe('runtime')
  })

  it('现势板块名的闸门与 INBLOCK 一致：遮蔽/回放一律不生效', () => {
    for (const contextMode of ['masked', 'replay'] as const) {
      const source = [
        "T:DRAWTEXT(1,CLOSE,STRCAT('地域：',DYBLOCK));",
        "U:INBLOCK('测试概念');",
        'D:MA(CLOSE,2);',
      ].join('\n')
      const result = engine.evaluate(source, bars, {
        stockContext, contextMode, blockNames: ['测试概念'],
      } as never)
      expect(result.outputs.map(line => line.name), contextMode).toEqual(['T', 'U', 'D'])
      // 板块名不得泄露进遮蔽/回放的结果里：T 的绘图回滚、U 整段留空。
      expect(result.drawings ?? [], contextMode).toEqual([])
      expect(result.outputs[0].data.every(value => Number.isNaN(value)), contextMode).toBe(true)
      expect(result.outputs[1].data.every(value => Number.isNaN(value)), contextMode).toBe(true)
      expectSeries(result.outputs[2].data, [NaN, 11.9, 13.4, 14, 14.5, 14.7])
      const kinds = diagnosticsOf(result).map(call => call.kind ?? 'unsupported')
      expect(kinds, contextMode).toEqual(['runtime', 'unsupported'])
    }
  })

  it('训练推进中：既有方言可用现势板块名，tdx 方言与 INBLOCK 一同被闸门挡住', () => {
    const source = [
      "T:DRAWTEXT(1,CLOSE,STRCAT('地域：',DYBLOCK));",
      "U:INBLOCK('测试概念');",
    ].join('\n')
    const legacy = engine.evaluate(source, bars, {
      stockContext, contextMode: 'training', dialect: 'trainer-legacy', blockNames: ['测试概念'],
    } as never)
    const texts = (legacy.drawings ?? []).map(event => event.text)
    expect(texts).toHaveLength(bars.length)
    expect(texts.every(text => text === '地域：测试地域')).toBe(true)
    // 成功的绘图语句只产出绘图事件，不产生输出行；INBLOCK 命中板块名时整段为 1。
    expect(legacy.outputs.map(line => line.name)).toEqual(['U'])
    expect(legacy.outputs[0].data.every(value => value === 1)).toBe(true)
    expect(diagnosticsOf(legacy)).toEqual([])

    const tdx = engine.evaluate(source, bars, {
      stockContext, contextMode: 'training', dialect: 'tdx-a-share-v1', blockNames: ['测试概念'],
    } as never)
    expect(tdx.drawings ?? []).toEqual([])
    expect(tdx.outputs[0].data.every(value => Number.isNaN(value))).toBe(true)
    expect(diagnosticsOf(tdx).map(call => call.kind ?? 'unsupported')).toEqual(['runtime', 'unsupported'])
  })
})

describe('V14-FORMULA-CTX-01 新增函数口径', () => {
  it('TR 取三个绝对值中的最大值，首根没有昨收则留空', () => {
    // 手算 oracle：max(|高-低|, |高-昨收|, |低-昨收|)。
    const expected = [NaN, 2, 2.5, 0.3, 3, 1.2]
    const call = seriesOf('T:TR();', 'T')
    const bare = seriesOf('T:TR;', 'T')
    expectSeries(call, expected)
    expectSeries(bare, expected)
    // 第 2 根跳空：真实波幅来自「最高-昨收」，不是「最高-最低」。
    expect(call[1]).not.toBeCloseTo(ROWS[1].high - ROWS[1].low, 9)
    expect(call[1]).toBeCloseTo(Math.abs(ROWS[1].high - ROWS[0].close), 9)
    expect(ENGINE_FUNCTION_NAMES).toContain('TR')
  })

  it('FILTERX 抹掉信号之前的 N 个周期，一簇里只留最后一个', () => {
    // 信号：index 0/1/2 一簇，index 4 单独一根。
    expect(SIGNALS).toEqual([1, 1, 1, 0, 1, 0])
    // N=1：每根信号只抹掉它前面那一根 → 簇里只剩 index 2，index 4 保留。
    expectSeries(seriesOf('S:FILTERX(CLOSE>OPEN,1);', 'S'), [0, 0, 1, 0, 1, 0])
    // N=2：index 4 的信号把前两根（index 2、3）一并抹掉 → 只剩 index 4。
    expectSeries(seriesOf('S:FILTERX(CLOSE>OPEN,2);', 'S'), [0, 0, 0, 0, 1, 0])
    // 方向与 FILTER 相反：FILTER 抑制信号之后的周期。
    const filter = seriesOf('S:FILTER(CLOSE>OPEN,2);', 'S')
    expect(filter).not.toEqual(seriesOf('S:FILTERX(CLOSE>OPEN,2);', 'S'))
    // N 非正数不做抑制。
    expectSeries(seriesOf('S:FILTERX(CLOSE>OPEN,0);', 'S'), SIGNALS)
    // 未来函数族：某一根的值会随后续信号改写。
    expect(scanFutureFunctions('S:FILTERX(CLOSE>OPEN,2);')).toContain('FILTERX')
    // 依赖报告不得再把它记成未实现。
    const items = engine.inspectDependencies('S:FILTERX(CLOSE>OPEN,2);').items
    expect(items.filter(item => item.field === 'FILTERX' && item.state === 'unsupported')).toEqual([])
  })
})

describe('V14-FORMULA-CTX-01 服务端部分成功形状', () => {
  const module = { FormulaEngine, scanFutureFunctions } as unknown as FormulaEngineModule

  function barsFromCloses(closes: number[]): { bars: FormulaBar[]; dates: string[] } {
    const dates = closes.map((_, index) => {
      const date = new Date(2026, 0, 1 + index)
      return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0')
    })
    const formulaBars = closes.map((close, index) => ({
      timestamp: timestampOfDate(dates[index]),
      open: close - 0.5,
      high: close + 1,
      low: close - 1,
      close,
      volume: 100 + index,
      amount: (100 + index) * close,
    }))
    return { bars: formulaBars, dates }
  }

  it('按行留空时求值成功，unsupported 带 kind/upstreamLine，warnings 是人话', () => {
    const { bars: formulaBars, dates } = barsFromCloses([1, 2, 3, 4, 5, 6])
    const source = ['A:=CLOSE*2;', 'B:=NOSUCHNAME+1;', 'C:=B*2;', 'D:MA(CLOSE,2);'].join('\n')
    const result = evaluateOnBars(module, { source, bars: formulaBars, dates, limit: formulaBars.length })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.outputs.map(line => line.name)).toEqual(['D'])
    expect(result.outputs[0].data[5]).toBeCloseTo(5.5, 9)

    const calls = unsupportedCallsOf(result)
    expect(calls.map(call => [call.kind, call.line, call.name])).toEqual([
      ['runtime', 2, 'B'],
      ['downstream', 3, 'B'],
    ])
    expect(calls[1].upstreamLine).toBe(2)
    expect(calls[0].upstreamLine).toBeUndefined()

    expect(result.warnings).toHaveLength(2)
    expect(result.warnings[0]).toContain('第 2 行')
    expect(result.warnings[0]).toContain('B 计算出错')
    expect(result.warnings[0]).toContain('这一行已留空，其余语句照常计算')
    expect(result.warnings[1]).toContain('第 3 行')
    expect(result.warnings[1]).toContain('受第 2 行影响')
    expect(result.warnings[1]).toContain('这一行跟着留空')

    // 求值已成功：firstMissing 不再充当阻断项，按行诊断承担原因。
    expect(result.dependencies?.firstMissing ?? null).toBeNull()
  })

  it('致命类经服务端仍是 ok:false', () => {
    const { bars: formulaBars, dates } = barsFromCloses([1, 2, 3])
    const result = evaluateOnBars(module, { source: 'A:NOSUCHFUNC(CLOSE);', bars: formulaBars, dates, limit: 3 })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.kind).toBe('runtime')
    expect(result.error.message).toMatch(/未知函数/)
    expect(result.error.message).toContain('NOSUCHFUNC')
  })

  it('三种留空原因的人话文案各说各的', () => {
    expect(unsupportedWarningText({ name: 'X', line: 2, column: null, reason: '本机取不到：某项数据' }))
      .toBe('第 2 行：X 不支持（本机取不到：某项数据）；这一行不生效、已留空，可以删掉或注释掉。')
    expect(unsupportedWarningText({ name: 'X', line: null, column: null, reason: '未定义的变量或函数 Y', kind: 'runtime' }))
      .toBe('X 计算出错（未定义的变量或函数 Y）；这一行已留空，其余语句照常计算。')
    expect(unsupportedWarningText({ name: 'X', line: 3, column: 1, reason: '受第 2 行影响：未定义的变量或函数 Y', kind: 'downstream', upstreamLine: 2 }))
      .toBe('第 3 行第 1 列：X 受第 2 行影响：未定义的变量或函数 Y；这一行跟着留空。')
    // 缺省 kind 按「不生效」解释（兼容既有调用方）。
    expect(unsupportedWarningText({ name: 'X', line: 1, column: 1, reason: 'r' }))
      .toBe(unsupportedWarningText({ name: 'X', line: 1, column: 1, reason: 'r', kind: 'unsupported' }))
  })
})
