import { DatabaseSync } from 'node:sqlite'
import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerApi } from '../src/api.js'
import { createConfirmedRandomTraining } from './confirmed-random.js'
import { deshiftDateString } from '../src/train/random-mode.js'
import { migrateDatabase } from '../src/db.js'
import type { AppConfig } from '../src/config.js'

// 涨停起点模式：合成日线夹具（显式 OHLC），覆盖随机模式的三种维度、板块/ST 过滤、
// 起点筛选与用户训练周期、持久化标签与错误口径。期望值由本文件夹具独立推算。

const encryptedGbbqRecord = Buffer.from('9a7f1ae8eafde7194156de939ea709c237a8c90d0924e4d63f00000000', 'hex')

function barRecord(date: string, open: number, high: number, low: number, close: number, volume = 100_000): Buffer {
  const buffer = Buffer.alloc(32)
  buffer.writeInt32LE(Number(date.replaceAll('-', '')), 0)
  buffer.writeInt32LE(Math.round(open * 100), 4)
  buffer.writeInt32LE(Math.round(high * 100), 8)
  buffer.writeInt32LE(Math.round(low * 100), 12)
  buffer.writeInt32LE(Math.round(close * 100), 16)
  buffer.writeFloatLE(close * 1_000_000, 20)
  buffer.writeInt32LE(volume, 24)
  return buffer
}

function weekdayDates(from: string, count: number): string[] {
  const out: string[] = []
  const cursor = new Date(`${from}T00:00:00Z`)
  while (out.length < count) {
    const day = cursor.getUTCDay()
    if (day !== 0 && day !== 6) out.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return out
}

const DATES = weekdayDates('2024-01-02', 200)

function plusMonths(date: string, months: number): string {
  const cursor = new Date(`${date}T00:00:00Z`)
  cursor.setUTCMonth(cursor.getUTCMonth() + months)
  return cursor.toISOString().slice(0, 10)
}

/** 与实现同口径：起点当日起、到 addMonths(start, months) 为止的全部夹具日线。 */
function windowFor(startDate: string, months: number): string[] {
  const end = plusMonths(startDate, months)
  return DATES.filter(date => date >= startDate && date <= end)
}

/** 前 60 根平盘 10.00，第 60 根（下标）收 11.00 涨停，下一根收 10.80，之后平盘。 */
function limitUpBars(): Buffer[] {
  return DATES.map((date, index) => {
    if (index === 60) return barRecord(date, 10.1, 11, 10, 11)
    if (index === 61) return barRecord(date, 11, 11.2, 10.7, 10.8)
    return barRecord(date, 10, 10, 10, 10)
  })
}

// 服务器选股需 200 根预热，保留原事件与训练周期，并附加不足预热的对照股。
const warmup = weekdayDates('2023-01-02', 140).map(date => barRecord(date, 10, 10, 10, 10))
const STOCKS = [
  { market: 'sh', code: '600001', name: 'ALPHA', bars: [...warmup, ...limitUpBars()] },
  { market: 'sz', code: '000002', name: 'BETA', bars: DATES.map(date => barRecord(date, 10, 10, 10, 10)) },
  { market: 'sh', code: '600003', name: 'ST-GAMMA', bars: [...warmup, ...limitUpBars()] },
  { market: 'sh', code: '600004', name: 'SHORT', bars: limitUpBars() },
]

interface Fixture {
  root: string
  database: DatabaseSync
  config: AppConfig
  app: ReturnType<typeof Fastify>
}

async function createFixture(stocks = STOCKS): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'tdx-limit-up-'))
  for (const market of new Set(stocks.map(stock => stock.market))) {
    await mkdir(join(root, 'vipdoc', market, 'lday'), { recursive: true })
  }
  await mkdir(join(root, 'T0002', 'hq_cache'), { recursive: true })
  for (const stock of stocks) {
    await writeFile(join(root, 'vipdoc', stock.market, 'lday', `${stock.market}${stock.code}.day`), Buffer.concat(stock.bars))
  }
  const gbbq = Buffer.alloc(4 + encryptedGbbqRecord.length)
  gbbq.writeUInt32LE(1, 0)
  encryptedGbbqRecord.copy(gbbq, 4)
  await writeFile(join(root, 'T0002', 'hq_cache', 'gbbq'), gbbq)
  await writeFile(join(root, 'T0002', 'hq_cache', 'pttab.dat'), stocks.map(stock => `${stock.market},${stock.code},${stock.name}`).join('\r\n'), 'utf8')
  const database = new DatabaseSync(':memory:')
  migrateDatabase(database)
  const config: AppConfig = { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: root }
  const app = Fastify()
  await registerApi(app, config, database)
  return { root, database, config, app }
}

