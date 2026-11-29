import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { OrderView, TrainingMeta, TrainingSnapshot } from '../../web/src/api'
import { CompactBuilder, CompactReader } from '../../web/src/recording/compactCodec'
import { CompactRecorder } from '../../web/src/recording/compactRecorder'
import { IndexedDbCompactStorage, MemoryCompactStorage } from '../../web/src/recording/compactStorage'
import type { CompactRecordingFile } from '../../web/src/recording/compactTypes'
import { validateCompactRecording } from '../../web/src/recording/compactValidation'
import { readRecordingFile, writeRecordingFile } from '../../web/src/recording/recordingFile'
import { settleOpen, settleMacrotask, installCompactIdbStub, restoreCompactIdbStub } from './helpers/compact-idb'

const now = '2026-03-05T09:00:00Z', date = '2026-03-05'
const options = { app: { version: 'test', gitCommit: 'synthetic', dirty: false, chartLibrary: 'test' }, environment: { timezone: 'UTC', viewport: { width: 800, height: 600 }, dpr: 1 } }
const meta: TrainingMeta = { id: 17, tier: '6M', code: '000001', name: '合成', market: 'SZ', startDate: '2025-12-01', plannedEnd: '2026-06-01', currentDate: date, status: 'running', settleDate: null, earlySettle: false, blind: false, adjustMode: 'forward', initialCash: 10000, createdAt: now, clockMode: 'open_close', currentPhase: 'close', ordersEnabled: true, currentOpen: 9, currentClose: 10 }
const ui = { theme: 'dark', tool: null, magnet: 'strong', multiSelect: false }
function input(orders?: OrderView[], training = meta) {
  const snapshot = { training, account: { cash: 10000, marketValue: 0, equity: 10000, costPrice: null, shares: 0, availableShares: 0 }, trades: [], ...(orders === undefined ? {} : { orders }) } as TrainingSnapshot
  return { training: snapshot, chart: null, context: null, ui }
}
function order(id: number, status: OrderView['status'] = 'pending'): OrderView {
  return { id, trainingId: 17, side: id % 2 ? 'buy' : 'sell', orderType: id % 2 ? 'limit' : 'stop', triggerPrice: 9 + id, triggerDirection: id === 1 ? null : 'down', shares: 100, status, createdDate: date, createdPhase: 'open', expiresDate: '2026-04-01', reason: `提交-${id}`, filledDate: status === 'filled' ? date : null, filledPhase: status === 'filled' ? 'close' : null, filledTradeId: status === 'filled' ? 913 : null, statusReason: status === 'pending' || status === 'filled' ? null : `${status}-${id}` }
}
function points(tables: (OrderView[] | undefined)[], training = meta) {
  return tables.map((table, i) => ({ ...input(table, training), id: `cp-${i}`, afterSeq: 0, segmentId: 's', capturedAt: now }))
}
function film(tables: (OrderView[] | undefined)[], training = meta): CompactRecordingFile {
  const builder = new CompactBuilder()
  return { format: 'trainer-session', schemaVersion: training.tier === 'RANGE' ? 3 : 2, sessionId: 'synthetic-D', createdAt: now, ...options, trainingKey: null, gaps: [], complete: true, events: [], checkpoints: points(tables, training).map(cp => builder.capture(cp)), resources: builder.getResources() }
}
const history = [[], [order(1), order(2)], [order(1, 'cancelled'), order(2, 'filled')], [order(3, 'rejected'), order(4, 'expired')]]
function at(file: CompactRecordingFile, i: number) { return new CompactReader(file).checkpointAt(i).training! }

