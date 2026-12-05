/** Diagnostic only (batch 02, 2026-12-03). Replays every arithmetic model of kdj-precision.mjs over one
 * terminal-native monthly table of this batch — all rows, frozen and capture month reported separately.
 * Does not move the comparator, change the product, or fit coefficients. Models are copied verbatim. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {FormulaEngine} from '../../../../web/src/formula-engine/FormulaEngine.ts';
import {toMarketData} from '../../../../web/src/formulaIndicators.ts';
import {decodeScreenExport,parseScreenExport,printedDifference} from '../../../../web/src/nativeExportComparison.ts';
const sha=b=>createHash('sha256').update(b).digest('hex');
const here=p=>new URL(p,import.meta.url);
const args=process.argv.slice(2),sampleDir=args[0],code=args[1],frozenFlag=args.slice(2).find(a=>a.startsWith('--frozen-last='));
assert(sampleDir&&code&&!sampleDir.startsWith('--')&&frozenFlag&&/^\d{4}-\d{2}-\d{2}$/.test(frozenFlag.slice(14)),'Usage: node --import tsx kdj-model-audit.mjs <batchDir> <code> --frozen-last=<last frozen trading day>');
const params=[9,3,3],names=['K','D','J'],stem=`${code}-monthly-raw-KDJ-9-3-3`;
const basisBytes=readFileSync(join(sampleDir,'originals',stem+'.basis.json'));
const basis=JSON.parse(basisBytes.toString('utf8'));
assert.deepEqual(basis.parameters,params);assert.equal(basis.code,code);assert.equal(basis.period,'1M');assert.equal(basis.adjustment,'raw');
const bytes=readFileSync(join(sampleDir,'originals',stem+'.txt'));
assert.equal(sha(bytes),basis.originalSha256,'original sha256');
const table=parseScreenExport(decodeScreenExport(bytes));
assert.equal(table.code,code);
function unique(header,key){const at=header.indexOf(key);assert(at!==-1&&at===header.lastIndexOf(key),key);return at;}
const cols=names.map(k=>unique(table.headers,'KDJ.'+k));
// A blank cell is the terminal's own warm-up blank; keep it as null, never as 0.
const prints=table.rows.map(r=>cols.map(j=>r[j]===''?null:r[j]));
for(const row of prints)for(const t of row)assert(t===null||/^-?\d+\.\d{2}$/.test(t),`print format ${t}`);
const bars=table.bars.map(b=>({...b}));
const frozenLast=frozenFlag.slice(14);
const groupOf=date=>date<=frozenLast?'frozen':date.slice(0,7)===basis.capturedDate.slice(0,7)?'capture':'post-cutoff';
const id=x=>x, f=Math.fround;
// Fixed 9/3/3, no security-, price-sign-, date- or error-dependent switches. Models differ only in numeric evaluation order.
const models=[
  ['double',id,id,'sum'],['price32',f,id,'sum'],['ops32',id,f,'sum'],
  ['priceOps32_sum',f,f,'sum'],['priceOps32_split',f,f,'split'],['priceOps32_weights',f,f,'weights'],['priceOps32_increment',f,f,'increment'],
];
function schedule(bars,P,R,order,window){const smooth=(prev,v)=>{
  switch(order){case 'sum':return R(R(R(2*prev)+v)/3);case 'split':return R(R(R(2*prev)/3)+R(v/3));
    case 'weights':return R(R(R(2/3)*prev)+R(R(1/3)*v));case 'increment':return R(prev+R(R(v-prev)/3));default:throw Error(order);}};
  let k=50,d=50,started=false;return bars.map((b,i)=>{const w=bars.slice(Math.max(0,i-8),i+1),hi=Math.max(...w.map(t=>P(t.high))),lo=Math.min(...w.map(t=>P(t.low)));
    const span=R(hi-lo), rsv=span===0?100:R(R(100*R(P(b.close)-lo))/span);
    if(window==='first-valid'){
      // 605180 native (2026-12-03): a flat leading bar prints blank; the first bar with a span seeds K=D=RSV.
      if(span===0&&!started)return [null,null,null];if(!started){k=rsv;d=rsv;started=true;}else{k=smooth(k,rsv);d=smooth(d,k);}
    }else if(i===0&&span!==0){k=rsv;d=rsv;}else{k=smooth(k,rsv);d=smooth(d,k);}
    return [k,d,R(R(3*k)-R(2*d))];});}
function audit(prints,values){assert.equal(prints.length,values.length);let matches=0,blankPairs=0;const misses=[];
  for(let i=0;i<prints.length;i++){assert.equal(values[i].length,3);let ok=true;
    for(const [j,line] of names.entries()){const text=prints[i][j],value=values[i][j];if(text===null){blankPairs++;if(value!==null){ok=false;misses.push({date:bars[i].date,group:groupOf(bars[i].date),line,print:text,calculated:value,kind:'expected-blank'});}continue;}
      if(!Number.isFinite(value)||printedDifference(text,value)!==null){ok=false;misses.push({date:bars[i].date,group:groupOf(bars[i].date),line,print:text,calculated:Number.isFinite(value)?value:null,kind:'numeric'});}}
    if(ok)matches++;}
  return {rows:prints.length,matches,blankPairs,cellMisses:misses.length,misses};}
const formula=names.map(k=>`${k}:"KDJ.${k}"(${params.join(',')});`).join('');
const output=new FormulaEngine().evaluate(formula,toMarketData(bars,undefined,'1M',true),{dialect:'tdx-a-share-v1',seriesTimeframe:'1M'}).outputs;
assert.deepEqual(output.map(o=>o.name),names);assert(output.every(o=>o.data.length===bars.length));
const actual=bars.map((_,i)=>output.map(o=>o.data[i]??null));
const product=audit(prints,actual);
const trials={};for(const window of ['leading-flat-fallback','first-valid'])for(const [name,P,R,order] of models){const values=schedule(bars,P,R,order,window).map(vs=>vs.map(v=>Number.isFinite(v)?v:null));
  if(name==='double'&&window==='leading-flat-fallback')assert.deepEqual(values,actual.map(vs=>vs.map(v=>v)),'double diagnostic must reproduce every product result');
  trials[`${window}/${name}`]=audit(prints,values);}
const byGroup=groups=>{const pick=aud=>{const m=aud.misses.filter(x=>groups.includes(x.group));return {cellMisses:m.length,misses:m};};
  return {product:pick(product),...Object.fromEntries(Object.entries(trials).map(([n,a])=>[n,pick(a)]))};};
// In-memory negative control, not a new native observation. Changing one initially matching print must introduce exactly one cell error.
const found=prints.flatMap((row,i)=>row.map((t,j)=>t!==null&&printedDifference(t,actual[i][j])===null?[i,j]:null)).find(Boolean);assert(found,'no matching cell for the negative control');
const [i0,j0]=found,moved=prints.map(row=>row.slice());moved[i0][j0]=((Math.round(Number(moved[i0][j0])*100)+2)/100).toFixed(2);
assert.equal(audit(moved,actual).cellMisses,product.cellMisses+1);
const frozenDates=bars.filter(b=>groupOf(b.date)==='frozen').map(b=>b.date);
const sourceHashes=Object.fromEntries(['./kdj-model-audit.mjs','./kdj-precision.mjs','../../../../web/src/formula-engine/interpreter/functions/kdjReference.ts','../../../../web/src/nativeExportComparison.ts'].map(p=>[p,sha(readFileSync(here(p)))]));
console.log(JSON.stringify({kind:'batch-02-kdj-model-audit',code,originalSha256:basis.originalSha256,basisSha256:sha(basisBytes),params,
  contract:'native two-decimal printedDifference; every row; models are diagnostics, not product or independent proof of internals',
  rows:bars.length,first:bars[0].date,last:bars.at(-1).date,frozenRows:frozenDates.length,frozenFirst:frozenDates[0],frozenLast:frozenDates.at(-1),
  blankPrints:prints.flatMap(r=>r).filter(t=>t===null).length,
  product:{rows:product.rows,matches:product.matches,blankPairs:product.blankPairs,cellMisses:product.cellMisses,misses:product.misses},
  trials:Object.fromEntries(Object.entries(trials).map(([n,a])=>[n,{rows:a.rows,matches:a.matches,blankPairs:a.blankPairs,cellMisses:a.cellMisses,misses:a.misses}])),
  frozen:byGroup(['frozen']),capture:byGroup(['capture']),
  negativeControl:{date:bars[i0].date,line:names[j0],extraMismatch:1},sourceHashes},null,2));
