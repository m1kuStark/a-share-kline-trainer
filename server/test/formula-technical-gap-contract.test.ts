import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { ENGINE_FUNCTION_NAMES } from '../../web/src/formula-engine/capabilities'
import type { MarketData } from '../../web/src/formula-engine/types/MarketData'

// V14-FORMULA-05 契约：三个纯计算技术面函数的派发与口径（CON2STR / VAR2STR / SAR）。
// 夹具全部是合成行情与合成公式，不含任何本机私有公式名。
//
// 口径来源（逐字落盘在 docs/verification/2026-12/V14-FORMULA-05/README.md）：
//  1) 通达信官方函数表（help.tdx.com.cn/gspt/docs/markdown/redword/functionlist.html）：
//     · CON2STR(A,N)：取 A 最后的值（非序列值）转为字符串，小数位数 N。
//     · VAR2STR(A,N)：取 A 的每一个值转为字符串，小数位数 N。
//     · SAR(N,S,M)：N 为计算周期，S 为步长，M 为极值；SAR(10,2,20) 表示计算 10 日抛物转向，
//       步长为 2%，极限值为 20%（即 S/M 以百分比计）。
//  2) 引擎既有 SAR 递推（web/src/formula-engine/interpreter/functions/indicators.ts）：
//     本卡只做派发与参数换算，不改写既有递推。
//  3) 字符串值模型沿用既有 STRCAT/VARCAT：标量字符串，数值序列取末值。

const dialect = 'tdx-a-share-v1' as const

/** 5 根合成日线：收盘 10/11/12/13/14，最高 11/12/13/14/15，最低 9/10/11/12/13。 */
function fixtureBars(): MarketData[] {
  return [10, 11, 12, 13, 14].map((close, i) => ({
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 100 + i * 10,
    timestamp: new Date('2025-01-06').getTime() + i * 86400000,
  }))
}

/** 12 根合成日线：首根低价 1，其后低点与高点都远高于首值，用于观察加速因子封顶。 */
function risingBars(): MarketData[] {
  return Array.from({ length: 12 }, (_, i) => ({
    open: i === 0 ? 1 : 1000 + i * 10,
    high: i === 0 ? 2 : 1100 + i * 10,
    low: i === 0 ? 1 : 1000 + i * 10,
    close: i === 0 ? 1.5 : 1050 + i * 10,
    volume: 100,
    timestamp: new Date('2025-01-06').getTime() + i * 86400000,
  }))
}

const bars = fixtureBars()
const engine = new FormulaEngine()

/** 通过 DRAWTEXT 观察字符串值（V14-FORMULA-09 起字符串值模型支持逐根文本序列）。 */
function textsOf(source: string, data: MarketData[] = bars): string[] {
  const result = engine.evaluate(source, data, { dialect })
  return (result.drawings ?? []).map(event => event.text ?? '')
}

/** 通过 DRAWTEXT 观察字符串值（引擎的字符串值模型是标量，与 STRCAT/VARCAT 一致）。 */
function textOf(source: string, data: MarketData[] = bars): string {
  const result = engine.evaluate(source, data, { dialect })
  const event = result.drawings?.[0]
  if (!event) throw new Error(`公式未产生绘图事件，无法观察字符串：${source}`)
  return event.text ?? ''
}

/** 取输出线的数值序列。 */
function seriesOf(source: string, name: string, data: MarketData[] = bars): number[] {
  const result = engine.evaluate(source, data, { dialect })
  const output = result.outputs.find(item => item.name === name)
  if (!output) throw new Error(`公式没有输出线 ${name}：${source}`)
  return output.data
}

