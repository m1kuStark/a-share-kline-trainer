// DATA-HISTORY-BINDING 返修回归：随机链同读、重练新快照、落盘失败可诊断、
// 真 v1 主库/侧车迁移、只读打开不改库。台架只写独立临时目录与内存库。

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { migrateDatabase, openDatabase } from '../src/db.js'
import { HistoryStore } from '../src/data/history/store.js'
import { retainTrainingSnapshot } from '../src/data/history/binding.js'
import {
  createTraining, retrainTraining, settleTraining, trainingBars, trainingSnapshot,
} from '../src/train/engine.js'
import { createConfirmedRandomTraining } from './confirmed-random.js'
import {
  BENCH_CODE, BENCH_DATES, DATASET_A, DATASET_B, benchConfig, contentHashOf, createBenchSource,
  memoryDatabase, registerBenchSource, weekdayDates, type BenchDataset,
} from './helpers/snapshot-bench.js'

const directories: string[] = []
const databases: DatabaseSync[] = []
afterEach(async () => {
  for (const database of databases.splice(0)) {
    try { database.close() } catch { /* 已关闭 */ }
  }
  for (const directory of directories.splice(0)) await removeDirectoryWithRetry(directory)
})

async function removeDirectoryWithRetry(directory: string): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      await rm(directory, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt === 9) throw error
      await new Promise(resolve => setTimeout(resolve, 200))
    }
  }
}

async function tempDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  directories.push(directory)
  return directory
}

function longDataset(close: number): BenchDataset {
  const dates = weekdayDates('2024-01-01', 300)
  return {
    version: `long-${close}`,
    events: [],
    bars: dates.map(date => ({
      date, open: close, high: close + 0.2, low: close - 0.2, close,
      amount: close * 1_000_000, volume: 1_000_000,
    })),
  }
}

function snapshotView(meta: unknown): Record<string, unknown> {
  return (meta as { snapshot?: Record<string, unknown> }).snapshot ?? {}
}

function fileSha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

