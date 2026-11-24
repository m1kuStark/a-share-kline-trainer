import type { OrderView, TrainingMeta, TrainingSnapshot } from '../api'
import type { CompactCheckpoint, CompactResources } from './compactTypes'
import { assertInteger, assertOrders, assertRecord, fail } from './validation'

/** For a decoded replay step. Legacy `orders: []` is not evidence that there were no orders. */
export function checkpointOrders(snapshot: TrainingSnapshot | null): readonly OrderView[] | null {
  return snapshot && 'ordersRecorded' in snapshot && snapshot.ordersRecorded === true ? snapshot.orders : null
}

/** References are absolute checkpoint indexes, not event seqs. Check bounds *before* lookup. */
export function resolveOrderSnapshot(checkpoints: readonly CompactCheckpoint[], index: number): OrderView[] | null {
  const training = checkpoints[index]?.training
  if (training?.orderSnapshot === undefined) return null
  if (Array.isArray(training.orderSnapshot)) return training.orderSnapshot
  const field = `checkpoints[${index}].training.orderSnapshot`
  const ref = assertRecord(training.orderSnapshot, field)
  const previous = assertInteger(ref.checkpoint, `${field}.checkpoint`)
  if (previous < 0 || previous >= index || Object.keys(ref).length !== 1) fail(field, '必须只引用更早的检查点')
  const earlier = checkpoints[previous]?.training
  if (!earlier || earlier.metaRef !== training.metaRef || !Array.isArray(earlier.orderSnapshot)) {
    fail(field, '目标必须是同一训练元数据下明确记录的订单表，不得引用缺失表或引用链')
  }
  return earlier.orderSnapshot
}

/** Validate inline tables once and backwards references in O(1). For append, the prefix was already committed. */
export function validateCheckpointOrders(checkpoints: CompactCheckpoint[], resources: Pick<CompactResources, 'trainingMeta'>, start = 0): void {
  let metas: Map<string, TrainingMeta> | undefined
  for (let i = start; i < checkpoints.length; i++) {
    const training = checkpoints[i].training
    if (!training || training.orderSnapshot === undefined) continue
    const table = resolveOrderSnapshot(checkpoints, i)!
    if (Array.isArray(training.orderSnapshot)) {
      metas ??= new Map(resources.trainingMeta.map(entry => [entry.id, entry.value]))
      const meta = metas.get(training.metaRef), field = `checkpoints[${i}].training.orderSnapshot`
      if (!meta) fail(field, '找不到订单表的训练元数据')
      assertOrders(table, meta, field)
    }
  }
}
