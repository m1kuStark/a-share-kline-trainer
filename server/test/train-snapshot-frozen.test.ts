import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { abandonTraining, advanceTraining, createTraining, trainingBars, trainingBarsBefore, trainingSnapshot, tradeTraining } from '../src/train/engine.js'
import { migrateDatabase, openDatabase } from '../src/db.js'
import type { DayBar } from '../src/tdx/dayfile.js'
import {
  BENCH_CODE, BENCH_DATES, DATASET_A, DATASET_B, benchConfig, contentHashOf, createBenchRun, createBenchSource,
  memoryDatabase, registerBenchSource, weekdayDates, type BenchDataset,
} from './helpers/snapshot-bench.js'

// HIST-BIND-CREATE / HIST-BIND-FROZEN（DATA-HISTORY-BINDING）
// 合成 A/B 台架：A 收盘 10、每 10 股分红 1；B 收盘 90、每 10 股分红 3。
// 创建时定格「日线原始数据＋权息事件」快照；此后来源追加/改写/缩短/离线都不改变本局。

const disposers: Array<() => void> = []
const directories: string[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0)) dispose()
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

function shiftedBars(close: number, count: number): DayBar[] {
  return BENCH_DATES.slice(0, count).map(date => ({
    date, open: close, high: close + 0.2, low: close - 0.2, close, amount: close * 1_000_000, volume: 1_000_000,
  }))
}

function datasetWithBars(bars: DayBar[], version: string): BenchDataset {
  return { bars, events: DATASET_A.events.map(event => ({ ...event })), version }
}

function appendedBars(extra: number): DayBar[] {
  const dates = weekdayDates('2026-08-26', extra)
  return [
    ...DATASET_A.bars.map(bar => ({ ...bar })),
    ...dates.map(date => ({ date, open: 90, high: 90.2, low: 89.8, close: 90, amount: 90_000_000, volume: 1_000_000 })),
  ]
}

describe('HIST-BIND-CREATE：创建即定格快照', () => {
  it('创建后训练行持久化快照 ID，meta 暴露快照指纹与来源版本', async () => {
    const run = await createBenchRun()
    disposers.push(run.dispose)
    try {
      const snapshot = trainingSnapshot(run.database, run.id, run.config)
      expect(snapshot.training.snapshot).toMatchObject({
        creationVerification: 'snapshot',
        state: 'ok',
        rows: DATASET_A.bars.length,
        events: DATASET_A.events.length,
        contentSha256: contentHashOf(DATASET_A),
        sourceKind: 'other',
        sourceVersion: 'bench-a',
      })
      const row = run.database.prepare('SELECT snapshot_id FROM trainings WHERE id = ?').get(run.id) as unknown as { snapshot_id: string }
      expect(row.snapshot_id).toBe(snapshot.training.snapshot?.id)
      expect(row.snapshot_id).toMatch(/^[0-9a-f]{64}$/)
    } finally {
      run.database.close()
    }
  })

  it('放弃后以同一内容再建复用同一快照 ID（内容哈希去重，不重复落盘）', async () => {
    const database = memoryDatabase()
    const source = createBenchSource(DATASET_A)
    disposers.push(registerBenchSource(source))
    try {
      const first = await createTraining(database, benchConfig(), { tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000 })
      const firstId = (first.snapshot as { id: string }).id
      abandonTraining(database, first.id)
      const second = await createTraining(database, benchConfig(), { tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000 })
      expect((second.snapshot as { id: string }).id).toBe(firstId)
    } finally {
      database.close()
    }
  })

  it('快照落盘失败时不创建训练（不建半份训练，错误如实上抛）', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'snapshot-create-fail-'))
    directories.push(directory)
    // 把侧车目录占位成普通文件：mkdir/打开 history.sqlite 必然失败。
    await writeFile(join(directory, 'history-versions'), 'blocked')
    const database = openDatabase(join(directory, 'trainer.sqlite'))
    migrateDatabase(database)
    const source = createBenchSource(DATASET_A)
    disposers.push(registerBenchSource(source))
    try {
      const config = { ...benchConfig(join(directory, 'trainer.sqlite')) }
      await expect(createTraining(database, config, {
        tier: '2Y', code: BENCH_CODE, start_date: BENCH_DATES[0], initial_cash: 1_000_000,
      })).rejects.toThrow(/历史快照无法落盘/)
      const count = database.prepare('SELECT COUNT(*) AS count FROM trainings').get() as unknown as { count: number }
      expect(count.count).toBe(0)
    } finally {
      database.close()
    }
  })
})

