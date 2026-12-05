/** Verification only. Private original -> whitelisted evidence; no DB, TDX UI or product edits. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {decodeScreenExport,parseScreenExport,printedDifference} from '../../../../web/src/nativeExportComparison.ts';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const names = ['K','D','J'], prices = ['open','high','low','close'];
const iso = date => typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date+'T00:00:00Z')) && new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;
const month = date => date.slice(0,7);
const params = [9,3,3];
const shanghaiToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
// The sidecar stores the observed name and version as one canonical field; uncertainty belongs elsewhere.
function confirmedVersion(text){return typeof text==='string'&&/^通达信(?:金融终端)?\s*[vV]?\d{1,4}(?:\.\d{1,5}){1,3}$/.test(text.trim());}
function assertWeekday(date){const day=new Date(date+'T00:00:00Z').getUTCDay();assert.ok(day>=1&&day<=5,'weekend is not an A-share market session');}
// Read literal cents first: binary64 can collapse a different decimal onto a frozen price.
function exactPriceCents(text){const m=/^\+?(\d+)(?:\.(\d+))?$/.exec(text);assert.ok(m,'invalid native price');
  const whole=m[1].replace(/^0+(?=\d)/,'');const frac=m[2]??'';assert.ok(whole.length<=8&&!/[1-9]/.test(frac.slice(2)),'price not representable in exact cents');
  const cents=Number(whole)*100+Number(frac.slice(0,2).padEnd(2,'0'));assert.ok(cents>0&&cents<=0x7fffffff,'native price outside positive signed day-record cents');return cents;}
const monthNumber=key=>Number(key.slice(0,4))*12+Number(key.slice(5,7))-1;
const monthLabel=n=>`${Math.floor(n/12)}-${String(n%12+1).padStart(2,'0')}`;

// Independent input witness: decode the four integer prices from the frozen .day, not from the screen export or the engine.
function frozenMonths(bytes, s) {
  assert.equal(digest(bytes),s.sha256,'frozen SHA-256 mismatch');
  assert.ok(bytes.length>0 && bytes.length===s.bytes && bytes.length===32*s.days,'frozen record count/bytes');
  const groups=new Map(); let first,prev;
  for(let i=0;i<bytes.length;i+=32){
    const d=String(bytes.readUInt32LE(i)),date=`${d.slice(0,4)}-${d.slice(4,6)}-${d.slice(6)}`;
    assert.ok(iso(date)&&(!prev||date>prev),'invalid/unsorted frozen dates');assertWeekday(date);first??=date;prev=date;
    const [open,high,low,close]=prices.map((_,j)=>bytes.readInt32LE(i+4+j*4));
    assert.ok(low>0&&low<=Math.min(open,close)&&high>=Math.max(open,close),'invalid frozen OHLC');
    const key=month(date),old=groups.get(key);
    if(old){old.date=date;old.high=Math.max(old.high,high);old.low=Math.min(old.low,low);old.close=close;}
    else groups.set(key,{date,open,high,low,close});
  }
  assert.ok(first===s.fileFirst&&prev===s.fileLast&&groups.size===s.months,'frozen boundary mismatch');
  return groups;
}

export function inspectMonth({original,dayBytes,specimen:s,basis:b}) {
  const frozen=frozenMonths(dayBytes,s),originalSha256=digest(original);
  const screen=parseScreenExport(decodeScreenExport(original));assert.equal(screen.code,s.code,'wrong code in export title');
  const cols=names.map(n=>{const h='KDJ.'+n,i=screen.headers.indexOf(h);assert.ok(i>=0&&i===screen.headers.lastIndexOf(h),`expected one ${h}`);return i;});
  const prints=screen.rows.map(r=>cols.map(i=>{const val=r[i];if(val==='')return null;assert.ok(/^-?\d+\.\d{2}$/.test(val),'invalid KDJ print (expected exactly two decimals or empty)');return val;}));
  const priceCols=['开盘','最高','最低','收盘'].map(k=>screen.headers.indexOf(k));
  const cents=screen.rows.map(row=>priceCols.map(i=>exactPriceCents(row[i])));
  const bars=screen.bars.map(({date,volume},i)=>{assertWeekday(date);const [o,h,l,c]=cents[i];assert.ok(l<=Math.min(o,c)&&h>=Math.max(o,c),'invalid native price range');
    return {date,open:o/100,high:h/100,low:l/100,close:c/100,volume};});
  const byMonth=new Map(bars.map((bar,i)=>[month(bar.date),i]));
  assert.equal(byMonth.size,bars.length,'expected one row per month');
  const first=bars[0].date,last=bars.at(-1).date,cutoffMonth=month(s.fileLast);
  const basisChecks={originalSha256:b?.originalSha256===originalSha256,code:b?.code===s.code,market:b?.market===s.venue,
    period:b?.period==='1M',adjustment:b?.adjustment==='raw',parameters:Array.isArray(b?.parameters)&&b.parameters.length===3&&params.every((v,i)=>b.parameters[i]===v),
    terminal:confirmedVersion(b?.terminal),calculationFirstDay:b?.calculationFirstDay===s.fileFirst,
    displayedLastDate:b?.displayedLastDate===last,capturedDate:iso(b?.capturedDate)&&b.capturedDate>=last&&b.capturedDate>=s.fileLast&&b.capturedDate<=shanghaiToday()};
  const missingBasis=Object.keys(basisChecks).filter(k=>!basisChecks[k]);
  const issues=[];let matchingMonths=0;
  for(const [key,raw] of frozen){const i=byMonth.get(key);if(i===undefined){issues.push({month:key,kind:'missing-native-month'});continue;}
    const bar=bars[i];let ok=true;
    if(raw.date!==bar.date){ok=false;issues.push({month:key,kind:'end-date',frozen:raw.date,native:bar.date});}
    for(const [j,k] of prices.entries()){if(raw[k]!==cents[i][j]){ok=false;issues.push({month:key,kind:'ohlc',field:k,frozen:raw[k]/100,native:bar[k]});}}
    matchingMonths+=Number(ok);
  }
  for(const key of byMonth.keys())if(key<=cutoffMonth&&!frozen.has(key))issues.push({month:key,kind:'extra-native-month'});
  const eligible=missingBasis.length===0&&issues.length===0;
  const witnesses=(s.discriminatingClosedCells??[]).map(w=>{
    const i=byMonth.get(month(w.monthEnd)),j=names.indexOf(w.line);assert.ok(j>=0&&Number.isFinite(w.productCalculated)&&Number.isFinite(w.splitCalculated),'invalid preregistered witness');
    const present=i!==undefined&&bars[i].date===w.monthEnd,reading=present?prints[i][j]:null;let classification='not-adjudicated';
    if(eligible&&present&&w.monthEnd.slice(0,7)<month(b.capturedDate)){
      if(reading===null)classification='native-empty';else {const a=printedDifference(reading,w.productCalculated)===null,c=printedDifference(reading,w.splitCalculated)===null;
      classification=a?(c?'both':'product-only'):(c?'split-only':'neither');}
    }
    return {date:w.monthEnd,line:w.line,reading,classification};
  });
  const capturedMonth=basisChecks.capturedDate?month(b.capturedDate):null;
  const groups={frozenClosed:0,postCutoffUnverified:0,captureMonth:0};if(!capturedMonth)groups.unclassified=0;
  const groupKeys=bars.map(({date})=>{const k=month(date),key=capturedMonth===null?'unclassified':k===capturedMonth?'captureMonth':k<=cutoffMonth?'frozenClosed':'postCutoffUnverified';groups[key]++;return key;});
  const missingCalendarMonths=[];
  if(capturedMonth)for(let i=monthNumber(cutoffMonth)+1;i<=monthNumber(capturedMonth);i++){const key=monthLabel(i);if(!byMonth.has(key))missingCalendarMonths.push(key);}
  const postCutoffCoverage={closure:'unverified',missingCalendarMonths,exportThrough:last};
  const report={code:s.code,originalBytes:original.length,originalSha256,frozenSha256:s.sha256,exportFirst:first,exportLast:last,postCutoffCoverage,
    frozenLast:s.fileLast,eligible,missingBasis,alignment:{frozenMonths:frozen.size,matchingMonths,issues},groups,witnesses,
    firstTwo:bars.slice(0,2).map((bar,i)=>({date:bar.date,ohlc:prices.map(k=>bar[k]),prints:prints[i]}))};
  return {bars,prints,groupKeys,report}; // No original header, private column, or source text leaves the parser.
}

export function scoreRoute(sample,values){
  assert.equal(values.length,sample.bars.length,'route length mismatch');
  const line=()=>({finitePairs:0,emptyPairs:0,numericMisses:0,missingMisses:0});
  const tally=()=>({rows:0,matchingRows:0,...line(),lines:Object.fromEntries(names.map(n=>[n,line()])),differences:[]});
  const totals=Object.fromEntries(Object.keys(sample.report.groups).map(k=>[k,tally()]));
  for(const [i,triple] of values.entries()){
    assert.ok(Array.isArray(triple)&&triple.length===3,'route length mismatch');const t=totals[sample.groupKeys[i]];t.rows++;let ok=true;
    for(const [j,name] of names.entries()){
      const v=triple[j],p=sample.prints[i][j];assert.ok(v===null||Number.isFinite(v),'expected finite output or a genuine empty');
      const add=k=>{t[k]++;t.lines[name][k]++;};
      if(v===null&&p===null)add('emptyPairs');else if(v!==null&&p!==null)add('finitePairs');
      const kind=printedDifference(p,v);if(kind){ok=false;add(kind==='numeric'?'numericMisses':'missingMisses');t.differences.push({date:sample.bars[i].date,line:name,kind,print:p,calculated:v});}
    }
    if(ok)t.matchingRows++;
  }
  for(const group of Object.values(totals))for(const line of Object.values(group.lines)){
    line.status=line.numericMisses||line.missingMisses?'differences':line.finitePairs?'within-printed-precision':line.emptyPairs?'empty-only':'no-observations';
  }
  return totals;
}

export function routeVerdict(...routes){
  const populated=routes.flatMap(route=>Object.values(route).filter(g=>g.rows>0));
  if(populated.some(g=>g.matchingRows!==g.rows))return 'differences';
  if(!populated.length||populated.some(g=>names.some(n=>g.lines[n].finitePairs===0)))return 'insufficient-numeric-evidence';
  return 'within-printed-precision';
}

export async function runRoutes(bars,code){
  const {build}=await import('esbuild'),{chromium}=await import('playwright');
  const entry=fileURLToPath(new URL('./month-chart-entry.mjs',import.meta.url));
  const {outputFiles}=await build({entryPoints:[entry],bundle:true,platform:'browser',format:'iife',write:false,logLevel:'silent'});
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{const page=await (await browser.newContext({offline:true,timezoneId:'Asia/Shanghai'})).newPage();
    await page.setContent('<!doctype html><div id="chart" style="width:820px;height:480px"></div>');
    await page.addScriptTag({content:outputFiles[0].text});
    const result=await page.evaluate(([data,ticker,p])=>window.monthRoutes(data,ticker,p),[bars,code,params]);
    return {...result,edge:browser.version(),browserBundleSha256:digest(outputFiles[0].contents)};
  }finally{await browser.close();}
}
