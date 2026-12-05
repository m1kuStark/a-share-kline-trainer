import { expect, it } from 'vitest'
import { tdxMA } from '../../web/src/formula-engine/interpreter/functions/math'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { auditColumn, witness } from '../../docs/verification/2026-12/M9-NATIVE-MA-01/native.mjs'

const engine = new FormulaEngine()
const tdx = { dialect: 'tdx-a-share-v1' as const }
const bars = (closes: number[], volumes = closes.map(()=>100)) => closes.map((close,i)=>({
  open:close, high:close+1, low:close-1, close, volume:volumes[i], timestamp:Date.UTC(2026,0,i+1),
}))
const series = (source:string, closes:number[]) => engine.evaluate(source,bars(closes),tdx).outputs[0].data

it('TMA-PRINT adds the newest sample first with binary32 inputs, sum and quotient only in the TDX dialect',()=>{
  // At 2^24 the next binary32 is 2^24+2. Two separate +1 operations tie down; adding 1+1 first survives.
  expect(series('X:MA(C,3);',[1,1,16777216])).toEqual([NaN,NaN,5592405.5])
  expect(series('X:MA(C,3);',[16777216,1,1])).toEqual([NaN,NaN,5592406])
  expect(series('X:MA(C,2);',[16777217,-16777216])).toEqual([NaN,0])
  // Existing DIA-PREFIX requires MA(X,1) to be the input, not a precision conversion.
  expect(series('X:MA(C,1);',[2.15,16777217])).toEqual([2.15,16777217])
  expect(series('X:MA(C,3);',[1,2,2])).toEqual([NaN,NaN,1.6666666269302368])
  expect(engine.evaluate('X:MA(C,3);',bars([1,1,16777216])).outputs[0].data).toEqual([NaN,NaN,5592406])
  const data=bars([12],[7622006]); expect(engine.evaluate('X:VOL;',data,tdx).outputs[0].data).toEqual([76220.0625]);expect(data[0].volume).toBe(7622006)
})

it('TMA-WINDOW resolves N at the observed bar and does not replace missing periods or samples',()=>{
  const prices=[2,7,3,9,4]; const expr='X:MA(C,IF(C>4,2,3));'
  const expected=[NaN,4.5,4,6,5.333333492279053]
  expect(series(expr,prices)).toEqual(expected)
  for(let n=1;n<prices.length;n++) expect(series(expr,prices.slice(0,n))).toEqual(expected.slice(0,n))
  expect(series('X:MA(C,REF(1,1));',[8,6,4])).toEqual([NaN,6,4])
  expect(series('X:MA(IF(C=3,DRAWNULL,C),2);',[2,7,3,9,4])).toEqual([NaN,4.5,NaN,NaN,6.5])
  for(const n of ['0','-1','1.5']) expect(()=>series(`X:MA(C,${n});`,prices)).toThrow(/MA.*正整数/)
  expect(series('X:MA(C,10000);',prices)).toEqual(prices.map(()=>NaN))
})

it('TMA-PARAM uses the trial length without mutating the default, retaining all leading empty cells',()=>{
  const source='PAVG:MA(C,N); PREVOL:REF(MA(V,N),1);', data=bars([10,11,12,13],[10000000,10000000,10000008,10000000]);
  const options={...tdx,parameters:[{name:'N',min:1,max:60,defaultValue:5}]}
  const a=engine.evaluate(source,data,{...options,parameterOverrides:{N:3}}).outputs
  expect(a.map(l=>l.data)).toEqual([[NaN,NaN,11,12],[NaN,NaN,NaN,100000.0234375]])
  expect(engine.evaluate(source,data,options).outputs.map(l=>l.data)).toEqual([Array(4).fill(NaN),Array(4).fill(NaN)])
})

it('TMA-WITNESS distinguishes printed digits, matched warmup masks and a displaced zero',()=>{
  const dates=['d1','d2','d3'], native=['','','100000.02']
  expect(auditColumn(dates,native,[NaN,NaN,100000.0234375])).toMatchObject({compared:1,bothEmpty:2,firstFinite:3,printedDifferences:0,maskDifferences:0,first:null})
  expect(auditColumn(dates,native,[NaN,0,100000.03])).toMatchObject({compared:1,bothEmpty:1,printedDifferences:1,maskDifferences:1,first:{kind:'mask',date:'d2'}})
  // Half-way exactly, different printed text: the stricter witness must not silently count it as equal.
  expect(auditColumn(['d'],['1.12'],[1.125])).toMatchObject({printedDifferences:1,outsideHalf:0})
  expect(()=>auditColumn(['d'],[''],[Infinity])).toThrow();expect(()=>auditColumn(['d'],[''],[])).toThrow()
})

const nativeDir=process.env.M9_NATIVE_MA_DIR
if(nativeDir){
  it('TMA-LOCAL matches three verified native columns on every date and rejects single-cell controls',()=>{
    const r=witness(nativeDir);expect(r.ok).toBe(true)
    for(const mutation of ['cent','mask']){const n=witness(nativeDir,mutation);expect(n.ok).toBe(false);const a=Object.values(n.scoped) as ReturnType<typeof auditColumn>[];expect(a.reduce((s,v)=>s+v.printedDifferences+v.maskDifferences,0)).toBe(1)}
  })
}

it('TMA-AXIS ignores phantom warmup slots and emits one value for each disclosed bar',()=>{
  const positive=[10,10,10,10,10,10]
  // COUNT may expose more warmup slots than the short quote prefix. Neither operand defines the time axis.
  for(let length=1;length<=6;length++) {
    const input=positive.slice(0,length)
    expect(series('X:MA(COUNT(C>0,5),2);',input)).toEqual([NaN,NaN,NaN,NaN,NaN,5].slice(0,length))
    expect(series('X:MA(C,COUNT(C>0,5));',input)).toEqual([NaN,NaN,NaN,NaN,10,10].slice(0,length))
    expect(series('X:MA(COUNT(C>0,5),COUNT(C>0,5));',input)).toEqual(Array(length).fill(NaN))
  }
  expect(tdxMA([2],[1,1,1],3)).toEqual([2,NaN,NaN])
  expect(tdxMA([2,4,6],[1],3)).toEqual([2,NaN,NaN])
  // A length discrepancy outside the disclosed axis cannot make an unrelated future period fail validation.
  expect(tdxMA([2,4,6],[1,2,-1],2)).toEqual([2,3])
})
