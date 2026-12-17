import { storeOnce } from './inbox.mjs'

export function positiveInt(value, field) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(`未配置有效的 ${field}`)
  return Number(value)
}

// 收件箱的总量保护，不收集设备或用户标识。网关另行配置流量上限。
export function withQuota(transaction, env) {
  const minute = positiveInt(env.FEEDBACK_PER_MINUTE, 'FEEDBACK_PER_MINUTE')
  const day = positiveInt(env.FEEDBACK_PER_DAY, 'FEEDBACK_PER_DAY')
  return report => transaction(async one => {
    // 已确认的请求不占新额度。网络中断后即便本分钟已满，仍能取回原回执。
    const existing = await one('SELECT receipt, message FROM feedback_inbox WHERE request_id=$1', [report.requestId])
    if (existing) return existing
    const now = Date.now()
    const counts = await one('SELECT COUNT(*) AS daily, COUNT(CASE WHEN created_at >= $1 THEN 1 END) AS recent ' +
      'FROM feedback_inbox WHERE created_at >= $2',
    [new Date(now - 60_000).toISOString(), new Date(now - 86_400_000).toISOString()])
    if (Number(counts.daily) >= day || Number(counts.recent) >= minute) return { limited: true }
    return storeOnce(one, report)
  })
}
