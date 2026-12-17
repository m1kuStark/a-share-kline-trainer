import { expect, it } from 'vitest'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { ENGINE_FUNCTION_NAMES } from '../../web/src/formula-engine/capabilities'
import type { MarketData } from '../../web/src/formula-engine/types/MarketData'

// V14-FORMULA-ALIGN-01 契约：通达信实机取样已确认的纯计算口径。
// 夹具全部是合成行情与合成公式，不含任何本机私有公式名、公式源码或自创变量名。
//
// 口径来源：本机取样记录（2026-12-07，003010 日线）与 TCalc.dll 官方说明，
// 逐条落盘在 docs/verification/2026-12/V14-FORMULA-ALIGN-01/README.md。
// 用本机真实日线复算过的取样值（只读复算，不入库）：
//   CCI(14) 末根 194.169 / K=100 99.725、CCI(20) 126.228、PSY(12) 58.333 / 50、
//   ROC(12) 9.936 / 2.992、MTM(12) 2.650 / 1.510、WR(10) 0 / 27.132、
//   OBV 末根 1773907 / K=100 671038.375（单精度累加）、
//   SUM(CLOSE/HIGH/LOW/VOL/AMOUNT,0) 五个单精度对拍点、
//   SAR(4,S,·) 的 S=1/2/4 三点与段末 bar12=29.880662（单精度、a=2·S/100、EP 取整段极值）。

const dialect = 'tdx-a-share-v1' as const

/** 5 根合成日线：收盘 10/11/12/13/14，最高 11/12/13/14/15，最低 9/10/11/12/13，成交量 100/110/120/130/140 股。 */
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

const bars = fixtureBars()
const engine = new FormulaEngine()

function seriesOf(source: string, name: string, data: MarketData[] = bars): number[] {
  const result = engine.evaluate(source, data, { dialect })
  const output = result.outputs.find(item => item.name === name)
  if (!output) throw new Error(`公式没有输出线 ${name}：${source}`)
  return output.data
}

/** DRAWTEXT 在条件恒真时每根产生一个事件，按柱序取文本。 */
function textsOf(source: string, data: MarketData[] = bars): string[] {
  const result = engine.evaluate(source, data, { dialect })
  return (result.drawings ?? []).map(event => event.text ?? '')
}

function errorOf(source: string, data: MarketData[] = bars): string {
  try {
    engine.evaluate(source, data, { dialect })
  } catch (error) {
    return String((error as Error)?.message ?? '')
  }
  return ''
}

it('TAC-FUNCTION-SET keeps the sampled functions in the dispatch table and in ENGINE_FUNCTION_NAMES', () => {
  for (const name of ['CCI', 'PSY', 'ROC', 'MTM', 'WR', 'OBV', 'ZTPRICE', 'DTPRICE', 'SAR', 'CON2STR', 'VAR2STR']) {
    expect(ENGINE_FUNCTION_NAMES, name).toContain(name)
    // 运行期口径：不得再被引擎以「Unknown function」拒绝。
    expect(errorOf(`OUT:${name}();`), name).not.toMatch(/Unknown function/)
  }
})

it('TAC-SAR-ANCHOR seeds the first valid value at BARSCOUNT=N-1 with LLV(LOW,N) and steps by 2*S/100', () => {
  // N=4：前 3 根为空值，第 4 根（index 3）首值 = LLV(LOW,4) = 9。
  const sar = seriesOf('S:SAR(4,2,20);', 'S')
  expect(sar).toHaveLength(bars.length)
  for (const index of [0, 1, 2]) expect(Number.isNaN(sar[index]), `第 ${index + 1} 根应为空值`).toBe(true)
  expect(sar[3]).toBeCloseTo(9, 10)
  // 段内步长 a = 2·S/100：第 5 根 = 9 + a·(EP − 9)，EP 取首值所在根的最高价 14。
  expect(sar[4]).toBeCloseTo(9 + 0.04 * (14 - 9), 6)
  // S=1 / 2 / 4 必须按 2·S/100 给出不同步长（若按 S/100 则三点会与此处不同）。
  expect(seriesOf('S:SAR(4,1,20);', 'S')[4]).toBeCloseTo(9 + 0.02 * (14 - 9), 6)
  expect(seriesOf('S:SAR(4,4,20);', 'S')[4]).toBeCloseTo(9 + 0.08 * (14 - 9), 6)
  // N 参与计算：N=2 的首值在 index 1，且序列与 N=4 不同。
  const short = seriesOf('S:SAR(2,2,20);', 'S')
  expect(Number.isNaN(short[0])).toBe(true)
  expect(short[1]).toBeCloseTo(9, 10)
  expect(short).not.toEqual(sar)
  // 参数口径仍是人话错。
  expect(errorOf('S:SAR(4,2);')).toMatch(/SAR/)
  expect(errorOf('S:SAR(4,0,20);')).toMatch(/SAR/)
  expect(errorOf('S:SAR(4,2,0);')).toMatch(/SAR/)
  expect(errorOf('S:SAR(0,2,20);')).toMatch(/SAR/)
})

