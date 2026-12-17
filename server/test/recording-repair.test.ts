import { describe, expect, it } from 'vitest'
import { replayFactsFixture } from './replay-facts-ac.fixture'
import { compactRecording } from '../../web/src/recording/compactCodec'
import { validateCompactRecording } from '../../web/src/recording/compactValidation'
import { repairRecording } from '../../web/src/recording/repair'
import type { CompactRecordingFile } from '../../web/src/recording/compactTypes'

// V14-ABANDON-FIX-01（P1-2）：坏录像修复。现场坏件＝随机训练结束时把「真实日元信息」拼进
// 仍在平移空间的旧快照，末尾检查点的成交/行情日期比训练截止日晚 700 天，导出必报
// 「成交事实晚于当前检查点」。修复口径只裁掉这类末尾检查点，不放宽校验。

/** 用真实日 meta 替换末尾检查点，成交与行情仍留在平移日（+700 天），构造 P0 现场 */
function withMixedTail(source: CompactRecordingFile): CompactRecordingFile {
  const file = structuredClone(source)
  const tail = file.checkpoints.at(-1)!
  const meta = file.resources.trainingMeta.find(row => row.id === tail.training!.metaRef)!
  const account = file.resources.accounts.find(row => row.id === tail.training!.accountRef)!
  file.resources.trainingMeta.push({
    id: 'meta-real-date',
    value: { ...meta.value, currentDate: '2022-12-28', status: 'abandoned', settleDate: '2022-12-28', earlySettle: false },
  })
  file.resources.accounts.push({ id: 'account-real-date', value: { ...account.value } })
  file.checkpoints.push({
    id: 'cp-mixed-tail',
    afterSeq: file.events.length,
    segmentId: tail.segmentId,
    capturedAt: '2022-12-28T09:00:00Z',
    ui: tail.ui,
    contextRef: null,
    training: { metaRef: 'meta-real-date', accountRef: 'account-real-date', tradeRefs: [...tail.training!.tradeRefs] },
    chart: tail.chart,
  })
  // 事件指向这条检查点：裁剪后必须把悬空引用清掉，否则校验会报「引用了不存在的检查点」
  const last = file.events.at(-1)!
  ;(last as { checkpointId?: string }).checkpointId = 'cp-mixed-tail'
  return file
}

describe('repairRecording：坐标系冲突的末尾检查点', () => {
  it('混合坐标系的末尾检查点导出必被拒，修复后只裁这一条并通过 v2 校验', () => {
    const healthy = compactRecording(replayFactsFixture())
    expect(() => validateCompactRecording(healthy)).not.toThrow()
    const broken = withMixedTail(healthy)
    expect(() => validateCompactRecording(broken)).toThrow(/成交事实晚于|行情版本asOf/)

    const report = repairRecording(broken, new Date('2026-12-09T00:00:00Z'))
    expect(report.repaired).toBe(true)
    expect(report.file).not.toBeNull()
    expect(report.droppedIds).toEqual(['cp-mixed-tail'])
    expect(report.droppedIndexes).toEqual([broken.checkpoints.length - 1])
    expect(report.clearedEventRefs).toBe(1)
    expect(report.remaining).toEqual([])

    const repaired = report.file!
    // 其余检查点与资源原样保留：只丢末尾那一条
    expect(repaired.checkpoints.map(checkpoint => checkpoint.id)).toEqual(
      broken.checkpoints.slice(0, -1).map(checkpoint => checkpoint.id),
    )
    expect(repaired.events).toHaveLength(broken.events.length)
    expect('checkpointId' in repaired.events.at(-1)!).toBe(false)
    expect(repaired.resources.trades).toHaveLength(healthy.resources.trades.length)
    // 产物必须能通过导出同一套校验，并带 repaired 标记
    expect(() => validateCompactRecording(repaired)).not.toThrow()
    expect((repaired as { repaired?: { droppedCheckpointIds: string[] } }).repaired?.droppedCheckpointIds)
      .toEqual(['cp-mixed-tail'])
    // 原文件不被就地改写（库内原件保持原样，修复只在导出产物上发生）
    expect(broken.checkpoints).toHaveLength(healthy.checkpoints.length + 1)
  })

  it('健康的录像不裁剪，原样返回并通过校验', () => {
    const healthy = compactRecording(replayFactsFixture())
    const report = repairRecording(healthy)
    expect(report.repaired).toBe(false)
    expect(report.file).toBe(healthy)
    expect(report.droppedIds).toEqual([])
    expect(report.clearedEventRefs).toBe(0)
  })

  it('非末尾检查点冲突不裁剪：宁可不修并如实报告，也不交出一个假的可用产物', () => {
    const broken = compactRecording(replayFactsFixture())
    // 首条（开盘）检查点引用未来成交：中间冲突不属「末尾坐标系」这一类
    const later = broken.checkpoints[1]!.training!.tradeRefs[1]!
    broken.checkpoints[0]!.training!.tradeRefs.push(later)
    expect(() => validateCompactRecording(broken)).toThrow(/成交事实晚于/)

    const report = repairRecording(broken)
    expect(report.repaired).toBe(false)
    expect(report.file).toBeNull()
    expect(report.remaining.join('\n')).toMatch(/成交事实晚于/)
  })
})
