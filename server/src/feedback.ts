import type { FastifyInstance, FastifyRequest } from 'fastify'
import { safeRequest } from './update/safe-http.js'

// 只能由本机服务装配时注入。没有合规域名和保留说明时保持关闭，不接受网页提供的 URL。
export type FeedbackTarget =
  | { mode: 'online'; endpoint: string; notice: string }
  | { mode: 'local'; endpoint: string; timeoutMs?: number }

/** 只在审核发布件时填写公开配置，绝不从用户目录、网页或运行时环境变量读取。 */
interface ReleaseFeedback {
  endpoint: string
  recipient: string
  retentionDays: number
  deletionContact: string
}

// 只提交用户手写的正文和随机编号；整个配置置空即可构建只支持邮件的版本。
export const releaseFeedback: ReleaseFeedback | null = {
  endpoint: 'https://kline-feedback-m1kustark.pages.dev/feedback',
  recipient: '训练器作者', retentionDays: 30, deletionContact: 'starkdu@foxmail.com',
}

export function feedbackTarget(config: ReleaseFeedback | null) {
  if (!config || !config.recipient.trim() || !config.deletionContact.trim() ||
      !Number.isSafeInteger(config.retentionDays) || config.retentionDays < 1) return undefined
  let url: URL
  try { url = new URL(config.endpoint) } catch { return undefined }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      /(?:^|\.)tcloudbase\.(?:com|net)\.?$/i.test(url.hostname)) return undefined
  return {
    mode: 'online' as const,
    endpoint: url.href,
    notice: `由${config.recipient.trim()}接收，仅用于排查问题。反馈经 Cloudflare 处理，可能存放在中国大陆以外。正文保存 ${config.retentionDays} 天，删除后备份可能短期保留。GitHub 私有工单只留编号。如需删除，请附反馈编号联系 ${config.deletionContact.trim()}。`,
  }
}

interface Report { requestId: string; message: string }
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/
function valid(body: unknown): body is Report {
  if (!body || typeof body !== 'object' || Object.keys(body).length !== 2) return false
  const { requestId, message } = body as Report
  return typeof requestId === 'string' && uuid.test(requestId) && typeof message === 'string'
    && !!message.trim() && message.length <= 2000 && !/[\0\uD800-\uDFFF]/u.test(message)
}

async function submit(target: FeedbackTarget, { requestId, message }: Report) {
  const res = await safeRequest(target.endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, message }),
    redirects: 'error', timeoutMs: target.mode === 'local' ? target.timeoutMs ?? 8000 : 8000,
  })
  if (res.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type') ?? '')) {
    res.discard()
    return { status: [400, 409, 429].includes(res.status) ? res.status : 502 }
  }
  const reader = res.reader(), parts: Uint8Array[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    length += value.byteLength
    if (length > 2048) { res.discard(); return { status: 502 } }
    parts.push(value)
  }
  const data = JSON.parse(Buffer.concat(parts).toString('utf8'))
  if (data?.requestId !== requestId || typeof data.receipt !== 'string' || !/^FB-[A-F0-9]{16}$/.test(data.receipt)) {
    return { status: 502 }
  }
  return { status: 200, body: { requestId, receipt: data.receipt as string } }
}

// 操作日志在 onResponse 读取请求。仅对反馈路由清掉参数，包含校验失败、暂停服务等分支。
async function dropFeedbackInput(request: FastifyRequest) {
  request.body = undefined
  request.query = {}
}

export function registerFeedback(app: FastifyInstance, target?: FeedbackTarget) {
  if (target) {
    const url = new URL(target.endpoint)
    const allowed = target.mode === 'local'
      ? url.protocol === 'http:' && url.hostname === '127.0.0.1' && !!url.port
      : url.protocol === 'https:' && target.mode === 'online' && !!target.notice.trim()
    if (!allowed || url.username || url.password || url.search || url.hash) throw new Error('反馈服务配置无效')
  }
  app.get('/api/feedback', { onSend: dropFeedbackInput }, async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    return target?.mode === 'online' ? { mode: 'online', notice: target.notice } : { mode: target?.mode ?? 'off' }
  })
  app.post('/api/feedback', { bodyLimit: 16384, onSend: dropFeedbackInput }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    if (!target) return reply.code(503).send({ code: 'NOT_CONFIGURED' })
    if (!valid(req.body)) return reply.code(400).send({ code: 'INVALID_REPORT' })
    try {
      const result = await submit(target, req.body)
      return reply.code(result.status).send(result.body ?? { code: 'UNCONFIRMED' })
    } catch { return reply.code(502).send({ code: 'UNCONFIRMED' }) }
  })
}
