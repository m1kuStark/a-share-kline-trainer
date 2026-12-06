import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import Fastify from 'fastify'
import { FormulaEngine, scanFutureFunctions } from '../../web/src/formula-engine/index'
import { migrateDatabase } from '../src/db.js'
import type { AppConfig } from '../src/config.js'
import type { FormulaEngineModule } from '../src/formulas/engine.js'
import { registerFormulaRoutes } from '../src/formulas/api.js'
import { evaluateOnBars, validateSource } from '../src/formulas/evaluate.js'
import { BUILTIN_FORMULAS, seedBuiltinFormulas } from '../src/formulas/seed.js'
import type { FormulaBar } from '../src/formulas/types.js'

const engineModule = { FormulaEngine, scanFutureFunctions } as unknown as FormulaEngineModule
const engineProvider = async () => engineModule

const config: AppConfig = { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: null }

function freshDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  migrateDatabase(database)
  return database
}

function builtinRows(database: DatabaseSync): Array<{ id: number; name: string; builtin: number; enabled: number; placement: string; source: string; description: string }> {
  return database.prepare('SELECT id, name, builtin, enabled, placement, source, description FROM formulas ORDER BY name').all() as unknown as Array<{ id: number; name: string; builtin: number; enabled: number; placement: string; source: string; description: string }>
}

function syntheticBars(count: number): { bars: FormulaBar[]; dates: string[] } {
  const dates: string[] = []
  const bars: FormulaBar[] = []
  for (let index = 0; index < count; index += 1) {
    const day = new Date(Date.UTC(2026, 0, 1 + index))
    const date = day.toISOString().slice(0, 10)
    const close = 10 + index * 0.1
    dates.push(date)
    bars.push({ timestamp: day.getTime(), open: close - 0.05, high: close + 0.1, low: close - 0.1, close, volume: 1000 + index, amount: (1000 + index) * close })
  }
  return { bars, dates }
}

