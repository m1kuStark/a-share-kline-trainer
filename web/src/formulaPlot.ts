import { formulaColor } from './formula-engine/colors'
import type { FormulaResult } from './formula-engine/types/FormulaResult'

export interface PlotStyle { color?: string; size?: number; lineWidth?: number; lineStyle?: string; drawMethod?: string; hidden?: boolean }
export interface PlotDrawing { function: string; timestamp: number; values: Record<string, number>; text?: string; style?: PlotStyle }
export interface PlotLine { name: string; style?: PlotStyle; points: { timestamp: number; value: number | null }[] }
export interface PlotRow { line: number | null; lo: number | null; hi: number | null; events: PlotDrawing[]; base: number; positive?: boolean }
export interface PaintPoint { row: PlotRow; x: number; up: boolean }
const supported = new Set(['STICKLINE', 'DRAWTEXT', 'DRAWNUMBER', 'DRAWICON'])
const finite = Number.isFinite
export function plotTimestamp(date: string): number {
  return Date.parse((date.length === 7 ? date + '-01' : date) + 'T00:00:00Z')
}
/** Project a completed evaluation, not its inputs. Drawing indices belong to the uncut history. */
export function projectPlot(result: FormulaResult, timestamps: number[], limit: number) {
  const first = Math.max(0, timestamps.length - limit)
  const outputs = result.outputs.map(o => ({
    name: o.name, ...(o.style ? { style: o.style } : {}),
    data: Array.from(o.data.slice(first), n => finite(n) ? n : null)
  }))
  const drawings: PlotDrawing[] = [], warnings = new Set<string>()
  const missing = new Map<string, number>()
  for (const e of result.drawings ?? []) {
    if (!supported.has(e.function)) { warnings.add(`暂未绘制 ${e.function} 图元`); continue }
    if (e.barIndex < first || e.barIndex >= timestamps.length || e.style?.hidden) continue
    if (!Object.values(e.values).every(finite)) { missing.set(e.function, (missing.get(e.function) ?? 0) + 1); continue }
    if (e.function === 'STICKLINE' && ![-1, 0, 1].includes(e.values.empty)) { warnings.add('STICKLINE 暂只绘制 EMPTY=0、1、-1'); continue }
    if (e.function === 'DRAWICON' && ![1, 2].includes(e.values.value)) { warnings.add('DRAWICON 暂只绘制 1、2 号方向标记'); continue }
    drawings.push({
      function: e.function, timestamp: timestamps[e.barIndex], values: e.values,
      ...(e.text === undefined ? {} : { text: e.text }), ...(e.style ? { style: e.style } : {}),
    })
  }
  for (const [name, n] of missing) warnings.add(`${name}：${n} 个图元的坐标或数值未就绪，未绘制`)
  return { outputs, drawings, warnings: [...warnings] }
}

const palette = ['#f5c343', '#54b8cc', '#c793e0', '#ef8a62', '#7bc96f', '#e06c9f']
export function plotColor(style: PlotStyle | undefined, index: number): string {
  return formulaColor(style?.color ?? '') ?? palette[index % palette.length]
}
const isStick = (s?: PlotStyle) => ['volstick', 'colorstick', 'stick'].includes(s?.drawMethod ?? '')
/** Only lo/hi drive chart axes. line is always kept for the cursor legend, even for NODRAW. */
export function buildPlotRows(line: PlotLine, events: readonly PlotDrawing[], mirror: number | null) {
  const rows = new Map<number, PlotRow>()
  const project = (p: number) => mirror === null ? p : 2 * mirror - p
  const empty = (): PlotRow => ({ line: null, lo: null, hi: null, base: project(0), events: [] })
  function include(r: PlotRow, p: number) { r.lo = r.lo === null ? p : Math.min(r.lo, p); r.hi = r.hi === null ? p : Math.max(r.hi, p) }
  for (const point of line.points) {
    const row = empty(); rows.set(point.timestamp, row)
    if (point.value === null || !finite(point.value)) continue
    row.positive = point.value >= 0
    row.line = line.style?.hidden ? point.value : project(point.value)
    if (!line.style?.hidden) { include(row, row.line); if (isStick(line.style)) include(row, row.base) }
  }
  for (const event of events) {
    const row = rows.get(event.timestamp) ?? empty(); rows.set(event.timestamp, row)
    const values = { ...event.values }
    for (const key of (event.function === 'STICKLINE' ? ['price1', 'price2'] : ['price'])) { values[key] = project(values[key]); include(row, values[key]) }
    row.events.push({ ...event, values })
  }
  return rows
}

