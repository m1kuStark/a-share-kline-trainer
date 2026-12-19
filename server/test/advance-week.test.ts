import Fastify from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerApi } from '../src/api.js'
import { migrateDatabase } from '../src/db.js'
import type { AppConfig } from '../src/config.js'

const encryptedGbbqRecord = Buffer.from('9a7f1ae8eafde7194156de939ea709c237a8c90d0924e4d63f00000000', 'hex')

function dayRecord(date: number, open: number, high: number, low: number, close: number, amount: number, volume: number): Buffer {
  const buffer = Buffer.alloc(32)
  buffer.writeInt32LE(date, 0)
  buffer.writeInt32LE(Math.round(open * 100), 4)
  buffer.writeInt32LE(Math.round(high * 100), 8)
  buffer.writeInt32LE(Math.round(low * 100), 12)
  buffer.writeInt32LE(Math.round(close * 100), 16)
  buffer.writeFloatLE(amount, 20)
  buffer.writeInt32LE(volume, 24)
  return buffer
}

async function createFixture(): Promise<{ root: string; dates: string[] }> {
  const root = await mkdtemp(join(tmpdir(), 'tdx-week-close-'))
  const directory = join(root, 'vipdoc', 'sh', 'lday')
  await mkdir(directory, { recursive: true })
  await mkdir(join(root, 'T0002', 'hq_cache'), { recursive: true })
  const dates = ['2026-07-01','2026-07-02','2026-07-06','2026-07-07','2026-07-20','2026-08-03']
  await writeFile(join(directory, 'sh600000.day'), Buffer.concat(dates.map((date, index) => dayRecord(
    Number(date.replaceAll('-', '')),
    10 + index * 0.1 - 0.05,
    10 + index * 0.1 + 0.1,
    10 + index * 0.1 - 0.1,
    10 + index * 0.1,
    (10 + index * 0.1) * 1_000_000,
    1_000_000,
  ))))
  const gbbq = Buffer.alloc(4 + encryptedGbbqRecord.length)
  gbbq.writeUInt32LE(1, 0)
  encryptedGbbqRecord.copy(gbbq, 4)
  await writeFile(join(root, 'T0002', 'hq_cache', 'gbbq'), gbbq)
  return { root, dates }
}

async function withApp(run: (context: { app: Fastify.FastifyInstance; database: DatabaseSync; dates: string[] }) => Promise<void>): Promise<void> {
  const { root, dates } = await createFixture()
  const database = new DatabaseSync(':memory:')
  migrateDatabase(database)
  const app = Fastify()
  const config: AppConfig = { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: root }
  await registerApi(app, config, database)
  try {
    await run({ app, database, dates })
  } finally {
    await app.close()
    database.close()
    await rm(root, { recursive: true, force: true })
  }
}

async function createTrainingRecord(app: Fastify.FastifyInstance, dates: string[], payload: Record<string, unknown> = {}): Promise<Cursor & {id: number}> {
  const created = await app.inject({
    method: 'POST', url: '/api/trainings',
    payload: { tier: '1M', code: '600000', start_date: dates[0], initial_cash: 1_000_000, orders_enabled: true, clock_mode: 'open_close', ...payload },
  })
  expect(created.statusCode).toBe(201)
  return created.json().training
}
type Cursor = {currentDate: string | null; currentPhase: 'open'|'close'; blindStep?: string}
const step = (app: Fastify.FastifyInstance, id: number, c: Cursor) => app.inject({
  method:'POST',url:`/api/trainings/${id}/next`,
  payload: {week: {date:c.currentDate, phase:c.currentPhase, blindStep:c.blindStep}},
})
describe('whole weeks use the same calendar as the chart', () => {
  it('stops at a shortened week and skips an empty week without consuming the next one', async () => {
    await withApp(async ({app,dates,database})=>{
      const start=await createTrainingRecord(app,dates,{clock_mode:'close_only'})
      let cursor: Cursor=start
      for(const [day,stop] of [[1,'complete'],[2,'more'],[3,'complete'],[4,'gap']] as const){
        const r=await step(app,start.id,cursor);expect(r.statusCode).toBe(200)
        expect(r.json().weekStop).toBe(stop)
        cursor=r.json().snapshot.training
        expect(cursor.currentDate).toBe(dates[day])
      }
      const gap=await step(app,start.id,cursor)
      expect(gap.statusCode).toBe(409)
      expect(gap.body).not.toContain('2026-08-03')
      expect(database.prepare('select count(*) as n from equity_curve').get()?.n).toBe(5)
    })
  })
  it('finishes the last open day before entering another week and never exposes an open bar', async () => {
    await withApp(async ({app,dates})=>{
      const start=await createTrainingRecord(app,dates);let cursor:Cursor=start
      for(const [index,phase,end] of [[0,'close','more'],[1,'open','more'],[1,'close','complete'],[2,'open','more']] as const){
        const resp=await step(app,start.id,cursor);expect(resp.statusCode).toBe(200)
        const data=resp.json();expect(data.weekStop).toBe(end);cursor=data.snapshot.training
        expect(cursor).toMatchObject({currentDate:dates[index],currentPhase:phase})
        if(phase==='open')expect(Object.keys(data.bar).sort()).toEqual(['date','open'])
      }
    })
  })
  it('rejects duplicate cursors and leaves the last day open for trading',async()=>{
    await withApp(async({app,dates,database})=>{
      const start=await createTrainingRecord(app,dates,{clock_mode:'close_only'})
      database.prepare('UPDATE trainings SET planned_end=? WHERE id=?').run(dates[2],start.id)
      const a=await step(app,start.id,start);expect(a.json().weekStop).toBe('complete')
      expect((await step(app,start.id,start)).statusCode).toBe(409)
      const b=await step(app,start.id,a.json().snapshot.training)
      expect(b.json().weekStop).toBe('end')
      const last=await step(app,start.id,b.json().snapshot.training)
      expect(last.statusCode).toBe(409);expect(last.json().code).toBe('WEEK_END')
      expect(database.prepare('SELECT status FROM trainings').get()?.status).toBe('running')
      expect((await app.inject({method:'POST',url:`/api/trainings/${start.id}/next`})).json().settled).toBe(true)
    })
  })
  it('advances on the real week even when displayed dates are shifted across Monday',async()=>{
    await withApp(async({app,dates,database})=>{
      const start=await createTrainingRecord(app,dates,{clock_mode:'close_only'})
      database.prepare("UPDATE trainings SET random_mode='random_both', random_time_offset_days=4 WHERE id=?").run(start.id)
      const masked=(await app.inject({method:'GET',url:`/api/trainings/${start.id}`})).json().training
      expect(masked.currentDate).toBe('2026-07-05')
      const result=await step(app,start.id,masked)
      expect(result.statusCode).toBe(200)
      expect(result.json()).toMatchObject({weekStop:'complete',snapshot:{training:{currentDate:'2026-07-06',code:null}}})
      expect(result.json().bar.date).toBe('2026-07-06')
    })
  })
})
