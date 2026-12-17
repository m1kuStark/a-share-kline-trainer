// 陪伴采样只读 /next 已生效的业务快照帧。advanceHold 仅供界面保持上一帧。
// 保留 displayHold 参数以明确帧边界，让回归用例能复现清仓语录漏发。
import type { Bar, TradeView, TrainingSnapshot } from '../api'
import type { CompanionInput } from './scoring'

export interface CompanionSamplingWindow {
  snapshot: TrainingSnapshot
  displayHold: TrainingSnapshot | null
  bars: readonly Bar[]
  peakEquity: number | null
  holdingDays: number | null
}

export function buildCompanionSample(window: CompanionSamplingWindow): CompanionInput {
  const { training, account, trades } = window.snapshot
  return {
    id: training.id,
    currentDate: training.currentDate,
    startDate: training.startDate,
    tradeCount: trades.length,
    running: training.status === 'running',
    bars: window.bars.filter(bar => bar.date < (training.currentDate ?? '')).slice(-60),
    account: { ...account },
    trades: trades.slice(-8),
    initialCash: training.initialCash,
    peakEquity: window.peakEquity,
    recentTrade: null,
    holdingDays: window.holdingDays,
    now: 0,
    blind: training.blind,
    random: !!training.random,
  }
}

export function companionSampleSignature(sample: CompanionInput | null | undefined): string | null {
  if (!sample) return null
  return JSON.stringify([
    sample.id, sample.running, sample.currentDate, sample.tradeCount,
    sample.account?.equity ?? null, sample.account?.shares ?? null,
    // 日线窗口必须在签名中，否则 /bars 补回后不会重评。
    sample.bars.at(-1)?.date ?? null, sample.bars.length,
  ])
}

export function nextTradeCursor(trades: readonly TradeView[] | null | undefined): number | null {
  // 空列表记 0，否则下一笔 seq > 0 的成交永远识别不到。
  return trades?.at(-1)?.seq ?? (trades ? 0 : null)
}

export interface CompanionAccountTracking {
  id: number
  date: string | null
  shares: number
}

export interface CompanionAccountMemory {
  tracking: CompanionAccountTracking | null
  holdingDays: number | null
  peakEquity: number | null
}

export function trackCompanionAccount(
  memory: CompanionAccountMemory,
  window: Pick<CompanionSamplingWindow, 'snapshot' | 'displayHold'>,
): CompanionAccountMemory {
  const { training: { id, currentDate: date }, account: { shares, equity } } = window.snapshot
  const tracking = { id, date, shares }
  const previous = memory.tracking
  if (!previous || previous.id !== id) {
    return {
      tracking,
      holdingDays: shares > 0 ? null : 0,
      peakEquity: shares > 0 ? null : equity,
    }
  }

  let { holdingDays, peakEquity } = memory
  if (shares <= 0 || previous.shares <= 0) holdingDays = 0
  else if (date !== previous.date && holdingDays !== null) holdingDays++
  if (peakEquity !== null) peakEquity = Math.max(peakEquity, equity)
  return { tracking, holdingDays, peakEquity }
}
