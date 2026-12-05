import type { DatabaseSync } from 'node:sqlite'
import type { FormulaDialect, FormulaParameterDefinition, FormulaPlacement, FormulaRow } from './types.js'

export class FormulaStoreError extends Error {
  constructor(message: string, readonly statusCode = 400) {
    super(message)
    this.name = 'FormulaStoreError'
  }
}

const MAX_NAME_LENGTH = 64
const PLACEMENTS: FormulaPlacement[] = ['main', 'sub']
export const MAX_SOURCE_LENGTH = 20000
const MAX_DESCRIPTION_LENGTH = 500

export function parseFormulaDialect(value: unknown): FormulaDialect {
  if (value === undefined || value === 'trainer-legacy') return 'trainer-legacy'
  if (value === 'tdx-a-share-v1') return value
  throw new FormulaStoreError('未知公式方言：dialect 必须是 trainer-legacy 或 tdx-a-share-v1')
}

interface FormulaColumns {
  dialect?: FormulaDialect
  name: string
  description: string
  placement: FormulaPlacement
  source: string
  parameters?: FormulaParameterDefinition[]
  enabled: number
}

const SELECT_FORMULA = `SELECT id, name, description, placement, source, parameters_json,
  COALESCE(formula_dialects.dialect, 'trainer-legacy') AS dialect, enabled, builtin, created_at, updated_at
  FROM formulas LEFT JOIN formula_dialects ON formula_dialects.formula_id = formulas.id`

function writeDialect(database: DatabaseSync, id: number, dialect: FormulaDialect): void {
  if (dialect === 'trainer-legacy') database.prepare('DELETE FROM formula_dialects WHERE formula_id = ?').run(id)
  else database.prepare(`INSERT INTO formula_dialects (formula_id, dialect) VALUES (?, ?)
    ON CONFLICT(formula_id) DO UPDATE SET dialect = excluded.dialect`).run(id, dialect)
}

/** Both records become visible together even when this write is nested in a transaction. */
function writeDefinition<T>(database: DatabaseSync, write: () => T): T {
  database.exec('SAVEPOINT write_formula')
  try {
    const result = write()
    database.exec('RELEASE write_formula')
    return result
  } catch (error) {
    database.exec('ROLLBACK TO write_formula; RELEASE write_formula')
    throw error instanceof FormulaStoreError ? error : mapSqliteError(error)
  }
}

