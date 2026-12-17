import { randomBytes } from 'node:crypto'

const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/
const reply = (statusCode, data = {}) => ({
  statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(data),
})

// 以服务端已提交的记录为准。无论请求重试多少次，都不覆盖原文，也不重复排队。
export async function storeOnce(one, { requestId, message }) {
  const inserted = await one(
    'INSERT INTO feedback_inbox (request_id, receipt, message, created_at) VALUES ($1,$2,$3,$4) ' +
    'ON CONFLICT (request_id) DO NOTHING RETURNING receipt, message',
    [requestId, 'FB-' + randomBytes(8).toString('hex').toUpperCase(), message, new Date().toISOString()],
  )
  return inserted ?? one('SELECT receipt, message FROM feedback_inbox WHERE request_id=$1', [requestId])
}

export function createHandler(save) {
  return async function handle(event) {
    if (event?.httpMethod !== 'POST') return reply(405)
    const type = event.headers?.['content-type'] ?? event.headers?.['Content-Type']
    if (!/^application\/json(?:\s*;|$)/i.test(type) || event.isBase64Encoded) return reply(415)
    if (typeof event.body !== 'string') return reply(400)
    if (Buffer.byteLength(event.body) > 16384) return reply(413)
    let input
    try { input = JSON.parse(event.body) } catch { return reply(400) }
    const { requestId, message } = input ?? {}
    if (typeof requestId !== 'string' || !uuid.test(requestId) || Object.keys(input).length !== 2 ||
        typeof message !== 'string' || !message.trim() || message.length > 2000 || /[\0\uD800-\uDFFF]/u.test(message)) return reply(400)
    try {
      const saved = await save({ requestId, message })
      if (saved?.limited) return reply(429)
      if (!saved) return reply(503)
      if (message !== saved.message) return reply(409)
      return reply(200, { requestId, receipt: saved.receipt })
    } catch { return reply(503) }
  }
}
