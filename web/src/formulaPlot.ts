import { formulaColor } from './formula-engine/colors'
import type { FormulaResult } from './formula-engine/types/FormulaResult'

export interface PlotStyle { color?: string; size?: number; lineWidth?: number; lineStyle?: string; drawMethod?: string; hidden?: boolean }
export interface PlotDrawing { function: string; timestamp: number; values: Record<string, number>; text?: string; style?: PlotStyle }
export interface PlotLine { name: string; style?: PlotStyle; points: { timestamp: number; value: number | null }[] }
export interface PlotRow { line: number | null; lo: number | null; hi: number | null; events: PlotDrawing[]; base: number; positive?: boolean }
export interface PaintPoint { row: PlotRow; x: number; up: boolean }
const supported = new Set(['STICKLINE', 'DRAWTEXT', 'DRAWNUMBER', 'DRAWICON', 'DRAWTEXT_FIX', 'DRAWNUMBER_FIX'])
const finite = Number.isFinite
export function plotTimestamp(date: string): number {
  return Date.parse((date.length === 7 ? date + '-01' : date) + 'T00:00:00Z')
}
/** 图元文字的绘制口径（V14-PREVIEW-03）：DRAWTEXT/DRAWNUMBER 共用同一字体与行高。 */
export const PLOT_LABEL_FONT = '12px sans-serif'
export const PLOT_LABEL_HEIGHT = 12

// ===== V14-FORMULA-04：固定位置绘图（DRAWTEXT_FIX / DRAWNUMBER_FIX）=====
// 官方口径：X、Y 为书写点在当前指标窗口内相对左上角的百分比（0~1），TYPE 0 左对齐、1 右对齐；
// 文字含 & 折行，最多 250 字符。按价格定位的既有绘图函数语义一字未改。

/** 固定位置绘图函数（大小写不敏感判定）。 */
export const FIXED_DRAW_FUNCTIONS: ReadonlySet<string> = new Set(['DRAWTEXT_FIX', 'DRAWNUMBER_FIX'])
export function isFixedDrawFunction(name: string): boolean {
  return FIXED_DRAW_FUNCTIONS.has(name.toUpperCase())
}

/** 官方上限：固定位置文字最多显示 250 个字符。 */
export const FIXED_TEXT_MAX_LENGTH = 250
/** 定点数字的显示小数位：固定读数沿用两位；不受逐柱数字的整数格式影响。 */
export const FIXED_NUMBER_DIGITS = 2

/** 当前指标窗口（窗格绘图区）的矩形；左上角为原点，宽高即百分比的 100%。 */
export interface PlotWindow { left: number; top: number; width: number; height: number }
/** 固定位置文字的对齐口径：TYPE 0 左对齐、1 右对齐。 */
export type FixedAlign = 'left' | 'right'
/** 书写锚点（画布像素）。 */
export interface FixedAnchor { x: number; y: number; align: FixedAlign }

/**
 * 当前指标窗口的矩形（固定位置百分比的参照系）。
 * 取法按优先级：①调用方给出的窗格矩形（独立预览实例）；②否则取画布尺寸并按当前变换的像素比
 * 换算成 CSS 像素（训练页：图表把窗格绘图区画在自己的画布上，画布尺寸即窗格尺寸）。
 */
export function fixedDrawWindow(
  ctx: Pick<CanvasRenderingContext2D, 'canvas' | 'getTransform'> | undefined,
  bounds?: { top: number; bottom: number; left?: number; right?: number },
): PlotWindow | undefined {
  if (bounds && bounds.left !== undefined && bounds.right !== undefined) {
    return { left: bounds.left, top: bounds.top, width: bounds.right - bounds.left, height: bounds.bottom - bounds.top }
  }
  const canvas = ctx?.canvas
  const width = canvas?.width, height = canvas?.height
  if (typeof width !== 'number' || typeof height !== 'number' || !(width > 0) || !(height > 0)) return undefined
  const transform = typeof ctx?.getTransform === 'function' ? ctx.getTransform() : undefined
  const scaleX = transform && Number.isFinite(transform.a) && transform.a > 0 ? transform.a : 1
  const scaleY = transform && Number.isFinite(transform.d) && transform.d > 0 ? transform.d : 1
  return { left: 0, top: 0, width: width / scaleX, height: height / scaleY }
}

/**
 * 书写锚点：窗口左上角为原点，X/Y 为窗口宽高的百分比。
 * 百分比越界、坐标无效或 TYPE 非法时返回 undefined——调用方须给可见告警且不得补画。
 */