async function withFixture(run: (fixture: Fixture) => Promise<void>, stocks?: typeof STOCKS): Promise<void> {
  const fixture = await createFixture(stocks)
  try {
    await run(fixture)
  } finally {
    await fixture.app.close()
    fixture.database.close()
    await rm(fixture.root, { recursive: true, force: true })
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('limit-up start random training', () => {
  it('random_stock finds the only eligible limit-up stock and hides its identity', async () => {
    await withFixture(async ({ database, config }) => {
      vi.setSystemTime(new Date('2026-10-05T07:01:00Z'))
      const training = await createConfirmedRandomTraining(database, config, {
        dimension: 'random_stock', limitUpStart: true, random: () => 0,
      })
      const expected = windowFor(DATES[60], 3)
      expect(training.startDate).toBe(DATES[60])
      expect(training.plannedEnd).toBe(expected[expected.length - 1])
      expect(training.range?.barCount).toBe(expected.length)
      expect(expected.length).toBeGreaterThan(20)
      expect(training.limitUpStart).toBe(true)
      expect(training.code).toBeNull()
      expect(training.name).toBeNull()
      expect(training.random).toMatchObject({ dimension: 'random_stock', hideStock: true })
    })
  })

  it('uses the selected six-month period from the limit-up day close and keeps the label after reload', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(new Date('2026-10-05T07:01:00Z'))
      const response = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_stock', limitUpStart: true, window_months: 6 },
      })
      expect(response.statusCode).toBe(201)
      const { pending } = response.json()
      expect(pending).toMatchObject({ code: null, name: null, hideStock: true, hideTime: false, startDate: DATES[60], tierLabel: '6个月', limitUpStart: true })
      const base = `/api/trainings/random/${pending.draftId}`
      const preview = (await app.inject({ url: base + '/bars' })).json()
      expect(preview.bars.map((bar: { date: string }) => bar.date)).toEqual([...weekdayDates('2023-01-02', 140), ...DATES.slice(0, 60)])
      const again = (await app.inject({ method: 'POST', url: base + '/reroll' })).json().pending
      expect(again.notices.join('')).toMatch(/1 只.*放回/)
      const confirmed = await app.inject({ method: 'POST', url: base + '/confirm' })
      expect(confirmed.statusCode).toBe(201)
      const training = confirmed.json().training as {
        startDate: string; plannedEnd: string; limitUpStart?: boolean
        range: { barCount: number; notes: string[] }
      }
      const expected = windowFor(DATES[60], 6)
      expect(training.startDate).toBe(DATES[60])
      expect(training.plannedEnd).toBe(expected[expected.length - 1])
      expect(training.range.barCount).toBe(expected.length)
      expect(training.range.barCount).toBeGreaterThan(20)
      expect(training.limitUpStart).toBe(true)
      expect(training.range.notes.join('\n')).toContain('涨停起点模式')
      expect(training.range.notes.join('\n')).toContain('训练周期 6 个自然月')
      const row = database.prepare('SELECT limit_up_start FROM trainings WHERE id = 1').get() as { limit_up_start: number }
      expect(row.limit_up_start).toBe(1)
      const detail = await app.inject({ method: 'GET', url: '/api/trainings/1' })
      expect(detail.statusCode).toBe(200)
      expect((detail.json().training as { limitUpStart?: boolean }).limitUpStart).toBe(true)
    })
  })

  it('starts an open+close session at the limit-up day close without leaking the next day', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(new Date('2026-10-05T07:01:00Z'))
      const created = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: {
          dimension: 'random_time', code: '600001', limitUpStart: true,
          window_months: 3, clock_mode: 'open_close',
        },
      })
      expect(created.statusCode).toBe(201)
      const readRow = () => database.prepare(
        'SELECT "current_date" AS currentDate, current_phase AS phase, current_open AS open, current_close AS close FROM trainings WHERE id = 1',
      ).get() as { currentDate: string; phase: string; open: number | null; close: number | null }
      expect(readRow()).toMatchObject({ phase: 'close', open: null, close: 11 })
      const advanced = await app.inject({ method: 'POST', url: '/api/trainings/1/next', payload: {} })
      expect(advanced.statusCode).toBe(200)
      expect(readRow()).toMatchObject({ phase: 'open', open: 11, close: null })
    })
  })

  it('supports random_time with a fixed stock', async () => {
    await withFixture(async ({ database, config }) => {
      vi.setSystemTime(new Date('2026-10-05T07:01:00Z'))
      const byTime = await createConfirmedRandomTraining(database, config, {
        dimension: 'random_time', code: '600001', limitUpStart: true, window_months: 3, random: () => 0,
      })
      // random_time 偏移伪日期；用会话偏移反推，证明起点恰为涨停日 E 收盘。
      const byTimeOffset = (database.prepare('SELECT random_time_offset_days FROM trainings WHERE id = 1').get() as { random_time_offset_days: number }).random_time_offset_days
      expect(deshiftDateString(byTime.startDate, byTimeOffset)).toBe(DATES[60])
      expect(byTime.range?.barCount).toBe(windowFor(DATES[60], 3).length)
      expect(byTime.range?.barCount).toBeGreaterThan(20)
      expect(byTime.limitUpStart).toBe(true)
      expect(byTime.code).toBe('600001')
    })
  })

  it('supports random_both with a server-picked stock', async () => {
    await withFixture(async ({ database, config }) => {
      vi.setSystemTime(new Date('2026-10-05T07:01:00Z'))
      const byBoth = await createConfirmedRandomTraining(database, config, {
        dimension: 'random_both', limitUpStart: true, window_bars: 60, random: () => 0,
      })
      expect(byBoth.range?.barCount).toBe(60)
      const byBothOffset = (database.prepare('SELECT random_time_offset_days FROM trainings WHERE id = 1').get() as { random_time_offset_days: number }).random_time_offset_days
      expect(deshiftDateString(byBoth.startDate, byBothOffset)).toBe(DATES[60])
      expect(byBoth.code).toBeNull()
      expect(byBoth.name).toBeNull()
      expect(byBoth.limitUpStart).toBe(true)
      expect(byBoth.random).toMatchObject({ dimension: 'random_both', hideStock: true })
    })
  })

  it('searches only limit-up events from the recent five years', async () => {
    await withFixture(async ({ app }) => {
      // 夹具事件在 2024-03；把“现在”推到 2032-10，最近 5 年从 2027-10 起，事件应被排除。
      vi.setSystemTime(new Date('2032-10-05T07:01:00Z'))
      const response = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', limitUpStart: true },
      })
      expect(response.statusCode).toBe(422)
      expect(response.json().code).toBe('LIMIT_UP_POOL_EMPTY')
      expect(response.json().error).toContain('最近 5 年')
    }, [STOCKS[0]])
  })

  it('rejects ST stocks and an empty event pool with a business error', async () => {
    await withFixture(async ({ app }) => {
      vi.setSystemTime(new Date('2026-10-05T07:01:00Z'))
      const response = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600003', limitUpStart: true },
      })
      expect(response.statusCode).toBe(422)
      expect(response.json().code).toBe('LIMIT_UP_POOL_EMPTY')
      expect(response.json().error).toContain('ST')
    }, [STOCKS[2]])
  })

  it('rejects start/end dates and non-boolean flags, but accepts a user-selected period', async () => {
    await withFixture(async ({ app }) => {
      for (const payload of [
        { dimension: 'random_stock', limitUpStart: true, start_date: '2025-01-02' },
        { dimension: 'random_stock', limitUpStart: true, end_date: '2026-10-01' },
        { dimension: 'random_stock', limitUpStart: true, window_bars: 20 },
        { dimension: 'random_stock', limitUpStart: 'yes' },
      ]) {
        const response = await app.inject({ method: 'POST', url: '/api/trainings/random', payload })
        expect(response.statusCode).toBe(400)
      }
      const accepted = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_stock', limitUpStart: true, window_months: 3 },
      })
      expect(accepted.statusCode).toBe(201)
      expect(accepted.json().pending.limitUpStart).toBe(true)
      expect(accepted.json()).not.toHaveProperty('training')
    })
  })

  it('skips events that cannot fit the selected window instead of truncating it', async () => {
    await withFixture(async ({ app }) => {
      vi.setSystemTime(new Date('2026-10-05T07:01:00Z'))
      const response = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', limitUpStart: true, window_bars: 200 },
      })
      expect(response.statusCode).toBe(422)
      expect(response.json().code).toBe('LIMIT_UP_POOL_EMPTY')
    })
  })
})

