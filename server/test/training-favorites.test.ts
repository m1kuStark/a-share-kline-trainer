import Fastify from 'fastify'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { registerApi } from '../src/api.js'
import { migrateDatabase } from '../src/db.js'

const url = '/api/settings/training-favorites'
const empty = { version: 1, revision: 0, folders: [], items: [] }
const folder = { id: 'f1', name: '回调练习' }
const first = {
  id: 'a', name: '第一段', folderId: folder.id, market: 'sh', code: '600519',
  period: { tier: '1M', start: '2026-04-15' }, clock: 'close_only', adjust: 'raw', cash: 800000, ordersEnabled: true,
}
const second = { ...first, id: 'b', folderId: null, clock: 'open_close', period: { tier: 'RANGE', start: '2026-05-06', end: '2026-06-05' } }
const book = { ...empty, folders: [folder], items: [first, second] }
let root: string
let db: DatabaseSync
let app: ReturnType<typeof Fastify>

async function open() {
  const databasePath = join(root, 'test.db')
  db = new DatabaseSync(databasePath)
  migrateDatabase(db)
  app = Fastify()
  await registerApi(app, { host: '127.0.0.1', port: 0, databasePath, tdxRoot: root }, db)
}
async function close() { await app.close(); db.close() }
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'favorites-')); await open() })
afterEach(async () => { await close(); await rm(root, { recursive: true, force: true }) })
const put = (payload: object) => app.inject({ method: 'PUT', url, payload })
const get = () => app.inject({ method: 'GET', url })
const stored = () => db.prepare("SELECT value FROM settings WHERE key='training_favorites_v1'").get()?.value

it('空库只读与跨连接恢复，同股多段不改历史', async () => {
  expect((await get()).json()).toEqual(empty)
  expect(stored()).toBeUndefined()
  db.exec(`INSERT INTO trainings(tier,code,name,start_date,planned_end,status,initial_cash,created_at,settle_date,note)
    VALUES('1M','600519','测试','2025-02-05','2025-03-05','settled',100000,'2025-04-01','2025-03-05','保留历史')`)
  const previous = db.prepare('SELECT * FROM trainings').all()
  expect(previous).toHaveLength(1)
  expect((await put(book)).json()).toEqual({ ...book, revision: 1 })
  await close()
  await open()
  expect((await get()).json()).toEqual({ ...book, revision: 1 })
  expect((await put({ ...empty, revision: 1 })).statusCode).toBe(200)
  expect(db.prepare('SELECT * FROM trainings').all()).toEqual(previous)
})

it('只接收单层目录与合法经典参数', async () => {
  const cases = [
    { version: 2 }, { revision: -1 }, { revision: 0.5 }, { folders: [folder, folder] },
    { folders: [{ ...folder, parentId: 'f1' }] }, { items: [first, first] }, { items: [null] },
    { random: true }, { folders: null },
    ...[
      { folderId: 'missing' }, { id: '' }, { name: '  ' }, { market: 'sz' }, { code: '000300' },
      { code: 600519 }, { adjust: 'backward' }, { cash: 0 }, { cash: 0.001 }, { cash: 1000000001 },
      { clock: 'other' }, { ordersEnabled: 1 }, { previewId: 'old' }, { trainingId: 7 }, { rules: {} },
      { period: { tier: 'WINDOW_BARS', start: '2026-06-02' } }, { period: { tier: 'RANGE', start: '2026-04-15' } },
      { period: { ...first.period, start: '2026-02-29' } }, { period: { ...first.period, end: '2026-06-02' } },
      { period: { ...second.period, end: '2026-04-01' } },
    ].map(change => ({ items: [{ ...first, ...change }] })),
  ]
  for (const invalid of cases) expect((await put({ ...book, ...invalid })).statusCode, JSON.stringify(invalid)).toBe(400)
  expect(stored()).toBeUndefined()
})

it('冲突和损坏记录都不覆盖', async () => {
  expect((await put(book)).statusCode).toBe(200)
  expect((await put(empty)).statusCode).toBe(409)
  expect((await get()).json()).toEqual({ ...book, revision: 1 })
  for (const broken of ['{', JSON.stringify({ ...book, items: [{ ...first, previewId: 'private' }] })]) {
    db.prepare("UPDATE settings SET value=? WHERE key='training_favorites_v1'").run(broken)
    expect((await get()).statusCode).toBe(500)
    expect((await put(book)).statusCode).toBe(500)
    expect(stored()).toBe(broken)
  }
})
