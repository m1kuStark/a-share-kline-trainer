import type { DatabaseSync } from 'node:sqlite'
import { assertNoActiveTraining } from './history-report.js'
import { HttpError } from './http-error.js'

type Folder = { id: number; name: string; trainingIds: number[] }
type Action =
  | { action: 'create'; name: string }
  | { action: 'rename'; folderId: number; name: string }
  | { action: 'delete'; folderId: number }
  | { action: 'add' | 'remove'; folderId: number; trainingId: number }

function positiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function parseAction(body: unknown): Action {
  const invalid = new HttpError(400, '历史收藏操作或参数无效', 'INVALID_INPUT')
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid
  const { action, folderId, trainingId, name } = body as Record<string, unknown>
  const size = Object.keys(body).length
  if (action === 'create' || action === 'rename') {
    if (typeof name !== 'string' || !name.trim() || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) {
      throw new HttpError(400, '收藏夹名称须为 1~80 个字符，不能包含控制字符', 'INVALID_INPUT')
    }
    if (action === 'create' && size === 2) return { action, name: name.trim() }
    if (action === 'rename' && size === 3 && positiveId(folderId)) return { action, folderId, name: name.trim() }
  }
  if (!positiveId(folderId)) throw invalid
  if (action === 'delete' && size === 2) return { action, folderId }
  if ((action === 'add' || action === 'remove') && size === 3 && positiveId(trainingId)) {
    return { action, folderId, trainingId }
  }
  throw invalid
}

/** 一次读取所有分组与已结算局的 ID，不依赖当前历史页，也不读取行情。 */
export function historyCollections(database: DatabaseSync): { folders: Folder[] } {
  const rows = database.prepare(`
    SELECT f.id, f.name, t.id AS trainingId
    FROM history_folders f
    LEFT JOIN history_folder_items i ON i.folder_id = f.id
    LEFT JOIN trainings t ON t.id = i.training_id AND t.status = 'settled'
    ORDER BY f.id, i.training_id
  `).iterate() as Iterable<{ id: number; name: string; trainingId: number | null }>
  const folders: Folder[] = []
  for (const { id, name, trainingId } of rows) {
    let folder = folders.at(-1)
    if (folder?.id !== id) {
      folder = { id, name, trainingIds: [] }
      folders.push(folder)
    }
    if (trainingId !== null) folder.trainingIds.push(trainingId)
  }
  return { folders }
}

function apply(database: DatabaseSync, input: Action): void {
  if (input.action !== 'create' && !database.prepare('SELECT 1 FROM history_folders WHERE id = ?').get(input.folderId)) {
    throw new HttpError(404, '历史收藏夹不存在', 'HISTORY_FOLDER_NOT_FOUND')
  }
  if (input.action === 'create' || input.action === 'rename') {
    const existing = database.prepare('SELECT id FROM history_folders WHERE name = ?').get(input.name)
    if (existing && (input.action === 'create' || existing.id !== input.folderId)) {
      throw new HttpError(409, '已有同名历史收藏夹', 'HISTORY_FOLDER_DUPLICATE')
    }
    if (input.action === 'create') {
      database.prepare('INSERT INTO history_folders (name) VALUES (?)').run(input.name)
    } else {
      database.prepare('UPDATE history_folders SET name = ? WHERE id = ?').run(input.name, input.folderId)
    }
    return
  }
  if (input.action === 'delete') {
    database.prepare('DELETE FROM history_folder_items WHERE folder_id = ?').run(input.folderId)
    database.prepare('DELETE FROM history_folders WHERE id = ?').run(input.folderId)
    return
  }
  const { folderId, trainingId } = input
  const training = database.prepare('SELECT status FROM trainings WHERE id = ?').get(trainingId)
  if (!training) throw new HttpError(404, '训练不存在', 'HISTORY_NOT_FOUND')
  if (training.status !== 'settled') throw new HttpError(409, '只能收藏已结算的训练', 'HISTORY_NOT_SETTLED')
  if (input.action === 'add') {
    database.prepare(`INSERT INTO history_folder_items (folder_id, training_id) VALUES (?, ?)
      ON CONFLICT(folder_id, training_id) DO NOTHING`).run(folderId, trainingId)
  } else {
    const result = database.prepare('DELETE FROM history_folder_items WHERE folder_id = ? AND training_id = ?')
      .run(folderId, trainingId)
    if (!result.changes) throw new HttpError(404, '此训练不在该收藏夹中', 'HISTORY_COLLECTION_NOT_FOUND')
  }
}

export function updateHistoryCollections(database: DatabaseSync, body: unknown): { folders: Folder[] } {
  database.exec('BEGIN IMMEDIATE')
  try {
    assertNoActiveTraining(database)
    apply(database, parseAction(body))
    const result = historyCollections(database)
    database.exec('COMMIT')
    return result
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}
