import Fastify from 'fastify'
import { expect, it } from 'vitest'
import { registerApi } from '../src/api.js'
import { abandonTraining, advanceTraining, createTraining, placeOrder, tradeTraining } from '../src/train/engine.js'
import { BENCH_CODE, barsOf, benchConfig, createBenchSource, memoryDatabase, registerBenchSource } from './helpers/snapshot-bench.js'

it('开盘回包和持仓权益只承认开盘价，收盘才披露整根', async () => {
  const db = memoryDatabase(), app = Fastify(), config = benchConfig()
  const bars = barsOf(10)
  Object.assign(bars[5], { open: 11, low: 9, close: 16, high: 18 })
  const dispose = registerBenchSource(createBenchSource({ version: 'open-acceptance', events: [], bars }))
  try {
    await registerApi(app, config, db)
    const { id } = await createTraining(db, config, { tier: '1M', code: BENCH_CODE, start_date: bars[4].date, initial_cash: 100000, clock_mode: 'open_close' })
    const next = async () => {
      const r = await app.inject({ method: 'POST', url: `/api/trainings/${id}/next` })
      expect(r.statusCode).toBe(200)
      return r.json()
    }
    const equity = () => db.prepare('SELECT equity FROM equity_curve WHERE training_id=? AND date=?').get(id, bars[5].date)?.equity
    expect((await next()).snapshot.training.currentPhase).toBe('close')
    await tradeTraining(db, id, { side: 'buy', shares: 100 }, config)
    const open = await next()
    expect(open.snapshot.training).toMatchObject({ currentPhase: 'open', currentClose: null, currentOpen: 11 })
    expect.soft(open.bar).toEqual({ date: bars[5].date, open: 11 })
    expect.soft(equity()).toBe(open.snapshot.account.equity)
    const close = await next()
    expect(close.bar).toMatchObject(bars[5])
    expect(close.snapshot.account.equity - open.snapshot.account.equity).toBe(500)
    expect(equity()).toBe(close.snapshot.account.equity)
  } finally { await app.close(); dispose(); db.close() }
})

it('个股快照星期五截止而计划星期一到期，不替用户结算也不误导去刷新', async () => {
  const db = memoryDatabase(), config = benchConfig()
  const dates = ['2026-09-14', '2026-12-10','2026-12-11']
  const bars = barsOf(10).slice(0,3).map((b,i)=>({...b,date:dates[i]}))
  const dispose = registerBenchSource(createBenchSource({ version:'december-tail',events:[],bars }))
  try {
    const {id} = await createTraining(db,config,{ tier:'3M', code:BENCH_CODE,start_date:dates[0],initial_cash:100000 })
    await advanceTraining(db,config,id)
    const tail = await advanceTraining(db,config,id)
    expect(tail.snapshot.training).toMatchObject({currentDate:dates[2], plannedEnd:'2026-12-14',status:'running'})
    await expect(advanceTraining(db,config,id)).rejects.toMatchObject({statusCode:409,message:expect.stringMatching(/快照.*提前结算/)})
    expect(db.prepare('SELECT status FROM trainings WHERE id=?').get(id)?.status).toBe('running')
  } finally { dispose(); db.close() }
})

it('收盘限价单按限价记账但按收盘价估值', async () => {
  const db = memoryDatabase(), config = benchConfig()
  const bars = barsOf(10)
  Object.assign(bars[5], { open: 11, low: 9, close: 16, high: 18 })
  const dispose = registerBenchSource(createBenchSource({ version: 'limit-acceptance', events: [], bars }))
  try {
    for (const clock_mode of ['close_only', 'open_close'] as const) {
      const { id } = await createTraining(db, config, { tier: '1M', code: BENCH_CODE, start_date: bars[4].date, initial_cash: 100000, orders_enabled: true, clock_mode })
      if (clock_mode === 'open_close') await advanceTraining(db, config, id)
      placeOrder(db, id, { side: 'buy', order_type: 'limit', trigger_price: 9, shares: 100 }, config)
      if (clock_mode === 'open_close') expect((await advanceTraining(db, config, id)).snapshot.trades).toHaveLength(0)
      const { snapshot } = await advanceTraining(db, config, id)
      expect(snapshot.trades).toMatchObject([{ price: 9, shares: 100 }])
      const point = db.prepare('SELECT equity FROM equity_curve WHERE training_id=? AND date=?').get(id, bars[5].date)
      expect.soft(point?.equity).toBe(snapshot.account.equity)
      abandonTraining(db, id)
    }
  } finally { dispose(); db.close() }
})
