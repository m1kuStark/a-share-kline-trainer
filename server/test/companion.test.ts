import { describe, expect, it } from 'vitest'
import type { AccountView, Bar, TradeView } from '../../web/src/api'
import { readCompanionEnabledPref, writeCompanionEnabledPref, readKittenMotionPref, writeKittenMotionPref } from '../../web/src/appSettings'
import { createQuotePicker, startupGreeting } from '../../web/src/companion'
import { COMPANION_QUOTES } from '../../web/src/companion/quotes.generated'
import {
  canPresentCompanion, COMPANION_CONFIG, COMPANION_SCENES, scoreCompanion,
  type CompanionInput, type CompanionScoreResult, type CompanionSceneId,
} from '../../web/src/companion/scoring'
import { createSceneQuotePicker } from '../../web/src/companion/quotePicker'
import { countCompletedBarsSinceLastTrade, selectRecentTrade } from '../../web/src/companion/scoring'
import { createCharacterFxHost } from '../../web/src/characterfx/host'
import { fxGateAllows } from '../../web/src/fx'
import { kittenFxEffect, type KittenPhase } from '../../web/src/characterfx/kitten'
import type { CharacterFxStage } from '../../web/src/characterfx/host'

const currentDate = '2025-03-15'
function makeBars(mode: 'rise' | 'fall' | 'flat' | 'overlap' = 'flat'): Bar[] {
  const bars: Bar[] = []
  let date = new Date('2025-01-01T00:00:00Z')
  for (let i = 0; i < 60; i++) {
    const baseline = 80 + i * .65
    const close = mode === 'rise' ? (i >= 54 ? 105 + (i - 54) * 3 : baseline)
      : mode === 'fall' ? (i >= 54 ? 96 - (i - 54) * 3 : 80 + (59 - i) * .5)
        : mode === 'overlap' ? (i < 54 ? baseline : 110 - (i - 54) * 2)
          : 100 + (i % 2 ? .01 : -.01)
    bars.push({ date: date.toISOString().slice(0, 10), open: close, high: close + .05, low: close - .05, close, volume: 10, amount: 1000 })
    date.setUTCDate(date.getUTCDate() + 1)
  }
  return bars
}const flatAccount: AccountView = { cash: 10_000, shares: 0, availableShares: 0, costPrice: null, marketValue: 0, equity: 10_000 }
const buy: TradeView = { seq: 1, date: currentDate, side: 'buy', price: 110, shares: 100, amount: 11_000, fee: 0 }
function input(overrides: Partial<CompanionInput> = {}): CompanionInput {
  return { id: 1, currentDate, startDate: '2025-01-02', tradeCount: overrides.tradeCount ?? overrides.trades?.length ?? 0, running: true, bars: makeBars(), account: flatAccount, trades: [], initialCash: 10_000,
    peakEquity: 10_000, recentTrade: null, holdingDays: 0, now: 200_000, blind: false, random: false, ...overrides }
}
function barsLast(bars: Bar[]): number { return bars.at(-1)!.close }
function hitFor(scene: CompanionSceneId): CompanionInput {
  if (scene === 'holding-gain') return input({ bars: makeBars('rise'), holdingDays: 8,
    account: { cash: 2_000, shares: 100, availableShares: 100, costPrice: 95, marketValue: 12_000, equity: 14_000 },
    peakEquity: 14_000, trades: [buy] })
  if (scene === 'holding-loss') return input({ bars: makeBars('fall'), holdingDays: 8,
    account: { cash: 2_000, shares: 100, availableShares: 100, costPrice: 120, marketValue: 7_000, equity: 9_000 },
    peakEquity: 12_000, trades: [buy] })
  if (scene === 'high-entry' || scene === 'low-entry') {
    const side = 'buy' as const, trade = { ...buy, price: scene === 'high-entry' ? barsLast(makeBars('rise')) : barsLast(makeBars('fall')) }
    return input({ bars: makeBars(scene === 'high-entry' ? 'rise' : 'fall'), trades: [trade], holdingDays: 0,
      account: { cash: 1_000, shares: 100, availableShares: 0, costPrice: trade.price, marketValue: trade.price * 100, equity: 12_000 },
      recentTrade: { trade: { ...trade, side }, at: 199_000, sharesBefore: 0 } })
  }
  if (scene === 'recent-sale') {
    const trade: TradeView = { ...buy, side: 'sell', price: 100, shares: 100 }
    return input({ bars: makeBars('fall'), trades: [trade], recentTrade: { trade, at: 199_000, sharesBefore: 100 },
      account: { cash: 10_000, shares: 0, availableShares: 0, costPrice: null, marketValue: 0, equity: 10_000 } })
  }
  return input({ bars: makeBars('flat'), startDate: '2025-01-01', account: flatAccount, trades: [] })
}

