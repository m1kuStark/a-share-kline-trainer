import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

const event = (payload: unknown) => ({
  httpMethod: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(payload),
})
const payload = { requestId: randomUUID(), message: '测试：切换页面后按钮变灰。' }

it('并发和重启只收一份且同号异文拒绝', async () => {
  const { localInbox } = await import('../../services/feedback/local.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'synthetic-inbox-'))
  const file = join(dir, 'test.sqlite')
  let box = localInbox(file)
  try {
    const batch = await Promise.all(Array.from({ length: 8 }, () => box.handle(event(payload))))
    const first = JSON.parse(batch[0].body)
    expect(first).toEqual({ requestId: payload.requestId, receipt: expect.stringMatching(/^FB-[A-F0-9]{16}$/) })
    for (const response of batch) {
      expect(response.statusCode).toBe(200)
      expect(JSON.parse(response.body)).toEqual(first)
    }
    box.close()
    box = localInbox(file)
    expect(JSON.parse((await box.handle(event(payload))).body)).toEqual(first)
    const conflict = await box.handle(event({ ...payload, message: '另一条' }))
    expect(conflict.statusCode).toBe(409)
    expect(conflict.body).not.toContain('测试')
    expect(box.db.prepare('SELECT request_id, receipt, message, delivery FROM feedback_inbox').all()).toEqual([
      { request_id: payload.requestId, receipt: first.receipt, message: payload.message, delivery: 'pending' },
    ])
    const next = await box.handle(event({ ...payload, requestId: randomUUID() }))
    expect(JSON.parse(next.body).receipt).not.toBe(first.receipt)
  } finally { box.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('只收明示字段且写失败不签发回执', async () => {
  const { createHandler } = await import('../../services/feedback/inbox.mjs')
  const write = vi.fn().mockRejectedValue(new Error('hidden storage failure'))
  const handle = createHandler(write)
  for (const data of [null, [], { ...payload, formula: 'private' }, { ...payload, version: '1' },
    { ...payload, requestId: 'bad' }, ...[' ', 'x'.repeat(2001), 1, 'a\u0000b', '\ud800'].map(message => ({ ...payload, message }))]) {
    expect((await handle(event(data))).statusCode).toBe(400)
  }
  expect((await handle({ ...event(payload), body: 'x' })).statusCode).toBe(400)
  expect((await handle({ ...event(payload), headers: { 'content-type': 'text/plain' } })).statusCode).toBe(415)
  expect((await handle({ ...event(payload), body: 'x'.repeat(17000) })).statusCode).toBe(413)
  expect((await handle({ ...event(payload), httpMethod: 'GET' })).statusCode).toBe(405)
  expect(write).not.toHaveBeenCalled()
  const failed = await handle(event({ ...payload, message: '字'.repeat(2000) }))
  expect(write).toHaveBeenCalledOnce()
  expect(failed.statusCode).toBe(503)
  expect(failed.body).not.toMatch(/receipt|hidden|字/)
})

it('通知只用编号并隔离未确认的转交', async () => {
  const { localInbox } = await import('../../services/feedback/local.mjs')
  const { notifyOne } = await import('../../services/feedback/notify.mjs')
  const box = localInbox(':memory:')
  const dest = { owner: 'demo', repo: 'private-feedback' }
  const repo = { has_issues: true, archived: false, full_name: 'demo/private-feedback' }
  const get = vi.fn().mockResolvedValue({ data: { ...repo, private: false } })
  const create = vi.fn().mockRejectedValueOnce(new Error('response lost')).mockResolvedValue({ data: { number: 42 } })
  const api = { rest: { repos: { get }, issues: { create } } }
  try {
    const ticket = JSON.parse((await box.handle(event(payload))).body)
    const status = () => box.db.prepare('SELECT delivery FROM feedback_inbox WHERE receipt=?').get(ticket.receipt)?.delivery
    await expect(notifyOne(box.one, api, dest)).rejects.toThrow(/私有/)
    expect(status()).toBe('pending')
    expect(create).not.toHaveBeenCalled()
    get.mockResolvedValue({ data: { ...repo, private: true } })
    await Promise.all([notifyOne(box.one, api, dest), notifyOne(box.one, api, dest)])
    expect(create).toHaveBeenCalledOnce()
    expect(create.mock.calls[0][0]).toEqual({ ...dest, title: '训练器反馈 ' + ticket.receipt, body: '请在反馈收件箱按编号查看。' })
    expect(status()).toBe('review')
    expect((await box.handle(event(payload))).statusCode).toBe(200)
    await notifyOne(box.one, api, dest)
    expect(create).toHaveBeenCalledOnce()
    const next = JSON.parse((await box.handle(event({ ...payload, requestId: randomUUID() }))).body)
    await notifyOne(box.one, api, dest)
    expect(create).toHaveBeenCalledTimes(2)
    expect(box.db.prepare('SELECT delivery, issue_no FROM feedback_inbox WHERE receipt=?').get(next.receipt)).toEqual({ delivery: 'sent', issue_no: 42 })
  } finally { box.close() }
})
