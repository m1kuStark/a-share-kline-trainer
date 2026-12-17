import { describe, expect, it } from 'vitest'
import { A_SEGMENT_STEPS, B_SEGMENT_STEPS, TOUR_STEPS, TOUR_TOTAL, firstPendingIndex, pendingStepIds, tourStepById, tourStepByIndex, type TourStepId } from '../../web/src/onboarding/tourSteps'
import { ONBOARDING_HINTS_KEY, ONBOARDING_PROGRESS_KEY, ONBOARDING_SEEN_KEY, TOUR_MOTION_KEY, beginTrainingTour, defersWhatsNew, isOnboardingEligible, isTourComplete, isVeteranUser, markTourSkipped, markTourStepDone, readAnyTourProgress, readOnboardingSeen, readTourMotion, readTourProgress, readTrainingHints, resolveFirstStepIndex, trainingKeyOf, writeOnboardingSeen, writeTourMotion, writeTourProgress, writeTrainingHints, type OnboardingEligibility, type StorageLike, type TourProgress } from '../../web/src/onboarding/onboardingState'

const ids: TourStepId[] = ['tdx-connect', 'launcher-form', 'training-advance', 'training-trade', 'training-draw', 'training-end']
const eligible: OnboardingEligibility = { seen: false, historyTotal: 0, recordingCount: 0, migrationOpen: false, migrationCompleted: false, trainingRunning: false, inLauncher: true, modalOpen: false, envReady: true, windowFocused: true }
const empty: TourProgress = { trainingKey: '1.first', done: [], skipped: false }
function memory(): StorageLike {
  const data = new Map<string, string>()
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) } }
}

describe('six training steps and launch arbitration', () => {
  it('uses stable identities, copy and segment boundaries', () => {
    expect(TOUR_TOTAL).toBe(6)
    expect(TOUR_STEPS.map(s => s.id)).toEqual(ids)
    expect(A_SEGMENT_STEPS.map(s => s.id)).toEqual(ids.slice(0, 2))
    expect(B_SEGMENT_STEPS.map(s => s.id)).toEqual(ids.slice(2))
    TOUR_STEPS.forEach((s, i) => {
      expect(tourStepByIndex(i + 1)).toBe(s); expect(tourStepById(s.id)).toBe(s)
      expect(s.title.trim() && s.body.trim() && s.primaryLabel.trim()).toBeTruthy()
      expect(s.skipLabel).toBe(i < 2 ? '跳过引导' : null)
    })
    expect(tourStepByIndex(7)).toBeNull()
  })
  it('finds the first pending step independent of completion order', () => {
    expect(firstPendingIndex([])).toBe(1)
    expect(firstPendingIndex(['training-trade', 'tdx-connect'])).toBe(2)
    expect(pendingStepIds(ids.slice(1))).toEqual(['tdx-connect']); expect(firstPendingIndex(ids)).toBeNull()
  })
  it.each([{ historyTotal: 1 }, { recordingCount: 1 }, { migrationCompleted: true }])('silently excludes veterans: %o', change => {
    expect(isVeteranUser({ ...eligible, ...change })).toBe(true)
    expect(isOnboardingEligible({ ...eligible, ...change })).toBe(false)
  })
  it('allows only the confirmed fresh launcher', () => {
    expect(isVeteranUser(eligible)).toBe(false); expect(isOnboardingEligible(eligible)).toBe(true)
  })
  it.each([{ seen: true }, { migrationOpen: true }, { trainingRunning: true }, { inLauncher: false }, { modalOpen: true }, { envReady: false }, { windowFocused: false }, { historyTotal: null }, { recordingCount: null }])('waits for %o', change => {
    expect(isOnboardingEligible({ ...eligible, ...change })).toBe(false)
  })
  it('skips a connected source, defers updates, and keys by creation time', () => {
    expect([resolveFirstStepIndex(false), resolveFirstStepIndex(true)]).toEqual([1, 2])
    expect([false, true].map(onboardingPending => defersWhatsNew({ onboardingPending }))).toEqual([false, true])
    expect(trainingKeyOf({ id: 7, createdAt: 'first' })).toBe('7.first')
  })
})