describe('HIST-BIND-FROZEN：来源变更（纯追加/边追加边改/缩短/离线）不改变本局', () => {
  interface Variant {
    name: string
    mutate: (source: ReturnType<typeof createBenchSource>) => void
  }
  const variants: Variant[] = [
    { name: '纯追加', mutate: source => source.setDataset(datasetWithBars(appendedBars(5), 'frozen-append')) },
    {
      name: '边追加边改历史',
      mutate: source => {
        const bars = shiftedBars(90, DATASET_A.bars.length).map((bar, index) => index < 10
          ? { ...bar, open: 15, high: 15.2, low: 14.8, close: 15 }
          : bar)
        source.setDataset(datasetWithBars([...bars, ...appendedBars(5).slice(DATASET_A.bars.length)], 'frozen-rewrite'))
      },
    },
    { name: '缩短', mutate: source => source.setDataset(datasetWithBars(shiftedBars(90, 10), 'frozen-shrink')) },
    { name: '离线', mutate: source => source.setAvailable(false) },
  ]

  for (const variant of variants) {
    it(`${variant.name}：K 线/分页/推进仍按创建快照，且不自动延长`, async () => {
      const run = await createBenchRun({ startDate: BENCH_DATES[30], buyShares: 1000 })
      disposers.push(run.dispose)
      try {
        for (let index = 0; index < 9; index += 1) await advanceTraining(run.database, run.config, run.id)
        const before = trainingSnapshot(run.database, run.id, run.config)
        expect(before.training.currentDate).toBe(BENCH_DATES[39])
        const baseline = await trainingBars(run.database, run.config, run.id, '1D', 0)
        const baselinePage = await trainingBarsBefore(run.database, run.config, run.id, '1D', BENCH_DATES[38], 5)
        // 前复权价（分红 1 已调整）不是原始 A 收盘，但必须来自创建快照：后续以等值比对。
        expect(baseline.length).toBe(DATASET_A.bars.length)

        const sourceReads = run.source.readCalls.bars
        variant.mutate(run.source)

        // 读取：仍是 A 的收盘 10，绝不出现 B 的 90，也没有读取现势来源。
        const after = await trainingBars(run.database, run.config, run.id, '1D', 0)
        expect(after).toEqual(baseline)
        // B 的收盘是 90（前复权后仍约 90），出现即说明回落到了现势来源。
        expect(after.every(bar => bar.close < 20)).toBe(true)
        expect(await trainingBarsBefore(run.database, run.config, run.id, '1D', BENCH_DATES[38], 5)).toEqual(baselinePage)
        expect(run.source.readCalls.bars).toBe(sourceReads)

        const snapshot = trainingSnapshot(run.database, run.id, run.config)
        expect(snapshot.training.snapshot).toMatchObject({
          creationVerification: 'snapshot', state: 'ok', rows: 40, events: 2,
          contentSha256: contentHashOf(DATASET_A), sourceVersion: 'bench-a',
        })
        // 来源追加了更晚的日线，但本局不自动延长：推进报"等待日线数据"，不读新源。
        await expect(advanceTraining(run.database, run.config, run.id)).rejects.toMatchObject({ statusCode: 409 })
        const still = trainingSnapshot(run.database, run.id, run.config)
        expect(still.training.currentDate).toBe(BENCH_DATES[39])
        expect(run.source.readCalls.bars).toBe(sourceReads)
      } finally {
        run.database.close()
      }
    })
  }

  it('只改权息：跨权息日仍按创建时的分红 1 入账（1000 股入 100，而非新源 300）', async () => {
    const run = await createBenchRun({ buyShares: 1000 })
    disposers.push(run.dispose)
    try {
      for (let index = 0; index < 10; index += 1) await advanceTraining(run.database, run.config, run.id)
      expect(trainingSnapshot(run.database, run.id, run.config).training.currentDate).toBe(BENCH_DATES[10])
      run.source.setDataset(DATASET_B)
      await advanceTraining(run.database, run.config, run.id)
      const deltas = run.database.prepare(
        'SELECT cash_delta FROM position_events WHERE training_id = ? AND cash_delta IS NOT NULL ORDER BY seq',
      ).all(run.id) as unknown as Array<{ cash_delta: number }>
      expect(deltas.map(row => row.cash_delta)).toEqual([100])
      expect(run.source.readCalls.events).toBe(1)
    } finally {
      run.database.close()
    }
  })
})
