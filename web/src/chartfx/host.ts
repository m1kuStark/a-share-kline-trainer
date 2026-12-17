import { createFxSlot, documentFxClock, sameAnchor, type FxAnchor, type FxClock, type FxManifestEntry } from '../fx'
import type { ChartFxSurface } from './adapter'

export interface ChartFxRunContext { clock: FxClock; finish(): void }
export interface ChartFxEffect<P extends FxAnchor, Payload> {
  readonly manifest: FxManifestEntry
  readonly playOnFirstProjection?: boolean
  onEnd?(): void
  reanchor?(projection: P): boolean
  project(chart: ChartFxSurface, date: string): P | null
  play(chart: ChartFxSurface, projection: P, payload: Payload, context: ChartFxRunContext): (() => void) | null
}
export interface ChartFxHost<Payload> {
  readonly manifest: FxManifestEntry
  start(chart: ChartFxSurface, date: string, payload: Payload): boolean
  cancel(): void
  onResize(): void
  reanchor(): void
  readonly busy: boolean
  readonly playing: boolean
}

export function createChartFxHost<P extends FxAnchor, Payload>(effect: ChartFxEffect<P, Payload>): ChartFxHost<Payload> {
  const slot = createFxSlot()
  let pendingAnchorCheck: (() => boolean) | null = null
  let move: (() => void) | null = null
  function cancel() {
    if (!slot.busy) return
    pendingAnchorCheck = move = null
    slot.cancel()
    effect.onEnd?.()
  }
  function onResize() {
    // 画布重排通知可能晚于首次投影，核验期内只在锚点确实变化时撤层。
    if (slot.playing && !pendingAnchorCheck?.()) cancel()
  }
  function start(chart: ChartFxSurface, date: string, payload: Payload): boolean {
    const run = slot.begin()
    if (!run) { cancel(); return false }
    const play = (projection: P) => {
      const remove = effect.play(chart, projection, payload, {
        clock: documentFxClock(projection.pane.ownerDocument),
        finish: () => { if (slot.owns(run)) cancel() },
      })
      if (remove) run.remove = remove; else cancel()
    }
    queueMicrotask(() => {
      if (!slot.owns(run)) return
      const first = effect.project(chart, date)
      if (effect.playOnFirstProjection) {
        // 遮罩要赶上数据帧。两帧后只核验锚点，漂移就交还真柱，不重播。
        if (!first) { cancel(); return }
        play(first)
        if (!slot.owns(run)) return
        // 仅已确认的推进可以移动旧轨。普通滚动、缩放与无主的布局漂移仍按原规则撤层。
        let anchor = first
        if (effect.reanchor) move = () => {
          if (!slot.owns(run)) return
          const next = effect.project(chart, date)
          if (!next || next.pane !== anchor.pane || !effect.reanchor!(next)) { cancel(); return }
          anchor = next
        }
        const anchored = () => sameAnchor(anchor, effect.project(chart, date))
        pendingAnchorCheck = anchored
        slot.frame(run, () => slot.frame(run, () => {
          pendingAnchorCheck = null
          if (!anchored()) cancel()
        }))
        return
      }
      slot.frame(run, () => slot.frame(run, () => {
        const second = effect.project(chart, date)
        if (!second) { cancel(); return }
        if (sameAnchor(first, second)) { play(second); return }
        // 只许一次重锚：再漂移就直显库内真柱，不在动画期间逐帧读布局。
        slot.frame(run, () => { const third = effect.project(chart, date); if (third && sameAnchor(second, third)) play(third); else cancel() })
      }))
    })
    return true
  }
  function reanchor() { if (move) queueMicrotask(move) }
  return { manifest: effect.manifest, start, cancel, onResize, reanchor, get busy() { return slot.busy }, get playing() { return slot.playing } }
}
