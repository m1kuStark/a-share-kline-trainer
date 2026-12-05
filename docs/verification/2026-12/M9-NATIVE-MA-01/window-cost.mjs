import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'
import {FormulaEngine} from '../../../../web/src/formula-engine/FormulaEngine.ts'
const engine=new FormulaEngine(), results=[]
for(const rows of [420,2000,6500]) {
  const bars=Array.from({length:rows},(_,i)=>{const close=1500+(i%83)*.03;return {open:close,high:close+1,low:close-1,close,volume:100,timestamp:i}})
  for(const period of ['10','144','BARSCOUNT(C)']) {
    const elapsed=[]
    for(let k=0;k<3;k++) {
      const t=performance.now(), r=engine.evaluate(`X:MA(C,${period});`,bars,{dialect:'tdx-a-share-v1'})
      const dt=performance.now()-t;assert.equal(r.outputs[0].data.length,rows);assert(Number.isFinite(r.outputs[0].data.at(-1)));elapsed.push(dt)
    }
    results.push({rows,period,medianMs:+elapsed.sort((a,b)=>a-b)[1].toFixed(2)})
  }
}
console.log(JSON.stringify({node:process.version,fixture:'synthetic, one MA per evaluation; three readings; not a frame-rate benchmark',results},null,2))
