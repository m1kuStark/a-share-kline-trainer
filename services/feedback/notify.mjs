// 独立运维任务，不在提交链路内。仅注入获准仓库的 GitHub App 客户端；不读取反馈正文。
export function requireReceipt(receipt) {
  if (!/^FB-[0-9A-F]{16}$/.test(receipt)) throw Error('反馈编号不正确')
}

export async function verifyRepo(github, { owner, repo }) {
  const { data } = await github.rest.repos.get({ owner, repo })
  if (data.private !== true || data.archived !== false || data.has_issues !== true || data.full_name !== owner + '/' + repo) {
    throw new Error('须指定已启用 Issues 的私有反馈仓')
  }
}

export async function notifyOne(one, github, { owner, repo }) {
  await verifyRepo(github, { owner, repo })
  // 先锁定一条为待核对。即使进程退出、响应丢失也不会盲目重建。
  const row = await one(
    "UPDATE feedback_inbox SET delivery='review' WHERE delivery='pending' AND receipt=(" +
    "SELECT receipt FROM feedback_inbox WHERE delivery='pending' ORDER BY created_at, receipt LIMIT 1) RETURNING receipt",
  )
  if (!row) return 'empty'
  try {
    requireReceipt(row.receipt)
    const result = await github.rest.issues.create({
      owner, repo, title: '训练器反馈 ' + row.receipt, body: '请在反馈收件箱按编号查看。',
    })
    const number = result.data.number
    if (!Number.isSafeInteger(number) || number <= 0) return 'review'
    const saved = await one(
      "UPDATE feedback_inbox SET delivery='sent', issue_no=$1 WHERE receipt=$2 AND delivery='review' RETURNING receipt",
      [number, row.receipt],
    )
    return saved ? 'sent' : 'review'
  } catch { return 'review' }
}