it('FTG-FUNCTION-SET-MATCHES-INTERPRETER keeps CON2STR, VAR2STR and SAR in the dispatch table and in ENGINE_FUNCTION_NAMES', async () => {
  const source = await readFile(new URL('../../web/src/formula-engine/interpreter/Interpreter.ts', import.meta.url), 'utf8')
  const start = source.indexOf('visitFunctionCall(node: FunctionCall)')
  const end = source.indexOf('\n  private ', start + 10)
  const body = source.slice(start, end > 0 ? end : source.length)
  const dispatched = new Set([...body.matchAll(/case '([A-Z0-9_]+)':/g)].map(match => match[1]))
  for (const name of ['CON2STR', 'VAR2STR', 'SAR']) {
    expect(dispatched.has(name), `${name} 必须出现在解释器派发表里`).toBe(true)
    expect(ENGINE_FUNCTION_NAMES, `${name} 必须同步进 ENGINE_FUNCTION_NAMES`).toContain(name)
  }
  // 运行期口径：三个名字不得再被引擎以「Unknown function」拒绝。
  for (const name of ['CON2STR', 'VAR2STR', 'SAR']) {
    let message = ''
    try { engine.evaluate('OUT:' + name + '();', bars, { dialect }) } catch (error) { message = String((error as Error)?.message ?? '') }
    expect(message, name).not.toMatch(/Unknown function/)
  }
  // 依赖报告不再把它们记成「引擎未实现该函数或拼写有误」。
  for (const name of ['CON2STR', 'VAR2STR', 'SAR']) {
    const items = engine.inspectDependencies(`A:${name}(CLOSE,2);`, { dialect }).items
    expect(items.filter(item => item.field === name && item.state === 'unsupported'), name).toEqual([])
  }
})

it('FTG-NUMBER-TO-STRING-FORMAT formats CON2STR and VAR2STR with the requested decimal places and half-up rounding', () => {
  // 合成行情末根收盘＝14；CON2STR 取末值（非序列值）。
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(CLOSE,2));")).toBe('14.00')
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(CLOSE,0));")).toBe('14')
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(CLOSE,3));")).toBe('14.000')
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(CLOSE*2,0));")).toBe('28')
  // 四舍五入（半数远离零）：0.125 在二进制里可精确表示，进位方向可复核。
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(0.125,2));")).toBe('0.13')
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(-0.125,2));")).toBe('-0.13')
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(1.239,2));")).toBe('1.24')
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(1.239,1));")).toBe('1.2')
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(1.239,0));")).toBe('1')
  // 负号保留。
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(-1.239,2));")).toBe('-1.24')
  // VAR2STR 逐根成串（官方口径「取 A 的每一个值转为字符串」），位数口径与 CON2STR 一致。
  expect(textsOf("T:DRAWTEXT(1,CLOSE,VAR2STR(CLOSE,2));")).toEqual(['10.00', '11.00', '12.00', '13.00', '14.00'])
  expect(textsOf("T:DRAWTEXT(1,CLOSE,VAR2STR(CLOSE*2,0));")).toEqual(['20', '22', '24', '26', '28'])
  // 小数位数必须是固定非负整数，不得从行情里取。
  expect(() => engine.evaluate("T:DRAWTEXT(1,CLOSE,CON2STR(CLOSE,CLOSE));", bars, { dialect })).toThrow(/CON2STR/)
})

it('FTG-NUMBER-TO-STRING-NULL-VALUE renders the empty value explicitly instead of dropping it', () => {
  // DRAWNULL＝空值（引擎口径：整条序列为 NaN）；转字符串沿用引擎既有的数值转文本口径。
  // 取样口径：空值显示为单个减号 `-`（CON2STR(REF(CLOSE,5000),2) → `-`）。
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(DRAWNULL,2));")).toBe('-')
  expect(textsOf("T:DRAWTEXT(1,CLOSE,VAR2STR(DRAWNULL,2));")).toEqual(['-', '-', '-', '-', '-'])
  // 空值不得被悄悄换成 0 之类假值。
  expect(textOf("T:DRAWTEXT(1,CLOSE,CON2STR(DRAWNULL,2));")).not.toBe('0.00')
})

