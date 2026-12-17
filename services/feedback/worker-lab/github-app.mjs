// Minimal GitHub App transport for the scheduled Worker. No redirects, caching or automatic retries.
import { sign } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { positiveInt } from '../quota.mjs'

const origin = 'https://api.github.com'
const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url')

function appJwt(appId, key) {
  const now = Math.floor(Date.now() / 1000)
  const header = encode({ alg: 'RS256', typ: 'JWT' })
  const payload = encode({ iat: now - 60, exp: now + 300, iss: appId })
  const input = `${header}.${payload}`
  return `${input}.${sign('RSA-SHA256', Buffer.from(input), key).toString('base64url')}`
}

async function request(path, authorization, body) {
  const response = await fetch(origin + path, {
    method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000),
    headers: {
      Accept: 'application/vnd.github+json', Authorization: `Bearer ${authorization}`,
      'User-Agent': 'trainer-feedback', 'X-GitHub-Api-Version': '2026-03-10',
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: JSON.stringify(body),
  })
  if (response.status !== (body ? 201 : 200)) {
    await response.body?.cancel()
    throw Error('GitHub 未确认请求')
  }
  return response.json()
}

function issuesOnly(permissions) {
  return permissions?.issues === 'write' && Object.entries(permissions).every(([name, level]) =>
    name === 'issues' || (name === 'metadata' && level === 'read'))
}

export async function githubApp(env, { owner, repo }) {
  const appId = positiveInt(env.FEEDBACK_APP_ID, 'FEEDBACK_APP_ID')
  const repoId = positiveInt(env.FEEDBACK_REPOSITORY_ID, 'FEEDBACK_REPOSITORY_ID')
  const jwt = appJwt(appId, env.FEEDBACK_APP_PRIVATE_KEY)
  const path = `/repos/${owner}/${repo}`
  const installation = await request(`${path}/installation`, jwt)
  if (installation.app_id !== appId || installation.account?.login !== owner || installation.suspended_at ||
      installation.repository_selection !== 'selected' || !issuesOnly(installation.permissions)) {
    throw Error('请核对应用的安装范围与权限')
  }
  const id = positiveInt(installation.id, 'installation id')
  const grant = await request(`/app/installations/${id}/access_tokens`, jwt, {
    repository_ids: [repoId], permissions: { issues: 'write' },
  })
  if (!grant.token || !issuesOnly(grant.permissions) || grant.repository_selection !== 'selected' ||
      grant.repositories?.length !== 1 || grant.repositories[0].id !== repoId) {
    throw Error('仓库授权与配置不符')
  }

  // verifyRepo also checks the full name, private flag, archive state and Issues switch before claim.
  async function get() {
    const data = await request(path, grant.token)
    if (data.id !== repoId || data.visibility !== 'private' || data.disabled !== false) throw Error('目标仓库不可用')
    return { data }
  }
  async function create({ title, body }) {
    const data = await request(`${path}/issues`, grant.token, { title, body })
    if (data.pull_request || data.title !== title || data.repository_url !== origin + path) {
      throw Error('工单结果需核对')
    }
    return { data }
  }
  return { rest: { repos: { get }, issues: { create } } }
}
