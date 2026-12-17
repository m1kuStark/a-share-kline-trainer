import Fastify from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { migrateDatabase } from '../src/db.js'
import { registerFormulaRoutes } from '../src/formulas/api.js'
import { evaluateOnBars } from '../src/formulas/evaluate.js'
import { bundleEngineProvider } from '../src/formulas/engine.js'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { evaluateFormulaChart, formulaCalendarPolicy, formulaChartStatus } from '../../web/src/formulaIndicators'
import { aggregateDailyBars, observationBars } from '../../web/src/recording/dailyReplay'
import type { FormulaView, TrainingMeta } from '../../web/src/api'
import { replayFactsFixture } from './replay-facts-ac.fixture'

const tdx = 'tdx-a-share-v1', legacy = 'trainer-legacy'
// Exact binary32 lot values for the existing 90-share and 215-share fixtures.
const lots90 = 0.8999999761581421, lots215 = 2.1500000953674316
const source = '手数:VOL; 别名:V; 函数:VOL(); 成交额:AMO; 均价:IF(VOL>0,AMOUNT/(VOL*100),-1);'
const day = (date: string, volume: number, amount = volume * 10) => ({ date, volume, amount, open:10, high:10, low:10, close:10 })
const midnight = (d: string) => new Date(d+'T00:00:00').getTime()
const input = (b: ReturnType<typeof day>) => ({ ...b, timestamp:midnight(b.date) })
const engine = new FormulaEngine()
function definition(name: string, source: string, dialect?: 'tdx-a-share-v1'|'trainer-legacy', id=1): FormulaView {
  return { id,name,source,dialect,description:'',placement:'sub',enabled:true,builtin:false,futureFunctions:[],createdAt:'',updatedAt:'' }
}
function historical(name:string, sha:string, dateHeader:string) {
  const bytes=readFileSync(new URL('./fixtures/tdx-export/'+name, import.meta.url)); expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha)
  const lines=new TextDecoder('gb18030').decode(bytes).split(/\r?\n/).map(l=>l.trim().split('\t').map(x=>x.trim()))
  const header=lines.find(cols=>cols[0]===dateHeader && cols.includes('开盘'))!
  return {header,rows:lines.filter(cols=>/^\d{4}\/\d{2}\/\d{2}$/.test(cols[0]))}
}

it('DIA-UNITS units match the archived weekly pane without rounding raw shares', async () => {
  const daily=historical('tdx_qfq_600519.txt','a6fc78d023e6ca250f911eed9a6e6ee7cb581564bfa9cd7b95d0b7ea804c8c74','日期')
  const weekly=historical('tdx_weekly_600519.xls','0ebd02a1e16aca03ec3847648fbfbd02d5f14b185f033db21bb5764c14e7cb26','时间')
  const rows=daily.rows.filter(row=>row[0]>='2026/08/31' && row[0]<='2026/09/02'); expect(rows).toHaveLength(3)
  const shares=rows.reduce((sum,row)=>sum+Number(row[daily.header.indexOf('成交量')]),0); expect(shares).toBe(7622006)
  const printed=weekly.rows.find(row=>row[0]==='2026/09/02')!; expect(weekly.header.flatMap((label,i)=>label==='私列C'?[Number(printed[i])]:[])).toEqual([76220,76220,76220])
  const bars=[day('2026-09-02',shares)], inputs=bars.map(input)
  for (const [dialect,expected] of [[legacy,7622006],[tdx,76220.0625]] as const) {
    const result=evaluateOnBars(await bundleEngineProvider(), {source, bars:inputs,dates:bars.map(b=>b.date),timeframe:'1W',dialect,limit:10})
    expect(result.ok && result.outputs.slice(0,3).map(o=>o.data)).toEqual([[expected],[expected],[expected]])
    const chart=evaluateFormulaChart({bars,timeframe:'1W',formulas:[definition('单位',source,dialect)]})[0]
    expect(chart.lines.slice(0,3).map(l=>l.points[0].value)).toEqual([expected,expected,expected])
  }
  const series=[day('2026-09-01',125), day('2026-09-02',0)].map(input)
  expect(engine.evaluate(source,series,{dialect:tdx}).outputs.map(o=>o.data)).toEqual([[1.25,0],[1.25,0],[1.25,0],[1250,0],[10,-1]])
  expect(inputs[0].volume).toBe(7622006); expect(bars[0].volume).toBe(7622006)
})

