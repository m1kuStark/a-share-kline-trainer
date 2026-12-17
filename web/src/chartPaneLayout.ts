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
/** 指标切换菜单的视口钳制（V14-PANE-01：用户 2026-12-06 反馈的越界与显示不全）。 */
export const PANE_MENU_WIDTH = 248
export const PANE_MENU_MAX_HEIGHT = 340
/** 菜单与视口边缘保留的最小间隙。 */
export const PANE_MENU_VIEWPORT_MARGIN = 8
/** 菜单与锚点按钮之间的间隙。 */
export const PANE_MENU_ANCHOR_GAP = 4
/** 菜单的最小可用高度：两侧都放不下时按空间较大的一侧压缩，高度不够时菜单内部滚动。 */
export const PANE_MENU_MIN_HEIGHT = 96

export type PaneMenuViewport = { width: number; height: number }
export type PaneMenuAnchorRect = { left: number; top: number; right: number; bottom: number }
export type PaneMenuSize = { width: number; height: number; maxHeight: number }
/** 钳制结果：width 必须随盒宽一起落地（写进菜单 style），否则「算出来的收窄宽度」永远进不了盒子。 */
export type PaneMenuPlacement = { left: number; top: number; width: number; maxHeight: number; flipped: boolean }
/** 钳制选项：clearLeft 是可选的水平净空（菜单左缘不得小于该值），缺省时行为与净空前逐字相同。 */
export type PaneMenuClampOptions = { margin?: number; gap?: number; minHeight?: number; align?: 'left' | 'right'; clearLeft?: number }

/**
 * 把展开的指标切换菜单钳制在视口内：优先放在锚点按钮下方，放不下则翻到上方；
 * 两侧都不够时取空间较大的一侧并压缩高度（菜单内部滚动，越界段不再是滚不到的死区）。
 * 返回的 width 是按视口收窄后的盒宽（min(自然宽, 视口宽 - 两档边距)），调用方必须把它写进
 * 菜单的行内样式：只算不落地的话，盒子仍按样式表的固定宽度渲染，窄视口下右缘照样越界。
 */
export function clampPaneMenuToViewport(
  viewport: PaneMenuViewport,
  anchor: PaneMenuAnchorRect,
  size: PaneMenuSize,
  options: PaneMenuClampOptions = {},
): PaneMenuPlacement {
  const margin = Math.max(0, options.margin ?? PANE_MENU_VIEWPORT_MARGIN)
  const gap = Math.max(0, options.gap ?? PANE_MENU_ANCHOR_GAP)
  const minHeight = Math.max(0, options.minHeight ?? PANE_MENU_MIN_HEIGHT)
  const align = options.align ?? 'left'
  const viewportWidth = Math.max(0, viewport.width)
  const viewportHeight = Math.max(0, viewport.height)
  const width = Math.max(0, Math.min(size.width, viewportWidth - margin * 2))
  const wanted = Math.max(0, Math.min(size.height, size.maxHeight))
  const belowTop = anchor.bottom + gap
  const belowSpace = Math.max(0, viewportHeight - margin - belowTop)
  const aboveSpace = Math.max(0, anchor.top - gap - margin)
  const roomy = Math.min(wanted, minHeight)
  let flipped = false
  let top = belowTop
  let maxHeight = wanted
  if (belowSpace >= roomy) {
    top = belowTop
    maxHeight = Math.min(wanted, belowSpace)
  } else if (aboveSpace >= roomy) {
    flipped = true
    maxHeight = Math.min(wanted, aboveSpace)
    top = anchor.top - gap - maxHeight
  } else if (aboveSpace > belowSpace) {
    flipped = true
    top = anchor.top - gap - aboveSpace
    maxHeight = aboveSpace
  } else {
    top = belowTop
    maxHeight = belowSpace
  }
  // 兜底：任何输入下菜单盒都落在视口内（top + maxHeight ≤ 视口下缘）。
  const safeTop = Math.min(Math.max(margin, top), Math.max(margin, viewportHeight - margin))
  maxHeight = Math.max(0, Math.min(maxHeight, viewportHeight - margin - safeTop))
  const maxLeft = Math.max(margin, viewportWidth - margin - width)
  // 水平净空（可选）：菜单左缘不得小于 clearLeft（调用方量出的窗格切换按钮实测最大右缘 + 锚点间隙）。
  // 只作用于左对齐菜单（『＋副图』菜单右对齐，不套净空）；视口放不下时由 maxLeft 钳制优先，菜单不越界。
  const clearance = align === 'right' ? undefined
    : (typeof options.clearLeft === 'number' && Number.isFinite(options.clearLeft) ? options.clearLeft : undefined)
  const preferredLeft = align === 'right' ? anchor.right - width : Math.max(anchor.left, clearance ?? anchor.left)
  const left = Math.min(Math.max(margin, preferredLeft), maxLeft)
  return { left, top: safeTop, width, maxHeight, flipped }
}
