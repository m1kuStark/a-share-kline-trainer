import Fastify from 'fastify'
import { expect, it } from 'vitest'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { scanFutureFunctions } from '../../web/src/formula-engine/futureFunctions'
import { evaluateFormulaChart, toMarketData } from '../../web/src/formulaIndicators'
import type { FormulaView } from '../../web/src/api'
import { toFormulaBars } from '../src/formulas/data.js'
import { evaluateOnBars } from '../src/formulas/evaluate.js'
import { registerFormulaRoutes } from '../src/formulas/api.js'
import type { FormulaEngineModule } from '../src/formulas/engine.js'
import { advanceTraining, createTraining, getActiveTraining } from '../src/train/engine.js'
import { BENCH_CODE, benchConfig, createBenchSource, memoryDatabase, registerBenchSource, weekdayDates } from './helpers/snapshot-bench.js'

const module = { FormulaEngine, scanFutureFunctions } as unknown as FormulaEngineModule
const dates = weekdayDates('2025-01-06', 300)
const data = dates.map((date, i) => ({ date, open: i + 10, high: i + 13, low: i + 9, close: i + 12, volume: i + 100, amount: 1000 }))
function mount(source: string, bars = data.slice(0, 5)) {
  const formula: FormulaView = { id: 7, name: '样本', source, parameters: [], enabled: true, builtin: false, placement: 'sub', futureFunctions: [], description: '', createdAt: '', updatedAt: '' }
  return evaluateFormulaChart({ bars, formulas: [formula], timeframe: '1D' })[0]
}

it('FIG-SCENE both outputs preserve styles and timestamped events after cropping', () => {
  const source = "V:VOL,VOLSTICK; HIDE:1000000,NODRAW; STICKLINE(CLOSE>13,LOW,HIGH,2,-1),COLORRED; DRAWTEXT(CLOSE=14,HIGH,'峰'); DRAWNUMBER(CLOSE=15,HIGH,CLOSE,1); DRAWICON(CLOSE=16,LOW,2);"
  const bars = data.slice(0, 5), stamps = toMarketData(bars).map(b => b.timestamp)
  const chart = mount(source)
  expect(chart.error).toBeNull()
  expect(chart.lines.map(l => l.style)).toEqual([{ drawMethod: 'volstick' }, { hidden: true }])
  const preview = evaluateOnBars(module, { source, bars: toMarketData(bars), dates, limit: 2 })
  expect(preview.ok).toBe(true)
  if (!preview.ok) throw Error(preview.error.message)
  expect(chart.drawings.filter(e => e.timestamp >= stamps[3])).toEqual(preview.drawings)
  expect(preview.drawings).toEqual([
    { function: 'STICKLINE', timestamp: stamps[3], values: { price1: 12, price2: 16, width: 2, empty: -1 }, style: { color: 'COLORRED' } },
    { function: 'STICKLINE', timestamp: stamps[4], values: { price1: 13, price2: 17, width: 2, empty: -1 }, style: { color: 'COLORRED' } },
    { function: 'DRAWNUMBER', timestamp: stamps[3], values: { price: 16, value: 15, decimals: 1 } },
    { function: 'DRAWICON', timestamp: stamps[4], values: { price: 13, value: 2 } },
  ])
  expect(chart.drawings.find(e => e.function === 'DRAWTEXT')).toMatchObject({ timestamp: stamps[2], text: '峰', values: { price: 15 } })
})

it('FIG-KDJ quoted K D J use independent positive constant parameters and start with seed 50', () => {
  const bars = [[10, 10, 10], [20, 10, 15], [30, 20, 20]].map(([high, low, close], i) => ({ ...data[i], high, low, close }))
  const source = 'A:"KDJ.K"(2,2,2); B:"KDJ.D"(2,2,2); Z:"KDJ.J"(2,2,2); Q:"KDJ.K"(1,1,1);'
  const r = mount(source, bars)
  expect(r.error).toBeNull()
  expect(r.lines.map(l => l.points.map(p => p.value))).toEqual([[75, 62.5, 56.25], [62.5, 62.5, 59.375], [100, 62.5, 50], [100, 50, 0]])
  for (const bad of ['0,2,2', '2,2.5,2', 'CLOSE,2,2', '2,2']) expect(mount(`A:"KDJ.K"(${bad});`, bars).error).toMatch(/KDJ.*参数/)
  expect(mount("DRAWTEXT(1,CLOSE,'KDJ.K');", bars).drawings[0].text).toBe('KDJ.K')
})

