import { expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

it('转交只含编号，状态不明须核对且不重发', async () => {
  const { localInbox } = await import('../../services/feedback/local.mjs')
  const { deliver, reconcile, erase } = await import('../../services/feedback/operations.mjs')
  const box = localInbox(':memory:')
  const cfg = { FEEDBACK_NOTIFY: '1', FEEDBACK_REPOSITORY: 'example/team' }
  const repo = { private: true, archived: false, has_issues: true, full_name: cfg.FEEDBACK_REPOSITORY }
  const get = vi.fn(async () => ({ data: repo }))
  const create = vi.fn().mockRejectedValueOnce(Error('lost')).mockResolvedValue({ data: { number: 31 } })
  const github = { rest: { repos: { get }, issues: { create, get: vi.fn() } } }
  const client = vi.fn(async () => github)
  const submit = async () => JSON.parse((await box.handle({ httpMethod: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: randomUUID(), message: '这是仅供收件箱的测试正文。' }) })).body).receipt
  try {
    const receipt = await submit()
    expect(await deliver(box.one, {}, client)).toBe('off')
    expect(client).not.toHaveBeenCalled()
    await expect(deliver(box.one, { ...cfg, FEEDBACK_REPOSITORY: 'bad' }, client)).rejects.toThrow()
    expect(await deliver(box.one, cfg, client)).toBe('review')
    expect(await deliver(box.one, cfg, client)).toBe('empty')
    expect(create).toHaveBeenCalledExactlyOnceWith({ owner: 'example', repo: 'team', title: `训练器反馈 ${receipt}`, body: '请在反馈收件箱按编号查看。' })
    const issue = { number: 23, title: '错误编号' }
    github.rest.issues.get.mockResolvedValue({ data: issue })
    await expect(reconcile(box.one, cfg, receipt, 23, client)).rejects.toThrow()
    issue.title = `训练器反馈 ${receipt}`
    expect(await reconcile(box.one, cfg, receipt, 23, client)).toBe('sent')
    expect(box.db.prepare('SELECT issue_no FROM feedback_inbox').get()?.issue_no).toBe(23)
    await expect(erase(box.one, 'bad')).rejects.toThrow()
    expect(await erase(box.one, receipt)).toBe(true)
    expect(box.db.prepare('SELECT * FROM feedback_inbox').all()).toHaveLength(0)
    await submit()
    expect(await deliver(box.one, cfg, client)).toBe('sent')
    expect(create).toHaveBeenCalledTimes(2)
  } finally { box.close() }
})

it('云端未启用时不连接数据库或 GitHub，返回可识别的停用状态', async () => {
  const { main } = await import('../../services/feedback/index.js')
  vi.stubEnv('FEEDBACK_ENABLED', '0')
  try {
    const result = await main({ httpMethod: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(result.statusCode).toBe(503)
  } finally { vi.unstubAllEnvs() }
})

it('入口限频不吞掉已确认回执，停用或无额度不落新数据', async () => {
  const { localInbox } = await import('../../services/feedback/local.mjs')
  const { createHandler } = await import('../../services/feedback/inbox.mjs')
  const { withQuota } = await import('../../services/feedback/quota.mjs')
  const box = localInbox(':memory:')
  const input = { requestId: randomUUID(), message: '这是一条合成反馈' }
  const post = (body: object) => ({ httpMethod: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const transaction = async (fn: (one: typeof box.one) => Promise<unknown>) => fn(box.one)
  try {
    const accept = createHandler(withQuota(transaction, { FEEDBACK_PER_MINUTE: '1', FEEDBACK_PER_DAY: '2' }))
    const first = await accept(post(input))
    expect(first.statusCode).toBe(200)
    expect(await accept(post(input))).toEqual(first)
    expect((await accept(post({ ...input, message: '改写' }))).statusCode).toBe(409)
    const other = { ...input, requestId: randomUUID() }
    expect((await accept(post(other))).statusCode).toBe(429)
    expect(box.db.prepare('SELECT * FROM feedback_inbox').all()).toHaveLength(1)
    expect(() => withQuota(transaction, {})).toThrow()
    box.db.prepare('UPDATE feedback_inbox SET created_at=?').run(new Date(Date.now() - 70_000).toISOString())
    expect((await accept(post(other))).statusCode).toBe(200)
    box.db.prepare('UPDATE feedback_inbox SET created_at=?').run(new Date(Date.now() - 70_000).toISOString())
    expect((await accept(post({ ...other, requestId: randomUUID() }))).statusCode).toBe(429)
  } finally { box.close() }
})

it('过期清理只删除超过已配置保存期的记录，未配置不得执行', async () => {
  const { localInbox } = await import('../../services/feedback/local.mjs')
  const { purgeExpired } = await import('../../services/feedback/operations.mjs')
  const box = localInbox(':memory:')
  try {
    const now = new Date('2026-12-01T10:00:00Z')
    for (const days of [6, 8]) await box.one('INSERT INTO feedback_inbox(request_id,receipt,message,created_at) VALUES($1,$2,$3,$4)',
      [randomUUID(), `test${days}`, '测试', new Date(now.getTime() - days * 86_400_000).toISOString()])
    await expect(purgeExpired(box.one, {}, now)).rejects.toThrow()
    expect(box.db.prepare('SELECT * FROM feedback_inbox').all()).toHaveLength(2)
    await purgeExpired(box.one, { FEEDBACK_RETENTION_DAYS: '7' }, now)
    expect(box.db.prepare('SELECT receipt FROM feedback_inbox').all()).toEqual([{ receipt: 'test6' }])
  } finally { box.close() }
})
