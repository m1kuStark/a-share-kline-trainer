import type { DatabaseSync } from 'node:sqlite'
import type { ReaderCatalogEntry } from '../data/reader.js'
import { readRandomCooldownSessions } from '../settings/training.js'
import { assertNoRunningTraining } from './engine.js'
import { HttpError } from './http-error.js'

type Stock = Pick<ReaderCatalogEntry, 'market' | 'code'>
interface Lock extends Stock { id: number }
const key = (stock: Stock) => stock.market + stock.code

/** pool 已逐股验窗。尚未成功读出候选时，不删除冷却、不改变本轮已抽集合。 */
function select(database: DatabaseSync, pool: ReaderCatalogEntry[], seen: Set<string>, roll: number) {
  assertNoRunningTraining(database)
  const n = readRandomCooldownSessions(database)
  const candidates = new Set(pool.map(key))
  const locks = n === 0 ? [] : (database.prepare(`
    SELECT id, market, code FROM random_stock_cooldowns
    WHERE (SELECT sessions FROM random_session_counter WHERE id = 1) - last_session < ?
    ORDER BY last_session, updated_at, id
  `).all(n) as unknown as Lock[]).filter(row => candidates.has(key(row)))
  const locked = new Set(locks.map(key))
  const release: Lock[] = []
  const releaseOldest = () => {
    const oldest = locks[release.length]
    release.push(oldest)
    locked.delete(key(oldest))
  }
  while (locked.size > candidates.size - 1 && release.length < locks.length) releaseOldest()
  let available = pool.filter(stock => !locked.has(key(stock)))
  while (!available.length && release.length < locks.length) {
    releaseOldest()
    available = pool.filter(stock => !locked.has(key(stock)))
  }
  if (!available.length) throw new HttpError(422, '没有可用的随机股票，请调整训练周期', 'RANDOM_STOCK_UNIVERSE_EMPTY')
  const notices: string[] = []
  if (release.length) notices.push(`候选股票均在冷却中，已按场次从最早的记录放回 ${release.length} 只。`)
  const unseen = available.filter(stock => !seen.has(key(stock)))
  if (!unseen.length) notices.push(available.length === 1
    ? '当前仅有 1 只可用股票，本轮已抽完，已放回这只股票重新抽取。'
    : '本轮可用股票已全部抽完，已整体放回并重新抽取。')
  const choices = unseen.length ? unseen : available
  const stock = choices[Math.floor(roll * choices.length)]
  const nextSeen = new Set(unseen.length ? seen : [])
  nextSeen.add(key(stock))
  return { stock, release, notices, seen: nextSeen }
}

export async function drawFromPool<T>(
  database: DatabaseSync, pool: ReaderCatalogEntry[], seen: Set<string>, roll: number,
  load: (stock: ReaderCatalogEntry) => Promise<T>, checkDraft: () => void,
) {
  // 行情和行业读取不占写锁。锁内用同一随机数重算，若期间设置或场次改变则不提交旧选择。
  const proposed = select(database, pool, seen, roll)
  const picked = await load(proposed.stock)
  checkDraft()
  database.exec('BEGIN IMMEDIATE')
  try {
    const current = select(database, pool, seen, roll)
    if (current.stock !== proposed.stock) {
      throw new HttpError(409, '冷却名单已变化，请重新抽取候选', 'RANDOM_POOL_CHANGED')
    }
    for (const row of current.release) {
      database.prepare('DELETE FROM random_stock_cooldowns WHERE id = ?').run(row.id)
    }
    database.exec('COMMIT')
    return { picked, seen: current.seen, notices: current.notices }
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}
