// Experimental Worker. Uses the existing inbox protocol, not a client-side GitHub relay.
import { randomBytes } from 'node:crypto'
import { createHandler } from '../inbox.mjs'
import { positiveInt } from '../quota.mjs'

// A single conditional write avoids a JS read-then-write race. SQLite evaluates 'now'
// consistently in one statement. ISO timestamps match the shared maintenance contract.
const insert = `
  INSERT INTO feedback_inbox (request_id, receipt, message, created_at)
  SELECT ?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE NOT EXISTS (SELECT 1 FROM feedback_inbox WHERE request_id=?1)
    AND NOT EXISTS (SELECT 1 FROM feedback_inbox
      WHERE created_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-60 seconds') LIMIT 1 OFFSET ?4)
    AND NOT EXISTS (SELECT 1 FROM feedback_inbox
      WHERE created_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-24 hours') LIMIT 1 OFFSET ?5)`

function saveWithQuota(env) {
  positiveInt(env.FEEDBACK_RETENTION_DAYS, 'FEEDBACK_RETENTION_DAYS')
  const minute = positiveInt(env.FEEDBACK_PER_MINUTE, 'FEEDBACK_PER_MINUTE')
  const day = positiveInt(env.FEEDBACK_PER_DAY, 'FEEDBACK_PER_DAY')
  return async ({ requestId, message }) => {
    const receipt = 'FB-' + randomBytes(8).toString('hex').toUpperCase()
    const [write, lookup] = await env.DB.batch([
      env.DB.prepare(insert).bind(requestId, receipt, message, minute - 1, day - 1),
      env.DB.prepare('SELECT receipt, message FROM feedback_inbox WHERE request_id=?1').bind(requestId),
    ])
    if (!write.success || !lookup.success) return null
    // A full quota blocks only new requests, not retrievals or conflicts.
    return lookup.results[0] ?? { limited: true }
  }
}

const reject = status => Response.json({}, { status, headers: { 'cache-control': 'no-store' } })

async function boundedBody(request) {
  if (!request.body) return ''
  const bytes = new Uint8Array(16_384)
  const reader = request.body.getReader()
  let offset = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value.length > bytes.length - offset) {
      await reader.cancel()
      return null
    }
    bytes.set(value, offset)
    offset += value.length
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset))
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname !== '/feedback' || url.search) return reject(404)
    if (env.FEEDBACK_ENABLED !== '1') return reject(503)
    if (request.method !== 'POST') return reject(405)
    let body
    try { body = await boundedBody(request) } catch { return reject(400) }
    if (body === null) return reject(413)
    try {
      const handle = createHandler(saveWithQuota(env))
      const { statusCode, headers, body: output } = await handle({
        httpMethod: request.method, body, headers: { 'content-type': request.headers.get('content-type') },
      })
      return new Response(output, { status: statusCode, headers })
    } catch { return reject(503) }
  },
}