describe('M9-04D 内置示例公式 seed', () => {
  it('真实内置 seed 在引擎和服务端保留 DIF25 DEA33 暖机与线性 B1 全零', () => {
    const database = freshDatabase()
    try {
      seedBuiltinFormulas(database)
      const source = builtinRows(database).find(row => row.name === 'MACD_CROSS_SUB')!.source
      const { bars, dates } = syntheticBars(120)
      const linear = bars.map((bar, index) => ({ ...bar, open: index + 1, high: index + 2, low: index, close: index + 1 }))
      const engine = new FormulaEngine().evaluate(source, linear)
      expect(engine.outputs.map(line => line.name)).toEqual(['DIF', 'DEA', 'B1'])
      expect(engine.outputs[0].data).toEqual([...Array(25).fill(NaN), ...Array(95).fill(7)])
      expect(engine.outputs[1].data).toEqual([...Array(33).fill(NaN), ...Array(87).fill(7)])
      expect(engine.outputs[2].data).toEqual(Array(120).fill(0))
      const server = evaluateOnBars(engineModule, { source, bars: linear, dates, limit: 120 })
      expect(server.ok).toBe(true)
      if (!server.ok) throw new Error('真实内置 seed 求值失败')
      expect(server.outputs.map(line => line.name)).toEqual(['DIF', 'DEA', 'B1'])
      expect(server.outputs[0].data).toEqual([...Array(25).fill(null), ...Array(95).fill(7)])
      expect(server.outputs[1].data).toEqual([...Array(33).fill(null), ...Array(87).fill(7)])
      expect(server.outputs[2].data).toEqual(Array(120).fill(0))
    } finally {
      database.close()
    }
  })

  it('空库幂等写入 3 个内置示例，重复 seed 不重复', () => {
    const database = freshDatabase()
    try {
      expect(seedBuiltinFormulas(database)).toBe(3)
      const rows = builtinRows(database)
      expect(rows).toHaveLength(3)
      expect(rows.map(row => row.name).sort()).toEqual(['MACD_CROSS_SUB', 'MA_BULL_MAIN', 'WEEK_MACD_SUB'])
      expect(rows.every(row => row.builtin === 1)).toBe(true)
      // 内置示例默认停用；用户在设置中开启后，后续初始化保留其选择。
      expect(rows.every(row => row.enabled === 0)).toBe(true)
      expect(rows.find(row => row.name === 'WEEK_MACD_SUB')?.placement).toBe('sub')
      expect(rows.find(row => row.name === 'MA_BULL_MAIN')?.placement).toBe('main')
      expect(rows.find(row => row.name === 'MACD_CROSS_SUB')?.placement).toBe('sub')
      for (const row of rows) expect(row.source.length).toBeGreaterThan(0)

      database.prepare('UPDATE formulas SET enabled = 1 WHERE name = ?').run('MA_BULL_MAIN')
      expect(seedBuiltinFormulas(database)).toBe(0)
      const reseeded = builtinRows(database)
      expect(reseeded).toHaveLength(3)
      expect(reseeded.find(row => row.name === 'MA_BULL_MAIN')?.enabled).toBe(1)
      expect(reseeded.filter(row => row.name !== 'MA_BULL_MAIN').every(row => row.enabled === 0)).toBe(true)
    } finally {
      database.close()
    }
  })

  it('内置示例改名迁移：旧内置行按源码就地改名，保留 id 与用户启用选择，且不重复插入', () => {
    const database = freshDatabase()
    try {
      seedBuiltinFormulas(database)
      const before = builtinRows(database).find(row => row.name === 'MACD_CROSS_SUB')!
      // 模拟旧版本遗留的内置行：名字已不在当前种子表、源码与现种子一致、用户已启用。
      // 旧名用中性占位名代替——按源码识别正是为了不把旧名写回仓库。
      database.prepare('UPDATE formulas SET name = ?, description = ?, enabled = 1 WHERE id = ?')
        .run('LEGACY_RENAMED_SUB', '旧版描述', before.id)
      expect(seedBuiltinFormulas(database)).toBe(0)
      const rows = builtinRows(database)
      expect(rows).toHaveLength(3)
      expect(rows.map(row => row.name).sort()).toEqual(['MACD_CROSS_SUB', 'MA_BULL_MAIN', 'WEEK_MACD_SUB'])
      const after = rows.find(row => row.name === 'MACD_CROSS_SUB')!
      expect(after.id).toBe(before.id)
      expect(after.enabled).toBe(1)
      expect(after.source).toBe(before.source)
      expect(after.placement).toBe('sub')
      expect(after.description).toBe(BUILTIN_FORMULAS.find(item => item.name === 'MACD_CROSS_SUB')!.description)
    } finally {
      database.close()
    }
  })

  it('改名迁移只认内置行：源码相同的用户自建公式不被改名也不被删除', () => {
    const database = freshDatabase()
    try {
      const source = BUILTIN_FORMULAS.find(item => item.name === 'MACD_CROSS_SUB')!.source
      database.prepare("INSERT INTO formulas (name, description, placement, source, enabled, builtin, created_at, updated_at) VALUES ('用户同名源码', '用户自建', 'main', ?, 1, 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')").run(source)
      expect(seedBuiltinFormulas(database)).toBe(3)
      const user = builtinRows(database).find(row => row.name === '用户同名源码')!
      expect(user.builtin).toBe(0)
      expect(user.enabled).toBe(1)
      expect(user.description).toBe('用户自建')
      expect(user.placement).toBe('main')
      expect(builtinRows(database)).toHaveLength(4)
    } finally {
      database.close()
    }
  })

  it('不覆盖已存在的同名公式与既有内置描述（用户数据优先）', () => {
    const database = freshDatabase()
    try {
      database.prepare("INSERT INTO formulas (name, description, placement, source, enabled, builtin, created_at, updated_at) VALUES ('WEEK_MACD_SUB', '用户自己的同名公式', 'main', 'USER:CLOSE;', 1, 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')").run()
      expect(seedBuiltinFormulas(database)).toBe(2)
      const rows = builtinRows(database)
      expect(rows).toHaveLength(3)
      const userRow = rows.find(row => row.name === 'WEEK_MACD_SUB')
      expect(userRow?.builtin).toBe(0)
      expect(userRow?.source).toBe('USER:CLOSE;')

      // 既有内置行只做幂等占位，不改写描述/source（升级不覆盖）
      const maRow = rows.find(row => row.name === 'MA_BULL_MAIN')!
      database.prepare('UPDATE formulas SET description = ? WHERE id = ?').run('用户改过的描述（允许）', maRow.id)
      expect(seedBuiltinFormulas(database)).toBe(0)
      expect(builtinRows(database).find(row => row.name === 'MA_BULL_MAIN')?.description).toBe('用户改过的描述（允许）')
    } finally {
      database.close()
    }
  })

  it('内置公式不可删除/改源码（服务端 403），可禁用', async () => {
    const database = freshDatabase()
    const app = Fastify()
    try {
      seedBuiltinFormulas(database)
      registerFormulaRoutes(app, config, database, { engine: engineProvider })
      const list = await app.inject({ method: 'GET', url: '/api/formulas' })
      expect(list.statusCode).toBe(200)
      const formulas = list.json().formulas as Array<{ id: number; name: string; builtin: boolean }>
      expect(formulas.filter(formula => formula.builtin)).toHaveLength(3)
      const target = formulas.find(formula => formula.name === 'MA_BULL_MAIN')!
      expect((await app.inject({ method: 'DELETE', url: '/api/formulas/' + target.id })).statusCode).toBe(403)
      const changeSource = await app.inject({ method: 'PUT', url: '/api/formulas/' + target.id, payload: { source: 'A:CLOSE;' } })
      expect(changeSource.statusCode).toBe(403)
      const disable = await app.inject({ method: 'PUT', url: '/api/formulas/' + target.id, payload: { enabled: false } })
      expect(disable.statusCode).toBe(200)
      expect(disable.json().enabled).toBe(false)
    } finally {
      await app.close()
      database.close()
    }
  })

  it('内置示例源码可通过引擎校验与求值（含周线跨周期引用）', () => {
    const engine = new FormulaEngine()
    const { bars, dates } = syntheticBars(90)
    for (const builtin of BUILTIN_FORMULAS) {
      const validation = validateSource(engineModule, builtin.source)
      expect(validation.ok, builtin.name + ' 应可解析').toBe(true)
      const result = evaluateOnBars(engineModule, { source: builtin.source, bars, dates, limit: bars.length })
      expect(result.ok, builtin.name + ' 应可求值').toBe(true)
      if (!result.ok) continue
      expect(result.outputs.length).toBeGreaterThan(0)
      expect(result.outputs.every(line => line.data.length === bars.length)).toBe(true)
    }
    expect(typeof engine.parse).toBe('function')
  })
})
