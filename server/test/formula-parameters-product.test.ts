import Fastify from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { migrateDatabase } from '../src/db.js'
import { registerFormulaRoutes } from '../src/formulas/api.js'

const source = 'MID:MA(CLOSE,N);'
const parameters = [{ name: 'N', min: 0, max: 60, defaultValue: 3 }]
const expectedDefault = [null, null, 46 / 3, 22]
const expectedPreview = [null, 12, 18, 26]
const cli = fileURLToPath(new URL('../../scripts/formula-agent.mjs', import.meta.url))
const exec = promisify(execFile)

async function fixture(closes = [10, 14, 22, 30]) {
  const root = await mkdtemp(join(tmpdir(), 'm9-parameter-product-'))
  const dir = join(root, 'vipdoc', 'sh', 'lday')
  await mkdir(dir, { recursive: true })
  const bars = Buffer.alloc(closes.length * 32)
  closes.forEach((close, i) => {
    const offset = i * 32
    bars.writeInt32LE(20261102 + i, offset)
    for (const field of [4, 8, 12, 16]) bars.writeInt32LE(close * 100, offset + field)
    bars.writeFloatLE(10000, offset + 20)
    bars.writeInt32LE(1000, offset + 24)
  })
  await writeFile(join(dir, 'sh600519.day'), bars)
  const databasePath = join(root, 'independent.sqlite')
  const config = { host: '127.0.0.1', port: 0, databasePath, tdxRoot: root }
  let database = new DatabaseSync(databasePath)
  const boot = () => {
    migrateDatabase(database)
    const app = Fastify()
    registerFormulaRoutes(app, config, database)
    return app
  }
  let app = boot()
  return {
    get db() { return database },
    get app() { return app },
    async reopen() { await app.close(); database.close(); database = new DatabaseSync(databasePath); app = boot() },
    async close() { await app.close(); database.close(); await rm(root, { recursive: true, force: true }) },
  }
}

type Fixture = Awaited<ReturnType<typeof fixture>>
function create(f: Fixture, input: Record<string, unknown> = {}) {
  return f.app.inject({ method: 'POST', url: '/api/formulas', payload: { name: 'LOCAL_MA', source, parameters, ...input } })
}
function compute(f: Fixture, input: Record<string, unknown>) {
  return f.app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { code: '600519', limit: 10, ...input } })
}

it('persists parameter declarations atomically and preserves them on partial updates and reopen', async () => {
  const f = await fixture()
  try {
    const created = await create(f, { parameterOverrides: { N: 2 } })
    expect(created.statusCode).toBe(201)
    expect(created.json()).toMatchObject({ source, parameters })
    const id = created.json().id
    const url = '/api/formulas/' + id
    await f.reopen()
    expect((await f.app.inject(url)).json()).toMatchObject({ id, source, parameters })
    expect((await f.app.inject('/api/formulas')).json().formulas[0]).toMatchObject({ source, parameters })
    const patch = (payload: Record<string, unknown>) => f.app.inject({ method: 'PUT', url, payload })
    const toggled = await patch({ enabled: false })
    expect(toggled.statusCode).toBe(200)
    expect(toggled.json()).toMatchObject({ enabled: false, parameters })
    const stored = () => f.db.prepare('SELECT * FROM formulas WHERE id = ?').get(id)
    const row = stored()
    const invalidSource = await patch({ source: 'N:=2; MID:N;' })
    expect(invalidSource.statusCode).toBe(400)
    expect(invalidSource.json().detail.message).toContain('已在源码中定义')
    expect(invalidSource.json()).toMatchObject({ message: expect.stringContaining('已在源码中定义') })
    for (const invalid of [null, {}, [{ ...parameters[0], defaultValue: 61 }], [{ ...parameters[0], defaultValue: 2.5 }]]) {
      const response = await patch({ parameters: invalid })
      expect(response.statusCode).toBe(400)
      expect(stored()).toEqual(row)
    }
    expect((await create(f, { name: 'INVALID_PARAMETER', parameters: [{ ...parameters[0], name: 'CLOSE' }] })).statusCode).toBe(400)
    expect(f.db.prepare('SELECT count(*) AS count FROM formulas').get()?.count).toBe(1)
    const clear = await patch({ source: 'MID:CLOSE;', parameters: [] })
    expect(clear.statusCode).toBe(200)
    expect(clear.json()).toMatchObject({ source: 'MID:CLOSE;', parameters: [], enabled: false })
  } finally { await f.close() }
})

