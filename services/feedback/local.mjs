// 仅隔离联调使用。云函数不能用临时文件充当持久收件箱。
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { createHandler, storeOnce } from './inbox.mjs'

export function localInbox(filename) {
  const db = new DatabaseSync(filename)
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
  const one = async (sql, values = []) => db.prepare(sql).get(
    Object.fromEntries(values.map((value, i) => [i + 1, value])),
  )
  const handle = createHandler(report => storeOnce(one, report))
  async function serve(req, res, observe = () => {}) {
    try {
      if (req.url !== '/feedback') return res.writeHead(404).end()
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (Buffer.byteLength(body) > 16384) return res.writeHead(413).end()
      }
      observe(body)
      const result = await handle({ httpMethod: req.method, headers: req.headers, body })
      res.writeHead(result.statusCode, result.headers).end(result.body)
    } catch { res.writeHead(503).end() }
  }
  return { db, one, handle, serve, close: () => db.close() }
}