it('keeps the six conservative scenes documented and each has a nonempty quote pool', () => {
  expect(COMPANION_SCENES.map(scene => scene.id)).toEqual(['holding-gain', 'holding-loss', 'high-entry', 'low-entry', 'recent-sale', 'cash-wait'])
  const pool = createSceneQuotePicker(COMPANION_QUOTES)
  for (const scene of COMPANION_SCENES) expect(pool.count(scene.topic)).toBeGreaterThan(0)
})

describe('hidden scene scores', () => {
  it.each(COMPANION_SCENES.map(scene => [scene.id, scene.id] as const))('%s hard gate and qualified evidence', (id, scene) => {
    const sample = hitFor(scene)
    const result = scoreCompanion(sample)
    expect(result.scores[id]).toBeGreaterThanOrEqual(COMPANION_SCENES.find(item => item.id === id)!.threshold)
    expect(result.hitScene).toBe(id)
  })

  it.each(COMPANION_SCENES.map(scene => [scene.id, scene.id] as const))('%s hard-gate failure returns zero', (id, scene) => {
    const sample = hitFor(scene)
    const invalid = scene === 'holding-gain' || scene === 'holding-loss'
      ? { ...sample, account: { ...sample.account!, shares: 0 } }
      : scene === 'high-entry' || scene === 'low-entry'
        ? { ...sample, recentTrade: null }
        : scene === 'recent-sale' ? { ...sample, recentTrade: null }
          : { ...sample, account: { ...sample.account!, shares: 1 } }
    expect(scoreCompanion(invalid).scores[id]).toBe(0)
  })

  it.each([
    ['59 daily bars', (sample: CompanionInput) => ({ ...sample, bars: sample.bars.slice(0, 59) })],
    ['missing account', (sample: CompanionInput) => ({ ...sample, account: null })],
    ['missing trade evidence', (sample: CompanionInput) => ({ ...sample, trades: null })],
    ['blind training', (sample: CompanionInput) => ({ ...sample, blind: true })],
    ['random training', (sample: CompanionInput) => ({ ...sample, random: true })],
  ] as const)('%s makes every scene ineligible', (_, mutate) => {
    const result = scoreCompanion(mutate(hitFor('holding-gain')))
    expect(result.hitScene).toBeNull()
    expect(Object.values(result.scores)).toEqual(Array(6).fill(0))
  })

  it('does not score held positions when age or cost is unknown, or just opened', () => {
    const sample = hitFor('holding-gain')
    for (const change of [{ holdingDays: null }, { holdingDays: 1 }, { account: { ...sample.account!, costPrice: null } }]) {
      expect(scoreCompanion({ ...sample, ...change }).scores['holding-gain']).toBe(0)
    }
  })

  it('rejects insufficient actionable trade details and zero-width range', () => {
    expect(scoreCompanion({ ...hitFor('high-entry'), recentTrade: { ...hitFor('high-entry').recentTrade!, sharesBefore: null } }).scores['high-entry']).toBe(0)
    expect(scoreCompanion({ ...hitFor('recent-sale'), recentTrade: { ...hitFor('recent-sale').recentTrade!, sharesBefore: null } }).scores['recent-sale']).toBe(0)
    expect(scoreCompanion({ ...hitFor('cash-wait'), bars: Array.from({ length: 60 }, (_, i) => ({ ...makeBars()[i]!, high: 100, low: 100, open: 100, close: 100 })) }).hitScene).toBeNull()
  })

  it('uses only pre-current-day bars and caps the scoring window at 60', () => {
    const sample = hitFor('holding-gain'), future: Bar = { ...sample.bars.at(-1)!, date: currentDate, close: 999, high: 999 }
    const before = scoreCompanion(sample)
    expect(scoreCompanion({ ...sample, bars: [...sample.bars, future] })).toEqual(before)
    expect(scoreCompanion({ ...sample, bars: [...sample.bars.slice(-59), future] }).rejection).toBe('insufficient-data')
  })

  it('cash-wait requires five completed earlier bars since the last trade', () => {
    const sample = hitFor('cash-wait')
    const fourBarsAgo: TradeView = { ...buy, date: sample.bars.at(-5)!.date }
    const fiveBarsAgo: TradeView = { ...buy, date: sample.bars.at(-6)!.date }
    expect(scoreCompanion({ ...sample, tradeCount: 1, trades: [fourBarsAgo] }).scores['cash-wait']).toBe(0)
    expect(scoreCompanion({ ...sample, tradeCount: 1, trades: [fiveBarsAgo] }).hitScene).toBe('cash-wait')
    expect(countCompletedBarsSinceLastTrade(sample.bars, currentDate, { ...buy, date: currentDate })).toBe(0)
    expect(countCompletedBarsSinceLastTrade(sample.bars, currentDate, null)).toBe(sample.bars.length)
  })

  it('clamps entry position contribution to a maximum of 15 points', () => {
    for (const scene of ['high-entry', 'low-entry'] as const) {
      const bars = makeBars()
      bars[0] = { ...bars[0]!, open: 100, close: 100, high: 120, low: 80 }
      const tail = scene === 'high-entry' ? [110.75, 111.5, 112.6, 113.7, 114.8, 115.31] : [88.31, 87.6, 86.9, 86.2, 85.5, 84.69]
      for (let index = 0; index < tail.length; index++) {
        const close = tail[index]!, old = bars[54 + index]!
        bars[54 + index] = { ...old, open: close, close, high: close + 0.01, low: close - 0.01 }
      }
      const price = tail.at(-1)!
      const trade: TradeView = { ...buy, price }
      const sample = input({ bars, trades: [trade], tradeCount: 1,
        account: { cash: 0, shares: 100, availableShares: 100, costPrice: price, marketValue: 10_000, equity: 10_000 },
        recentTrade: { trade, at: 199_000, sharesBefore: 0 } })
      const position = (price - 80) / 40
      const fiveDayReturn = tail.at(-1)! / tail[0]! - 1
      const rangePoints = scene === 'high-entry' ? ((position - 0.8) / 0.2) * 25 : ((0.2 - position) / 0.2) * 25
      const movePoints = ((Math.abs(fiveDayReturn) - 0.04) / 0.08) * 30
      expect(scoreCompanion(sample).scores[scene]).toBeCloseTo(30 + rangePoints + movePoints + 15, 1)
    }
  })

  it('measures cash-wait compression on the recent 20 completed bars', () => {
    const sample = hitFor('cash-wait')
    sample.bars[0] = { ...sample.bars[0]!, high: 150, low: 50 }
    expect(scoreCompanion(sample).hitScene).toBe('cash-wait')
  })

  it('does not pop the highest candidate below its threshold', () => {
    const sample = input({ account: { cash: 9_000, shares: 100, availableShares: 100, costPrice: 100, marketValue: 10_260, equity: 19_260 },
      peakEquity: 19_260, holdingDays: 8 })
    const result = scoreCompanion(sample)
    expect(result.scores['holding-gain']).toBeGreaterThan(0)
    expect(result.scores['holding-gain']).toBeLessThan(74)
    expect(result.hitScene).toBeNull()
    expect(result.rejection).toBe('below-threshold')
  })
  it('requires threshold and margin; only the unique highest qualified scene is returned', () => {
    const nearTie = { ...hitFor('holding-loss'), bars: makeBars('overlap') }
    const event: TradeView = { ...buy, side: 'sell', price: nearTie.bars.at(-1)!.close, shares: 75 }
    const result = scoreCompanion({ ...nearTie, account: { ...nearTie.account!, shares: 25, marketValue: 25 * event.price, equity: 100_000 },
      peakEquity: 100_000, recentTrade: { trade: event, at: nearTie.now, sharesBefore: 100 }, trades: [event] })
    expect(result.scores['holding-loss']).toBeGreaterThanOrEqual(74)
    expect(result.scores['recent-sale']).toBeGreaterThanOrEqual(72)
    expect(result.hitScene).toBeNull()
    expect(result.rejection).toBe('ambiguous')
    expect(scoreCompanion(hitFor('holding-gain')).hitScene).toBe('holding-gain')
  })

  it('empty scene quote pool cannot trigger a scene', () => {
    expect(scoreCompanion(hitFor('holding-gain'), { availableTopics: [] }).hitScene).toBeNull()
    expect(scoreCompanion(hitFor('holding-gain'), { availableTopics: [] }).rejection).toBe('empty-quote-pool')
  })
})