it('DIA-VOL-PRECISION reads native lots before arithmetic without changing the source or legacy fields', () => {
  // 2^24+1: direct conversion yields 167772.171875; staged conversion yields 167772.15625.
  // The other two nonzero fixtures are independently observed native prints (including the fraction).
  const shares = [0, 16_777_217, 27_128_676, 557_925_365]
  const market = shares.map((q, i) => input(day(`2026-09-0${i+1}`, q, q+0.25)))
  const fields = 'A:VOL; B:V; CC:VOLUME; DQ:VOL(); SINGLE:MA(V,1); PART:(V-INTPART(V))*100; CASH:AMO; PREV:REF(MA(V,3),1);'
  const lots = [0, 167772.15625, 271286.75, 5579254]
  const amounts = shares.map(q => q+0.25)
  const output = engine.evaluate(fields, market, {dialect:tdx}).outputs.map(o=>o.data)
  expect(output.slice(0,5)).toEqual([lots,lots,lots,lots,lots])
  expect(output[5]).toEqual([0,15.625,75,0])
  expect(output[6]).toEqual(amounts)
  expect(output[7]).toEqual([NaN,NaN,NaN,146352.96875])
  const old = engine.evaluate(fields, market, {dialect:legacy}).outputs.map(o=>o.data)
  expect(old.slice(0,5)).toEqual([shares,shares,shares,shares,shares])
  expect(old[5]).toEqual([0,0,0,0]); expect(old[6]).toEqual(amounts)
  expect(market.map(b=>b.volume)).toEqual(shares)
})

it('DIA-CALENDAR calendar uses actual disclosed period ends and rejects an unavailable clock', () => {
  const dates='时标:DATE; 函数日:DATE(); 周期码:PERIOD; 函数码:PERIOD();'
  const bars=[day('2026-01-02',1),day('2026-01-12',3)].map(input)
  // Two sparse DAILY bars; never infer monthly or weekly for TDX from the gap.
  expect(engine.evaluate(dates,bars,{dialect:tdx,seriesTimeframe:'1D'}).outputs.map(o=>o.data)).toEqual([[1260102,1260112],[1260102,1260112],[5,5],[5,5]])
  expect(engine.evaluate(dates,bars).outputs.map(o=>o.data)).toEqual([[20260102,20260112],[20260102,20260112],[103,103],[103,103]])
  for (const [tf,key,code] of [['1W','2026-08-31',6],['1M','2026-09',7]] as const) {
    const periodBar={...day(key,125),periodEndDate:'2026-09-02'}
    const chart=evaluateFormulaChart({timeframe:tf,bars:[periodBar],formulas:[definition('新',dates,tdx),definition('旧',dates,legacy,2)]})
    expect(chart[0].lines.map(l=>l.points[0].value)).toEqual([1260902,1260902,code,code]); expect(chart[0].lines[0].points[0].timestamp).toBe(Date.parse((tf==='1M'?key+'-01':key)+'T00:00:00Z'))
    expect(chart[1].lines.map(l=>l.points[0].value)).toEqual([tf==='1M'?20260901:20260831,tf==='1M'?20260901:20260831,101,101]);
    const oldRecording=evaluateFormulaChart({timeframe:tf,bars:[day(key,125)],formulas:[definition('日历',dates,tdx),definition('数值','量:VOL;',tdx,2)]})
    // 缺已披露的末交易日 → 日期行整段留空并按行说明，不得拿图表分组键冒充末交易日（V14-FORMULA-CTX-01）。
    expect(oldRecording[0].error).toBeNull()
    expect(oldRecording[0].unsupported?.every(item=>item.kind==='runtime')).toBe(true)
    expect(oldRecording[0].unsupported?.map(item=>item.reason).join('；')).toMatch(/末.*交易日|末日/)
    expect(oldRecording[0].lines.slice(0,2).map(l=>l.points[0].value)).toEqual([null,null])
    expect(oldRecording[0].lines.slice(2).map(l=>l.points[0].value)).toEqual([code,code])
    expect(oldRecording[1].lines[0].points[0].value).toBe(1.25)
  }
  // FROMOPEN 是 pending 能力：日/周/月线没有盘中时钟 → 该行整段留空并按行说明，不得静默返回假值。
  for (const use of ['FROMOPEN','FROMOPEN()']) {
    const pending=engine.evaluate(`开盘:${use};`,bars,{dialect:tdx})
    expect(pending.outputs[0].data.every(value=>Number.isNaN(value)),use+' 无盘中时钟应整行留空').toBe(true)
    expect(pending.unsupported?.[0].kind,use).toBe('runtime')
    expect(pending.unsupported?.[0].reason,use).toMatch(/FROMOPEN.*盘中/)
  }
  expect(engine.evaluate('FROMOPEN:=3; A:FROMOPEN;',bars).outputs[0].data).toEqual([3,3])
})

