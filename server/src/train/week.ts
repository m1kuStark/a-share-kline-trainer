import { mondayKey } from '../tdx/kline.js'
import { HttpError } from './http-error.js'
import type { TrainingPhase } from './engine.js'

export interface WeekCursor {
  date: string | null
  phase: TrainingPhase
  blindStep?: string
}
export type WeekStop = 'more' | 'complete' | 'end' | 'gap'

// Only the presence and real calendar date of a following bar matter. No prices,
// target date or number of future sessions go out to the client.
export function weekStopAfter(
  phase: TrainingPhase, day: string, following: string | undefined, plannedEnd: string,
): WeekStop {
  if (phase === 'open') return 'more'
  if (following && following <= plannedEnd) {
    return mondayKey(following) === mondayKey(day) ? 'more' : 'complete'
  }
  // A Friday close is conclusive. An incomplete data tail on e.g. Wednesday
  // is not evidence of a holiday and must not trigger settlement.
  if (following && mondayKey(following) === mondayKey(day)) return 'end'
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay()
  if (weekday === 5) return 'complete'
  return day === plannedEnd ? 'end' : 'gap'
}

export function readWeekCursor(value: unknown): WeekCursor {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const { date, phase, blindStep } = value as Record<string, unknown>
    if (phase === 'open' || phase === 'close') {
      if (date === null && typeof blindStep === 'string' && blindStep) return { date, phase, blindStep }
      if (typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) && blindStep === undefined) return { date, phase }
    }
  }
  throw new HttpError(400, '周推进需要当前训练时点', 'INVALID_INPUT')
}
