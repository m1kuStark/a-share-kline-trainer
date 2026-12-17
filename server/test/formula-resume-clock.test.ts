import Fastify, { type FastifyInstance } from 'fastify'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { registerApi } from '../src/api.js'
import { advanceTraining, createTraining } from '../src/train/engine.js'
import { BENCH_CODE, DATASET_B, barsOf, benchConfig, createBenchSource, memoryDatabase, registerBenchSource } from './helpers/snapshot-bench.js'

const monday = '2026-07-06'
const tuesday = '2026-07-07'
const friday = '2026-07-10'

function indexDay(date: string, price: number) {
  const row = Buffer.alloc(32)
  row.writeInt32LE(Number(date.replaceAll('-', '')), 0)
  for (const offset of [4, 8, 12, 16]) row.writeInt32LE(price * 100, offset)
  row.writeFloatLE(price * 100, 20)
  row.writeInt32LE(price, 24)
  return row
}

async function withTraining(run: (fixture: { app: FastifyInstance; id: number; close: () => Promise<void>; mask: (mode: 'blind' | 'random_stock' | 'random_time', offsetDays?: number | null) => void }) => Promise<void>, indexRows = [indexDay(monday, 101), indexDay(tuesday, 107), indexDay(friday, 199)]) {
  const root = await mkdtemp(join(tmpdir(), 'trainer-m9-clock-'))
  const database = memoryDatabase()
  const app = Fastify()
  const source = createBenchSource({ version: 'formula-clock-a', events: [], bars: barsOf(10).map(bar => {
    const close = bar.date === monday ? 11 : bar.date === tuesday ? 17 : bar.date === friday ? 91 : bar.close
    return { ...bar, open: close, high: close, low: close, close, volume: close * 10 }
  }) })
  const dispose = registerBenchSource(source)
  try {
    const mapping = join(root, 'industries.json')
    const days = join(root, 'vipdoc', 'sh', 'lday')
    await mkdir(days, { recursive: true })
    const industries = [{ id: '880301', name: '合成行业', codes: [BENCH_CODE] }, ...Array.from({ length: 55 }, (_, n) => ({ id: `fixture-${n}`, name: `空行业${n}`, codes: [] }))]
    await writeFile(mapping, JSON.stringify({ industries }))
    await writeFile(join(days, 'sh880301.day'), Buffer.concat(indexRows))
    const config = benchConfig()
    const training = await createTraining(database, config, { tier: '1M', code: BENCH_CODE, start_date: tuesday, initial_cash: 100_000, clock_mode: 'open_close' })
    expect(training.currentPhase).toBe('open')
    expect(training.currentDate).toBe(tuesday)
    source.setDataset(DATASET_B)
    await registerApi(app, { ...config, tdxRoot: root, industryMapPath: mapping }, database)
    await run({ app, id: training.id,
      close: async () => { expect((await advanceTraining(database, config, training.id)).snapshot.training.currentPhase).toBe('close') },
      mask: (mode, offsetDays = 30) => {
        database.prepare('UPDATE trainings SET blind = ?, random_mode = ?, random_time_offset_days = ? WHERE id = ?')
          .run(mode === 'blind' ? 1 : 0, mode === 'blind' ? null : mode, mode === 'random_time' ? offsetDays : null, training.id)
      },
    })
  } finally {
    await app.close()
    dispose()
    database.close()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}

it('restores validation and evaluates only bars disclosed by the training snapshot', async () => {
  await withTraining(async ({ app, id, close }) => {
    expect((await app.inject('/api/settings/app')).statusCode).toBe(200)
    const valid = await app.inject({ method: 'POST', url: '/api/formulas/validate', payload: { source: 'MID:MA(CLOSE,3);' } })
    expect(valid.statusCode).toBe(200)
    expect(valid.json()).toMatchObject({ ok: true })
    const invalid = await app.inject({ method: 'POST', url: '/api/formulas/validate', payload: { source: 'MID:MA(CLOSE,);' } })
    expect(invalid.statusCode).toBe(200)
    expect(invalid.json()).toMatchObject({ ok: false, error: { message: expect.any(String) } })
    const helper = await app.inject({ method: 'POST', url: '/api/formulas', payload: { name: 'WHELP', source: 'WC:CLOSE;' } })
    expect(helper.statusCode).toBe(201)
    async function check(phase: 'open' | 'close', date: string, lastClose: number) {
      const response = await app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { trainingId: id, source: 'MID:MA(CLOSE,3); CC:CLOSE; VV:VOL; WEEKC:"WHELP.WC#WEEK";' } })
      expect(response.statusCode).toBe(200)
      const result = response.json()
      expect(result.ok).toBe(true)
      expect(result.bars.at(-1)?.date).toBe(date)
      expect(result.outputs.find((line: { name: string }) => line.name === 'CC')?.data.at(-1)).toBe(lastClose)
      expect(result.outputs.find((line: { name: string }) => line.name === 'VV')?.data.at(-1)).toBe(lastClose * 10)
      expect(result.outputs.find((line: { name: string }) => line.name === 'MID')?.data.at(-1)).toBeCloseTo(phase === 'open' ? 31 / 3 : 38 / 3)
      expect(result.outputs.find((line: { name: string }) => line.name === 'WEEKC')?.data.at(-1)).toBe(lastClose)
    }
    await check('open', monday, 11)
    await close()
    await check('close', tuesday, 17)
    const monthly = await app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { trainingId: id, timeframe: '1M', source: 'D:DATE; CC:CLOSE;' } })
    expect(monthly.statusCode).toBe(200)
    expect(monthly.json()).toMatchObject({ ok: true, bars: [{ date: '2026-07', timestamp: new Date(2026, 6, 1).getTime() }], outputs: [{ name: 'D', data: [20260701] }, { name: 'CC', data: [17] }] })
  })
})

