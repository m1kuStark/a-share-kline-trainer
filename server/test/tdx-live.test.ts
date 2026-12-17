import { afterEach, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { startTrainerServer, type StartedTrainerServer } from '../src/index.js'

// 真实 HTTP、SQLite、历史侧车和首次目录扫描，Windows 并行构建时留出磁盘等待时间。
vi.setConfig({ testTimeout: 60_000 })
let dir: string, server: StartedTrainerServer | undefined

afterEach(async () => {
  await server?.shutdown()
  server = undefined
  vi.unstubAllEnvs()
  if (dir) await rm(dir, { recursive: true, force: true })
})

async function market(name: string, code: string, date: number) {
  const root = join(dir, name)
  const cache = join(root, 'T0002', 'hq_cache')
  await mkdir(cache, { recursive: true })
  // 与 data-refresh 测试相同的单条有效权息夹具。
  const encryptedGbbqRecord = Buffer.from('9a7f1ae8eafde7194156de939ea709c237a8c90d0924e4d63f00000000', 'hex')
  const gbbq = Buffer.alloc(4 + encryptedGbbqRecord.length)
  gbbq.writeUInt32LE(1, 0)
  encryptedGbbqRecord.copy(gbbq, 4)
  await writeFile(join(cache, 'gbbq'), gbbq)
  for (const [exchange, symbol] of [['sh', code], ['sz', '000001']]) {
    const folder = join(root, 'vipdoc', exchange, 'lday')
    await mkdir(folder, { recursive: true })
    const day = Buffer.alloc(32)
    day.writeInt32LE(date, 0)
    for (const field of [4, 8, 12, 16]) day.writeInt32LE(1200, field)
    day.writeFloatLE(1200, 20)
    day.writeInt32LE(100, 24)
    await writeFile(join(folder, `${exchange}${symbol}.day`), day)
  }
  return root
}

async function launch(pin?: 'env' | 'explicit-config') {
  dir = await mkdtemp(join(tmpdir(), 'klt-tdx-live-'))
  const a = await market('行情 A', '600001', 20260105)
  const b = await market('行情 B', '600002', 20260106)
  for (const [key, value] of Object.entries({ TRAINER_DB: join(dir, 'test.sqlite'), TRAINER_DATA_DIR: dir,
    TRAINER_STATIC_DIR: dir, TRAINER_READY_FILE: join(dir, 'ready.json'), TRAINER_RUN_ID: `run-${randomUUID()}`, TRAINER_TDX_SOURCE: pin ?? '',
    TDX_ROOT: pin ? a : '', TRAINER_TDX_HOT_SWITCH: '', HOST: '127.0.0.1', PORT: '0', OPEN_BROWSER: '0' })) vi.stubEnv(key, value)
  server = await startTrainerServer({ desktop: true })
  const origin = new URL(server.url).origin
  const api = async (path: string, body?: object) => {
    const response = await fetch(`${origin}/api/${path}`, body && { method: 'POST',
      headers: { 'content-type': 'application/json', origin, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) })
    return { status: response.status, data: await response.json() }
  }
  const get = async (path: string) => (await api(path)).data
  return { a, b, api, get }
}

it('桌面首次保存和换源后同进程即可刷新并搜索新行情', async () => {
  const { a, b, api, get } = await launch()
  const first = await get('health')
  expect((await get('env')).tdx.connected).toBe(false)
  expect((await api('data/refresh', {})).status).toBe(409)
  for (const [root, date, symbol, missing] of [[a, '2026-01-05', '600001', '600002'], [b, '2026-01-06', '600002', '600001']]) {
    const result = await api('setup/save-choice', { root })
    expect(result).toMatchObject({ status: 200, data: { saved: true, applied: true, root, apply: { available: false } } })
    expect(await get('settings/tdx-path')).toMatchObject({ effectiveRoot: root, effectiveSource: 'saved-choice', savedChoice: { root } })
    expect(await get('data/status')).toMatchObject({ tdx: { available: true }, sourceMaxDate: null })
    expect((await api('data/refresh', {})).status).toBe(202)
    await expect.poll(async () => (await get('data/status')).state).not.toBe('running')
    expect(await get('data/status')).toMatchObject({ sourceMaxDate: date })
    expect((await get(`stocks?q=${symbol}`)).total).toBe(1)
    expect((await get(`stocks?q=${missing}`)).total).toBe(0)
    expect(await get('env')).toMatchObject({ tdx: { connected: true }, dataCutoff: date })
    expect(await get('health')).toEqual(first)
  }
  expect((await api('setup/save-choice', { root: join(dir, 'missing') })).status).toBe(400)
  expect(JSON.parse(await readFile(join(dir, 'saved-tdx-choice.json'), 'utf8')).root).toBe(b)
  expect((await get('settings/tdx-path')).effectiveRoot).toBe(b)
})

it('固定目录不被桌面热切换覆盖', async () => {
  const { a, b, api, get } = await launch('explicit-config')
  const result = await api('setup/save-choice', { root: b })
  expect(result.data).toMatchObject({ saved: true, apply: { available: false, reason: expect.stringContaining('显式指定') } })
  expect(result.data.applied).not.toBe(true)
  const rejected = await api('setup/apply', { root: b, attemptId: randomUUID() })
  expect(rejected).toMatchObject({ status: 409, data: { error: 'SETUP_SOURCE_EXPLICIT' } })
  expect((await get('settings/tdx-path')).effectiveRoot).toBe(a)
  expect((await get('stocks?q=600001')).total).toBe(1)
})

it('切换后首次扫描失败提供真实原因并能原地修复', async () => {
  const { a, api, get } = await launch()
  const file = join(a, 'T0002', 'hq_cache', 'gbbq')
  const original = await readFile(file)
  await writeFile(file, 'invalid')
  expect((await api('setup/save-choice', { root: a })).data.applied).toBe(true)
  expect((await api('data/refresh', {})).status).toBe(202)
  await expect.poll(async () => (await get('data/status')).state).toBe('failed')
  const status = await get('data/status')
  expect(status.sourceMaxDate).toBeNull()
  expect(status.lastResult?.message).toContain('权息')
  await writeFile(file, original)
  expect((await api('data/refresh', {})).status).toBe(202)
  await expect.poll(async () => (await get('data/status')).sourceMaxDate).toBe('2026-01-05')
})

it('进行中的训练不切换目录也不改写下次启动选择', async () => {
  const { createBenchRun } = await import('./helpers/snapshot-bench.js')
  const { registerApi } = await import('../src/api.js')
  const { default: Fastify } = await import('fastify')
  const run = await createBenchRun()
  const app = Fastify()
  dir = await mkdtemp(join(tmpdir(), 'klt-tdx-active-'))
  try {
    const a = await market('原目录', '600001', 20260105)
    const b = await market('新目录', '600002', 20260106)
    const config = { ...run.config, databasePath: join(dir, 'isolated.sqlite'), tdxRoot: a, tdxSource: 'saved-choice' as const, desktopTdx: 'selectable' as const, dataDir: dir, port: 43210 }
    await registerApi(app, config, run.database)
    const reply = await app.inject({ method: 'POST', url: '/api/setup/save-choice', payload: { root: b },
      headers: { host: '127.0.0.1:43210', origin: 'http://127.0.0.1:43210', 'sec-fetch-site': 'same-origin' } })
    expect(reply.statusCode).toBe(409)
    expect(reply.json().message).toContain('进行中')
    const legacy = await app.inject({ method: 'PUT', url: '/api/settings/tdx-path', payload: { root: b } })
    expect(legacy.statusCode).toBe(409)
    expect(legacy.json().error).toBe('ACTIVE_TRAINING')
    expect(config.tdxRoot).toBe(a)
    await expect(readFile(join(dir, 'saved-tdx-choice.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally { await app.close(); run.dispose(); run.database.close() }
})

it('目录复验尚未完成时拒绝另一份保存、开局和重练，完成后允许重试', async () => {
  const { memoryDatabase, benchConfig } = await import('./helpers/snapshot-bench.js')
  const { registerApi } = await import('../src/api.js')
  const { inspectTdxCandidate } = await import('../src/tdx/inspect.js')
  const { default: Fastify } = await import('fastify')
  const database = memoryDatabase()
  const app = Fastify()
  dir = await mkdtemp(join(tmpdir(), 'klt-tdx-race-'))
  let release!: () => void, started!: () => void
  const inspected = new Promise<void>(resolve => { started = resolve })
  const resume = new Promise<void>(resolve => { release = resolve })
  try {
    const a = await market('原目录', '600001', 20260105)
    const b = await market('新目录', '600002', 20260106)
    const config = { ...benchConfig(join(dir, 'isolated.sqlite')), tdxRoot: a, tdxSource: 'saved-choice' as const, desktopTdx: 'selectable' as const, dataDir: dir, port: 43210 }
    await registerApi(app, config, database, { setup: { inspectOne: async root => {
      if (root === b) { started(); await resume }
      return inspectTdxCandidate(root)
    } } })
    const post = async (url: string, payload: object) => app.inject({ method: 'POST', url, payload,
      headers: { host: '127.0.0.1:43210', origin: 'http://127.0.0.1:43210', 'sec-fetch-site': 'same-origin' } })
    const save = post('/api/setup/save-choice', { root: b })
    await inspected
    const attempts = await Promise.all([
      post('/api/setup/save-choice', { root: a }), post('/api/trainings', {}), post('/api/trainings/1/retrain', {}),
      post('/api/trainings/random', {}), app.inject({ method: 'PUT', url: '/api/settings/tdx-path', payload: { root: a } }),
    ])
    release()
    expect((await save).json().applied).toBe(true)
    expect(attempts.map(r => r.statusCode)).toEqual([409, 409, 409, 409, 409])
    for (const response of attempts) expect(response.json().error).toBe('TDX_CHANGE_BUSY')
    expect(config.tdxRoot).toBe(b)
    expect(JSON.parse(await readFile(join(dir, 'saved-tdx-choice.json'), 'utf8')).root).toBe(b)
    expect((await post('/api/setup/save-choice', { root: a })).json().applied).toBe(true)
    expect(config.tdxRoot).toBe(a)
  } finally { release(); await app.close(); database.close() }
})

it('同一目录补行情后直接搜索反映新增、删除和末日，不要求先调环境接口', async () => {
  const { a, api, get } = await launch()
  expect((await api('setup/save-choice', { root: a })).data.applied).toBe(true)
  const scan = async () => {
    expect((await api('data/refresh', {})).status).toBe(202)
    await expect.poll(async () => (await get('data/status')).state).toBe('updated')
  }
  await scan()
  expect((await get('stocks?q=600001')).items[0].lastDate).toBe('2026-01-05')
  expect((await get('stocks?q=000001')).total).toBe(1)
  const file = join(a, 'vipdoc/sh/lday/sh600001.day')
  const first = await readFile(file)
  const next = Buffer.from(first)
  next.writeInt32LE(20260106, 0)
  await writeFile(file, Buffer.concat([first, next]))
  await writeFile(join(a, 'vipdoc/sh/lday/sh600003.day'), next)
  await rm(join(a, 'vipdoc/sz/lday/sz000001.day'))
  await scan()
  expect((await get('data/status')).sourceMaxDate).toBe('2026-01-06')
  expect((await get('stocks?q=600003')).total).toBe(1)
  expect((await get('stocks?q=600001')).items[0].lastDate).toBe('2026-01-06')
  expect((await get('stocks?q=000001')).total).toBe(0)
})

it('换源首扫失败重开不复用原目录日期，修复后正常恢复', async () => {
  const { a, b, api, get } = await launch()
  expect((await api('setup/save-choice', { root: a })).data.applied).toBe(true)
  expect((await api('data/refresh', {})).status).toBe(202)
  await expect.poll(async () => (await get('data/status')).sourceMaxDate).toBe('2026-01-05')
  const file = join(b, 'T0002', 'hq_cache', 'gbbq')
  const original = await readFile(file)
  await writeFile(file, 'invalid')
  expect((await api('setup/save-choice', { root: b })).data.applied).toBe(true)
  expect((await api('data/refresh', {})).status).toBe(202)
  await expect.poll(async () => (await get('data/status')).state).toBe('failed')
  expect((await get('data/status')).sourceMaxDate).toBeNull()
  const reopen = async () => {
    await server!.shutdown()
    vi.stubEnv('TDX_ROOT', b)
    vi.stubEnv('TRAINER_TDX_SOURCE', 'saved-choice')
    server = await startTrainerServer({ desktop: true })
    expect(server.config.tdxRoot).toBe(b)
    return new URL('/api/data/', server.url)
  }
  const url = await reopen()
  const status = async (base: URL) => (await fetch(new URL('status', base))).json()
  expect(await status(url)).toMatchObject({ sourceMaxDate: null, freshness: { state: 'unknown' } })
  await writeFile(file, original)
  expect((await fetch(new URL('refresh', url), { method: 'POST' })).status).toBe(202)
  await expect.poll(async () => (await status(url)).sourceMaxDate).toBe('2026-01-06')
  expect((await status(await reopen())).sourceMaxDate).toBe('2026-01-06')
})
