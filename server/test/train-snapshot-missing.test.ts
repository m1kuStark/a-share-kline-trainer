import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { registerApi } from '../src/api.js'
import { migrateDatabase, openDatabase } from '../src/db.js'
import { advanceTraining, createTraining, placeOrder, tradeTraining, trainingBars, trainingSnapshot } from '../src/train/engine.js'
import type { AppConfig } from '../src/config.js'
import {
  BENCH_CODE, BENCH_DATES, DATASET_A, DATASET_B, benchConfig, contentHashOf, createBenchSource,
  registerBenchSource, type BenchSource,
} from './helpers/snapshot-bench.js'

// HIST-BIND-MISSING（DATA-HISTORY-BINDING）
// 快照缺失/损坏/身份不符/侧车不可用：只展示持久事实并阻断行情派生操作，绝不用现势行情顶替。
// 夹具全部在独立临时目录（主库 + history-versions 侧车），不触碰个人库与共享快照。

const disposers: Array<() => void> = []
const directories: string[] = []
const databases: DatabaseSync[] = []
const apps: FastifyInstance[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close()
  for (const dispose of disposers.splice(0)) dispose()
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

interface FileRun {
  directory: string
  databasePath: string
  database: DatabaseSync
  config: AppConfig
  source: BenchSource
  id: number
  snapshotId: string
}

async function createFileRun(): Promise<FileRun> {
  const directory = await mkdtemp(join(tmpdir(), 'snapshot-missing-'))
  directories.push(directory)
  const databasePath = join(directory, 'trainer.sqlite')
  const database = openDatabase(databasePath)
  migrateDatabase(database)
  databases.push(database)
  const source = createBenchSource(DATASET_A)
  disposers.push(registerBenchSource(source))
  const config = benchConfig(databasePath)
  const training = await createTraining(database, config, {
    tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000,
  })
  return {
    directory, databasePath, database, config, source, id: training.id,
    snapshotId: (training.snapshot as { id: string }).id,
  }
}

function sidecarPath(run: FileRun): string {
  return join(run.directory, 'history-versions', 'history.sqlite')
}

function openSidecar(run: FileRun): DatabaseSync {
  return new DatabaseSync(sidecarPath(run))
}

async function expectancyOf(run: FileRun, statusCode: number, code: string, snapshotId: string): Promise<void> {
  // 先换源到 B：若实现回落现势，就会读到 90，而不是抛错。
  run.source.setDataset(DATASET_B)
  const view = trainingSnapshot(run.database, run.id, run.config)
  expect(view.training.snapshot?.creationVerification).toBe('snapshot')
  expect(view.training.snapshot?.id).toBe(snapshotId)
  // 持久事实仍可读：起始日/当前推进日/创建时间来自训练行，不依赖快照内容。
  expect(view.training.startDate).toBe(BENCH_DATES[0])
  expect(view.training.createdAt).toBeTruthy()

  const barsError = await trainingBars(run.database, run.config, run.id, '1D', 0).then(() => null, (error: unknown) => error)
  expect(barsError).toMatchObject({ statusCode, code, facts: { trainingId: run.id, snapshotId } })
  expect((barsError as Error).message).toContain('已阻断行情派生操作')

  const advanceError = await advanceTraining(run.database, run.config, run.id).then(() => null, (error: unknown) => error)
  expect(advanceError).toMatchObject({ statusCode, code })
  const tradeError = await tradeTraining(run.database, run.id, { side: 'buy', shares: 100 }, run.config)
    .then(() => null, (error: unknown) => error)
  expect(tradeError).toMatchObject({ statusCode, code })
  let orderError: unknown = null
  try {
    placeOrder(run.database, run.id, { side: 'buy', order_type: 'limit', trigger_price: 9, shares: 100 }, run.config)
  } catch (error) {
    orderError = error
  }
  expect(orderError).toMatchObject({ statusCode, code })
  const facts = run.database.prepare('SELECT COUNT(*) AS trades FROM trades WHERE training_id = ?').get(run.id) as { trades: number }
  expect(facts.trades).toBe(0)
  expect(trainingSnapshot(run.database, run.id, run.config).training.currentDate).toBe(BENCH_DATES[0])

  const app = Fastify()
  apps.push(app)
  await registerApi(app, run.config, run.database)
  const response = await app.inject({ method: 'GET', url: `/api/trainings/${run.id}/bars` })
  expect(response.statusCode).toBe(statusCode)
  const body = response.json() as { error: string; code: string; facts: { trainingId: number; snapshotId: string; code: string } }
  expect(body.code).toBe(code)
  expect(body.facts).toMatchObject({ trainingId: run.id, snapshotId, code: BENCH_CODE })
  expect(body.error).toContain('已阻断行情派生操作')
}

describe('HIST-BIND-MISSING：快照读不到时展示持久事实并阻断派生操作', () => {
  it('侧车快照被删除：state=missing、409 TRAINING_SNAPSHOT_MISSING，K线/推进均不回落现势', async () => {
    const run = await createFileRun()
    const store = openSidecar(run)
    try {
      store.prepare('DELETE FROM training_snapshots WHERE id = ?').run(run.snapshotId)
    } finally {
      store.close()
    }
    const view = trainingSnapshot(run.database, run.id, run.config)
    expect(view.training.snapshot?.state).toBe('missing')
    expect(view.training.snapshot?.reason).toContain('侧车中没有快照')
    await expectancyOf(run, 409, 'TRAINING_SNAPSHOT_MISSING', run.snapshotId)
  })

  it('快照内容被篡改：state=corrupt、409 TRAINING_SNAPSHOT_CORRUPT', async () => {
    const run = await createFileRun()
    const store = openSidecar(run)
    try {
      store.prepare('UPDATE training_snapshots SET payload_json = ? WHERE id = ?')
        .run('{"version":1,"bars":[],"events":[]}', run.snapshotId)
    } finally {
      store.close()
    }
    const view = trainingSnapshot(run.database, run.id, run.config)
    expect(view.training.snapshot?.state).toBe('corrupt')
    expect(view.training.snapshot?.reason).toContain('快照内容损坏')
    await expectancyOf(run, 409, 'TRAINING_SNAPSHOT_CORRUPT', run.snapshotId)
  })

  it('快照属于别的股票：state=mismatch、409 TRAINING_SNAPSHOT_MISMATCH（不按错股行情读）', async () => {
    const run = await createFileRun()
    const store = openSidecar(run)
    try {
      store.prepare("UPDATE training_snapshots SET code = '600519' WHERE id = ?").run(run.snapshotId)
    } finally {
      store.close()
    }
    const view = trainingSnapshot(run.database, run.id, run.config)
    expect(view.training.snapshot?.state).toBe('mismatch')
    expect(view.training.snapshot?.reason).toContain('与训练股票 sh600000 不符')
    await expectancyOf(run, 409, 'TRAINING_SNAPSHOT_MISMATCH', run.snapshotId)
  })

  it('侧车库整体不可用：state=unavailable、503 TRAINING_SNAPSHOT_UNAVAILABLE', async () => {
    const run = await createFileRun()
    const original = run.database
    original.close()
    await removeDirectoryWithRetry(join(run.directory, 'history-versions'))
    const reopened = openDatabase(run.databasePath)
    migrateDatabase(reopened)
    databases.push(reopened)
    const view = trainingSnapshot(reopened, run.id, run.config)
    expect(view.training.snapshot?.state).toBe('unavailable')
    expect(view.training.snapshot?.reason).toContain('历史版本侧车库不存在')
    // 用重开后的连接替换（afterEach 会再 close 一次，try/catch 已容错）。
    const replaced: FileRun = { ...run, database: reopened }
    const barsError = await trainingBars(reopened, replaced.config, replaced.id, '1D', 0).then(() => null, (error: unknown) => error)
    expect(barsError).toMatchObject({ statusCode: 503, code: 'TRAINING_SNAPSHOT_UNAVAILABLE' })
    const app = Fastify()
    apps.push(app)
    await registerApi(app, replaced.config, reopened)
    const response = await app.inject({ method: 'GET', url: `/api/trainings/${replaced.id}/bars` })
    expect(response.statusCode).toBe(503)
    expect((response.json() as { code: string }).code).toBe('TRAINING_SNAPSHOT_UNAVAILABLE')
  })
})

describe('HIST-BIND-READ：创建后快照内容与来源一致', () => {
  it('文件库快照指纹等于 A 台架内容哈希（10/分红1），不是 B（90/分红3）', async () => {
    const run = await createFileRun()
    const view = trainingSnapshot(run.database, run.id, run.config)
    expect(view.training.snapshot).toMatchObject({
      state: 'ok', rows: DATASET_A.bars.length, events: DATASET_A.events.length,
      contentSha256: contentHashOf(DATASET_A), sourceVersion: 'bench-a',
    })
    const bars = await trainingBars(run.database, run.config, run.id, '1D', 0)
    expect(bars.length).toBeGreaterThan(0)
    expect(bars.every(bar => bar.close < 20)).toBe(true)
  })
})