it('cuts auxiliary index bars at the training phase and blocks independent quotes during a run', async () => {
  await withTraining(async ({ app, id, close, mask }) => {
    const context = () => app.inject(`/api/formulas/context?trainingId=${id}`)
    async function check(currentPhase: string, prices: number[]) {
      const response = await context()
      expect(response.statusCode).toBe(200)
      expect(response.headers['cache-control']).toBe('no-store')
      expect(response.json().observation).toEqual({ trainingId: id, currentDate: tuesday, currentPhase })
      expect(response.json().industryIndexBars?.map((bar: { close: number }) => bar.close), response.body).toEqual(prices)
      const preview = await app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { trainingId: id, source: 'IND:HY_INDEXC;' } })
      expect(preview.statusCode).toBe(200)
      expect(preview.json().outputs?.[0]?.data.at(-1)).toBe(prices.at(-1))
    }
    await check('open', [101])
    const oldRun = await app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { trainingId: id + 1, source: 'OLD:C;' } })
    expect(oldRun.statusCode).toBe(409)
    expect((await app.inject(`/api/formulas/context?code=${BENCH_CODE}`)).statusCode).toBe(409)
    expect((await app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { code: BENCH_CODE, source: 'D:C;' } })).statusCode).toBe(409)
    await close()
    await check('close', [101, 107])
    for (const mode of ['blind', 'random_stock', 'random_time'] as const) {
      mask(mode)
      expect((await context()).statusCode, mode).toBe(403)
      const preview = await app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { trainingId: id, source: "N:NAMELIKE('合'); C0:HY_INDEXC;" } })
      expect(preview.statusCode, mode).toBe(200)
      // 遮蔽训练不披露证券身份 → 上下文函数取不到数据：整行留空并按行说明，不得返回假值。
      const masked=preview.json()
      expect(masked, mode).toMatchObject({ ok: true })
      expect(masked.outputs.map((line: {name: string})=>line.name), mode).toEqual(['N', 'C0'])
      expect(masked.outputs.every((line: {data: unknown[]})=>line.data.every(value=>value===null)), mode).toBe(true)
      expect(masked.unsupported, mode).toHaveLength(2)
      expect(masked.unsupported.every((item: {kind?: string})=>item.kind==='runtime'), mode).toBe(true)
      expect(masked.unsupported.every((item: {reason: string})=>/StockContext|上下文/.test(item.reason)), mode).toBe(true)
      expect(masked.unsupported.every((item: {reason: string})=>!item.reason.includes(BENCH_CODE)), mode).toBe(true)
    }
  })
})
it('bounds every auxiliary index record even when the day file is not date ordered', async () => {
  await withTraining(async ({ app, id, close }) => {
    async function expectIndex(prices: number[]) {
      const response = await app.inject(`/api/formulas/context?trainingId=${id}`)
      expect(response.statusCode).toBe(200)
      expect(response.json().industryIndexBars.map((bar: { close: number }) => bar.close)).toEqual(prices)
    }
    await expectIndex([101])
    await close()
    await expectIndex([101, 107])
  }, [indexDay(friday, 199), indexDay(monday, 101), indexDay(tuesday, 107)])
})
it('does not expose month keys through formulas in a time-hidden training', async () => {
  await withTraining(async ({ app, id, mask }) => {
    const evaluate = (timeframe: '1D' | '1M') => app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { trainingId: id, timeframe, source: 'D:DATE; CC:CLOSE;' } })
    const normalMonth = await evaluate('1M')
    expect(normalMonth.statusCode).toBe(200)
    expect(normalMonth.json().bars[0].date).toBe('2026-07')

    // A small, valid time offset can leave YYYY-MM untouched when it is rounded to a month key.
    mask('random_time', 1)
    const maskedMonth = await evaluate('1M')
    expect(maskedMonth.statusCode).toBe(403)
    expect(maskedMonth.json()).toEqual({ error: expect.stringContaining('月线') })
    const maskedDay = await evaluate('1D')
    expect(maskedDay.statusCode).toBe(200)
    expect(maskedDay.json()).toMatchObject({ ok: true, outputs: [{ name: 'D' }, { name: 'CC' }] })
    expect(maskedDay.json().bars.at(-1)?.date).toBe('2026-07-07')
  })
})