it('FIG-PAINT null gaps, NODRAW range and mirrored event anchors do not change scalar labels', async () => {
  const src = 'X:IF(CLOSE=13,DRAWNULL,CLOSE),DOTLINE,LINETHICK2; R:100000,NODRAW; DRAWNUMBER(CLOSE=14,LOW,123.45,1);'
  const r = mount(src)
  expect(r.error).toBeNull()
  const { buildPlotRows, paintFormulaRows } = await import('../../web/src/formulaPlot')
  const log: [string, ...unknown[]][] = []
  const ctx = new Proxy({} as CanvasRenderingContext2D, { get: (_, key) => (...args: unknown[]) => log.push([String(key), ...args]), set: () => true })
  const rows = buildPlotRows(r.lines[0], r.drawings, 20)
  const records = Array.from(rows.values())
  const hidden = [...buildPlotRows(r.lines[1], [], null).values()]
  expect(hidden.every(p => p.line === 100000 && p.lo === null && p.hi === null)).toBe(true)
  expect([...buildPlotRows(r.lines[1], [], 20).values()].every(p => p.line === 100000 && p.lo === null)).toBe(true)
  expect(records[2]).toMatchObject({ line: 26, lo: 26, hi: 29 })
  paintFormulaRows(ctx, records.map((row, i) => ({ row, x: i * 10, up: true })), v => v, 8, r.lines[0].style, 0)
  expect(log.filter(v => v[0] === 'moveTo')).toEqual([['moveTo', 0, 28], ['moveTo', 20, 26]])
  expect(log).toContainEqual(['setLineDash', [2, 3]])
  expect(log).toContainEqual(['fillText', '123.5', 20, 29])
})

it('FIG-PAINT thin bodies have aligned pixel interiors; width four is spacing, not a maximum', async () => {
  const { buildPlotRows, paintFormulaRows } = await import('../../web/src/formulaPlot')
  const r = mount('STICKLINE(1,LOW,HIGH,1,0); STICKLINE(1,LOW,HIGH,8,1); STICKLINE(1,LOW,HIGH,4,-1);', data.slice(0, 1))
  const rows = buildPlotRows({ name: '', points: [] }, r.drawings, null)
  const calls: unknown[][] = []
  const ctx = new Proxy({} as CanvasRenderingContext2D, { get: (_, k) => (...args: unknown[]) => calls.push([k, ...args]), set: () => true })
  paintFormulaRows(ctx, [{ row: [...rows.values()][0], x: 20, up: true }], v => v, 6.5, undefined, 0)
  expect(calls).toContainEqual(['fillRect', 19, 9, 2, 4])
  expect(calls).toContainEqual(['strokeRect', 13.5, 9, 13, 4])
  expect(calls).toContainEqual(['setLineDash', [2, 2]])
})

