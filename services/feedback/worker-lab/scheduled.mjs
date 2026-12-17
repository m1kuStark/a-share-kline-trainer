// Cron-only Worker. The public relay has a separate bundle and no GitHub bindings.
import { deliverPending, purgeExpired } from '../jobs.mjs'
import { githubApp } from './github-app.mjs'

export async function runScheduled(event, env, client) {
  // Only our static maintenance statements use PostgreSQL placeholders. Bind all values separately.
  const one = (sql, args = []) => env.DB.prepare(sql.replace(/\$(\d+)/g, '?$1')).bind(...args).first()
  await purgeExpired(one, env, new Date(event.scheduledTime))
  return deliverPending(one, env, client)
}

export default {
  async scheduled(event, env) {
    let result
    try {
      result = await runScheduled(event, env, githubApp)
    } catch {
      // No request headers, API response, database error, or user text in the event log.
      throw Error('反馈维护失败，请核对清理、通知配置和待发队列')
    }
    if (result === 'review') throw Error('反馈工单待人工核对，不自动重建')
  },
}