describe('local progress and first-session boundary', () => {
  it('records actual order immutably and never confuses skipping with completion', () => {
    const progress = markTourStepDone(markTourStepDone(empty, 'training-trade'), 'training-advance')
    expect(progress.done).toEqual(['training-trade', 'training-advance']); expect(empty.done).toEqual([])
    expect(markTourStepDone(progress, 'training-trade')).toEqual(progress)
    expect(isTourComplete(markTourSkipped(progress))).toBe(false)
    expect(isTourComplete(markTourSkipped({ ...progress, done: ids }))).toBe(true)
  })
  it('stores the agreed keys and defaults without depending on writable storage', () => {
    const s = memory()
    expect([ONBOARDING_SEEN_KEY, ONBOARDING_HINTS_KEY, ONBOARDING_PROGRESS_KEY, TOUR_MOTION_KEY]).toEqual(['trainer.onboarding.seen', 'trainer.onboarding.trainingHints', 'trainer.onboarding.progress', 'trainer_tour_motion'])
    expect(readOnboardingSeen(s)).toBe(false); writeOnboardingSeen(s); expect(readOnboardingSeen(s)).toBe(true)
    expect(readTrainingHints(s)).toBe('done'); writeTrainingHints(s, 'pending'); expect(readTrainingHints(s)).toBe('pending')
    expect(readTourMotion(s)).toBe(true); writeTourMotion(s, false); expect(readTourMotion(s)).toBe(false)
    s.setItem(TOUR_MOTION_KEY, 'bad'); expect(readTourMotion(s)).toBe(true)
    const broken = { getItem() { throw Error() }, setItem() { throw Error() } }
    writeTourProgress(broken, empty); writeOnboardingSeen(broken); writeTourMotion(broken, false); writeTrainingHints(broken, 'pending')
    expect(readAnyTourProgress(broken)).toBeNull(); expect(readTourMotion(broken)).toBe(true); expect(readTrainingHints(null)).toBe('done')
  })
  it('rejects broken records and discards unknown ids from otherwise valid progress', () => {
    const s = memory()
    for (const raw of ['{', '{}', 'null', JSON.stringify({ trainingKey: 'x', done: [] })]) {
      s.setItem(ONBOARDING_PROGRESS_KEY, raw); expect(readAnyTourProgress(s)).toBeNull()
    }
    s.setItem(ONBOARDING_PROGRESS_KEY, JSON.stringify({ ...empty, done: ['future', 'training-draw', 'training-draw'] }))
    expect(readTourProgress(s, empty.trainingKey)?.done).toEqual(['training-draw']); expect(readTourProgress(s, '2.next')).toBeNull()
  })
  it('hands off at step three, restores the same running training, and never adopts a second one', () => {
    const s = memory(); expect(beginTrainingTour(s, '1.first', true)).toBeNull()
    writeTrainingHints(s, 'pending'); const first = beginTrainingTour(s, '1.first', true)!
    expect(firstPendingIndex(first.done)).toBe(3)
    const traded = markTourStepDone(first, 'training-trade'); writeTourProgress(s, traded)
    expect(beginTrainingTour(s, '1.first', true)).toEqual(traded)
    expect(beginTrainingTour(s, '2.next', true)).toBeNull(); expect(readTrainingHints(s)).toBe('done')
    expect(readAnyTourProgress(s)).toEqual(traded)
  })
  it('retires the legacy replay step without losing completed training actions', () => {
    const s = memory()
    s.setItem(ONBOARDING_PROGRESS_KEY, JSON.stringify({ ...empty, done: [...ids, 'replay-play'] }))
    writeTrainingHints(s, 'pending')
    expect(readAnyTourProgress(s)?.done).toEqual(ids)
    expect(isTourComplete(readAnyTourProgress(s)!)).toBe(true)
    expect(beginTrainingTour(s, empty.trainingKey, true)).toBeNull()
    expect(readTrainingHints(s)).toBe('done')
    expect(firstPendingIndex(ids.slice(0, 5))).toBe(6)
  })
})