it('TAC-VAR2STR-PER-BAR stringifies every bar while CON2STR keeps the last bar', () => {
  // VAR2STR：逐根成串（官方口径「取 A 的每一个值转为字符串」）。
  expect(textsOf("T:DRAWTEXT(1,CLOSE,VAR2STR(CLOSE,2));")).toEqual(['10.00', '11.00', '12.00', '13.00', '14.00'])
  // CON2STR：只取末根（非序列值）。
  expect(textsOf("T:DRAWTEXT(1,CLOSE,CON2STR(CLOSE,2));")).toEqual(['14.00', '14.00', '14.00', '14.00', '14.00'])
  // 小数位固定补零到 N 位。
  expect(textsOf("T:DRAWTEXT(1,CLOSE,CON2STR(CLOSE,0));")[0]).toBe('14')
  expect(textsOf("T:DRAWTEXT(1,CLOSE,CON2STR(CLOSE,3));")[0]).toBe('14.000')
  // 负数四舍五入、零值补零。
  expect(textsOf("T:DRAWTEXT(1,CLOSE,CON2STR(-1.23456,3));")[0]).toBe('-1.235')
  expect(textsOf("T:DRAWTEXT(1,CLOSE,CON2STR(0,2));")[0]).toBe('0.00')
  // 单精度成串（取样：CON2STR(1234567.891,2) → 1234567.88）。
  expect(textsOf("T:DRAWTEXT(1,CLOSE,CON2STR(1234567.891,2));")[0]).toBe('1234567.88')
})

it('TAC-STRING-EMPTY-VALUE renders the empty value as a single minus sign', () => {
  expect(textsOf("T:DRAWTEXT(1,CLOSE,CON2STR(DRAWNULL,2));")[0]).toBe('-')
  expect(textsOf("T:DRAWTEXT(1,CLOSE,VAR2STR(DRAWNULL,2));")).toEqual(['-', '-', '-', '-', '-'])
  // 空值不得被悄悄换成 0 之类假值。
  expect(textsOf("T:DRAWTEXT(1,CLOSE,CON2STR(DRAWNULL,2));")[0]).not.toBe('0.00')
})

it('TAC-VARCAT-PER-BAR concatenates per bar while STRCAT stays non-serial', () => {
  // 官方示例形态：VARCAT('多头',VAR2STR(C,2)) 逐根拼接。
  expect(textsOf("T:DRAWTEXT(1,CLOSE,VARCAT('价',VAR2STR(CLOSE,0)));")).toEqual(['价10', '价11', '价12', '价13', '价14'])
  // STRCAT 是非序列化函数：取末根成串。
  expect(textsOf("T:DRAWTEXT(1,CLOSE,STRCAT('价',VAR2STR(CLOSE,0)));")).toEqual(['价14', '价14', '价14', '价14', '价14'])
  // 标量操作数（两个字面量）行为不变。
  expect(textsOf("T:DRAWTEXT(1,CLOSE,VARCAT('买','点'));")[0]).toBe('买点')
  // 字符串拼接仍只有 STRCAT/VARCAT：加号必须报数值错。
  expect(errorOf("T:DRAWTEXT(1,CLOSE,CON2STR(CLOSE,2)+'元');")).toMatch(/numeric|数值/)
})

it('TAC-IF-TEXT-BRANCH selects a text branch per bar', () => {
  expect(textsOf("T:DRAWTEXT(1,CLOSE,IF(CLOSE>12,'高','低'));")).toEqual(['低', '低', '低', '高', '高'])
  // 数值三分支语义不变。
  expect(seriesOf('A:IF(CLOSE>12,1,0);', 'A')).toEqual([0, 0, 0, 1, 1])
  // 字符串中间态可入变量再消费。
  expect(textsOf("Z:=IF(CLOSE>12,'高','低');T:DRAWTEXT(1,CLOSE,Z);")).toEqual(['低', '低', '低', '高', '高'])
  // 文本不能当数值输出行。
  expect(errorOf('A:IF(CLOSE>12,1,0)*2;')).toBe('')
  expect(errorOf("A:VAR2STR(CLOSE,2);")).toMatch(/numeric|数值/)
})

it('TAC-PRICE-LIMITS rounds a positive base to 0.01 and keeps 0 and negative bases explicit', () => {
  expect(seriesOf('A:ZTPRICE(CLOSE,0.1);', 'A')).toEqual([11, 12.1, 13.2, 14.3, 15.4])
  expect(seriesOf('A:DTPRICE(CLOSE,0.1);', 'A')).toEqual([9, 9.9, 10.8, 11.7, 12.6])
  // 单精度下取整（取样：ZTPRICE(1,0.005)=1.010、DTPRICE(1,0.005)=1.00）。
  expect(seriesOf('A:ZTPRICE(1,0.005);', 'A')[0]).toBe(1.01)
  expect(seriesOf('A:DTPRICE(1,0.005);', 'A')[0]).toBe(1)
  // 基准价 0 返回 0。
  expect(seriesOf('A:ZTPRICE(0,0.1);', 'A')[0]).toBe(0)
  expect(seriesOf('A:DTPRICE(0,0.1);', 'A')[0]).toBe(0)
  // 负基准价不实现（通达信该分支机制未确定，不照抄）：给空值。
  expect(Number.isNaN(seriesOf('A:ZTPRICE(-1,0.1);', 'A')[0])).toBe(true)
  // 比例必须是固定有限数值。
  expect(errorOf('A:ZTPRICE(CLOSE,CLOSE);')).toMatch(/ZTPRICE/)
})

