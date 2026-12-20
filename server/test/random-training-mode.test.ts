import { createConfirmedRandomTraining } from './confirmed-random.js'
import { DatabaseSync } from 'node:sqlite'
import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerApi } from '../src/api.js'
import { migrateDatabase } from '../src/db.js'
import { auditTrainingSnapshotBindings } from '../src/data/history/binding.js'
import type { AppConfig } from '../src/config.js'

// M7-01 随机训练模式·服务端核心。合成 TDX 夹具，不通真实网络、不碰 8787/8791。
// oracle 独立性：全部期望值由本文件夹具（确定性日线序列）与契约
// docs/verification/2026-10/M7-01/design.md §2 独立推算（addDays 等为测试本地实现，
// 不 import 服务端平移函数）；隐藏断言对整个响应做 deep-walk 子串扫描。

const encryptedGbbqRecord = Buffer.from('9a7f1ae8eafde7194156de939ea709c237a8c90d0924e4d63f00000000', 'hex')

function dayRecord(date: number, open: number, close: number): Buffer {
  const buffer = Buffer.alloc(32)
  buffer.writeInt32LE(date, 0)
  buffer.writeInt32LE(Math.round(open * 100), 4)
  buffer.writeInt32LE(Math.round(close * 100) + 10, 8)
  buffer.writeInt32LE(Math.round(close * 100) - 10, 12)
  buffer.writeInt32LE(Math.round(close * 100), 16)
  buffer.writeFloatLE(close * 1_000_000, 20)
  buffer.writeInt32LE(1_000_000, 24)
  return buffer
}

function records(dates: string[]): Buffer {
  return Buffer.concat(dates.map((date, index) => dayRecord(
    Number(date.replaceAll('-', '')),
    10 + index * 0.1 - 0.05,
    10 + index * 0.1,
  )))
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

const MS_PER_DAY = 86_400_000

/** 测试本地日期平移 oracle（不 import 服务端实现） */
function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, 10)
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MS_PER_DAY)
}

