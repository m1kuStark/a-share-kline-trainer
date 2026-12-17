import { expect, it } from 'vitest'
import { feedbackTarget, releaseFeedback } from '../../server/src/feedback.js'

it('正式反馈仅使用随包确认的地址和告知', () => {
  const config = { endpoint: 'https://reports.example.org/feedback', recipient: '示例工作室', retentionDays: 14, deletionContact: 'contact@example.org' }
  const target = feedbackTarget(config)
  expect(target).toMatchObject({ mode: 'online', endpoint: config.endpoint })
  for (const text of ['示例工作室', '14 天', 'contact@example.org', '排查问题']) expect(target?.notice).toContain(text)
  expect(feedbackTarget(null)).toBeUndefined()
  expect(feedbackTarget(releaseFeedback)?.mode ?? 'off').toBe(releaseFeedback ? 'online' : 'off')
  for (const endpoint of ['!invalid', 'http://example.org/', 'https://example.org/a?x=5', 'https://name@example.org/', 'https://dev.app.tcloudbase.com/report']) {
    expect(feedbackTarget({ ...config, endpoint })).toBeUndefined()
  }
  for (const bad of [{ recipient: ' ' }, { deletionContact: '' }, { retentionDays: 0 }, { retentionDays: 2.5 }]) {
    expect(feedbackTarget({ ...config, ...bad })).toBeUndefined()
  }
})
