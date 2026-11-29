// 训练历史快照（DATA-HISTORY-BINDING）：创建训练时对选中股票定格「日线原始数据＋权息事件」，
// 规范化成不可变 JSON 并按内容寻址（sha256）。只存单只股票，不冻结整个 TDX 市场。
//
// 规范化格式（version=1）：
//   { version, bars: [[date,o,h,l,c,amount,volume], ...], events: [[date,category,dividend,
//     rightsPrice,bonusShares,rightsShares,m,c], ...] }
// contentSha256 只覆盖「日线＋权息」本身（不含 market/code/createdAt/来源版本），
// 因此同一股票同一内容可跨重启复用同一快照；不同股票由仓库的 (market, code, sha256) 唯一键区分。

import { createHash } from 'node:crypto'
import type { AdjustmentEvent } from '../../tdx/gbbq.js'
import { isDayDate, type DayBar } from '../../tdx/dayfile.js'

export const TRAINING_SNAPSHOT_VERSION = 1

/** 快照内权息事件：股票身份由快照行的 (market, code) 承载，不必逐条重复 */
export type SnapshotAdjustmentEvent = Omit<AdjustmentEvent, 'market' | 'code'>

export type SnapshotBarTuple = [string, number, number, number, number, number, number]
export type SnapshotEventTuple = [string, number, number, number, number, number, number, number]

export interface TrainingSnapshotInput {
  market: string
  code: string
  createdAt: string
  sourceKind: string
  sourceVersion?: string | null
  bars: DayBar[]
  events: AdjustmentEvent[]
}

export interface TrainingSnapshotContents {
  market: string
  code: string
  createdAt: string
  sourceKind: string
  sourceVersion: string | null
  bars: DayBar[]
  events: SnapshotAdjustmentEvent[]
  /** 「日线＋权息」内容哈希（十六进制 sha256） */
  contentSha256: string
  rows: number
  eventCount: number
  /** 已校验、可持久化的规范化 JSON（键序固定，跨进程稳定） */
  payloadJson: string
}

export class TrainingSnapshotFormatError extends Error {}

function assertNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new TrainingSnapshotFormatError(`${label} 必须是非空字符串`)
  return value
}

function assertFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TrainingSnapshotFormatError(`${label} 必须是有限数值`)
  return value
}

export function barsToTuples(bars: DayBar[]): SnapshotBarTuple[] {
  return bars.map(bar => [bar.date, bar.open, bar.high, bar.low, bar.close, bar.amount, bar.volume])
}

export function eventsToTuples(events: readonly SnapshotAdjustmentEvent[] | AdjustmentEvent[]): SnapshotEventTuple[] {
  return events.map(event => [
    event.date, event.category, event.dividend, event.rightsPrice,
    event.bonusShares, event.rightsShares, event.m, event.c,
  ])
}

export function tuplesToBars(tuples: SnapshotBarTuple[]): DayBar[] {
  return tuples.map(tuple => ({
    date: tuple[0], open: tuple[1], high: tuple[2], low: tuple[3], close: tuple[4], amount: tuple[5], volume: tuple[6],
  }))
}