it('FIG-CLOCK calculate the disclosed history before cropping; refuse stale open after close', async () => {
  const db = memoryDatabase(), config = benchConfig(), app = Fastify()
  const dispose = registerBenchSource(createBenchSource({ version: 'fig-clock', events: [], bars: data }))
  try {
    const info = await createTraining(db, config, { code: BENCH_CODE, tier: '1M', start_date: dates[240], initial_cash: 100000, clock_mode: 'open_close' })
    registerFormulaRoutes(app, config, db, { engine: async () => module })
    const source = "M:MA(CLOSE,144); STICKLINE(CLOSE>OPEN,LOW,HIGH,2,0); DRAWTEXT(CLOSE>=252,HIGH,'已收盘');"
    const observation = { status:'running', blind:false, randomMode:null, currentDate: dates[240], currentPhase: 'open', firstDate: dates[0], lastDate: dates[239], count: 240 }
    const req = (at = observation, timeframe = '1D') => app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { source, trainingId: info.id, timeframe, limit: 120, observation: at } })
    const open = (await req()).json()
    expect(open.ok, JSON.stringify(open.error ?? open.message ?? null)).toBe(true); expect(open.bars).toHaveLength(120)
    expect(open.dataSource).toMatchObject({ timeframe: '1D', calculationBars: 240 })
    const meanAt = (end: number) => data.slice(end - 143, end + 1).reduce((s, b) => s + b.close, 0) / 144
    expect(open.outputs[0].data.filter(Number.isFinite)).toHaveLength(97)
    expect(open.outputs[0].data.at(-1)).toBeCloseTo(meanAt(239), 10)
    expect(open.bars.at(-1).date).toBe(dates[239]); expect(open.drawings).toHaveLength(120)
    expect(open.drawings.every((e: { timestamp: number }) => e.timestamp <= open.bars.at(-1).plotTimestamp)).toBe(true)
    await advanceTraining(db, config, info.id)
    expect((await req()).statusCode).toBe(409)
    const closedAt = { ...observation, currentPhase: 'close', count: 241, lastDate: dates[240] }
    const closed = (await req(closedAt)).json()
    expect(closed.drawings).toHaveLength(121)
    expect(closed.drawings.at(-1)).toMatchObject({ text: '已收盘', timestamp: closed.bars.at(-1).plotTimestamp })
    expect(closed.outputs[0].data.at(-1)).toBeCloseTo(meanAt(240), 10)
    expect((await req(closedAt, '1W')).statusCode).toBe(409)
  } finally { await app.close(); dispose(); db.close() }
})

// Chart x uses UTC date keys, but formula TIME/HOUR must use the same exchange-day clock as the server.
it('FIG-CLOCK plot timestamps match across adapters without shifting the daily formula clock', () => {
  const src = 'H0:HOUR; DRAWTEXT(1,CLOSE,\'时点\');', bars = data.slice(0, 3)
  const m = mount(src, bars), result = evaluateOnBars(module, { source: src, bars: toFormulaBars(bars), dates: bars.map(b => b.date), limit: 3 })
  expect(result.ok).toBe(true); if (!result.ok) throw Error(result.error.message)
  expect(m.lines[0].points.map(p => p.value)).toEqual([0, 0, 0])
  expect(m.lines[0].points.map(p => p.value)).toEqual(result.outputs[0].data)
  expect(result.drawings).toEqual(m.drawings)
})
it('FIG-SCENE nonfinite text anchors and unsupported drawings are diagnosed, never moved to zero', () => {
  const m = mount("DRAWNUMBER(1,MA(CLOSE,144),3); DRAWICON(1,LOW,9); STICKLINE(1,0,VOL,2,3); DRAWNUMBER(1,HIGH,3,0);")
  expect(m.error).toBeNull(); expect(m.drawings).toHaveLength(5)
  expect(m.warnings.join(';')).toMatch(/DRAWNUMBER.*5.*未就绪/)
  expect(m.warnings.join(';')).toContain('DRAWICON'); expect(m.warnings.join(';')).toContain('STICKLINE')
})

