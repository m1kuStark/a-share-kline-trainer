import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { advanceTraining, createTraining, equityCurveOf, getActiveTraining, settleTraining, trainingSnapshot, tradeTraining } from '../src/train/engine.js'
import { auditTrainingSnapshotBindings } from '../src/data/history/binding.js'
import {
  BENCH_CODE, BENCH_DATES, DATASET_A, DATASET_B, DATASET_A as A, benchConfig, createBenchSource,
  memoryDatabase, registerBenchSource, type BenchSource,
} from './helpers/snapshot-bench.js'

// HIST-BIND-LEGACY（DATA-HISTORY-BINDING）
// 改造前创建的训练没有 snapshot_id：明确标「创建版本不可证」，保留已持久化的成交/权益点/日期，
// 不补绑当前行情（读取与推进后 snapshot_id 仍为空）。

const disposers: Array<() => void> = []
const databases: DatabaseSync[] = []

function register(database: DatabaseSync): BenchSource {
  const source = createBenchSource(A)
  disposers.push(registerBenchSource(source))
  databases.push(database)
  return source
}

function markLegacy(database: DatabaseSync, id: number): void {
  database.prepare('UPDATE trainings SET snapshot_id = NULL WHERE id = ?').run(id)
}

describe('HIST-BIND-LEGACY：改造前旧局标创建版本不可证', () => {
  it('进行中旧局：meta 标 unverifiable/legacy，成交与权益点/日期保留，读取与推进都不补绑快照', async () => {
    const database = memoryDatabase()
    register(database)
    const config = benchConfig()
    const created = await createTraining(database, config, {
      tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000,
    })
    await tradeTraining(database, created.id, { side: 'buy', shares: 1000 })
    await advanceTraining(database, config, created.id)
    const before = trainingSnapshot(database, created.id, config)
    const tradesBefore = before.trades.length
    const equityBefore = equityCurveOf(database, created.id)
    const dateBefore = before.training.currentDate
    expect(tradesBefore).toBe(1)
    expect(equityBefore.length).toBeGreaterThan(0)
    expect(before.training.snapshot?.creationVerification).toBe('snapshot')

    markLegacy(database, created.id)
    const legacy = trainingSnapshot(database, created.id, config)
    expect(legacy.training.snapshot).toMatchObject({ creationVerification: 'unverifiable', state: 'legacy' })
    expect(legacy.training.snapshot?.reason).toContain('创建版本不可证')
    expect(legacy.training.snapshot?.id).toBeUndefined()
    expect(legacy.trades.length).toBe(tradesBefore)
    expect(legacy.training.currentDate).toBe(dateBefore)
    expect(equityCurveOf(database, created.id)).toEqual(equityBefore)
    expect(getActiveTraining(database, config)?.snapshot?.state).toBe('legacy')

    // 读取（旧局沿用改造前的现势读取路径）与推进都不得写回 snapshot_id。
    const advanced = await advanceTraining(database, config, created.id)
    expect(advanced.snapshot.training.snapshot?.state).toBe('legacy')
    const row = database.prepare('SELECT snapshot_id FROM trainings WHERE id = ?').get(created.id) as unknown as { snapshot_id: string | null }
    expect(row.snapshot_id).toBeNull()
    expect(database.prepare('SELECT COUNT(*) AS count FROM trainings WHERE snapshot_id IS NOT NULL').get()).toEqual({ count: 0 })
  })

  it('已结束旧局（无权益点）：状态/成交保持，meta 仍标 legacy，不因缺权益点改动历史', async () => {
    const database = memoryDatabase()
    register(database)
    const config = benchConfig()
    const created = await createTraining(database, config, {
      tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000,
    })
    await tradeTraining(database, created.id, { side: 'buy', shares: 1000 })
    const settled = settleTraining(database, created.id, config)
    expect(settled.status).toBe('settled')
    const tradesBefore = trainingSnapshot(database, created.id, config).trades.length
    // 模拟迁移前旧库缺失权益点：只删派生序列，不改训练/成交。
    database.prepare('DELETE FROM equity_curve WHERE training_id = ?').run(created.id)
    markLegacy(database, created.id)

    const legacy = trainingSnapshot(database, created.id, config)
    expect(legacy.training.status).toBe('settled')
    expect(legacy.training.snapshot).toMatchObject({ creationVerification: 'unverifiable', state: 'legacy' })
    expect(legacy.trades.length).toBe(tradesBefore)
    expect(equityCurveOf(database, created.id)).toEqual([])
    expect(getActiveTraining(database, config)).toBeNull()
  })

  it('审计：旧局计入 legacyRunning/legacySettled，不因没有快照被误报缺件', async () => {
    const database = memoryDatabase()
    register(database)
    const config = benchConfig()
    const running = await createTraining(database, config, {
      tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000,
    })
    markLegacy(database, running.id)
    settleTraining(database, running.id, config)
    const settled = await createTraining(database, config, {
      tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000,
    })
    markLegacy(database, settled.id)
    settleTraining(database, settled.id, config)
    const audit = auditTrainingSnapshotBindings(database, config)
    expect(audit).toMatchObject({ trainings: 2, legacy: 2, bound: 0, legacyRunning: 0, legacySettled: 2, missing: 0, corrupt: 0, mismatch: 0, unavailable: 0 })
    expect(audit.missingPreview).toEqual([])
  })
})
