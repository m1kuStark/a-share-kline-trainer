// HIST-BIND-READ（RED→GREEN）：创建后一律按创建时快照读取。
// 台架同股同日 A 收盘 10 / B 收盘 90，A 每 10 股分红 1 / B 分红 3；任何读取都不得跟着来源变。

import { describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrateDatabase, openDatabase } from '../src/db.js'
import { abandonTraining, advanceTraining, createTraining, previewTrainingRange, tradeTraining, trainingBars, trainingSnapshot } from '../src/train/engine.js'
import {
  BENCH_CODE, BENCH_DATES, DATASET_A, DATASET_B, benchConfig, contentHashOf, createBenchSource,
  memoryDatabase, registerBenchSource,
} from './helpers/snapshot-bench.js'

/** Windows 上 SQLite 关闭后 WAL/SHM 句柄可能瞬时占用，删除临时目录做短重试，不降低断言。 */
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

function snapshotView(meta: unknown): Record<string, unknown> {
  return (meta as { snapshot?: Record<string, unknown> }).snapshot ?? {}
}

describe('HIST-BIND-READ 读取按创建快照（A 收盘 10 / B 收盘 90）', () => {
  it('创建后把来源切到 B：K 线收盘仍是 10，不跟着现势变成 90', async () => {
    const source = createBenchSource(DATASET_A)
    const dispose = registerBenchSource(source)
    const database = memoryDatabase()
    const config = benchConfig()
    try {
      const meta = await createTraining(database, config, {
        tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000, adjust_mode: 'forward',
      })
      const before = await trainingBars(database, config, meta.id, '1D')
      expect(before.at(-1)?.close).toBe(10)

      source.setDataset(DATASET_B)
      const after = await trainingBars(database, config, meta.id, '1D')
      expect(after.map(bar => bar.close)).toEqual(before.map(bar => bar.close))
      expect(after.at(-1)?.close).toBe(10)
    } finally {
      dispose()
    }
  })

  it('训练行持久化快照 ID，元信息给出快照事实（行数/内容哈希/来源）', async () => {
    const source = createBenchSource(DATASET_A)
    const dispose = registerBenchSource(source)
    const database = memoryDatabase()
    const config = benchConfig()
    try {
      const meta = await createTraining(database, config, {
        tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000, adjust_mode: 'forward',
      })
      const view = snapshotView(meta)
      expect(view.creationVerification).toBe('snapshot')
      expect(view.state).toBe('ok')
      expect(typeof view.id).toBe('string')
      expect(view.rows).toBe(DATASET_A.bars.length)
      expect(view.events).toBe(DATASET_A.events.length)
      expect(view.contentSha256).toBe(contentHashOf(DATASET_A))
      const row = database.prepare('SELECT snapshot_id FROM trainings WHERE id = ?').get(meta.id) as { snapshot_id: string | null }
      expect(row.snapshot_id).toBe(view.id)
      // 同一股票同一内容再创建（先放弃旧局）复用同一快照 ID：按内容哈希去重
      await abandonTraining(database, meta.id)
      const again = await createTraining(database, config, {
        tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000, adjust_mode: 'raw',
      })
      expect(snapshotView(again).id).toBe(view.id)
    } finally {
      dispose()
    }
  })

  it('推进跨权息日按快照入账：切源到 B 后 100 股两次分红各 10（合计 20），不是 3/10 的 30', async () => {
    const source = createBenchSource(DATASET_A)
    const dispose = registerBenchSource(source)
    const database = memoryDatabase()
    const config = benchConfig()
    try {
      const meta = await createTraining(database, config, {
        tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000, adjust_mode: 'forward',
      })
      await tradeTraining(database, meta.id, { side: 'buy', shares: 100 })
      for (let index = 0; index < 10; index += 1) await advanceTraining(database, config, meta.id)
      source.setDataset(DATASET_B)
      for (let index = 0; index < 10; index += 1) await advanceTraining(database, config, meta.id)
      const events = database.prepare(
        "SELECT date, cash_delta FROM position_events WHERE training_id = ? AND kind = 'corporate_action' ORDER BY date",
      ).all(meta.id) as unknown as Array<{ date: string; cash_delta: number }>
      expect(events.map(event => [event.date, Number(event.cash_delta.toFixed(6))])).toEqual([
        [BENCH_DATES[10], 10],
        [BENCH_DATES[20], 10],
      ])
    } finally {
      dispose()
    }
  })

  it('重启（新连接同一主库文件）后仍读 A 快照：不因新进程/新来源变成 90', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'snapshot-read-'))
    const databasePath = join(directory, 'trainer.sqlite')
    const first = createBenchSource(DATASET_A)
    const disposeFirst = registerBenchSource(first)
    let id = 0
    try {
      const database = openDatabase(databasePath)
      try {
        migrateDatabase(database)
        const config = benchConfig(databasePath)
        const meta = await createTraining(database, config, {
          tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000, adjust_mode: 'forward',
        })
        id = meta.id
        expect((await trainingBars(database, config, id, '1D')).at(-1)?.close).toBe(10)
      } finally {
        database.close()
      }
    } finally {
      disposeFirst()
    }
    const second = createBenchSource(DATASET_B)
    const disposeSecond = registerBenchSource(second)
    try {
      const reopened = openDatabase(databasePath)
      try {
        migrateDatabase(reopened)
        const config = benchConfig(databasePath)
        const bars = await trainingBars(reopened, config, id, '1D')
        expect(bars.at(-1)?.close).toBe(10)
        const snapshot = trainingSnapshot(reopened, id, config)
        expect(snapshot.training.snapshot?.state).toBe('ok')
        expect(snapshot.training.snapshot?.rows).toBe(DATASET_A.bars.length)
      } finally {
        reopened.close()
      }
    } finally {
      disposeSecond()
      // Windows：关闭连接后 WAL/SHM 句柄可能仍被瞬时占用，短重试删除，避免测试自身清理失败。
      await removeDirectoryWithRetry(directory)
    }
  })

  it('范围创建同样绑定快照：预览/创建后切源，读取仍是 A', async () => {
    const source = createBenchSource(DATASET_A)
    const dispose = registerBenchSource(source)
    const database = memoryDatabase()
    const config = benchConfig()
    try {
      const request = { mode: 'bars', startDate: BENCH_DATES[0], count: 30 }
      const { preview } = await previewTrainingRange(database, config, { code: BENCH_CODE, market: 'sh', range: request, adjustMode: 'forward' })
      const meta = await createTraining(database, config, {
        code: BENCH_CODE, range: request, previewId: preview.previewId, initial_cash: 1_000_000, adjust_mode: 'forward',
      })
      expect(snapshotView(meta).state).toBe('ok')
      expect(snapshotView(meta).rows).toBe(DATASET_A.bars.length)
      source.setDataset(DATASET_B)
      const bars = await trainingBars(database, config, meta.id, '1D')
      expect(bars.at(-1)?.close).toBe(10)
    } finally {
      dispose()
    }
  })
})