// ===== 纯函数口径：板块、涨跌幅、涨停价取整与事件过滤 =====
import { boardOf, findLimitUpEvents, limitPctFor, limitPriceCents } from '../src/train/limit-up.js'
import type { DayBar } from '../src/tdx/dayfile.js'
import type { AdjustmentEvent } from '../src/tdx/gbbq.js'

function bar(date: string, open: number, high: number, low: number, close: number, volume = 100_000): DayBar {
  return { date, open, high, low, close, amount: close * 1_000_000, volume }
}

function flatBars(count = 41): DayBar[] {
  return DATES.slice(0, count).map(date => bar(date, 10, 10, 10, 10))
}

function eventAt(date: string): AdjustmentEvent {
  return { market: 'sh', code: '600519', date, category: 1, dividend: 0.1 }
}

describe('limit-up board and price rules', () => {
  it('classifies the A-share boards and excludes BSE from events', () => {
    expect(boardOf('600519')).toBe('sh_main')
    expect(boardOf('601318')).toBe('sh_main')
    expect(boardOf('000001')).toBe('sz_main')
    expect(boardOf('002594')).toBe('sz_main')
    expect(boardOf('300750')).toBe('chinext')
    expect(boardOf('301236')).toBe('chinext')
    expect(boardOf('688981')).toBe('star')
    expect(boardOf('689009')).toBe('star')
    expect(boardOf('830799')).toBe('bse')
    expect(boardOf('920001')).toBe('bse')
    expect(boardOf('430047')).toBe('bse')
    expect(boardOf('900901')).toBe('other')
    expect(findLimitUpEvents('830799', flatBars(), [])).toEqual([])
  })

  it('uses 10% for main boards, 20% for ChiNext after 2020-08-24 and STAR, 30% for BSE', () => {
    expect(limitPctFor('600519', '2024-01-02')).toBe(10)
    expect(limitPctFor('000001', '2024-01-02')).toBe(10)
    expect(limitPctFor('300750', '2020-08-21')).toBe(10)
    expect(limitPctFor('300750', '2020-08-24')).toBe(20)
    expect(limitPctFor('688981', '2024-01-02')).toBe(20)
    expect(limitPctFor('830799', '2024-01-02')).toBe(30)
    expect(limitPctFor('900901', '2024-01-02')).toBeNull()
  })

  it('rounds the limit price to cents from the previous close', () => {
    expect(limitPriceCents(12.34, 10)).toBe(1357)
    expect(limitPriceCents(10.05, 10)).toBe(1106)
    expect(limitPriceCents(12.34, 20)).toBe(1481)
    expect(limitPriceCents(9.99, 10)).toBe(1099)
  })
})