it('DIA-CALENDAR component dates and a recomputed recording use the last disclosed day, not the axis key', () => {
  const rows=[day('2026-08-31',100),day('2026-09-02',25)]
  const replay=observationBars({ dailyBars:rows } as Parameters<typeof observationBars>[0],'1W',true)!
  expect(replay.bars[0].date).toBe('2026-08-31'); expect(replay.bars[0].volume).toBe(125)
  const formula='日:DATE; 年:YEAR; 月:MONTH(); 号:DAY; 周几:WEEKDAY();'
  const chart=evaluateFormulaChart({timeframe:'1W',bars:replay.bars,formulas:[definition('时间',formula,tdx)]})
  expect(chart[0].lines.map(l=>l.points[0].value)).toEqual([1260902,2026,9,2,3]); expect(aggregateDailyBars(rows,'1W')[0].volume).toBe(125)
  expect(engine.evaluate('日:WEEKDAY;', [input(day('2026-09-06',10))],{dialect:tdx}).outputs[0].data).toEqual([0])
})

it('DIA-AUX helpers own their dialect after resampling in both preview and chart', async () => {
  const rows=[day('2026-08-31',125),day('2026-09-02',90)]
  const helper='QT:VOL; PC:PERIOD; DT:DATE;', root='自身:VOL; 手:"LOTS.QT#WEEK"; 股:"SHARES.QT#WEEK"; 周码:"LOTS.PC#WEEK"; 末日:"LOTS.DT#WEEK";'
  const helpers=[{...definition('LOTS',helper,tdx,1),enabled:false},{...definition('SHARES',helper,undefined,2),enabled:false}]
  for (const dialect of [legacy,tdx] as const) {
    const expected=[dialect===tdx?[1.25,lots90]:[125,90],[1.25,lots215],[125,215],[6,6],[1260831,1260902]]
    const plot=evaluateFormulaChart({bars:rows,formulas:[...helpers,definition('主体',root,dialect,3)]}); expect(plot).toHaveLength(1); expect(plot[0].error).toBeNull();expect(plot[0].lines.map(l=>l.points.map(p=>p.value))).toEqual(expected)
    const prev=evaluateOnBars(await bundleEngineProvider(), {source:root,dialect,bars:rows.map(input),dates:rows.map(r=>r.date),auxiliaryFormulas:{LOTS:{source:helper,dialect:tdx,parameters:[]},SHARES:helper},limit:10}); expect(prev.ok && prev.outputs.map(o=>o.data)).toEqual(expected)
  }
})

