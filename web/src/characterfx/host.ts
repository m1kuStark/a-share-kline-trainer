import { createFxSlot, documentFxClock, type FxClock, type FxManifestEntry } from '../fx'

export interface CharacterFxStage { mount(): HTMLElement | null; rect(): { left: number; top: number; width: number; height: number } | null }
export interface CharacterFxRunContext { clock: FxClock; finish(): void }
export interface CharacterFxEffect<Payload> {
  readonly manifest: FxManifestEntry
  play(stage: CharacterFxStage, payload: Payload, context: CharacterFxRunContext): (() => void) | null
}
export interface CharacterFxHost<Payload> {
  readonly manifest: FxManifestEntry
  start(payload: Payload): void
  cancel(): void
  readonly busy: boolean
  readonly playing: boolean
}

/** A busy start cancels the old run and starts the new one; no queue. */
export function createCharacterFxHost<Payload>(effect: CharacterFxEffect<Payload>, getStage: () => CharacterFxStage | null): CharacterFxHost<Payload> {
  const slot = createFxSlot()
  function start(payload: Payload): void {
    const stage = getStage(), mount = stage?.mount()
    if (!stage || !mount) return
    if (slot.busy) slot.cancel()
    const run = slot.begin()
    if (!run) return
    const boundStage: CharacterFxStage = { mount: () => mount, rect: () => stage.rect() }
    const remove = effect.play(boundStage, payload, {
      clock: documentFxClock(mount.ownerDocument),
      finish: () => { if (slot.owns(run)) slot.cancel() },
    })
    if (remove) run.remove = remove; else slot.cancel()
  }
  return { manifest: effect.manifest, start, cancel: slot.cancel, get busy() { return slot.busy }, get playing() { return slot.playing } }
}