/** RF-04 测试本地自然月加法 oracle（不 import 服务端 addMonths） */
function addMonthsLocal(date: string, months: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const total = year * 12 + (month - 1) + months
  const targetYear = Math.floor(total / 12)
  const targetMonth = (total % 12) + 1
  const daysInTarget = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate()
  const targetDay = Math.min(day, daysInTarget)
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`
}

/** RF-04 契约本地实现：完整 months 自然月跨度（窗末日期不超出数据末日）＋200 根预热＋窗口≥2 根
 *  的可行起始日集合；期望值独立推算，不 import 服务端实现。 */
function contractMonthStarts(dates: string[], months: number, warmup = 200): string[] {
  const last = dates[dates.length - 1]
  const starts: string[] = []
  for (let i = warmup; i < dates.length - 1; i++) {
    const end = addMonthsLocal(dates[i], months)
    if (end > last) break
    if (dates[i + 1] <= end) starts.push(dates[i])
  }
  return starts
}

/** RF-04 契约本地实现：起始日＋自然月跨度对应的窗口日期（末根＝跨度内最后一个交易日） */
function contractMonthWindow(dates: string[], start: string, months: number): string[] {
  const end = addMonthsLocal(start, months)
  return dates.filter(date => date >= start && date <= end)
}

const LONG_DATES = weekdayDates('2024-01-02', 520)
const SHORT_DATES = weekdayDates('2024-01-02', 120)
const MID_DATES = weekdayDates('2024-01-02', 260)

interface FixtureStock { market: 'sh' | 'sz'; code: string; name: string; dates: string[] }

const STOCKS: FixtureStock[] = [
  { market: 'sh', code: '600001', name: 'STOCK-AA', dates: LONG_DATES },
  { market: 'sz', code: '000002', name: 'STOCK-BB', dates: LONG_DATES },
  { market: 'sh', code: '600003', name: 'STOCK-CC', dates: SHORT_DATES },
  { market: 'sh', code: '600005', name: 'STOCK-DD', dates: MID_DATES },
]

const NAME_OF = new Map(STOCKS.map(stock => [`${stock.market}${stock.code}`, stock.name]))

const FIXED_NOW = new Date('2026-10-05T07:01:00Z') // 上海 15:01，全部 2024-2025 夹具日线均为完整数据

interface Fixture {
  root: string
  database: DatabaseSync
  config: AppConfig
  app: ReturnType<typeof Fastify>
}

async function createFixture(stocks: FixtureStock[] = STOCKS): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'tdx-random-mode-'))
  for (const market of new Set(stocks.map(stock => stock.market))) {
    await mkdir(join(root, 'vipdoc', market, 'lday'), { recursive: true })
  }
  await mkdir(join(root, 'T0002', 'hq_cache'), { recursive: true })
  for (const stock of stocks) {
    await writeFile(join(root, 'vipdoc', stock.market, 'lday', `${stock.market}${stock.code}.day`), records(stock.dates))
  }
  const gbbq = Buffer.alloc(4 + encryptedGbbqRecord.length)
  gbbq.writeUInt32LE(1, 0)
  encryptedGbbqRecord.copy(gbbq, 4)
  await writeFile(join(root, 'T0002', 'hq_cache', 'gbbq'), gbbq)
  // pttab.dat 兜底名称表（GBK 文本，ASCII 名称即可提供与代码不同的真实名称 oracle）
  await writeFile(
    join(root, 'T0002', 'hq_cache', 'pttab.dat'),
    stocks.map(stock => `${stock.market},${stock.code},${stock.name}`).join('\r\n'),
    'utf8',
  )
  const database = new DatabaseSync(':memory:')
  migrateDatabase(database)
  const config: AppConfig = { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: root }
  const app = Fastify()
  await registerApi(app, config, database)
  return { root, database, config, app }
}

async function withFixture(run: (fixture: Fixture) => Promise<void>, stocks?: FixtureStock[]): Promise<void> {
  const fixture = await createFixture(stocks)
  try {
    await run(fixture)
  } finally {
    await fixture.app.close()
    fixture.database.close()
    await rm(fixture.root, { recursive: true, force: true })
  }
}

interface TrainingDbRow {
  id: number
  tier: string
  code: string
  name: string
  market: string
  start_date: string
  planned_end: string
  status: string
  blind: number
  range_version: number | null
  range_mode: string | null
  range_bar_count: number | null
  requested_start: string | null
  requested_end: string | null
  random_mode: string | null
  random_time_offset_days: number | null
  created_at: string
  current_date: string | null
}

function trainingRows(database: DatabaseSync): TrainingDbRow[] {
  return database.prepare('SELECT * FROM trainings ORDER BY id').all() as unknown as TrainingDbRow[]
}

function singleTraining(database: DatabaseSync): TrainingDbRow {
  const rows = trainingRows(database)
  expect(rows.length).toBe(1)
  return rows[0]
}

function trainingCount(database: DatabaseSync): number {
  return (database.prepare('SELECT COUNT(*) AS count FROM trainings').get() as unknown as { count: number }).count
}

/** 契约口径的 random_stock 池判定（测试本地独立实现） */
function contractRangePool(start: string, end: string): string[] {
  return STOCKS.filter(stock => {
    const prefix = stock.dates.filter(date => date <= start)
    if (prefix.length < 201) return false // 200 根预热 + 窗首本身
    const last = stock.dates[stock.dates.length - 1]
    if (last < end) return false
    const startBar = prefix[prefix.length - 1]
    return stock.dates.some(date => date > startBar && date <= end)
  }).map(stock => stock.code)
}

afterEach(() => {
  vi.useRealTimers()
})

async function confirmPoolDraw(app: Fixture['app'], payload: Record<string, unknown>) {
  const response = await app.inject({ method: 'POST', url: '/api/trainings/random', payload })
  expect(response.statusCode, response.body).toBe(201)
  expect(response.json()).not.toHaveProperty('training')
  const { pending } = response.json()
  expect(pending).toMatchObject({ dimension: payload.dimension, draftId: expect.any(String) })
  return app.inject({ method: 'POST', url: `/api/trainings/random/${pending.draftId}/confirm` })
}

async function buy(app: Fixture['app'], id: number) {
  const response = await app.inject({ method: 'POST', url: `/api/trainings/${id}/trade`, payload: { side: 'buy', weightPct: 50 } })
  expect(response.statusCode, response.body).toBe(200)
}

describe('POST /api/trainings/random creation', () => {
  it('creates a random_stock training from a valid date window and hides code and name while running', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const pool = contractRangePool('2025-06-02', '2025-09-30')
      expect(pool.sort()).toEqual(['000002', '600001']) // 夹具自证：池恰为两只长历史股票
      const response = await confirmPoolDraw(app, { dimension: 'random_stock', start_date: '2025-06-02', end_date: '2025-09-30' })
      expect(response.statusCode).toBe(201)
      const training = response.json().training
      expect(training.code).toBeNull()
      expect(training.name).toBeNull()
      expect(['sh', 'sz']).toContain(training.market)
      // RF-05：random 对象新增 remainingBars（剩余未推进根数），旧三字段语义不变
      expect(training.random).toEqual({ dimension: 'random_stock', hideStock: true, hideTime: false, remainingBars: expect.any(Number) })
      expect(training.tier).toBe('RANGE')
      expect(training.range.mode).toBe('random')
      expect(training.range.barCount).toBeGreaterThanOrEqual(2)
      const row = singleTraining(database)
      expect(['600001', '000002']).toContain(row.code)
      expect(row.name).toBe(NAME_OF.get(`${row.market}${row.code}`))
      expect(row.random_mode).toBe('random_stock')
      expect(row.random_time_offset_days).toBeNull()
      expect(row.blind).toBe(0)
      expect(row.tier).toBe('RANGE')
      expect(row.range_mode).toBe('random')
      // 池内两只股票共用同一日期序列（LONG_DATES）
      const alignedStart = [...LONG_DATES].reverse().find(date => date <= '2025-06-02')
      expect(row.start_date).toBe(alignedStart)
      expect(row.planned_end).toBe('2025-09-30')
      expect(row.range_bar_count).toBe(LONG_DATES.filter(date => date >= row.start_date && date <= '2025-09-30').length)
      // random_stock 不隐藏时间：响应日期即真实日期
      expect(training.startDate).toBe(row.start_date)
      expect(training.plannedEnd).toBe('2025-09-30')
      expect(training.currentDate).toBe(row.start_date)
    })
  })

  it('creates a random_time training with exact window_bars and shifted dates while code stays visible', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const response = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', window_bars: 10 },
      })
      expect(response.statusCode).toBe(201)
      const training = response.json().training
      expect(training.code).toBe('600001')
      expect(training.name).toBe('STOCK-AA')
      expect(training.random).toEqual({ dimension: 'random_time', hideStock: false, hideTime: true, remainingBars: expect.any(Number) })
      const row = singleTraining(database)
      expect(row.code).toBe('600001')
      expect(row.random_mode).toBe('random_time')
      expect(row.random_time_offset_days).not.toBeNull()
      expect(row.random_time_offset_days).not.toBe(0)
      expect(Math.abs(row.random_time_offset_days as number)).toBeLessThanOrEqual(3650)
      const startIndex = LONG_DATES.indexOf(row.start_date)
      expect(startIndex).toBeGreaterThanOrEqual(200)
      expect(startIndex).toBeLessThanOrEqual(LONG_DATES.length - 10)
      expect(row.planned_end).toBe(LONG_DATES[startIndex + 9])
      expect(row.range_bar_count).toBe(10)
      // 响应日期整体偏移且常数一致
      const offset = daysBetween(row.start_date, training.startDate)
      expect(offset).toBe(row.random_time_offset_days)
      expect(training.plannedEnd).toBe(addDays(row.planned_end, offset))
      expect(training.currentDate).toBe(addDays(row.current_date ?? row.start_date, offset))
      expect(training.range.barCount).toBe(10)
      expect(training.range.startDate).toBe(addDays(row.start_date, offset))
      expect(training.range.endDate).toBe(addDays(row.planned_end, offset))
    })
  })

  it('creates a random_both training hiding both stock identity and time', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const response = await confirmPoolDraw(app, { dimension: 'random_both', window_bars: 10 })
      expect(response.statusCode).toBe(201)
      const training = response.json().training
      expect(training.code).toBeNull()
      expect(training.name).toBeNull()
      expect(training.random).toEqual({ dimension: 'random_both', hideStock: true, hideTime: true, remainingBars: expect.any(Number) })
      const row = singleTraining(database)
      // 契约池：目录 bars ≥ window_bars+200 → 600001/000002/600005
      expect(['600001', '000002', '600005']).toContain(row.code)
      expect(row.random_mode).toBe('random_both')
      expect(row.random_time_offset_days).not.toBeNull()
      const offset = daysBetween(row.start_date, training.startDate)
      expect(offset).toBe(row.random_time_offset_days)
      expect(training.startDate).not.toBe(row.start_date)
    })
  })

  it('rejects with 422 RANDOM_STOCK_UNIVERSE_EMPTY when no stock covers the requested window', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const response = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_stock', start_date: '2025-06-02', end_date: '2030-01-01' },
      })
      expect(response.statusCode).toBe(422)
      expect(response.json().code).toBe('RANDOM_STOCK_UNIVERSE_EMPTY')
      expect(trainingCount(database)).toBe(0)
    })
  })

  it('rejects with 422 RANDOM_STOCK_UNIVERSE_EMPTY for random_both when catalog pool is empty', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const response = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_both', window_bars: 500 },
      })
      expect(response.statusCode).toBe(422)
      expect(response.json().code).toBe('RANDOM_STOCK_UNIVERSE_EMPTY')
      expect(trainingCount(database)).toBe(0)
    })
  })

  it('rejects with 422 RANDOM_WINDOW_NOT_FIT when the stock cannot fit the window with warmup', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const response = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600003', window_bars: 10 },
      })
      expect(response.statusCode).toBe(422)
      expect(response.json().code).toBe('RANDOM_WINDOW_NOT_FIT')
      expect(trainingCount(database)).toBe(0)
    })
  })
})

// RF-04 随机时间维度复用经典训练周期：random_time/random_both 支持 window_months 档位参数
// （1/3/6/12/24，与经典 TIER_MONTHS 同口径），窗口＝「N 个自然月日期跨度、起点随机、
// 跨度完整落在数据内」（不换算固定根数）；window_bars 旧口径保留（自定义根数档）。
describe('RF-04 random window by classic tier months (window_months)', () => {
  it('creates a random_time training whose window is a full 3-month calendar span with random start', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const response = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', window_months: 3 },
      })
      expect(response.statusCode).toBe(201)
      const training = response.json().training
      expect(training.code).toBe('600001')
      expect(training.name).toBe('STOCK-AA')
      expect(training.random).toEqual({ dimension: 'random_time', hideStock: false, hideTime: true, remainingBars: expect.any(Number) })
      // 录制契约冻结（validation.ts RANGE_MODES＋旧五档不得携带 range 元数据）：随机训练 tier 恒为 RANGE 哨兵
      expect(training.tier).toBe('RANGE')
      const row = singleTraining(database)
      const starts = contractMonthStarts(LONG_DATES, 3)
      expect(starts.length, '夹具自证：600001 应存在 3 个月档可行起点').toBeGreaterThan(0)
      expect(starts).toContain(row.start_date)
      const windowDates = contractMonthWindow(LONG_DATES, row.start_date, 3)
      expect(windowDates.length).toBeGreaterThanOrEqual(2)
      expect(row.planned_end).toBe(windowDates[windowDates.length - 1])
      expect(row.range_bar_count).toBe(windowDates.length)
      expect(row.range_mode).toBe('random')
      // 偏移语义与 window_bars 相同：响应日期整体常数偏移
      const offset = daysBetween(row.start_date, training.startDate)
      expect(offset).toBe(row.random_time_offset_days)
      expect(training.plannedEnd).toBe(addDays(row.planned_end, offset))
      expect(training.range.startDate).toBe(addDays(row.start_date, offset))
      expect(training.range.endDate).toBe(addDays(row.planned_end, offset))
      expect(training.range.barCount).toBe(windowDates.length)
      // notes 记录档位口径（月跨度，非根数）
      expect(training.range.notes.join(' ')).toContain('3 个自然月')
    })
  })

  it('picks window_months start deterministically from the injectable rng across the feasible set', async () => {
    await withFixture(async ({ database, config }) => {
      vi.setSystemTime(FIXED_NOW)
      const first = await createConfirmedRandomTraining(database, config, {
        dimension: 'random_time', code: '600001', window_months: 3, random: () => 0,
      })
      expect(first.code).toBe('600001')
      const firstRow = singleTraining(database)
      const starts = contractMonthStarts(LONG_DATES, 3)
      expect(firstRow.start_date).toBe(starts[0]) // rng=0 → 首个可行起点（预热边界之后首个完整跨度起点）
      expect(contractMonthWindow(LONG_DATES, firstRow.start_date, 3).length).toBe(firstRow.range_bar_count)
      await database.prepare('UPDATE trainings SET status = ?').run('settled')
      const tail = await createConfirmedRandomTraining(database, config, {
        dimension: 'random_time', code: '600001', window_months: 3, random: () => 0.999999,
      })
      expect(tail.code).toBe('600001')
      const tailRow = trainingRows(database).at(-1) as TrainingDbRow
      expect(tailRow.start_date).toBe(starts[starts.length - 1]) // rng≈1 → 末个可行起点
      expect(tailRow.random_time_offset_days).not.toBe(0)
      // 时长口径一致：任意可行起点的窗口均为完整 3 个自然月跨度（交易末日 ≤ 跨度末日且 ≥ 跨度起点）
      for (const row of [firstRow, tailRow]) {
        const spanEnd = addMonthsLocal(row.start_date, 3)
        expect(row.planned_end <= spanEnd).toBe(true)
        expect(daysBetween(row.start_date, row.planned_end)).toBeGreaterThanOrEqual(80)
      }
    })
  })

  it('creates a random_both training with window_months picking from stocks that fit the span', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const response = await confirmPoolDraw(app, { dimension: 'random_both', window_months: 1 })
      expect(response.statusCode).toBe(201)
      const training = response.json().training
      expect(training.code).toBeNull()
      expect(training.name).toBeNull()
      expect(training.random).toEqual({ dimension: 'random_both', hideStock: true, hideTime: true, remainingBars: expect.any(Number) })
      const row = singleTraining(database)
      // 契约池：目录中能放下完整 1 个月跨度＋200 预热的股票（600001/000002/600005；600003 预热不足）
      const stock = STOCKS.find(item => item.code === row.code) as FixtureStock
      expect(['600001', '000002', '600005']).toContain(row.code)
      expect(contractMonthStarts(stock.dates, 1)).toContain(row.start_date)
      const windowDates = contractMonthWindow(stock.dates, row.start_date, 1)
      expect(windowDates.length).toBeGreaterThanOrEqual(2)
      expect(row.planned_end).toBe(windowDates[windowDates.length - 1])
      expect(row.range_bar_count).toBe(windowDates.length)
      expect(training.range.barCount).toBe(windowDates.length)
      expect(training.range.notes.join(' ')).toContain('1 个自然月')
    })
  })

  it('keeps the legacy window_bars caliber working alongside window_months', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const response = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', window_bars: 10 },
      })
      expect(response.statusCode).toBe(201)
      const row = singleTraining(database)
      expect(row.range_bar_count).toBe(10) // 旧口径（根数）不回归
      expect(trainingRows(database).length).toBe(1)
    })
  })

  it('settles a window_months training and surfaces it in range rankings under its exact window key', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const created = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', window_months: 3 },
      })
      expect(created.statusCode).toBe(201)
      const row = singleTraining(database)
      await app.inject({ method: 'POST', url: `/api/trainings/${row.id}/settle` })
      const rankings = await app.inject({ method: 'GET', url: '/api/rankings?view=range' })
      expect(rankings.statusCode).toBe(200)
      const groups = rankings.json().rangeGroups as Array<{ key: string; complete: Array<{ id: number }>; earlySettled: Array<{ id: number }> }>
      const group = groups.find(item => item.key === `RANGE:${row.start_date}:${row.planned_end}`)
      expect(group, '月跨度随机训练应按其精确窗口键进入范围排行（tier 哨兵口径不变）').toBeTruthy()
      expect([...(group?.complete ?? []), ...(group?.earlySettled ?? [])].map(item => item.id)).toContain(row.id)
    })
  })

  it('rejects with 422 RANDOM_WINDOW_NOT_FIT when warmup or the full month span cannot fit', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      // 600003＝120 根：预热 200 根即不足
      const warmupCase = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600003', window_months: 1 },
      })
      expect(warmupCase.statusCode).toBe(422)
      expect(warmupCase.json().code).toBe('RANDOM_WINDOW_NOT_FIT')
      // 600005＝260 根：预热足够，但从任何可行起点都无法容纳完整 3 个自然月跨度（数据止于 ~2025-01）
      const spanCase = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600005', window_months: 3 },
      })
      expect(spanCase.statusCode).toBe(422)
      expect(spanCase.json().code).toBe('RANDOM_WINDOW_NOT_FIT')
      expect(contractMonthStarts(MID_DATES, 3), '夹具自证：600005 无完整 3 个月跨度可行起点').toEqual([])
      expect(trainingCount(database)).toBe(0)
    })
  })

  it('rejects window_months misuse with 400 and zero side effects', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const cases: Array<Record<string, unknown>> = [
        { dimension: 'random_time', code: '600001', window_months: 5 }, // 非经典档位月数
        { dimension: 'random_time', code: '600001', window_months: 0 },
        { dimension: 'random_time', code: '600001', window_months: -3 },
        { dimension: 'random_time', code: '600001', window_months: 2.5 },
        { dimension: 'random_time', code: '600001', window_months: '3M' },
        { dimension: 'random_time', code: '600001', window_months: null },
        { dimension: 'random_time', code: '600001', window_months: 3, window_bars: 100 }, // 二选一
        { dimension: 'random_stock', start_date: '2025-06-02', end_date: '2025-09-30', window_months: 3 },
        { dimension: 'random_time', code: '600001', window_months: 3, start_date: '2025-06-02' },
        { dimension: 'random_both', window_months: 12, code: '600001' },
      ]
      for (const payload of cases) {
        const response = await app.inject({ method: 'POST', url: '/api/trainings/random', payload })
        expect(response.statusCode, `payload ${JSON.stringify(payload)} should be 400`).toBe(400)
        expect(response.json().error).toBeTruthy()
        expect(trainingCount(database), `payload ${JSON.stringify(payload)} must not write`).toBe(0)
      }
    })
  })
})

// RF2-01 随机股票维度复用经典训练周期（用户 2026-10-09 报告：随机股票/用户自选时间段
// 也要档位复用）。契约：random_stock 接受 window_months（1/3/6/12/24）——窗口＝「最近
// N 个自然月」，锚点＝数据可用末日（目录 lastDate 最大值，与经典面板 anchorDate＝
// dataStatus.sourceMaxDate 同源：tdxSource 对全部 day 文件取 max）；起始日＝锚点回退
// N 自然月、对齐前方最近交易日，窗末＝起始交易日＋N 自然月（经典 tier 服务端
// plannedEnd 同式，恒 ≤ 锚点）；股票从「数据覆盖到锚点＋预热 200 根」池内随机。
// window_months 与 start_date/end_date 互斥 400；window_bars 对 random_stock 仍 400。
describe('RF2-01 random stock by classic tier months (window_months)', () => {
  /** 契约本地实现：最近 N 自然月档位窗口（锚点＝数据末日 max lastDate）；期望值独立推算 */
  function contractTierStockWindow(dates: string[], months: number, anchorEnd: string): { start: string; window: string[] } {
    const startDateInput = addMonthsLocal(anchorEnd, -months)
    const prefix = dates.filter(date => date <= startDateInput)
    const start = prefix[prefix.length - 1]
    const windowEnd = addMonthsLocal(start, months)
    return { start, window: dates.filter(date => date >= start && date <= windowEnd) }
  }

  it('creates a random_stock tier training whose window is the most recent 3 natural months anchored at data end', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const response = await confirmPoolDraw(app, { dimension: 'random_stock', window_months: 3 })
      expect(response.statusCode).toBe(201)
      const training = response.json().training
      expect(training.random).toEqual({ dimension: 'random_stock', hideStock: true, hideTime: false, remainingBars: expect.any(Number) })
      // 录制契约冻结：随机训练 tier 恒为 RANGE 哨兵
      expect(training.tier).toBe('RANGE')
      const row = singleTraining(database)
      // 档位池＝数据覆盖到锚点（目录 lastDate 最大值）的股票：600001/000002（SHORT/MID 止于更早日期）
      expect(['600001', '000002']).toContain(row.code)
      // 窗口口径：锚点回退 3 自然月 → 对齐前方最近交易日 → 窗末＝起始日＋3 自然月（≤锚点）
      const anchorEnd = LONG_DATES[LONG_DATES.length - 1]
      const expected = contractTierStockWindow(LONG_DATES, 3, anchorEnd)
      expect(row.start_date).toBe(expected.start)
      expect(row.planned_end).toBe(expected.window[expected.window.length - 1])
      expect(row.range_bar_count).toBe(expected.window.length)
      expect(row.planned_end <= anchorEnd, '窗末不得超过数据可用末日').toBe(true)
      expect(daysBetween(row.start_date, row.planned_end)).toBeGreaterThanOrEqual(80) // 完整 3 自然月跨度
      expect(row.range_mode).toBe('random')
      // random_stock 不隐藏时间：响应日期即真实日期
      expect(training.startDate).toBe(row.start_date)
      expect(training.plannedEnd).toBe(row.planned_end)
      // notes 记录档位口径（最近 N 自然月，与经典同源）
      expect(training.range.notes.join(' ')).toContain('3 个自然月')
    })
  })

  it('picks the tier pool stock deterministically from the injectable rng', async () => {
    await withFixture(async ({ database, config }) => {
      vi.setSystemTime(FIXED_NOW)
      // 档位池按目录代码排序为 [000002, 600001]（均止于锚点）：rng=0 取首位、rng=0.9 取末位
      const first = await createConfirmedRandomTraining(database, config, {
        dimension: 'random_stock', window_months: 3, random: () => 0,
      })
      expect(first.code).toBeNull()
      const firstRow = singleTraining(database)
      expect(firstRow.code).toBe('000002')
      const anchorEnd = LONG_DATES[LONG_DATES.length - 1]
      const expected = contractTierStockWindow(LONG_DATES, 3, anchorEnd)
      expect(firstRow.start_date).toBe(expected.start)
      expect(firstRow.planned_end).toBe(expected.window[expected.window.length - 1])
      await database.prepare('UPDATE trainings SET status = ?').run('settled')
      const tail = await createConfirmedRandomTraining(database, config, {
        dimension: 'random_stock', window_months: 3, random: () => 0.9,
      })
      expect(tail.code).toBeNull()
      const tailRow = trainingRows(database).at(-1) as TrainingDbRow
      expect(tailRow.code).toBe('600001')
      // 池内两只共用同一日期序列：窗口逐字段一致
      expect(tailRow.start_date).toBe(firstRow.start_date)
      expect(tailRow.planned_end).toBe(firstRow.planned_end)
      expect(tailRow.range_bar_count).toBe(firstRow.range_bar_count)
    })
  })

  it('settles a random_stock tier training into range rankings under its exact window key', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const created = await confirmPoolDraw(app, { dimension: 'random_stock', window_months: 1 })
      expect(created.statusCode).toBe(201)
      const row = singleTraining(database)
      await app.inject({ method: 'POST', url: `/api/trainings/${row.id}/settle` })
      const rankings = await app.inject({ method: 'GET', url: '/api/rankings?view=range' })
      expect(rankings.statusCode).toBe(200)
      const groups = rankings.json().rangeGroups as Array<{ key: string; complete: Array<{ id: number }>; earlySettled: Array<{ id: number }> }>
      const group = groups.find(item => item.key === `RANGE:${row.start_date}:${row.planned_end}`)
      expect(group, '随机股票档位训练应按其精确窗口键进入范围排行（口径同 random_time 档位）').toBeTruthy()
      expect([...(group?.complete ?? []), ...(group?.earlySettled ?? [])].map(item => item.id)).toContain(row.id)
    })
  })

  it('rejects with 422 RANDOM_STOCK_UNIVERSE_EMPTY when no stock fits the tier window warmup', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      // 唯一股票仅 120 根：锚点回退 1 自然月后预热 200 根即不足
      const response = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_stock', window_months: 1 },
      })
      expect(response.statusCode).toBe(422)
      expect(response.json().code).toBe('RANDOM_STOCK_UNIVERSE_EMPTY')
      expect(trainingCount(database)).toBe(0)
    }, [{ market: 'sh', code: '600003', name: 'STOCK-CC', dates: SHORT_DATES }])
  })

  it('rejects tier misuse with 400 and zero side effects', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const cases: Array<Record<string, unknown>> = [
        // RF3-01 修订：window_months+start_date（用户起始日）组合已合法，原 400 用例移至
        // RF3-01 describe 断言 201（行为变更双向留痕见该处）
        { dimension: 'random_stock', window_months: 3, end_date: '2025-09-30' },
        { dimension: 'random_stock', window_bars: 250 }, // 随机股票无根数口径
        { dimension: 'random_stock', window_months: 5 }, // 非经典档位月数（共享校验）
      ]
      for (const payload of cases) {
        const response = await app.inject({ method: 'POST', url: '/api/trainings/random', payload })
        expect(response.statusCode, `payload ${JSON.stringify(payload)} should be 400`).toBe(400)
        expect(response.json().error).toBeTruthy()
        expect(trainingCount(database), `payload ${JSON.stringify(payload)} must not write`).toBe(0)
      }
    })
  })
})

// RF3-01 随机股票档位＋起始日期（用户 2026-10-09 报告：random_stock 时间控件完全照搬经典——
// 档位网格＋起始日输入，与经典 preset start 同控件同行为；窗口＝用户起始日起 N 个自然月）。
// 契约：random_stock 接受 window_months + start_date（唯一合法组合维度）；start_date 对齐
// 前方最近交易日起窗，窗末＝起始交易日＋N 自然月；未提供 start_date 时维持 RF2-01 数据
// 末日锚点默认行为（向后兼容）；end_date+window_months 仍 400；random_time/random_both
// 带 start_date 仍 400（时间窗由服务器随机，口径已正确不动）。
describe('RF3-01 random stock tier with user start date (window_months + start_date)', () => {
  /** 契约本地实现：用户起始日档位窗口；期望值独立推算，不 import 服务端实现 */
  function contractUserStartWindow(dates: string[], months: number, startInput: string): { start: string; windowEnd: string; window: string[] } {
    const prefix = dates.filter(date => date <= startInput)
    const start = prefix[prefix.length - 1]
    const windowEnd = addMonthsLocal(start, months)
    return { start, windowEnd, window: dates.filter(date => date >= start && date <= windowEnd) }
  }

  it('creates a random_stock tier training whose window spans 3 natural months from the user start date', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const response = await confirmPoolDraw(app, { dimension: 'random_stock', window_months: 3, start_date: '2025-03-03' })
      expect(response.statusCode).toBe(201)
      const training = response.json().training
      expect(training.random).toEqual({ dimension: 'random_stock', hideStock: true, hideTime: false, remainingBars: expect.any(Number) })
      expect(training.tier).toBe('RANGE')
      const row = singleTraining(database)
      // 池＝数据覆盖到窗末（用户起始日＋3 自然月上界）的股票：600001/000002
      expect(['600001', '000002']).toContain(row.code)
      // 窗口口径：起始日对齐前方最近交易日 → 窗末＝起始交易日＋3 自然月
      const expected = contractUserStartWindow(LONG_DATES, 3, '2025-03-03')
      expect(row.start_date).toBe(expected.start)
      expect(row.planned_end).toBe(expected.window[expected.window.length - 1])
      expect(row.range_bar_count).toBe(expected.window.length)
      expect(daysBetween(row.start_date, row.planned_end)).toBeGreaterThanOrEqual(80) // 完整 3 自然月跨度
      expect(row.range_mode).toBe('random')
      // random_stock 不隐藏时间：响应日期即真实日期
      expect(training.startDate).toBe(row.start_date)
      expect(training.plannedEnd).toBe(row.planned_end)
      // notes 记录档位口径（用户起始日起 N 个自然月）
      expect(training.range.notes.join(' ')).toContain('3 个自然月')
      expect(training.range.notes.join(' ')).toContain('2025-03-03')
    })
  })

  it('keeps the RF2-01 data-end anchor default when start_date is absent', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const response = await confirmPoolDraw(app, { dimension: 'random_stock', window_months: 3 })
      expect(response.statusCode).toBe(201)
      const row = singleTraining(database)
      // 默认行为向后兼容：锚点＝数据末日回退 3 自然月（RF2-01 口径原样）
      const anchorEnd = LONG_DATES[LONG_DATES.length - 1]
      const prefix = LONG_DATES.filter(date => date <= addMonthsLocal(anchorEnd, -3))
      expect(row.start_date).toBe(prefix[prefix.length - 1])
    })
  })

  it('rejects start_date misuse with 400 and a start date no stock covers with 422, zero side effects', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const cases: Array<Record<string, unknown>> = [
        { dimension: 'random_stock', window_months: 3, start_date: '2025/03/03' }, // 非法日期格式
        { dimension: 'random_stock', window_months: 3, start_date: '2025-03-03', end_date: '2025-06-03' }, // end_date 仍互斥
        { dimension: 'random_stock', window_months: 3, start_date: null },
        { dimension: 'random_time', code: '600001', window_months: 3, start_date: '2025-03-03' }, // 随机时间不吃用户起始日
        { dimension: 'random_both', window_months: 3, start_date: '2025-03-03' },
      ]
      for (const payload of cases) {
        const response = await app.inject({ method: 'POST', url: '/api/trainings/random', payload })
        expect(response.statusCode, `payload ${JSON.stringify(payload)} should be 400`).toBe(400)
        expect(response.json().error).toBeTruthy()
        expect(trainingCount(database), `payload ${JSON.stringify(payload)} must not write`).toBe(0)
      }
      // 起始日晚于全部数据：池空 422（窗口上界超过数据末日，无股票覆盖）
      const emptyPool = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_stock', window_months: 3, start_date: '2030-01-01' },
      })
      expect(emptyPool.statusCode).toBe(422)
      expect(emptyPool.json().code).toBe('RANDOM_STOCK_UNIVERSE_EMPTY')
      expect(trainingCount(database)).toBe(0)
    })
  })
})

describe('random session hiding while running', () => {
  it('keeps every running random session response free of stock code and name substrings via deep walk', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const created = await confirmPoolDraw(app, { dimension: 'random_both', window_bars: 12, orders_enabled: true })
      expect(created.statusCode).toBe(201)
      const row = singleTraining(database)
      const realCode = row.code
      const realName = row.name
      expect(realName).not.toBe(realCode) // pttab 名称与代码不同，子串断言对两者独立有效
      const id = row.id
      const responses: Array<{ label: string; body: string }> = [{ label: 'create', body: created.body }]
      const collect = async (label: string, method: string, url: string, payload?: unknown): Promise<void> => {
        const response = await app.inject({ method, url, payload })
        expect(response.statusCode).toBeLessThan(500)
        responses.push({ label, body: response.body })
      }
      await collect('active', 'GET', '/api/trainings/active')
      await collect('snapshot', 'GET', `/api/trainings/${id}`)
      await collect('bars-1d', 'GET', `/api/trainings/${id}/bars`)
      await collect('bars-1w', 'GET', `/api/trainings/${id}/bars?tf=1W`)
      await collect('bars-1m', 'GET', `/api/trainings/${id}/bars?tf=1M`)
      await collect('next', 'POST', `/api/trainings/${id}/next`)
      await collect('orders-get', 'GET', `/api/trainings/${id}/orders`)
      const closePrice = (database.prepare('SELECT current_close AS close FROM trainings WHERE id = ?').get(id) as unknown as { close: number }).close
      await collect('orders-post', 'POST', `/api/trainings/${id}/orders`, {
        side: 'buy', order_type: 'limit', trigger_price: Math.round(closePrice * 1.2 * 100) / 100, shares: 100,
      })
      await collect('trade', 'POST', `/api/trainings/${id}/trade`, { side: 'buy', shares: 100 })
      await collect('drawings-put', 'PUT', `/api/trainings/${id}/drawings`, [
        { id: 'd1', name: 'priceLine', points: [{ timestamp: Date.parse('2025-01-06T00:00:00Z'), value: 10 }] },
      ])
      await collect('drawings-get', 'GET', `/api/trainings/${id}/drawings`)
      await collect('recording-context', 'GET', `/api/trainings/${id}/recording-context`)
      for (const { label, body } of responses) {
        expect(body, `response ${label} leaked stock code`).not.toContain(realCode)
        expect(body, `response ${label} leaked stock name`).not.toContain(realName)
      }
    })
  })

  it('shifts all market dates by one constant session offset preserving gaps and leaving ISO wall-clock real', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const created = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', window_bars: 10 },
      })
      expect(created.statusCode).toBe(201)
      const row = singleTraining(database)
      const offset = row.random_time_offset_days as number
      const id = row.id
      const active = await app.inject({ method: 'GET', url: '/api/trainings/active' })
      const training = active.json().training
      expect(training.currentDate).toBe(addDays(row.current_date ?? row.start_date, offset))
      expect(training.startDate).toBe(addDays(row.start_date, offset))
      // 挂钟 ISO 时间戳保持真实（createdAt 不是市场日期）
      expect(training.createdAt).toBe(row.created_at)
      // 日线：可见集合 = 该股 ≤ current 的全部日线，逐根平移
      const realBars = LONG_DATES.filter(date => date <= (row.current_date ?? row.start_date))
      const daily = await app.inject({ method: 'GET', url: `/api/trainings/${id}/bars` })
      const shiftedBars = (daily.json().bars as Array<{ date: string }>).map(bar => bar.date)
      expect(shiftedBars).toEqual(realBars.map(date => addDays(date, offset)))
      // 间距与缺口结构保留：相邻差分序列一致
      const realGaps = realBars.slice(1).map((date, index) => daysBetween(realBars[index], date))
      const shiftedGaps = shiftedBars.slice(1).map((date, index) => daysBetween(shiftedBars[index], date))
      expect(shiftedGaps).toEqual(realGaps)
      // 周线：真实周一键平移后逐根对齐（期望集按契约独立推算）
      const weekly = await app.inject({ method: 'GET', url: `/api/trainings/${id}/bars?tf=1W` })
      const shiftedWeekly = (weekly.json().bars as Array<{ date: string }>).map(bar => bar.date)
      const expectedWeekly = [...new Set(realBars.map(date => {
        const day = new Date(`${date}T00:00:00Z`)
        const mondayShift = (day.getUTCDay() + 6) % 7
        const monday = new Date(day.getTime() - mondayShift * MS_PER_DAY).toISOString().slice(0, 10)
        return addDays(monday, offset)
      }))]
      expect(shiftedWeekly).toEqual(expectedWeekly)
      // 月键：真实月（该月内含可见日线）首日平移后取月
      const monthly = await app.inject({ method: 'GET', url: `/api/trainings/${id}/bars?tf=1M` })
      const shiftedMonths = (monthly.json().bars as Array<{ date: string }>).map(bar => bar.date)
      const expectedMonths = [...new Set(realBars.map(date => date.slice(0, 7)))]
        .map(month => addDays(`${month}-01`, offset).slice(0, 7))
      expect(shiftedMonths).toEqual(expectedMonths)
    })
  })

  it('round-trips shifted before queries and drawing timestamps into real server space', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const created = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', window_bars: 10 },
      })
      expect(created.statusCode).toBe(201)
      const row = singleTraining(database)
      const offset = row.random_time_offset_days as number
      const id = row.id
      const current = row.current_date ?? row.start_date
      const realBars = LONG_DATES.filter(date => date <= current)
      const daily = await app.inject({ method: 'GET', url: `/api/trainings/${id}/bars` })
      const shiftedBars = (daily.json().bars as Array<{ date: string }>).map(bar => bar.date)
      // 客户端只能拿到偏移空间：以 shiftedBars[5] 为 before 取更早 7 根
      const chunk = await app.inject({
        method: 'GET', url: `/api/trainings/${id}/bars?before=${shiftedBars[5]}&count=7`,
      })
      expect(chunk.statusCode).toBe(200)
      const expectedReal = realBars.filter(date => date < realBars[5]).slice(-7)
      expect((chunk.json().bars as Array<{ date: string }>).map(bar => bar.date))
        .toEqual(expectedReal.map(date => addDays(date, offset)))
      // 画线：偏移空间 timestamp 落库为真实空间，读取时再正向偏移（对称）
      const realAnchor = realBars[3]
      const shiftedTimestamp = Date.parse(`${addDays(realAnchor, offset)}T00:00:00Z`)
      const put = await app.inject({
        method: 'PUT', url: `/api/trainings/${id}/drawings`,
        payload: [{ id: 'd1', name: 'priceLine', points: [{ timestamp: shiftedTimestamp, value: 10 }] }],
      })
      expect(put.statusCode).toBe(200)
      const stored = JSON.parse((database.prepare('SELECT payload FROM drawings WHERE training_id = ?').get(id) as unknown as { payload: string }).payload)
      expect(stored[0].points[0].timestamp).toBe(Date.parse(`${realAnchor}T00:00:00Z`))
      const get = await app.inject({ method: 'GET', url: `/api/trainings/${id}/drawings` })
      expect(get.statusCode).toBe(200)
      expect((get.json().drawings as Array<{ points: Array<{ timestamp: number }> }>)[0].points[0].timestamp)
        .toBe(shiftedTimestamp)
    })
  })
})

// RF-05 随机模式信息隐藏改造（用户 2026-10-08 验收反馈）：遮蔽字段配套服务端支撑——
// ① 运行中随机会话提供 remainingBars（剩余未推进 K 线根数＝range_bar_count−已推进交易日数），
//   供前端在隐藏日期时以剩余根数替代日期呈现；② 显式揭示端点 POST /reveal（确认弹窗后的
//   主动动作，运行中其他端点仍遮蔽）；③ 隐藏时间的会话一切运行中响应不得出现任何未偏移的
//   真实市场日期（deep-walk 日期版防泄露，口径同股票版）；④ 已结算随机训练在范围排行/历史
//   携带 random 标记（rangeMode='random'），供前端打「随机模式」tag。
describe('RF-05 remaining bars, on-demand reveal, date no-leak and random tag', () => {
  it('serves remainingBars on running random sessions and decrements it per advance', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const created = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', window_bars: 10 },
      })
      expect(created.statusCode).toBe(201)
      const row = singleTraining(database)
      expect(row.range_bar_count).toBe(10)
      // 创建即位于窗口首日：剩余＝10−1（range_bar_count−equity_curve 已推进交易日数）
      expect(created.json().training.random.remainingBars).toBe(9)
      const advanced = await app.inject({ method: 'POST', url: `/api/trainings/${row.id}/next` })
      expect(advanced.statusCode).toBe(200)
      expect(advanced.json().snapshot.training.random.remainingBars).toBe(8)
      const active = await app.inject({ method: 'GET', url: '/api/trainings/active' })
      expect(active.json().training.random.remainingBars).toBe(8)
      // random_stock 同样携带（时间未隐藏，前端不消费该字段也不得报错）
      await database.prepare('UPDATE trainings SET status = ?').run('settled')
      const stockMode = await confirmPoolDraw(app, { dimension: 'random_stock', start_date: '2025-06-02', end_date: '2025-09-30' })
      expect(stockMode.statusCode).toBe(201)
      const stockRow = trainingRows(database).at(-1) as TrainingDbRow
      expect(stockMode.json().training.random.remainingBars).toBe(stockRow.range_bar_count - 1)
    })
  })

  it('reveals real identity on demand for running random sessions while other endpoints stay masked', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const created = await confirmPoolDraw(app, { dimension: 'random_both', window_bars: 10 })
      expect(created.statusCode).toBe(201)
      const row = singleTraining(database)
      // 揭示端点返回真实身份与真实日期区间（确认弹窗后的显式动作）
      const reveal = await app.inject({ method: 'POST', url: `/api/trainings/${row.id}/reveal` })
      expect(reveal.statusCode).toBe(200)
      const revealed = reveal.json().training
      expect(revealed.id).toBe(row.id)
      expect(revealed.code).toBe(row.code)
      expect(revealed.name).toBe(row.name)
      expect(revealed.startDate).toBe(row.start_date)
      expect(revealed.plannedEnd).toBe(row.planned_end)
      expect(revealed.currentDate).toBe(row.current_date)
      // 揭示是一次性读取：其余端点在揭示后仍保持遮蔽（API 级真隐藏不因揭示而失效）
      const active = await app.inject({ method: 'GET', url: '/api/trainings/active' })
      expect(active.json().training.code).toBeNull()
      expect(active.json().training.name).toBeNull()
      expect(active.json().training.startDate).not.toBe(row.start_date)
      // 结束态：常规端点已揭晓，无需再揭示 → 409
      const settled = await app.inject({ method: 'POST', url: `/api/trainings/${row.id}/settle` })
      expect(settled.statusCode).toBe(200)
      const afterEnd = await app.inject({ method: 'POST', url: `/api/trainings/${row.id}/reveal` })
      expect(afterEnd.statusCode).toBe(409)
      // 经典训练没有隐藏信息 → 409；未知 id → 404
      const classic = await app.inject({
        method: 'POST', url: '/api/trainings',
        payload: { tier: '1M', code: '600001', start_date: '2025-06-02' },
      })
      expect(classic.statusCode).toBe(201)
      const classicReveal = await app.inject({ method: 'POST', url: `/api/trainings/${classic.json().training.id}/reveal` })
      expect(classicReveal.statusCode).toBe(409)
      const unknown = await app.inject({ method: 'POST', url: '/api/trainings/999999/reveal' })
      expect(unknown.statusCode).toBe(404)
      const badId = await app.inject({ method: 'POST', url: '/api/trainings/abc/reveal' })
      expect(badId.statusCode).toBe(400)
    })
  })

  it('keeps every running hideTime response free of unshifted real market dates via deep walk', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const created = await confirmPoolDraw(app, { dimension: 'random_both', window_bars: 12, orders_enabled: true })
      expect(created.statusCode).toBe(201)
      const row = singleTraining(database)
      const offset = row.random_time_offset_days as number
      const stockDates = (STOCKS.find(stock => stock.code === row.code) as FixtureStock).dates
      // 允许集＝全部真实市场日期经会话常量偏移后的像（间距结构无关，只看值域）；
      // 周K 锚定周一，周一同日可为非交易日（节假日周），其偏移像单列（口径同既有 shifts all market dates 测试）
      const shiftedDates = new Set(stockDates.map(date => addDays(date, offset)))
      for (const date of stockDates) {
        const day = new Date(`${date}T00:00:00Z`)
        const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * MS_PER_DAY).toISOString().slice(0, 10)
        shiftedDates.add(addDays(monday, offset))
      }
      const id = row.id
      const responses: Array<{ label: string; body: string }> = [{ label: 'create', body: created.body }]
      const collect = async (label: string, method: string, url: string, payload?: unknown): Promise<void> => {
        const response = await app.inject({ method, url, payload })
        expect(response.statusCode).toBeLessThan(500)
        responses.push({ label, body: response.body })
      }
      await collect('reveal', 'POST', `/api/trainings/${id}/reveal`)
      await collect('active', 'GET', '/api/trainings/active')
      await collect('snapshot', 'GET', `/api/trainings/${id}`)
      await collect('bars-1d', 'GET', `/api/trainings/${id}/bars`)
      await collect('bars-1w', 'GET', `/api/trainings/${id}/bars?tf=1W`)
      await collect('next', 'POST', `/api/trainings/${id}/next`)
      const closePrice = (database.prepare('SELECT current_close AS close FROM trainings WHERE id = ?').get(id) as unknown as { close: number }).close
      await collect('orders-post', 'POST', `/api/trainings/${id}/orders`, {
        side: 'buy', order_type: 'limit', trigger_price: Math.round(closePrice * 1.2 * 100) / 100, shares: 100,
      })
      await collect('trade', 'POST', `/api/trainings/${id}/trade`, { side: 'buy', shares: 100 })
      await collect('drawings-get', 'GET', `/api/trainings/${id}/drawings`)
      await collect('recording-context', 'GET', `/api/trainings/${id}/recording-context`)
      // reveal 响应按契约携带真实日期（用户确认后的显式动作），不参与防泄露扫描
      const masked = responses.filter(item => item.label !== 'reveal')
      const ISO_DATETIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[^"\\]*/g
      const DATE_LIKE = /\d{4}-\d{2}-\d{2}/g
      for (const { label, body } of masked) {
        const remainder = body.replace(ISO_DATETIME, '')
        for (const match of remainder.match(DATE_LIKE) ?? []) {
          expect(shiftedDates.has(match), `response ${label} leaked unshifted real date ${match}`).toBe(true)
        }
      }
    })
  })

  it('exposes the random caliber on settled range rankings and history for tagging', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const created = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', window_bars: 10 },
      })
      expect(created.statusCode).toBe(201)
      const row = singleTraining(database)
      await buy(app, row.id)
      await app.inject({ method: 'POST', url: `/api/trainings/${row.id}/settle` })
      // 范围排行：随机训练行携带 rangeMode='random'（前端据此打「随机模式」tag）
      const rankings = await app.inject({ method: 'GET', url: '/api/rankings?view=range' })
      expect(rankings.statusCode).toBe(200)
      const groups = rankings.json().rangeGroups as Array<{ complete: Array<{ id: number }>; earlySettled: Array<{ id: number }> }>
      const items = groups.flatMap(group => [...group.complete, ...group.earlySettled]) as Array<{ id: number; rangeMode?: string }>
      const mine = items.find(item => item.id === row.id)
      expect(mine?.rangeMode).toBe('random')
      // 历史：真实身份＋rangeMode='random'（列表 tierText 的 tag 来源）
      const history = await app.inject({ method: 'GET', url: '/api/trainings/history' })
      expect(history.statusCode).toBe(200)
      const historyItem = (history.json().items as Array<{ id: number; code: string; name: string; rangeMode: string }>).find(item => item.id === row.id)
      expect(historyItem?.code).toBe(row.code)
      expect(historyItem?.name).toBe(row.name)
      expect(historyItem?.rangeMode).toBe('random')
    })
  })
})

describe('random session reveal and classic compatibility', () => {
  it('reveals real stock and dates after settle and abandon and in history endpoints', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const created = await confirmPoolDraw(app, { dimension: 'random_both', window_bars: 10 })
      expect(created.statusCode).toBe(201)
      const row = singleTraining(database)
      const id = row.id
      // 运行中历史端点 409（既有防未来守卫，同时构成“运行中不返回”约束）
      const historyWhileRunning = await app.inject({ method: 'GET', url: '/api/trainings/history' })
      expect(historyWhileRunning.statusCode).toBe(409)
      await buy(app, id)
      const settled = await app.inject({ method: 'POST', url: `/api/trainings/${id}/settle` })
      expect(settled.statusCode).toBe(200)
      const settleBody = settled.json()
      expect(settleBody.training.code).toBe(row.code)
      expect(settleBody.training.name).toBe(row.name)
      expect(settleBody.training.startDate).toBe(row.start_date)
      expect(settleBody.training.plannedEnd).toBe(row.planned_end)
      expect(settleBody.equityCurve[0].date).toBe(row.start_date)
      const snapshot = await app.inject({ method: 'GET', url: `/api/trainings/${id}` })
      expect(snapshot.json().training.code).toBe(row.code)
      const history = await app.inject({ method: 'GET', url: '/api/trainings/history' })
      expect(history.statusCode).toBe(200)
      expect(history.body).toContain(row.code)
      expect(history.body).toContain(row.name)
      const report = await app.inject({ method: 'GET', url: `/api/trainings/${id}/report` })
      expect(report.statusCode).toBe(200)
      expect(report.body).toContain(row.code)
      expect(report.body).toContain(row.start_date)
      expect(report.body).toContain(row.planned_end)
      // 放弃同样进入结束态并揭晓
      const second = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', window_bars: 10 },
      })
      expect(second.statusCode).toBe(201)
      const secondRow = trainingRows(database).at(-1) as TrainingDbRow
      const abandoned = await app.inject({ method: 'POST', url: `/api/trainings/${secondRow.id}/abandon` })
      expect(abandoned.statusCode).toBe(200)
      expect(abandoned.json().training.code).toBe(secondRow.code)
      expect(abandoned.json().training.startDate).toBe(secondRow.start_date)
    })
  })

  it('abandon 返回完整快照：random_both 下 meta 与成交同属真实日，不再混入平移日', async () => {
    await withFixture(async ({ app, database, config }) => {
      vi.setSystemTime(FIXED_NOW)
      // rng 恒 0.9：偏移正负号位是 rng() < 0.5，故偏移恒为正（1..3650 天），两套日历必然错开
      const created = await createConfirmedRandomTraining(database, config, {
        dimension: 'random_both', window_bars: 10, random: () => 0.9,
      })
      const row = singleTraining(database)
      expect(row.id).toBe(created.id)
      const offset = row.random_time_offset_days as number
      expect(offset).toBeGreaterThan(0)
      const realCurrentDate = row.current_date as string

      const traded = await app.inject({
        method: 'POST', url: `/api/trainings/${row.id}/trade`, payload: { side: 'buy', weightPct: 50 },
      })
      expect(traded.statusCode).toBe(200)
      const realTradeDate = (database
        .prepare('SELECT trade_date FROM trades WHERE training_id = ? ORDER BY seq DESC LIMIT 1')
        .get(row.id) as { trade_date: string }).trade_date

      // 运行中：当前日与成交都在平移空间，且确实比真实日晚——这就是「两套日历」的现场
      const running = await app.inject({ method: 'GET', url: `/api/trainings/${row.id}/bars?tf=1D` })
      expect(running.statusCode).toBe(200)
      const runningBody = running.json()
      expect(runningBody.training.currentDate).toBe(addDays(realCurrentDate, offset))
      expect(runningBody.trades.at(-1).date).toBe(addDays(realTradeDate, offset))

      const abandoned = await app.inject({ method: 'POST', url: `/api/trainings/${row.id}/abandon` })
      expect(abandoned.statusCode).toBe(200)
      const body = abandoned.json()
      // 与结算同形的完整快照：不再只回 training
      expect(body.training.status).toBe('abandoned')
      expect(body.account.equity).toBeGreaterThan(0)
      expect(Array.isArray(body.orders)).toBe(true)
      expect(body.equityCurve.length).toBeGreaterThan(0)
      // 成交量纲与 meta 一致：都是真实日。旧实现的「只换 training」合并会让这两者差 offset 天，
      // 录制的终末检查点随即被导出校验判「成交事实晚于当前检查点」。
      expect(body.trades).toHaveLength(1)
      expect(body.trades[0].date).toBe(realTradeDate)
      for (const trade of body.trades) expect(trade.date <= body.training.currentDate).toBe(true)
    })
  })

  it('keeps classic tier creation fully unmasked with no random field', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const created = await app.inject({
        method: 'POST', url: '/api/trainings',
        payload: { tier: '1M', code: '600001', start_date: '2025-06-02' },
      })
      expect(created.statusCode).toBe(201)
      const training = created.json().training
      expect(training.code).toBe('600001')
      expect(training.name).toBe('STOCK-AA')
      expect(training.random).toBeUndefined()
      expect(training.startDate).toBe([...LONG_DATES].reverse().find(date => date <= '2025-06-02'))
      const active = await app.inject({ method: 'GET', url: '/api/trainings/active' })
      expect(active.json().training.code).toBe('600001')
      const row = singleTraining(database)
      expect(row.random_mode).toBeNull()
      expect(row.random_time_offset_days).toBeNull()
    })
  })
})

describe('random selection determinism and input validation', () => {
  it('derives every random decision from the injectable rng deterministically', async () => {
    await withFixture(async ({ database: firstDb, config: firstConfig }) => {
      vi.setSystemTime(FIXED_NOW)
      // random_stock：池按目录代码排序为 [000002, 600001]，rng=0 取首位、rng=0.9 取末位
      const firstStock = await createConfirmedRandomTraining(firstDb, firstConfig, {
        dimension: 'random_stock', start_date: '2025-06-02', end_date: '2025-09-30', random: () => 0,
      })
      expect(firstStock.code).toBeNull()
      const firstRow = singleTraining(firstDb)
      expect(firstRow.code).toBe('000002')
      expect(firstRow.random_time_offset_days).toBeNull()
      await withFixture(async ({ database: secondDb, config: secondConfig }) => {
        const secondStock = await createConfirmedRandomTraining(secondDb, secondConfig, {
          dimension: 'random_stock', start_date: '2025-06-02', end_date: '2025-09-30', random: () => 0,
        })
        expect(secondStock.code).toBeNull()
        const secondRow = singleTraining(secondDb)
        expect(secondRow.code).toBe(firstRow.code)
        expect(secondRow.start_date).toBe(firstRow.start_date)
        expect(secondRow.planned_end).toBe(firstRow.planned_end)
      })
      // 先结束首局（单活动训练约束），再验证 rng=0.9 取池末位
      await firstDb.prepare('UPDATE trainings SET status = ?').run('settled')
      const highRoll = await createConfirmedRandomTraining(firstDb, firstConfig, {
        dimension: 'random_stock', start_date: '2025-06-02', end_date: '2025-09-30', random: () => 0.9,
      })
      expect(highRoll.code).toBeNull()
      const highRow = trainingRows(firstDb).at(-1) as TrainingDbRow
      expect(highRow.code).toBe('600001')
      // random_time：rng=0 → 起点恰为第 201 根（含 200 根预热）；rng≈1 → 最后一个可行起点
      await firstDb.prepare('UPDATE trainings SET status = ?').run('settled')
      const zeroWindow = await createConfirmedRandomTraining(firstDb, firstConfig, {
        dimension: 'random_time', code: '600001', window_bars: 10, random: () => 0,
      })
      expect(zeroWindow.code).toBe('600001')
      const zeroRow = trainingRows(firstDb).at(-1) as TrainingDbRow
      expect(zeroRow.start_date).toBe(LONG_DATES[200])
      expect(zeroRow.planned_end).toBe(LONG_DATES[209])
      await firstDb.prepare('UPDATE trainings SET status = ? WHERE id = ?').run('settled', zeroRow.id)
      const tailWindow = await createConfirmedRandomTraining(firstDb, firstConfig, {
        dimension: 'random_time', code: '600001', window_bars: 10, random: () => 0.999999,
      })
      const tailRow = trainingRows(firstDb).at(-1) as TrainingDbRow
      expect(tailRow.start_date).toBe(LONG_DATES[510])
      expect(tailRow.planned_end).toBe(LONG_DATES[519])
      // 偏移常量：同种子重放一致、非零
      expect(zeroRow.random_time_offset_days).not.toBe(0)
      expect(tailRow.random_time_offset_days).not.toBe(0)
    })
  })

  it('validates request bodies with 400 and zero side effects', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const cases: Array<Record<string, unknown>> = [
        {},
        { dimension: 'random_everything' },
        { dimension: 'random_time', code: '600001', window_bars: 0 },
        { dimension: 'random_time', code: '600001', window_bars: 10.5 },
        { dimension: 'random_time', code: '600001', window_bars: -3 },
        { dimension: 'random_time', window_bars: 10 },
        { dimension: 'random_time', code: '999999' },
        { dimension: 'random_time', code: '600001', window_bars: 10, start_date: '2025-06-02' },
        { dimension: 'random_stock' },
        { dimension: 'random_stock', end_date: '2025-09-30' },
        { dimension: 'random_stock', start_date: '2025-09-30', end_date: '2025-06-02' },
        { dimension: 'random_stock', start_date: '2025/06/02', end_date: '2025-09-30' },
        { dimension: 'random_stock', start_date: '2025-06-02', end_date: '2025-09-30', code: '600001' },
        { dimension: 'random_stock', start_date: '2025-06-02', end_date: '2025-09-30', window_bars: 10 },
        { dimension: 'random_both', code: '600001' },
        { dimension: 'random_both', start_date: '2025-06-02' },
        { dimension: 'random_time', code: '600001', initial_cash: -5 },
        { dimension: 'random_time', code: '600001', adjust_mode: 'backward' },
        { dimension: 'random_time', code: '600001', clock_mode: 'sometimes' },
      ]
      for (const payload of cases) {
        const response = await app.inject({ method: 'POST', url: '/api/trainings/random', payload })
        expect(response.statusCode, `payload ${JSON.stringify(payload)} should be 400`).toBe(400)
        expect(response.json().error).toBeTruthy()
        expect(trainingCount(database), `payload ${JSON.stringify(payload)} must not write`).toBe(0)
      }
      // 单活动训练约束沿用经典提交边界
      const first = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', window_bars: 10 },
      })
      expect(first.statusCode).toBe(201)
      const second = await app.inject({
        method: 'POST', url: '/api/trainings/random',
        payload: { dimension: 'random_time', code: '600001', window_bars: 10 },
      })
      expect(second.statusCode).toBe(409)
      expect(trainingCount(database)).toBe(1)
    })
  })

  it('shifts date substrings inside longer strings and preserves ISO datetimes via the pure shifter', async () => {
    const { shiftDateSubstrings } = await import('../src/train/random-mode.js')
    const shifted = shiftDateSubstrings('个股日线止于 2025-03-10，尚未确认覆盖至计划结束 2025-04-20；区间起点 2025-01-06。', 45)
    expect(shifted).toBe(`个股日线止于 ${addDays('2025-03-10', 45)}，尚未确认覆盖至计划结束 ${addDays('2025-04-20', 45)}；区间起点 ${addDays('2025-01-06', 45)}。`)
    const iso = shiftDateSubstrings('created 2025-03-10T08:00:00.000Z and 2026-10-05T07:01:00.000Z', 45)
    expect(iso).toBe('created 2025-03-10T08:00:00.000Z and 2026-10-05T07:01:00.000Z')
    const negative = shiftDateSubstrings('尾日 2025-12-31', -400)
    expect(negative).toBe(`尾日 ${addDays('2025-12-31', -400)}`)
  })
})

describe('随机选股候选、确认与冷却', () => {
  const random = '/api/trainings/random'
  const input = { dimension: 'random_both', window_bars: 80, initial_cash: 480000, adjust_mode: 'raw', clock_mode: 'open_close', orders_enabled: true }
  const counter = (db: DatabaseSync) => db.prepare('SELECT sessions FROM random_session_counter').get()?.sessions
  const cooldown = (db: DatabaseSync) => db.prepare('SELECT code, last_session FROM random_stock_cooldowns ORDER BY last_session').all()

  it('候选只读，换股不重复，抽空整轮放回，确认同一份配置与选窗且只能消费一次', async () => {
    await withFixture(async ({ app, database, config, root }) => {
      const response = await app.inject({ method: 'POST', url: random, payload: input })
      expect(response.statusCode).toBe(201)
      const { pending } = response.json()
      expect(pending).toMatchObject({ dimension: 'random_both', hideStock: true, hideTime: true, name: null, code: null,
        startDate: null, plannedEnd: null,
        boardLabel: '主板', marketLabel: expect.stringMatching(/沪市|深市/), limitUpStart: false, notices: [], tierLabel: expect.stringMatching(/自定义根数.*80/) })
      const base = `${random}/${pending.draftId}`
      expect((await app.inject({ url: '/api/trainings/active' })).json()).toEqual({ training: null })
      const next = (await app.inject({ method: 'POST', url: base + '/reroll' })).json().pending
      expect(next.draftId).toBe(pending.draftId)
      expect(next).toMatchObject({ code: null, name: null, startDate: null, plannedEnd: null })
      expect(next.notices).toEqual([])
      const last = (await app.inject({ method: 'POST', url: base + '/reroll' })).json().pending
      expect(last.notices.join('')).toMatch(/本轮.*放回/)
      expect(trainingCount(database)).toBe(0)
      expect(auditTrainingSnapshotBindings(database, config).snapshotRows).toBe(0)
      expect(cooldown(database)).toEqual([])
      expect((await app.inject({ url: '/api/trainings/history' })).json()).toMatchObject({ total: 0, items: [] })
      const bars = (await app.inject({ url: base + '/bars' })).json()
      expect(bars.bars.length).toBeGreaterThan(0)
      expect(bars.hasMore).toBe(false)
      // 同股同日切换到价格不同的 B 源，确认仍绑定展示 A 的日线与原始窗口。
      for (const stock of [STOCKS[0], STOCKS[1]]) {
        const dayFile = join(root, 'vipdoc', stock.market, 'lday', `${stock.market}${stock.code}.day`)
        await writeFile(dayFile, Buffer.concat(LONG_DATES.map(date => dayRecord(Number(date.replaceAll('-', '')), 88, 88))))
      }
      expect((await app.inject({ url: base + '/bars' })).json()).toEqual(bars)
      const confirmations = await Promise.all([1, 2].map(() => app.inject({ method: 'POST', url: base + '/confirm' })))
      expect(confirmations.filter(r => r.statusCode === 201)).toHaveLength(1)
      expect(confirmations.find(r => r.statusCode === 201)!.json().training).toMatchObject({
        code: null, name: null, random: { hideStock: true, hideTime: true }, ordersEnabled: true, currentPhase: 'open',
      })
      const stored = singleTraining(database)
      expect(stored).toMatchObject({ initial_cash: 480000, adjust_mode: 'raw', clock_mode: 'open_close', orders_enabled: 1, range_bar_count: 80 })
      expect(['000002', '600001']).toContain(stored.code)
      expect(bars.bars.map((bar: { date: string }) => bar.date)).toEqual(LONG_DATES.filter(d => d < stored.start_date))
      const chart = (await app.inject({ url: `/api/trainings/${stored.id}/bars` })).json().bars
      expect(chart.at(-1).close).toBe(bars.bars.at(-1).close)
      expect(auditTrainingSnapshotBindings(database, config)).toMatchObject({ snapshotRows: 1, ok: 1 })
      expect((await app.inject({ url: base + '/bars' })).statusCode).toBe(404)
      expect((await app.inject({ method: 'POST', url: random, payload: input })).json().code).toBe('TRAINING_ACTIVE')
    })
  })

  it('另一局抢先开局时拒绝确认，丢弃、超时和单股整轮放回均不留训练', async () => {
    await withFixture(async ({ app, database }) => {
      vi.setSystemTime(FIXED_NOW)
      const draft = async () => (await app.inject({ method: 'POST', url: random, payload: input })).json().pending
      const first = await draft()
      expect(first).toBeDefined()
      const base = `${random}/${first.draftId}`
      const again = (await app.inject({ method: 'POST', url: base + '/reroll' })).json().pending
      expect(again.code).toBe(first.code)
      expect(again.notices.join('')).toMatch(/1 只.*放回/)
      const expired = await draft()
      vi.setSystemTime(new Date(FIXED_NOW.getTime() + 31 * 60000))
      expect((await app.inject({ url: `${random}/${expired.draftId}/bars` })).json()).toMatchObject({ code: 'RANDOM_DRAFT_NOT_FOUND', error: expect.stringContaining('过期') })
      const activeDraft = await draft()
      const path = `${random}/${activeDraft.draftId}`
      const direct = await app.inject({ method: 'POST', url: random, payload: { dimension: 'random_time', code: '600001', window_bars: 2 } })
      expect(direct.json().training.id).toBe(1)
      const blocked = await app.inject({ method: 'POST', url: path + '/confirm' })
      expect(blocked.statusCode).toBe(409)
      expect(blocked.json().code).toBe('TRAINING_ACTIVE')
      expect((await app.inject({ method: 'DELETE', url: path })).statusCode).toBe(200)
      expect((await app.inject({ method: 'POST', url: path + '/reroll' })).statusCode).toBe(404)
      expect(trainingCount(database)).toBe(1)
      expect(counter(database)).toBe(0)
    }, [STOCKS[0]])
  })

  it('仅有成交的选股终态计数；无成交、随机时间和经典不消耗；先逐股验窗再按最早场次放回', async () => {
    // 第三股目录覆盖和根数达标，却只有一根落在指定区间，不得计入 C。
    const gap = { ...STOCKS[2], dates: LONG_DATES.filter(date => date <= '2025-06-02' || date >= '2025-07-01') }
    await withFixture(async ({ app, database }) => {
      const range = { dimension: 'random_stock', start_date: '2025-06-02', end_date: '2025-06-03' }
      const draw = async (payload: Record<string, unknown> = range) => {
        const response = await app.inject({ method: 'POST', url: random, payload })
        expect(response.statusCode, response.body).toBe(201)
        expect(response.json().pending).toBeDefined()
        return response.json().pending
      }
      async function finish(id: number, action: string, trade = true) {
        const url = `/api/trainings/${id}/${action}`
        if (trade) await buy(app, id)
        if (action === 'next') expect((await app.inject({ method: 'POST', url })).json().settled).toBe(false)
        expect((await app.inject({ method: 'POST', url })).statusCode).toBe(200)
        expect((await app.inject({ method: 'POST', url })).statusCode).toBe(409)
      }
      const start = async (draft: { draftId: string }) => (await app.inject({ method: 'POST', url: `${random}/${draft.draftId}/confirm` })).json().training.id
      const codeOf = (id: number) => (database.prepare('SELECT code FROM trainings WHERE id = ?').get(id) as unknown as { code: string }).code
      const a = await draw()
      expect(a.tierLabel).toContain('自定义范围')
      const aId = await start(a)
      const aCode = codeOf(aId)
      await finish(aId, 'next')
      expect(counter(database)).toBe(1)
      expect(cooldown(database)).toEqual([{ code: aCode, last_session: 1 }])
      migrateDatabase(database)
      const b = await draw()
      const bId = await start(b)
      const bCode = codeOf(bId)
      expect([aCode, bCode].sort()).toEqual(['000002', '600001'])
      await finish(bId, 'settle', false)
      const empty = bId
      const zeroNatural = await start(await draw())
      await finish(zeroNatural, 'next', false)
      const history = (await app.inject({ url: '/api/trainings/history' })).json()
      expect(history).toMatchObject({ total: 1, items: [{ code: aCode, tradeCount: 1 }] })
      for (const id of [empty, zeroNatural]) expect((await app.inject({ url: `/api/trainings/${id}/report` })).statusCode).toBe(200)
      for (const [url, payload] of [
        [random, { dimension: 'random_time', code: aCode, window_bars: 2 }],
        ['/api/trainings', { tier: '1M', code: aCode, start_date: range.start_date }],
      ] as const) {
        const direct = (await app.inject({ method: 'POST', url, payload })).json().training
        expect(direct.code).toBe(aCode)
        await finish(direct.id, 'settle')
      }
      expect(counter(database)).toBe(1)
      expect(cooldown(database)).toEqual([{ code: aCode, last_session: 1 }])
      const both = await draw({ dimension: 'random_both', window_bars: 310 })
      const bothId = await start(both)
      expect(codeOf(bothId)).toBe(bCode)
      await finish(bothId, 'abandon')
      expect(counter(database)).toBe(2)
      const earliest = await draw()
      expect(earliest.notices.join('')).toMatch(/冷却.*放回/)
      const earliestId = await start(earliest)
      expect(codeOf(earliestId)).toBe(aCode)
      expect(cooldown(database)).toEqual([{ code: bCode, last_session: 2 }])
      await finish(earliestId, 'settle')
      expect(counter(database)).toBe(3)
      const defaults = { feesEnabled: false, tPlusOne: true, initialCash: 1000000, adjustMode: 'forward', commissionRate: 0.00025, minimumCommission: 5, stampDutyRate: 0.0005 }
      const setN = async (randomCooldownSessions: number) => {
        expect((await app.inject({ method: 'PUT', url: '/api/settings/training', payload: { ...defaults, randomCooldownSessions } })).statusCode).toBe(200)
      }
      await setN(1)
      const available = await draw()
      expect(available.notices).toEqual([])
      await setN(0)
      const unlocked = (await app.inject({ method: 'POST', url: `${random}/${available.draftId}/reroll` })).json().pending
      expect(unlocked.notices).toEqual([])
      expect(cooldown(database)).toHaveLength(2)
      await setN(10)
      const restored = await draw()
      expect(restored.notices.join('')).toContain('放回')
    }, [STOCKS[0], STOCKS[1], gap])
  })
})