describe('REPLAY-FACTS-02 D / complete checkpoint orders', () => {
  it('replays exact order values backwards and forwards after real gzip, without manufacturing actions', async () => {
    const blob = await writeRecordingFile(film(history))
    expect([...new Uint8Array(await blob.slice(0, 2).arrayBuffer())]).toEqual([0x1f, 0x8b])
    const imported = await readRecordingFile(blob), reader = new CompactReader(imported)
    for (const i of [3, 1, 2, 0, 1]) expect(reader.checkpointAt(i).training!.orders).toEqual(history[i])
    reader.checkpointAt(1).training!.orders[0]!.reason = '改动副本'
    expect(reader.checkpointAt(1).training!.orders).toEqual(history[1]); expect(imported.events).toEqual([])
  })
  it('distinguishes absent legacy v1/v2, explicit zero and no training without changing legacy orders: []', async () => {
    const { checkpointOrders } = await import('../../web/src/recording/checkpointOrders')
    const current = film([undefined, [], [order(1)], undefined]); const {resources: _r, ...h} = current
    const v1 = { ...h, schemaVersion: 1, checkpoints: points([undefined, [], [order(1)], undefined]) }
    const migrated = await readRecordingFile(new Blob([JSON.stringify(v1)]))
    for (const f of [current, migrated]) {
      expect(at(f, 0).orders).toEqual([])
      expect([0,1,2,3].map(i => checkpointOrders(at(f, i)))).toEqual([null, [], [order(1)], null])
    }
    expect(checkpointOrders(null)).toBeNull()
    // v1 never specified or validated OrderView. Do not reject the whole old recording or assert zero.
    const malformedV1 = { ...v1, checkpoints: points([[{ ...order(1), side: 'unknown' } as unknown as OrderView]]) }
    const old = await readRecordingFile(new Blob([JSON.stringify(malformedV1)]))
    expect(checkpointOrders(at(old, 0))).toBeNull()
  })
  it('uses only earlier concrete snapshots of the same metadata; fail closed on self, future, missing, chain or foreign references', async () => {
    const f = film([undefined, [order(1)], [order(1)], [order(1)]])
    expect(f.checkpoints[2].training!.orderSnapshot).toEqual({ checkpoint: 1 })
    for (const target of [-1, 0, 2, 3, 99, 1.5]) {
      const bad = structuredClone(f); bad.checkpoints[2].training!.orderSnapshot = { checkpoint: target }
      expect(() => validateCompactRecording(bad)).toThrow(/orderSnapshot/)
      expect(() => at(bad, 2)).toThrow(/orderSnapshot/)
      await expect(readRecordingFile(new Blob([new Uint8Array(gzipSync(JSON.stringify(bad)))]))).rejects.toThrow(/orderSnapshot/)
    }
    f.checkpoints[3].training!.orderSnapshot = { checkpoint: 2 }
    expect(() => validateCompactRecording(f)).toThrow(/orderSnapshot/)
    f.checkpoints[3].training!.orderSnapshot = { checkpoint: 1 }; f.resources.trainingMeta.push({id:'foreign', value:{ ...meta, id: 21 } }); f.checkpoints[3].training!.metaRef = 'foreign'
    expect(() => at(f, 3)).toThrow(/orderSnapshot/)
  })
  it('rejects malformed or future observed facts before append, export/import and persisted writes', async () => {
    const rec = new CompactRecorder(new MemoryCompactStorage(), options)
    await rec.start(null, input([]))
    for (const bad of [[order(1), order(1)], [{ ...order(1), trainingId: 77 }], [{ ...order(1), reason: {} }], [{ ...order(1), status: 'unknown' }], [{ ...order(1), createdDate: '2026-03-06' }], [{ ...order(1, 'filled'), filledDate: '2026-03-06' }], [{ ...order(1), triggerPrice: -5 }]]) {
      expect(() => rec.capture(input(bad as OrderView[]))).toThrow(/orders/)
      const f = film([[]]); f.checkpoints[0].training!.orderSnapshot = bad as OrderView[]
      await expect(writeRecordingFile(f)).rejects.toThrow(/orderSnapshot/)
      await expect(new MemoryCompactStorage().save(f)).rejects.toThrow(/orderSnapshot/)
    }
    expect(rec.getFile().checkpoints).toHaveLength(1)
  })
  it('never inspects a later order table when seeking; checks observed open/close, not a future expiry instruction', () => {
    const f = film([[order(1)], [order(1, 'filled')]])
    Object.defineProperty(f.checkpoints[1].training!, 'orderSnapshot', { get() { throw new Error('future inspected') } })
    expect(at(f, 0).orders).toEqual([order(1)])
    expect(() => validateCompactRecording(film([[order(1, 'filled')]], { ...meta, currentPhase: 'open' }))).toThrow(/orderSnapshot/)
    const blind = film([[order(1)]], { ...meta, blind: true, currentDate: null, currentOpen: null, currentClose: null })
    expect(validateCompactRecording(blind)).toBe(blind)
    expect(at(blind, 0).training.currentDate).toBeNull()
    expect(at(blind, 0).orders).toEqual([order(1)])
  })
  it('IndexedDB adapter: only new checkpoint rows, fresh instance restores, pause gap is not an order event, RANGE stays v3', async () => {
    const originals = { indexedDB: globalThis.indexedDB, IDBKeyRange: globalThis.IDBKeyRange }, db = installCompactIdbStub()
    const range: TrainingMeta = { ...meta, tier: 'RANGE', range: { version: 1, mode: 'preset', requestedStart: meta.startDate, requestedEnd: null, startDate: meta.startDate, endDate: meta.plannedEnd, barCount: 120, sourceFingerprint: 'synthetic', notes: [] } }
    let opens = 0
    async function run<T>(fn: () => Promise<T>): Promise<T> {
      let done = false
      const pending = fn(); void pending.then(() => { done = true }, () => { done = true })
      for (let turn = 0; !done && turn < 60; turn++) {
        await settleMacrotask()
        if (opens < db.openRequests.length) { opens = db.openRequests.length; await settleOpen(db) }
        db.completeTransactions()
      }
      if (!done) throw new Error('IDB test driver did not settle')
      return pending
    }
    try {
      const first = new CompactRecorder(new IndexedDbCompactStorage(), options)
      await run(() => first.start(null, input([order(1)], range)))
      const id = first.getStatus().sessionId; db.putCalls.length = 0
      await run(() => first.pause(input([order(1)], range)))
      expect(db.putCalls.filter(p => p.store === 'compactRecords' && p.key.includes('checkpoint')).map(p => p.key)).toEqual([`${id}\0checkpoint\0${1}`])
      const second = new CompactRecorder(new IndexedDbCompactStorage(), options)
      await run(() => second.restore(id)); await run(() => second.resume(input([order(1, 'filled')], range)))
      const disk = await run(() => new IndexedDbCompactStorage().load(id)) as CompactRecordingFile
      const imported = await readRecordingFile(await writeRecordingFile(disk)); expect(imported.schemaVersion).toBe(3)
      expect(imported.events.map(e => e.action)).toEqual(['recording.pause','recording.pause','recording.resume','recording.resume']); expect(imported.gaps).toHaveLength(1)
      expect([2,0,1].map(i => at(imported, i).orders)).toEqual([[order(1,'filled')],[order(1)],[order(1)]])
    } finally { restoreCompactIdbStub(originals) }
  })
})
