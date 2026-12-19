import type { Bar, TrainingSnapshot, TrainingBarsPayload } from './api'
import type { ChartCapture } from './recording/types'
import { adoptDrawings } from './drawingPriceBasis'

export function orderChanged(before: TrainingSnapshot, after: TrainingSnapshot): boolean {
  return before.trades.length !== after.trades.length ||
    before.orders.some(o => o.status === 'pending' && after.orders.find(n => n.id === o.id)?.status !== 'pending')
}

// The display remains on its last coherent frame. The recorder must instead see
// each committed phase, with that day's adjusted prices, holdings and drawings.
export function weekCheckpoint(chart: ChartCapture, daily: TrainingBarsPayload): ChartCapture {
  const { bars, drawingPriceBasis: basis } = daily
  const stamp = (day: string) => Date.parse(day + 'T00:00:00Z')
  return {
    timeframe: '1D', bars,
    drawings: basis ? adoptDrawings(chart.drawings, basis) : chart.drawings,
    costPrice: daily.chartCostPrice ?? daily.account.costPrice,
    view: {
      fromTimestamp: bars.length ? stamp(bars[Math.max(0, bars.length - 150)].date) : null,
      toTimestamp: bars.length ? stamp(bars[bars.length - 1].date) : null,
      barSpace: 6, paneHeights: {},
    },
  }
}

// Validate the last weekly bucket against the same cut of daily data. Both
// labels move together in time-hidden training; never unshift or compute Monday.
export function matchesWeekTail(week: Bar | undefined, daily: readonly Bar[]): boolean {
  if (!week || !daily.length) return false
  const days = daily.slice(-7).filter(bar => bar.date >= week.date)
  const first = days[0], last = days.at(-1)
  if (!first || !last || (week.periodEndDate && week.periodEndDate !== last.date)) return false
  return week.open === first.open && week.close === last.close &&
    week.high === Math.max(...days.map(bar => bar.high)) && week.low === Math.min(...days.map(bar => bar.low)) &&
    week.volume === days.reduce((sum, bar) => sum + bar.volume, 0) &&
    week.amount === days.reduce((sum, bar) => sum + bar.amount, 0)
}
