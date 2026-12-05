import Fastify from 'fastify'
import { mkdtemp, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { registerApi } from '../src/api.js'
import { migrateDatabase, openDatabase } from '../src/db.js'
import { createTraining } from '../src/train/engine.js'
import { BENCH_CODE, BENCH_DATES, DATASET_A, DATASET_B, benchConfig, createBenchSource, registerBenchSource } from './helpers/snapshot-bench.js'

const faults = {
  missing: [409, 'TRAINING_SNAPSHOT_MISSING'],
  corrupt: [409, 'TRAINING_SNAPSHOT_CORRUPT'],
  mismatch: [409, 'TRAINING_SNAPSHOT_MISMATCH'],
  unavailable: [503, 'TRAINING_SNAPSHOT_UNAVAILABLE'],
} as const

type Fault = keyof typeof faults

async function withBoundRun(run: (fixture: Awaited<ReturnType<typeof createFixture>>) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'formula-snapshot-health-'))
  const config = benchConfig(join(directory, 'trainer.sqlite'))
  const database = openDatabase(config.databasePath)
  const app = Fastify()
  const source = createBenchSource(DATASET_A)
  const dispose = registerBenchSource(source)
  try {
    migrateDatabase(database)
    const training = await createTraining(database, config, { tier: '1M', code: BENCH_CODE, start_date: BENCH_DATES[6], adjust_mode: 'raw' })
    expect(training.snapshot).toMatchObject({ state: 'ok' })
    await registerApi(app, config, database)
    source.setDataset(DATASET_B)
    await run(createFixture(app, database, directory, training.id, training.snapshot!.id!, source.readCalls))
  } finally {
    await app.close()
    dispose()
    database.close()
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  }
}

function createFixture(app: ReturnType<typeof Fastify>, database: DatabaseSync, directory: string, id: number, snapshotId: string, readCalls: { bars: number; events: number }) {
  const sidecar = join(directory, 'history-versions')
  const fault = async (kind: Fault) => {
    if (kind === 'unavailable') {
      await rename(sidecar, join(directory, 'sidecar-offline'))
      return
    }
    const sqlite = new DatabaseSync(join(sidecar, 'history.sqlite'))
    try {
      if (kind === 'missing') sqlite.prepare('DELETE FROM training_snapshots WHERE id = ?').run(snapshotId)
      if (kind === 'corrupt') sqlite.prepare('UPDATE training_snapshots SET payload_json = ? WHERE id = ?').run('{"version":1,"bars":[],"events":[]}', snapshotId)
      if (kind === 'mismatch') sqlite.prepare("UPDATE training_snapshots SET code = '600519' WHERE id = ?").run(snapshotId)
    } finally {
      sqlite.close()
    }
  }
  return {
    id, database, fault, readCalls,
    evaluate: () => app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { trainingId: id, source: 'PRICE:CLOSE;' } }),
    context: () => app.inject(`/api/formulas/context?trainingId=${id}`),
    chart: () => app.inject(`/api/trainings/${id}/bars`),
  }
}

it('reports bound snapshot faults consistently across the chart and formula endpoints without reading the current source', async () => {
  for (const kind of Object.keys(faults) as Fault[]) {
    await withBoundRun(async ({ fault, chart, evaluate, context, readCalls }) => {
      const before = { ...readCalls }
      const healthy = await evaluate()
      expect(healthy.statusCode).toBe(200)
      expect(healthy.json()).toMatchObject({ ok: true, outputs: [{ data: Array(7).fill(10) }] })
      const identified = await context()
      expect(identified.statusCode).toBe(200)
      expect(identified.json()).toMatchObject({ code: BENCH_CODE, observation: { currentDate: BENCH_DATES[6], currentPhase: 'close' } })

      await fault(kind)
      const [status, code] = faults[kind]
      const chartFailure = await chart()
      expect(chartFailure.statusCode, kind).toBe(status)
      expect(chartFailure.json(), kind).toMatchObject({ code })
      for (const [endpoint, read] of [['evaluate', evaluate], ['context', context]] as const) {
        const result = await read()
        expect.soft(result.statusCode, `${kind}/${endpoint}`).toBe(status)
        expect.soft(result.json(), `${kind}/${endpoint}`).toEqual({ error: expect.stringContaining('行情快照不可用'), code })
      }
      expect(readCalls).toEqual(before)
    })
  }
})

it('keeps snapshot diagnostics safe for blind and random formula requests', async () => {
  await withBoundRun(async ({ id, database, fault, evaluate, context, readCalls }) => {
    const before = { ...readCalls }
    await fault('mismatch')
    for (const mode of ['blind', 'random_stock', 'random_time', 'random_both']) {
      database.prepare('UPDATE trainings SET blind = ?, random_mode = ?, random_time_offset_days = ? WHERE id = ?')
        .run(mode === 'blind' ? 1 : 0, mode === 'blind' ? null : mode, mode === 'random_stock' ? null : 1, id)
      const result = await evaluate()
      expect.soft(result.statusCode, mode).toBe(409)
      expect.soft(result.json(), mode).toEqual({ error: '训练行情快照不可用，无法求值或读取公式证券上下文', code: 'TRAINING_SNAPSHOT_MISMATCH' })
      const denied = await context()
      expect(denied.statusCode, mode).toBe(403)
      expect(denied.json()).toEqual({ error: '随机训练或盲训中不提供证券上下文' })
    }
    expect(readCalls).toEqual(before)
  })
})

it('keeps pre-binding training formula routes available without inventing a snapshot', async () => {
  await withBoundRun(async ({ id, database, evaluate, context }) => {
    database.prepare('UPDATE trainings SET snapshot_id = NULL WHERE id = ?').run(id)
    const legacy = await evaluate()
    expect(legacy.statusCode).toBe(200)
    expect(legacy.json()).toMatchObject({ ok: true, outputs: [{ data: Array(7).fill(90) }] })
    expect((await context()).statusCode).toBe(200)
    expect(database.prepare('SELECT snapshot_id FROM trainings WHERE id = ?').get(id)).toEqual({ snapshot_id: null })
  })
})
