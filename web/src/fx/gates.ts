export interface FxGateState { enabled: boolean; panelOpen: boolean }

export function fxGateAllows(state: FxGateState): boolean {
  return state.enabled && !state.panelOpen
}
