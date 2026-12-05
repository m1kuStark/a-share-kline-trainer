export type PaneHeightRequest = { id: string; height: number; minHeight: number }
/** Normal panes only. Preserve all panes; scale effective minima only when they cannot fit. */
export function allocateSubPaneHeights(availableHeight: number, mainReserve: number, panes: readonly PaneHeightRequest[]): PaneHeightRequest[] {
  const available = Math.max(0, availableHeight)
  const minimum = panes.reduce((sum, pane) => sum + pane.minHeight, 0)
  const minimumScale = Math.min(1, available / Math.max(1, mainReserve + minimum))
  const budget = Math.max(0, available - mainReserve * minimumScale)
  const requested = panes.map(pane => Math.max(pane.minHeight, pane.height))
  const total = requested.reduce((sum, height) => sum + height, 0)
  if (total <= budget) return panes.map((pane, index) => ({ ...pane, height: requested[index]! }))
  if (minimumScale < 1) return panes.map(pane => ({ id: pane.id, height: pane.minHeight * minimumScale, minHeight: pane.minHeight * minimumScale }))
  const fraction = (budget - minimum) / (total - minimum)
  return panes.map((pane, index) => ({ ...pane, height: pane.minHeight + (requested[index]! - pane.minHeight) * fraction }))
}

export type PaneResizeGeometry = { width: number; height: number; paneIds: readonly string[] }
/** A drag may update preferences only in the same host geometry and ordered pane topology. */
export function paneResizeGeometryMatches(start: PaneResizeGeometry, current: PaneResizeGeometry | null): boolean {
  return current !== null && start.width === current.width && start.height === current.height
    && start.paneIds.length === current.paneIds.length
    && start.paneIds.every((id, index) => id === current.paneIds[index])
}

/** 窗格切换按钮几何（与 KlineChart.vue 的 .pane-selector* 样式同源）：左偏 6px、最宽 136px（border-box）。 */
export const PANE_SELECTOR_BUTTON_LEFT = 6
export const PANE_SELECTOR_BUTTON_MAX_WIDTH = 136
/** 按钮右缘与图例标题起点之间的最小间隙。 */
export const PANE_SELECTOR_LEGEND_GAP = 8
/** klinecharts 10.0.3 indicator tooltip 图例标题的库内左边距（实测：offsetLeft 112 → 文字 x=120）。 */
export const INDICATOR_LEGEND_TEXT_MARGIN = 8
/** 让内置图例避开窗格切换按钮所需的 offsetLeft；默认按 CSS 最宽按钮取。 */
export function paneSelectorLegendOffset(buttonWidth: number = PANE_SELECTOR_BUTTON_MAX_WIDTH): number {
  return PANE_SELECTOR_BUTTON_LEFT + buttonWidth + PANE_SELECTOR_LEGEND_GAP - INDICATOR_LEGEND_TEXT_MARGIN
}
