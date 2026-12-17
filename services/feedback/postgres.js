// 只在独立收件/运维环境使用。两种进程分别使用自己的数据库权限。
let pool
function database() {
  if (!pool) {
    if (!process.env.PGHOST || !process.env.PGDATABASE || !process.env.PGUSER) throw Error('未配置持久收件库')
    const { Pool } = require('pg')
    pool = new Pool({ max: 2, connectionTimeoutMillis: 2500, statement_timeout: 3000, ssl: { rejectUnauthorized: true } })
    pool.on('error', () => console.error('反馈数据库空闲连接已断开'))
  }
  return pool
}

const queryOne = db => async (sql, params = []) => (await db.query(sql, params)).rows[0]
exports.one = (sql, params) => queryOne(database())(sql, params)

// 同一数据库中多实例共用事务锁，避免在并发请求中穿透总额度；提交之后才能发回回执。
exports.transaction = async (action, db = database()) => {
  const client = await db.connect()
  let discard = false
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(1100901, 140)')
    const result = await action(queryOne(client))
    await client.query('COMMIT')
    return result
  } catch (error) {
    try { await client.query('ROLLBACK') } catch { discard = true }
    throw error
  } finally { client.release(discard) }
}