export function fixedDrawAnchor(x: number, y: number, type: number, window: PlotWindow): FixedAnchor | undefined {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined
  if (x < 0 || x > 1 || y < 0 || y > 1) return undefined
  if (type !== 0 && type !== 1) return undefined
  return { x: window.left + x * window.width, y: window.top + y * window.height, align: type === 0 ? 'left' : 'right' }
}

/** 官方口径：文字中含有 & 则进行折行；空段不占行。 */
export function fixedTextLines(text: string): string[] {
  return text.split('&').filter(part => part.length > 0)
}

/** 定点数字的显示文本（沿用训练器既有 DRAWNUMBER 的默认小数位）。 */
export function fixedNumberText(value: number): string {
  return value.toFixed(FIXED_NUMBER_DIGITS)
}

/** 一个待绘制的图元文字框（纯数据，不依赖 canvas）。 */
export interface PlotLabelBox {
  text: string
  /** 文字中心的 x（像素；画布按 textAlign=center 对齐） */
  x: number
  /** 文字基线下沿的 y（像素；画布按 textBaseline=bottom 对齐） */
  y: number
  width: number
  height: number
  /** 绘制颜色（可选，避让后原样回填） */
  color?: string
}

export interface PlotLabelPlacement extends PlotLabelBox {
  placedX: number
  placedY: number
  /** 是否被避让挪动过 */
  moved: boolean
  /** 是否被边界裁剪（退化：贴边绘制） */
  clipped: boolean
}

/**
 * 同一根 K 线上的多个文本互相避让，且不越出可视区（V14-PREVIEW-03 的旧排布）。
 * 保留代码与单测：V14-PREVIEW-MERGE-01（用户 2026-12-08 拍板）之后画图不再调用它——
 * 训练页与独立预览都按源码顺序即时绘制（与通达信一致），本函数留作对照与回归而不参与绘制。
 */
