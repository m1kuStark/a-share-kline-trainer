/** Private in, whitelisted summaries out. Run from the candidate root; no live TDX or training database. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {compareScreenExport, decodeScreenExport, parseScreenExport, printedDifference} from '../../../../../../web/src/nativeExportComparison.ts';

const manifest=JSON.parse(readFileSync(new URL('./batch-01-inputs.json',import.meta.url),'utf8'));
const root=fileURLToPath(new URL('../../../../../../',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
const sampleDir=process.argv[2]; if(!sampleDir) throw Error('Pass the authorized capture directory containing originals/ and preparation/.');
function original(area,entry){const b=readFileSync(join(sampleDir,area,entry.file)); assert.equal(b.length,entry.bytes,entry.file);assert.equal(sha(b),entry.sha256,entry.file);return b;}
const probe=manifest.probes.map(p=>original('preparation',p).toString('utf8')).join('');
const expected=['KIND','MAINOK','BJOK','GEMOK','STAROK','PAVG','PREVOL','LOTS','ONE','FRACT'];
const volumes=['LOTS','ONE','FRACT'], kd=['K','D','J'];
const readTable=(meta)=>parseScreenExport(decodeScreenExport(original('originals',meta)));
function cols(f,keys){return keys.map(k=>{const i=f.headers.indexOf(k);assert(i>=0&&i===f.headers.lastIndexOf(k),k);return i;});}
function printed(s){assert(/^[+-]?\d+\.\d{2}$/.test(s),'expected a finite native two-decimal print');return s;}
function count(array,fn){return array.reduce((n,v,i)=>n+Number(fn(v,i)),0);}
function daily(f,s){
  assert.equal(f.code,s.code);assert.equal(f.bars[0].date,s.listed);assert.equal(f.bars.at(-1).date,manifest.captured);
  const res=compareScreenExport(f,{name:manifest.dailyProbe,source:probe,dialect:'tdx-a-share-v1',parameters:[manifest.parameter]},
    {code:s.code,market:s.market,terminalVersion:manifest.terminal,period:'1D',adjustment:s.adjustment,seed:s.listed,
      nativeParameters:`${manifest.parameter.name}=${manifest.parameter.trial}`,digits:String(manifest.digits),flagMode:'none',confirmed:true});
  assert.deepEqual(res.names,expected);assert.deepEqual(res.effectiveParameters,[{name:'N',value:3}]);assert.equal(res.conditions,null);
  const lines=res.lineEvidence.map((l,j)=>{
    const native=f.rows.map(row=>row[res.columns[j]]||null),calc=res.series[j];assert.equal(calc.length,native.length);
    const nativeEmpty=count(native,v=>v===null),calculatedEmpty=count(calc,v=>v===null);
    assert.equal(l.finitePairs+l.emptyPairs+l.missingDifferences,f.bars.length);
    const at=l.firstIndex; return {name:l.name,finitePairs:l.finitePairs,emptyPairs:l.emptyPairs,nativeEmpty,calculatedEmpty,
      numericDifferences:l.numericDifferences,missingDifferences:l.missingDifferences,
      first:at===null?null:{date:f.bars[at].date,native:native[at],calculated:calc[at]}};
  });
  const boardPrints=Object.fromEntries(lines.slice(0,5).map((l,i)=>[l.name,[...new Set(f.rows.map(row=>printed(row[res.columns[i]])))]]));
  return {first:f.bars[0].date,last:f.bars.at(-1).date,rows:f.bars.length,matchingBars:res.matchingBars,parameters:res.effectiveParameters,boardPrints,lines};
}
// .day is a separate witness. It is never sent to either product comparison.
function volumeAudit(f,s){
  const columns=cols(f,volumes.map(k=>manifest.dailyProbe+'.'+k)); const fraction=x=>(x-Math.trunc(x))*100;
  const tri=x=>[x,x,fraction(x)],round=Math.fround;
  const matches=(row,x)=>tri(x).map((v,i)=>printedDifference(printed(row[columns[i]]),v)===null);
  function tallies(rows,get){const score=volumes.map(()=>0);for(const item of rows){matches(item.row,get(item)).forEach((ok,j)=>{score[j]+=Number(ok)});}return Object.fromEntries(volumes.map((v,i)=>[v,score[i]]));}
  const screen=f.bars.map((b,i)=>{assert(Number.isSafeInteger(b.volume)&&b.volume>=0);return {date:b.date,shares:b.volume,row:f.rows[i]};});
  const byDate=new Map(screen.map(x=>[x.date,x]));const bytes=original('preparation',s.files.offline);assert(bytes.length>0&&bytes.length%32===0);
  const overlaps=[];let last='';for(let offset=0;offset<bytes.length;offset+=32){const d=String(bytes.readUInt32LE(offset)); const date=d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6);assert(date>last);last=date;
    const observed=byDate.get(date);assert(observed,`frozen date outside export: ${date}`); overlaps.push({...observed,integerShares:bytes.readUInt32LE(offset+24)});}
  assert.equal(overlaps[0].date,s.listed);const direct=v=>round(v.integerShares/100),staged=v=>round(round(v.integerShares)/100);
  const distinguish=overlaps.filter(v=>matches(v.row,direct(v)).some((ok,j)=>ok!==matches(v.row,staged(v))[j]));
  const first=screen[0];return {screen:{rows:screen.length,exactLotsMatches:tallies(screen,v=>v.shares/100),f32LotsMatches:tallies(screen,v=>round(v.shares/100)),
    first:{date:first.date,printedShares:first.shares,exactLots:first.shares/100,terminal:columns.map(c=>first.row[c])}},
    frozen:{first:overlaps[0].date,last,rows:overlaps.length,notInFrozen:screen.length-overlaps.length,
      integerSharesEqual:count(overlaps,v=>v.shares===v.integerShares),f32SharesEqual:count(overlaps,v=>v.shares===round(v.integerShares)),
      integerToF32LotsMatches:tallies(overlaps,direct),f32SharesToF32LotsMatches:tallies(overlaps,staged),
      distinguishableDates:distinguish.map(v=>v.date),distinguishableStageWins:count(distinguish,v=>matches(v.row,staged(v)).every(Boolean)),
      witnesses:distinguish.slice(0,2).map(v=>({date:v.date,integerShares:v.integerShares,screenShares:v.shares,directLots:direct(v),stagedLots:staged(v),terminal:columns.map(c=>v.row[c])}))}};
}
// Bundle the candidate modules in memory only. Registered pane results must come from a populated chart, not a reimplementation.
const entry=`import './web/src/indicators.ts';import {init,dispose} from 'klinecharts';import {FormulaEngine} from './web/src/formula-engine/FormulaEngine.ts';
import {toMarketData} from './web/src/formulaIndicators.ts';
window.runNativeKdj=async (bars,code,params)=>{const market=toMarketData(bars,undefined,'1M',true);const source=['K','D','J'].map(k=>k+':"KDJ.'+k+'"('+params.join(',')+');').join('');
const formula=new FormulaEngine().evaluate(source,market,{dialect:'tdx-a-share-v1',seriesTimeframe:'1M'}).outputs.map(o=>({name:o.name,data:o.data}));
const el=document.createElement('div');el.style.cssText='width:850px;height:500px';document.body.append(el);const chart=init(el);if(!chart)throw Error('chart init failed');
try {chart.setDataLoader({getBars:({type,callback})=>callback(type==='init'?market:[],false)});chart.setSymbol({ticker:code});chart.setPeriod({type:'month',span:1});chart.createIndicator({name:'KDJ',calcParams:params});
for(let n=0;n<250;n++){const active=chart.getIndicators({name:'KDJ'});const loaded=chart.getDataList();if(active.length===1&&active[0].result.length===bars.length&&loaded.length===bars.length){if(!loaded.every((b,i)=>b.timestamp===market[i].timestamp&&['open','high','low','close'].every(k=>b[k]===market[i][k])))throw Error('chart input mismatch');return {formula,pane:active[0].result.map(v=>[v.k,v.d,v.j]),params:active[0].calcParams}}await new Promise(r=>setTimeout(r,20))}throw Error('registered KDJ failed to populate');}finally{dispose(chart);el.remove()}};`;
const bundle=await build({stdin:{contents:entry,resolveDir:root},absWorkingDir:root,bundle:true,platform:'browser',format:'iife',write:false,metafile:true,logLevel:'silent'});
const fingerprints=Object.fromEntries(['web/src/nativeExportComparison.ts','web/src/indicators.ts','web/src/formula-engine/FormulaEngine.ts','web/src/formula-engine/builtinIndicators.ts','web/src/formula-engine/interpreter/functions/kdjReference.ts','web/src/formula-engine/interpreter/functions/math.ts'].map(file=>[file,sha(readFileSync(join(root,file)))]));
const publicResult={batch:manifest.captured,head:execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),sourceHashes:fingerprints,browserBundle:sha(bundle.outputFiles[0].contents),node:process.version,results:[]};
const browser=await chromium.launch({channel:'msedge',headless:true});try{
  publicResult.edge=browser.version();const ctx=await browser.newContext({offline:true,timezoneId:'Asia/Shanghai'});const page=await ctx.newPage();await page.setContent('<!doctype html><body></body>');await page.addScriptTag({content:bundle.outputFiles[0].text});
  for(const s of manifest.samples){const f=readTable(s.files.daily),monthly=readTable(s.files.monthly); assert.equal(monthly.code,s.code);assert.equal(monthly.bars[0].date.slice(0,7),s.listed.slice(0,7));assert.equal(monthly.bars.at(-1).date,manifest.captured);
    const seenMonths=monthly.bars.map(b=>b.date.slice(0,7));assert.equal(new Set(seenMonths).size,monthly.bars.length);
    const ix=cols(monthly,kd.map(k=>'KDJ.'+k));const actual=await page.evaluate(([bars,code,params])=>window.runNativeKdj(bars,code,params),[monthly.bars,s.code,manifest.monthlyParams]);
    assert.deepEqual(actual.formula.map(o=>o.name),kd);assert.deepEqual(actual.params,manifest.monthlyParams);assert(actual.formula.every(o=>o.data.length===monthly.rows.length));assert.equal(actual.pane.length,monthly.rows.length);
    const selected=monthly.bars.map((b,i)=>{const native=ix.map(c=>{const text=monthly.rows[i][c];return text?printed(text):null;});const formula=actual.formula.map(o=>o.data[i]),pane=actual.pane[i];assert.equal(pane.length,3);assert([...formula,...pane].every(Number.isFinite));
      return {date:b.date,closed:b.date.slice(0,7)<manifest.captured.slice(0,7),native,formula,pane};});
    function measure(rows,route){return {bars:rows.length,allThreeMatch:count(rows,r=>r.native.every((s,j)=>printedDifference(s,r[route][j])===null)),lines:kd.map((k,j)=>({name:k,finitePairs:count(rows,r=>r.native[j]!==null),emptyPairs:0,nativeEmpty:count(rows,r=>r.native[j]===null),calculatedEmpty:0,
      numericDifferences:count(rows,r=>printedDifference(r.native[j],r[route][j])==='numeric'),missingDifferences:count(rows,r=>printedDifference(r.native[j],r[route][j])==='missing')}))};}
    const first=monthly.bars[0];const summaries=Object.fromEntries(['formula','pane'].map(route=>[route,{closed:measure(selected.filter(r=>r.closed),route),openSnapshot:measure(selected.filter(r=>!r.closed),route)}]));
    publicResult.results.push({code:s.code,daily:daily(f,s),volume:volumeAudit(f,s),monthly:{params:actual.params,openingRange:{high:first.high,low:first.low,close:first.close},byRoute:summaries,rows:selected}});
  }
}finally{await browser.close()}
// The default exit code means the measurements completed; --require-parity tests the financial values (a different gate).
console.log(JSON.stringify(publicResult,null,2));
if(process.argv.includes('--require-parity') && publicResult.results.some(r=>r.daily.matchingBars!==r.daily.rows||Object.values(r.monthly.byRoute).some(v=>[v.closed,v.openSnapshot].some(x=>x.allThreeMatch!==x.bars))))process.exitCode=1;
