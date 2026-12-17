import Fastify from 'fastify'
import { safeRequest } from '../src/update/safe-http.js'
import { expect, it, vi } from 'vitest'
import { feedbackTarget, registerFeedback, releaseFeedback } from '../src/feedback.js'
import { WHATS_NEW_ENTRIES } from '../../web/src/whats-new/index'

it('正式包只提供审定的收件地址和反馈说明', () => {
  expect(releaseFeedback).toEqual({
    endpoint: 'https://kline-feedback-m1kustark.pages.dev/feedback', recipient: '训练器作者',
    retentionDays: 30, deletionContact: 'starkdu@foxmail.com',
  })
  const target = feedbackTarget(releaseFeedback)
  expect(target?.mode).toBe('online')
  for (const word of ['训练器作者', '排查问题', '中国大陆以外', '30 天', '备份', '只留编号', '删除', 'starkdu@foxmail.com']) {
    expect(target?.notice).toContain(word)
  }
  expect(target?.notice).toContain('如需删除，请附反馈编号联系 starkdu@foxmail.com。')
  expect(feedbackTarget(null)).toBeUndefined()
})

it('本版更新摘要区分直接提交与邮件退路', () => {
  const notes = WHATS_NEW_ENTRIES.find(entry => entry.version === '1.4.0')!
  expect(notes.items.filter(item => item.text.includes('反馈')).map(item => item.text)).toEqual([
    '选只小猫陪你练盘，遇到问题可在侧栏「反馈」直接提交，也可复制后发邮件',
  ])
  expect(notes.items.map(item => item.text).join('\n')).toMatch(/反馈.*直接提交.*也可.*复制.*邮件/)
})

// 只替换最外层传输，测试不能连到公网或真的创建工单。
vi.mock('../src/update/safe-http.js', () => ({ safeRequest: vi.fn() }))

it('正式转发仅向固定地址发送两字段并核对关联回执', async () => {
  const app = Fastify()
  try {
    registerFeedback(app, feedbackTarget(releaseFeedback))
    const requestId = crypto.randomUUID(), message = '合成反馈：切换图表'
    const payload = { requestId, message }, receipt = 'FB-1234567890ABCDEF'
    const send = () => app.inject({ method: 'POST', url: '/api/feedback', payload })
    const reply = (id: string) => {
      const raw = JSON.stringify({ requestId: id, receipt })
      const bytes = Buffer.from(raw)
      vi.mocked(safeRequest).mockResolvedValueOnce({
        status: 200, ok: true, headers: new Headers({ 'content-type': 'application/json' }),
        reader: () => new Response(raw).body!.getReader(), discard: vi.fn(),
        text: async () => raw, buffer: async () => bytes,
      })
    }
    reply(requestId)
    const ok = await send()
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({ requestId, receipt })
    expect(safeRequest).toHaveBeenCalledExactlyOnceWith('https://kline-feedback-m1kustark.pages.dev/feedback', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      redirects: 'error', timeoutMs: 8000,
    })
    reply(crypto.randomUUID())
    expect((await send()).statusCode).toBe(502)
  } finally { await app.close() }
})