export function layoutPlotLabels(
  labels: readonly PlotLabelBox[],
  bounds: { top: number; bottom: number; left?: number; right?: number },
): PlotLabelPlacement[] {
  const groups = new Map<number, PlotLabelBox[]>()
  for (const label of labels) {
    const key = Math.round(label.x)
    const group = groups.get(key)
    if (group) group.push(label)
    else groups.set(key, [label])
  }
  const placed: PlotLabelPlacement[] = []
  for (const group of groups.values()) {
    const ordered = [...group].sort((a, b) => b.y - a.y)
    let limit = bounds.bottom
    for (const label of ordered) {
      const height = Number.isFinite(label.height) ? label.height : 0
      const width = Number.isFinite(label.width) ? label.width : 0
      const rawY = Number.isFinite(label.y) ? label.y : limit
      let placedY = Math.min(rawY, limit)
      const moved = placedY !== rawY
      let clipped = false
      const minY = bounds.top + height
      if (placedY < minY) { placedY = minY; clipped = true }
      if (placedY > bounds.bottom) { placedY = bounds.bottom; clipped = true }
      let placedX = label.x
      if (bounds.left !== undefined && bounds.right !== undefined) {
        placedX = Math.max(bounds.left + width / 2, Math.min(label.x, bounds.right - width / 2))
        if (placedX !== label.x) clipped = true
      }
      placed.push({ ...label, placedX, placedY, moved, clipped })
      limit = placedY - height
    }
  }
  return placed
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
    if (isFixedDrawFunction(e.function)) {
      // 固定位置图元：坐标无效、百分比越界或 TYPE 非法时给可见告警，且不在零轴补画。
      const x = e.values.x, y = e.values.y, type = e.values.type
      if (!finite(x) || !finite(y)) { warnings.add(`${e.function}：坐标未就绪，未绘制`); continue }
      if (x < 0 || x > 1 || y < 0 || y > 1) { warnings.add(`${e.function}：X/Y 须落在 0~1 的窗口百分比内，未绘制`); continue }
      if (type !== 0 && type !== 1) { warnings.add(`${e.function}：TYPE 只支持 0（左对齐）与 1（右对齐），未绘制`); continue }
    }
    if (!Object.values(e.values).every(finite)) { missing.set(e.function, (missing.get(e.function) ?? 0) + 1); continue }
    if (e.function === 'STICKLINE' && ![-1, 0, 1].includes(e.values.empty)) { warnings.add('STICKLINE 暂只绘制 EMPTY=0、1、-1'); continue }
    if (e.function === 'DRAWICON' && ![1, 2].includes(e.values.value)) { warnings.add('DRAWICON 暂只绘制 1、2 号方向标记'); continue }
    let text = e.text
    if (e.function === 'DRAWTEXT_FIX' && text !== undefined && text.length > FIXED_TEXT_MAX_LENGTH) {
      warnings.add(`DRAWTEXT_FIX：文字超过 ${FIXED_TEXT_MAX_LENGTH} 个字符，已截断`)
      text = text.slice(0, FIXED_TEXT_MAX_LENGTH)
    }
    drawings.push({
      function: e.function, timestamp: timestamps[e.barIndex], values: e.values,
      ...(text === undefined ? {} : { text }), ...(e.style ? { style: e.style } : {}),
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
    // 固定位置图元没有价格坐标：不参与纵轴区间，也不做镜像投影。
    if (!isFixedDrawFunction(event.function)) {
      for (const key of (event.function === 'STICKLINE' ? ['price1', 'price2'] : ['price'])) { values[key] = project(values[key]); include(row, values[key]) }
    }
    row.events.push({ ...event, values })
  }
  return rows
}

/**
 * 涨跌色：正负柱和无自带色的方向图标共用红绿；量柱单独使用红青。
 * 导出给图例同源引用（图例不得另写死色值）。
 */
export const PLOT_UP_COLOR = '#ee5555'
export const PLOT_DOWN_COLOR = '#20ae9b'
/** 柱型画法：逐根按涨跌色着色的两种（VOLSTICK 按 K 线开收方向，COLORSTICK 按数值正负）。 */
const VOLUME_COLORS = ['#ff3030', '#54ffff'] as const
const SIGN_COLORS = [PLOT_UP_COLOR, PLOT_DOWN_COLOR] as const
/**
 * 某个数值型输出在画布上实际使用的颜色。
 * 逐根按涨跌色着色的柱体（VOLSTICK/COLORSTICK）画布只用涨跌二色，这里给涨色 + 双色；
 * 其余给该层的线色。参数图例与预览画布下方的旧图例共用本函数，
 * 避免同屏两套图例对同一输出给出互相矛盾的颜色。
 */
export function plotOutputColors(style: PlotStyle | undefined, index: number): { color: string; directionColors: readonly [string, string] | null } {
  const method = style?.drawMethod?.toLowerCase()
  const direction = method === 'volstick' ? VOLUME_COLORS : method === 'colorstick' ? SIGN_COLORS : null
  return { color: direction?.[0] ?? plotColor(style, index), directionColors: direction }
}
interface FixedField { lines: string[]; anchor: FixedAnchor; color: string }

/** A narrow training chart can put successive percentage columns closer than
 * one caption. Keep each source row together; do not move any price anchors. */
function spaceFixedFields(ctx: CanvasRenderingContext2D, fields: Iterable<FixedField>, window: PlotWindow) {
  const rows = new Map<number, FixedField[]>()
  for (const field of fields) {
    if (!field.lines.length) continue
    const y = field.anchor.y
    if (!rows.has(y)) rows.set(y, [])
    rows.get(y)!.push(field)
  }
  let nextY = window.top
  for (const [y, row] of [...rows].sort(([a], [b]) => a - b)) {
    let nextX = window.left
    let top = Math.max(nextY, y)
    for (const { lines, anchor } of row.sort((a, b) => a.anchor.x - b.anchor.x)) {
      const width = Math.max(...lines.map(text => ctx.measureText(text).width))
      const offset = anchor.align === 'right' ? width : 0
      const lastLeft = window.left + window.width - width
      // Do not push a right-aligned field past the price axis. Stagger only
      // when the row itself cannot fit, leaving unrelated rows at their Y.
      if (nextX > lastLeft && nextX > window.left) {
        top = nextY
        nextX = window.left
      }
      anchor.y = top
      anchor.x = Math.max(nextX, Math.min(lastLeft, anchor.x - offset)) + offset
      nextX = anchor.x - offset + width + 2
      nextY = Math.max(nextY, anchor.y + lines.length * PLOT_LABEL_HEIGHT + 2)
    }
  }
}

/** The editor and mounted indicators use the same painter. Only pixel transforms differ. */
export function paintFormulaRows(ctx: CanvasRenderingContext2D, points: readonly PaintPoint[], y: (value: number) => number, space: number, style: PlotStyle | undefined, index: number, bounds?: { top: number; bottom: number; left?: number; right?: number }) {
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
        if (style?.drawMethod === 'volstick') {
          // Align the outline to half-pixels. At high density there is no hollow interior.
          const width = Math.max(1, Math.round(space * .75))
          const a = y(row.base), b = y(row.line)
          if (up && width >= 3 && Math.abs(a - b) >= 2) {
            const top = Math.round(Math.min(a, b)) + .5
            stick(Math.round(x - width / 2) + width / 2, top, top + Math.round(Math.abs(a - b)) - 1, width - 1, 1, VOLUME_COLORS[0])
          } else stick(x, a, b, width, 0, VOLUME_COLORS[up ? 0 : 1])
        } else {
          const c = style?.drawMethod === 'colorstick' ? SIGN_COLORS[row.positive ? 0 : 1] : color
          stick(x, y(row.base), y(row.line), style?.size ?? 1, 0, c)
        }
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
    ctx.font = PLOT_LABEL_FONT; ctx.textBaseline = 'bottom'; ctx.textAlign = 'center'
    // 固定位置图元：锚点由窗口百分比决定，与 K 线价格无关（V14-FORMULA-04）。
    const fixed: Array<{ text: string; x: number; y: number; type: number; color: string }> = []
    for (const { row, x } of points) for (const e of row.events) {
      const v = e.values, c = e.style?.color ? plotColor(e.style, index) : color
      if (isFixedDrawFunction(e.function)) {
        fixed.push({
          text: e.function === 'DRAWTEXT_FIX' ? (e.text ?? '') : fixedNumberText(v.value),
          x: v.x, y: v.y, type: v.type, color: c,
        })
        continue
      }
      if (e.function === 'STICKLINE') { stick(x, y(v.price1), y(v.price2), space * Math.max(0, v.width) / 4, v.empty, c); continue }
      const py = y(v.price)
      if (e.function === 'DRAWTEXT' || e.function === 'DRAWNUMBER') {
        const text = e.function === 'DRAWTEXT' ? (e.text ?? '') : v.value.toFixed(Math.max(0, Math.min(12, Math.trunc(v.decimals ?? (Number.isInteger(v.value) ? 0 : 2)))))
        // 与通达信一致：图元文字按源码顺序即时绘制，不做自动避让
        //（V14-PREVIEW-MERGE-01，用户 2026-12-08 拍板：训练页与独立预览两边都不避让）。
        // 窗格边界仍要往下传：固定位置图元（DRAWTEXT_FIX/DRAWNUMBER_FIX）靠它换算窗格百分比。
        ctx.fillStyle = c
        ctx.fillText(text, x, py)
        continue
      }
      if (e.function === 'DRAWICON') {
        const dir = v.value === 1 ? 1 : -1; ctx.fillStyle = e.style?.color ? c : dir === 1 ? PLOT_UP_COLOR : PLOT_DOWN_COLOR
        ctx.beginPath(); ctx.moveTo(x, py); ctx.lineTo(x - 4, py + dir * 7); ctx.lineTo(x + 4, py + dir * 7); ctx.closePath(); ctx.fill()
      }
    }

    // 固定位置图元（V14-FORMULA-04）：锚点＝窗格绘图区的百分比位置（TYPE 0 左对齐、1 右对齐），
    // 逐行向下排（& 折行）；同一位置只画最后一个可见触发，避免同一处叠字。无效坐标不补画。
    const window = fixedDrawWindow(ctx, bounds)
    if (window && fixed.length) {
      const placed = new Map<string, FixedField>()
      for (const item of fixed) {
        const anchor = fixedDrawAnchor(item.x, item.y, item.type, window)
        if (!anchor) continue
        placed.set(`${item.x}|${item.y}|${item.type}`, { lines: fixedTextLines(item.text), anchor, color: item.color })
      }
      ctx.save()
      try {
        ctx.font = PLOT_LABEL_FONT
        ctx.textBaseline = 'top'
        if (window.top > 0) spaceFixedFields(ctx, placed.values(), window)
        for (const item of placed.values()) {
          ctx.textAlign = item.anchor.align
          ctx.fillStyle = item.color
          item.lines.forEach((line, index) => ctx.fillText(line, item.anchor.x, item.anchor.y + index * PLOT_LABEL_HEIGHT))
        }
      } finally { ctx.restore() }
    }
  } finally { ctx.restore() }
}
/** A drawing-only formula is valid. Keep a pane even when it has no named numerical output. */
export function plotLayers(lines: PlotLine[], drawings: PlotDrawing[]) {
  const layers = lines.length ? lines : drawings.length ? [{ name: '', points: [] }] : []
  return layers.map((line, index) => ({ line, index, drawings: index === layers.length - 1 ? drawings : [] }))
}