it('evaluates draft and stored parameters read-only while auxiliary formulas use their own defaults', async () => {
  const f = await fixture()
  try {
    const main = await create(f)
    const helper = await create(f, { name: 'HELPPERIOD', source: 'VAL:MA(CLOSE,N);', parameters: [{ ...parameters[0], defaultValue: 4 }] })
    expect(main.statusCode).toBe(201)
    expect(helper.statusCode).toBe(201)
    const formulaId = main.json().id
    const rows = () => f.db.prepare('SELECT * FROM formulas ORDER BY id').all()
    const saved = rows()
    const unchanged = () => ['trainings', 'trades', 'drawings'].map(table => f.db.prepare('SELECT count(*) AS n FROM ' + table).get()?.n)
    expect(unchanged()).toEqual([0, 0, 0])
    const preview = await compute(f, { formulaId, parameterOverrides: { n: 2 } })
    expect(preview.json()).toMatchObject({ ok: true, outputs: [{ name: 'MID', data: expectedPreview }] })
    const draft = await compute(f, { source: source + ' AUX:"HELPPERIOD.VAL#DAY";', parameters, parameterOverrides: { n: 2 } })
    expect(draft.json()).toMatchObject({ ok: true, outputs: [{ name: 'MID', data: expectedPreview }, { name: 'AUX', data: [null, null, null, 19] }] })
    expect((await compute(f, { formulaId, parameters: [] })).statusCode).toBe(400)
    for (const [parameterOverrides, reason] of [[{ N: 61 }, '超出范围'], [{ n: 2.5 }, '正整数'], [{ M: 2 }, '未声明']] as const) {
      const invalid = await compute(f, { formulaId, parameterOverrides })
      expect(invalid.json()).toMatchObject({ ok: false, error: { message: expect.stringContaining(reason) } })
    }
    const validated = await f.app.inject({ method: 'POST', url: '/api/formulas/validate', payload: { source, parameters: [{ ...parameters[0], defaultValue: 2.5 }] } })
    expect(validated.json()).toMatchObject({ ok: false, error: { message: expect.stringContaining('正整数') } })
    expect((await compute(f, { formulaId })).json()).toMatchObject({ ok: true, outputs: [{ name: 'MID', data: expectedDefault }] })
    expect(rows()).toEqual(saved)
    expect(unchanged()).toEqual([0, 0, 0])
  } finally { await f.close() }
})


it('accepts Chinese parameter names end to end and keeps rejecting reserved or leading-digit names', async () => {
  const f = await fixture()
  try {
    const chinese = [{ name: '周期', min: 2, max: 60, defaultValue: 3 }]
    const created = await f.app.inject({
      method: 'POST', url: '/api/formulas',
      payload: { name: 'LOCAL_CN', source: 'MID:MA(CLOSE,周期);', parameters: chinese },
    })
    expect(created.statusCode).toBe(201)
    const id = created.json().id
    expect((await f.app.inject('/api/formulas/' + id)).json()).toMatchObject({ parameters: chinese })
    const evaluated = await f.app.inject({
      method: 'POST', url: '/api/formulas/evaluate',
      payload: { formulaId: id, code: '600519', limit: 10, parameterOverrides: { 周期: 2 } },
    })
    expect(evaluated.json()).toMatchObject({ ok: true, outputs: [{ name: 'MID', data: expectedPreview }] })
    const validate = async (name: string) => (await f.app.inject({
      method: 'POST', url: '/api/formulas/validate', payload: { source, parameters: [{ ...parameters[0], name }] },
    })).json()
    expect(await validate('1周期')).toMatchObject({ ok: false })
    for (const name of ['MA', 'KDJ', 'CLOSE', 'INDEXC']) {
      expect(await validate(name), name).toMatchObject({ ok: false })
    }
    const rejected = await f.app.inject({
      method: 'POST', url: '/api/formulas',
      payload: { name: 'LOCAL_BAD', source, parameters: [{ ...parameters[0], name: '1周期' }] },
    })
    expect(rejected.statusCode).toBe(400)
    expect(f.db.prepare('SELECT count(*) AS count FROM formulas').get()?.count).toBe(1)
  } finally { await f.close() }
})

it('rejects removal or rename of a still referenced parameter without writing the formula', async () => {
  const f = await fixture()
  try {
    const created = await create(f, { source: 'MID:MA(CLOSE,n);' })
    expect(created.statusCode).toBe(201)
    const id = created.json().id
    const patch = (payload: Record<string, unknown>) => f.app.inject({ method: 'PUT', url: '/api/formulas/' + id, payload })
    const stored = () => f.db.prepare('SELECT * FROM formulas WHERE id = ?').get(id)
    const row = stored()
    for (const payload of [
      { parameters: [] },
      { parameters: [{ ...parameters[0], name: 'PER' }] },
      { parameters: [], source: 'MID:MA(CLOSE,N); N:=3;' },
      { parameters: [], source: 'N:=N+1; MID:MA(CLOSE,N);' },
      { parameters: [], source: 'N:=DRAWICON(1,LOW,1); MID:MA(CLOSE,N);' },
      { parameters: [], source: 'N:DRAWICON(0,LOW,1); MID:MA(CLOSE,N);' },
    ]) {
      const rejected = await patch(payload)
      expect(rejected.statusCode, JSON.stringify(payload)).toBe(400)
      expect(rejected.json()).toMatchObject({ message: expect.stringMatching(/仍引用参数 N/) })
      expect(stored()).toEqual(row)
    }
    const caseOnly = await patch({ parameters: [{ ...parameters[0], name: 'n' }] })
    expect(caseOnly.statusCode).toBe(200)
    expect(caseOnly.json().parameters[0].name).toBe('n')
    const localReplacement = await patch({ parameters: [], source: '{ n } N:=3; MID:MA(CLOSE,N);' })
    expect(localReplacement.statusCode).toBe(200)
    expect((await compute(f, { formulaId: id })).json()).toMatchObject({ ok: true, outputs: [{ name: 'MID', data: expectedDefault }] })
  } finally { await f.close() }
})

