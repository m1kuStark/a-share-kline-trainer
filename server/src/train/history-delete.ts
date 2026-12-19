import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from './engine.js'

export const HISTORY_DELETE_MAX_IDS = 100

function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ')
}

/** Parse the bounded id list used by the history batch-delete endpoint. */
export function parseHistoryDeleteIds(raw: unknown): number[] {
  const ids = (raw as { ids?: unknown } | undefined)?.ids
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > HISTORY_DELETE_MAX_IDS) {
    throw new HttpError(400, `ids 必须是 1~${HISTORY_DELETE_MAX_IDS} 个训练 ID 的数组`, 'INVALID_INPUT')
  }
  // 不强转 JSON 值：Number(true) 和 Number([1]) 都会误删 1 号训练。
  if (ids.some(value => !Number.isSafeInteger(value) || value < 1)) {
    throw new HttpError(400, 'ids 必须全部是正整数', 'INVALID_INPUT')
  }
  if (new Set(ids).size !== ids.length) {
    throw new HttpError(400, 'ids 不能包含重复训练 ID', 'INVALID_INPUT')
  }
  return ids
}

/**
 * Delete settled training facts as one transaction. All rows are validated
 * before the first DELETE so a batch can never partially remove history.
 */
export function deleteSettledTrainings(database: DatabaseSync, ids: readonly number[]): number[] {
  if (ids.length < 1 || ids.length > HISTORY_DELETE_MAX_IDS) {
    throw new HttpError(400, `ids 必须是 1~${HISTORY_DELETE_MAX_IDS} 个训练 ID 的数组`, 'INVALID_INPUT')
  }
  const unique = [...new Set(ids)]
  if (unique.length !== ids.length || unique.some(id => !Number.isSafeInteger(id) || id < 1)) {
    throw new HttpError(400, 'ids 必须是互不重复的正整数', 'INVALID_INPUT')
  }
  const marks = placeholders(unique.length)
  database.exec('BEGIN IMMEDIATE')
  try {
    const rows = database.prepare(`SELECT id, status FROM trainings WHERE id IN (${marks})`).all(...unique)
    const found = new Set(rows.map(row => row.id))
    const missing = unique.find(id => !found.has(id))
    if (missing !== undefined) {
      throw new HttpError(404, `训练 ${missing} 不存在`, 'HISTORY_NOT_FOUND')
    }
    const unsettled = rows.find(row => row.status !== 'settled')
    if (unsettled) {
      throw new HttpError(409, `训练 ${unsettled.id} 尚未结算，不能删除历史记录`, 'HISTORY_NOT_SETTLED')
    }

    // 兼容未启用外键的旧连接；只移除对应关联，保留空收藏夹。
    for (const table of ['history_folder_items', 'drawings', 'trades', 'trade_notes', 'orders', 'equity_curve', 'position_events']) {
      database.prepare(`DELETE FROM ${table} WHERE training_id IN (${marks})`).run(...unique)
    }
    database.prepare(`DELETE FROM trainings WHERE id IN (${marks})`).run(...unique)
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
  return [...unique]
}