it('FIG-CLOCK delayed previews cannot cross blind or time-hidden disclosure boundaries', async () => {
  const db=memoryDatabase(), config=benchConfig(), app=Fastify()
  const dispose=registerBenchSource(createBenchSource({version:'masked-fig',events:[],bars:data}))
  try {
    const info=await createTraining(db,config,{code:BENCH_CODE,tier:'1M',start_date:dates[240],initial_cash:100000,clock_mode:'open_close',blind:true})
    registerFormulaRoutes(app,config,db,{engine:async()=>module})
    const base={status:'running',blind:true,blindStep:info.blindStep,randomMode:null,currentDate:null,currentPhase:'open'}
    const window={firstDate:dates[0],lastDate:dates[239],count:240}
    const req=(source:string,observation:Record<string,unknown>)=>app.inject({method:'POST',url:'/api/formulas/evaluate',payload:{trainingId:info.id,source,observation,limit:120}})
    const masked=await req('P:CLOSE;',{...base,...window}); expect(masked.statusCode).toBe(200); expect(masked.json().ok).toBe(true)
    // 盲训不披露证券身份 → FINANCE(3) 取不到品种类型：该行整段留空并按行说明，不得返回假值，也不得泄露证券代码。
    const blindResponse=await req('P:FINANCE(3);',base)
    const blindFinance=blindResponse.json()
    expect(blindFinance.ok).toBe(true)
    expect(blindFinance.outputs[0].name).toBe('P')
    expect(blindFinance.outputs[0].data.every((value: unknown)=>value===null)).toBe(true)
    expect(blindFinance.unsupported).toHaveLength(1)
    expect(blindFinance.unsupported[0]).toMatchObject({name:'P',kind:'runtime'})
    expect(blindFinance.unsupported[0].reason).toMatch(/StockContext|上下文/)
    expect(blindFinance.unsupported[0].reason).not.toContain(BENCH_CODE)
    // 依赖报告也不得披露证券身份（不拿整包响应体比：行情时间戳里会偶然出现同样的数字）。
    expect(JSON.stringify(blindFinance.dependencies)).not.toContain(BENCH_CODE)
    db.prepare("UPDATE trainings SET status='abandoned' WHERE id=?").run(info.id)
    expect((await req('P:FINANCE(3);',{...base,...window})).statusCode).toBe(409)
    db.prepare("UPDATE trainings SET status='running',blind=0,random_mode='random_time',random_time_offset_days=30 WHERE id=?").run(info.id)
    const shifted = new Date(Date.parse(dates[240]+'T00:00:00Z')+30*86400000).toISOString().slice(0,10)
    const randomAt={...base,blind:false,blindStep:undefined,randomMode:'random_time',currentDate:shifted}
    expect((await req('D:DATE;',randomAt)).json().ok).toBe(true)
    db.prepare("UPDATE trainings SET status='abandoned' WHERE id=?").run(info.id)
    const rejected=await req('D:DATE;',randomAt); expect(rejected.statusCode).toBe(409); expect(rejected.body).not.toContain(dates[240]); expect(rejected.json().outputs).toBeUndefined()
  } finally {await app.close(); dispose(); db.close()}
})

it('FIG-KDJ constant provenance survives a flat quote; asymmetric smoothing and declared overrides stay independent',()=>{
  const bars=[data[0],data[1]].map(b=>({...b,high:10,low:10,close:10}))
  expect(mount('P:"KDJ.K"(CLOSE,2,5);',bars).error).toMatch(/KDJ.*参数/)
  expect(mount('X:=CLOSE; P:"KDJ.K"(X,2,5);',bars).error).toMatch(/KDJ.*参数/)
  expect(mount('a:=CLOSE; A:=2; P:"KDJ.K"(a,2,5);',bars).error).toMatch(/KDJ.*参数/)
  const p=evaluateOnBars(module,{bars:toMarketData(bars),dates,limit:2,parameters:[{name:'M',min:1,max:9,defaultValue:3}],parameterOverrides:{M:5},source:'X:=1+1; K1:"KDJ.K"(2,X,M); D1:"KDJ.D"(2,X,M); J1:"KDJ.J"(2,X,M);'})
  expect(p.ok).toBe(true);if(!p.ok) throw Error(p.error.message);expect(p.outputs.map(o=>o.data[0])).toEqual([75,55,115])
})

it('FIG-PAINT signed COLORSTICK keeps its original colors under main chart reflection',async()=>{
  const {buildPlotRows,paintFormulaRows}=await import('../../web/src/formulaPlot'); const r=mount('S:CLOSE-12.5,COLORSTICK;',data.slice(0,2))
  const colors:string[]=[]; let fill=''; const ctx=new Proxy({} as CanvasRenderingContext2D,{set:(_,k,v)=>{if(k==='fillStyle') fill=v;return true},get:(_,k)=>()=>{if(k==='fillRect') colors.push(fill)}})
  for(const basis of [null,20]) {const rows=[...buildPlotRows(r.lines[0],[],basis).values()];paintFormulaRows(ctx,rows.map((row,i)=>({row,x:i,up:true})),n=>n,4,r.lines[0].style,0)}
  expect(colors).toEqual(['#20ae9b','#ee5555','#20ae9b','#ee5555'])
})