it('FTG-STRING-VALUE-MODEL composes CON2STR and VAR2STR with STRCAT and VARCAT', () => {
  expect(textOf("T:DRAWTEXT(1,CLOSE,STRCAT('收盘：',CON2STR(CLOSE,2)));")).toBe('收盘：14.00')
  // VARCAT 逐根拼接（官方口径：每个数据都进行序列运算）；STRCAT 仍是非序列化函数、取末根。
  expect(textsOf("T:DRAWTEXT(1,CLOSE,VARCAT('倍：',VAR2STR(CLOSE*2,0)));")).toEqual(['倍：20', '倍：22', '倍：24', '倍：26', '倍：28'])
  expect(textOf("T:DRAWTEXT(1,CLOSE,STRCAT('倍：',VAR2STR(CLOSE*2,0)));")).toBe('倍：28')
  expect(textOf("T:DRAWTEXT(1,CLOSE,VARCAT(CON2STR(CLOSE,2),'元'));")).toBe('14.00元')
  // 字符串中间态可入变量再消费（与既有 STRCAT 链同口径）。
  expect(textOf("Z:=STRCAT('价',CON2STR(CLOSE,2));T:DRAWTEXT(1,CLOSE,Z);")).toBe('价14.00')
  // 数值转字符串的结果不得是数值型输出（字符串只走文本路径）。
  expect(() => engine.evaluate('A:CON2STR(CLOSE,2);', bars, { dialect })).toThrow(/numeric|数值/)
})

it('FTG-NO-PLUS-CONCATENATION refuses the plus operator as string concatenation', () => {
  // 字符串拼接只有 STRCAT/VARCAT：加号必须仍然报「数值」错，不得悄悄拼出 'ab'。
  expect(() => engine.evaluate("T:DRAWTEXT(1,CLOSE,'a'+'b');", bars, { dialect })).toThrow(/numeric|数值/)
  expect(() => engine.evaluate("T:DRAWTEXT(1,CLOSE,CON2STR(CLOSE,2)+'元');", bars, { dialect })).toThrow(/numeric|数值/)
  // 正确写法照旧可用。
  expect(textOf("T:DRAWTEXT(1,CLOSE,STRCAT(CON2STR(CLOSE,2),'元'));")).toBe('14.00元')
})

it('FTG-SAR-PARAMETERS reads S as the step percent and M as the extreme percent', () => {
  // 手算 oracle（取样口径逐字记录在验证记录）：步长 a = 2·S/100、极限 M/100。
  // N=4：首个有效值在 BARSCOUNT=N-1（index 3）＝LLV(LOW,4)＝9；此前为空值。
  // 第 5 根：SAR = 9 + a·(EP − 9)，EP 取首值所在根的最高价 14，a = 0.04 → 9.2。
  const expected = [NaN, NaN, NaN, 9, 9.2]
  const actual = seriesOf('S:SAR(4,2,20);', 'S')
  expect(actual).toHaveLength(bars.length)
  expected.forEach((value, index) => {
    if (Number.isNaN(value)) expect(Number.isNaN(actual[index]), `第 ${index + 1} 根应为空值`).toBe(true)
    else expect(actual[index], `第 ${index + 1} 根`).toBeCloseTo(value, 6)
  })
  // 步长换成 20%（S=20）必须给出不同结果：证明 S 按百分比消费，且步长是 2·S/100。
  const wide = seriesOf('S:SAR(4,20,20);', 'S')
  expect(wide).not.toEqual(actual)
  expect(wide[4]).toBeCloseTo(9 + 0.4 * (14 - 9), 6)
  expect(seriesOf('S:SAR(4,1,20);', 'S')[4]).toBeCloseTo(9 + 0.02 * (14 - 9), 6)
  // 极限值 M 封顶加速因子：在加速因子会继续增长的序列上，M=2 与 M=20 必须给出不同结果。
  const long = risingBars()
  const capped = seriesOf('S:SAR(2,2,2);', 'S', long)
  const uncapped = seriesOf('S:SAR(2,2,20);', 'S', long)
  expect(capped).not.toEqual(uncapped)
  expect(capped[3]).toBeCloseTo(1 + 0.02 * (1120 - 1), 3)
  expect(uncapped[3]).toBeCloseTo(1 + 0.08 * (1120 - 1), 3)
  // N（计算周期）参与计算：N=10 在 5 根行情上不足，首值落在 index 9，全序列为空值。
  expect(seriesOf('S:SAR(10,2,20);', 'S').every(value => Number.isNaN(value))).toBe(true)
  // N=2 的首值提前到 index 1，且与 N=4 的序列不同。
  const short = seriesOf('S:SAR(2,2,20);', 'S')
  expect(short[1]).toBeCloseTo(9, 10)
  expect(short).not.toEqual(actual)
  // 参数个数与取值口径错误必须是人话错误。
  expect(() => engine.evaluate('S:SAR(4,2);', bars, { dialect })).toThrow(/SAR/)
  expect(() => engine.evaluate('S:SAR(4,2,20,1);', bars, { dialect })).toThrow(/SAR/)
  expect(() => engine.evaluate('S:SAR(4,0,20);', bars, { dialect })).toThrow(/SAR/)
  expect(() => engine.evaluate('S:SAR(4,2,0);', bars, { dialect })).toThrow(/SAR/)
})

