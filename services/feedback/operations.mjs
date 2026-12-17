// 仅供维护端调用，不注册为 HTTP 路由；所有操作参数均来自已审批配置，不取自请求。
import { verifyRepo, requireReceipt } from './notify.mjs'
import { deliverPending, destination } from './jobs.mjs'
import { positiveInt } from './quota.mjs'
export { purgeExpired } from './jobs.mjs'

async function installation(env) {
  const appId = positiveInt(env.FEEDBACK_APP_ID, 'FEEDBACK_APP_ID')
  const installationId = positiveInt(env.FEEDBACK_INSTALLATION_ID, 'FEEDBACK_INSTALLATION_ID')
  if (!env.FEEDBACK_APP_PRIVATE_KEY) throw Error('未配置反馈应用授权')
  const { Octokit } = await import('@octokit/rest')
  const { createAppAuth } = await import('@octokit/auth-app')
  return new Octokit({ authStrategy: createAppAuth,
    auth: { appId, installationId, privateKey: env.FEEDBACK_APP_PRIVATE_KEY },
    request: { timeout: 8000, redirect: 'error' },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  })
}

export async function deliver(one, env, client = installation) {
  return deliverPending(one, env, client)
}

// 未确认的工单必须先由维护者在私有仓核实。这里只接受已存在、编号相符的 Issue，不创建新单。
export async function reconcile(one, env, receipt, issueNumber, client = installation) {
  requireReceipt(receipt)
  if (env.FEEDBACK_NOTIFY !== '1') return 'off'
  const issue_number = positiveInt(issueNumber, 'issue number')
  const dest = destination(env)
  const github = await client(env)
  await verifyRepo(github, dest)
  const { data } = await github.rest.issues.get({ ...dest, issue_number })
  if (data.pull_request || data.number !== issue_number || data.title !== `训练器反馈 ${receipt}`) throw Error('工单与反馈编号不一致')
  const saved = await one("UPDATE feedback_inbox SET issue_no=$1, delivery='sent' WHERE receipt=$2 AND delivery='review' RETURNING receipt", [issue_number, receipt])
  return saved ? 'sent' : 'unchanged'
}

/** 仅供已确认删除申请的管理员在私有维护环境执行，不提供匿名查询或删除。 */
export async function erase(one, receipt) {
  requireReceipt(receipt)
  return !!await one('DELETE FROM feedback_inbox WHERE receipt=$1 RETURNING receipt', [receipt])
}
