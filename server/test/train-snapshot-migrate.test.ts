import { DatabaseSync } from 'node:sqlite'
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { migrateDatabase, openDatabase } from '../src/db.js'
import { auditTrainingSnapshotBindings } from '../src/data/history/binding.js'
import { trainingBars, trainingSnapshot } from '../src/train/engine.js'
import { createTraining } from '../src/train/engine.js'
import {
  BENCH_CODE, BENCH_DATES, DATASET_A, DATASET_B, benchConfig, contentHashOf, createBenchSource,
  registerBenchSource, type BenchDataset,
} from './helpers/snapshot-bench.js'

// HIST-BIND-MIGRATE（DATA-HISTORY-BINDING）
// 迁移核对：主库引用与侧车快照配对。三次演练：只迁主库（缺侧车）、侧车错配、恢复配对。
// 缺件给数量与预览；迁移后仍按原快照读，绝不用现挂行情补齐。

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

interface BaseRun {
  directory: string
  databasePath: string
  id: number
  snapshotId: string
}

async function createRunIn(directory: string, dataset: BenchDataset): Promise<BaseRun> {
  const databasePath = join(directory, 'trainer.sqlite')
  const database = openDatabase(databasePath)
  migrateDatabase(database)
  const source = createBenchSource(dataset)
  const unregister = registerBenchSource(source)
  try {
    const config = benchConfig(databasePath)
    const training = await createTraining(database, config, {
      tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000,
    })
    return { directory, databasePath, id: training.id, snapshotId: (training.snapshot as { id: string }).id }
  } finally {
    database.close()
    unregister()
  }
}

/** 复制主库（已关闭，避免带走 WAL 句柄）；可选复制侧车目录。 */
async function copyRun(target: string, run: BaseRun, options: { sidecar: boolean }): Promise<{ databasePath: string }> {
  const databasePath = join(target, 'trainer.sqlite')
  await cp(run.databasePath, databasePath)
  if (options.sidecar) {
    await cp(join(run.directory, 'history-versions'), join(target, 'history-versions'), { recursive: true })
  }
  return { databasePath }
}

function openMigrated(databasePath: string): DatabaseSync {
  const database = openDatabase(databasePath)
  migrateDatabase(database)
  databases.push(database)
  return database
}

describe('HIST-BIND-MIGRATE：主库引用与侧车快照迁移核对', () => {
  it('只迁主库（缺侧车）：审计给出缺件数量与预览，读取报不可用而非现势顶替', async () => {
    const baseDir = await tempDirectory('snapshot-migrate-base-')
    const base = await createRunIn(baseDir, DATASET_A)
    const target = await tempDirectory('snapshot-migrate-mainonly-')
    const { databasePath } = await copyRun(target, base, { sidecar: false })
    const database = openMigrated(databasePath)
    const config = benchConfig(databasePath)

    const audit = auditTrainingSnapshotBindings(database, config)
    expect(audit).toMatchObject({
      trainings: 1, bound: 1, legacy: 0, ok: 0, missing: 0, corrupt: 0, mismatch: 0, unavailable: 1,
      snapshotRows: 0, sidecarPresent: false, sidecarDirectory: join(target, 'history-versions'),
    })
    expect(audit.missingPreview).toHaveLength(1)
    expect(audit.missingPreview[0]).toMatchObject({ id: base.id, snapshotId: base.snapshotId })
    expect(audit.missingPreview[0].reason).toContain('历史版本侧车库不存在')

    const view = trainingSnapshot(database, base.id, config)
    expect(view.training.snapshot?.state).toBe('unavailable')
    const error = await trainingBars(database, config, base.id, '1D', 0).then(() => null, (reason: unknown) => reason)
    expect(error).toMatchObject({ statusCode: 503, code: 'TRAINING_SNAPSHOT_UNAVAILABLE', facts: { snapshotId: base.snapshotId } })
  })

  it('侧车错配：缺件计入 missing，孤儿快照列出，读取不按错配快照冒充', async () => {
    const baseDir = await tempDirectory('snapshot-migrate-base2-')
    const base = await createRunIn(baseDir, DATASET_A)
    const otherDir = await tempDirectory('snapshot-migrate-other-')
    const other = await createRunIn(otherDir, DATASET_B)
    const target = await tempDirectory('snapshot-migrate-mismatch-')
    const { databasePath } = await copyRun(target, base, { sidecar: false })
    // 只拷贝 B 的侧车：主库引用 A 的快照 ID，侧车里只有 B 的快照。
    await cp(join(other.directory, 'history-versions'), join(target, 'history-versions'), { recursive: true })
    const database = openMigrated(databasePath)
    const config = benchConfig(databasePath)

    const audit = auditTrainingSnapshotBindings(database, config)
    expect(audit).toMatchObject({
      trainings: 1, bound: 1, ok: 0, missing: 1, corrupt: 0, mismatch: 0, unavailable: 0,
      snapshotRows: 1, sidecarPresent: true,
    })
    expect(audit.missingPreview[0]).toMatchObject({ id: base.id, snapshotId: base.snapshotId })
    expect(audit.missingPreview[0].reason).toContain('侧车中没有快照')
    expect(audit.orphans.map(row => row.id)).toEqual([other.snapshotId])

    const error = await trainingBars(database, config, base.id, '1D', 0).then(() => null, (reason: unknown) => reason)
    expect(error).toMatchObject({ statusCode: 409, code: 'TRAINING_SNAPSHOT_MISSING' })
  })

  it('恢复配对：审计全配对、无缺件无孤儿；迁移后旧局仍按原快照读（A 收盘，不是 B）', async () => {
    const baseDir = await tempDirectory('snapshot-migrate-base3-')
    const base = await createRunIn(baseDir, DATASET_A)
    const target = await tempDirectory('snapshot-migrate-restored-')
    const { databasePath } = await copyRun(target, base, { sidecar: true })
    const database = openMigrated(databasePath)
    const config = benchConfig(databasePath)

    const audit = auditTrainingSnapshotBindings(database, config)
    expect(audit).toMatchObject({
      trainings: 1, bound: 1, legacy: 0, ok: 1, missing: 0, corrupt: 0, mismatch: 0, unavailable: 0,
      snapshotRows: 1, sidecarPresent: true,
    })
    expect(audit.missingPreview).toEqual([])
    expect(audit.orphans).toEqual([])

    const view = trainingSnapshot(database, base.id, config)
    expect(view.training.snapshot).toMatchObject({
      state: 'ok', id: base.snapshotId, contentSha256: contentHashOf(DATASET_A), rows: DATASET_A.bars.length,
    })
    // 未推进：可见 K 线只到当前推进日（第 1 根），但快照整段 40 根已恢复。
    const bars = await trainingBars(database, config, base.id, '1D', 0)
    expect(bars.length).toBe(1)
    expect(bars.every(bar => bar.close < 20)).toBe(true)
    expect(view.training.snapshot?.rows).toBe(DATASET_A.bars.length)
  })
})
