// 训练与历史快照的绑定（DATA-HISTORY-BINDING）：
// 创建训练时把「该股日线原始数据＋权息事件」定格为不可变快照（内容哈希去重），训练行只持久化快照 ID；
// 之后所有行情读取（K线/分页/推进/权息入账/画线基准）都按快照，不再回落到现势 TDX/在线来源。
//
// 存储：主库同目录 history-versions/history.sqlite（与 DATA-03 市场版本共用侧车，模块自有表）。
// 主库为 :memory: 时快照存在进程内 WeakMap（测试台架），不具备跨重启语义（本来也没有主库可重启）。
// 读路径每次操作都重新打开侧车、读完即关：侧车被删除/替换/外部改写都能被立刻感知，绝不用缓存冒充旧版。

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { AppConfig } from '../../config.js'
import type { AdjustmentEvent } from '../../tdx/gbbq.js'
import type { DayBar } from '../../tdx/dayfile.js'
import { HistoryStore, type TrainingSnapshotRow } from './store.js'
import { HttpError } from '../../train/http-error.js'
import {
  buildTrainingSnapshotPayload, parseTrainingSnapshotPayload,
  type TrainingSnapshotContents,
} from './training-snapshot.js'

export type TrainingSnapshotState = 'ok' | 'missing' | 'corrupt' | 'mismatch' | 'unavailable'

export interface RetainTrainingSnapshotInput {
  market: string
  code: string
  createdAt: string
  sourceKind: string
  sourceVersion?: string | null
  bars: DayBar[]
  events: AdjustmentEvent[]
}

export interface RetainedTrainingSnapshot {
  id: string
  contents: TrainingSnapshotContents
  /** true＝同股同内容已存在，复用既有快照（内容寻址去重） */
  reused: boolean
}

export interface TrainingSnapshotRead {
  state: TrainingSnapshotState
  snapshotId: string
  reason?: string
  snapshot?: TrainingSnapshotContents
  sidecarDirectory: string | null
}

export interface TrainingSnapshotAudit {
  trainings: number
  bound: number
  legacy: number
  legacyRunning: number
  legacySettled: number
  ok: number
  missing: number
  corrupt: number
  mismatch: number
  unavailable: number
  snapshotRows: number
  sidecarPresent: boolean
  sidecarDirectory: string | null
  /** 侧车里有、但没有任何训练引用的快照（迁移核对用，最多预览 20 条） */
  orphans: Array<{ id: string; market: string; code: string; rows: number; createdAt: string }>
  /** 已绑定但当前读不到的旧局（数量与预览，最多 20 条） */
  missingPreview: Array<{ id: number; code: string; startDate: string; snapshotId: string; reason: string }>
}

const SIDECAR_DIRECTORY = 'history-versions'
const PREVIEW_LIMIT = 20

let memoryStores = new WeakMap<DatabaseSync, Map<string, TrainingSnapshotRow>>()
let databaseConfigs = new WeakMap<DatabaseSync, Pick<AppConfig, 'databasePath'>>()

/** 记住主库对应的数据目录：同步读取路径（画线基准/旧流水重放）没拿到 config 时兜底。 */
export function rememberSnapshotConfig(database: DatabaseSync, config: Pick<AppConfig, 'databasePath'>): void {
  if (!databaseConfigs.has(database)) databaseConfigs.set(database, { databasePath: config.databasePath })
}

export function snapshotConfigOf(database: DatabaseSync): Pick<AppConfig, 'databasePath'> | undefined {
  return databaseConfigs.get(database)
}

/** 侧车目录；主库为 :memory: 时返回 null（改用进程内快照表）。 */
export function historyDirectoryOf(config: Pick<AppConfig, 'databasePath'>): string | null {
  if (!config.databasePath || config.databasePath === ':memory:') return null
  return join(dirname(config.databasePath), SIDECAR_DIRECTORY)
}

/** 测试模拟进程重启：丢弃进程内快照缓存（文件库读路径本就每次重开侧车）。 */
export function resetHistoryBindingCache(): void {
  memoryStores = new WeakMap()
  databaseConfigs = new WeakMap()
}

function memoryStore(database: DatabaseSync): Map<string, TrainingSnapshotRow> {
  let store = memoryStores.get(database)
  if (!store) {
    store = new Map()
    memoryStores.set(database, store)
  }
  return store
}

function snapshotIdOf(market: string, code: string, contentSha256: string): string {
  // 内容寻址：同股同内容得到同一 ID（幂等、跨重启稳定）；不同股票不会互相去重。
  return createHash('sha256').update(`${market}\n${code}\n${contentSha256}`, 'utf8').digest('hex')
}

