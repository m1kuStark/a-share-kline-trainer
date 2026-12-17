import { expect, it } from 'vitest'
import { buildPlotRows, paintFormulaRows, type PlotDrawing } from '../../web/src/formulaPlot'

function paint(drawMethod: string, events: PlotDrawing[] = []) {
  const out: unknown[][] = []
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get: (target, key) => Reflect.get(target, key) ?? ((...args: unknown[]) => out.push([key, target.fillStyle, ...args])),
  })
  const style = { drawMethod }
  const rows = buildPlotRows({ name: 'A', style, points: [{ timestamp: 1, value: 5 }, { timestamp: 2, value: drawMethod === 'volstick' ? 6 : -6 }] }, events, null)
  paintFormulaRows(ctx, [...rows.values()].map((row, i) => ({ row, x: 20 + 10 * i, up: (i === 0) === (drawMethod === 'volstick') })), v => 50 - v, 10, style, 0)
  return out.filter(([name]) => ['strokeRect', 'fillRect', 'fillText', 'lineTo'].includes(String(name)))
}

it('方向量柱按开收阳空阴实，正负柱按数值着色且零宽覆盖落在同一列', () => {
  const sticks = paint('volstick')
  expect(sticks.map(call => call.slice(0, 2))).toEqual([['strokeRect', '#ff3030'], ['fillRect', '#54ffff']])
  const signed = paint('colorstick', [{ function: 'STICKLINE', timestamp: 1, values: { price1: 0, price2: 5, width: 0, empty: 0 }, style: { color: 'COLOR0088FF' } }])
  expect(signed.map(call => call[0])).toEqual(['fillRect', 'fillRect', 'fillRect'])
  expect(signed[0].slice(2)).toEqual([20, 45, 1, 5])
  expect(signed[1].slice(2)).toEqual([30, 50, 1, 6])
  expect(signed[0][1]).not.toBe(signed[1][1])
  expect(signed[2]).toEqual(['fillRect', '#FF8800', 20, 45, 1, 5])
})

it('数字标注默认整数不补零，小数和显式精度保留，固定读数不变', () => {
  const events = [{value: 7}, {value: 7.625}, {value: 7, decimals: 2}, {value: 7.75, decimals: 0}]
  const labels = paint('colorstick', events.map(values => ({ function: 'DRAWNUMBER', timestamp: 1, values: { price: 5, ...values } })))
  expect(labels.filter(c => c[0] === 'fillText').map(c => c.slice(2))).toEqual(['7', '7.63', '7.00', '8'].map(t => [t, 20, 45]))
})

it('训练窗格窄屏同排固定字段保留间距，独立预览维持原始百分比', () => {
  const log: [string, number, number][] = []
  const ctx = { save() {}, restore() {}, measureText: (text: string) => ({ width: text.length * 12 }),
    fillText(text: string, x: number, y: number) { log.push([text, x, y]) } } as unknown as CanvasRenderingContext2D
  const events = [[0, 0], [.05, 0], [0, .05]].map(([x, y], i) => ({ function: 'DRAWTEXT_FIX', text: `字段${i}`, timestamp: 1, values: { x, y, type: 0 } }))
  const row = buildPlotRows({ name: '', points: [] }, events, null).get(1)!
  for (const top of [0, 30]) paintFormulaRows(ctx, [{ row, x: 10, up: true }], v => v, 10, {hidden:true}, 0, { left: 0, right: 500, top, bottom: 230 })
  expect(log.slice(0, 3)).toEqual([['字段0', 0, 0], ['字段1', 25, 0], ['字段2', 0, 11.5]])
  expect(log[4][1] - log[3][1]).toBeGreaterThanOrEqual(38)
  expect(log[5][2] - log[3][2]).toBeGreaterThanOrEqual(14)
})

it.each([
  ['训练窗格最右列放不下时换行', [0, .45, .9], 120, [[0, 30], [50, 30], [57, 44]]],
  ['矮副图两列能放下时不换行', [0, .9], 52, [[0, 30], [57, 30]]],
] as const)('%s，固定字段仍在右边界以内', (_, positions, bottom, expected) => {
  const log: number[][] = []
  const ctx = { save() {}, restore() {}, measureText: () => ({ width: 48 }),
    fillText(_: string, x: number, y: number) { log.push([x, y]) } } as unknown as CanvasRenderingContext2D
  const events = positions.map((x, i) => ({ function: 'DRAWTEXT_FIX', text: `标题${i}`, timestamp: 1, values: { x, y: 0, type: 0 } }))
  const row = buildPlotRows({ name: '', points: [] }, events, null).get(1)!
  paintFormulaRows(ctx, [{ row, x: 10, up: true }], v => v, 10, { hidden: true }, 0, { left: 0, right: 105, top: 30, bottom })
  expect(log).toEqual(expected)
})

it('训练读数按时间匹配，追加历史不串日，镜像不改变隐藏数值', async () => {
  const { formulaReadout } = await import('../../web/src/formulaHeader')
  const line = { name: '参考', points: [{ timestamp: 20, value: 10 }, {timestamp: 40, value: 12}] }
  const bar = { timestamp: 40, open: 11, close: 12 }
  expect(formulaReadout(line, 0, { ...bar, timestamp: 30 }, null).text).toBe('—')
  expect(formulaReadout(line, 0, bar, null).text).toBe('12.000')
  expect(formulaReadout(line, 0, bar, 10).text).toBe('8.000')
  expect(formulaReadout({ ...line, style:{hidden:true} }, 0, bar, 10).text).toBe('12.000')
})

it('最矮副图的高点数字仍在标题下方，底部留下有效绘图区', async () => {
  const { formulaHeaderBottom, formulaSubRange } = await import('../../web/src/formulaHeader')
  for (const height of [52, 62, 108, 150]) {
    const r = formulaSubRange({ from: -5, to: 5, range: 10 } as import('klinecharts').AxisRange, height)
    const top = (r.to - 5) / r.range * height
    expect(top - 12).toBeGreaterThanOrEqual(formulaHeaderBottom(height))
    expect(height * 10 / r.range).toBeGreaterThanOrEqual(6)
  }
})
