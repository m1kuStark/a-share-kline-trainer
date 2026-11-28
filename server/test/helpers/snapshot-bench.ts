// 确定性 A/B 行情台架（DATA-HISTORY-BINDING）
// 同股同日两份只差收盘与分红的合成来源：A 收盘恒 10、每 10 股分红 1；B 收盘恒 90、每 10 股分红 3。
// 切换来源即模拟“来了新行情/重启后读到新数据”，不依赖真实 TDX、不写共享快照、不碰个人库。
// contentHashOf 给出夹具指纹，供验证记录与失败样本对照。

import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { AppConfig } from '../../src/config.js'
import { migrateDatabase } from '../../src/db.js'
import { registerMarketReader, type MarketDataReader } from '../../src/data/reader.js'
import type { AdjustmentEvent } from '../../src/tdx/gbbq.js'
import type { DayBar } from '../../src/tdx/dayfile.js'

export const BENCH_MARKET = 'sh' as const
export const BENCH_CODE = '600000'
export const BENCH_NAME = '合成浦发'

export function weekdayDates(startDate: string, count: number): string[] {
  const dates: string[] = []
  const cursor = new Date(`${startDate}T00:00:00Z`)
  while (dates.length < count) {
    const day = cursor.getUTCDay()
    if (day !== 0 && day !== 6) dates.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return dates
}

export const BENCH_DATES = weekdayDates('2026-07-01', 40)
/** 权息落在第 10、20 根（0 起）：推进到这两天才入账 */
export const EVENT_INDEXES = [10, 20] as const

export function barsOf(close: number): DayBar[] {
  return BENCH_DATES.map(date => ({
    date,
    open: close,
    high: close + 0.2,
    low: close - 0.2,
    close,
    amount: close * 1_000_000,
    volume: 1_000_000,
  }))
}

export function eventsOf(dividend: number): AdjustmentEvent[] {
  return EVENT_INDEXES.map(index => ({
    market: BENCH_MARKET,
    code: BENCH_CODE,
    date: BENCH_DATES[index],
    category: 1 as const,
    dividend,
    rightsPrice: 0,
    bonusShares: 0,
    rightsShares: 0,
    m: 1,
    c: -dividend / 10,
  }))
}

export interface BenchDataset {
  bars: DayBar[]
  events: AdjustmentEvent[]
  /** 来源版本标签，便于断言快照记录的是创建当时的来源 */
  version: string
}

export const DATASET_A: BenchDataset = { bars: barsOf(10), events: eventsOf(1), version: 'bench-a' }
export const DATASET_B: BenchDataset = { bars: barsOf(90), events: eventsOf(3), version: 'bench-b' }

/** 夹具指纹：与快照内容哈希同构的“原始日线＋权息事件”规范化 JSON 的 sha256 */
export function contentHashOf(dataset: BenchDataset): string {
  const canonical = JSON.stringify({
    version: 1,
    bars: dataset.bars.map(bar => [bar.date, bar.open, bar.high, bar.low, bar.close, bar.amount, bar.volume]),
    events: dataset.events.map(event => [event.date, event.category, event.dividend, event.rightsPrice, event.bonusShares, event.rightsShares, event.m, event.c]),
  })
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

export interface BenchSource {
  reader: MarketDataReader
  setDataset(dataset: BenchDataset): void
  setAvailable(available: boolean): void
  current(): BenchDataset
  readCalls: { bars: number; events: number; catalog: number }
}

/** 可切换合成来源：同一 reader 实例上换数据，模拟“收盘 10 → 90”与“分红 1 → 3” */
export function createBenchSource(initial: BenchDataset = DATASET_A, options: { available?: boolean } = {}): BenchSource {
  let dataset = initial
  let available = options.available ?? true
  const readCalls = { bars: 0, events: 0, catalog: 0 }
  const reader: MarketDataReader = {
    kind: 'other',
    name: '确定性 A/B 台架',
    available: async () => available,
    readBars: async (market, code) => {
      if (market !== BENCH_MARKET || code !== BENCH_CODE) throw new Error(`台架来源无 ${market}${code} 日线`)
      readCalls.bars += 1
      return dataset.bars.map(bar => ({ ...bar }))
    },
    readActions: async (market, code) => {
      if (market !== BENCH_MARKET || code !== BENCH_CODE) return []
      readCalls.events += 1
      return dataset.events.map(event => ({ ...event }))
    },
    readCatalog: async () => {
      readCalls.catalog += 1
      return [{
        code: BENCH_CODE,
        market: BENCH_MARKET,
        name: BENCH_NAME,
        lastDate: dataset.bars.at(-1)?.date ?? null,
        bars: dataset.bars.length,
      }]
    },
    readCoverage: async () => ({ lastDate: dataset.bars.at(-1)?.date ?? null, rows: dataset.bars.length }),
    readVersion: async () => dataset.version,
    ensureCaches: async () => {},
  }
  return {
    reader,
    readCalls,
    setDataset(next) { dataset = next },
    setAvailable(next) { available = next },
    current() { return dataset },
  }
}

export function memoryDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  migrateDatabase(database)
  return database
}

export function benchConfig(databasePath = ':memory:'): AppConfig {
  return { host: '127.0.0.1', port: 0, databasePath, tdxRoot: null }
}

/** 注册台架来源并返回注销函数（每个用例 finally 注销，避免跨用例泄漏） */
export function registerBenchSource(source: BenchSource): () => void {
  return registerMarketReader(source.reader)
}

export interface CreatedRun {
  id: number
  database: DatabaseSync
  config: AppConfig
  source: BenchSource
  dispose: () => void
}

/** 建一个内存库＋A 台架＋已创建训练（默认 2Y 档，起始于 BENCH_DATES[0]） */
export async function createBenchRun(options: {
  dataset?: BenchDataset
  startDate?: string
  tier?: '1M' | '3M' | '6M' | '1Y' | '2Y'
  adjustMode?: 'forward' | 'raw'
  buyShares?: number
  database?: DatabaseSync
  databasePath?: string
} = {}): Promise<CreatedRun> {
  const source = createBenchSource(options.dataset ?? DATASET_A)
  const database = options.database ?? memoryDatabase()
  const config = benchConfig(options.databasePath ?? ':memory:')
  const dispose = registerBenchSource(source)
  const { createTraining, tradeTraining } = await import('../../src/train/engine.js')
  const meta = await createTraining(database, config, {
    tier: options.tier ?? '2Y',
    code: BENCH_CODE,
    start_date: options.startDate ?? BENCH_DATES[0],
    initial_cash: 1_000_000,
    adjust_mode: options.adjustMode ?? 'forward',
  })
  if (options.buyShares) await tradeTraining(database, meta.id, { side: 'buy', shares: options.buyShares })
  return { id: meta.id, database, config, source, dispose }
}
