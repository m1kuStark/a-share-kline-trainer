/** Diagnostic only. Replay printed K/D/J without moving the comparator, changing product or fitting coefficients. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {FormulaEngine} from '../../../../web/src/formula-engine/FormulaEngine.ts';
import {toMarketData} from '../../../../web/src/formulaIndicators.ts';
import {decodeScreenExport,parseScreenExport,printedDifference} from '../../../../web/src/nativeExportComparison.ts';
const uuidHash=b=>createHash('sha256').update(b).digest('hex');
const here=p=>new URL(p,import.meta.url);
const readJson=p=>JSON.parse(readFileSync(here(p),'utf8'));
const old=readJson('../M9-FIGURES-01/tdx-historical-columns.json');
const native=readJson('../M9-IDE-COMPARE-01/output-evidence/native-capture/batch-01-inputs.json');
const args=process.argv.slice(2), sampleDir=args[0]; assert(sampleDir&&!sampleDir.startsWith('--')&&args.slice(1).every(a=>a==='--require-product-parity'));
const names=['K','D','J'], params=native.monthlyParams; assert.deepEqual(params,[9,3,3]);
function verified(path,entry){const bytes=readFileSync(path); if(entry.bytes!==undefined)assert.equal(bytes.length,entry.bytes);assert.equal(uuidHash(bytes),entry.sha256,entry.file);return bytes;}
function unique(header,key){const at=header.indexOf(key);assert(at!==-1&&at===header.lastIndexOf(key),key);return at;}
const px=['open','high','low','close'];
function periodKey(date,p){if(p==='1M')return date.slice(0,7);const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10);}
// Historical daily export has a different header and two printed decimals of its own. Never replace period prices with it.
function historicalGroups(){const lines=decodeScreenExport(verified(here('../../tdx-export/'+old.day.file),old.day)).split(/\r?\n/).map(s=>s.split('\t').map(v=>v.trim()));
  const headers=lines.filter(r=>r[0]==='日期'&&r.includes('开盘'));assert.equal(headers.length,1);
  const idx=['开盘','最高','最低','收盘','成交量'].map(h=>unique(headers[0],h));const rows=lines.filter(r=>/^\d{4}\/\d{2}\/\d{2}$/.test(r[0]));
  assert.equal(rows.length,old.day.rows);assert.equal(rows[0][0],old.day.first);assert.equal(rows.at(-1)[0],old.day.last);
  const out={'1M':new Map(),'1W':new Map()}; for(const [i,row] of rows.entries()){
    assert(i===0||row[0]>rows[i-1][0]);const date=row[0].replaceAll('/','-'); const [open,high,low,close,volume]=idx.map(j=>{assert(row[j]!==''&&Number.isFinite(+row[j]));return +row[j]});
    for(const [period,map] of Object.entries(out)){const key=periodKey(date,period),prior=map.get(key); map.set(key,{date,open:prior?.open??open,high:Math.max(prior?.high??high,high),low:Math.min(prior?.low??low,low),close,volume:(prior?.volume??0)+volume});}
  }return out;}
const id=x=>x, f=Math.fround;
// Fixed 9/3/3, no security-, price-sign-, date- or error-dependent switches. Models differ only in numeric evaluation order.
const models=[
  ['double',id,id,'sum'],['price32',f,id,'sum'],['ops32',id,f,'sum'],
  ['priceOps32_sum',f,f,'sum'],['priceOps32_split',f,f,'split'],['priceOps32_weights',f,f,'weights'],['priceOps32_increment',f,f,'increment'],
];
function schedule(bars,P,R,order){const smooth=(prev,v)=>{
  switch(order){case 'sum':return R(R(R(2*prev)+v)/3);case 'split':return R(R(R(2*prev)/3)+R(v/3));
    case 'weights':return R(R(R(2/3)*prev)+R(R(1/3)*v));case 'increment':return R(prev+R(R(v-prev)/3));default:throw Error(order);}};
  let k=50,d=50;return bars.map((b,i)=>{const w=bars.slice(Math.max(0,i-8),i+1),hi=Math.max(...w.map(t=>P(t.high))),lo=Math.min(...w.map(t=>P(t.low)));
    const span=R(hi-lo), rsv=span===0?100:R(R(100*R(P(b.close)-lo))/span);
    if(i===0&&span!==0){k=rsv;d=rsv;}else{k=smooth(k,rsv);d=smooth(d,k);}return [k,d,R(R(3*k)-R(2*d))];});}
function audit(bars,prints,values){assert.equal(bars.length,values.length);const misses=[];let matches=0,maxAbs=0;
  for(let i=0;i<bars.length;i++){assert.equal(values[i].length,3);let ok=true;for(const [j,line] of names.entries()){
    const text=prints[i][j],value=values[i][j];assert(/^-?\d+\.\d{2}$/.test(text)&&Number.isFinite(value));maxAbs=Math.max(maxAbs,Math.abs(value-Number(text)));
    if(printedDifference(text,value)!==null){ok=false;misses.push({date:bars[i].date,line,print:text,calculated:value,delta:value-Number(text)});}}
    if(ok)matches++;}return {matches,cellMisses:misses.length,maxAbs,misses};}
function run(entry,bytes,period,groups,asOf){const table=parseScreenExport(decodeScreenExport(bytes));const cols=names.map(k=>unique(table.headers,'KDJ.'+k));
  const prints=table.rows.map(r=>cols.map(j=>r[j]));const bars=table.bars.map(b=>({...b}));let dailyVsPeriod=null;
  if(groups){assert.equal(bars.length,entry.rows);assert.equal(bars[0].date,entry.first.replaceAll('/','-'));assert.equal(bars.at(-1).date,entry.last.replaceAll('/','-'));
    const counts=Object.fromEntries(px.map(k=>[k,{}]));let allFour=0;for(const b of bars){const g=groups.get(periodKey(b.date,period));assert.equal(g?.date,b.date);b.volume=g.volume;
      const ds=px.map(k=>Math.round(100*g[k])-Math.round(100*b[k])); if(ds.every(v=>v===0))allFour++;ds.forEach((v,i)=>{const h=counts[px[i]];h[v]=(h[v]??0)+1;});}dailyVsPeriod={allFour,countsInCents:counts};}
  const formula=names.map(k=>`${k}:"KDJ.${k}"(${params.join(',')});`).join('');const output=new FormulaEngine().evaluate(formula,toMarketData(bars,undefined,period,true),{dialect:'tdx-a-share-v1',seriesTimeframe:period}).outputs;
  assert.deepEqual(output.map(o=>o.name),names);assert(output.every(o=>o.data.length===bars.length));const actual=bars.map((_,i)=>output.map(o=>o.data[i]));const product=audit(bars,prints,actual);
  const trials={};for(const [name,P,R,order] of models){const values=schedule(bars,P,R,order);if(name==='double')assert.deepEqual(values,actual,'double diagnostic must reproduce every product result');const candidate=audit(bars,prints,values);
    trials[name]={matches:candidate.matches,cellMisses:candidate.cellMisses,maxAbs:candidate.maxAbs,misses:candidate.misses.map(({date,line})=>({date,line}))};}
  // In-memory negative control, not a new native observation. Changing one initially matching print must introduce exactly one cell error.
  const found=actual.flatMap((vs,i)=>vs.map((v,j)=>printedDifference(prints[i][j],v)===null?[i,j]:null)).find(Boolean);assert(found);const [i,j]=found;
  const moved=prints.map(row=>row.slice());moved[i][j]=((Math.round(Number(moved[i][j])*100)+2)/100).toFixed(2);
  assert.equal(audit(bars,moved,actual).cellMisses,product.cellMisses+1);
  return {code:table.code,period,source:asOf?'V7.71 holdout':'archive (version/actual parameters unknown)',sha256:entry.sha256,
    rows:bars.length,first:bars[0].date,last:bars.at(-1).date,partialLastSnapshot:asOf?bars.at(-1).date===asOf:null,
    product,diagnostics:trials,priceCrosscheck:dailyVsPeriod,negativeControl:{date:bars[i].date,line:names[j],extraMismatch:1}};}
const groups=historicalGroups(),results=old.comparisons.map(ref=>run(ref,verified(here('../../tdx-export/'+ref.file),ref),ref.period,groups[ref.period],null));
for(const s of native.samples){const ref=s.files.monthly;const result=run(ref,verified(join(sampleDir,'originals',ref.file),ref),'1M',null,native.captured);
  assert.equal(result.code,s.code);assert.equal(result.first.slice(0,7),s.listed.slice(0,7));assert.equal(result.last,native.captured);results.push(result);}
const sourceHashes=Object.fromEntries(['./kdj-precision.mjs','../../../../web/src/formula-engine/interpreter/functions/kdjReference.ts','../../../../web/src/nativeExportComparison.ts','../M9-FIGURES-01/tdx-historical-columns.json','../M9-IDE-COMPARE-01/output-evidence/native-capture/batch-01-inputs.json'].map(p=>[p,uuidHash(readFileSync(here(p)))]));
console.log(JSON.stringify({contract:'native two-decimal printedDifference; formula reference only; models are diagnostics, not product or independent proof of internals',params,sourceHashes,daySha256:old.day.sha256,results},null,2));
if(args.includes('--require-product-parity')&&results.some(r=>r.product.matches!==r.rows))process.exitCode=1;
