import Fastify from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { registerApi } from '../src/api.js'
import { migrateDatabase } from '../src/db.js'
import { seedBuiltinFormulas } from '../src/formulas/seed.js'

it('resumes the formula library after a v1.3.9 database round trip without rewriting existing formulas', async () => {
  const db = new DatabaseSync(':memory:')
  const app = Fastify()
  try {
    // Formula table as saved by the previous M9 candidate (kept untouched by v1.3.9).
    db.exec(`CREATE TABLE formulas (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '',
      placement TEXT NOT NULL DEFAULT 'main', source TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      builtin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    ); CREATE UNIQUE INDEX formulas_name_unique ON formulas (name COLLATE NOCASE);
    INSERT INTO formulas VALUES (7, 'keep', 'User setting', 'sub', 'A:C;', 0, 0, '2026-11-18', '2026-11-20');`)
    const before = db.prepare('SELECT * FROM formulas WHERE id = 7').get()
    migrateDatabase(db)
    expect(seedBuiltinFormulas(db)).toBe(3)
    migrateDatabase(db)
    expect(seedBuiltinFormulas(db)).toBe(0)
    expect(db.prepare('SELECT * FROM formulas WHERE id = 7').get()).toEqual({ ...before, parameters_json: '[]' })
    await registerApi(app, { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: null }, db)
    const response = await app.inject('/api/formulas')
    expect(response.statusCode).toBe(200)
    expect(response.json().formulas).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 7, name: 'keep', description: 'User setting', placement: 'sub', source: 'A:C;', enabled: false, builtin: false, parameters: [] }),
    ]))
    expect((await app.inject('/api/settings/app')).statusCode).toBe(200)
  } finally { await app.close(); db.close() }
})