describe('DATA-HISTORY-BINDING 返修回归', () => {
  it('随机链与选窗同一次读取：random_time 只读一次日线，切换来源后 K 线仍是 A', async () => {
    const source = createBenchSource(longDataset(10))
    const dispose = registerBenchSource(source)
    const database = memoryDatabase()
    const config = benchConfig()
    try {
      const meta = await createConfirmedRandomTraining(database, config, {
        dimension: 'random_time', code: BENCH_CODE, window_months: 1,
        initial_cash: 1_000_000, adjust_mode: 'forward', random: () => 0,
      })
      expect(source.readCalls.bars).toBe(1)
      expect(snapshotView(meta)).toMatchObject({ state: 'ok', rows: 300 })
      expect(snapshotView(meta).contentSha256).toBe(contentHashOf(longDataset(10)))

      source.setDataset(longDataset(90))
      const bars = await trainingBars(database, config, meta.id, '1D')
      expect(bars.at(-1)?.close).toBe(10)
      expect(source.readCalls.bars).toBe(1)
    } finally {
      dispose()
    }
  })

  it('重练是新的创建：按重练时点行情定格 B 快照，旧局删除后新局读 B', async () => {
    const source = createBenchSource(DATASET_A)
    const dispose = registerBenchSource(source)
    const database = memoryDatabase()
    const config = benchConfig()
    try {
      const meta = await createTraining(database, config, {
        tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000, adjust_mode: 'forward',
      })
      settleTraining(database, meta.id, config)
      database.exec("PRAGMA foreign_keys=OFF; INSERT INTO history_folders(name) VALUES ('练习')")
      database.prepare('INSERT INTO history_folder_items(folder_id,training_id) VALUES (1,?)').run(meta.id)
      source.setDataset(DATASET_B)
      const retrained = await retrainTraining(database, config, meta.id)
      expect(database.prepare('SELECT * FROM history_folder_items').all()).toEqual([])
      expect(database.prepare('SELECT name FROM history_folders').all()).toEqual([{ name: '练习' }])
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      const view = snapshotView(retrained.training)
      expect(view).toMatchObject({ state: 'ok', rows: DATASET_B.bars.length, contentSha256: contentHashOf(DATASET_B) })
      expect((await trainingBars(database, config, retrained.training.id, '1D')).at(-1)?.close).toBe(90)
    } finally {
      dispose()
    }
  })

  it('快照落盘失败给可诊断业务错误，且不落半份训练', async () => {
    const directory = await tempDirectory('snapshot-retain-fail-')
    const blocker = join(directory, 'blocker')
    await writeFile(blocker, 'not a directory')
    const source = createBenchSource(DATASET_A)
    const dispose = registerBenchSource(source)
    const database = memoryDatabase()
    try {
      const error = await createTraining(database, benchConfig(join(blocker, 'trainer.sqlite')), {
        tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000, adjust_mode: 'forward',
      }).then(() => null, (reason: unknown) => reason)
      expect(error).toMatchObject({ statusCode: 500, code: 'TRAINING_SNAPSHOT_RETAIN_FAILED' })
      expect((error as Error).message).toContain('历史快照无法落盘')
      const count = database.prepare('SELECT COUNT(*) AS count FROM trainings').get() as { count: number }
      expect(count.count).toBe(0)
    } finally {
      dispose()
    }
  })

  it('真 v1 主库迁移：无 snapshot_id 列的旧库补列后旧局标不可证，不补绑', async () => {
    const directory = await tempDirectory('snapshot-v1-main-')
    const databasePath = join(directory, 'trainer.sqlite')
    const source = createBenchSource(DATASET_A)
    const dispose = registerBenchSource(source)
    try {
      const database = openDatabase(databasePath)
      migrateDatabase(database)
      const meta = await createTraining(database, benchConfig(databasePath), {
        tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000, adjust_mode: 'forward',
      })
      database.close()
      expect(meta.id).toBeGreaterThan(0)
    } finally {
      dispose()
    }

    const raw = new DatabaseSync(databasePath)
    raw.exec('ALTER TABLE trainings DROP COLUMN snapshot_id')
    raw.close()

    const reopened = openDatabase(databasePath)
    databases.push(reopened)
    migrateDatabase(reopened)
    const columns = reopened.prepare('PRAGMA table_info(trainings)').all() as unknown as Array<{ name: string }>
    expect(columns.some(column => column.name === 'snapshot_id')).toBe(true)
    const row = reopened.prepare('SELECT id, snapshot_id FROM trainings').get() as { id: number; snapshot_id: string | null }
    expect(row.snapshot_id).toBeNull()
    const view = trainingSnapshot(reopened, row.id, benchConfig(databasePath)).training.snapshot
    expect(view).toMatchObject({ creationVerification: 'unverifiable', state: 'legacy' })
  })

  it('真 v1 侧车：只读拒绝并说明低于当前 schema，写路径迁移到 v2 后可读', async () => {
    const directory = await tempDirectory('snapshot-v1-sidecar-')
    const databasePath = join(directory, 'trainer.sqlite')
    const sidecar = join(directory, 'history-versions')
    const source = createBenchSource(DATASET_A)
    const dispose = registerBenchSource(source)
    let id = 0
    let snapshotId = ''
    try {
      const database = openDatabase(databasePath)
      migrateDatabase(database)
      const meta = await createTraining(database, benchConfig(databasePath), {
        tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000, adjust_mode: 'forward',
      })
      id = meta.id
      snapshotId = String(snapshotView(meta).id)
      database.close()
    } finally {
      dispose()
    }

    HistoryStore.openSync(sidecar).close()
    const rawSidecar = new DatabaseSync(join(sidecar, 'history.sqlite'))
    rawSidecar.exec('DROP TABLE training_snapshots')
    rawSidecar.exec('PRAGMA user_version = 1')
    rawSidecar.close()
    expect(() => HistoryStore.openReadOnlySync(sidecar)).toThrow(/低于当前支持/)

    const reopened = openDatabase(databasePath)
    databases.push(reopened)
    migrateDatabase(reopened)
    const view = trainingSnapshot(reopened, id, benchConfig(databasePath)).training.snapshot
    expect(view?.state).toBe('unavailable')
    expect(view?.reason).toContain('低于当前支持')

    const migrate = HistoryStore.openSync(sidecar)
    try {
      expect(migrate.getTrainingSnapshot(snapshotId)).toBeNull()
    } finally {
      migrate.close()
    }
    const migratedRaw = new DatabaseSync(join(sidecar, 'history.sqlite'))
    expect(migratedRaw.prepare('PRAGMA user_version').get()?.user_version).toBe(2)
    expect(migratedRaw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'training_snapshots'").get()).not.toBeUndefined()
    migratedRaw.close()
    // v1 侧车没有快照表，迁移后旧引用为空；按同一内容重新定格会得到同一内容寻址 ID。
    expect(trainingSnapshot(reopened, id, benchConfig(databasePath)).training.snapshot?.state).toBe('missing')
    const config = benchConfig(databasePath)
    const retained = retainTrainingSnapshot(reopened, config, {
      market: 'sh', code: BENCH_CODE, createdAt: new Date().toISOString(),
      sourceKind: 'other', sourceVersion: DATASET_A.version, bars: DATASET_A.bars, events: DATASET_A.events,
    })
    expect(retained.id).toBe(snapshotId)
    expect(trainingSnapshot(reopened, id, config).training.snapshot?.state).toBe('ok')
  })

  it('只读打开不建侧车、不改侧车文件；缺侧车时明确不可用', async () => {
    const directory = await tempDirectory('snapshot-readonly-')
    const databasePath = join(directory, 'trainer.sqlite')
    const sidecar = join(directory, 'history-versions')
    const source = createBenchSource(DATASET_A)
    const dispose = registerBenchSource(source)
    let id = 0
    try {
      const database = openDatabase(databasePath)
      migrateDatabase(database)
      const meta = await createTraining(database, benchConfig(databasePath), {
        tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000, adjust_mode: 'forward',
      })
      id = meta.id
      database.close()
    } finally {
      dispose()
    }
    const sidecarFile = join(sidecar, 'history.sqlite')
    const before = fileSha256(sidecarFile)
    const reopened = openDatabase(databasePath)
    databases.push(reopened)
    migrateDatabase(reopened)
    expect(trainingSnapshot(reopened, id, benchConfig(databasePath)).training.snapshot?.state).toBe('ok')
    reopened.close()
    expect(fileSha256(sidecarFile)).toBe(before)

    await removeDirectoryWithRetry(sidecar)
    expect(() => HistoryStore.openReadOnlySync(sidecar)).toThrow(/不存在/)
    expect(existsSync(sidecar)).toBe(false)
  })
})
