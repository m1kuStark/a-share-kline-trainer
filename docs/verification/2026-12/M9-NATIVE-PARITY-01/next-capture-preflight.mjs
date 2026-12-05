/** Preregister follow-up captures. Local .day inputs only, never an assertion about native indicator prints. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseDayBuffer} from '../../../../server/src/tdx/dayfile.ts';
import {FormulaEngine} from '../../../../web/src/formula-engine/FormulaEngine.ts';
import {toMarketData} from '../../../../web/src/formulaIndicators.ts';
import {printedDifference} from '../../../../web/src/nativeExportComparison.ts';
const [tdx,expected]=process.argv.slice(2); assert(tdx&&process.argv.length<=4,'usage: --import tsx next-capture-preflight.mjs TDX_ROOT [saved preflight output]');
const sha=b=>createHash('sha256').update(b).digest('hex');
// Selection keys only. The first local record is measured; the exchange listing and terminal calculation start must be confirmed separately.
const requests=[
  {venue:'sh',code:'605180',purpose:'flat-opening 1M KDJ, raw'},
  {venue:'sz',code:'002475',purpose:'precision holdout, raw monthly 9/3/3'},
  {venue:'sh',code:'601091',purpose:'short Shanghai main-board daily 本机公式E N=3'},
  {venue:'sz',code:'001246',purpose:'short Shenzhen main-board daily 本机公式E N=3'},
  {venue:'bj',code:'920285',purpose:'short Beijing Exchange daily 本机公式E N=3'},
];
function monthly(days){const series=[];for(const [i,b] of days.entries()){
  assert(i===0||b.date>days[i-1].date);assert(b.low>0&&b.low<=Math.min(b.open,b.close)&&Math.max(b.open,b.close)<=b.high);
  const key=b.date.slice(0,7), prev=series.at(-1);if(!prev||prev.date.slice(0,7)!==key){series.push({...b,days:1,firstDay:b.date});}
  else{prev.date=b.date;prev.days++;prev.high=Math.max(prev.high,b.high);prev.low=Math.min(prev.low,b.low);prev.close=b.close;prev.volume+=b.volume;prev.amount+=b.amount;}
}return series;}
const lines=['K','D','J'];
function split(bars){const r=Math.fround,avg=(prev,v)=>r(r(r(2*prev)/3)+r(v/3));let k,d;return bars.map((b,i)=>{
  const window=bars.slice(Math.max(0,i-8),i+1),lo=Math.min(...window.map(x=>r(x.low))),hi=Math.max(...window.map(x=>r(x.high))),span=r(hi-lo);
  assert(i||span!==0,'flat initial window is a different experiment, do not use this model');const v=span===0?100:r(r(100*r(r(b.close)-lo))/span);
  if(i===0){k=d=v;}else{k=avg(k,v);d=avg(d,k);}return [k,d,r(r(3*k)-r(2*d))];});}
function witness(bars){const result=new FormulaEngine().evaluate('K:"KDJ.K"(9,3,3);D:"KDJ.D"(9,3,3);J:"KDJ.J"(9,3,3);',toMarketData(bars,undefined,'1M',true),{dialect:'tdx-a-share-v1',seriesTimeframe:'1M'}).outputs;
  assert.deepEqual(result.map(o=>o.name),lines);assert(result.every(o=>o.data.length===bars.length));const alt=split(bars),out=[];
  for(let i=0;i<bars.length-1;i++){for(const [j,line] of lines.entries()){const a=result[j].data[i],b=alt[i][j];assert(Number.isFinite(a)&&Number.isFinite(b));const pa=a.toFixed(2),pb=b.toFixed(2);
    if(pa===pb||printedDifference(pa,a)||printedDifference(pb,b)||!printedDifference(pb,a)||!printedDifference(pa,b))continue;
    out.push({monthEnd:bars[i].date,line,productCalculated:a,splitCalculated:b,productPrint:pa,splitPrint:pb,nativePrint:null});}}
  return out;}
const specimens=requests.map(r=>{const relativeFile=['vipdoc',r.venue,'lday',r.venue+r.code+'.day'].join('/');const buf=readFileSync(join(tdx,relativeFile));const days=parseDayBuffer(buf);assert(days.length>0);const bars=monthly(days),first=bars[0];assert(bars.length>=2);
  const out={...r,relativeFile,bytes:buf.length,sha256:sha(buf),days:days.length,months:bars.length,fileFirst:days[0].date,fileLast:days.at(-1).date,
    firstMonth:{from:first.firstDay,to:first.date,days:first.days,open:first.open,high:first.high,low:first.low,close:first.close,flat:first.high===first.low},nativeExportSha256:null,nativeCalculationStart:null,independentListingEvidence:null};
  if(r.purpose.startsWith('flat-opening'))assert(out.firstMonth.flat,'flat first window no longer present');
  if(r.purpose.startsWith('precision holdout')){out.discriminatingClosedCells=witness(bars);assert(out.discriminatingClosedCells.length,'no separable cells; not a precision witness');}
  return out;});
const report={contract:'proposed test inputs only; raw monthly bars aggregated from local unadjusted daily files. Last month excluded from model separation. No native values or acquisition claimed.',scriptSha256:sha(readFileSync(new URL(import.meta.url))),specimens};
if(expected)assert.deepEqual(report,JSON.parse(readFileSync(expected,'utf8')),'input or predictions have changed since preregistration');
console.log(JSON.stringify(report,null,2));