const upColor = '#ee5555', downColor = '#20ae9b'
/** The editor and mounted indicators use the same painter. Only pixel transforms differ. */
export function paintFormulaRows(ctx: CanvasRenderingContext2D, points: readonly PaintPoint[], y: (value: number) => number, space: number, style: PlotStyle | undefined, index: number) {
  const color = plotColor(style, index)
  const stick = (x: number, a: number, b: number, w: number, hollow: number, c: string) => {
    const top = Math.min(a, b), h = Math.max(1, Math.abs(b - a)), width = Math.max(1, w)
    ctx.fillStyle = ctx.strokeStyle = c; ctx.lineWidth = 1; ctx.setLineDash(hollow === -1 ? [2, 2] : [])
    if (hollow === 0) ctx.fillRect(Math.round(x - width / 2), top, Math.max(1, Math.round(width)), h); else ctx.strokeRect(x - width / 2, top, width, h)
  }
  ctx.save()
  try {
    if (!style?.hidden && isStick(style)) {
      for (const { row, x, up } of points) if (row.line !== null) {
        const c = style?.drawMethod === 'volstick' ? (up ? upColor : downColor) : style?.drawMethod === 'colorstick' ? (row.positive ? upColor : downColor) : color
        stick(x, y(row.base), y(row.line), style?.drawMethod === 'volstick' ? space * .7 : style?.size ?? 1, 0, c)
      }
    } else if (!style?.hidden) {
      ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = style?.size ?? style?.lineWidth ?? 1.5
      ctx.setLineDash(style?.lineStyle === 'dotted' ? [2, 3] : [])
      let connected = false
      for (const { row, x } of points) {
        if (row.line === null) { connected = false; continue }
        if (connected) ctx.lineTo(x, y(row.line)); else ctx.moveTo(x, y(row.line))
        connected = true
      }
      ctx.stroke()
    }
    ctx.font = '12px sans-serif'; ctx.textBaseline = 'bottom'; ctx.textAlign = 'center'
    for (const { row, x } of points) for (const e of row.events) {
      const v = e.values, c = e.style?.color ? plotColor(e.style, index) : color
      if (e.function === 'STICKLINE') { stick(x, y(v.price1), y(v.price2), space * Math.max(0, v.width) / 4, v.empty, c); continue }
      ctx.fillStyle = c; const py = y(v.price)
      if (e.function === 'DRAWTEXT') ctx.fillText(e.text ?? '', x, py)
      if (e.function === 'DRAWNUMBER') ctx.fillText(v.value.toFixed(Math.max(0, Math.min(12, Math.trunc(v.decimals ?? 2)))), x, py)
      if (e.function === 'DRAWICON') {
        const dir = v.value === 1 ? 1 : -1; ctx.fillStyle = e.style?.color ? c : dir === 1 ? upColor : downColor
        ctx.beginPath(); ctx.moveTo(x, py); ctx.lineTo(x - 4, py + dir * 7); ctx.lineTo(x + 4, py + dir * 7); ctx.closePath(); ctx.fill()
      }
    }
  } finally { ctx.restore() }
}
/** A drawing-only formula is valid. Keep a pane even when it has no named numerical output. */
export function plotLayers(lines: PlotLine[], drawings: PlotDrawing[]) {
  const layers = lines.length ? lines : drawings.length ? [{ name: '', points: [] }] : []
  return layers.map((line, index) => ({ line, index, drawings: index === layers.length - 1 ? drawings : [] }))
}