describe('global quote delivery gates', () => {
  const result = scoreCompanion(hitFor('holding-gain'))
  const state = { enabled: true, trainingRunning: true, dialogOpen: false, hovering: false, now: 200_000,
    lastAt: -Infinity, lastScene: null as CompanionSceneId | null, lastSceneAt: -Infinity, shown: 0 }
  it.each([
    ['disabled', { enabled: false }], ['not running', { trainingRunning: false }], ['dialog', { dialogOpen: true }],
    ['hovering', { hovering: true }], ['global cooldown', { lastAt: 150_001 }], ['same-scene cooldown', { lastScene: 'holding-gain' as const, lastSceneAt: 150_001 }],
  ] as const)('%s suppresses a qualified scene', (_, override) => {
    expect(canPresentCompanion(result, { ...state, ...override })).toBe(false)
  })
  it('90-second global cooldown and 15-minute repeat; maxPerSession defaults unlimited', () => {
    expect(COMPANION_CONFIG.maxPerSession).toBe(Infinity)
    expect(canPresentCompanion(result, state)).toBe(true)
    expect(canPresentCompanion(result, { ...state, now: 90_001, lastAt: 0 })).toBe(true)
    expect(canPresentCompanion(result, { ...state, now: 900_001, lastScene: 'holding-gain', lastSceneAt: 0 })).toBe(true)
    expect(canPresentCompanion(result, { ...state, shown: 1, maxPerSession: 1 })).toBe(false)
  })
})

