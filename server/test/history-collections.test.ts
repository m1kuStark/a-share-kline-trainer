import Fastify from 'fastify'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { registerApi } from '../src/api.js'
import { migrateDatabase } from '../src/db.js'

const collections = '/api/trainings/collections'
const history = '/api/trainings/history'
let root: string
let db: DatabaseSync
let app: ReturnType<typeof Fastify>

// 无收藏表的旧库：同股 22 局超过默认页长，另有更早、更晚的异股和一局放弃。
function seedLegacy() {
  db.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO settings VALUES ('training_favorites_v1', '{"version":1,"revision":9,"folders":[],"items":[]}');
    CREATE TABLE trainings (
      id INTEGER PRIMARY KEY AUTOINCREMENT, tier TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL,
      start_date TEXT NOT NULL, planned_end TEXT NOT NULL, status TEXT NOT NULL, blind INTEGER DEFAULT 0,
      adjust_mode TEXT NOT NULL DEFAULT 'forward', initial_cash REAL NOT NULL,
      created_at TEXT NOT NULL, settle_date TEXT, note TEXT
    );
    CREATE TABLE equity_curve (training_id INTEGER, date TEXT, equity REAL, PRIMARY KEY (training_id, date));
  `)
  const insert = db.prepare(`INSERT INTO trainings
    (id,tier,code,name,start_date,planned_end,status,initial_cash,created_at,settle_date,note)
    VALUES (?, '1M', ?, ?, '2026-02-02', '2026-05-06', ?, 100000, '2026-02-01', ?, '旧笔记')`)
  for (let id = 1; id <= 22; id++) insert.run(id, '600000', '浦发银行', 'settled', '2026-04-01')
  insert.run(23, '600001', '海%_风A', 'settled', '2026-03-02')
  insert.run(24, '000001', '平安银行', 'settled', '2026-05-06')
  insert.run(25, '600000', '浦发银行', 'abandoned', null)
  db.exec("INSERT INTO equity_curve SELECT id, settle_date, 110000 FROM trainings WHERE status='settled'")
}

async function open(legacy = false) {
  const databasePath = join(root, 'history.db')
  db = new DatabaseSync(databasePath)
  app = Fastify()
  if (legacy) seedLegacy()
  migrateDatabase(db)
  await registerApi(app, {
    host: '127.0.0.1', port: 0, databasePath,
    tdxRoot: null, tdxSource: null, dataDir: null, controlToken: null,
  }, db)
}

async function close() { await app.close(); db.close() }
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'history-folders-')); await open(true) })
afterEach(async () => { await close(); await rm(root, { recursive: true, force: true }) })

const get = (url = collections) => app.inject({ method: 'GET', url })
const post = (payload: object) => app.inject({ method: 'POST', url: collections, payload })
async function change(payload: object) {
  const res = await post(payload)
  expect(res.statusCode, res.body).toBe(200)
  return res.json()
}
async function create(name: string): Promise<number> {
  const { folders } = await change({ action: 'create', name })
  const folder = folders.find((f: { name: string }) => f.name === name.trim())
  expect(Number.isSafeInteger(folder.id) && folder.id > 0).toBe(true)
  return folder.id
}
const add = (folderId: number, trainingId: number) => change({ action: 'add', folderId, trainingId })

it('旧库多组按局幂等收藏，重开后移出和删夹保留历史与配置', async () => {
  expect((await get()).json()).toEqual({ folders: [] })
  const facts = () => db.prepare('SELECT * FROM trainings ORDER BY id').all()
  const before = facts()
  const report = '/api/trainings/1/report'
  const oldReport = (await get(report)).json()
  expect(oldReport.finalEquity).toBe(110000)
  const a = await create(' 复盘 ')
  const b = await create('专题')
  await add(a, 1)
  await add(a, 1)
  await add(b, 1)
  await add(b, 2)
  const both = { folders: [
    { id: a, name: '复盘', trainingIds: [1] },
    { id: b, name: '突破', trainingIds: [1, 2] },
  ] }
  expect(await change({ action: 'rename', folderId: b, name: ' 突破 ' })).toEqual(both)
  await close()
  await open()
  expect((await get()).json()).toEqual(both)
  expect(await change({ action: 'remove', folderId: b, trainingId: 1 })).toEqual({
    folders: [both.folders[0], { id: b, name: '突破', trainingIds: [2] }],
  })
  expect(await change({ action: 'delete', folderId: b })).toEqual({ folders: [both.folders[0]] })
  const replacement = await create('突破')
  expect(replacement).not.toBe(b)
  expect((await post({ action: 'delete', folderId: b })).statusCode).toBe(404)
  expect((await get()).json().folders).toEqual([both.folders[0], { id: replacement, name: '突破', trainingIds: [] }])
  expect(facts()).toEqual(before)
  expect((await get(report)).json()).toEqual(oldReport)
  expect(db.prepare("SELECT value FROM settings WHERE key='training_favorites_v1'").get()?.value)
    .toBe('{"version":1,"revision":9,"folders":[],"items":[]}')
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})

it('拒绝重名、非法指令、误删和未结算或不存在的目标，不改原分组', async () => {
  const folderId = await create('A组')
  const other = await create('B组')
  const before = await add(folderId, 1)
  for (const payload of [
    {}, [], { action: 'create', name: 1 }, { action: 'create', name: 'a\u0000b' },
    { action: 'create', name: 'x'.repeat(81) }, { action: 'rename', folderId, name: '　 ' },
    { action: 'delete' }, { action: 'delete', folderId, trainingId: 1 }, { action: 'clear', folderId },
    ...[null, 0, -1, 1.1, true, [1], '1', 2 ** 53].flatMap(id => [
      { action: 'delete', folderId: id }, { action: 'add', folderId, trainingId: id },
    ]),
  ]) expect((await post(payload)).statusCode, JSON.stringify(payload)).toBe(400)
  expect((await post({ action: 'create', name: ' A组 ' })).statusCode).toBe(409)
  expect((await post({ action: 'rename', folderId, name: 'B组' })).statusCode).toBe(409)
  for (const action of ['add', 'remove']) {
    expect((await post({ action, folderId, trainingId: 999 })).statusCode).toBe(404)
    expect((await post({ action, folderId: 999, trainingId: 1 })).statusCode).toBe(404)
    const rejected = await post({ action, folderId, trainingId: 25 })
    expect(rejected.statusCode).toBe(409)
    expect(rejected.json().code).toBe('HISTORY_NOT_SETTLED')
  }
  expect((await post({ action: 'remove', folderId: other, trainingId: 1 })).statusCode).toBe(404)
  expect((await get()).json()).toEqual(before)
})

it('进行中先拦截收藏读写和历史筛选，不泄露也不写入', async () => {
  const folderId = await create('隐藏分组')
  const before = await add(folderId, 1)
  db.exec("UPDATE trainings SET status='running', blind=1 WHERE id=25")
  const requests = [
    () => get(), () => get(history + '?folderId=0&q=600000'), () => post({}),
    () => post({ action: 'create', name: '新建' }), () => post({ action: 'rename', folderId, name: '改名' }),
    () => post({ action: 'add', folderId, trainingId: 2 }), () => post({ action: 'remove', folderId, trainingId: 1 }),
    () => post({ action: 'delete', folderId }),
  ]
  for (const request of requests) {
    const res = await request()
    expect(res.statusCode).toBe(409)
    expect(res.json()).toEqual({ code: 'HISTORY_ACTIVE_TRAINING', error: expect.any(String) })
    expect(res.body).not.toMatch(/隐藏分组|600000|浦发银行/)
  }
  db.exec("UPDATE trainings SET status='abandoned' WHERE id=25")
  expect((await get()).json()).toEqual(before)
})

it('股票代码和名称按字面搜索，先筛选再按结算日和 ID 分页', async () => {
  const page = async (q: string, args = '') => (await get(history + '?q=' + encodeURIComponent(q) + args)).json()
  const byCode = await page(' 600000 ', '&offset=20')
  expect(byCode).toEqual({ total: 22, limit: 20, offset: 20, items: [
    expect.objectContaining({ id: 2, name: '浦发银行', finalEquity: 110000 }),
    expect.objectContaining({ id: 1, name: '浦发银行', finalEquity: 110000 }),
  ] })
  expect(await page('银行', '&limit=1')).toEqual({
    total: 23, limit: 1, offset: 0, items: [expect.objectContaining({ id: 24 })],
  })
  expect((await page('%_风a')).items.map((row: { id: number }) => row.id)).toEqual([23])
  expect((await page('%')).total).toBe(1)
  expect((await page("' OR 1=1 --")).total).toBe(0)
  expect((await page('  ')).total).toBe(24)
})

it('拒绝非正整数或重复的分组参数和重复搜索参数', async () => {
  for (const query of ['folderId=', 'folderId=0', 'folderId=-1', 'folderId=1.5', 'folderId=1e2',
    'folderId=9007199254740992', 'folderId=1&folderId=2', 'q=a&q=b', 'q=%00']) {
    expect((await get(history + '?' + query)).statusCode, query).toBe(400)
  }
})

it('跨页分组与搜索取交集，计数和分页不受其他组影响', async () => {
  const a = await create('复盘')
  const b = await create('其他')
  for (const id of [1, 2, 23, 24]) await add(a, id)
  await add(b, 2)
  await add(b, 3)
  const url = history + '?folderId=' + a
  const page = (await get(url)).json()
  expect(page.total).toBe(4)
  expect(page.items.map((row: { id: number }) => row.id)).toEqual([24, 2, 1, 23])
  expect((await get(url + '&q=6000&offset=1&limit=1')).json()).toEqual({
    total: 3, offset: 1, limit: 1, items: [page.items[2]],
  })
  expect((await get(url + '&q=6000&offset=3')).json()).toEqual({ total: 3, offset: 3, limit: 20, items: [] })
})

it('历史删除不把布尔、嵌套数组或非十进制路径误认成训练 ID', async () => {
  for (const ids of [[true], [[1]], [2, false], [2, '0x01']]) {
    const res = await app.inject({ method: 'DELETE', url: history, payload: { ids } })
    expect(res.statusCode, JSON.stringify(ids)).toBe(400)
  }
  for (const path of ['1e0', '0x1', '1.0']) {
    expect((await app.inject({ method: 'DELETE', url: '/api/trainings/' + path })).statusCode).toBe(400)
  }
  expect((await get(history)).json().total).toBe(24)
})

it('单删和批删在同一事务清关联，后段失败回滚且关闭外键也无孤儿', async () => {
  const a = await create('复盘')
  const b = await create('专题')
  for (const id of [1, 2, 3]) await add(a, id)
  await add(b, 4)
  const before = await add(b, 2)
  const batch = (ids: number[]) => app.inject({ method: 'DELETE', url: history, payload: { ids } })
  db.exec(`PRAGMA foreign_keys=OFF;
    CREATE TRIGGER fail_late BEFORE DELETE ON trainings WHEN OLD.id=2
    BEGIN SELECT RAISE(ABORT, 'injected failure'); END;`)
  expect((await batch([1, 25])).statusCode).toBe(409)
  expect((await batch([1, 2])).statusCode).toBe(500)
  expect((await get()).json()).toEqual(before)
  expect((await get('/api/trainings/1/report')).statusCode).toBe(200)
  db.exec('DROP TRIGGER fail_late')
  expect((await app.inject({ method: 'DELETE', url: '/api/trainings/1' })).json()).toEqual({ deleted: [1] })
  expect((await batch([2, 3])).json()).toEqual({ deleted: [2, 3] })
  expect((await get()).json()).toEqual({ folders: [
    { id: a, name: '复盘', trainingIds: [] }, { id: b, name: '专题', trainingIds: [4] },
  ] })
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect((await get(history)).json().total).toBe(21)
})
