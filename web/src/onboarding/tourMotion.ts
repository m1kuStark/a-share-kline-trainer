import { ref } from 'vue'
import { readTourMotion, writeTourMotion, type StorageLike } from './onboardingState'

export function tourStorage(): StorageLike | null {
  try { return window.localStorage } catch { return null }
}
export const tourMotion = ref(readTourMotion(tourStorage()))
export function setTourMotion(enabled: boolean): void {
  tourMotion.value = enabled
  writeTourMotion(tourStorage(), enabled)
}