it('rejects daily industry index values on direct or referenced weekly and monthly formula axes', async () => {
  await withTraining(async ({ app, id, close }) => {
    const evaluate = (source: string, timeframe: '1D' | '1W' | '1M' = '1D') =>
      app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { trainingId: id, timeframe, source } })
    const helper = await app.inject({ method: 'POST', url: '/api/formulas', payload: { name: 'INDR', source: 'IC:HY_INDEXC;' } })
    expect(helper.statusCode).toBe(201)
    const chain = await app.inject({ method: 'POST', url: '/api/formulas', payload: { name: 'INDCHAIN', source: 'IC:"INDR.IC#DAY";' } })
    expect(chain.statusCode).toBe(201)

    for (const [stock, index] of [[11, 101], [17, 107]]) {
      const daily = await evaluate('CC:CLOSE; DIRECT:HY_INDEXC; REFIDX:"INDCHAIN.IC#DAY";')
      expect(daily.statusCode).toBe(200)
      expect(daily.json().outputs.map((line: { data: number[] }) => line.data.at(-1))).toEqual([stock, index, index])
      for (const [timeframe, suffix, key] of [['1W', 'WEEK', monday], ['1M', 'MONTH', '2026-07']] as const) {
        const price = await evaluate("CC:CLOSE; META:NAMELIKE('合');", timeframe)
        expect(price.statusCode).toBe(200)
        expect(price.json().bars.at(-1)?.date).toBe(key)
        expect(price.json().outputs.map((line: { data: number[] }) => line.data.at(-1))).toEqual([stock, 1])
        for (const [source, tf] of [
          ['IDX:HY_INDEXC;', timeframe], ['IDX:HY_INDEXH();', timeframe],
          ['IDX:"INDCHAIN.IC#DAY";', timeframe], [`IDX:"INDCHAIN.IC#${suffix}";`, '1D'],
        ] as const) {
          const blocked = await evaluate(source, tf)
          expect(blocked.statusCode).toBe(200)
          expect.soft(blocked.json(), `${tf} ${source}`).toMatchObject({
            ok: false, error: { kind: 'runtime', message: expect.stringContaining('行业指数仅支持日线') },
          })
          expect.soft(blocked.json(), `${tf} ${source}`).not.toHaveProperty('outputs')
        }
      }
      if (stock === 11) await close()
    }
  }, [indexDay(friday, 199), indexDay('2026-07-01', 53), indexDay(monday, 101), indexDay(tuesday, 107)])
})

