// Bounded mutation probes. Each mutant is compiled in memory; no repo or fixture writes.
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs'), {resolve} = require('node:path'), Module = require('node:module')
const {build} = require('esbuild')
const entry = resolve(__dirname,'../../../../web/src/formula-engine/FormulaEngine.ts')
const inputs = ['2026-08-31','2026-09-02'].map((d,i)=>({timestamp:new Date(d+'T00:00:00').getTime(),open:10,high:10,low:10,close:10,volume:i?90:125,amount:i?900:1250}))
async function compiled(change) {
  let changed=0
  const plugins = !change ? [] : [{name:'counterfactual',setup(b){ b.onLoad({filter:change.file},args=>{
    const s=readFileSync(args.path,'utf8');assert.equal(s.split(change.from).length,2,'mutation must hit exactly one site');changed++
    return {contents:s.replace(change.from,change.to),loader:'ts'}
  })}}]
  const result=await build({entryPoints:[entry],bundle:true,write:false,platform:'node',format:'cjs',plugins});assert.equal(changed,change?1:0)
  const m=new Module(entry);m._compile(result.outputFiles[0].text,entry);return new m.exports.FormulaEngine()
}
async function main(){
  const source='手:VOL; 股:"OLD.Q#WEEK"; 末日:"NEW.DT#WEEK";'; const opts={dialect:'tdx-a-share-v1',seriesTimeframe:'1D',auxiliaryFormulas:{OLD:'Q:VOL;',NEW:{source:'DT:DATE;',dialect:'tdx-a-share-v1'}}}
  const expected=[[1.25,.9],[125,215],[1260831,1260902]], probe=eng=>eng.evaluate(source,inputs,opts).outputs.map(o=>o.data)
  assert.deepEqual(probe(await compiled(null)),expected);const results=[]
  for(const change of [
    {name:'round lots to integer',file:/interpreter[\\/]Context\.ts$/,from:'(d) => d.volume / 100',to:'(d) => Math.round(d.volume / 100)',output:0},
    {name:'inherit caller dialect',file:/[\\/]FormulaEngine\.ts$/,from:"dialect: typeof helper === 'string' ? undefined : helper.dialect",to:"dialect: options.dialect",output:1},
    {name:'use first rather than disclosed last date',file:/[\\/]crossPeriod\.ts$/,from:'last.periodEndTimestamp === undefined ? last.timestamp : last.periodEndTimestamp',to:'first.timestamp',output:2},
  ]){const actual=probe(await compiled(change))[change.output];assert.notDeepEqual(actual,expected[change.output],change.name+' was not detected');results.push({mutation:change.name,expected:expected[change.output],actual,detected:true})}
  // Restore three independently observed implementation errors; compare exact counterexamples,
  // not merely that the mutant differs in some arbitrary way.
  const tdx='tdx-a-share-v1', aux={A:{source:'Q:MA(VOL,1); L:ISLASTBAR;',dialect:tdx},OLD:'Q:VOL;'}
  const weekly=[0,7,14].map(offset=>({...inputs[0],timestamp:inputs[0].timestamp+offset*86400000}))
  for(const change of [
    {name:'evaluate an empty complete prefix',file:/[\\/]crossPeriod\.ts$/,
      from:'completeCount > 0 ? computeLine(completeBars) : []',to:'computeLine(completeBars)',
      run:e=>e.evaluate('L:"A.Q#WEEK";',inputs,{dialect:tdx,auxiliaryFormulas:aux}).outputs[0].data,
      expected:[1.25,2.15], wrong:'Cannot get constant value from empty array'},
    {name:'resample a TDX leaf from a legacy weekly wrapper again',file:/interpreter[\\/]Interpreter\.ts$/,
      from:"(this.context.dialect === 'tdx-a-share-v1' || resolver?.requiresExactAxis?.(node.indicator))",to:"this.context.dialect === 'tdx-a-share-v1'",
      run:e=>e.evaluate('L:"A.L#WEEK";',weekly,{seriesTimeframe:'1W',auxiliaryFormulas:aux}).outputs[0].data,
      expected:[0,0,1], wrong:[0,1,1]},
    {name:'forget the ancestor axis inside a legacy helper',file:/[\\/]FormulaEngine\.ts$/,
      from:'}, referenceState, exactAncestor);',to:'}, referenceState, false);',
      run:e=>e.evaluate('L:"WRAP.Q#MONTH";',[inputs[0]],{seriesTimeframe:'1M',dialect:tdx,auxiliaryFormulas:{...aux,WRAP:'Q:"OLD.Q#DAY";'}}).outputs[0].data,
      expected:'已聚合的 1M 数据不能求 #DAY，请切到日线提供日线明细',wrong:[125]},
  ]){
    const value=e=>{try{return change.run(e)}catch(err){return err.message}}
    assert.deepEqual(value(await compiled(null)),change.expected,change.name+' baseline')
    const actual=value(await compiled(change));assert.deepEqual(actual,change.wrong,change.name+' counterexample')
    results.push({mutation:change.name,expected:change.expected,actual,detected:true})
  }
  console.log(JSON.stringify({baseline:'matches independent observations',results},null,2))
}
main().catch(e=>{console.error(e);process.exitCode=1})