async function sandbox() {
  const root=await mkdtemp(join(tmpdir(),'trainer-dialect-')), path=join(root,'db.sqlite'); const dir=join(root,'vipdoc','sh','lday'); await mkdir(dir,{recursive:true}); const buf=Buffer.alloc(64)
  for (const [i,date,volume] of [[0,20260831,125],[1,20260902,90]]) { const p=i*32; buf.writeUInt32LE(date,p); for (const j of [4,8,12,16]) buf.writeUInt32LE(1000,p+j); buf.writeFloatLE(10*volume,p+20);buf.writeUInt32LE(volume,p+24) }
  await writeFile(join(dir,'sh600519.day'),buf); let db=new DatabaseSync(path)
  db.exec(`CREATE TABLE formulas (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL, placement TEXT NOT NULL, source TEXT NOT NULL, enabled INTEGER NOT NULL, builtin INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, parameters_json TEXT NOT NULL DEFAULT '[]'); INSERT INTO formulas VALUES(13,'SHARES','保留','sub','QT:VOL;',0,0,'old','old','[]'),(17,'SAMPLE','内置','main','Q:VOL;',0,1,'old','old','[]');`)
  const boot=()=>{migrateDatabase(db); const app=Fastify(); registerFormulaRoutes(app,{host:'127.0.0.1',port:0,databasePath:path,tdxRoot:root},db);return app}; let app=boot()
  return {get db(){return db},get app(){return app},async reopen(){await app.close();db.close();db=new DatabaseSync(path);app=boot()},async close(){await app.close();db.close();await rm(root,{recursive:true,force:true})}}
}

it('DIA-STORE migration and partial writes preserve versions and reject unknown dialects', async () => {
  const s=await sandbox(); try {
    const create=(data:Record<string,unknown>)=>s.app.inject({method:'POST',url:'/api/formulas',payload:{name:'LOTS',source:'QT:VOL;',...data}})
    const put=(id:number,data:Record<string,unknown>)=>s.app.inject({method:'PUT',url:'/api/formulas/'+id,payload:data})
    const old={id:13,name:'SHARES',description:'保留',placement:'sub',source:'QT:VOL;',enabled:false,builtin:false,createdAt:'old',updatedAt:'old',parameters:[],dialect:legacy}
    expect((await s.app.inject('/api/formulas/13')).json()).toMatchObject(old)
    for(const bad of [null,0,'tdx','tdx-a-share-v2','']) {expect((await create({dialect:bad})).statusCode).toBe(400);expect((await put(13,{description:'不要存',dialect:bad})).statusCode).toBe(400)}
    expect((await put(17,{dialect:tdx})).statusCode).toBe(403); expect((await put(17,{enabled:true})).statusCode).toBe(200)
    const saved=await create({dialect:tdx}); expect(saved.statusCode).toBe(201);const id=saved.json().id; expect((await put(id,{enabled:false})).json()).toMatchObject({enabled:false,dialect:tdx});
    expect((await create({name:'DEFAULT'})).json().dialect).toBe(legacy);await s.reopen(); await s.reopen();expect((await s.app.inject('/api/formulas/13')).json()).toMatchObject(old);expect((await s.app.inject('/api/formulas')).json().formulas.find((f:FormulaView)=>f.id===id)).toMatchObject({dialect:tdx,enabled:false})
    expect((await put(id,{dialect:legacy})).json().dialect).toBe(legacy)
  } finally {await s.close()}
})

it('DIA-API draft stored and CLI probes use the declared units without writing the library', async () => {
  const s=await sandbox(); try {
    const src='QT:VOL; REFQ:"SHARES.QT#DAY";'; const saved=await s.app.inject({method:'POST',url:'/api/formulas',payload:{name:'LOCAL',source:src,dialect:tdx}});expect(saved.statusCode).toBe(201)
    const evaluate=(fields:Record<string,unknown>)=>s.app.inject({method:'POST',url:'/api/formulas/evaluate',payload:{code:'600519',...fields}});const before=s.db.prepare('SELECT * FROM formulas ORDER BY id').all()
    for (const fields of [{source:src,dialect:tdx},{formulaId:saved.json().id}]) {const response=await evaluate(fields); expect(response.json()).toMatchObject({ok:true,outputs:[{data:[1.25,lots90]},{data:[125,90]}]})}
    expect((await evaluate({formulaId:saved.json().id,dialect:legacy})).statusCode).toBe(400); expect((await evaluate({source:src,dialect:'future-v2'})).statusCode).toBe(400)
    expect((await s.app.inject({method:'POST',url:'/api/formulas/validate',payload:{source:src,dialect:'future-v2'}})).statusCode).toBe(400)
    const address=await s.app.listen({port:0,host:'127.0.0.1'}); const cli=fileURLToPath(new URL('../../scripts/formula-agent.mjs',import.meta.url)); const {stdout}=await promisify(execFile)(process.execPath,[cli,'evaluate','--base',address,'--code','600519','--source',src,'--dialect',tdx]); expect(JSON.parse(stdout)).toMatchObject({ok:true,outputs:[{data:[1.25,lots90]},{data:[125,90]}]})
    expect(s.db.prepare('SELECT * FROM formulas ORDER BY id').all()).toEqual(before)
  } finally {await s.close()}
})

