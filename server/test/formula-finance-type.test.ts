import Fastify from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { registerApi } from '../src/api.js'
import { migrateDatabase } from '../src/db.js'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import type { FormulaEvaluationOptions } from '../../web/src/formula-engine/crossPeriod'

const engine = new FormulaEngine(), tdx = 'tdx-a-share-v1', legacy = 'trainer-legacy'
const bars = [2, 3, 4].map(d => ({timestamp: Date.UTC(2025,0,d), open:d, high:d, low:d, close:d, volume:100}))
const spec = 'KIND:FINANCE(3); MAINOK:FINANCE(3)=1; BJOK:FINANCE(3)=2; GEMOK:FINANCE(3)=3; STAROK:FINANCE(3)=4;'
function options(code:string, market?:string): FormulaEvaluationOptions {
  const stockContext = { code, ...(market === undefined ? {} : {market}), name:'', industry:null }
  return {dialect:tdx, seriesTimeframe:'1D', contextMode:'standalone', stockContext}
}
function read(src:string, opt:FormulaEvaluationOptions) { return engine.evaluate(src,bars,opt).outputs.map(o=>o.data) }
const repeated = (n:number) => bars.map(()=>n)
/**
 * V14-FORMULA-CTX-01：身份无法核实（FINANCE(3)）改为按行留空——不再整条报错。
 * 仍须守住三件事：不得出任何品种类型值（留空，不得出现假值）、依赖报告仍如实列出该缺项、
 * 诊断原因不得泄露证券代码/名称。
 */
function denied(src:string, opt:FormulaEvaluationOptions, origin='root') {
  const result = engine.evaluate(src,bars,opt)
  expect(result.outputs.flatMap(output=>output.data).every(value=>Number.isNaN(value)),'身份无法核实时不得出任何品种类型值').toBe(true)
  const report = engine.inspectDependencies(src,opt,undefined,bars.at(-1))
  expect(report.firstMissing).toBeNull()
  expect(report.items).toContainEqual(expect.objectContaining({field:'FINANCE(3)',origin,state:'unavailable'}))
  const diagnostics = result.unsupported ?? []
  expect(diagnostics.some(item=>item.kind==='runtime'),'身份无法核实必须按行标出').toBe(true)
  // 隐藏身份时（遮蔽/回放/无上下文）诊断原因不得泄露证券代码/名称；
  // 身份由调用方明确提供时，引擎回显调用方自己给的代码前缀不构成身份泄露。
  const hidden = opt.contextMode === 'masked' || opt.contextMode === 'replay' || !opt.stockContext
  const code = opt.stockContext?.code
  if (hidden && code) for (const item of diagnostics) expect(item.reason).not.toContain(code)
}