it('FIG-BLIND-STEP advancing close to close invalidates a hidden preview even without a chart window', async () => {
  const db = memoryDatabase(), config = benchConfig(), app = Fastify()
  const dispose = registerBenchSource(createBenchSource({ version: 'fig-blind-step', events: [], bars: data }))
  try {
    const info = await createTraining(db, config, {
      code: BENCH_CODE, tier: '1M', start_date: dates[240], initial_cash: 100000, clock_mode: 'close_only', blind: true,
    })
    registerFormulaRoutes(app, config, db, { engine: async () => module })
    const observation = () => {
      const meta = getActiveTraining(db, config)!
      return { status: meta.status, blind: meta.blind, randomMode: null, currentDate: meta.currentDate,
        currentPhase: meta.currentPhase, blindStep: meta.blindStep }
    }
    const req = (at: ReturnType<typeof observation>) => app.inject({ method: 'POST', url: '/api/formulas/evaluate',
      payload: { trainingId: info.id, source: 'P:CLOSE;', timeframe: '1D', limit: 10, observation: at } })
    const before = observation()
    expect((await req(before)).json().outputs[0].data.at(-1)).toBe(data[240].close)
    await advanceTraining(db, config, info.id)
    const stale = await req(before)
    expect(stale.statusCode).toBe(409)
    expect(stale.json().outputs).toBeUndefined(); expect(stale.body).not.toContain(dates[241])
    const after = observation()
    expect([before.currentDate, after.currentDate, before.currentPhase, after.currentPhase]).toEqual([null, null, 'close', 'close'])
    expect(before.blindStep).toMatch(/^[a-f0-9]{64}$/); expect(after.blindStep).not.toBe(before.blindStep)
    expect(observation()).toEqual(after)
    expect((await req({ ...after, blindStep: undefined })).statusCode).toBe(409)
    expect((await req({ ...after, blindStep: 'not-a-step' })).statusCode).toBe(400)
    expect((await req(after)).json().outputs[0].data.at(-1)).toBe(data[241].close)
  } finally { await app.close(); dispose(); db.close() }
})

it('FIG-KDJ-EXPORT quoted KDJ starts at the first observed RSV and tracks archived client columns', async () => {
  const { readFileSync } = await import('node:fs')
  const source = 'K:"KDJ.K"(9,3,3); D:"KDJ.D"(9,3,3); J:"KDJ.J"(9,3,3);'
  for (const [name, period, size, tolerance] of [['weekly', '1W', 420, 0.00500001], ['monthly', '1M', 301, 0.01]] as const) {
    const path = new URL(`./fixtures/tdx-export/tdx_${name}_600519.xls`, import.meta.url)
    const lines = new TextDecoder('gb18030', { fatal: true }).decode(readFileSync(path)).split(/\r?\n/)
    const header = lines.find(line => line.trimStart().startsWith('时间'))!.split('\t').map(s => s.trim())
    const rows = lines.filter(line => /^\s*\d{4}\/\d{2}\/\d{2}\t/.test(line)).map(line => line.split('\t').map(s => s.trim()))
    expect(rows).toHaveLength(size)
    const read = (r: string[], col: string) => { const cell = r[header.indexOf(col)]; if (!cell || !Number.isFinite(Number(cell))) throw new Error(`Missing ${col} on ${r[0]}`); return Number(cell) }
    const bars = rows.map(r => ({ date: r[0].replaceAll('/', '-'), open: read(r, '开盘'), high: read(r, '最高'), low: read(r, '最低'), close: read(r, '收盘'), volume: 0, amount: 0 }))
    const out = new FormulaEngine().evaluate(source, toMarketData(bars), { seriesTimeframe: period }).outputs
    expect(out.map(o => o.name)).toEqual(['K', 'D', 'J'])
    for (const output of out) {
      const truth = `KDJ.${output.name}`
      expect(output.data[0], `${name} first ${truth}`).toBeCloseTo(read(rows[0], truth), 2)
      const errors = rows.map((r, i) => Math.abs(output.data[i] - read(r, truth)))
      expect(Math.max(...errors), `${name} ${truth} deviation`).toBeLessThanOrEqual(tolerance)
    }
  }
})
