import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { AccountView, Bar, TradeView, TrainingSnapshot } from '../../web/src/api'
import {
  buildCompanionSample, companionSampleSignature, nextTradeCursor, trackCompanionAccount, type CompanionAccountMemory,
} from '../../web/src/companion/sample'
import { canPresentCompanion, scoreCompanion, selectRecentTrade } from '../../web/src/companion/scoring'

function makeSnapshot(currentDate: string, account: AccountView, trades: TradeView[] = []): TrainingSnapshot {
  return {
    training: {
      id: 1, tier: '1M', code: '600000', name: null, market: 'SH',
      startDate: '2025-03-01', plannedEnd: '2025-03-31', currentDate, currentPhase: 'close', clockMode: 'close_only',
      currentOpen: 10, currentClose: 10, ordersEnabled: true, status: 'running', settleDate: null, earlySettle: false,
      blind: false, adjustMode: 'forward', initialCash: 20_000, createdAt: '2025-03-01T00:00:00Z',
    },
    account, trades, orders: [],
  }
}

function holdingAccount(equity: number): AccountView {
  return { cash: 10_000, shares: 1000, availableShares: 1000, costPrice: 10, marketValue: equity - 10_000, equity }
}

function flatAccount(equity: number): AccountView {
  return { cash: equity, shares: 0, availableShares: 0, costPrice: null, marketValue: 0, equity }
}

function makeBarsRecoverySamples() {
  const currentDate = '2025-03-19'
  const buy: TradeView = {
    seq: 1, date: '2025-03-11', side: 'buy', price: 10, shares: 1000, amount: 10_000, fee: 0,
  }
  const snapshot = makeSnapshot(currentDate, holdingAccount(22_000), [buy])
  const baseBar = { open: 10, high: 11, low: 9, close: 10, volume: 1000, amount: 10_000 }
  const staleEnd = Date.UTC(2025, 2, 17)
  const staleBars = Array.from({ length: 60 }, (_, index): Bar => ({
    ...baseBar, date: new Date(staleEnd - (59 - index) * 86_400_000).toISOString().slice(0, 10),
  }))
  const recoveredDay = { ...baseBar, date: '2025-03-18', close: 11 }
  const currentDay = { ...baseBar, date: currentDate, low: 10, high: 12, close: 12, amount: 11_000 }
  snapshot.training.currentClose = currentDay.close
  const window = { snapshot, displayHold: null, peakEquity: 22_000, holdingDays: 6 }

  // 18 日的 /bars 请求失败，缓存停在 17 日。19 日恢复时补回前一交易日（18 日）已收盘的日线，当天日线不参与评分。
  return {
    stale: buildCompanionSample({ ...window, bars: staleBars }),
    caughtUp: buildCompanionSample({ ...window, bars: [...staleBars, recoveredDay, currentDay] }),
  }
}