it('FTG-SAR-FIRST-BAR seeds the first bar with the lowest low and the highest high as the extreme point', () => {
  const data = seriesOf('S:SAR(4,2,20);', 'S')
  // 取样口径：首个有效值出现在 BARSCOUNT=N-1 处，初值＝LLV(LOW,N)；此前为空值。
  expect(Number.isNaN(data[0])).toBe(true)
  expect(Number.isNaN(data[1])).toBe(true)
  expect(Number.isNaN(data[2])).toBe(true)
  expect(data[3]).toBeCloseTo(Math.min(...bars.slice(0, 4).map(bar => bar.low)), 10)
  // 播种用的是区间最低价，不是收盘价或最高价。
  expect(data[3]).not.toBe(bars[3].close)
  expect(data[3]).not.toBe(bars[3].high)
  // N=2 时首值提前到 index 1，仍等于 LLV(LOW,2)。
  const short = seriesOf('S:SAR(2,2,20);', 'S')
  expect(short[1]).toBeCloseTo(Math.min(...bars.slice(0, 2).map(bar => bar.low)), 10)
})

it('FTG-EMPTY-DATA-HUMAN-ERROR reports a human-readable error instead of crashing when the market data is empty', () => {
  // 零行情是公共 API 的合法输入（引擎三条出货路径各自另有零行情守卫，但
  // FormulaEngine.evaluate 本身是公共入口）：必须报人话错，不得抛裸 TypeError。
  // 历史缺陷：`Cannot read properties of undefined (reading 'toFixed')`。
  const empty: MarketData[] = []
  const sources = ['A:CON2STR(CLOSE,2);', 'A:VAR2STR(CLOSE,2);']
  for (const source of sources) {
    let thrown: unknown
    let message = ''
    try {
      engine.evaluate(source, empty, { dialect })
    } catch (error) {
      thrown = error
      message = String((error as Error)?.message ?? '')
    }
    expect(thrown, source).toBeInstanceOf(Error)
    // 人话错：带函数名与中文说明，且不是裸 TypeError 的字面文案。
    expect(thrown, source).not.toBeInstanceOf(TypeError)
    expect(message, source).not.toMatch(/toFixed|Cannot read properties of undefined/)
    expect(message, source).toMatch(/CON2STR|VAR2STR/)
    expect(message, source).toMatch(/数值|成串/)
  }
})