it('DIA-CALENDAR incremental callers cannot silently continue a TDX result as legacy', () => {
  const series=[day('2026-08-31',125),day('2026-09-02',90)].map(input), opts={dialect:tdx,seriesTimeframe:'1D'} as const
  const first=engine.evaluate('量:VOL;',series.slice(0,1),opts)
  expect(()=>engine.evaluateIncremental('量:VOL;',series,first)).toThrow(/方言|dialect/)
  expect(engine.evaluateIncremental('量:VOL;',series,first,opts).outputs[0].data).toEqual([1.25,lots90]);expect(()=>engine.evaluate('量:VOL;',series,{dialect:'unexpected' as typeof tdx})).toThrow(/方言/)
})

it('DIA-STORE sidecar failure rolls back the definition; delete leaves no inherited version', async () => {
  const s=await sandbox(); try {
    const create=(name:string,dialect:string)=>s.app.inject({method:'POST',url:'/api/formulas',payload:{name,dialect,source:'QT:VOL;'}})
    // The migration must leave pre-existing definition rows byte-for-byte intact.
    expect(s.db.prepare('SELECT * FROM formulas WHERE id=13').get()).not.toHaveProperty('dialect')
    s.db.exec(`CREATE TRIGGER refuse_version BEFORE INSERT ON formula_dialects BEGIN SELECT RAISE(ABORT,'dialect test fault'); END`)
    expect((await create('FAILSAVE',tdx)).statusCode).toBe(500); expect(s.db.prepare("SELECT id FROM formulas WHERE name='FAILSAVE'").get()).toBeUndefined()
    expect((await s.app.inject({method:'PUT',url:'/api/formulas/13',payload:{description:'不可见',dialect:tdx}})).statusCode).toBe(500);expect((await s.app.inject('/api/formulas/13')).json()).toMatchObject({description:'保留',dialect:legacy,updatedAt:'old'})
    s.db.exec('DROP TRIGGER refuse_version');const made=await create('REUSE',tdx);expect(made.statusCode).toBe(201);expect((await s.app.inject({method:'DELETE',url:'/api/formulas/'+made.json().id})).statusCode).toBe(204);expect(s.db.prepare('SELECT * FROM formula_dialects').all()).toHaveLength(0);expect((await create('REUSE',legacy)).json().dialect).toBe(legacy)
  } finally {await s.close()}
})

