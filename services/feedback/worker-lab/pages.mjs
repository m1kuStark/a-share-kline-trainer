// Separate Pages entry. Preview deployments and historical deployment URLs must not accept feedback.
import relay from './relay.mjs'
import { positiveInt } from '../quota.mjs'

const revision = '__PAGES_BUILD_TAG__' // replaced by bundle.mjs; source alone stays off
export const pagesHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.pages\.dev$/
const refuse = status => Response.json({}, { status, headers: { 'cache-control': 'no-store' } })

function receivingState(env) {
  if (!/^[a-f0-9]{24}$/.test(revision)) return 'invalid'
  if (env.FEEDBACK_ENABLED === '0') return 'off'
  if (env.FEEDBACK_ENABLED !== '1' || env.FEEDBACK_RETENTION_DAYS !== '30' ||
      typeof env.DB?.prepare !== 'function' || typeof env.DB?.batch !== 'function') return 'invalid'
  try {
    positiveInt(env.FEEDBACK_PER_MINUTE, 'FEEDBACK_PER_MINUTE')
    positiveInt(env.FEEDBACK_PER_DAY, 'FEEDBACK_PER_DAY')
    return 'on'
  } catch { return 'invalid' }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (!pagesHost.test(url.hostname) || url.origin !== `https://${env.FEEDBACK_HOST}` ||
        url.pathname !== '/feedback' || url.search) return refuse(404)
    const state = receivingState(env)
    // Read-only rollout check. No DB reads, and never a success receipt.
    if (request.method === 'GET') {
      const response = refuse(state === 'on' ? 405 : 503)
      response.headers.set('x-feedback-build', revision)
      response.headers.set('x-feedback-state', state)
      return response
    }
    return state === 'on' ? relay.fetch(request, env) : refuse(503)
  },
}
