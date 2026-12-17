// V14-ABANDON-FIX-01（P1-2）坏录像修复：web/src/recording/repair.ts
// 只处理一类已知坏件：随机训练结束态把「真实日元信息」拼进仍在平移空间的旧快照，使末尾
// 检查点自相矛盾（导出报 checkpoints[n].training.tradeRefs[m] 成交事实晚于当前检查点，
// 或行情版本 asOf 晚于检查点截止）。
// 修复口径：从末尾起只丢弃「坐标系冲突」的连续检查点，清掉指向它们的 events[].checkpointId，
// 其余检查点与资源原样保留，并在产物上打 repaired 标记。校验口径不放宽——删的是坏数据，
// 不是把校验改松；修完仍不合规就如实报告，绝不给出一个看起来能导入的假文件。
import { validateCompactRecording } from './compactValidation'
import type { CompactCheckpoint, CompactRecordingFile, CompactResources } from './compactTypes'
import type { TradeView, TrainingMeta } from '../api'

/** 修复标记：随导出的录像一起走，说明这份产物被裁剪过 */
export interface RecordingRepairMarker {
  at: string
  droppedCheckpoints: number
  droppedCheckpointIds: string[]
  clearedEventRefs: number
}

export type RepairedRecordingFile = CompactRecordingFile & { repaired: RecordingRepairMarker }

export interface RecordingRepairReport {
  /** 是否发生了裁剪 */
  repaired: boolean
  /** 产物：无需修复时为原文件，不可自动修复时为 null */
  file: CompactRecordingFile | null
  droppedIndexes: number[]
  droppedIds: string[]
  clearedEventRefs: number
  /** 未能自动修好的冲突（非末尾检查点，或裁剪后仍不合规的原因） */
  remaining: string[]
}

/** 与 compactValidation.deriveCutoff 同口径：currentDate 优先，非盲无 currentDate 用 startDate */
function cutoffOf(meta: TrainingMeta): string | null {
  if (meta.currentDate !== null) return meta.currentDate
  return meta.blind ? null : meta.startDate
}

type SeriesRow = CompactResources['series'][number]

/**
 * 单个检查点的坐标系冲突（与导出校验同口径，只报第一处）：
 * 成交事实晚于检查点、或检查点引用的行情版本晚于检查点截止。
 */
function conflictOf(
  checkpoint: CompactCheckpoint,
  metas: Map<string, TrainingMeta>,
  trades: Map<string, TradeView>,
  series: Map<string, SeriesRow>,
): string | null {
  if (checkpoint.training === null) return null
  const field = `checkpoints[${checkpoint.id}]`
  const meta = metas.get(checkpoint.training.metaRef)
  if (!meta) return `${field}.training.metaRef 引用的训练元信息 ${checkpoint.training.metaRef} 不存在`
  const cutoff = cutoffOf(meta)
  for (const ref of checkpoint.training.tradeRefs) {
    const trade = trades.get(ref)
    if (!trade) return `${field}.training.tradeRefs 引用的成交视图 ${ref} 不存在`
    if (cutoff === null) continue
    if (trade.date > cutoff) return `${field}.training.tradeRefs 成交事实晚于当前检查点（${trade.date} > ${cutoff}）`
    if (trade.date === cutoff && meta.currentPhase === 'open' && trade.tradePhase === 'close') {
      return `${field}.training.tradeRefs 收盘成交出现在开盘检查点（${trade.date}）`
    }
  }
  if (checkpoint.chart === null) return null
  const version = series.get(checkpoint.chart.seriesRef)
  if (!version) return `${field}.chart.seriesRef 引用的行情版本 ${checkpoint.chart.seriesRef} 不存在`
  if (cutoff === null) return null
  if (version.asOf === null) return `${field}.chart.seriesRef 已知截止（${cutoff}）却引用 asOf=null 的行情版本`
  if (version.asOf > cutoff) return `${field}.chart.seriesRef 行情版本 asOf（${version.asOf}）晚于检查点截止（${cutoff}）`
  return null
}

/**
 * 修复一份录像：只截掉末尾连续冲突的检查点。
 * 中间检查点冲突不丢——丢掉它会改变后续检查点的历史上下文，宁可不修并如实报告。
 */
export function repairRecording(file: CompactRecordingFile, now: Date = new Date()): RecordingRepairReport {
  const metas = new Map(file.resources.trainingMeta.map(row => [row.id, row.value]))
  const trades = new Map(file.resources.trades.map(row => [row.id, row.value]))
  const series = new Map<string, SeriesRow>(file.resources.series.map(row => [row.id, row]))
  const conflicts = file.checkpoints.map(checkpoint => conflictOf(checkpoint, metas, trades, series))
  // 末尾连续冲突段：从后往前剥，遇到第一个正常检查点就停
  let cut = file.checkpoints.length
  while (cut > 0 && conflicts[cut - 1] !== null) cut -= 1
  const remaining = conflicts.slice(0, cut).filter((reason): reason is string => reason !== null)
  if (cut === file.checkpoints.length) {
    // 没有可裁剪的坐标冲突：只有在整份文件本来就能通过导出校验时才算「无需修复」；
    // 否则如实报不可修，绝不给一个看起来能导入的假产物。
    try {
      validateCompactRecording(file)
      return { repaired: false, file, droppedIndexes: [], droppedIds: [], clearedEventRefs: 0, remaining }
    } catch (error) {
      return {
        repaired: false,
        file: null,
        droppedIndexes: [],
        droppedIds: [],
        clearedEventRefs: 0,
        remaining: [...remaining, error instanceof Error ? error.message : String(error)],
      }
    }
  }
  const dropped = file.checkpoints.slice(cut)
  const droppedIndexes = dropped.map((_checkpoint, offset) => cut + offset)
  const droppedIds = dropped.map(checkpoint => checkpoint.id)
  const droppedSet = new Set(droppedIds)
  let clearedEventRefs = 0
  const events = file.events.map(event => {
    const reference = (event as { checkpointId?: unknown }).checkpointId
    if (typeof reference !== 'string' || !droppedSet.has(reference)) return event
    clearedEventRefs += 1
    const { checkpointId: _dropped, ...rest } = event as typeof event & { checkpointId?: string }
    return rest as typeof event
  })
  const candidate: RepairedRecordingFile = {
    ...file,
    events,
    checkpoints: file.checkpoints.slice(0, cut),
    repaired: { at: now.toISOString(), droppedCheckpoints: dropped.length, droppedCheckpointIds: droppedIds, clearedEventRefs },
  }
  try {
    validateCompactRecording(candidate)
  } catch (error) {
    // 裁剪后仍不合规：说明坏的不止末尾坐标系，如实报告而不是交出一个假产物。
    return {
      repaired: false,
      file: null,
      droppedIndexes,
      droppedIds,
      clearedEventRefs,
      remaining: [...remaining, error instanceof Error ? error.message : String(error)],
    }
  }
  return { repaired: true, file: candidate, droppedIndexes, droppedIds, clearedEventRefs, remaining }
}
