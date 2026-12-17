// Shared maintenance path: neither database adapter nor notification transport is bundled here.
import { notifyOne } from './notify.mjs'
import { positiveInt } from './quota.mjs'

export function destination(env) {
  const parts = /^([a-z0-9-]+)\/([a-z0-9_.-]+)$/i.exec(env.FEEDBACK_REPOSITORY ?? '')
  if (!parts || /^\.+$/.test(parts[2])) throw Error('未批准反馈通知仓库')
  return { owner: parts[1], repo: parts[2] }
}

export async function deliverPending(one, env, client) {
  if (env.FEEDBACK_NOTIFY !== '1') return 'off'
  const repo = destination(env)
  if (!await one("SELECT receipt FROM feedback_inbox WHERE delivery='pending' LIMIT 1")) return 'empty'
  return notifyOne(one, await client(env, repo), repo)
}

export async function purgeExpired(one, env, now = new Date()) {
  const days = positiveInt(env.FEEDBACK_RETENTION_DAYS, 'FEEDBACK_RETENTION_DAYS')
  const cutoff = new Date(now.getTime() - days * 86_400_000).toISOString()
  await one('DELETE FROM feedback_inbox WHERE created_at <= $1', [cutoff])
}
