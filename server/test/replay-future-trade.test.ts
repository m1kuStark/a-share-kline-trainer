import { expect, it } from 'vitest'
import { replayFactsFixture } from './replay-facts-ac.fixture'
import { compactRecording, CompactReader } from '../../web/src/recording/compactCodec'
import { validateCompactRecording } from '../../web/src/recording/compactValidation'

it('rejects future dates and known closing fills in an open checkpoint before displaying their reasons', () => {
  const file = compactRecording(replayFactsFixture())
  const open = file.checkpoints[0]!.training!, later = file.checkpoints[1]!.training!.tradeRefs[1]!
  open.tradeRefs.push(later)
  expect(() => validateCompactRecording(file)).toThrow(/成交事实晚于/)
  expect(() => new CompactReader(file).checkpointAt(0)).toThrow(/成交事实晚于/)
  const closing = file.resources.trades.find(row => row.id === later)!.value
  delete closing.tradePhase // historical recording: unknown phase is allowed when the date agrees
  expect(validateCompactRecording(file)).toBe(file)
  closing.date = '2026-01-06'
  expect(() => validateCompactRecording(file)).toThrow(/成交事实晚于/)
  expect(() => new CompactReader(file).checkpointAt(0)).toThrow(/成交事实晚于/)
})
