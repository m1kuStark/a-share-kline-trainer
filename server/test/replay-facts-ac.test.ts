import { expect, it } from 'vitest'
import { replayFactsFixture } from './replay-facts-ac.fixture'
import { compactRecording } from '../../web/src/recording/compactCodec'
import { validateCompactRecording } from '../../web/src/recording/compactValidation'
import { DailyReplaySession } from '../../web/src/recording/dailyReplay'
import type { RecordingFile } from '../../web/src/recording/types'
const replay = (file: RecordingFile) => new DailyReplaySession(validateCompactRecording(compactRecording(file)))
it('AC-A: ID-only rejected cancel keeps ID and outcome without inventing buy/limit; known terms survive', () => {
  const items = replay(replayFactsFixture()).businessItems
  expect(items).toHaveLength(4)
  expect(items[2]).toMatchObject({ label: '撤条件单 #88', outcome: 'rejected' })
  expect(items[1]!.label).toContain('卖出止损')
  expect(items[3]!.label).toMatch(/卖出止损.*200股.*@12\.34/)
})
it('AC-A: side and order type are independently optional, illegal tokens are not labels', () => {
  const file = replayFactsFixture()
  file.events[4]!.params = { orderId: 88, side: 'sell', orderType: 'surprise' }
  expect(replay(file).businessItems[2]!.label).toBe('撤条件单 #88 卖出')
  file.events[4]!.params = { orderId: 88, side: 0, orderType: 'stop' }
  expect(replay(file).businessItems[2]!.label).toBe('撤条件单 #88 止损')
})
it('AC-C: reverse completion joins the started submission by opId, not result.message or adjacent event', () => {
  const file = replayFactsFixture()
  expect(replay(file).businessItems.slice(0, 2)).toMatchObject([{ opId: 'beta', submissionReason: '乙：等待回踩' }, { opId: 'alpha', submissionReason: '甲：保护仓位' }])
  file.events[0]!.params = { reason: { untrusted: 'not a string' } }
  expect(replay(file).businessItems[1]!.submissionReason).toBeNull()
})
it('AC-C: same date, two phases; missing training in step cannot inherit phase or borrow a later trade', () => {
  const file = replayFactsFixture(), session = replay(file)
  expect([session.state(0).phase, session.state(1).phase]).toEqual(['open','close'])
  expect(session.state(0).training!.trades.map(t => t.seq)).toEqual([1])
  file.checkpoints.pop()
  const stale = replay(file).state(1)
  expect(stale.phase).toBeNull(); expect(stale.training!.trades.map(t => t.seq)).toEqual([1])
})
