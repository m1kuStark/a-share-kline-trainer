import type { AxisRange } from 'klinecharts'
import { plotOutputColors, type PlotLine } from './formulaPlot'

// Default 108px panes can fit two rows for dense formulas. Reserve by output
// count, never by the current values: cursor moves must not move the axis.
export const formulaReadoutHeight = (height: number, outputs: number) =>
  height >= 150 || (height >= 108 && outputs >= 6) ? 36 : 18

// 4px padding on each side; the selector button is 22px high.
export const formulaHeaderBottom = (height: number, outputs = 0) =>
  Math.max(22, formulaReadoutHeight(height, outputs)) + 8

/** Only for normal linear formula sub-panes. Never pad/replace the price axis. */
export function formulaSubRange(input: AxisRange, height: number, outputs = 0): AxisRange {
  if (height <= 0 || input.range <= 0) return input
  // A bottom-aligned 12px label must fit above the maximum even at 52px.
  // Share the remaining height with the baseline rather than clipping the label.
  const top = Math.min(height * .83, formulaHeaderBottom(height, outputs) + 13)
  const bottom = Math.min((height - top) / 3, 9)
  const unit = input.range / (height - top - bottom)
  const from = input.from - unit * bottom, to = input.to + unit * top, range = to - from
  return { from, to, range, realFrom: from, realTo: to, realRange: range, displayFrom: from, displayTo: to, displayRange: range }
}

/** Chart history can be prepended before a formula is recalculated. Match on
 * the displayed bar timestamp, never shift the cursor to a different day. */
export function formulaReadout(line: PlotLine, index: number, bar: { timestamp: number; open: number; close: number } | undefined, mirror: number | null) {
  let lo = 0, hi = line.points.length
  while (lo < hi && bar) {
    const mid = (lo + hi) >>> 1
    if (line.points[mid].timestamp < bar.timestamp) lo = mid + 1
    else hi = mid
  }
  const point = line.points[lo]
  const value = bar && point?.timestamp === bar.timestamp ? point.value : null
  const shown = value !== null && mirror !== null && !line.style?.hidden ? 2 * mirror - value : value
  const { color, directionColors } = plotOutputColors(line.style, index)
  const up = line.style?.drawMethod === 'volstick' ? bar && bar.close >= bar.open : value !== null && value >= 0
  return { name: line.name, text: shown == null ? '—' : shown.toFixed(3), color: directionColors?.[up ? 0 : 1] ?? color }
}
