import { expect, it } from 'vitest'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
const eng = new FormulaEngine(), tdx = {dialect:'tdx-a-share-v1' as const}
const bars = (closes:number[]) => closes.map((close,i)=>({timestamp:i,open:close,close,high:close,low:close,volume:100}))
it('EMA-SEED uses first valid sample in TDX only', () => {
  const b=bars([2,6,4,10]), src='X:EMA(C,3);'
  expect(eng.evaluate(src,b).outputs[0].data).toEqual([NaN,NaN,4,7])
  expect(eng.evaluate(src,b,tdx).outputs[0].data).toEqual([2,4,4,7])
  for(const period of [0,-1,1.2]) expect(()=>eng.evaluate(`X:EMA(C,${period});`,b,tdx)).toThrow(/正整数/)
})
it('EMA-FLOAT rounds only the TDX EMA input and state to binary32', () => {
  const lines=eng.evaluate('X:EMA(C,3); Y:C;',bars([1000.01,1000.02,1000.08]),tdx).outputs
  expect(lines[0].data).toEqual([1000.010009765625,1000.0150146484375,1000.0474853515625]); expect(lines[1].data[1]).toBe(1000.02)
})
it('EMA-PREFIX keeps prefixes and nested warmup independent of later bars', () => {
  const b=bars([2,6,4,10]), src='X:EMA(EMA(REF(C,1),3),3);'
  expect(eng.evaluate(src,b,tdx).outputs[0].data).toEqual([NaN,2,3,3.5]); expect(eng.evaluate(src,b.slice(0,2),tdx).outputs[0].data).toEqual([NaN,2])
  expect(eng.evaluate('X:EMA(IF(C=6,DRAWNULL,C),3);',b,tdx).outputs[0].data).toEqual([2,NaN,NaN,NaN])
  expect(eng.evaluate('X:EMA(DRAWNULL,3);',b,tdx).outputs[0].data).toEqual([NaN,NaN,NaN,NaN])
})
it('EMA-EXPR accepts deterministic fixed functions without inferring from flat prices', () => {
  const b=bars([2,6,4,10]); const lines=eng.evaluate('N0:=MAX(ABS(-2),3); A:EMA(C,N0); B:EMA(C,MAX(2,3));',b,tdx).outputs
  expect(lines.map(l=>l.data)).toEqual([[2,4,4,7],[2,4,4,7]])
  for(const n of ['C','MAX(2,C)','REF(C,0)'])expect(()=>eng.evaluate(`A:EMA(C,${n});`,bars([3,3,3]),tdx)).toThrow(/固定正整数/)
})
it('EMA-GATE rejects a displaced printed value, mask or trigger date', async () => {
  const {assertNativeParity} = await import('../../docs/verification/2026-12/M9-NATIVE-EMA-01/native-gate.mjs')
  const rows=[{date:'d1',native:[0,0,0],candidate:[0,0,0],nativeFlags:[0,0,0,0],rendered:[]},
    {date:'d2',native:[1.23,1.4,null],candidate:[1.2349,1.4,null],nativeFlags:[1,0,0,0],rendered:[{}]}]
  expect(()=>assertNativeParity(rows)).not.toThrow()
  for(const [bar,line,value] of [[1,0,1.24],[1,0,NaN],[1,2,0],[0,1,null]] as const){const changed=structuredClone(rows); changed[bar].candidate[line]=value;expect(()=>assertNativeParity(changed)).toThrow(/DIFF|DEA|MACD/)}
  const late=structuredClone(rows);late.forEach((r,i)=>r.rendered=i?[]:[{}]);expect(()=>assertNativeParity(late)).toThrow(/触发/)
})
it('EMA-PURE folds only fully constant pointwise calls',()=>{
 const b=bars([2,6,4,10]);for(const n of ['IF(1,3,4)','IFF(NOT(0),3,4)','IFN(0,3,4)','ROUND2(2.98,0)','ROUND(EXP(LN(3)))']){
  expect(eng.evaluate(`P0:=${n}; X:EMA(C,P0);`,b,tdx).outputs[0].data).toEqual([2,4,4,7]);
 }
 expect(eng.evaluate('X:EMA(C,IF(1,3,4));',b).outputs[0].data).toEqual([NaN,NaN,4,7]);
 for(const n of ['IF(1,3,C)','IF(C,3,3)','IFF(0,REF(C,0),3)'])expect(()=>eng.evaluate(`X:EMA(C,${n});`,bars([3,3,3]),tdx)).toThrow(/固定/)
})
