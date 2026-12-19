import { allocateSubPaneHeights, type PaneHeightRequest } from './chartPaneLayout'

/** Only the subchart-only view expands beyond the preferred sizes. Never write these back. */
export function fitSubcharts(available: number, panes: readonly PaneHeightRequest[], mainReserve = 0): PaneHeightRequest[] {
  if (mainReserve > 0) return allocateSubPaneHeights(available, mainReserve, panes)
  const total = panes.reduce((sum, pane) => sum + pane.height, 0)
  if (total > 0 && available > total) {
    return panes.map(pane => ({ ...pane, height: available * pane.height / total }))
  }
  return allocateSubPaneHeights(available, 0, panes)
}
