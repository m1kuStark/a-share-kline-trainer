import type { AccountView, Bar, TradeView } from '../api'

export type CompanionSceneId = 'holding-gain' | 'holding-loss' | 'high-entry' | 'low-entry' | 'recent-sale' | 'cash-wait'
export type KittenExpression = 'neutral' | 'happy' | 'thanks' | 'concerned' | 'excited' | 'calm'
export interface CompanionScene { id: CompanionSceneId; topic: string; expression: KittenExpression; threshold: number; margin: number }
export const COMPANION_SCENES: readonly CompanionScene[] = [
  { id: 'holding-gain', topic: '浮盈', expression: 'excited', threshold: 74, margin: 12 },
  { id: 'holding-loss', topic: '浮亏', expression: 'concerned', threshold: 74, margin: 12 },
  { id: 'high-entry', topic: '追高', expression: 'excited', threshold: 78, margin: 12 },
  { id: 'low-entry', topic: '抄底', expression: 'concerned', threshold: 78, margin: 12 },
  { id: 'recent-sale', topic: '卖出', expression: 'concerned', threshold: 72, margin: 12 },
  { id: 'cash-wait', topic: '空仓', expression: 'calm', threshold: 76, margin: 12 },
]
export const COMPANION_CONFIG = Object.freeze({ cooldownMs: 90_000, sameSceneCooldownMs: 15 * 60_000, maxPerSession: Infinity })
export interface RecentTradeEvidence { trade: TradeView; at: number; sharesBefore: number | null }

export function selectRecentTrade(
  trades: readonly TradeView[] | null, lastSeq: number | null, sharesBefore: number | null, now: number,
): RecentTradeEvidence | null {
  if (!trades || lastSeq === null || sharesBefore === null || !Number.isFinite(lastSeq) || !Number.isFinite(sharesBefore) || sharesBefore < 0 || !Number.isFinite(now)) return null
  for (let index = 0; index < trades.length; index++) {
    const seq = trades[index]!.seq
    if (!Number.isFinite(seq) || (index > 0 && seq <= trades[index - 1]!.seq)) return null
  }
  const added = trades.filter(trade => trade.seq > lastSeq)
  return added.length === 1 ? { trade: added[0]!, at: now, sharesBefore } : null
}

