import { describe, expect, it } from 'vitest'
import type { TradeView } from '../../web/src/api'
import { groupTradeMarkers, type TradeMarkerCluster } from '../../web/src/tradeMarkerLayout'
import {
  buildListRow,
  createTradeNoteIndex,
  disclosedTradeGroup,
  buildTradeFacts,
  markerKeyOf,
  reduceDetails,
  tradeDisplayDate,
  type DetailsPanelState,
} from '../../web/src/tradeMarkerDetails'

const day = (date: string) => Date.parse(`${date}T00:00:00Z`)

function trade(seq: number, date: string, overrides: Partial<TradeView> = {}): TradeView {
  return { seq, date, side: 'buy', price: 10 + seq, shares: 100 * seq, amount: 1000 * seq, fee: seq, ...overrides }
}

const positions = ['2026-09-01', '2026-09-02', '2026-09-03']
const clusterTrades = positions.map((date, index) => trade(index + 1, date))
const cluster: TradeMarkerCluster = {
  side: 'buy', x: 100, width: 26, count: 3, trades: clusterTrades,
}
const single: TradeMarkerCluster = { side: 'sell', x: 300, width: 18, count: 1, trades: [trade(9, '2026-09-04', { side: 'sell' })] }

describe('trade marker details state machine', () => {
  it('activates a single-trade marker straight into that trade, unpinned', () => {
    const state = reduceDetails(null, { type: 'activate', marker: single })
    expect(state).toEqual({ source: 'open', pinned: false, markerKey: markerKeyOf(single), selectedSeq: 9 })
  })

  it('opens a cluster on its first trade and never synthesizes per-trade facts into one row', () => {
    const state = reduceDetails(null, { type: 'activate', marker: cluster })
    expect(state!.selectedSeq).toBe(1)
    const facts = buildTradeFacts(clusterTrades[0])
    expect(facts.find(fact => fact.label === '金额')!.value).toBe('1,000.00 元')
    expect(facts.find(fact => fact.label === '费用')!.value).toBe('1.00 元')
    // 每行都是单笔自己的事实：金额不得是三笔合计，费用不得合计
    expect(facts.find(fact => fact.label === '金额')!.value).not.toContain('6,000')
    for (const item of clusterTrades) {
      const row = buildListRow(item)
      expect(row).toContain(`#${item.seq}`)
      expect(row).toContain(tradeDisplayDate(item))
    }
  })

  it('updates the selection to another trade of the same cluster and follows its own facts', () => {
    let state = reduceDetails(null, { type: 'activate', marker: cluster })
    state = reduceDetails(state, { type: 'select', marker: cluster, seq: 3 })
    expect(state!.selectedSeq).toBe(3)
    expect(buildTradeFacts(clusterTrades[2]).find(fact => fact.label === '成交价')!.value).toBe('13.00 元')
    // 越界选择（不是本聚合内的成交）不得改变当前选择
    expect(reduceDetails(state, { type: 'select', marker: single, seq: 9 })).toEqual(state)
    expect(reduceDetails(state, { type: 'select', marker: cluster, seq: 99 })).toEqual(state)
  })

  it('collapses a hover preview when the pointer and focus leave, but keeps a click-open panel', () => {
    let state: DetailsPanelState | null = reduceDetails(null, { type: 'preview', marker: cluster })
    expect(state!.source).toBe('hover')
    state = reduceDetails(state, { type: 'pointer-leave' })
    expect(state).toBeNull()
    state = reduceDetails(null, { type: 'activate', marker: cluster })
    expect(reduceDetails(state, { type: 'pointer-leave' })).toEqual(state)
  })

  it('a hover preview never steals an already opened or pinned panel', () => {
    let state = reduceDetails(null, { type: 'activate', marker: single, seq: 9 })
    state = reduceDetails(state, { type: 'pin' })
    expect(reduceDetails(state, { type: 'preview', marker: cluster })).toEqual(state)
    const opened = reduceDetails(null, { type: 'activate', marker: single })
    expect(reduceDetails(opened, { type: 'preview', marker: cluster })).toEqual(opened)
  })

  it('pin survives pointer leave, outside press and marker re-clustering; unpin restores ordinary closing', () => {
    let state = reduceDetails(null, { type: 'activate', marker: cluster, seq: 2 })
    state = reduceDetails(state, { type: 'pin' })
    expect(state!.pinned).toBe(true)
    expect(reduceDetails(state, { type: 'pointer-leave' })).toEqual(state)
    expect(reduceDetails(state, { type: 'outside-pointerdown' })).toEqual(state)
    // 周期切换后聚合重算：同一笔成交落入新聚合，选择与固定都保持
    const weekly: TradeMarkerCluster = { side: 'buy', x: 44, width: 26, count: 3, trades: [...clusterTrades].reverse() }
    state = reduceDetails(state, { type: 'sync', markers: [weekly], trades: clusterTrades, timeframe: '1W' })
    expect(state!.selectedSeq).toBe(2)
    expect(state!.markerKey).toBe(markerKeyOf(weekly))
    // 解除固定后恢复普通关闭行为：外部按下关闭
    state = reduceDetails(state, { type: 'unpin' })
    expect(state!.pinned).toBe(false)
    expect(reduceDetails(state, { type: 'outside-pointerdown' })).toBeNull()
  })

  it('saving a note releases temporary pin and returns to hover dismissal', () => {
    let state = reduceDetails(null, { type: 'preview', marker: single })
    state = reduceDetails(state, { type: 'pin' })
    expect(state).toMatchObject({ source: 'hover', pinned: true })
    state = reduceDetails(state, { type: 'note-saved' })
    expect(state).toMatchObject({ source: 'hover', pinned: false })
    expect(reduceDetails(state, { type: 'pointer-leave' })).toBeNull()
  })

  it('Esc and the close action close even a pinned panel', () => {
    let state: DetailsPanelState | null = reduceDetails(null, { type: 'activate', marker: cluster })
    state = reduceDetails(state, { type: 'pin' })
    expect(reduceDetails(state, { type: 'escape' })).toBeNull()
    state = reduceDetails(reduceDetails(null, { type: 'activate', marker: cluster }), { type: 'pin' })
    expect(reduceDetails(state, { type: 'close' })).toBeNull()
  })

  it('a pinned panel keeps the selection when its badge is temporarily offscreen, an open panel closes', () => {
    let state: DetailsPanelState | null = reduceDetails(null, { type: 'activate', marker: cluster, seq: 2 })
    // 标记滚出视口：聚合集合里找不到该笔
    state = reduceDetails(state, { type: 'sync', markers: [single], trades: clusterTrades, timeframe: '1W' })
    expect(state).toBeNull()
    state = reduceDetails(reduceDetails(null, { type: 'activate', marker: cluster, seq: 2 }), { type: 'pin' })
    expect(reduceDetails(state, { type: 'sync', markers: [single], trades: clusterTrades, timeframe: '1W' })).toEqual(state)
  })

  it('re-keys a clipped pinned group on period change so selection can move between the currently disclosed siblings', () => {
    const monday = trade(11, '2026-09-07'), tuesday = trade(17, '2026-09-08'), sibling = trade(23, tuesday.date)
    const opposite = trade(26, tuesday.date, {side:'sell'}), nextWeek = trade(31, '2026-09-14')
    const trades = [monday, tuesday, sibling, opposite, nextWeek]
    const hostOf = (period:'1D'|'1W', seq:number) => groupTradeMarkers(trades, period, () => 80, 240)
      .find(m => m.trades.some(t => t.seq === seq))!
    const weekly = hostOf('1W', tuesday.seq), daily = hostOf('1D', tuesday.seq)
    expect(weekly.trades.map(t=>t.seq)).toEqual([11,17,23]); expect(daily.trades.map(t=>t.seq)).toEqual([17,23])
    let state = reduceDetails(reduceDetails(null, {type:'activate', marker:weekly, seq:tuesday.seq}), {type:'pin'})
    state = reduceDetails(state, {type:'sync', markers:[], trades, timeframe:'1D'})
    expect(state).toMatchObject({pinned:true, markerKey:markerKeyOf(daily), selectedSeq:tuesday.seq})
    state = reduceDetails(state, {type:'select', marker:daily, seq:sibling.seq})
    expect(state?.selectedSeq).toBe(sibling.seq)
    expect(reduceDetails(state, {type:'select', marker:daily, seq:opposite.seq})).toEqual(state)
    expect(reduceDetails(state, {type:'sync', markers:[], trades:[monday,tuesday], timeframe:'1D'})).toBeNull()
  })

  it('excludes a withdrawn sibling and opposite-side or other-period fills from a clipped group', () => {
    const active = trade(8, '2026-09-07'), sibling = trade(16, active.date)
    const opposite = trade(21, active.date, { side:'sell' }), later = trade(29, '2026-09-08')
    const current = [active, opposite, sibling, later]
    expect(disclosedTradeGroup(current, '1D', active.seq)?.trades).toEqual([active, sibling])
    expect(disclosedTradeGroup(current, '1W', sibling.seq)?.trades).toEqual([active, sibling, later])
    expect(disclosedTradeGroup([active, opposite], '1D', active.seq)?.trades).toEqual([active])
    expect(disclosedTradeGroup([active, opposite], '1D', sibling.seq)).toBeNull()
  })

  it('clears selection and pin immediately when the selected trade no longer exists (replay backwards, training switch)', () => {
    let state: DetailsPanelState | null = reduceDetails(null, { type: 'activate', marker: cluster, seq: 3 })
    state = reduceDetails(state, { type: 'pin' })
    expect(reduceDetails(state, { type: 'sync', markers: [cluster], trades: clusterTrades.slice(0, 2), timeframe: '1W' })).toBeNull()
    // 未打开时同步是无害空操作
    expect(reduceDetails(null, { type: 'sync', markers: [], trades: [], timeframe: '1D' })).toBeNull()
  })
})

