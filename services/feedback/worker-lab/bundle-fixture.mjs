import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Miniflare } from 'miniflare'
import { buildPair } from './bundle.mjs'
import { config, github } from './github-fixture.mjs'

export const host = 'fixture-feedback.pages.dev'
export const endpoint = `https://${host}/feedback`
export const pair = await buildPair()
const ddl = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8').split(';').map(s => s.trim()).filter(Boolean)

export async function startPair(t, overrides = {}, { omitPagesDb = false } = {}) {
  const api = github()
  let unexpected = 0
  function worker(name, code, vars, handler) {
    const env = { DB: { type: 'd1', id: 'packaged-inbox' } }
    if (name === 'pages' && omitPagesDb) delete env.DB
    for (const [key, value] of Object.entries(vars)) {
      if (value !== undefined) env[key] = { type: 'text', value }
    }
    const mainModule = name === 'pages' ? '_worker.js' : 'scheduled.mjs'
    return {
      config: {
        name, compatibilityDate: '2026-10-01', compatibilityFlags: ['nodejs_compat'], env,
        manifest: { mainModule, modulesRoot: import.meta.dirname, modules: { [mainModule]: { type: 'esm', contents: code } } },
      },
      dev: { outboundService: { type: 'fetcher', handler } },
    }
  }
  const mf = new Miniflare({
    host: '127.0.0.1', port: 0, cf: false, enableDevRegistry: false, logRequests: false, telemetry: { enabled: false },
    workers: [
      worker('pages', pair.pages, {
        FEEDBACK_HOST: host, FEEDBACK_ENABLED: '1', FEEDBACK_RETENTION_DAYS: '30',
        FEEDBACK_PER_MINUTE: '1', FEEDBACK_PER_DAY: '2', ...overrides,
      }, () => { unexpected++; return new Response(null, { status: 403 }) }),
      worker('maintenance', pair.scheduled, { FEEDBACK_REPOSITORY: 'fixture/inbox', FEEDBACK_RETENTION_DAYS: '30', ...config }, api.outbound),
    ],
  })
  t.after(async () => { await mf.dispose(); assert.equal(unexpected, 0) })
  await mf.ready
  const db = await mf.getD1Database('DB', omitPagesDb ? 'maintenance' : 'pages')
  await db.batch(ddl.map(s => db.prepare(s)))
  const rows = async () => (await db.prepare('SELECT * FROM feedback_inbox').all()).results
  const tick = async (days = 0) => {
    const job = await mf.getWorker('maintenance')
    const result = await job.scheduled({ scheduledTime: Date.now() + days * 86400000, cron: '*/5 * * * *' })
    assert.equal(result.outcome, 'ok')
    return result.outcome
  }
  const sendRaw = (body, type, url = endpoint) => mf.dispatchFetch(url, {
    method: 'POST', headers: { 'content-type': type }, body, redirect: 'manual',
  })
  const send = (message, url) => sendRaw(JSON.stringify(message), 'application/json', url)
  return { api, db, rows, tick, send, sendRaw, probe: () => mf.dispatchFetch(endpoint, { redirect: 'manual' }) }
}
