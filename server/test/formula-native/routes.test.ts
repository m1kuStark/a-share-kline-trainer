import Fastify from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { migrateDatabase } from '../../src/db.js'
import { registerFormulaRoutes } from '../../src/formulas/api.js'
import * as engine from '../../../web/src/formula-engine'
import { revisionOf } from '../../../web/src/formula-engine/native/diagnostics'

it('validate、preview、evaluate 的坐标和版本均对应请求原文（含 BOM、首行缩进、CRLF 和代理对）', async () => {
  const runs = join(process.cwd(), '.runs')
  await mkdir(runs, { recursive: true })
  const root = await mkdtemp(join(runs, 'formula-p2-'))
  const db = new DatabaseSync(':memory:')
  const app = Fastify()
  try {
    migrateDatabase(db)
    const dir = join(root, 'vipdoc/sh/lday')
    await mkdir(dir, { recursive: true })
    await mkdir(join(root, 'T0002/hq_cache'), { recursive: true })
    const day = Buffer.alloc(32)
    ;[20250102, 1000, 1100, 900, 1050].forEach((v,i) => day.writeInt32LE(v, i * 4))
    day.writeFloatLE(10500, 20); day.writeInt32LE(1000, 24)
    await writeFile(join(dir, 'sh600519.day'), day)
    await writeFile(join(root, 'T0002/hq_cache/gbbq'), Buffer.alloc(4))
    registerFormulaRoutes(app, { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: root }, db, { engine: async () => engine })
    for (const route of ['validate','preview','evaluate']) {
      const text = route === 'validate' ? 'REFX(C,1)' : 'MISSING'
      const source = `\uFEFF \r\n  {😀} A:${text};\r\n  B:A; `
      const response = await app.inject({ method: 'POST', url: '/api/formulas/'+route, payload: { source, code: '600519' } })
      expect(response.statusCode).toBe(200)
      const { diagnostics } = response.json()
      expect(diagnostics[0]).toMatchObject({ revision: revisionOf(source), span: { start: { line: 2, column: 10, offset: source.indexOf(text) } } })
      expect(source.slice(diagnostics[0].span.start.offset, diagnostics[0].span.end.offset)).toBe(text)
      if (route !== 'validate') {
        expect(diagnostics[1].related).toEqual([diagnostics[0].span])
        expect(diagnostics[1].message).toContain('受第 2 行影响')
        expect(diagnostics[1].fix).toContain('第 2 行')
      }
    }
  } finally {
    await app.close(); db.close(); await rm(root, { recursive: true, force: true })
  }
})