it('DIA-MASK only disclosed session dates enter new dialect fields at open and close', async () => {
  await withTraining(async ({app,id,close,mask})=>{
    const evaluate=(timeframe:string)=>app.inject({method:'POST',url:'/api/formulas/evaluate',payload:{trainingId:id,timeframe,dialect:'tdx-a-share-v1',source:'DT:DATE(); PC:PERIOD; QT:VOL;'}})
    async function check(tf:string, date:number, period:number, lots:number) {
      // Each small fixture already has exact integer shares; compare the declared lots as binary32.
      const result=await evaluate(tf);expect(result.statusCode).toBe(200);expect(result.json().ok).toBe(true);expect(result.json().outputs.map((o:{data:number[]})=>o.data.at(-1))).toEqual([date,period,Math.fround(lots)])
    }
    // Tuesday at open discloses Monday's close only. At close the current W/M end moves, not the chart key.
    await check('1W',1260706,6,1.1); await check('1M',1260706,7,4.1); await close();await check('1W',1260707,6,2.8); await check('1M',1260707,7,5.8)
    mask('random_time',30); await check('1D',1260806,5,1.7); await check('1W',1260805,6,2.8); expect((await evaluate('1W')).json().warnings.join(' ')).toMatch(/已披露的周标签/); expect((await evaluate('1M')).statusCode).toBe(403)
    const chart=(await app.inject(`/api/trainings/${id}/bars?tf=1W`)).json().bars.at(-1); expect(chart.date).toBe('2026-08-05'); expect(chart).not.toHaveProperty('periodEndDate')
    const hiddenMonth=(await app.inject(`/api/trainings/${id}/bars?tf=1M`)).json().bars;expect(hiddenMonth.every((b:object)=>!('periodEndDate' in b))).toBe(true)
  })
})

it('DIA-MASK direct hidden weeks never reveal a constituent; a missing offset blocks dates rather than revealing them', async () => {
  await withTraining(async ({app,id,mask}) => {
    mask('random_time',30)
    const tf='1W', url=`/api/trainings/${id}/bars?tf=${tf}`, fields={trainingId:id,timeframe:tf,source:'DT:DATE;',dialect:'tdx-a-share-v1'}
    const chart=(await app.inject(url)).json().bars
    expect(chart.length).toBeGreaterThan(1);expect(chart.every((b:object)=>!('periodEndDate' in b))).toBe(true)
    const {evaluateFormulaChart}=await import('../../web/src/formulaIndicators'); const result=evaluateFormulaChart({bars:chart,timeframe:tf,publishedLabelOnly:true,formulas:[{id:1,name:'日',source:fields.source,placement:'sub',enabled:true,builtin:false,description:'',futureFunctions:[],createdAt:'',updatedAt:'',dialect:'tdx-a-share-v1'}]})[0]
    expect(result.lines[0].points.map(p=>p.value)).toEqual(chart.map((b:{date:string})=>Number(b.date.replaceAll('-',''))-19000000));expect(result.warnings.join(' ')).toMatch(/已披露的周标签/)
    for (const invalidOffset of [null, 0]) {
      mask('random_time',invalidOffset)
      for(const response of [await app.inject(url),await app.inject({method:'POST',url:'/api/formulas/evaluate',payload:fields})]) {expect(response.statusCode).toBe(409);expect(response.json()).not.toHaveProperty('bars');expect(response.body).not.toMatch(/2026-07/)}
    }
  })
})

it('DIA-MASK legacy blind sessions add no constituent date to their published week or month keys', async () => {
  await withTraining(async ({app,id,mask,close}) => {
    await close(); mask('blind')
    for (const [tf,key,encoded] of [['1W','2026-07-06',1260706],['1M','2026-07',1260701]] as const) {
      const rows=(await app.inject(`/api/trainings/${id}/bars?tf=${tf}`)).json().bars;expect(rows.at(-1).date).toBe(key);expect(rows.every((b:object)=>!('periodEndDate' in b))).toBe(true)
      const preview=await app.inject({method:'POST',url:'/api/formulas/evaluate',payload:{trainingId:id,timeframe:tf,source:'日:DATE;',dialect:'tdx-a-share-v1'}});expect(preview.json().outputs[0].data.at(-1)).toBe(encoded);expect(preview.json().warnings.join(' ')).toContain('标签')
    }
  })
})
