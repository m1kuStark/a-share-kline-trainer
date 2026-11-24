// Standalone native-storage probe: node server/test/helpers/replay-facts-orders-edge.mjs (repo root).
// Temporary Edge context; no trainer server, profile, market data or personal database.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from '@playwright/test'

const bundled = await build({ stdin: { resolveDir: process.cwd(), contents: `
  export { CompactRecorder } from './web/src/recording/compactRecorder';
  export { CompactReader } from './web/src/recording/compactCodec';
  export { IndexedDbCompactStorage } from './web/src/recording/compactStorage';
  export { configureRecordingDbNamespace, getRecordingDbName } from './web/src/recording/storage';
  export { readRecordingFile, writeRecordingFile } from './web/src/recording/recordingFile';
  export { checkpointOrders } from './web/src/recording/checkpointOrders';` }, bundle: true, write: false, format: 'iife', globalName: 'recording' })
const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  const context = await browser.newContext(), page = await context.newPage()
  await context.route('**/*', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Isolated recording probe</title>' }))
  await page.goto('http://127.0.0.1/'); await page.addScriptTag({ content: bundled.outputFiles[0].text })
  const result = await page.evaluate(async () => {
    const r = window.recording, date = '2026-03-05', now = `${date}T09:00:00Z`
    r.configureRecordingDbNamespace(`orders-${crypto.randomUUID()}`)
    const options = { app: { version: 'test', gitCommit: 'synthetic', dirty: false, chartLibrary: 'test' }, environment: { timezone: 'UTC', viewport: { width: 800, height: 600 }, dpr: 1 } }
    const pending = { id: 72, trainingId: 17, side: 'sell', orderType: 'limit', triggerPrice: 11, triggerDirection: 'up', shares: 100, status: 'pending', createdDate: date, createdPhase: 'open', expiresDate: null, reason: '手动提交', filledDate: null, filledPhase: null, filledTradeId: null, statusReason: null }
    const input = orders => ({ chart: null, context: null, ui: { theme: 'dark', tool: null, multiSelect: false, magnet: 'strong' }, training: {
      training: { id: 17, tier: '6M', code: '000001', name: '合成', market: 'SZ', blind: false, startDate: '2025-12-01', plannedEnd: '2026-06-01', currentDate: date, currentPhase: 'close', status: 'running', settleDate: null, earlySettle: false, adjustMode: 'forward', initialCash: 10000, createdAt: now },
      account: { cash: 10000, marketValue: 0, equity: 10000, costPrice: null, shares: 0, availableShares: 0 }, trades: [], orders } })
    const firstStore = new r.IndexedDbCompactStorage(), first = new r.CompactRecorder(firstStore, options)
    await first.start(null, input([])); first.capture(input([pending])); await first.flush(); await first.pause(input([pending]))
    const id = first.getStatus().sessionId; firstStore.close()
    const secondStore = new r.IndexedDbCompactStorage(), second = new r.CompactRecorder(secondStore, options)
    await second.restore(id); await second.resume(input([pending]))
    second.capture(input([{ ...pending, status: 'cancelled', statusReason: '用户撤单' }])); await second.flush(); secondStore.close()
    const readStore = new r.IndexedDbCompactStorage(), disk = await readStore.load(id); readStore.close()
    const blob = await r.writeRecordingFile(disk), imported = await r.readRecordingFile(blob), reader = new r.CompactReader(imported)
    const tables = [4, 1, 0].map(i => r.checkpointOrders(reader.checkpointAt(i).training))
    const request = req => new Promise((ok, fail) => { req.onsuccess = () => ok(req.result); req.onerror = () => fail(req.error) })
    const native = await request(indexedDB.open(r.getRecordingDbName()))
    const tx = native.transaction('compactRecords', 'readwrite'), finished = new Promise((ok, fail) => { tx.oncomplete = ok; tx.onabort = () => fail(tx.error) })
    const store = tx.objectStore('compactRecords'), row = await request(store.get([id, 'checkpoint', 1]))
    row.value.training.orderSnapshot = { checkpoint: 4 }; store.put(row); await finished; native.close()
    let corruption = ''; const corruptStore = new r.IndexedDbCompactStorage()
    try { await corruptStore.load(id) } catch (error) { corruption = error.message } finally { corruptStore.close() }
    return { schema: imported.schemaVersion, magic: [...new Uint8Array(await blob.slice(0, 2).arrayBuffer())], refs: [2,3].map(i => disk.checkpoints[i].training.orderSnapshot), tables: tables.map(t => t.map(o => [o.id, o.status, o.reason, o.statusReason])), actions: imported.events.map(e => e.action), corruption }
  })
  assert.equal(result.schema, 2); assert.deepEqual(result.magic, [31,139]); assert.deepEqual(result.refs, [{ checkpoint: 1 }, { checkpoint: 1 }])
  assert.deepEqual(result.tables, [[[72,'cancelled','手动提交','用户撤单']], [[72,'pending','手动提交',null]], []])
  assert.deepEqual(result.actions, ['recording.pause','recording.pause','recording.resume','recording.resume']); assert.match(result.corruption, /orderSnapshot/)
  console.log(JSON.stringify({ browser: browser.version(), ...result }))
} finally { await browser.close() }
