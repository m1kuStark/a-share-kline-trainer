// CloudBase HTTP 入口只接收反馈。未批准启用或缺失运营参数时，禁止写入。
const unavailable = () => ({ statusCode: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: '{}' })
exports.main = async event => {
  if (process.env.FEEDBACK_ENABLED !== '1') return unavailable()
  try {
    const { transaction } = require('./postgres.js')
    const { createHandler } = await import('./inbox.mjs')
    const { positiveInt, withQuota } = await import('./quota.mjs')
    positiveInt(process.env.FEEDBACK_RETENTION_DAYS, 'FEEDBACK_RETENTION_DAYS')
    return await createHandler(withQuota(transaction, process.env))(event)
  } catch { return unavailable() }
}