it('applies temporary parameters only to the observed training bars without writing existing rows', async () => {
  const f = await fixture([10, 14, 22, 30, 1000])
  try {
    const created = await create(f)
    expect(created.statusCode).toBe(201)
    const formulaId = created.json().id
    const { lastInsertRowid } = f.db.prepare(`INSERT INTO trainings
      (tier,code,name,market,start_date,planned_end,status,blind,adjust_mode,initial_cash,created_at,current_date,current_close,current_phase,clock_mode)
      VALUES ('1M','600519','参数台架','sh','2026-11-02','2026-12-02','running',1,'none',100000,'2026-11-02T00:00:00Z','2026-11-05',30,'close','open_close')`).run()
    const trainingId = Number(lastInsertRowid)
    const stored = () => ['formulas', 'trainings', 'trades', 'drawings'].map(table => f.db.prepare('SELECT * FROM ' + table).all())
    const preview = (input: Record<string, unknown> = {}) => f.app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { formulaId, trainingId, limit: 10, ...input } })
    for (const [phase, dates, expected] of [
      ['close', ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'], expectedPreview],
      ['open', ['2026-11-02', '2026-11-03', '2026-11-04'], expectedPreview.slice(0, 3)],
    ] as const) {
      f.db.exec('PRAGMA query_only=OFF')
      f.db.prepare('UPDATE trainings SET current_phase = ? WHERE id = ?').run(phase, trainingId)
      const snapshot = stored()
      f.db.exec('PRAGMA query_only=ON')
      const response = await preview({ parameterOverrides: { n: 2 } })
      expect(response.statusCode).toBe(200)
      const body = response.json()
      expect(body).toMatchObject({ ok: true, outputs: [{ name: 'MID', data: expected }], dataSource: { kind: 'training' } })
      expect(body.bars.map((bar: { date: string }) => bar.date)).toEqual(dates)
      expect((await preview()).json()).toMatchObject({ ok: true, outputs: [{ name: 'MID', data: expectedDefault.slice(0, dates.length) }] })
      expect((await compute(f, { formulaId, parameterOverrides: { n: 2 } })).statusCode).toBe(409)
      expect(stored()).toEqual(snapshot)
    }
  } finally { await f.close() }
})

it('passes parameter definitions and overrides through the real read-only CLI', async () => {
  const f = await fixture()
  try {
    await f.app.listen({ host: '127.0.0.1', port: 0 })
    const base = 'http://127.0.0.1:' + (f.app.server.address() as AddressInfo).port
    const run = (...args: string[]) => exec(process.execPath, [cli, ...args, '--base', base], { timeout: 15_000, windowsHide: true })
    expect(JSON.parse((await run('validate', '--source', source, '--parameters', JSON.stringify(parameters))).stdout).ok).toBe(true)
    await expect(run('validate', '--source', source, '--parameters', JSON.stringify([{ ...parameters[0], defaultValue: 2.5 }]))).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('正整数') })
    const created = await create(f)
    expect(created.statusCode).toBe(201)
    const id = String(created.json().id)
    const args = ['evaluate', '--formula-id', id, '--code', '600519']
    const dataFrom = (stdout: string) => JSON.parse(stdout).outputs[0].data
    const draft = await run('evaluate', '--source', source, '--code', '600519', '--parameters', JSON.stringify(parameters), '--overrides', '{"n":2}')
    expect(dataFrom(draft.stdout)).toEqual(expectedPreview)
    expect(dataFrom((await run(...args, '--overrides', '{"n":2}')).stdout)).toEqual(expectedPreview)
    await expect(run(...args, '--overrides', '{"N":61}')).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('超出范围') })
    expect(dataFrom((await run(...args)).stdout)).toEqual(expectedDefault)
    expect((await f.app.inject('/api/formulas/' + id)).json().parameters).toEqual(parameters)
  } finally { await f.close() }
}, 30_000)