export function tuplesToEvents(tuples: SnapshotEventTuple[]): SnapshotAdjustmentEvent[] {
  return tuples.map(tuple => ({
    date: tuple[0],
    category: 1,
    dividend: tuple[2],
    rightsPrice: tuple[3],
    bonusShares: tuple[4],
    rightsShares: tuple[5],
    m: tuple[6],
    c: tuple[7],
  }))
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function canonicalJson(bars: SnapshotBarTuple[], events: SnapshotEventTuple[]): string {
  return JSON.stringify({ version: TRAINING_SNAPSHOT_VERSION, bars, events })
}

/**
 * 「日线＋权息」内容哈希：与台架夹具指纹同构。
 * 只用于标识内容本身，不含股票代码、创建时间或来源版本。
 */
export function trainingSnapshotContentHash(bars: DayBar[], events: AdjustmentEvent[]): string {
  return sha256Hex(canonicalJson(barsToTuples(bars), eventsToTuples(events)))
}

function assertTuple(value: unknown, size: number, label: string): unknown[] {
  if (!Array.isArray(value) || value.length !== size) throw new TrainingSnapshotFormatError(`${label} 必须是长度为 ${size} 的数组`)
  return value
}

function parseBarsTuples(raw: unknown[]): SnapshotBarTuple[] {
  let previous = ''
  return raw.map((value, index) => {
    const tuple = assertTuple(value, 7, `第 ${index + 1} 根日线`)
    const [date, open, high, low, close, amount, volume] = tuple
    if (typeof date !== 'string' || !isDayDate(date)) throw new TrainingSnapshotFormatError(`第 ${index + 1} 根日线日期非法`)
    if (previous !== '' && date <= previous) throw new TrainingSnapshotFormatError(`日线日期必须严格递增（${date} 未晚于 ${previous}）`)
    previous = date
    for (const [field, number] of [['open', open], ['high', high], ['low', low], ['close', close], ['amount', amount], ['volume', volume]] as const) {
      assertFiniteNumber(number, `日线 ${date} 的 ${field}`)
    }
    return [date, open as number, high as number, low as number, close as number, amount as number, volume as number]
  })
}

function parseEventsTuples(raw: unknown[]): SnapshotEventTuple[] {
  let previous = ''
  return raw.map((value, index) => {
    const tuple = assertTuple(value, 8, `第 ${index + 1} 条权息事件`)
    const [date, category, dividend, rightsPrice, bonusShares, rightsShares, m, c] = tuple
    if (typeof date !== 'string' || !isDayDate(date)) throw new TrainingSnapshotFormatError(`第 ${index + 1} 条权息事件日期非法`)
    if (previous !== '' && date < previous) throw new TrainingSnapshotFormatError(`权息事件必须按日期升序（${date} 早于 ${previous}）`)
    previous = date
    if (category !== 1) throw new TrainingSnapshotFormatError(`权息事件类别只支持 1（除权除息），收到 ${String(category)}`)
    for (const [field, number] of [['dividend', dividend], ['rightsPrice', rightsPrice], ['bonusShares', bonusShares], ['rightsShares', rightsShares], ['m', m], ['c', c]] as const) {
      assertFiniteNumber(number, `权息事件 ${date} 的 ${field}`)
    }
    return [date, 1, dividend as number, rightsPrice as number, bonusShares as number, rightsShares as number, m as number, c as number]
  })
}

function validateBars(bars: DayBar[]): SnapshotBarTuple[] {
  if (!Array.isArray(bars) || bars.length === 0) throw new TrainingSnapshotFormatError('快照日线不能为空')
  let previous = ''
  return bars.map((bar, index) => {
    if (typeof bar.date !== 'string' || !isDayDate(bar.date)) throw new TrainingSnapshotFormatError(`第 ${index + 1} 根日线日期非法`)
    if (previous !== '' && bar.date <= previous) throw new TrainingSnapshotFormatError(`日线日期必须严格递增（${bar.date} 未晚于 ${previous}）`)
    previous = bar.date
    for (const key of ['open', 'high', 'low', 'close', 'amount', 'volume'] as const) {
      assertFiniteNumber(bar[key], `日线 ${bar.date} 的 ${key}`)
    }
    return [bar.date, bar.open, bar.high, bar.low, bar.close, bar.amount, bar.volume]
  })
}

function validateEvents(events: AdjustmentEvent[]): SnapshotEventTuple[] {
  const sorted = events
    .map((event, index) => ({ event, index }))
    .sort((left, right) => left.event.date.localeCompare(right.event.date) || left.index - right.index)
    .map(item => item.event)
  return sorted.map((event, index) => {
    if (typeof event.date !== 'string' || !isDayDate(event.date)) throw new TrainingSnapshotFormatError(`第 ${index + 1} 条权息事件日期非法`)
    if (event.category !== 1) throw new TrainingSnapshotFormatError(`权息事件类别只支持 1（除权除息），收到 ${String(event.category)}`)
    for (const key of ['dividend', 'rightsPrice', 'bonusShares', 'rightsShares', 'm', 'c'] as const) {
      assertFiniteNumber(event[key], `权息事件 ${event.date} 的 ${key}`)
    }
    return [event.date, event.category, event.dividend, event.rightsPrice, event.bonusShares, event.rightsShares, event.m, event.c]
  })
}

/** 校验并序列化创建时定格的历史快照（任一字段非法则拒绝创建，绝不落半份快照）。 */
export function buildTrainingSnapshotPayload(input: TrainingSnapshotInput): TrainingSnapshotContents {
  const market = assertNonEmptyString(input.market, 'market')
  const code = assertNonEmptyString(input.code, 'code')
  const createdAt = assertNonEmptyString(input.createdAt, 'createdAt')
  if (!isDayDate(createdAt.slice(0, 10))) throw new TrainingSnapshotFormatError('createdAt 必须是 ISO 时间')
  const sourceKind = assertNonEmptyString(input.sourceKind, 'sourceKind')
  const sourceVersion = input.sourceVersion === undefined || input.sourceVersion === null
    ? null : assertNonEmptyString(input.sourceVersion, 'sourceVersion')
  const bars = validateBars(input.bars)
  const events = validateEvents(input.events)
  const payloadJson = canonicalJson(bars, events)
  const contentSha256 = sha256Hex(payloadJson)
  return {
    market, code, createdAt, sourceKind, sourceVersion,
    bars: tuplesToBars(bars),
    events: tuplesToEvents(events),
    contentSha256,
    rows: bars.length,
    eventCount: events.length,
    payloadJson,
  }
}

export type TrainingSnapshotParse = { ok: true; contents: TrainingSnapshotContents } | { ok: false; reason: string }

/** 解析并自校验已持久化的快照；任何结构/哈希/排序不一致都判定损坏，绝不返回半份数据。 */
export function parseTrainingSnapshotPayload(payloadJson: string, declaredSha256: string): TrainingSnapshotParse {
  let raw: unknown
  try {
    raw = JSON.parse(payloadJson)
  } catch (error) {
    return { ok: false, reason: `快照 JSON 无法解析：${error instanceof Error ? error.message : String(error)}` }
  }
  if (typeof raw !== 'object' || raw === null) return { ok: false, reason: '快照 JSON 不是对象' }
  const record = raw as Record<string, unknown>
  if (record.version !== TRAINING_SNAPSHOT_VERSION) return { ok: false, reason: `快照格式版本不支持（${String(record.version)}）` }
  if (!Array.isArray(record.bars) || !Array.isArray(record.events)) return { ok: false, reason: '快照缺少日线或权息数组' }
  try {
    const bars = parseBarsTuples(record.bars)
    const events = parseEventsTuples(record.events)
    const recomputed = sha256Hex(canonicalJson(bars, events))
    if (recomputed !== declaredSha256) {
      return { ok: false, reason: `快照内容哈希不符（记录 ${declaredSha256.slice(0, 12)}…，实算 ${recomputed.slice(0, 12)}…）` }
    }
    return {
      ok: true,
      contents: {
        market: '', code: '', createdAt: '', sourceKind: '', sourceVersion: null,
        bars: tuplesToBars(bars),
        events: tuplesToEvents(events),
        contentSha256: recomputed,
        rows: bars.length,
        eventCount: events.length,
        payloadJson: canonicalJson(bars, events),
      },
    }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
}