it('DIA-AUX an already aggregated axis cannot manufacture day, week or cross-month detail for a TDX helper', () => {
  const bars=[{...input(day('2026-08-31',215)),periodEndTimestamp:midnight('2026-09-02')}]
  const helpers={LOTS:{dialect:tdx,source:'Q:VOL; PC:PERIOD;'},OLD:'Q:VOL;'} as const
  for (const dialect of [legacy,tdx] as const) {
    for(const [seriesTimeframe,suffix] of [['1W','DAY'],['1W','MONTH'],['1M','DAY'],['1M','WEEK']] as const) {
      expect(()=>engine.evaluate(`码:"LOTS.PC#${suffix}";`,bars,{dialect,seriesTimeframe,auxiliaryFormulas:helpers})).toThrow(/已聚合.*日线明细/)
    }
    expect(engine.evaluate('码:"LOTS.PC#WEEK"; 手:"LOTS.Q#WEEK";',bars,{dialect,seriesTimeframe:'1W',auxiliaryFormulas:helpers}).outputs.map(o=>o.data)).toEqual([[6],[lots215]])
  }
  expect(()=>engine.evaluate('码:"WRAP.Q#WEEK";',bars,{seriesTimeframe:'1M',auxiliaryFormulas:{...helpers,WRAP:'Q:"LOTS.PC#WEEK";'}})).toThrow(/已聚合.*日线明细/)
  // An all-legacy call keeps the old #DAY identity behavior on the same input.
  expect(engine.evaluate('股:"OLD.Q#DAY";',bars,{seriesTimeframe:'1W',auxiliaryFormulas:helpers}).outputs[0].data).toEqual([215]); expect(()=>engine.evaluate('错:"MACD.DIF#WEEK";',bars,{dialect:tdx,seriesTimeframe:'1M'})).toThrow(/已聚合.*日线明细/)
})

// Run the server's bundled evaluator and the browser projection, not a mock calculator.
async function referencePaths(rows: ReturnType<typeof day>[], timeframe: '1D'|'1W'|'1M', root: FormulaView, helpers: FormulaView[]) {
  const preview = evaluateOnBars(await bundleEngineProvider(), { source: root.source, dialect: root.dialect, timeframe,
    bars: rows.map(input), dates: rows.map(r => r.date), limit: 20,
    auxiliaryFormulas: Object.fromEntries(helpers.map(h => [h.name, {source:h.source, dialect:h.dialect, parameters:[]}])) })
  const plot = evaluateFormulaChart({ bars:rows, timeframe, formulas:[...helpers.map(h => ({...h, enabled:false})), root] })[0]!
  return { preview:preview.ok ? preview.outputs.map(l => l.data) : preview.error.message,
    chart:plot.error ?? plot.lines.map(l => l.points.map(p => p.value)) }
}

it('DIA-PREFIX a lone unfinished period evaluates the helper on each visible prefix', async () => {
  const rows = [day('2026-07-06',125),day('2026-07-07',90)], helper = definition('LOTS','Q:MA(VOL,1);',tdx)
  for (const suffix of ['WEEK','MONTH']) for (const n of [1,2]) {
    const values = [[1.25,lots215].slice(0,n)]
    expect(await referencePaths(rows.slice(0,n),'1D',definition('主体',`有效:"LOTS.Q#${suffix}";`,tdx,3),[helper])).toEqual({preview:values,chart:values})
  }
})

it('DIA-AXIS mixed wrappers mark just the true last weekly bar without changing legacy-only references', async () => {
  const rows = ['2026-07-06','2026-07-13','2026-07-20'].map(d => day(d,125))
  const helpers = [definition('LEAF','Q:ISLASTBAR;',tdx),definition('WRAP','Q:IF(1,"LEAF.Q#WEEK",0);',legacy,2),definition('OLD','{ 对照文字，不引用："LEAF.Q#WEEK" } Q:ISLASTBAR;',legacy,3)]
  // WRAP's actual reference counts; the comment in OLD and unused registry entries must not opt in OLD.
  const root = definition('主体','直:"LEAF.Q#WEEK"; 包:"WRAP.Q#WEEK"; 原:"OLD.Q#WEEK";',legacy,4)
  const values = [[0,0,1],[0,0,1],[0,1,1]]
  expect(await referencePaths(rows,'1W',root,helpers)).toEqual({preview:values,chart:values})
})