it('TAC-INDICATORS match the sampled algorithms on synthetic bars', () => {
  // CCI：TYP=(H+L+C)/3、MA(TYP,N)、MD=MA(|TYP−MA|,N)、CCI=(TYP−MA)/(0.015·MD)。
  // 第 3 根：TYP=12、MA=11、MD=2/3 → CCI=(12−11)*1000/(15*2/3)=100。
  expect(seriesOf('A:CCI(3);', 'A')[2]).toBeCloseTo(100, 10)
  // PSY：N 根内 CLOSE>REF(CLOSE,1) 的根数 / N × 100。
  expect(seriesOf('A:PSY(3);', 'A')[3]).toBeCloseTo(100, 10)
  // 暖机：N 根比较都需要有效的 REF(CLOSE,1)，前 N 根为空值。
  expect(Number.isNaN(seriesOf('A:PSY(3);', 'A')[2])).toBe(true)
  expect(seriesOf('A:PSY(2);', 'A')[2]).toBeCloseTo(100, 10)
  // ROC：(CLOSE/REF(CLOSE,N) − 1) × 100；MTM：CLOSE − REF(CLOSE,N)。
  expect(seriesOf('A:ROC(2);', 'A')[2]).toBeCloseTo(20, 10)
  expect(seriesOf('A:MTM(2);', 'A')[2]).toBeCloseTo(2, 10)
  // WR：100*(HHV(HIGH,N)−CLOSE)/(HHV(HIGH,N)−LLV(LOW,N))，正值口径。
  expect(seriesOf('A:WR(3);', 'A')[2]).toBeCloseTo(25, 10)
  expect(seriesOf('A:WR(3);', 'A')[4]).toBeCloseTo(25, 10)
  expect(seriesOf('A:WR(2);', 'A')[4]).toBeCloseTo(100 / 3, 10)
  // 收盘等于区间最高价时为 0（取样末根 WR(10)=0）。
  const atHigh = bars.map(bar => ({ ...bar, close: bar.high }))
  expect(seriesOf('A:WR(1);', 'A', atHigh)[4]).toBeCloseTo(0, 10)
  // OBV：单精度累加、首根不参与、成交量单位是「手」。
  const obv = seriesOf('A:OBV;', 'A')
  expect(obv[0]).toBe(0)
  expect(obv[4]).toBeCloseTo(5, 5)
  expect(seriesOf('A:OBV();', 'A')).toEqual(obv)
  // 周期必须是固定正整数。
  expect(errorOf('A:CCI(CLOSE);')).toMatch(/CCI/)
  expect(errorOf('A:WR(0);')).toMatch(/WR/)
})

it('TAC-SUM-ZERO accumulates from the first bar in single precision', () => {
  expect(seriesOf('A:SUM(CLOSE,0);', 'A')).toEqual([10, 21, 33, 46, 60])
  // 定长窗口口径不变。
  expect(seriesOf('A:SUM(CLOSE,2);', 'A')).toEqual([NaN, 21, 23, 25, 27].map((v, i) => (i === 0 ? NaN : v)))
})

it('TAC-INDUSTRY-BREADTH reports the unsupported industry advance and decline counts per line', () => {
  // 本机 .day 无该字段：不做按成分股统计的近似实现；V14-FORMULA-10 起按行提示并整行留空，不再整体报错。
  for (const [source, name] of [['A:HY_INDEXADV;', 'HY_INDEXADV'], ['A:HY_INDEXDEC();', 'HY_INDEXDEC']] as const) {
    const result = engine.evaluate(source, bars, { dialect })
    expect(result.outputs[0].data.every(value => Number.isNaN(value)), source).toBe(true)
    expect(result.unsupported?.map(item => item.name), source).toEqual([name])
    expect(result.unsupported?.[0].line, source).toBe(1)
    expect(result.unsupported?.[0].reason, source).toMatch(/需要全市场当日行情/)
  }
  const report = engine.inspectDependencies('A:HY_INDEXADV; B:HY_INDEXDEC;', { dialect })
  const fields = report.items.map(item => item.field).sort()
  expect(fields).toEqual(['HY_INDEXADV', 'HY_INDEXDEC'])
  for (const item of report.items) expect(item.state, item.field).toBe('unsupported')
  // 既有行业指数字段不受影响。
  expect(errorOf('A:HY_INDEXC;')).not.toMatch(/本机日线无该字段/)
})