function withFileStore<T>(config: Pick<AppConfig, 'databasePath'>, mode: 'read' | 'write', action: (store: HistoryStore, directory: string) => T): T {
  const directory = historyDirectoryOf(config)
  if (directory === null) throw new Error('内存主库没有文件侧车')
  if (mode === 'write') mkdirSync(directory, { recursive: true })
  const store = mode === 'write' ? HistoryStore.openSync(directory) : HistoryStore.openReadOnlySync(directory)
  try {
    return action(store, directory)
  } finally {
    store.close()
  }
}

/**
 * 创建前定格历史快照：校验并规范化日线＋权息，按内容哈希去重后持久化。
 * 落盘失败直接抛错——调用方不得继续创建训练（不建半份训练）。
 */
export function retainTrainingSnapshot(
  database: DatabaseSync,
  config: Pick<AppConfig, 'databasePath'>,
  input: RetainTrainingSnapshotInput,
): RetainedTrainingSnapshot {
  rememberSnapshotConfig(database, config)
  const contents = buildTrainingSnapshotPayload(input)
  const id = snapshotIdOf(contents.market, contents.code, contents.contentSha256)
  const row: TrainingSnapshotRow = {
    id,
    market: contents.market,
    code: contents.code,
    createdAt: contents.createdAt,
    sourceKind: contents.sourceKind,
    sourceVersion: contents.sourceVersion,
    rows: contents.rows,
    eventCount: contents.eventCount,
    sha256: contents.contentSha256,
    payloadJson: contents.payloadJson,
  }
  if (historyDirectoryOf(config) === null) {
    const store = memoryStore(database)
    const existing = store.get(id)
    if (existing) {
      if (existing.sha256 !== row.sha256) throw new Error(`内存快照 ID 冲突（${id.slice(0, 12)}…）`)
      return { id, contents, reused: true }
    }
    store.set(id, row)
    return { id, contents, reused: false }
  }
  try {
    return withFileStore(config, 'write', store => {
      const existing = store.findTrainingSnapshotByContent(contents.market, contents.code, contents.contentSha256)
      if (existing) {
        return { id: existing.id, contents, reused: true }
      }
      store.insertTrainingSnapshot(row)
      return { id, contents, reused: false }
    })
  } catch (error) {
    const directory = historyDirectoryOf(config)
    throw new HttpError(
      500,
      `历史快照无法落盘（${directory ?? ':memory:'}）：${error instanceof Error ? error.message : String(error)}`,
      'TRAINING_SNAPSHOT_RETAIN_FAILED',
    )
  }
}

function readRow(database: DatabaseSync, config: Pick<AppConfig, 'databasePath'>, snapshotId: string): { row: TrainingSnapshotRow | null; directory: string | null; unavailable?: string } {
  const directory = historyDirectoryOf(config)
  if (directory === null) {
    return { row: memoryStore(database).get(snapshotId) ?? null, directory }
  }
  if (!existsSync(join(directory, 'history.sqlite'))) {
    return { row: null, directory, unavailable: `历史版本侧车库不存在（${join(directory, 'history.sqlite')}），本局创建时的行情快照已不可读取` }
  }
  try {
    const row = withFileStore(config, 'read', store => store.getTrainingSnapshot(snapshotId))
    return { row, directory }
  } catch (error) {
    return { row: null, directory, unavailable: `历史版本侧车库无法读取：${error instanceof Error ? error.message : String(error)}` }
  }
}

/** 按快照 ID 读取历史行情；任何失败都如实返回状态与原因，绝不回落到现势来源。 */
export function readTrainingSnapshot(
  database: DatabaseSync,
  config: Pick<AppConfig, 'databasePath'>,
  snapshotId: string,
  identity: { market: string; code: string },
): TrainingSnapshotRead {
  rememberSnapshotConfig(database, config)
  const found = readRow(database, config, snapshotId)
  if (found.unavailable) return { state: 'unavailable', snapshotId, reason: found.unavailable, sidecarDirectory: found.directory }
  if (!found.row) {
    return {
      state: 'missing',
      snapshotId,
      reason: `侧车中没有快照 ${snapshotId.slice(0, 12)}…（记录可能被删除或迁移未完成）`,
      sidecarDirectory: found.directory,
    }
  }
  const row = found.row
  if (row.market !== identity.market || row.code !== identity.code) {
    return {
      state: 'mismatch',
      snapshotId,
      reason: `快照 ${snapshotId.slice(0, 12)}… 属于 ${row.market}${row.code}，与训练股票 ${identity.market}${identity.code} 不符`,
      sidecarDirectory: found.directory,
    }
  }
  const parsed = parseTrainingSnapshotPayload(row.payloadJson, row.sha256)
  if (!parsed.ok) {
    return {
      state: 'corrupt',
      snapshotId,
      reason: `快照内容损坏：${parsed.reason}`,
      sidecarDirectory: found.directory,
    }
  }
  if (parsed.contents.rows !== row.rows || parsed.contents.eventCount !== row.eventCount) {
    return {
      state: 'corrupt',
      snapshotId,
      reason: `快照计数不一致（记录 ${row.rows} 根 / ${row.eventCount} 条权息，内容 ${parsed.contents.rows} 根 / ${parsed.contents.eventCount} 条）`,
      sidecarDirectory: found.directory,
    }
  }
  return {
    state: 'ok',
    snapshotId,
    sidecarDirectory: found.directory,
    snapshot: {
      ...parsed.contents,
      market: row.market,
      code: row.code,
      createdAt: row.createdAt,
      sourceKind: row.sourceKind,
      sourceVersion: row.sourceVersion,
    },
  }
}