function mapRow(row: Record<string, unknown>): FormulaRow {
  return {
    id: Number(row.id),
    name: String(row.name),
    description: String(row.description ?? ''),
    placement: row.placement === 'sub' ? 'sub' : 'main',
    source: String(row.source),
    dialect: parseFormulaDialect(row.dialect),
    parameters: JSON.parse(String(row.parameters_json)) as FormulaParameterDefinition[],
    enabled: Number(row.enabled ?? 1),
    builtin: Number(row.builtin ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

export function listFormulaRows(database: DatabaseSync): FormulaRow[] {
  const rows = database.prepare(
    SELECT_FORMULA + ' ORDER BY builtin DESC, name COLLATE NOCASE',
  ).all() as unknown as Record<string, unknown>[]
  return rows.map(mapRow)
}

export function getFormulaRow(database: DatabaseSync, id: number): FormulaRow | null {
  const row = database.prepare(
    SELECT_FORMULA + ' WHERE id = ?',
  ).get(id) as unknown as Record<string, unknown> | undefined
  return row ? mapRow(row) : null
}

export function getFormulaRowByName(database: DatabaseSync, name: string): FormulaRow | null {
  const row = database.prepare(
    SELECT_FORMULA + ' WHERE name = ? COLLATE NOCASE',
  ).get(name) as unknown as Record<string, unknown> | undefined
  return row ? mapRow(row) : null
}

/** 输入校验：name 1~64 字符（中文名可保存，跨公式引用需纯英文），description 中文说明，source 非空。 */
export function parseFormulaFields(raw: unknown, options: { partial: boolean }): Partial<FormulaColumns> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new FormulaStoreError('请求体必须是 JSON 对象')
  const body = raw as Record<string, unknown>
  const fields: Partial<FormulaColumns> = {}
  if (body.dialect !== undefined) fields.dialect = parseFormulaDialect(body.dialect)
  if (body.name !== undefined || !options.partial) {
    fields.name = parseFormulaName(body.name)
  }
  if (body.description !== undefined || !options.partial) {
    const description = body.description === undefined ? '' : body.description
    if (typeof description !== 'string') throw new FormulaStoreError('description 必须是字符串')
    if (description.length > MAX_DESCRIPTION_LENGTH) throw new FormulaStoreError('description 最长 500 字符')
    fields.description = description
  }
  if (body.placement !== undefined) {
    const placement = body.placement
    if (typeof placement !== 'string' || !PLACEMENTS.includes(placement as FormulaPlacement)) {
      throw new FormulaStoreError("placement 必须是 'main' 或 'sub'")
    }
    fields.placement = placement as FormulaPlacement
  } else if (!options.partial) {
    fields.placement = 'main'
  }
  if (body.source !== undefined || !options.partial) {
    if (typeof body.source !== 'string' || body.source.trim().length === 0) throw new FormulaStoreError('source 必填（公式源码不能为空）')
    if (body.source.length > MAX_SOURCE_LENGTH) throw new FormulaStoreError('公式源码最长 20000 字符')
    fields.source = body.source
  }
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw new FormulaStoreError('enabled 必须是布尔值')
    fields.enabled = body.enabled ? 1 : 0
  }
  return fields
}

export function parseFormulaName(value: unknown): string {
  if (typeof value !== 'string') throw new FormulaStoreError('name 必填（公式名，1~64 字符；中文名可保存，跨公式引用时需纯英文）')
  const name = value.trim()
  if (name.length === 0 || name.length > MAX_NAME_LENGTH) throw new FormulaStoreError('name 必填（1~64 字符）')
  if (!/[\p{L}\p{N}_-]+/u.test(name) || /[\s\u0000-\u001f]/.test(name)) throw new FormulaStoreError('name 只能包含字母（含中文）、数字、下划线或短横线，不能含空白/控制字符')
  if (!/\p{L}/u.test(name)) throw new FormulaStoreError('name 必须至少包含一个字母（含中文）')
  return name
}

export function createFormulaRow(database: DatabaseSync, fields: FormulaColumns, now = new Date().toISOString()): FormulaRow {
  return writeDefinition(database, () => {
    const result = database.prepare(
      'INSERT INTO formulas (name, description, placement, source, parameters_json, enabled, builtin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)',
    ).run(fields.name, fields.description, fields.placement, fields.source, JSON.stringify(fields.parameters ?? []), fields.enabled ?? 1, now, now)
    const id = Number(result.lastInsertRowid)
    if (fields.dialect && fields.dialect !== 'trainer-legacy') writeDialect(database, id, fields.dialect)
    const row = getFormulaRow(database, id)
    if (!row) throw new FormulaStoreError('公式创建后读取失败', 500)
    return row
  })
}

export function updateFormulaRow(database: DatabaseSync, id: number, patch: Partial<FormulaColumns>, now = new Date().toISOString()): FormulaRow {
  const current = getFormulaRow(database, id)
  if (!current) throw new FormulaStoreError('公式不存在', 404)
  if (current.builtin === 1 && (patch.name !== undefined || patch.source !== undefined || patch.parameters !== undefined || patch.dialect !== undefined)) {
    throw new FormulaStoreError('内置示例公式不允许改名、改源码、改参数或改计算口径；可复制为新公式后编辑', 403)
  }
  const next = {
    name: patch.name ?? current.name,
    description: patch.description ?? current.description,
    placement: patch.placement ?? current.placement,
    source: patch.source ?? current.source,
    parameters: patch.parameters ?? current.parameters,
    enabled: patch.enabled ?? current.enabled,
  }
  return writeDefinition(database, () => {
    database.prepare('UPDATE formulas SET name = ?, description = ?, placement = ?, source = ?, parameters_json = ?, enabled = ?, updated_at = ? WHERE id = ?')
      .run(next.name, next.description, next.placement, next.source, JSON.stringify(next.parameters), next.enabled, now, id)
    if (patch.dialect !== undefined && patch.dialect !== current.dialect) writeDialect(database, id, patch.dialect)
    const row = getFormulaRow(database, id)
    if (!row) throw new FormulaStoreError('公式更新后读取失败', 500)
    return row
  })
}

export function deleteFormulaRow(database: DatabaseSync, id: number): boolean {
  const current = getFormulaRow(database, id)
  if (!current) return false
  if (current.builtin === 1) throw new FormulaStoreError('内置示例公式不可删除（可禁用）', 403)
  database.prepare('DELETE FROM formulas WHERE id = ?').run(id)
  return true
}

function mapSqliteError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  if (/UNIQUE constraint failed: formulas.name/i.test(message)) return new FormulaStoreError('公式名已存在（name 需唯一）', 409)
  return new FormulaStoreError('公式库写入失败：' + message, 500)
}
