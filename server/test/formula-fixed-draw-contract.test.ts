import { expect, it } from 'vitest'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import * as capabilities from '../../web/src/formula-engine/capabilities'
import { buildPlotRows, paintFormulaRows } from '../../web/src/formulaPlot'
import { evaluateFormulaChart, toMarketData } from '../../web/src/formulaIndicators'
import type { FormulaView } from '../../web/src/api'

// V14-FORMULA-04 契约：固定位置绘图（DRAWTEXT_FIX / DRAWNUMBER_FIX）。
// 官方口径：X、Y 为书写点在当前指标窗口内相对左上角的百分比（0~1），TYPE 0 左对齐、1 右对齐；
// 文字含 & 折行，最多 250 字符。夹具全部合成，不含任何本机私有公式名。

const dialect = 'tdx-a-share-v1' as const
const bars = [
  { date: '2025-01-02', open: 8, high: 10, low: 7, close: 9, volume: 200 },
  { date: '2025-01-03', open: 9, high: 11, low: 8, close: 10, volume: 210 },
  { date: '2025-01-06', open: 10, high: 12, low: 9, close: 11, volume: 220 },
]
const make = (id: number, name: string, source: string, placement: 'main' | 'sub' = 'sub') =>
  ({ id, name, source, enabled: true, dialect, placement, parameters: [] } as FormulaView)
const mount = (source: string, placement: 'main' | 'sub' = 'sub') =>
  evaluateFormulaChart({ bars, timeframe: '1D', formulas: [make(41, 'FIXPROBE', source, placement)] })[0]

/** 记录画布调用的假上下文：画布尺寸即窗格绘图区尺寸。 */
function fakeCanvas(width = 400, height = 200) {
  const calls: unknown[][] = [], sets: unknown[][] = []
  const target = {
    canvas: { width, height },
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    measureText: (text: string) => ({ width: String(text).length * 6 }),
  }
  const ctx = new Proxy(target as unknown as CanvasRenderingContext2D, {
    get: (t, key) => (key in t ? (t as Record<string | symbol, unknown>)[key] : (...args: unknown[]) => { calls.push([String(key), ...args]); return undefined }),
    set: (t, key, value) => { sets.push([String(key), value]); (t as Record<string | symbol, unknown>)[key] = value; return true },
  })
  return { ctx, calls, sets }
}

/** 把画布上真正落笔的文字取出来（fillText 调用）。 */
const painted = (calls: unknown[][]) => calls.filter(call => call[0] === 'fillText')
/** 把图元挂到各行上，再按可见柱位摆放。 */
const paint = (chart: { drawings: never[] }, canvas = fakeCanvas()) => {
  const rows = buildPlotRows({ name: '', points: [] }, chart.drawings as never, null)
  paintFormulaRows(canvas.ctx, [...rows.values()].map((row, i) => ({ row, x: 10 * i, up: true })), v => v, 8, undefined, 0)
  return canvas
}

it('FFD-FIXED-POSITION-PERCENT places fixed text at the window percentage of the current indicator window', () => {
  const chart = mount("DRAWTEXT_FIX(ISLASTBAR,0.25,0.5,0,'FIXTEXT');")
  expect(chart.error).toBeNull()
  expect(chart.drawings).toHaveLength(1)
  expect(chart.drawings[0]).toMatchObject({ function: 'DRAWTEXT_FIX', text: 'FIXTEXT', values: { x: 0.25, y: 0.5, type: 0 } })
  const canvas = paint(chart as never)
  // 锚点＝窗口左上角为原点，X/Y 为窗口宽高的百分比；TYPE 0 左对齐。
  expect(painted(canvas.calls)).toContainEqual(['fillText', 'FIXTEXT', 100, 100])
  expect(canvas.sets).toContainEqual(['textAlign', 'left'])
  const right = mount("DRAWTEXT_FIX(ISLASTBAR,0.75,0.5,1,'RIGHT');")
  const rightCanvas = paint(right as never)
  // TYPE 1 右对齐：文字右边缘落在锚点上。
  expect(painted(rightCanvas.calls)).toContainEqual(['fillText', 'RIGHT', 300, 100])
  expect(rightCanvas.sets).toContainEqual(['textAlign', 'right'])
  const number = mount("DRAWNUMBER_FIX(ISLASTBAR,0.5,0.25,0,12.5);")
  expect(number.error).toBeNull()
  expect(number.drawings[0]).toMatchObject({ function: 'DRAWNUMBER_FIX', values: { x: 0.5, y: 0.25, type: 0, value: 12.5 } })
})

it('FFD-TEXT-LIMIT-AND-WRAP truncates overlong fixed text and wraps on ampersand', () => {
  const long = 'A'.repeat(260)
  const chart = mount(`DRAWTEXT_FIX(ISLASTBAR,0,0,0,'${long}');`)
  expect(chart.error).toBeNull()
  expect(chart.drawings[0].text).toHaveLength(250)
  expect(chart.warnings.join(';')).toMatch(/250/)
  const wrapped = mount("DRAWTEXT_FIX(ISLASTBAR,0,0,0,'LINE1&LINE2');")
  expect(wrapped.error).toBeNull()
  const canvas = paint(wrapped as never)
  // 官方口径：文字含 & 则折行，逐行向下排。
  const texts = painted(canvas.calls)
  expect(texts).toContainEqual(['fillText', 'LINE1', 0, 0])
  expect(texts).toContainEqual(['fillText', 'LINE2', 0, 12])
})