/**
 * 创建失败清理：删除本次刚写入、且没有任何训练引用的快照（复用既有快照或已被引用时不动）。
 * 侧车与主库是同一个 SQLite 文件里的两个库，无法共享事务；用「先落盘、失败回收」保证不留孤儿引用。
 */
export function releaseUnusedSnapshot(
  database: DatabaseSync,
  config: Pick<AppConfig, 'databasePath'>,
  snapshotId: string,
): boolean {
  rememberSnapshotConfig(database, config)
  const used = database.prepare('SELECT id FROM trainings WHERE snapshot_id = ? LIMIT 1').get(snapshotId)
  if (used) return false
  if (historyDirectoryOf(config) === null) {
    return memoryStore(database).delete(snapshotId)
  }
  try {
    return withFileStore(config, 'write', store => {
      store.deleteTrainingSnapshot(snapshotId)
      return true
    })
  } catch {
    return false
  }
}

/** 迁移/巡检：核对主库引用与侧车快照配对，给出数量与预览（缺件、孤儿、旧局）。 */
export function auditTrainingSnapshotBindings(
  database: DatabaseSync,
  config: Pick<AppConfig, 'databasePath'>,
): TrainingSnapshotAudit {
  const rows = database.prepare('SELECT id, code, market, start_date, snapshot_id FROM trainings ORDER BY id')
    .all() as unknown as Array<{ id: number; code: string; market: string; start_date: string; snapshot_id: string | null }>
  const directory = historyDirectoryOf(config)
  const sidecarPresent = directory === null ? true : existsSync(join(directory, 'history.sqlite'))
  let snapshotRows: TrainingSnapshotRow[] = []
  if (directory === null) {
    snapshotRows = [...memoryStore(database).values()]
  } else if (sidecarPresent) {
    try {
      snapshotRows = withFileStore(config, 'read', store => store.listTrainingSnapshots())
    } catch {
      snapshotRows = []
    }
  }
  const referenced = new Set(rows.map(row => row.snapshot_id).filter((id): id is string => typeof id === 'string'))
  const audit: TrainingSnapshotAudit = {
    trainings: rows.length,
    bound: 0, legacy: 0, legacyRunning: 0, legacySettled: 0,
    ok: 0, missing: 0, corrupt: 0, mismatch: 0, unavailable: 0,
    snapshotRows: snapshotRows.length,
    sidecarPresent,
    sidecarDirectory: directory,
    orphans: [],
    missingPreview: [],
  }
  for (const row of snapshotRows) {
    if (referenced.has(row.id)) continue
    if (audit.orphans.length >= PREVIEW_LIMIT) break
    audit.orphans.push({ id: row.id, market: row.market, code: row.code, rows: row.rows, createdAt: row.createdAt })
  }
  for (const row of rows) {
    if (!row.snapshot_id) {
      audit.legacy += 1
      const status = database.prepare('SELECT status FROM trainings WHERE id = ?').get(row.id) as unknown as { status: string } | undefined
      if (status?.status === 'running') audit.legacyRunning += 1
      else audit.legacySettled += 1
      continue
    }
    audit.bound += 1
    const read = readTrainingSnapshot(database, config, row.snapshot_id, { market: row.market, code: row.code })
    audit[read.state] += 1
    if (read.state !== 'ok' && audit.missingPreview.length < PREVIEW_LIMIT) {
      audit.missingPreview.push({ id: row.id, code: row.code, startDate: row.start_date, snapshotId: row.snapshot_id, reason: read.reason ?? read.state })
    }
  }
  return audit
}
