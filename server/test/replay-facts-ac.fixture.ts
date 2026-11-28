import type { RecordingFile, RecordingEvent, RecordingCheckpoint } from '../../web/src/recording/types'
import type { Bar, TradeView } from '../../web/src/api'

// Two submissions start in A/B order and finish in B/A order. Trade seq is NOT event seq.
export const date = '2026-01-05'
export function replayFactsFixture(): RecordingFile {
  const events: RecordingEvent[] = []
  function event(opId: string, action: RecordingEvent['action'], extra: Partial<RecordingEvent> = {}) {
    events.push({ seq: events.length + 1, elapsedMs: events.length * 10, opId, action, segmentId: 'seg', source: 'ui', phase: 'started', ...extra })
  }
  event('alpha', 'training.order.create', { params: { side: 'sell', orderType: 'stop', reason: '甲：保护仓位' } })
  event('beta', 'training.order.create', { params: { side: 'buy', orderType: 'limit', reason: '乙：等待回踩' } })
  event('beta', 'training.order.create', { phase: 'finished', outcome: 'accepted', result: { order: { id: 21, side: 'buy', orderType: 'limit', shares: 100, triggerPrice: 9 } } })
  event('alpha', 'training.order.create', { phase: 'finished', outcome: 'rejected', result: { message: '可卖股数不足' } })
  event('cancel', 'training.order.cancel', { params: { orderId: 88 } })
  event('cancel', 'training.order.cancel', { phase: 'finished', outcome: 'rejected', result: { message: '订单不存在' } })
  event('advance', 'training.advance'); event('advance', 'training.advance', { phase: 'finished', outcome: 'accepted' })
  event('success', 'training.order.cancel', { params: { orderId: 19 } })
  event('success', 'training.order.cancel', { phase: 'finished', outcome: 'accepted', result: { order: { id: 19, side: 'sell', orderType: 'stop', shares: 200, triggerPrice: 12.34 } } })
  const past: Bar[] = Array.from({ length: 48 }, (_, i) => {
    const d = new Date(Date.UTC(2025, 10, 17 + i)).toISOString().slice(0, 10)
    const o = 10 + Math.sin(i / 4), c = o + Math.cos(i / 3) * .3
    return { date: d, open: o, close: c, low: Math.min(o, c) - .2, high: Math.max(o, c) + .2, volume: 500 + i * 10, amount: 10000 }
  })
  const trade = (seq: number, reason: string, phase: 'open' | 'close'): TradeView => ({ seq, date, side: 'buy', price: 10, shares: 100, amount: 1000, fee: 5, reason, tradePhase: phase, executionType: seq === 2 ? 'conditional' : 'market', orderId: seq === 2 ? 21 : null })
  const first = trade(1, '开盘试仓 <b>原话</b>', 'open'), second = trade(2, '收盘触发，仅此步可见', 'close')
  function cp(afterSeq: number, phase: 'open' | 'close', trades: TradeView[]): RecordingCheckpoint {
    return { id: `cp-${afterSeq}`, afterSeq, capturedAt: `${date}T10:00:00Z`, segmentId: 'seg', context: null,
      ui: { theme: 'dark', tool: null, magnet: 'strong', multiSelect: false }, training: { training: { id: 7, code: '600000', name: '回放样本', market: 'SH', tier: '1M', startDate: date, plannedEnd: '2026-02-05', currentDate: date, currentPhase: phase, clockMode: 'open_close', currentOpen: 10, currentClose: phase === 'close' ? 10 : null, ordersEnabled: true, status: 'running', settleDate: null, earlySettle: false, blind: false, adjustMode: 'forward', initialCash: 100000, createdAt: `${date}T01:00:00Z` },
      account: { cash: 100000 - 1005 * trades.length, shares: trades.length * 100, availableShares: 0, costPrice: 10.05, marketValue: trades.length * 1000, equity: 100000 - 5 * trades.length }, trades, orders: [] },
      chart: { timeframe: '1D', bars: phase === 'open' ? past : [...past, { date, open: 10, high: 10.1, low: 9.9, close: 10, volume: 1000, amount: 10000 }], drawings: [], costPrice: 10.05, view: { fromTimestamp: 1, toTimestamp: 2, barSpace: 8, paneHeights: { candle_pane: 300 } } } }
  }
  return { format: 'trainer-session', schemaVersion: 1, sessionId: 'facts-ac', createdAt: `${date}T01:00:00Z`, trainingKey: '600000-SH-1M', app: { version: 'test', gitCommit: 'f242a48', dirty: false, chartLibrary: 'klinecharts@10.0.3' }, environment: { timezone: 'Asia/Shanghai', viewport: { width: 1440, height: 900 }, dpr: 1 }, events, checkpoints: [cp(6, 'open', [first]), cp(10, 'close', [first, second])], gaps: [], complete: true }
}