it('FFD-INVALID-COORDINATE-NOT-DRAWN warns and never paints fixed coordinates outside the window', () => {
  for (const [source, pattern] of [
    ["DRAWTEXT_FIX(ISLASTBAR,1.5,0,0,'OUT');", /DRAWTEXT_FIX/],
    ["DRAWTEXT_FIX(ISLASTBAR,0,-0.2,0,'OUT');", /DRAWTEXT_FIX/],
    ["DRAWTEXT_FIX(ISLASTBAR,0,0,2,'OUT');", /TYPE/],
    ["DRAWNUMBER_FIX(ISLASTBAR,0,0,5,1);", /DRAWNUMBER_FIX/],
  ] as const) {
    const chart = mount(source)
    expect(chart.error, source).toBeNull()
    expect(chart.warnings.join(';'), source).toMatch(pattern)
    const canvas = paint(chart as never)
    // 无效坐标不补画：画布上不得出现任何文字。
    expect(painted(canvas.calls), source).toEqual([])
  }
  // 条件不满足时不绘制。
  const quiet = mount("DRAWTEXT_FIX(CLOSE>99,0,0,0,'QUIET');")
  expect(quiet.error).toBeNull()
  expect(quiet.drawings).toEqual([])
})

it('FFD-EXISTING-DRAWINGS-UNCHANGED keeps price anchored drawings and their warnings untouched', () => {
  const chart = mount("DRAWTEXT(CLOSE=11,HIGH,'PEAK'); DRAWNUMBER(CLOSE=11,HIGH,CLOSE,1); DRAWICON(CLOSE=11,LOW,2); STICKLINE(CLOSE=11,LOW,HIGH,2,0);")
  expect(chart.error).toBeNull()
  expect(chart.drawings.map(d => d.function).sort()).toEqual(['DRAWICON', 'DRAWNUMBER', 'DRAWTEXT', 'STICKLINE'])
  expect(chart.drawings.find(d => d.function === 'DRAWTEXT')).toMatchObject({ text: 'PEAK', values: { price: 12 } })
  expect(chart.drawings.find(d => d.function === 'DRAWNUMBER')).toMatchObject({ values: { price: 12, value: 11, decimals: 1 } })
  expect(chart.warnings).toEqual([])
  const warned = mount("DRAWICON(1,LOW,9); STICKLINE(1,0,VOL,2,3);")
  expect(warned.warnings.join(';')).toMatch(/DRAWICON/)
  expect(warned.warnings.join(';')).toMatch(/STICKLINE/)
})

it('FFD-NO-OVERLAP-WITH-LEGEND-AND-AXIS anchors fixed text inside the pane plot area and keeps the price axis unchanged', () => {
  const chart = mount("X:CLOSE; DRAWTEXT_FIX(ISLASTBAR,1,1,1,'CORNER');")
  expect(chart.error).toBeNull()
  const rows = buildPlotRows(chart.lines[0], chart.drawings, null)
  // 固定位置图元不进纵轴区间：区间只由数值输出决定。
  expect([...rows.values()].map(row => [row.lo, row.hi])).toEqual([[9, 9], [10, 10], [11, 11]])
  const canvas = fakeCanvas(400, 200)
  paintFormulaRows(canvas.ctx, [...rows.values()].map((row, i) => ({ row, x: 10 * i, up: true })), v => v, 8, chart.lines[0].style, 0)
  // 锚点止于窗格绘图区右沿与下沿（右对齐），不压右侧价格轴，也不越出窗格。
  expect(painted(canvas.calls)).toContainEqual(['fillText', 'CORNER', 400, 200])
  expect(canvas.sets).toContainEqual(['textAlign', 'right'])
})

it('FFD-CAPABILITY-STATE-SYNCED reports the fixed draw functions as implemented engine functions', () => {
  expect(capabilities.ENGINE_FUNCTION_NAMES).toContain('DRAWTEXT_FIX')
  expect(capabilities.ENGINE_FUNCTION_NAMES).toContain('DRAWNUMBER_FIX')
  expect(capabilities.isPendingCapability('DRAWTEXT_FIX')).toBe(false)
  expect(capabilities.isPendingCapability('DRAWNUMBER_FIX')).toBe(false)
  const items = new FormulaEngine().inspectDependencies("A:DRAWTEXT_FIX(1,0,0,0,'T');", { dialect }).items
  expect(items.filter(item => item.field === 'DRAWTEXT_FIX')).toEqual([])
  const engine = new FormulaEngine()
  expect(() => engine.evaluate("A:DRAWTEXT_FIX(1,0,0,0,'T');", toMarketData(bars), { dialect })).not.toThrow()
})
