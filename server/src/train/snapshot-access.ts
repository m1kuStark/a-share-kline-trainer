// 训练行 → 历史快照读取适配（DATA-HISTORY-BINDING）。
// 有 snapshot_id 的训练一律按快照读；读不到时只报持久事实并阻断行情派生操作，
// 绝不回落到现势 TDX/在线来源。改造前创建（snapshot_id 为空）的训练标记「创建版本不可证」。

import type { DatabaseSync } from 'node:sqlite'
import type { AppConfig } from '../config.js'
import { readTrainingSnapshot, snapshotConfigOf, type TrainingSnapshotState } from '../data/history/binding.js'
import type { TrainingSnapshotContents } from '../data/history/training-snapshot.js'
import type { AdjustmentEvent } from '../tdx/gbbq.js'
import type { DayBar } from '../tdx/dayfile.js'
import type { TdxMarket } from '../tdx/stocks.js'
import { HttpError } from './http-error.js'

export interface SnapshotBearingRow {
  id: number
  code: string
  market: string
  start_date: string
  current_date: string | null
  planned_end: string
  created_at: string
  snapshot_id?: string | null
}

export interface TrainingSnapshotMetaView {
  /** snapshot＝创建时已定格历史行情；unverifiable＝改造前创建，创建版本不可证 */
  creationVerification: 'snapshot' | 'unverifiable'
  state: TrainingSnapshotState | 'legacy'
  id?: string
  createdAt?: string
  rows?: number
  events?: number
  contentSha256?: string
  sourceKind?: string
  sourceVersion?: string | null
  reason?: string
}

export interface PersistedSnapshotFacts {
  trainingId: number
  code: string
  market: string
  startDate: string
  currentDate: string | null
  plannedEnd: string
  createdAt: string
  snapshotId: string | null
}

export interface SnapshotMarketData {
  snapshot: TrainingSnapshotContents
  bars: DayBar[]
  events: AdjustmentEvent[]
}

export function snapshotIdOfRow(row: SnapshotBearingRow): string | null {
  return typeof row.snapshot_id === 'string' && row.snapshot_id.length > 0 ? row.snapshot_id : null
}

export function persistedFactsOf(row: SnapshotBearingRow): PersistedSnapshotFacts {
  return {
    trainingId: row.id,
    code: row.code,
    market: row.market,
    startDate: row.start_date,
    currentDate: row.current_date,
    plannedEnd: row.planned_end,
    createdAt: row.created_at,
    snapshotId: snapshotIdOfRow(row),
  }
}

function configFor(database: DatabaseSync, config: AppConfig | undefined): AppConfig | undefined {
  return config ?? (snapshotConfigOf(database) as AppConfig | undefined)
}

/** 训练 meta 上暴露的快照视图：旧局明确标「创建版本不可证」，缺版给出原因。 */
export function snapshotViewOf(
  database: DatabaseSync,
  row: SnapshotBearingRow,
  config?: AppConfig,
): TrainingSnapshotMetaView {
  const snapshotId = snapshotIdOfRow(row)
  if (snapshotId === null) {
    return {
      creationVerification: 'unverifiable',
      state: 'legacy',
      reason: '改造前创建的训练没有历史行情快照，创建版本不可证；已持久化的成交、权益点与日期保持不变',
    }
  }
  const effective = configFor(database, config)
  if (!effective) {
    return {
      creationVerification: 'snapshot',
      state: 'unavailable',
      id: snapshotId,
      reason: '当前调用未提供训练数据库目录，无法读取历史快照',
    }
  }
  const read = readTrainingSnapshot(database, effective, snapshotId, { market: row.market, code: row.code })
  if (read.state !== 'ok' || !read.snapshot) {
    return {
      creationVerification: 'snapshot',
      state: read.state,
      id: snapshotId,
      reason: read.reason,
    }
  }
  const snapshot = read.snapshot
  return {
    creationVerification: 'snapshot',
    state: 'ok',
    id: snapshotId,
    createdAt: snapshot.createdAt,
    rows: snapshot.rows,
    events: snapshot.eventCount,
    contentSha256: snapshot.contentSha256,
    sourceKind: snapshot.sourceKind,
    sourceVersion: snapshot.sourceVersion,
  }
}

function snapshotUnavailableError(row: SnapshotBearingRow, state: TrainingSnapshotState, reason: string): HttpError {
  const facts = persistedFactsOf(row) as unknown as Record<string, unknown>
  const statusCode = state === 'unavailable' ? 503 : 409
  const code = state === 'missing'
    ? 'TRAINING_SNAPSHOT_MISSING'
    : state === 'corrupt'
      ? 'TRAINING_SNAPSHOT_CORRUPT'
      : state === 'mismatch'
        ? 'TRAINING_SNAPSHOT_MISMATCH'
        : 'TRAINING_SNAPSHOT_UNAVAILABLE'
  const persisted = `本局创建于 ${row.created_at}，起始日 ${row.start_date}，当前推进至 ${row.current_date ?? row.start_date}，计划结束 ${row.planned_end}`
  return new HttpError(
    statusCode,
    `训练 ${row.id}（${row.market}${row.code}）创建时的行情快照不可用：${reason}；${persisted}。为避免用现势行情顶替历史，已阻断行情派生操作`,
    code,
    facts,
  )
}

/**
 * 按训练读取行情：绑定了快照就必须读到快照，失败抛 409/503（附持久事实）；
 * 旧局（无 snapshot_id）返回 null，由调用方沿用改造前的现势读取路径（旧局不补绑）。
 */
export function snapshotMarketDataOf(
  database: DatabaseSync,
  config: AppConfig | undefined,
  row: SnapshotBearingRow,
): SnapshotMarketData | null {
  const snapshotId = snapshotIdOfRow(row)
  if (snapshotId === null) return null
  const effective = configFor(database, config)
  if (!effective) {
    throw snapshotUnavailableError(row, 'unavailable', '当前调用缺少训练数据库目录配置')
  }
  const read = readTrainingSnapshot(database, effective, snapshotId, { market: row.market, code: row.code })
  if (read.state !== 'ok' || !read.snapshot) {
    throw snapshotUnavailableError(row, read.state, read.reason ?? read.state)
  }
  // 快照只存单只股票的权息，market/code 由训练行补回，供既有复权/入账函数直接使用。
  const events: AdjustmentEvent[] = read.snapshot.events.map(event => ({
    ...event,
    market: row.market as TdxMarket,
    code: row.code,
  }))
  return { snapshot: read.snapshot, bars: read.snapshot.bars, events }
}

/** 画线基准/旧流水重放用：快照权息；旧局返回 null（沿用主库权息缓存）。 */
export function snapshotEventsOf(
  database: DatabaseSync,
  config: AppConfig | undefined,
  row: SnapshotBearingRow,
): AdjustmentEvent[] | null {
  return snapshotMarketDataOf(database, config, row)?.events ?? null
}
