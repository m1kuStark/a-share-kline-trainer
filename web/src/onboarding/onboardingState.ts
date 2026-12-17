import { A_SEGMENT_STEPS, firstPendingIndex, tourStepById, type TourStepId } from './tourSteps'

export const ONBOARDING_SEEN_KEY = 'trainer.onboarding.seen'
export const ONBOARDING_HINTS_KEY = 'trainer.onboarding.trainingHints'
export const ONBOARDING_PROGRESS_KEY = 'trainer.onboarding.progress'
export const TOUR_MOTION_KEY = 'trainer_tour_motion'
export type OnboardingHints = 'pending' | 'done'
export type StorageLike = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>
type Store = StorageLike | null | undefined
export interface TourProgress { trainingKey: string; done: TourStepId[]; skipped: boolean }
export interface OnboardingEligibility {
  seen: boolean; historyTotal: number | null; recordingCount: number | null; migrationOpen: boolean
  migrationCompleted: boolean; trainingRunning: boolean; inLauncher: boolean; modalOpen: boolean; envReady: boolean; windowFocused: boolean
}
export function isVeteranUser({ historyTotal, recordingCount, migrationCompleted }: Pick<OnboardingEligibility, 'historyTotal' | 'recordingCount' | 'migrationCompleted'>): boolean {
  return (historyTotal ?? 0) > 0 || (recordingCount ?? 0) > 0 || migrationCompleted
}
export function isOnboardingEligible(input: OnboardingEligibility): boolean {
  return !input.seen && input.historyTotal !== null && input.recordingCount !== null && !isVeteranUser(input) && !input.migrationOpen &&
    !input.trainingRunning && input.inLauncher && !input.modalOpen && input.envReady && input.windowFocused
}
function get(s: Store, key: string): string | null { try { return s?.getItem(key) ?? null } catch { return null } }
function put(s: Store, key: string, value: string): void { try { s?.setItem(key, value) } catch { /* Optional local preference. */ } }
export function readOnboardingSeen(s: Store): boolean { return get(s, ONBOARDING_SEEN_KEY) === '1' }
export function writeOnboardingSeen(s: Store): void { put(s, ONBOARDING_SEEN_KEY, '1') }
export function readTrainingHints(s: Store): OnboardingHints { return get(s, ONBOARDING_HINTS_KEY) === 'pending' ? 'pending' : 'done' }
export function writeTrainingHints(s: Store, value: OnboardingHints): void { put(s, ONBOARDING_HINTS_KEY, value) }
export function readTourMotion(s: Store): boolean { return get(s, TOUR_MOTION_KEY) !== '0' }
export function writeTourMotion(s: Store, enabled: boolean): void { put(s, TOUR_MOTION_KEY, enabled ? '1' : '0') }
export function readAnyTourProgress(s: Store): TourProgress | null {
  try {
    const p = JSON.parse(get(s, ONBOARDING_PROGRESS_KEY) ?? 'null')
    if (!p || typeof p.trainingKey !== 'string' || !p.trainingKey || !Array.isArray(p.done) || typeof p.skipped !== 'boolean') return null
    const done = (p.done as unknown[]).filter((id): id is TourStepId => typeof id === 'string' && tourStepById(id as TourStepId) !== null)
    if (p.done.length && !done.length) return null
    return { trainingKey: p.trainingKey, done: [...new Set(done)], skipped: p.skipped }
  } catch { return null }
}
export function readTourProgress(s: Store, trainingKey: string): TourProgress | null {
  const p = readAnyTourProgress(s)
  return p?.trainingKey === trainingKey ? p : null
}
export function writeTourProgress(s: Store, p: TourProgress): void { put(s, ONBOARDING_PROGRESS_KEY, JSON.stringify(p)) }
export function markTourStepDone(p: TourProgress, id: TourStepId): TourProgress {
  return { ...p, done: p.done.includes(id) ? [...p.done] : [...p.done, id] }
}
export function markTourSkipped(p: TourProgress): TourProgress { return { ...p, skipped: true } }
export function isTourComplete(p: TourProgress): boolean { return firstPendingIndex(p.done) === null }
export function trainingKeyOf(t: { id: number | string; createdAt: string }): string { return `${t.id}.${t.createdAt}` }
export function resolveFirstStepIndex(connected: boolean): 1 | 2 { return connected ? 2 : 1 }
export function defersWhatsNew(input: { onboardingPending: boolean }): boolean { return input.onboardingPending }

/** A pending handoff is consumed by one running training, never by visiting an old report. */
export function beginTrainingTour(s: Store, key: string, running: boolean): TourProgress | null {
  if (readTrainingHints(s) !== 'pending') return null
  const saved = readAnyTourProgress(s)
  if (!running || (saved && (saved.trainingKey !== key || saved.skipped || isTourComplete(saved)))) {
    writeTrainingHints(s, 'done'); return null
  }
  if (saved) return saved
  const initial: TourProgress = { trainingKey: key, done: [], skipped: false }
  const handedOff = A_SEGMENT_STEPS.reduce((p, step) => markTourStepDone(p, step.id), initial)
  writeTourProgress(s, handedOff)
  return handedOff
}
