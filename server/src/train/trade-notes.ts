import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from './engine.js'

const MAX_NOTE_LENGTH = 4000

function requireTraining(database: DatabaseSync, trainingId: number): void {
  if (!Number.isSafeInteger(trainingId) || trainingId < 1) {
    throw new HttpError(400, 'training id and trade sequence must be positive integers')
  }
  if (!database.prepare('SELECT id FROM trainings WHERE id = ?').get(trainingId)) throw new HttpError(404, 'Training not found')
}

// Only presence crosses the API boundary. JS trim, unlike SQLite's default TRIM,
// also treats tabs, newlines and ideographic spaces as empty (same as the editor).
export function readTradeNoteSeqs(database: DatabaseSync, trainingId: number): { seqs: number[] } {
  requireTraining(database, trainingId)
  const rows = database.prepare(`
    SELECT trade_seq, note FROM trade_notes
    WHERE training_id = ? AND note <> '' ORDER BY trade_seq
  `).iterate(trainingId)
  const seqs: number[] = []
  for (const row of rows) {
    if (typeof row.note === 'string' && row.note.trim()) seqs.push(Number(row.trade_seq))
  }
  return { seqs }
}

function requireTrade(database: DatabaseSync, trainingId: number, seq: number): void {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new HttpError(400, 'training id and trade sequence must be positive integers')
  requireTraining(database, trainingId)
  if (!database.prepare('SELECT id FROM trades WHERE training_id = ? AND seq = ?').get(trainingId, seq)) throw new HttpError(404, 'Trade not found')
}

export function readTradeNote(database: DatabaseSync, trainingId: number, seq: number): { note: string; updatedAt: string | null } {
  requireTrade(database, trainingId, seq)
  const row = database.prepare('SELECT note, updated_at FROM trade_notes WHERE training_id = ? AND trade_seq = ?').get(trainingId, seq) as { note?: string; updated_at?: string } | undefined
  return { note: row?.note ?? '', updatedAt: row?.updated_at ?? null }
}

export function writeTradeNote(database: DatabaseSync, trainingId: number, seq: number, value: unknown): { note: string; updatedAt: string } {
  requireTrade(database, trainingId, seq)
  if (typeof value !== 'string' || value.length > MAX_NOTE_LENGTH) throw new HttpError(400, `note must be text of at most ${MAX_NOTE_LENGTH} characters`)
  const updatedAt = new Date().toISOString()
  database.prepare(`
    INSERT INTO trade_notes (training_id, trade_seq, note, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(training_id, trade_seq) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at
  `).run(trainingId, seq, value, updatedAt)
  return { note: value, updatedAt }
}