it('DIA-AXIS a TDX caller cannot obtain daily detail through a legacy monthly wrapper', async () => {
  const rows=[day('2026-07-01',1000)]
  for (const leaf of ['OLD.Q','MACD.DIF']) {
    const helpers=[definition('OLD','Q:VOL;',legacy),definition('WRAP',`Q:"${leaf}#DAY";`,legacy,2)]
    const actual=await referencePaths(rows,'1M',definition('主体','值:"WRAP.Q#MONTH";',tdx,3),helpers)
    for(const failure of Object.values(actual)) expect(failure).toEqual(expect.stringMatching(/已聚合.*#DAY.*日线明细/))
  }
  const raw=await referencePaths(rows,'1M',definition('主体','值:"WRAP.Q#MONTH";',legacy,3),[definition('OLD','Q:VOL;',legacy),definition('WRAP','Q:"OLD.Q#DAY";',legacy,2)])
  expect(raw).toEqual({preview:[[1000]],chart:[[1000]]})
})

it('DIA-NOTICES a failing sibling cannot conceal the public-label warning', () => {
  const render=evaluateFormulaChart({bars:[day('2026-07-06',125)],timeframe:'1W',publishedLabelOnly:true,
    formulas:[definition('公开日期','日:DATE;',tdx),definition('盘中','时:FROMOPEN;',tdx,2)]})
  expect(render[0]!.lines[0]!.points[0]!.value).toBe(1260706)
  const status=formulaChartStatus(render); expect(status).toContain('FROMOPEN'); expect(status).toContain('已披露的周标签')
})

it('DIA-REPLAY an old fallback group key is not proof of any optional imported period end', () => {
  const fallback = {...day('2026-07-06',125),periodEndDate:'2026-07-31'}
  const state = { dailyBars:null, fallback:{timeframe:'1W',bars:[fallback]} } as Parameters<typeof observationBars>[0]
  const bars=observationBars(state,'1W',true)!.bars
  const plots=evaluateFormulaChart({bars,timeframe:'1W',formulas:[definition('日期','日:DATE;',tdx),definition('数量','量:VOL;',tdx,2)]})
  expect(plots[0]!.error).toBeNull()
  expect(plots[0]!.unsupported?.every(item=>item.kind==='runtime')).toBe(true)
  expect(plots[0]!.unsupported?.map(item=>item.reason).join('；')).toMatch(/缺少.*末交易日/)
  expect(plots[0]!.lines[0]!.points[0]!.value).toBeNull()
  expect(plots[1]!.lines[0]!.points[0]!.value).toBe(1.25)
  expect(fallback.periodEndDate).toBe('2026-07-31') // projection must not alter the recording
})

it('DIA-REPLAY missing checkpoint disclosure cannot certify an imported daily extension', () => {
  const daily={...day('2026-07-07',125),periodEndDate:'2026-08-31'}
  const week=formulaCalendarPolicy(null,'1W'), month=formulaCalendarPolicy(null,'1M')
  expect(week.includePeriodEnd).toBe(false); expect(month.blocked).toContain('未记录')
  const projected=aggregateDailyBars([daily],'1W',week.includePeriodEnd)
  expect(projected[0]).not.toHaveProperty('periodEndDate');expect(daily.periodEndDate).toBe('2026-08-31')
})

it('DIA-PROVENANCE distinguish confirmed public time from ambiguous random metadata', () => {
  const normal=replayFactsFixture().checkpoints[0]!.training!.training
  const range = {version:1,mode:'random',requestedStart:normal.startDate,requestedEnd:null,startDate:normal.startDate,endDate:normal.plannedEnd,barCount:22,sourceFingerprint:'fixture',notes:[]} as const
  for (const flags of [undefined,{}, {hideTime:false}, {dimension:'random_stock'}, {dimension:'unknown',hideTime:false}]) {
    const meta = {...normal, tier:'RANGE', range, random:flags} as unknown as TrainingMeta
    expect(formulaCalendarPolicy(meta,'1M').blocked).toContain('未记录');expect(formulaCalendarPolicy(meta,'1W').includePeriodEnd).toBe(false)
  }
  const publicTime={...normal,random:{dimension:'random_stock',hideTime:false,hideStock:true}} as TrainingMeta
  expect(formulaCalendarPolicy(publicTime,'1M')).toEqual({publishedLabelOnly:false,includePeriodEnd:true,blocked:null})
  expect(formulaCalendarPolicy({...publicTime,random:{...publicTime.random!,hideTime:true}},'1M').blocked).toContain('隐藏时间')
})
