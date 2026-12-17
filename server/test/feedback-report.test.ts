import { randomUUID } from 'node:crypto'
import { createServer, type RequestListener } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { registerDiagnosticsApi } from '../src/diagnostics/api.js'
import { registerFeedback } from '../src/feedback.js'
import Fastify from 'fastify'
import { afterEach, expect, it } from 'vitest'
import { registerApi } from '../src/api.js'
import { migrateDatabase } from '../src/db.js'

const cleanup: Array<() => unknown> = []
afterEach(async () => { while (cleanup.length) await cleanup.pop()!() })
const payload = { requestId: randomUUID(), message: '合成测试，窗口未打开。' }
const url = '/api/feedback'
async function trainer(endpoint?: string, timeoutMs = 1500) {
  const app = Fastify(), db = new DatabaseSync(':memory:')
  cleanup.push(() => db.close(), () => app.close())
  migrateDatabase(db)
  await registerApi(app, { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: null,
    tdxSource: null, dataDir: null, controlToken: null }, db,
    endpoint ? { feedback: { mode: 'local', endpoint, timeoutMs } } : {})
  return app
}
async function address(handler: RequestListener) {
  const server = createServer(handler)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }))
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('address')
  return 'http://127.0.0.1:' + addr.port + '/feedback'
}

it('未配置的正式入口禁止转发且不接受自选目的地', async () => {
  let count = 0
  const endpoint = await address((_, reply) => { count++; reply.end() })
  const app = await trainer()
  expect((await app.inject({ url })).statusCode).toBe(200)
  expect((await app.inject({ url })).json()).toEqual({ mode: 'off' })
  expect((await app.inject({ url, method: 'POST', payload })).statusCode).toBe(503)
  const enabled = await trainer(endpoint)
  for (const invalid of [{ ...payload, endpoint }, { ...payload, logs: [] }, { ...payload, message: '  ' },
    { ...payload, requestId: 'bad' }, { ...payload, message: 'a'.repeat(2001) }]) {
    expect((await enabled.inject({ url, method: 'POST', payload: invalid })).statusCode).toBe(400)
  }
  expect(count).toBe(0)
  await expect(trainer('http://example.invalid/feedback')).rejects.toThrow()
})

it('本机接口经真实 HTTP 写入并回读已确认的编号', async () => {
  const { localInbox } = await import('../../services/feedback/local.mjs')
  const box = localInbox(':memory:')
  cleanup.push(() => box.close())
  const seen: unknown[] = []
  const dest = await address((req, res) => {
    expect(req.url).toBe('/feedback')
    expect(req.headers.cookie).toBeUndefined()
    expect(req.headers.authorization).toBeUndefined()
    box.serve(req, res, (text: string) => seen.push(JSON.parse(text)))
  })
  const app = await trainer(dest)
  expect((await app.inject({ url })).json()).toEqual({ mode: 'local' })
  const send = (message: string) => app.inject({ url, method: 'POST', payload: { ...payload, message }, headers: { cookie: 'synthetic=true' } })
  const ack = await send(payload.message)
  expect(ack.statusCode).toBe(200)
  expect(ack.json()).toEqual({ requestId: payload.requestId, receipt: expect.stringMatching(/^FB-[A-F0-9]{16}$/) })
  expect(seen).toEqual([payload])
  expect((await send(payload.message)).json()).toEqual(ack.json())
  expect((await send('另一件事')).statusCode).toBe(409)
  expect(box.db.prepare('SELECT message, receipt FROM feedback_inbox').all()).toEqual([{ message: payload.message, receipt: ack.json().receipt }])
})

it('拒绝错误回执和跳转并有超时上限', async () => {
  const seen: string[] = []
  let scenario = ''
  const endpoint = await address((req, res) => {
    seen.push(req.url!)
    req.resume()
    res.setHeader('Content-Type', 'application/json')
    if (scenario === 'hang') return
    if (scenario === 'redirect') { res.writeHead(307, { location: '/unexpected' }); res.end(); return }
    if (scenario === 'rate') { res.writeHead(429); res.end('private reason'); return }
    if (scenario === 'large') { res.end(' '.repeat(9000) + JSON.stringify({ requestId: payload.requestId, receipt: 'FB-1234567890ABCDEF' })); return }
    if (scenario === 'invalid') { res.end('not-json'); return }
    res.end(JSON.stringify({ requestId: scenario === 'mismatch' ? randomUUID() : payload.requestId,
      receipt: scenario === 'mismatch' ? 'FB-1234567890ABCDEF' : 'private reason' }))
  })
  const app = await trainer(endpoint, 350)
  for (scenario of ['redirect', 'mismatch', 'bad', 'invalid', 'large', 'rate', 'hang']) {
    const res = await app.inject({ url, method: 'POST', payload })
    expect(res.statusCode, scenario).toBe(scenario === 'rate' ? 429 : 502)
    expect(res.body).not.toMatch(/private|receipt|窗口/)
  }
  expect(seen).toEqual(Array(7).fill('/feedback'))
})

it('反馈操作日志保留状态不保留正文编号或查询内容', async () => {
  const root = mkdtempSync(join(tmpdir(), 'diag-feedback-'))
  const endpoint = await address((_, res) => res.writeHead(200, { 'Content-Type': 'application/json' })
    .end(JSON.stringify({ requestId: payload.requestId, receipt: 'FB-0000111122223333' })))
  const app = Fastify()
  const { log } = registerDiagnosticsApi(app, { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: null,
    tdxSource: null, dataDir: root, controlToken: null })
  try {
    registerFeedback(app, { mode: 'local', endpoint })
    await app.inject({ url: url + '?flag=private-query' })
    await app.inject({ url, method: 'POST', payload })
    await app.inject({ url, method: 'POST', payload: { ...payload, extra: 'private-invalid' } })
    await log.flush()
    const tail = await log.readTail(10)
    if (!tail.ok) throw Error('未读到操作日志')
    const rows = tail.lines.map(line => JSON.parse(line))
    expect(rows.map(r => [r.action, r.status])).toEqual([
      ['GET /api/feedback', 200], ['POST /api/feedback', 200], ['POST /api/feedback', 400],
    ])
    for (const row of rows) {
      expect(Number.isFinite(row.durationMs)).toBe(true)
      expect(row.durationMs).toBeGreaterThanOrEqual(0)
    }
    const text = tail.lines.join('\n')
    expect(text).not.toMatch(/private-query|private-invalid|合成测试|FB-0000111122223333/)
    expect(text).not.toContain(payload.requestId)
  } finally {
    await app.close()
    await log.flush()
    rmSync(root, { recursive: true, force: true })
  }
})
