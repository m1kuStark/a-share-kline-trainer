import { expect, it } from 'vitest'
import type { OrderView } from '../../web/src/api'
import { checkpointOrders } from '../../web/src/recording/checkpointOrders'
import { CompactRecorder } from '../../web/src/recording/compactRecorder'
import { MemoryCompactStorage } from '../../web/src/recording/compactStorage'
import { DailyReplaySession } from '../../web/src/recording/dailyReplay'
import { readRecordingFile, writeRecordingFile } from '../../web/src/recording/recordingFile'
import type { CheckpointInput } from '../../web/src/recording/types'
import { date, replayFactsFixture } from './replay-facts-ac.fixture'

function points(blind = false) {
  const fixture = replayFactsFixture()
  const [open, close] = fixture.checkpoints.map(({ training, chart, ui, context }): CheckpointInput => ({ training, chart, ui, context }))
  const pending: OrderView = { id: 21, trainingId: 7, side: 'buy', orderType: 'limit', triggerDirection: 'down', triggerPrice: 10, shares: 100,
    createdDate: date, createdPhase: 'open', expiresDate: null, reason: '观察次序', status: 'pending', statusReason: null, filledTradeId: null, filledDate: null, filledPhase: null }
  open!.training!.orders = [pending]
  close!.training!.orders = [{ ...pending, status: 'filled', filledTradeId: 911, filledDate: date, filledPhase: 'close' }]
  if (blind) for (const cp of [open!, close!]) Object.assign(cp.training!.training, { blind: true, currentDate: null, code: null, name: null })
  return { open: open!, close: close!, recorder: new CompactRecorder(new MemoryCompactStorage(), fixture) }
}

async function pauseAcross(recorder: CompactRecorder, open: CheckpointInput, close: CheckpointInput) {
  await recorder.start(null, open)
  await recorder.pause(open)
  expect(recorder.begin('training.advance')).toBeNull() // 正常暂停路径不会留下 advance 事件
  await recorder.resume(close)
  const file = await readRecordingFile(await writeRecordingFile(await recorder.export()))
  expect(file.events.map(e => [e.action, e.phase])).toEqual([
    ['recording.pause', 'started'], ['recording.pause', 'finished'], ['recording.resume', 'started'], ['recording.resume', 'finished'],
  ])
  expect(file.gaps).toEqual([{ afterSeq: 2, resumedAtSeq: 3 }])
  return new DailyReplaySession(file)
}

it('phase-gap: recorded pause/open and resume/close stay independently seekable on the same date', async () => {
  const { recorder, open, close } = points(), session = await pauseAcross(recorder, open, close)
  const facts = (i: number) => {
    const state = session.state(i)
    return { date: state.date, phase: state.phase, fills: state.training?.trades.map(t => [t.seq, t.reason]),
      orders: checkpointOrders(state.training)?.map(o => [o.id, o.status]), lastBar: state.dailyBars?.at(-1)?.date }
  }
  const opening = { date, phase: 'open', fills: [[1, '开盘试仓 <b>原话</b>']], orders: [[21, 'pending']], lastBar: '2026-01-03' }
  expect(facts(0)).toEqual(opening)
  expect(session.dayCount).toBe(2)
  expect(facts(1)).toEqual({ date, phase: 'close', fills: [...opening.fills, [2, '收盘触发，仅此步可见']], orders: [[21, 'filled']], lastBar: date })
  expect(facts(0)).toEqual(opening)
})

it.each(['explicit clock', 'legacy missing clock'] as const)('phase-gap: blind %s phase endpoints stay separate without deriving a date from bars or fills', async clock => {
  const { recorder, open, close } = points(true)
  if (clock === 'legacy missing clock') for (const cp of [open, close]) delete cp.training!.training.clockMode
  const session = await pauseAcross(recorder, open, close)
  expect([0, 1, 0].map(i => [session.state(i).phase, session.day(i).date, session.state(i).date])).toEqual([
    ['open', null, 'T+0'], ['close', null, 'T+1'], ['open', null, 'T+0'],
  ])
})

it.each(['open', 'close', 'both'] as const)('phase-gap: missing legacy %s phase does not manufacture a step', async missing => {
  const { recorder, open, close } = points()
  if (missing !== 'close') delete open.training!.training.currentPhase
  if (missing !== 'open') delete close.training!.training.currentPhase
  const session = await pauseAcross(recorder, open, close)
  expect(session.dayCount).toBe(1)
  expect(session.state(0).phase).toBe(missing === 'open' ? 'close' : null)
})

it('phase-gap: an explicit advance with a delayed closing checkpoint is one advance, not two', async () => {
  const { recorder, open, close } = points()
  await recorder.start(null, open)
  recorder.finish(recorder.begin('training.advance')!, 'accepted', { settled: false })
  recorder.capture({ ...open, training: null, chart: null })
  recorder.finish(recorder.begin('chart.load')!, 'accepted', undefined, close)
  const file = await recorder.export()
  expect(file.gaps).toHaveLength(0)
  const session = new DailyReplaySession(file)
  expect(session.index.days.map(d => d.firstSeq)).toEqual([0, 2])
  expect([0, 1, 0].map(i => session.state(i).phase)).toEqual(['open', 'close', 'open'])
})

it('phase-gap: observing close later without a gap or an advance is not proof of a missing step', async () => {
  const { recorder, open, close } = points()
  await recorder.start(null, open)
  recorder.finish(recorder.begin('chart.load')!, 'accepted', undefined, close)
  const session = new DailyReplaySession(await recorder.export())
  expect(session.dayCount).toBe(1)
  expect(session.state(0).phase).toBe('close')
})

it('phase-gap: resume still open, then a later closing capture must not be attributed to the gap', async () => {
  const { recorder, open, close } = points()
  await recorder.start(null, open)
  await recorder.pause(open)
  await recorder.resume(open)
  recorder.finish(recorder.begin('chart.load')!, 'accepted', undefined, close)
  const session = new DailyReplaySession(await recorder.export())
  expect(session.index.days.map(d => d.firstSeq)).toEqual([0])
  expect(session.state(0).phase).toBe('close')
})
