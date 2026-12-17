import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { formulaColor } from '../../web/src/formula-engine/colors'
import type { MarketData } from '../../web/src/formula-engine/types/MarketData'
import { outputDeclarations, previewHighlight, previewParameters } from '../../web/src/formulaOutputMap'
import { buildPlotRows, paintFormulaRows, plotColor, plotLayers, plotOutputColors, type PaintPoint } from '../../web/src/formulaPlot'
import * as formulaPlotModule from '../../web/src/formulaPlot'

const studioPath = new URL('../../web/src/components/FormulaStudio.vue', import.meta.url)
const editorPath = new URL('../../web/src/components/FormulaCodeEditor.vue', import.meta.url)
const previewPath = new URL('../../web/src/components/FormulaPlotPreview.vue', import.meta.url)

/** 合成行情：30 根递增日线，供真实引擎求值（图例与求值结果比对用）。 */
const bars: MarketData[] = Array.from({ length: 30 }, (_, i) => ({
  open: 10 + i, close: 12 + i, high: 13 + i, low: 9 + i, volume: 100 + i,
  timestamp: Date.UTC(2025, 0, i + 1),
}))

/** 合成行情（含涨跌两种方向）：VOLSTICK 的涨跌色由每根 K 线的开收方向决定。 */
const mixedBars: MarketData[] = Array.from({ length: 30 }, (_, i) => ({
  open: 10 + i,
  close: i % 2 === 0 ? 11 + i : 9 + i,
  high: 12 + i,
  low: 8 + i,
  volume: 100 + i,
  timestamp: Date.UTC(2025, 0, i + 1),
}))

/** 顶替 canvas 2d 上下文：记录画笔真正用到的颜色（不依赖浏览器）。 */
class RecordingCanvas {
  strokeStyle = ''
  fillStyle = ''
  lineWidth = 1
  font = ''
  textBaseline = ''
  textAlign = ''
  strokeColors: string[] = []
  fillColors: string[] = []
  /** 柱体（fillRect/strokeRect）实际用到的颜色：VOLSTICK/COLORSTICK/STICK 走这条路径。 */
  rectColors: string[] = []
  /** 形状填充（fill）实际用到的颜色：DRAWICON 箭头走这条路径。 */
  shapeColors: string[] = []
  save(): void {}
  restore(): void {}
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}
  setLineDash(): void {}
  fill(): void { this.shapeColors.push(this.fillStyle) }
  fillRect(): void { this.rectColors.push(this.fillStyle) }
  strokeRect(): void { this.rectColors.push(this.strokeStyle) }
  stroke(): void { this.strokeColors.push(this.strokeStyle) }
  fillText(): void { this.fillColors.push(this.fillStyle) }
}

/**
 * 画布实际着色的复算口径（与 FormulaPlotPreview 一致）：
 * 真实引擎求值 → projectPlot → plotLayers → 真实画笔 paintFormulaRows。
 * 复算结果只来自引擎与画笔，不来自图例实现。
 */
function canvasPaintedColors(source: string, data: MarketData[] = bars): { lineColors: Map<string, string>; drawingColors: string[]; rectColors: string[]; shapeColors: string[] } {
  const engine = new FormulaEngine()
  const timestamps = data.map(bar => bar.timestamp)
  const plot = engine.projectPlot(engine.evaluate(source, data), timestamps, data.length)
  const layers = plotLayers(plot.outputs.map(output => ({
    name: output.name,
    style: output.style,
    points: output.data.map((value, index) => ({ timestamp: timestamps[index], value })),
  })), plot.drawings)
  const lineColors = new Map<string, string>()
  const drawingColors: string[] = []
  const rectColors: string[] = []
  const shapeColors: string[] = []
  for (const layer of layers) {
    const rows = buildPlotRows(layer.line, layer.drawings, null)
    const points: PaintPoint[] = data.map((bar, index) => ({
      x: index,
      up: bar.close >= bar.open,
      row: rows.get(bar.timestamp) ?? { line: null, lo: null, hi: null, events: [], base: 0 },
    }))
    const canvas = new RecordingCanvas()
    paintFormulaRows(canvas as unknown as CanvasRenderingContext2D, points, value => 100 - value, 12, layer.line.style, layer.index)
    const lineColor = canvas.strokeColors[0]
    if (layer.line.name && lineColor) lineColors.set(layer.line.name, lineColor)
    drawingColors.push(...canvas.fillColors)
    rectColors.push(...canvas.rectColors)
    shapeColors.push(...canvas.shapeColors)
  }
  return { lineColors, drawingColors, rectColors, shapeColors }
}