describe('FINANCE(3) instrument and dialect contract', () => {
  it('returns the official board and four independent predicates on every bar', () => {
    // Public contract, not BOARD_TYPE or captured terminal values. The original four also work without a venue.
    for (const [code,market,expected] of [['600036','sh',1],['920002','bj',2],['300750','sz',3],['688981','sh',4],
      ['601318','sh',1],['603986','sh',1],['605499','sh',1],['001200','sz',1],['002594','sz',1],['003816','sz',1],['301269','sz',3]] as const) {
      for (const opt of [options(code,market), options(code)]) {
        expect(read(spec,opt),code).toEqual([expected,...[1,2,3,4].map(n=>Number(n===expected))].map(repeated))
        expect(engine.inspectDependencies(spec,opt).items).toEqual([expect.objectContaining({field:'FINANCE(3)',state:'available'})])
      }
    }
    // Boundary probes: test assigned product ranges, not claims that these tickers are listed.
    for (const [code,market,kind] of [['004000','sz',1],['309799','sz',3],['000001','sz',1]] as const)
      expect(read('KIND:FINANCE(3);',options(code,market))).toEqual([repeated(kind)])
  })
  it('rejects ambiguous or unverified instrument identities in both execution and inspection', () => {
    for (const [code,market] of [['000001',undefined],['000300',undefined],['000001','sh'],['600036','sz'],['688981','bj'],['300750','sh'],['920002','sz'],
      ['688981','hk'],['688981',''],['6889817','sh'],['300X00','sz'],['300','sz'],['688981\n','sh'],['000000','sz'],['001100','sz'],['309800','sz'],
      ['689009','sh'],['604123','sh'],['510300','sh'],['000001','bj'],['899050','bj'],['430047','bj'],['831961','bj'],['921001','bj']] as const)
      denied('KIND:FINANCE(3);',options(code,market))
  })
  it('retains the legacy convention for explicit and unversioned formulas', () => {
    for (const dialect of [undefined,legacy] as const) for (const [code,value] of [['600036',1],['300750',2],['688981',3],['920002',4],['831961',4],['000001',1]] as const) {
      const opt={...options(code),dialect}
      expect(read('KIND:FINANCE(3);',opt)).toEqual([repeated(value)])
      expect(engine.inspectDependencies('KIND:FINANCE(3);',opt).items[0].state).toBe('available')
    }
  })
  it('uses the callee dialect for both its value and dependency item', () => {
    const helper='KIND:FINANCE(3);', src='KK:"BOARDS.KIND#DAY";'
    for (const [caller,callee,expected] of [[tdx,legacy,2],[tdx,undefined,2],[legacy,tdx,3]] as const) {
      const opt:FormulaEvaluationOptions={...options('300750','sz'),contextMode:'training',dialect:caller,auxiliaryFormulas:{BOARDS:callee?{source:helper,dialect:callee}:helper}}
      expect(read(src,opt)).toEqual([repeated(expected)])
      const ambiguous={...opt,stockContext:options('000001','sh').stockContext}
      if(callee===tdx) denied(src,ambiguous,'helper')
      else { expect(read(src,ambiguous)).toEqual([repeated(1)]); expect(engine.inspectDependencies(src,ambiguous).items).toEqual([expect.objectContaining({field:'FINANCE(3)',origin:'helper',state:'available'})]) }
    }
  })
  it('keeps the exchange in a disclosed step but denies identity in masked and replay modes', () => {
    const src='KIND:FINANCE(3);', identified={...options('000001','sz'),contextMode:'training' as const}
    expect(read(src,identified)).toEqual([repeated(1)]); denied(src,{...options('000001','sh'),contextMode:'training'}); denied(src,{...identified,stockContext:undefined})
    expect(engine.inspectDependencies('X:HYBLOCK;', {...identified,stockContext:{...identified.stockContext!,industry:{name:'现势行业'}}}).items[0].state).toBe('unavailable')
    for(const dialect of [tdx,legacy] as const) for(const contextMode of ['masked','replay'] as const) denied(src,{...identified,dialect,contextMode})
  })
  it('keeps two same-code markets distinct through the actual context and evaluate routes', async () => {
    const root=await mkdtemp(join(tmpdir(),'finance-type-')), db=new DatabaseSync(':memory:'), app=Fastify()
    try {
      // One observed bar per path. Neither price nor the stock name is used as the board oracle.
      for(const [venue,cents] of [['sh',215000],['sz',1025]] as const){const path=join(root,'vipdoc',venue,'lday');await mkdir(path,{recursive:true});const b=Buffer.alloc(32);[20250102,cents,cents,cents,cents].forEach((n,i)=>b.writeInt32LE(n,i*4));b.writeUInt32LE(100,24);await writeFile(join(path,venue+'000001.day'),b)}
      const namesDir=join(root,'T0002','hq_cache'), names=Buffer.alloc(80); names.write('000001'); names.write('SZBANK',31);await mkdir(namesDir,{recursive:true});await writeFile(join(namesDir,'szs.tnf'),names)
      migrateDatabase(db);await registerApi(app,{host:'127.0.0.1',port:0,tdxRoot:root,databasePath:':memory:'},db)
      const get=async(symbol:string)=>(await app.inject('/api/formulas/context?code='+symbol)).json()
      const evalCode=async(code:string,source:string)=>{const r=await app.inject({method:'POST',url:'/api/formulas/evaluate',payload:{code,source,dialect:tdx,timeframe:'1D'}});expect(r.statusCode).toBe(200);return r.json()}
      expect(await get('sz000001')).toMatchObject({code:'000001',market:'sz',name:'SZBANK'})
      expect(await get('sh000001')).toMatchObject({code:'000001',market:'sh',name:'000001'})
      expect((await get('000001')).market).toBeUndefined()
      expect((await evalCode('sz000001',"P:CLOSE; K:FINANCE(3); N:NAMELIKE('SZ');")).outputs.map((o:{data:number[]})=>o.data)).toEqual([[10.25],[1],[1]])
      // V14-FORMULA-CTX-01：身份无法核实改为按行留空：响应成功，但该行必须留空；依赖报告仍如实列出该缺项。
      for(const symbol of ['sh000001','000001']) {const r=await evalCode(symbol,'K:FINANCE(3);');expect(r.ok).toBe(true);expect(r.outputs[0].data).toEqual([null]);expect(r.dependencies).toMatchObject({firstMissing:null,items:[{field:'FINANCE(3)',state:'unavailable'}]})}
      expect((await evalCode('sh000001','P:CLOSE;')).outputs[0].data).toEqual([2150])
      // Do not borrow Shenzhen's name for a Shanghai index which has no name source here.
      // V14-FORMULA-CTX-01：取不到名称改为按行留空 → 没有首缺；但不得借用深市名称（必须留空，不得出 1）。
      const namelike=await evalCode('sh000001',"N:NAMELIKE('SZ');");expect(namelike.dependencies.firstMissing).toBeNull();expect(namelike.outputs[0].data).toEqual([null])
    } finally {await app.close();db.close();await rm(root,{recursive:true,force:true})}
  })
})