it('quote picker keeps greeting support and shuffles independently by topic without immediate repetition', () => {
  expect(startupGreeting(9, ['一起慢慢来'], () => 0)).toContain('一起慢慢来')
  const picker = createSceneQuotePicker(COMPANION_QUOTES, () => .25)
  for (const scene of COMPANION_SCENES) {
    const first = picker.pick(scene.topic), second = picker.pick(scene.topic)
    expect(first).toBeTruthy(); expect(second).toBeTruthy()
    expect(second).not.toBe(first)
    expect(COMPANION_QUOTES.filter(item => item.topic === scene.topic).map(item => item.text)).toContain(first)
  }
  for (const quote of COMPANION_QUOTES) expect(Object.keys(quote).sort()).toEqual(['id', 'text', 'topic'])
  expect(COMPANION_QUOTES.every(quote => quote.text.trim().length > 0 && quote.text.length <= 240)).toBe(true)
})

it('companion and kitten settings remain independent, persistent, and closed only by zero', () => {
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
  expect(readCompanionEnabledPref(storage)).toBe(true); expect(readKittenMotionPref(storage)).toBe(true)
  writeCompanionEnabledPref(storage, false); writeKittenMotionPref(storage, false)
  expect(values.get('trainer_companion_enabled')).toBe('0'); expect(values.get('trainer_kitten_motion')).toBe('0')
  values.set('trainer_companion_enabled', '1'); values.set('trainer_kitten_motion', 'bad')
  expect(readCompanionEnabledPref(storage)).toBe(true); expect(readKittenMotionPref(storage)).toBe(true)
  writeCompanionEnabledPref(storage, true); writeKittenMotionPref(storage, true)
  expect(values.get('trainer_companion_enabled')).toBe('1'); expect(values.get('trainer_kitten_motion')).toBe('1')
})