/**
 * 画笔的涨跌两色：从真实画笔反推，不从实现取期望值。
 * VOLSTICK 逐根按 K 线开收方向着色，所以涨跌两种颜色都能在画布上取到。
 */
function canvasDirectionColors(volume = true): { up: string; down: string } {
  const source = volume ? 'V:CLOSE,VOLSTICK;\n' : 'V:IF(C>=O,1,-1),COLORSTICK;\n'
  const painted = canvasPaintedColors(source, mixedBars)
  const upIndex = mixedBars.findIndex(bar => bar.close >= bar.open)
  const downIndex = mixedBars.findIndex(bar => bar.close < bar.open)
  expect(upIndex).toBeGreaterThanOrEqual(0)
  expect(downIndex).toBeGreaterThanOrEqual(0)
  return { up: painted.rectColors[upIndex], down: painted.rectColors[downIndex] }
}

describe('V14-PREVIEW-01 预览区参数图例与代码高亮联动', () => {
  it('FPL-DECL-LOCATION 输出声明的行列与区间由词法器给出，中间变量不入图例', () => {
    const source = 'T:=CLOSE*2;\nV:CLOSE;\n买:DRAWTEXT(CLOSE>13,HIGH,\'买\');\n'
    const declarations = outputDeclarations(source)
    expect(declarations.map(item => item.name)).toEqual(['V', '买'])
    expect(declarations[0]).toMatchObject({ name: 'V', line: 2, column: 1 })
    expect(declarations[1]).toMatchObject({ name: '买', line: 3, column: 1 })
    for (const item of declarations) expect(source.slice(item.from, item.to)).toBe(item.name)
  })

  it('FPL-DECL-LOCATION CRLF 源码与三元冒号不会误判成输出声明', () => {
    const source = 'T:=CLOSE*2;\r\nX:IF(CLOSE>10,1,2);\r\nV:CLOSE;\r\n'
    const declarations = outputDeclarations(source)
    expect(declarations.map(item => item.name)).toEqual(['X', 'V'])
    expect(declarations[0]).toMatchObject({ line: 2, column: 1 })
    expect(declarations[1]).toMatchObject({ line: 3, column: 1 })
    for (const item of declarations) expect(source.slice(item.from, item.to)).toBe(item.name)
  })

  it('FPL-LEGEND-LIST 成功求值时图例名称与顺序和 result.outputs 完全一致', () => {
    const source = 'T:=CLOSE*2;\nV:CLOSE;\nW:MA(CLOSE,5),COLORRED;\n'
    const outputs = new FormulaEngine().evaluate(source, bars).outputs
    const parameters = previewParameters(source, outputs)
    expect(parameters.map(item => item.name)).toEqual(outputs.map(output => output.name))
    expect(parameters.map(item => item.name)).toEqual(['V', 'W'])
    // 成功求值时颜色取实际 style：无 style 才落调色板
    expect(parameters[0].color).toBe(plotColor(undefined, 0))
    expect(parameters[1].color).toBe(formulaColor('COLORRED'))
    expect(parameters[1].color).not.toBe(plotColor(undefined, 1))
  })

  it('FPL-LEGEND-LIST 图例按源码声明顺序排列，绘图型输出也按声明进图例', () => {
    const source = '买:DRAWTEXT(CLOSE>13,HIGH,\'买\');\n卖:DRAWTEXT(CLOSE<13,LOW,\'卖\');\nV:CLOSE;\n'
    const outputs = new FormulaEngine().evaluate(source, bars).outputs
    // 引擎把绘图型输出放进 drawings，不进 outputs；图例仍按源码声明列出它们
    expect(outputs.map(output => output.name)).toEqual(['V'])
    expect(previewParameters(source, outputs).map(item => item.name)).toEqual(['买', '卖', 'V'])
  })

  it('FPL-HOVER-HIGHLIGHT 悬停图例项给出该输出名声明处的代码区间', () => {
    const source = 'T:=CLOSE*2;\n买:DRAWTEXT(CLOSE>13,HIGH,\'买\');\nV:CLOSE;\n'
    const parameters = previewParameters(source, null)
    expect(previewHighlight(parameters, null)).toBeNull()
    expect(previewHighlight(parameters, '买')).toEqual({ from: source.indexOf('买'), to: source.indexOf('买') + 1 })
    expect(previewHighlight(parameters, 'V')).toEqual({ from: source.indexOf('V:'), to: source.indexOf('V:') + 1 })
    expect(previewHighlight(parameters, '不存在')).toBeNull()
  })

  it('FPL-HOVER-HIGHLIGHT 代码区用 CodeMirror Decoration 高亮悬停的声明名', async () => {
    const editor = await readFile(editorPath, 'utf8')
    const studio = await readFile(studioPath, 'utf8')
    expect(editor).toMatch(/import \{[^}]*Decoration[^}]*\} from '@codemirror\/view'/)
    expect(editor).toMatch(/Decoration\.mark\(\{ class: 'cm-preview-highlight' \}\)/)
    expect(editor).toMatch(/watch\(\(\) => props\.highlight/)
    // V14-FORMULA-UX-02：定位入口多了按原文偏移的 locateOffset，图例高亮 API 不变。
    expect(editor).toMatch(/defineExpose\(\{ locate, locateOffset, focus, applyEdit \}\)/)
    expect(studio).toMatch(/:highlight="editorHighlight"/)
    expect(studio).toMatch(/@mouseenter="hoveredParameter = parameter\.name"/)
    expect(studio).toMatch(/@mouseleave="hoveredParameter = null"/)
  })

  it('FPL-LEGEND-WITHOUT-EVAL 求值失败时仍按源码声明列出参数图例', async () => {
    const source = 'V:CLOSE;\nW:MA(CLOSE,5);\n'
    const parameters = previewParameters(source, null)
    expect(parameters.map(item => item.name)).toEqual(['V', 'W'])
    // 调色板序号＝数值型输出所在的画布层序号（V=第 0 层、W=第 1 层），不是声明序号
    expect(parameters.map(item => item.color)).toEqual([plotColor(undefined, 0), plotColor(undefined, 1)])
    // 同一份源码在已求值态给同样的颜色（两态不变）
    const evaluated = previewParameters(source, new FormulaEngine().evaluate(source, bars).outputs)
    expect(evaluated.map(item => item.color)).toEqual([plotColor(undefined, 0), plotColor(undefined, 1)])
    const studio = await readFile(studioPath, 'utf8')
    const at = studio.indexOf('aria-label="预览参数图例"')
    expect(at).toBeGreaterThanOrEqual(0)
    const guard = studio.slice(Math.max(0, at - 260), at)
    expect(guard).toMatch(/v-if="previewParameterList\.length"/)
    expect(guard).not.toMatch(/v-if="preview"/)
  })

  it('FPL-LEGEND-COLOR 图例色块颜色与预览画布实际着色一致', () => {
    // Case A：绘图型输出排在数值型输出之前（买卖信号类公式的常见写法）
    const sourceA = '买:DRAWTEXT(CLOSE>13,HIGH,\'买\');\n卖:DRAWTEXT(CLOSE<13,LOW,\'卖\');\nV:CLOSE;\n'
    const paintedA = canvasPaintedColors(sourceA)
    const legendA = previewParameters(sourceA, new FormulaEngine().evaluate(sourceA, bars).outputs)
    expect(paintedA.drawingColors.length).toBeGreaterThan(0)
    const canvasColorsA = [...paintedA.lineColors.values(), ...paintedA.drawingColors]
    // 图例里的每个颜色都必须是画布真画出来的颜色（不得「图例标一种、图上画另一种」）
    for (const parameter of legendA) expect(canvasColorsA).toContain(parameter.color)
    // 数值型输出：图例色 == 画布该层的线色
    expect(legendA.find(item => item.name === 'V')?.color).toBe(paintedA.lineColors.get('V'))
    // 绘图型输出：图例色 == 画布画图元实际用的颜色
    expect(new Set(paintedA.drawingColors)).toEqual(new Set(legendA.filter(item => item.name !== 'V').map(item => item.color)))

    // Case B：绘图型输出自带 COLORRED
    const sourceB = '买:DRAWTEXT(CLOSE>13,HIGH,\'买\'),COLORRED;\nV:CLOSE;\n'
    const paintedB = canvasPaintedColors(sourceB)
    const legendB = previewParameters(sourceB, new FormulaEngine().evaluate(sourceB, bars).outputs)
    expect(legendB.find(item => item.name === '买')?.color).toBe(formulaColor('COLORRED'))
    expect(new Set(paintedB.drawingColors)).toEqual(new Set([formulaColor('COLORRED')]))
  })

  it('FPL-LEGEND-COLOR 图例颜色在未求值与已求值两态之间不变', () => {
    const source = '买:DRAWTEXT(CLOSE>13,HIGH,\'买\');\n卖:DRAWTEXT(CLOSE<13,LOW,\'卖\');\nV:CLOSE;\n'
    const outputs = new FormulaEngine().evaluate(source, bars).outputs
    const evaluated = previewParameters(source, outputs)
    const unevaluated = previewParameters(source, null)
    expect(unevaluated.map(item => item.color)).toEqual(evaluated.map(item => item.color))
    // 调色板序号按数值型输出计数：V 是唯一的数值型输出，占第一层
    expect(evaluated.find(item => item.name === 'V')?.color).toBe(plotColor(undefined, 0))
  })

  it('FPL-LEGEND-LIST NODRAW 输出在参数图例里标注仅图例', async () => {
    const source = 'V:CLOSE,NODRAW;\nW:MA(CLOSE,5);\n'
    const parameters = previewParameters(source, null)
    expect(parameters.find(item => item.name === 'V')?.hidden).toBe(true)
    expect(parameters.find(item => item.name === 'W')?.hidden).toBe(false)
    const studio = await readFile(studioPath, 'utf8')
    expect(studio).toMatch(/仅图例/)
  })

  it('FPL-LEGEND-COLOR 同名重复声明按引擎首个同名声明的样式着色', () => {
    const source = 'A:CLOSE,COLORRED;\nA:CLOSE,COLORBLUE;\n'
    const outputs = new FormulaEngine().evaluate(source, bars).outputs
    // 引擎口径：同名输出只占一层，值取后者、样式取 ast.body 里第一个同名声明
    expect(outputs.map(output => output.name)).toEqual(['A'])
    const painted = canvasPaintedColors(source)
    const legend = previewParameters(source, outputs)
    expect(legend.map(item => item.name)).toEqual(['A', 'A'])
    // 图例色＝引擎取的样式色＝画布该层实际线色
    expect(legend.map(item => item.color)).toEqual([painted.lineColors.get('A'), painted.lineColors.get('A')])
    expect(painted.lineColors.get('A')).toBe(formulaColor('COLORRED'))
    // 两行同名声明给同一个颜色（口径＝首个同名声明的样式）
    expect(legend[0].color).toBe(legend[1].color)
  })

  it('FPL-LEGEND-COLOR 按涨跌着色的输出用双色块标注，色值取自画笔涨跌色 token', async () => {
    // 分开从真实画笔反推量柱和正负柱，图标继续与正负柱同色。
    const direction = canvasDirectionColors(false)
    const volume = canvasDirectionColors()
    expect(volume).toEqual({ up: '#ff3030', down: '#54ffff' })
    // 涨跌色 token 必须与画笔同源（图例不得硬编码色值）
    const moduleTokens = formulaPlotModule as unknown as Record<string, unknown>
    expect(moduleTokens.PLOT_UP_COLOR).toBe(direction.up)
    expect(moduleTokens.PLOT_DOWN_COLOR).toBe(direction.down)

    // VOLSTICK / COLORSTICK：画布逐根按涨跌色画柱，不用该层的线色
    for (const drawMethod of ['VOLSTICK', 'COLORSTICK']) {
      const source = 'V:CLOSE,' + drawMethod + ';\n'
      const painted = canvasPaintedColors(source, mixedBars)
      const legend = previewParameters(source, new FormulaEngine().evaluate(source, mixedBars).outputs)
      expect(legend.map(item => item.name)).toEqual(['V'])
      const colors = drawMethod === 'VOLSTICK' ? volume : direction
      expect(legend[0].directionColors).toEqual([colors.up, colors.down])
      expect(painted.rectColors).toContain(colors.up)
      expect(painted.rectColors).not.toContain(plotColor(undefined, 0))
    }

    // 无自带色的 DRAWICON：第三参数逐根取 1 或 2（画布上两种颜色都可能出现）→ 双色块
    // 第四轮修复：第三参数是数字字面量 1 时画布只画涨色箭头（单色块），字面量形态由新增用例分别锁定
    const sourceIcon = 'T:=IF(CLOSE>13,1,2);\nX:DRAWICON(CLOSE>0,HIGH,T);\n'
    const paintedIcon = canvasPaintedColors(sourceIcon)
    const legendIcon = previewParameters(sourceIcon, new FormulaEngine().evaluate(sourceIcon, bars).outputs)
    expect(legendIcon[0].directionColors).toEqual([direction.up, direction.down])
    expect(paintedIcon.shapeColors).toContain(direction.up)

    // 有自带色的 DRAWICON：画布用单一颜色，图例给单色块
    const sourceRed = 'I:DRAWICON(CLOSE>13,HIGH,1),COLORRED;\n'
    const legendRed = previewParameters(sourceRed, new FormulaEngine().evaluate(sourceRed, bars).outputs)
    expect(legendRed[0].directionColors).toBeNull()
    expect(legendRed[0].color).toBe(formulaColor('COLORRED'))

    // STICK 柱：画布用该层的线色，图例给单色块
    const sourceStick = 'V:CLOSE,STICK;\n'
    const paintedStick = canvasPaintedColors(sourceStick)
    const legendStick = previewParameters(sourceStick, new FormulaEngine().evaluate(sourceStick, bars).outputs)
    expect(legendStick[0].directionColors).toBeNull()
    expect(legendStick[0].color).toBe(paintedStick.rectColors[0])

    // 界面上这类图例项标「按涨跌着色」
    const studio = await readFile(studioPath, 'utf8')
    expect(studio).toMatch(/按涨跌着色/)
  })

  it('FPL-LEGEND-COLOR 绘图型输出在多数值层时取最后一层的线色', () => {
    const source = 'V:CLOSE;\nW:MA(CLOSE,5);\n买:DRAWTEXT(CLOSE>13,HIGH,\'买\');\n'
    const painted = canvasPaintedColors(source)
    const legend = previewParameters(source, new FormulaEngine().evaluate(source, bars).outputs)
    expect(legend.map(item => item.name)).toEqual(['V', 'W', '买'])
    expect(painted.lineColors.get('V')).toBe(plotColor(undefined, 0))
    expect(painted.lineColors.get('W')).toBe(plotColor(undefined, 1))
    // 绘图型输出没有自带色 → 画布把它画在最后一层上，图例取最后一层的线色
    expect(new Set(painted.drawingColors)).toEqual(new Set([plotColor(undefined, 1)]))
    expect(legend.find(item => item.name === '买')?.color).toBe(plotColor(undefined, 1))
  })

  it('FPL-LEGEND-COLOR 层序号按输出名去重，同名声明不另占一层', () => {
    const source = 'A:CLOSE;\nB:MA(CLOSE,5);\nA:OPEN;\n'
    const outputs = new FormulaEngine().evaluate(source, bars).outputs
    // 引擎按输出名去重（Map），同名只占一层
    expect(outputs.map(output => output.name)).toEqual(['A', 'B'])
    const painted = canvasPaintedColors(source)
    const legend = previewParameters(source, outputs)
    expect(legend.map(item => item.name)).toEqual(['A', 'B', 'A'])
    // A 只占第 0 层、B 占第 1 层
    expect(painted.lineColors.get('A')).toBe(plotColor(undefined, 0))
    expect(painted.lineColors.get('B')).toBe(plotColor(undefined, 1))
    expect(legend.map(item => item.color)).toEqual([
      painted.lineColors.get('A'),
      painted.lineColors.get('B'),
      painted.lineColors.get('A'),
    ])
  })

  it('FPL-HOVER-HIGHLIGHT 同名重复声明的高亮指向颜色来源处（首个同名声明）', () => {
    const source = 'A:CLOSE,COLORRED;\nA:CLOSE,COLORBLUE;\n'
    const parameters = previewParameters(source, null)
    // 图例颜色取自首个同名声明的样式（引擎口径），高亮也指向同一处
    expect(parameters.map(item => item.color)).toEqual([formulaColor('COLORRED'), formulaColor('COLORRED')])
    const highlight = previewHighlight(parameters, 'A')
    expect(highlight).not.toBeNull()
    expect(source.slice(highlight!.from, highlight!.to)).toBe('A')
    const second = source.indexOf('A', source.indexOf('A') + 1)
    expect(second).toBeGreaterThan(0)
    expect(highlight!.from).toBeLessThan(second)
  })

  it('FPL-LEGEND-LIST 图例角标字号选择器不依赖源码顺序，且不小于 11px', async () => {
    const studio = await readFile(studioPath, 'utf8')
    // 角标字号必须由更高特异性的选择器给出，不能靠源码顺序压过 .formula-studio small
    expect(studio).toMatch(/\.formula-studio \.preview-parameter small\s*\{[^}]*font-size:\s*var\(--font-size-sm\)/)
    const tokens = await readFile(new URL('../../web/src/tokens.css', import.meta.url), 'utf8')
    const size = Number(tokens.match(/--font-size-sm:\s*(\d+)px/)?.[1])
    expect(size).toBeGreaterThanOrEqual(11)
  })

  it('FPL-LEGEND-COLOR DRAWICON 第三参数是数字字面量 1 时图例给单色涨色块', () => {
    const source = 'X:DRAWICON(CLOSE>13,HIGH,1);\n'
    const painted = canvasPaintedColors(source)
    // 画笔实际着色：第三参数取值 1 → 箭头朝上，整条图元只有一种颜色
    expect(painted.shapeColors.length).toBeGreaterThan(0)
    expect(new Set(painted.shapeColors).size).toBe(1)
    const canvasUp = painted.shapeColors[0]
    const legend = previewParameters(source, new FormulaEngine().evaluate(source, bars).outputs)
    expect(legend.map(item => item.name)).toEqual(['X'])
    // 单色块＝画布实际着色；不得给双色，也不得给方向角标
    expect(legend[0].color).toBe(canvasUp)
    expect(legend[0].directionColors).toBeNull()
    expect(legend[0].badge).toBeNull()
  })

  it('FPL-LEGEND-COLOR DRAWICON 第三参数是数字字面量 2 时图例给单色跌色块', () => {
    const source = 'X:DRAWICON(CLOSE>13,HIGH,2);\n'
    const painted = canvasPaintedColors(source)
    // 画笔实际着色：第三参数取值 2 → 箭头朝下，整条图元只有一种颜色
    expect(painted.shapeColors.length).toBeGreaterThan(0)
    expect(new Set(painted.shapeColors).size).toBe(1)
    const canvasDown = painted.shapeColors[0]
    const legend = previewParameters(source, new FormulaEngine().evaluate(source, bars).outputs)
    expect(legend.map(item => item.name)).toEqual(['X'])
    expect(legend[0].color).toBe(canvasDown)
    expect(legend[0].directionColors).toBeNull()
    expect(legend[0].badge).toBeNull()
  })

  it('FPL-LEGEND-COLOR DRAWICON 第三参数不是数字字面量时用双色块并标按图标方向着色', async () => {
    const source = 'T:=IF(CLOSE>13,1,2);\nX:DRAWICON(CLOSE>0,HIGH,T);\n'
    const painted = canvasPaintedColors(source)
    // 画布上两种方向都出现过：第三参数逐根取 1 或 2
    expect(new Set(painted.shapeColors).size).toBe(2)
    const canvasColors = [...new Set(painted.shapeColors)]
    const legend = previewParameters(source, new FormulaEngine().evaluate(source, bars).outputs)
    expect(legend.map(item => item.name)).toEqual(['X'])
    // 双色块＝画布上真出现的两种颜色
    expect(new Set(legend[0].directionColors ?? [])).toEqual(new Set(canvasColors))
    expect(legend[0].directionColors).toEqual([formulaPlotModule.PLOT_UP_COLOR, formulaPlotModule.PLOT_DOWN_COLOR])
    // 角标语义：按图标方向着色，不得与柱体的「按涨跌着色」混用
    expect(legend[0].badge).toBe('icon-direction')
    expect(legend[0].badge).not.toBe('bar-direction')
    const studio = await readFile(studioPath, 'utf8')
    expect(studio).toMatch(/按图标方向着色/)
    expect(studio.match(/'icon-direction'\s*:\s*'([^']*)'/)?.[1]).toBe('按图标方向着色')
  })

  it('FPL-LEGEND-COLOR DRAWICON 第三参数是数字字面量但不在 1、2 时画布不绘制，图例标不绘制', async () => {
    const source = 'X:DRAWICON(CLOSE>13,HIGH,5);\n'
    const painted = canvasPaintedColors(source)
    // 画笔整条不绘制：第三参数取值不在 {1,2}，图元被跳过
    expect(painted.shapeColors.length).toBe(0)
    const legend = previewParameters(source, new FormulaEngine().evaluate(source, bars).outputs)
    expect(legend.map(item => item.name)).toEqual(['X'])
    // 图例不得给出画布上不会出现的颜色
    expect(legend[0].color).toBeNull()
    expect(legend[0].directionColors).toBeNull()
    expect(legend[0].badge).toBe('not-drawn')
    const studio = await readFile(studioPath, 'utf8')
    expect(studio.match(/'not-drawn'\s*:\s*'([^']*)'/)?.[1]).toBe('不绘制')
  })

  it('FPL-LEGEND-COLOR 涨跌柱体图例项标按涨跌着色，与按图标方向着色区分', async () => {
    const source = 'V:CLOSE,VOLSTICK;\n'
    const legend = previewParameters(source, new FormulaEngine().evaluate(source, mixedBars).outputs)
    expect(legend[0].badge).toBe('bar-direction')
    expect(legend[0].badge).not.toBe('icon-direction')
    const studio = await readFile(studioPath, 'utf8')
    expect(studio.match(/'bar-direction'\s*:\s*'([^']*)'/)?.[1]).toBe('按涨跌着色')
  })

  it('FPL-LEGEND-COLOR 预览画布下方旧图例对涨跌柱体也用画笔涨跌二色，与参数图例不冲突', async () => {
    const direction = canvasDirectionColors(false)
    const volume = canvasDirectionColors()
    // 画笔涨跌色 token 与画布实际用色一致（图例与画笔同源）
    expect(formulaPlotModule.PLOT_UP_COLOR).toBe(direction.up)
    expect(formulaPlotModule.PLOT_DOWN_COLOR).toBe(direction.down)
    // 同屏两套图例的取色同源：共享纯函数对 volstick/colorstick 返回画笔涨跌二色，其余仍取该层线色
    expect(plotOutputColors({ drawMethod: 'volstick' }, 0).directionColors).toEqual([volume.up, volume.down])
    expect(plotOutputColors({ drawMethod: 'colorstick' }, 0).directionColors).toEqual([direction.up, direction.down])
    expect(plotOutputColors({ drawMethod: 'stick' }, 0).directionColors).toBeNull()
    expect(plotOutputColors(undefined, 0).directionColors).toBeNull()
    expect(plotOutputColors({ drawMethod: 'stick' }, 0).color).toBe(plotColor(undefined, 0))
    const preview = await readFile(previewPath, 'utf8')
    // 旧图例必须用这个同源函数，不得另写死色值
    expect(preview).toMatch(/import \{[^}]*plotOutputColors[^}]*\} from '\.\.\/formulaPlot'/)
    expect(preview).toMatch(/plotOutputColors\(o\.style/)
    expect(preview).not.toMatch(/#ee5555|#20ae9b/)
    // 新图例对同一输出给同一对颜色 → 同屏两套图例不再互相矛盾
    const source = 'V:CLOSE,VOLSTICK;\n'
    const legend = previewParameters(source, new FormulaEngine().evaluate(source, mixedBars).outputs)
    expect(legend[0].directionColors).toEqual([volume.up, volume.down])
  })

  it('FPL-LEGEND-COLOR 参数图例色块用 directionColors 拼出涨/跌双色渐变', async () => {
    const studio = await readFile(studioPath, 'utf8')
    const at = studio.indexOf('function parameterSwatch(')
    expect(at).toBeGreaterThanOrEqual(0)
    const end = studio.indexOf('\n}', at)
    expect(end).toBeGreaterThan(at)
    const body = studio.slice(at, end + 2)
    // 双色项的色块必须是渐变，且由 directionColors 的两段色值拼装（不得退回单色）
    expect(body).toMatch(/linear-gradient/)
    expect(body).toMatch(/directionColors\[0\]/)
    expect(body).toMatch(/directionColors\[1\]/)
    // 真跑这个函数：模板层语义（双色项给双色渐变、单色项给单色），不依赖模型层结果
    const open = body.indexOf('{')
    const close = body.lastIndexOf('}')
    const inner = body.slice(open + 1, close)
    const factory = new Function(`function parameterSwatch(parameter) {${inner}}` + '\nreturn parameterSwatch') as unknown as
      () => (parameter: { directionColors: readonly [string, string] | null; color: string | null }) => Record<string, string>
    const swatch = factory()
    const dual = swatch({ directionColors: ['#111111', '#222222'], color: '#111111' })
    expect(dual.background).toContain('linear-gradient')
    expect(dual.background).toContain('#111111')
    expect(dual.background).toContain('#222222')
    const single = swatch({ directionColors: null, color: '#333333' })
    expect(single.background).toBe('#333333')
  })

  it('FPL-LEGEND-COLOR 预览画布下方旧图例的色块也按 directionColors 分支渲染双色', async () => {
    const preview = await readFile(previewPath, 'utf8')
    const legendAt = preview.indexOf('class="legend"')
    expect(legendAt).toBeGreaterThanOrEqual(0)
    const swatchAt = preview.indexOf('<i ', legendAt)
    expect(swatchAt).toBeGreaterThan(legendAt)
    const swatchEnd = preview.indexOf('/>', swatchAt)
    expect(swatchEnd).toBeGreaterThan(swatchAt)
    const tag = preview.slice(swatchAt, swatchEnd)
    // 旧图例的色块必须走 directionColors 分支，不得退回单色
    expect(tag).toMatch(/directionColors/)
    expect(tag).toMatch(/linear-gradient/)
    expect(tag).toMatch(/directionColors\[0\]/)
    expect(tag).toMatch(/directionColors\[1\]/)
  })
})