it('keeps both helper bases once regardless of declaration order', () => {
  const opt:FormulaEvaluationOptions={...options('300750','sz'),contextMode:'training',auxiliaryFormulas:{
    OLDK:{source:'K:FINANCE(3);',dialect:legacy}, NEWK:{source:'K:FINANCE(3);',dialect:tdx}, OLD2:'K:FINANCE(3);'}}
  const old='A:"OLDK.K#DAY";', fresh='B:"NEWK.K#DAY";', again='C1:"OLD2.K#DAY";'
  const separate=[old,fresh].map(s=>engine.inspectDependencies(s,opt).items[0]);expect(separate[0].source).not.toBe(separate[1].source)
  let reference:ReturnType<typeof engine.inspectDependencies>|undefined
  for(const src of [old+fresh, fresh+old, again+fresh+old]){
    const outputs=Object.fromEntries(engine.evaluate(src,bars,opt).outputs.map(o=>[o.name,o.data]));expect(outputs.A).toEqual(repeated(2));expect(outputs.B).toEqual(repeated(3))
    const report=engine.inspectDependencies(src,opt);expect(report).toMatchObject({firstMissing:null,complete:true});expect(report.items).toHaveLength(1)
    for(const basis of separate){expect(report.items[0].source.split('；')).toContain(basis.source);expect(report.items[0].reason.split('；')).toContain(basis.reason)}
    expect(new Set(report.items[0].source.split('；')).size).toBe(2);expect(report.items[0].source.split('；')).toHaveLength(2)
    if(reference) expect(report).toEqual(reference); else reference=report
  }
})

it('does not disclose securities in unavailable dependency reasons', () => {
  for(const dialect of [legacy,undefined,tdx] as const){let previous:string|undefined
    for(const code of ['510300','510500']){const opt={...options(code,'sh'),dialect};const src='K:FINANCE(3);'
      denied(src,opt);const reason=engine.inspectDependencies(src,opt).items[0].reason;expect(reason.length).toBeGreaterThan(0);expect(reason).not.toContain(code)
      if(previous) expect(reason).toBe(previous);previous=reason
    }
  }
})