export function countCompletedBarsSinceLastTrade(
  bars: readonly Bar[], currentDate: string, lastTrade: Pick<TradeView, 'date'> | null,
): number {
  if (!lastTrade) return bars.length
  if (lastTrade.date >= currentDate) return 0
  const index = bars.findIndex(bar => bar.date === lastTrade.date)
  if (index >= 0) return Math.max(0, bars.length - 1 - index)
  const firstDate = bars[0]?.date
  return firstDate && lastTrade.date < firstDate ? bars.length : 0
}
export interface CompanionInput {
  id: number | string; currentDate: string | null; startDate: string; tradeCount: number; running: boolean
  bars: readonly Bar[]; account: AccountView | null; trades: readonly TradeView[] | null
  initialCash: number; peakEquity: number | null; recentTrade: RecentTradeEvidence | null
  holdingDays: number | null; now: number; blind: boolean; random: boolean
}
export type CompanionRejectReason = 'eligible' | 'insufficient-data' | 'hidden-mode' | 'below-threshold' | 'ambiguous' | 'empty-quote-pool'
export interface CompanionScoreResult { scores: Record<CompanionSceneId, number>; hitScene: CompanionSceneId | null; rejection: CompanionRejectReason }
export interface CompanionScoreOptions { availableTopics?: readonly string[] }
export interface CompanionDeliveryState {
  enabled: boolean; trainingRunning: boolean; dialogOpen: boolean; hovering: boolean; now: number
  lastAt: number; lastScene: CompanionSceneId | null; lastSceneAt: number; shown: number; maxPerSession?: number
}
const ids = COMPANION_SCENES.map(scene => scene.id)
const zeroScores = (): Record<CompanionSceneId, number> => Object.fromEntries(ids.map(id => [id, 0])) as Record<CompanionSceneId, number>
const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value))
const round = (value: number) => Math.round(clamp(value, 0, 100) * 10) / 10
const trailingStreak = (values: number[], sign: 1 | -1) => { let count = 0; for (let i = values.length - 1; i >= 0 && values[i]! * sign > 0; i--) count++; return count }
const stdDev = (values: number[]) => {
  if (!values.length) return 0
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length)
}
function context(input: CompanionInput) {
  if (input.blind || input.random) return { rejection: 'hidden-mode' as const }
  const currentDate = input.currentDate
  if (!currentDate || !input.account || !input.trades || !Number.isFinite(input.now)
    || !Number.isInteger(input.tradeCount) || input.tradeCount < 0 || !Number.isFinite(input.initialCash) || input.initialCash <= 0) return { rejection: 'insufficient-data' as const }
  const bars = input.bars.filter(bar => bar.date < currentDate && [bar.open, bar.high, bar.low, bar.close].every(Number.isFinite)).slice(-60)
  if (bars.length !== 60) return { rejection: 'insufficient-data' as const }
  const high = Math.max(...bars.map(bar => bar.high)), low = Math.min(...bars.map(bar => bar.low))
  if (!(high > low) || bars.some(bar => bar.low <= 0 || bar.high < bar.low)) return { rejection: 'insufficient-data' as const }
  const closes = bars.map(bar => bar.close)
  if (closes.some(close => close <= 0)) return { rejection: 'insufficient-data' as const }
  const returns = closes.slice(1).map((close, index) => close / closes[index]! - 1)
  const recentReturns = returns.slice(-20), lastSix = returns.slice(-6)
  const recentCloses = closes.slice(-6)
  const rangePosition = (price: number) => clamp((price - low) / (high - low))
  const gainPct = input.account.shares > 0 && input.account.costPrice && input.account.costPrice > 0
    ? (input.account.marketValue / (input.account.shares * input.account.costPrice) - 1) * 100 : null
  const exposure = input.account.equity > 0 ? clamp(input.account.marketValue / input.account.equity) : 0
  const drawdown = input.peakEquity && input.peakEquity > 0 ? clamp((input.peakEquity - input.account.equity) / input.peakEquity) : null
  const lastFiveReturn = closes.at(-1)! / closes.at(-6)! - 1
  const upStreak = trailingStreak(lastSix, 1), downStreak = trailingStreak(lastSix, -1)
  const sessionBars = bars.filter(bar => bar.date >= input.startDate && bar.date < currentDate)
  const lastTrade = input.trades.at(-1)
  const barsSinceLastTrade = countCompletedBarsSinceLastTrade(bars, currentDate, lastTrade ?? null)
  const common = { bars, high, low, rangePosition, gainPct, exposure, drawdown, lastFiveReturn, upStreak, downStreak,
    volatility: stdDev(recentReturns), sessionBars, barsSinceLastTrade }
  return { common }
}