describe('limit-up event filtering', () => {
  it('finds a 10% limit-up and starts from the limit-up day close', () => {
    const bars = flatBars()
    bars[20] = bar(DATES[20], 10.2, 11, 10.1, 11)
    bars[21] = bar(DATES[21], 10.9, 10.9, 10.7, 10.8)
    const events = findLimitUpEvents('600519', bars, [])
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      eventIndex: 20, startIndex: 20, eventDate: DATES[20], startDate: DATES[20],
      nextIndex: 21, nextDate: DATES[21], limitPct: 10, oneWord: false,
    })
  })

  it('marks a ChiNext one-word board at 20%', () => {
    const bars = flatBars(50)
    bars[25] = bar(DATES[25], 12, 12, 12, 12)
    bars[26] = bar(DATES[26], 11.8, 11.9, 11.4, 11.5)
    const events = findLimitUpEvents('300750', bars, [])
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ eventIndex: 25, limitPct: 20, oneWord: true })
  })

  it('rejects consecutive boards, a next-day limit-up close and a next-day halt', () => {
    const consecutive = flatBars(45)
    consecutive[20] = bar(DATES[20], 10.2, 11, 10.1, 11)
    consecutive[21] = bar(DATES[21], 11.2, 12.1, 11.1, 12.1)
    consecutive[22] = bar(DATES[22], 11.6, 11.8, 11.4, 11.5)
    expect(findLimitUpEvents('600519', consecutive, [])).toEqual([])

    const startAtLimit = flatBars()
    startAtLimit[20] = bar(DATES[20], 10.2, 11, 10.1, 11)
    startAtLimit[21] = bar(DATES[21], 11.2, 12.1, 11.1, 12.1)
    expect(findLimitUpEvents('600519', startAtLimit, [])).toEqual([])

    const halted = flatBars()
    halted[20] = bar(DATES[20], 10.2, 11, 10.1, 11)
    halted[21] = bar(DATES[21], 10.9, 10.9, 10.7, 10.8, 0)
    expect(findLimitUpEvents('600519', halted, [])).toEqual([])
  })

  it('rejects event or next-day dates with rights events and events without 20 prior bars', () => {
    const bars = flatBars()
    bars[20] = bar(DATES[20], 10.2, 11, 10.1, 11)
    bars[21] = bar(DATES[21], 10.9, 10.9, 10.7, 10.8)
    expect(findLimitUpEvents('600519', bars, [eventAt(DATES[20])])).toEqual([])
    expect(findLimitUpEvents('600519', bars, [eventAt(DATES[21])])).toEqual([])

    const early = flatBars()
    early[19] = bar(DATES[19], 10.2, 11, 10.1, 11)
    early[20] = bar(DATES[20], 10.9, 10.9, 10.7, 10.8)
    expect(findLimitUpEvents('600519', early, [])).toEqual([])
  })

  it('honours fromDate and does not impose a fixed 20-bar window', () => {
    const bars = flatBars()
    bars[20] = bar(DATES[20], 10.2, 11, 10.1, 11)
    bars[21] = bar(DATES[21], 10.9, 10.9, 10.7, 10.8)
    expect(findLimitUpEvents('600519', bars, [], { fromDate: DATES[21] })).toEqual([])
    expect(findLimitUpEvents('600519', bars, [], { fromDate: DATES[20] })).toHaveLength(1)
    // 事件后只有 19 根可推进日线也仍应返回；窗口长度由调用方按用户训练周期另行截取。
    expect(findLimitUpEvents('600519', bars.slice(0, 40), [])).toHaveLength(1)
  })
})
