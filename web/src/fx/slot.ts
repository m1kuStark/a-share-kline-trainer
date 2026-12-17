export interface FxAnchor { readonly pane: Element; readonly anchor: string }
export function sameAnchor(a: FxAnchor | null, b: FxAnchor | null): boolean {
  return !!a && !!b && a.pane === b.pane && a.anchor === b.anchor
}

export interface FxRun { frame?: number; remove?: () => void }
export interface FxSlot {
  begin(): FxRun | null
  owns(run: FxRun): boolean
  cancel(): void
  frame(run: FxRun, task: () => void): void
  readonly busy: boolean
  readonly playing: boolean
}

export function createFxSlot(): FxSlot {
  let active: FxRun | null = null
  const owns = (run: FxRun) => active === run
  return {
    begin() {
      if (active) return null
      active = {}
      return active
    },
    owns,
    cancel() {
      const run = active; active = null
      if (run?.frame !== undefined) cancelAnimationFrame(run.frame)
      run?.remove?.()
    },
    frame(run, task) {
      run.frame = requestAnimationFrame(() => { if (owns(run)) task() })
    },
    get busy() { return active !== null },
    get playing() { return !!active?.remove },
  }
}
