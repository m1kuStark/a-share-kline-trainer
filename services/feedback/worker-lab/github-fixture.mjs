import { generateKeyPairSync, randomUUID } from 'node:crypto'

// No account, persistent key, or GitHub connection. workerd's only egress is this test handler.
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const config = {
  FEEDBACK_NOTIFY: '1', FEEDBACK_REPOSITORY_ID: '803', FEEDBACK_APP_ID: '27',
  FEEDBACK_APP_PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs1' }),
}
const repo = { id: 803, full_name: 'fixture/inbox', private: true, visibility: 'private', disabled: false, archived: false, has_issues: true }
const permissions = { issues: 'write', metadata: 'read' }
const installed = { id: 71, app_id: 27, account: { login: 'fixture' }, repository_selection: 'selected', suspended_at: null, permissions }
const grant = { token: 'test-installation', permissions, repositories: [repo], repository_selection: 'selected' }
const base = 'https://api.github.com/repos/fixture/inbox'
const paths = [`GET ${base}/installation`, 'POST https://api.github.com/app/installations/71/access_tokens', `GET ${base}`, `POST ${base}/issues`]
const payload = () => ({ requestId: randomUUID(), message: '仅应保存在 D1 的虚构描述，不能发到 GitHub。' })
const issue = receipt => ({ title: `训练器反馈 ${receipt}`, body: '请在反馈收件箱按编号查看。' })

function github() {
  const calls = []
  const api = {
    calls, change: null,
    async outbound(request) {
      const route = `${request.method} ${request.url}`
      const body = request.method === 'POST' ? await request.json() : null
      calls.push({ route, headers: request.headers, body })
      const step = paths.indexOf(route)
      if (step < 0) return new Response(null, { status: 404 })
      const created = { ...body, repository_url: base, number: 52 }
      const response = [installed, grant, repo, created][step]
      return api.change?.(step, response) ?? Response.json(response, { status: step % 2 ? 201 : 200 })
    },
  }
  return api
}

export { publicKey, config, repo, permissions, base, paths, payload, issue, github }
