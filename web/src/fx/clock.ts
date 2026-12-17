export interface FxClock { now(): number | null; startAll(animations: readonly Animation[]): void }

export function documentFxClock(doc: Document | null | undefined): FxClock {
  function now(): number | null {
    const time = doc?.timeline?.currentTime
    return typeof time === 'number' && Number.isFinite(time) ? time : null
  }
  return {
    now,
    startAll(animations) {
      const time = now()
      if (time !== null) for (const animation of animations) animation.startTime = time
    },
  }
}