describe('trade marker details blind projection', () => {
  it('shows the relative blind label and never leaks the real date in any displayed fact', () => {
    const blind: TradeView = { ...trade(1, '2025-06-02'), blindIndex: 2, blindLabel: 'T-2' }
    expect(tradeDisplayDate(blind)).toBe('T-2')
    for (const fact of buildTradeFacts(blind)) expect(fact.value).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    expect(buildListRow(blind)).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    // 无盲训投影时如实显示真实日期
    expect(tradeDisplayDate(trade(1, '2025-06-02'))).toBe('2025-06-02')
  })
})

describe('trade marker details integrate with the accepted rail layout', () => {
  it('re-anchors to the cluster that contains the selection after a real layout recomputation', () => {
    const markers = groupTradeMarkers(clusterTrades, '1D', timestamp => 40 + ((timestamp - day('2026-09-01')) / 86_400_000) * 70, 240)
    expect(markers).toHaveLength(3)
    let state = reduceDetails(null, { type: 'activate', marker: markers[0]!, seq: 1 })
    const merged = groupTradeMarkers(clusterTrades, '1W', () => 100, 240)
    expect(merged).toHaveLength(1)
    state = reduceDetails(state, { type: 'sync', markers: merged, trades: clusterTrades, timeframe: '1W' })
    expect(state!.markerKey).toBe(markerKeyOf(merged[0]!))
    expect(state!.selectedSeq).toBe(1)
  })
})

it('C-NOTE a late index cannot undo saves or leak to another training or replay', async () => {
  let complete!: (value: { seqs: number[] }) => void
  const pending = new Promise<{ seqs: number[] }>(resolve => { complete = resolve })
  const calls: number[] = []
  const fetch = (id: number) => { calls.push(id); return pending }
  const first = createTradeNoteIndex(1, false)
  const loading = first.load(fetch)
  first.set(1, '')
  first.set(2, '已保存')
  const other = createTradeNoteIndex(2, false)
  const replay = createTradeNoteIndex(1, true)
  await replay.load(fetch)
  replay.set(1, '不应显示')
  complete({ seqs: [1, 3] })
  await loading
  expect(calls).toEqual([1])
  expect(first.noted(cluster.trades)).toBe(2)
  first.set(2, '  ')
  expect(first.noted(cluster.trades)).toBe(3)
  expect(other.noted(cluster.trades)).toBeUndefined()
  expect(replay.noted(cluster.trades)).toBeUndefined()
})
