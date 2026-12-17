// Local only. No Wrangler credentials, production bindings or Internet transport.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Miniflare } from 'miniflare'

const root = resolve(import.meta.dirname, '..')
const read = file => readFileSync(join(root, file), 'utf8')
const fixture = {
  FEEDBACK_ENABLED: '1', FEEDBACK_NOTIFY: '0', FEEDBACK_RETENTION_DAYS: '30',
  FEEDBACK_PER_MINUTE: '8', FEEDBACK_PER_DAY: '50', FEEDBACK_REPOSITORY: 'fixture/inbox',
}

// Node test hooks are FIFO. Close workerd before removing its Windows SQLite files.
const stacks = new WeakMap()
function cleanup(t) {
  if (!stacks.has(t)) {
    const stack = new AsyncDisposableStack()
    stacks.set(t, stack)
    t.after(() => stack.disposeAsync())
  }
  return stacks.get(t)
}

export async function sandbox(t) {
  const parent = await realpath(tmpdir())
  const dir = await mkdtemp(join(parent, 'trainer-local-d1-'))
  cleanup(t).defer(async () => {
    const path = await realpath(dir)
    assert.equal(dirname(path), parent)
    assert.equal(path, dir)
    await rm(path, { recursive: true, maxRetries: 3 })
  })
  return dir
}

function worker(name, sources, env, entry = name) {
  const mainModule = `worker-lab/${entry}.mjs`
  const modules = Object.fromEntries([mainModule, ...sources].map(file => [file, { type: 'esm', contents: read(file) }]))
  return {
    config: {
      name, compatibilityDate: '2026-10-01', compatibilityFlags: ['nodejs_compat'], env,
      manifest: { mainModule, modulesRoot: root, modules },
    },
    dev: { outboundService: { type: 'fetcher', handler: () => new Response(null, { status: 403 }) } },
  }
}

// Named bindings share only an isolated D1. The HTTP worker cannot reach the mock notification service.
export async function start(t, { config = {}, persist, github, outbound, outboundNode } = {}) {
  const bindings = { DB: { type: 'd1', id: 'isolated-feedback' } }
  for (const [key, value] of Object.entries({ ...fixture, ...config })) {
    if (value !== undefined) bindings[key] = { type: 'text', value }
  }
  const jobs = { ...bindings }
  for (const key of Object.keys(bindings)) {
    if (!['DB', 'FEEDBACK_ENABLED', 'FEEDBACK_PER_MINUTE', 'FEEDBACK_PER_DAY', 'FEEDBACK_RETENTION_DAYS'].includes(key)) delete bindings[key]
  }
  if (github) jobs.SIMULATED_GITHUB = { type: 'fetcher', handler: github }
  const shared = ['inbox.mjs', 'quota.mjs']
  const modules = [...shared, 'notify.mjs', 'jobs.mjs', 'worker-lab/github-app.mjs']
  if (github) modules.push('worker-lab/scheduled.mjs')
  const job = worker('scheduled', modules, jobs, github ? 'simulated' : 'scheduled')
  if (outbound) job.dev.outboundService.handler = outbound
  if (outboundNode) job.dev.outboundService = { type: 'node-handler', handler: outboundNode }
  const mf = new Miniflare({
    host: '127.0.0.1', port: 0, cf: false, enableDevRegistry: false, logRequests: false,
    resourcePersistencePath: persist, telemetry: { enabled: false },
    workers: [worker('relay', shared, bindings), job],
  })
  let closed = false
  async function close() { if (!closed) { await mf.dispose(); closed = true } }
  cleanup(t).defer(close)
  const url = await mf.ready
  assert.equal(url.hostname, '127.0.0.1')
  assert.notEqual(url.port, '8787')
  const db = await mf.getD1Database('DB', 'relay')
  const ddl = read('schema.sql').split(';').map(s => s.trim()).filter(Boolean)
  await db.batch(ddl.map(sql => db.prepare(sql)))
  const one = (sql, args = []) => db.prepare(sql).bind(...args).first()
  const rows = async () => (await db.prepare('SELECT * FROM feedback_inbox ORDER BY created_at, receipt').all()).results
  const endpoint = new URL('/feedback', url).href
  const tick = async (scheduledTime = Date.now()) => {
    const job = await mf.getWorker('scheduled')
    return (await job.scheduled({ scheduledTime, cron: '* * * * *' })).outcome
  }
  return { db, endpoint, rows, one, tick, close }
}
