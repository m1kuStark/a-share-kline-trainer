// Run independent, minimal counterfactuals against the current source in memory. No working tree edits.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {build} = require('esbuild');
const Module = require('node:module');
const entry = resolve(__dirname,'../../../../web/src/formula-engine/FormulaEngine.ts');
const bars = [2,5,3].map((close,i)=>({open:3,high:6,low:1,close,volume:100+i,timestamp:Date.UTC(2026,0,5+i)}));
const opts = {dialect:'tdx-a-share-v1',auxiliaryFormulas:{Lib:{source:'Value:C*Factor+1;',parameters:[{name:'Factor',min:1,max:9,defaultValue:4}]}}};
async function compile(change) {
  let hits = 0;
  const plugins = change ? [{name:'bounded-change',setup(ctx){ctx.onLoad({filter:change.file},({path})=>{
    const text = readFileSync(path,'utf8'); assert.equal(text.split(change.from).length,2,'mutation must match exactly one site'); hits++;
    return {contents:text.replace(change.from,change.to),loader:'ts'};
  });}}] : [];
  const {outputFiles} = await build({entryPoints:[entry],bundle:true,write:false,format:'cjs',platform:'node',plugins});
  assert.equal(hits,change?1:0);
  const m = new Module(entry); m._compile(outputFiles[0].text,entry); return new m.exports.FormulaEngine();
}
function observe(engine,item) {
  try { return engine.evaluate(item.formula,bars.slice(0,item.length||3),opts).outputs[0].data.map(v=>Number.isNaN(v)?'empty':v); }
  catch(e) { if(item.error && item.error.test(e.message)) return 'rejected'; throw e; }
}
(async()=>{
  const baseline = await compile(null), outcomes=[];
  for(const c of [
    {name:'classify a shadowed quote field as a fixed local',bound:'LANG-ORIGIN',file:/[\\/]Interpreter\.ts$/,from:'if (this.priorityFieldReader(name)) return undefined;',to:'',formula:'C:=7; Alias:=C; R:Lib.Value(Alias);',length:1,error:/固定/,expected:'rejected',wrong:[15]},
    {name:'ignore caller positions and take saved defaults',bound:'LANG-BIND',file:/[\\/]FormulaEngine\.ts$/,from:'parameterOverrides: overrides,',to:'parameterOverrides: undefined,',formula:'R:Lib.Value(2);',length:1,expected:[5],wrong:[9]},
    {name:'take the first lookback for every bar',bound:'LANG-OFFSET',file:/[\\/]Interpreter\.ts$/,from:'referencedHistory(values[0], values[1], !fixed)',to:'referencedHistory(values[0], values[1].map(() => values[1][0]), !fixed)',formula:'R:REF(C,IF(C=5,0,1));',expected:['empty',5,5],wrong:['empty',2,5]},
    {name:'treat a fixed invalid offset as a missing event',bound:'LANG-INVALID-OFFSET',file:/[\\/]functions[\\/]reference\.ts$/,from:'allowMissing && Number.isNaN(offset)',to:'Number.isNaN(offset)',formula:'R:REF(C,0/0);',length:1,error:/非负整数/,expected:'rejected',wrong:['empty']},
  ]) {
    assert.deepEqual(observe(baseline,c),c.expected,c.name+' baseline');
    const observed=observe(await compile(c),c); assert.deepEqual(observed,c.wrong,c.name+' counterfactual');
    outcomes.push({change:c.name,bound:c.bound,baseline:c.expected,counterfactual:observed,detected:true});
  }
  console.log(JSON.stringify(outcomes,null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