export function scoreCompanion(input: CompanionInput, options: CompanionScoreOptions = {}): CompanionScoreResult {
  const scores = zeroScores(), data = context(input)
  if ('rejection' in data && data.rejection) return { scores, hitScene: null, rejection: data.rejection }
  const c = data.common, { account, recentTrade } = input
  const topics = new Set(options.availableTopics ?? COMPANION_SCENES.map(scene => scene.topic))
  const set = (id: CompanionSceneId, topic: string, eligible: boolean, score: number) => {
    if (eligible && topics.has(topic)) scores[id] = round(score)
  }
  const gain = c.gainPct
  const knownHolding = !!account && account.shares > 0 && account.costPrice !== null && account.costPrice > 0 && input.holdingDays !== null && input.holdingDays >= 4
  set('holding-gain', '浮盈', knownHolding && gain !== null && gain >= 2.5 && c.drawdown !== null,
    25 + (gain === null ? 0 : clamp((gain - 2.5) / 10) * 30) + c.upStreak / 6 * 25 + c.rangePosition(c.bars.at(-1)!.close) * 20)
  set('holding-loss', '浮亏', knownHolding && gain !== null && gain <= -2.5 && c.drawdown !== null,
    25 + (gain === null ? 0 : clamp((-gain - 2.5) / 10) * 30) + c.downStreak / 6 * 25 + c.drawdown! * 15 + c.exposure * 5)
  const availableTrades = input.trades ?? []
  const recent = recentTrade && input.tradeCount > 0 && availableTrades.some(trade => trade.seq === recentTrade.trade.seq) && input.now >= recentTrade.at && input.now - recentTrade.at <= 120_000
    && recentTrade.trade.date === input.currentDate && recentTrade.sharesBefore !== null ? recentTrade : null
  const buyRecent = recent?.trade.side === 'buy' && account!.shares > 0
  const buyPosition = recent?.trade ? c.rangePosition(recent.trade.price) : 0
  const holdingRatio = account!.equity > 0 ? clamp(account!.marketValue / account!.equity) : 0
  set('high-entry', '追高', !!buyRecent && recent!.sharesBefore! >= 0 && buyPosition >= .8 && c.lastFiveReturn >= .04,
    30 + clamp((buyPosition - .8) / .2) * 25 + clamp((c.lastFiveReturn - .04) / .08) * 30 + clamp(holdingRatio / .8) * 15)
  set('low-entry', '抄底', !!buyRecent && recent!.sharesBefore! >= 0 && buyPosition <= .2 && c.lastFiveReturn <= -.04,
    30 + clamp((.2 - buyPosition) / .2) * 25 + clamp((-c.lastFiveReturn - .04) / .08) * 30 + clamp(holdingRatio / .8) * 15)
  const soldRatio = recent?.trade.side === 'sell' && recent.sharesBefore! > 0
    ? clamp(recent.trade.shares / recent.sharesBefore!) : 0
  const sold = recent?.trade.side === 'sell' && recent.sharesBefore! > 0 && account!.shares < recent.sharesBefore!
    && (soldRatio >= .5 || account!.shares === 0)
  const salePosition = recent?.trade ? c.rangePosition(recent.trade.price) : 0
  set('recent-sale', '卖出', !!sold, 45 + soldRatio * 30 + salePosition * 25)
  const flat = account!.shares === 0 && account!.cash > 0
  const compressionBars = c.bars.slice(-20)
  const compressionHigh = Math.max(...compressionBars.map(bar => bar.high))
  const compressionLow = Math.min(...compressionBars.map(bar => bar.low))
  const compression = (compressionHigh - compressionLow) / (compressionBars.reduce((sum, bar) => sum + bar.close, 0) / compressionBars.length)
  const noRecentTrade = c.barsSinceLastTrade >= 5 && !recent
  set('cash-wait', '空仓', flat && c.sessionBars.length >= 5 && noRecentTrade && compression <= .06 && c.volatility <= .017,
    20 + clamp(1 - compression / .06) * 35 + clamp((c.sessionBars.length - 4) / 6) * 25 + clamp(1 - c.volatility / .017) * 15 + clamp(account!.cash / account!.equity) * 5)
  const candidates = COMPANION_SCENES.filter(scene => scores[scene.id] > 0).sort((a, b) => scores[b.id] - scores[a.id])
  if (!candidates.length) {
    const anyPool = COMPANION_SCENES.some(scene => topics.has(scene.topic))
    return { scores, hitScene: null, rejection: anyPool ? 'below-threshold' : 'empty-quote-pool' }
  }
  const winner = candidates[0]!, second = candidates[1]
  if (scores[winner.id] < winner.threshold) return { scores, hitScene: null, rejection: 'below-threshold' }
  if (second && scores[winner.id] - scores[second.id] < winner.margin) return { scores, hitScene: null, rejection: 'ambiguous' }
  return { scores, hitScene: winner.id, rejection: 'eligible' }
}

export function canPresentCompanion(result: CompanionScoreResult, state: CompanionDeliveryState): boolean {
  const scene = result.hitScene && COMPANION_SCENES.find(item => item.id === result.hitScene)
  const max = state.maxPerSession ?? COMPANION_CONFIG.maxPerSession
  if (!scene || result.rejection !== 'eligible' || !state.enabled || !state.trainingRunning || state.dialogOpen || state.hovering
    || state.now - state.lastAt < COMPANION_CONFIG.cooldownMs || state.shown >= max) return false
  return state.lastScene !== scene.id || state.now - state.lastSceneAt >= COMPANION_CONFIG.sameSceneCooldownMs
}