describe('companion sampling', () => {
  it('推进触发条件单清仓、处于未结算窗口时不再漏发', () => {
    const currentDate = '2025-03-15'
    const priorBars = Array.from({ length: 60 }, (_, index): Bar => ({
      date: new Date(Date.parse(currentDate) - (60 - index) * 86_400_000).toISOString().slice(0, 10),
      open: 10, high: 12, low: 8, close: 10, volume: 1000, amount: 10_000,
    }))
    const buys = [200, 300, 200, 300].map((shares, index): TradeView => ({
      seq: index + 1, date: `2025-03-${10 + index}`, side: 'buy', price: 10, shares, amount: shares * 10, fee: 0,
    }))
    const sale: TradeView = {
      seq: 5, date: currentDate, side: 'sell', price: 11, shares: 1000, amount: 11_000, fee: 0, executionType: 'conditional',
    }
    const beforeSale = makeSnapshot('2025-03-14', holdingAccount(20_000), buys)
    const afterSale = makeSnapshot(currentDate, flatAccount(21_000), [...buys, sale])
    const window = {
      snapshot: afterSale,
      displayHold: beforeSale,
      bars: [...priorBars, { ...priorBars[59]!, date: currentDate }],
      peakEquity: 21_000,
      holdingDays: 0,
    }

    const sample = buildCompanionSample(window)
    expect(sample.currentDate).toBe(currentDate)
    expect.soft(sample.account?.shares).toBe(0)
    expect(sample.tradeCount).toBe(5)
    expect(sample.bars).toEqual(priorBars)

    const now = 200_000
    const recentTrade = selectRecentTrade(sample.trades, 4, 1000, now)
    const result = scoreCompanion({ ...sample, recentTrade, now })
    expect.soft(result.hitScene).toBe('recent-sale')
    expect(canPresentCompanion(result, {
      enabled: true, trainingRunning: sample.running, dialogOpen: false, hovering: false, now,
      lastAt: -Infinity, lastScene: null, lastSceneAt: -Infinity, shown: 0,
    })).toBe(true)
    expect(buildCompanionSample({ ...window, displayHold: afterSale })).toEqual(sample)
  })

  it('持仓日数与峰值权益同帧', () => {
    const buy: TradeView = {
      seq: 1, date: '2025-03-11', side: 'buy', price: 10, shares: 1000, amount: 10_000, fee: 0,
    }
    const sale: TradeView = {
      seq: 2, date: '2025-03-15', side: 'sell', price: 11, shares: 1000, amount: 11_000, fee: 0,
    }
    const beforeSale = makeSnapshot(sale.date, holdingAccount(21_000), [buy])
    const snapshots = [
      makeSnapshot('2025-03-10', flatAccount(20_000)),
      makeSnapshot(buy.date, { ...holdingAccount(20_000), availableShares: 0 }, [buy]),
      makeSnapshot('2025-03-12', holdingAccount(21_000), [buy]),
      makeSnapshot('2025-03-13', holdingAccount(20_500), [buy]),
      makeSnapshot('2025-03-14', holdingAccount(22_000), [buy]),
      beforeSale,
    ]
    let memory: CompanionAccountMemory = { tracking: null, holdingDays: null, peakEquity: null }
    const history = snapshots.map((snapshot, index) => {
      memory = trackCompanionAccount(memory, { snapshot, displayHold: snapshots[index - 1] ?? null })
      return memory
    })
    expect(history.map(step => step.holdingDays)).toEqual([0, 0, 1, 2, 3, 4])
    expect(history.map(step => step.peakEquity)).toEqual([20_000, 20_000, 21_000, 21_000, 22_000, 22_000])

    const sold = trackCompanionAccount(memory, {
      snapshot: makeSnapshot(sale.date, flatAccount(21_000), [buy, sale]),
      displayHold: beforeSale,
    })
    expect(sold.holdingDays).toBe(0)
    expect(sold.peakEquity).toBe(22_000)
  })

  it('Training.vue 的陪伴采样调用点传入业务帧和展示保持帧', () => {
    // 此 Node 单测套件不挂载 SFC，在调用点锁定帧选择。
    const source = readFileSync(new URL('../../web/src/views/Training.vue', import.meta.url), 'utf8')
    const call = source.match(/const companionSample\s*=\s*computed\(\(\)\s*=>\s*buildCompanionSample\(\{([\s\S]*?)\}\)\)/)?.[1]
    expect(call).toBeDefined()
    expect(call).toMatch(/\bsnapshot:\s*snapshot\.value\b/)
    expect(call).toMatch(/\bdisplayHold:\s*advanceHold\.value\?\.snapshot\s*\?\?\s*null\b/)
    expect(call).not.toMatch(/\baccount:\s*\{/)
  })

  it('D：/bars 失败后补回日线必须触发重评', () => {
    const { stale, caughtUp } = makeBarsRecoverySamples()
    const { bars: staleBars, ...staleBusiness } = stale
    const { bars: caughtUpBars, ...caughtUpBusiness } = caughtUp
    expect(staleBusiness).toMatchObject({
      currentDate: '2025-03-19', account: holdingAccount(22_000), peakEquity: 22_000, holdingDays: 6,
    })
    expect(caughtUpBusiness).toEqual(staleBusiness)
    expect(staleBars).toHaveLength(60)
    expect(caughtUpBars).toHaveLength(60)
    expect(staleBars.at(-1)).toMatchObject({ date: '2025-03-17', open: 10, high: 11, low: 9, close: 10 })
    expect(caughtUpBars.at(-1)).toMatchObject({ date: '2025-03-18', open: 10, high: 11, low: 9, close: 11 })
    expect(caughtUpBars.slice(0, -1)).toEqual(staleBars.slice(1))

    const legacySignature = (sample: typeof stale) => JSON.stringify([
      sample.id, sample.running, sample.currentDate, sample.tradeCount,
      sample.account?.equity ?? null, sample.account?.shares ?? null,
    ])
    expect(legacySignature(stale)).toBe(legacySignature(caughtUp))
    expect(companionSampleSignature(stale)).not.toBe(companionSampleSignature(caughtUp))
  })

  it('E：旧窗口漏发、补回后命中', () => {
    const { stale, caughtUp } = makeBarsRecoverySamples()
    const staleResult = scoreCompanion(stale)
    const caughtUpResult = scoreCompanion(caughtUp)

    expect(staleResult.scores['holding-gain']).toBeGreaterThan(0)
    expect(staleResult).toMatchObject({ hitScene: null, rejection: 'below-threshold' })
    expect(caughtUpResult).toMatchObject({ hitScene: 'holding-gain', rejection: 'eligible' })
  })

  const buy: TradeView = {
    seq: 1, date: '2025-03-19', side: 'buy', price: 10, shares: 1000, amount: 10_000, fee: 0,
  }
  const now = Date.UTC(2025, 2, 19, 7)

  it('F：成交游标区分列表缺失、空列表与末笔成交', () => {
    expect(nextTradeCursor(null)).toBeNull()
    expect(nextTradeCursor(undefined)).toBeNull()
    expect(nextTradeCursor([])).toBe(0)
    expect(nextTradeCursor([{ ...buy, seq: 3 }])).toBe(3)
  })

  it('G：旧规则漏掉首笔买入，空列表游标记 0 后能识别', () => {
    const legacyCursor = (trades: readonly TradeView[] | null | undefined) => trades?.at(-1)?.seq ?? null
    expect(selectRecentTrade([buy], legacyCursor([]), 0, now)).toBeNull()

    const recentTrade = selectRecentTrade([buy], nextTradeCursor([]), 0, now)
    expect(recentTrade).not.toBeNull()
    expect(recentTrade?.trade.seq).toBe(buy.seq)
  })

  it('H：空成交列表补回日线重评后仍能识别首笔买入', () => {
    const snapshot = makeSnapshot(buy.date, flatAccount(20_000))
    const window = { snapshot, displayHold: null, peakEquity: 20_000, holdingDays: 0 }
    const { caughtUp } = makeBarsRecoverySamples()
    const initial = buildCompanionSample({ ...window, bars: [] })
    const recovered = buildCompanionSample({ ...window, bars: caughtUp.bars })
    expect(companionSampleSignature(recovered)).not.toBe(companionSampleSignature(initial))
    expect(recovered.trades).toEqual([])

    let cursor: number | null = 0
    const sharesBefore = recovered.account?.shares ?? null
    expect(selectRecentTrade(recovered.trades, cursor, sharesBefore, now)).toBeNull()
    cursor = nextTradeCursor(recovered.trades)

    expect(selectRecentTrade([buy], cursor, sharesBefore, now)?.trade).toEqual(buy)
  })
})
