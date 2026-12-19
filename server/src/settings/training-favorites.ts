import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { isDayDate } from '../tdx/dayfile.js'
import { isAShareCode } from '../tdx/stocks.js'
import { HttpError } from '../train/http-error.js'
import { isInitialCashInDomain } from './creation-defaults.js'

const key = 'training_favorites_v1'
const route = '/api/settings/training-favorites'
type Fields = Record<string, unknown>

function exact(value: unknown, keys: string): value is Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const expected = keys.split(' ')
  return Object.keys(value).length === expected.length && expected.every(k => Object.hasOwn(value, k))
}
function named(row: Fields, seen: Set<string>): boolean {
  if (typeof row.id !== 'string' || !/^[\w-]{1,80}$/.test(row.id) || seen.has(row.id)) return false
  seen.add(row.id)
  return typeof row.name === 'string' && !!row.name.trim() && row.name.length <= 80
}
function validPeriod(p: unknown): boolean {
  if (!exact(p, 'tier start end') && !exact(p, 'tier start')) return false
  if (typeof p.start !== 'string' || !isDayDate(p.start)) return false
  return p.tier === 'RANGE'
    ? typeof p.end === 'string' && isDayDate(p.end) && p.start <= p.end
    : !Object.hasOwn(p, 'end') && typeof p.tier === 'string' && ['1M', '3M', '6M', '1Y', '2Y'].includes(p.tier)
}

// 只接受创建页的白名单字段。不可借用旧预览、交易快照或随机训练的隐藏信息。
function valid(value: unknown): value is Fields & { revision: number } {
  if (!exact(value, 'version revision folders items') || value.version !== 1 ||
      typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      !Array.isArray(value.folders) || !Array.isArray(value.items)) return false
  const folders = new Set<string>()
  const items = new Set<string>()
  return value.folders.every(f => exact(f, 'id name') && named(f, folders)) &&
    value.items.every(i => exact(i, 'id name folderId market code period clock adjust cash ordersEnabled') &&
      named(i, items) && (i.folderId === null || (typeof i.folderId === 'string' && folders.has(i.folderId))) &&
      (i.market === 'sh' || i.market === 'sz' || i.market === 'bj') &&
      typeof i.code === 'string' && /^\d{6}$/.test(i.code) && isAShareCode(i.market, i.code) &&
      validPeriod(i.period) && (i.clock === 'close_only' || i.clock === 'open_close') &&
      (i.adjust === 'raw' || i.adjust === 'forward') && isInitialCashInDomain(i.cash) && typeof i.ordersEnabled === 'boolean')
}

function read(db: DatabaseSync) {
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key)
  if (!row) return { raw: null, book: { version: 1, revision: 0, folders: [], items: [] } }
  if (typeof row.value === 'string') {
    let book: unknown
    try { book = JSON.parse(row.value) } catch { /* 保留原记录 */ }
    if (valid(book)) return { raw: row.value, book }
  }
  throw new HttpError(500, '收藏记录损坏，未覆盖原记录。普通训练仍可使用。')
}

export function registerTrainingFavoritesRoutes(app: FastifyInstance, db: DatabaseSync): void {
  app.get(route, async () => read(db).book)
  app.put(route, async request => {
    const body = request.body
    if (!valid(body) || !Number.isSafeInteger(body.revision + 1)) {
      throw new HttpError(400, '收藏配置无效，请检查名称、股票、日期与初始资金。')
    }
    const { raw, book } = read(db)
    const conflict = () => new HttpError(409, '收藏已在其他窗口更改，请重新载入后再操作。')
    if (body.revision !== book.revision) throw conflict()
    const next = { ...body, revision: body.revision + 1 }
    // 以读出的原值作 CAS 条件，跨连接的首次写入也不能相互覆盖。
    const result = raw === null
      ? db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO NOTHING').run(key, JSON.stringify(next))
      : db.prepare('UPDATE settings SET value=? WHERE key=? AND value=?').run(JSON.stringify(next), key, raw)
    if (result.changes !== 1) throw conflict()
    return next
  })
}