describe('kitten role host', () => {
  function setup(mounted = true) {
    const animations: {
      selector: string; frames: Keyframe[]; timing: KeyframeAnimationOptions
      startTime: number | null; onfinish: (() => void) | null; cancel(): void; cancelled: boolean
    }[] = []
    const attrs = new Map<string, string>()
    const element = (selector: string) => ({ animate(frames: Keyframe[], timing: KeyframeAnimationOptions) {
      const animation = { selector, frames, timing, startTime: null, onfinish: null, cancelled: false, cancel() { this.cancelled = true } }
      animations.push(animation)
      return animation
    } })
    const mount = {
      ownerDocument: { timeline: { currentTime: 42 } },
      setAttribute: (key: string, value: string) => attrs.set(key, value), removeAttribute: (key: string) => attrs.delete(key),
      querySelector: element, querySelectorAll: (selector: string) => [element(selector)],
    } as unknown as HTMLElement
    const stage: CharacterFxStage = { mount: () => mounted ? mount : null, rect: () => ({ left: 0, top: 0, width: 52, height: 52 }) }
    return { host: createCharacterFxHost(kittenFxEffect, () => stage), animations, attrs }
  }
  it('plays one slot with a shared clock and cancellation removes every track immediately', () => {
    const { host, animations, attrs } = setup()
    host.start({ phase: 'hover', expression: 'happy' })
    expect(host.busy).toBe(true); expect(host.playing).toBe(true)
    expect(animations.length).toBeGreaterThan(1); expect(animations.every(animation => animation.startTime === 42)).toBe(true)
    expect(attrs.get('data-kitten-animating')).toBe('true')
    expect(attrs.get('data-kitten-phase')).toBe('hover')
    if (!fxGateAllows({ enabled: false, panelOpen: false })) host.cancel()
    host.cancel(); host.cancel()
    expect(animations.every(animation => animation.cancelled && !animation.onfinish)).toBe(true)
    expect(attrs.has('data-kitten-animating')).toBe(false); expect(host.busy).toBe(false)
    expect(attrs.has('data-kitten-phase')).toBe(false)
  })
  it('cannot mount, does not play; occupied start replaces the existing run without queueing', () => {
    const missing = setup(false); missing.host.start({ phase: 'enter', expression: 'neutral' })
    expect(missing.host.busy).toBe(false); expect(missing.animations).toHaveLength(0)
    const live = setup(); live.host.start({ phase: 'hover', expression: 'happy' }); const firstCount = live.animations.length
    expect(firstCount).toBeGreaterThan(0)
    live.host.start({ phase: 'switch', expression: 'thanks' })
    expect(live.host.busy).toBe(true)
    expect(live.animations.slice(0, firstCount).every(item => item.cancelled && !item.onfinish)).toBe(true)
    expect(live.animations.length).toBeGreaterThan(firstCount)
    expect(live.attrs.get('data-kitten-animating')).toBe('true')
    expect(live.attrs.get('data-kitten-phase')).toBe('switch')
  })
  it('natural finish returns the slot; disabled gate is handled by caller and cancellation is idempotent', () => {
    const { host, animations, attrs } = setup()
    host.start({ phase: 'switch', expression: 'calm' }); animations[0]!.onfinish?.()
    expect(host.busy).toBe(false); expect(attrs.has('data-kitten-animating')).toBe(false)
    expect(animations.every(item => item.cancelled)).toBe(true)
    host.cancel()
  })
  it.each([
    ['enter', 340, 'land', 'head'], ['land', 240, 'breathe', 'feet'],
    ['breathe', 3200, 'blink', 'chest'], ['blink', 180, 'swish', 'lids'], ['swish', 920, 'breathe', 'tail'],
    ['hover', 560, null, 'paws'], ['switch', 440, null, 'eyes'], ['rest', 560, 'breathe', 'paws'],
  ] as const)('%s uses its own pose and only advances from the live clock', (phase, duration, next, part) => {
    const { host, animations, attrs } = setup()
    const calls: string[] = []
    host.start({ phase, previous: 'thanks', expression: phase === 'hover' ? 'happy' : phase === 'switch' ? 'excited' : 'neutral', next: value => calls.push(value) })
    expect(attrs.get('data-kitten-phase')).toBe(phase)
    expect(animations.some(a => a.selector.includes(`data-kitten-${part}`))).toBe(true)
    expect(animations.every(a => a.startTime === 42 && a.timing.duration === duration && a.timing.easing)).toBe(true)
    expect(animations.every(a => a.selector.includes('data-kitten-') && a.frames.length >= 2)).toBe(true)
    expect(animations.filter(a => a.onfinish)).toHaveLength(1)
    expect(calls).toEqual([])
    animations[0]!.onfinish!()
    expect(host.busy).toBe(false)
    expect(calls).toEqual(next ? [next] : [])
  })
  it('idle motion turns the head and sways the drawn tail without rescaling the button', () => {
    const { host, animations } = setup()
    host.start({ phase: 'swish', expression: 'neutral' })
    const frames = (part: string) => animations.find(a => a.selector === `[data-kitten-${part}]`)!.frames
    expect(frames('head').map(f => f['--kitten-angle'])).toEqual(['0deg', '4deg', '0deg'])
    expect(frames('tail').map(f => f.transform)).toEqual(['none', 'rotate(-12deg)', 'none'])
    expect(animations.flatMap(a => a.frames).some(f => String(f.transform).includes('scale'))).toBe(false)
    host.cancel()
  })
  it('switch overshoots with a vector offset, then resting a quote relaxes the eyes without inventing raised paws', () => {
    const { host, animations } = setup()
    host.start({ phase: 'switch', expression: 'concerned' })
    const bounce = animations.find(a => a.selector === '[data-kitten-body]')!.frames
    expect(bounce.map(f => f['--kitten-y'])).toEqual(['1px', '-1.2px', '0px'])
    expect(bounce[0]!['--kitten-fade']).toBeLessThan(1)
    host.start({ phase: 'rest', previous: 'concerned', expression: 'neutral' })
    const targets = animations.filter(a => !a.cancelled).map(a => a.selector)
    expect(targets).toContain('[data-kitten-relaxed]')
    expect(targets).not.toContain('[data-kitten-paws]')
    host.cancel()
  })
  it('an idle loop can be replaced mid-breath without stale completion stealing the new slot', () => {
    const { host, animations, attrs } = setup()
    const phases: KittenPhase[] = []
    function start(phase: KittenPhase) {
      phases.push(phase)
      host.start({ phase, expression: 'neutral', next: start })
    }
    start('enter')
    for (let i = 0; i < 5; i++) animations.find(a => a.onfinish)!.onfinish!()
    expect(phases).toEqual(['enter', 'land', 'breathe', 'blink', 'swish', 'breathe'])
    const stale = animations.find(a => a.onfinish)!.onfinish!
    host.start({ phase: 'hover', expression: 'happy' })
    stale()
    expect(attrs.get('data-kitten-phase')).toBe('hover')
    expect(phases).toHaveLength(6)
    host.cancel()
    expect(animations.every(a => a.cancelled)).toBe(true)
  })
})

describe('recent trade evidence selection', () => {
  it('returns no evidence for zero or ambiguous new trades', () => {
    const second: TradeView = { ...buy, seq: 2, side: 'sell' }
    expect(selectRecentTrade([], 0, 0, 10)).toBeNull()
    expect(selectRecentTrade([buy, second], 0, 0, 10)).toBeNull()
  })

  it('uses the previous sample share count only for exactly one new trade', () => {
    expect(selectRecentTrade([buy], 0, 250, 10)).toEqual({ trade: buy, at: 10, sharesBefore: 250 })
  })

  it('rejects sequence rollback, repeated sequence, and unknown baseline', () => {
    expect(selectRecentTrade([buy], 2, 100, 10)).toBeNull()
    expect(selectRecentTrade([{ ...buy, seq: 2 }, { ...buy, seq: 2 }], 0, 100, 10)).toBeNull()
    expect(selectRecentTrade([buy], null, 100, 10)).toBeNull()
  })
})
