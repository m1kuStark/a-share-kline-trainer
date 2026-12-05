/** Verification only. Private original -> whitelisted evidence; no DB, TDX UI or product edits.
 * Daily 本机公式E N=3 intake: the frozen .day is the independent input witness; the acceptance comparator is the
 * product's own compareScreenExport, used read-only exactly as batch-01 did. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {decodeScreenExport, parseScreenExport, printedDifference} from '../../../../web/src/nativeExportComparison.ts';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const probeName = '本机公式E', parameterName = 'N', trial = 3;
export const lines = ['KIND','MAINOK','BJOK','GEMOK','STAROK','PAVG','PREVOL','LOTS','ONE','FRACT'];
export const boardLines = ['KIND','MAINOK','BJOK','GEMOK','STAROK'];
const prices = ['open','high','low','close'], priceHeaders = ['开盘','最高','最低','收盘'];
const iso = date => typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date+'T00:00:00Z')) && new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;
const shanghaiToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
// The sidecar stores the observed name and version as one canonical field; uncertainty belongs elsewhere.
function confirmedVersion(text){return typeof text==='string'&&/^通达信(?:金融终端)?\s*[vV]?\d{1,4}(?:\.\d{1,5}){1,3}$/.test(text.trim());}
function assertWeekday(date){const day=new Date(date+'T00:00:00Z').getUTCDay();assert.ok(day>=1&&day<=5,'weekend is not an A-share market session');}
// Read literal cents first: binary64 can collapse a different decimal onto a frozen price.
function exactPriceCents(text){const m=/^\+?(\d+)(?:\.(\d+))?$/.exec(text);assert.ok(m,'invalid native price');
  const whole=m[1].replace(/^0+(?=\d)/,'');const frac=m[2]??'';assert.ok(whole.length<=8&&!/[1-9]/.test(frac.slice(2)),'price not representable in exact cents');
  const cents=Number(whole)*100+Number(frac.slice(0,2).padEnd(2,'0'));assert.ok(cents>0&&cents<=0x7fffffff,'native price outside positive signed day-record cents');return cents;}
function exactShares(text){assert.ok(/^\d{1,12}$/.test(text),'invalid native volume');return Number(text);}

// Independent input witness: the four integer prices and the volume word of the frozen .day, not the screen export or the engine.
function frozenDays(bytes, s) {
  assert.equal(digest(bytes),s.sha256,'frozen SHA-256 mismatch');
  assert.ok(bytes.length>0 && bytes.length===s.bytes && bytes.length===32*s.days,'frozen record count/bytes');
  const out=[]; let prev;
  for(let i=0;i<bytes.length;i+=32){
    const d=String(bytes.readUInt32LE(i)),date=`${d.slice(0,4)}-${d.slice(4,6)}-${d.slice(6)}`;
    assert.ok(iso(date)&&(!prev||date>prev),'invalid/unsorted frozen dates');assertWeekday(date);prev=date;
    const [open,high,low,close]=prices.map((_,j)=>bytes.readInt32LE(i+4+j*4)),volume=bytes.readUInt32LE(i+24);
    assert.ok(low>0&&low<=Math.min(open,close)&&high>=Math.max(open,close),'invalid frozen OHLC');
    out.push({date,open,high,low,close,volume});
  }
  assert.ok(out[0].date===s.fileFirst&&out.at(-1).date===s.fileLast,'frozen boundary mismatch');
  return out;
}

export function inspectDay({original, dayBytes, specimen:s, basis:b, expectedTerminal}) {
  const frozen=frozenDays(dayBytes,s),originalSha256=digest(original);
  const screen=parseScreenExport(decodeScreenExport(original));assert.equal(screen.code,s.code,'wrong code in export title');
  const prefixed=screen.headers.flatMap((h,i)=>h.startsWith(probeName+'.')?[[h,i]]:[]);
  assert.equal(prefixed.length,lines.length,'expected exactly the named probe outputs and no other column under the probe prefix');
  const columns=lines.map(n=>{const h=probeName+'.'+n,i=screen.headers.indexOf(h);assert.ok(i>=0&&i===screen.headers.lastIndexOf(h),`expected one ${h}`);return i;});
  const priceCols=priceHeaders.map(k=>screen.headers.indexOf(k)),volumeCol=screen.headers.indexOf('成交量');
  const cents=screen.rows.map(row=>priceCols.map(i=>exactPriceCents(row[i])));
  const shares=screen.rows.map(row=>exactShares(row[volumeCol]));
  const prints=screen.rows.map(r=>columns.map(i=>{const v=r[i];if(v==='')return null;assert.ok(/^[+-]?\d+\.\d{2}$/.test(v),'invalid print (expected exactly two decimals or empty)');return v;}));
  const dates=screen.bars.map(bar=>bar.date);for(const d of dates)assertWeekday(d);
  const bars=dates.map((date,i)=>{const [o,h,l,c]=cents[i];assert.ok(l<=Math.min(o,c)&&h>=Math.max(o,c),'invalid native price range');
    return {date,open:o/100,high:h/100,low:l/100,close:c/100,volume:shares[i]};});
  // The comparator evaluates the parser's bars; they must be the same numbers as the exact literals read here.
  assert.ok(bars.every((bar,i)=>prices.every(k=>bar[k]===screen.bars[i][k])&&bar.volume===screen.bars[i].volume),'parser bars differ from the exact literals');
  const byDate=new Map(dates.map((d,i)=>[d,i])),frozenDates=new Set(frozen.map(f=>f.date));
  const first=dates[0],last=dates.at(-1);
  const basisChecks={originalSha256:b?.originalSha256===originalSha256,code:b?.code===s.code,market:b?.market===s.venue,
    period:b?.period==='1D',adjustment:b?.adjustment==='raw',parameters:Array.isArray(b?.parameters)&&b.parameters.length===1&&b.parameters[0]===trial,
    terminal:confirmedVersion(b?.terminal)&&(!expectedTerminal||b?.terminal===expectedTerminal),calculationFirstDay:b?.calculationFirstDay===s.fileFirst,
    displayedLastDate:b?.displayedLastDate===last,capturedDate:iso(b?.capturedDate)&&b.capturedDate>=last&&b.capturedDate>=s.fileLast&&b.capturedDate<=shanghaiToday()};
  const missingBasis=Object.keys(basisChecks).filter(k=>!basisChecks[k]);
  const issues=[];let matchingDays=0;const volumeAlignment={exact:0,float32Rounded:0,other:0};
  for(const raw of frozen){const i=byDate.get(raw.date);if(i===undefined){issues.push({date:raw.date,kind:'missing-native-day'});continue;}
    let ok=true;
    for(const [j,k] of prices.entries()){if(raw[k]!==cents[i][j]){ok=false;issues.push({date:raw.date,kind:'ohlc',field:k,frozen:raw[k]/100,native:cents[i][j]/100});}}
    if(raw.volume===shares[i])volumeAlignment.exact++;
    else if(Math.fround(raw.volume)===shares[i])volumeAlignment.float32Rounded++;
    else{volumeAlignment.other++;ok=false;issues.push({date:raw.date,kind:'volume',frozen:raw.volume,native:shares[i]});}
    matchingDays+=Number(ok);
  }
  // The export starts at the listing day (no earlier history exists) and the terminal has no day the frozen file lacks inside its span.
  for(const d of dates){if(d<s.fileFirst)issues.push({date:d,kind:'native-rows-before-frozen'});else if(d<=s.fileLast&&!frozenDates.has(d))issues.push({date:d,kind:'native-day-not-in-frozen'});}
  const eligible=missingBasis.length===0&&issues.length===0;
  const groups={frozenOverlap:0,postCutoffUnverified:0};
  const groupKeys=dates.map(d=>{const key=d<=s.fileLast?'frozenOverlap':'postCutoffUnverified';groups[key]++;return key;});
  const boardPrints=Object.fromEntries(boardLines.map(n=>[n,[...new Set(prints.map(row=>row[lines.indexOf(n)]))].sort()]));
  const blankDates=Object.fromEntries(lines.map((n,k)=>[n,dates.filter((_,i)=>prints[i][k]===null)]));
  const leading=Object.fromEntries(lines.map((n,k)=>[n,blankDates[n].every((d,j)=>j===dates.indexOf(d))]));
  const report={code:s.code,terminal:b?.terminal??null,originalBytes:original.length,originalSha256,frozenSha256:s.sha256,exportFirst:first,exportLast:last,rows:dates.length,
    frozenFirst:s.fileFirst,frozenLast:s.fileLast,frozenDays:frozen.length,eligible,missingBasis,volumeAlignment,alignment:{frozenDays:frozen.length,matchingDays,issues},
    groups,boardPrints,blanks:Object.fromEntries(lines.map(n=>[n,blankDates[n].length])),blanksAreLeadingRows:leading,
    firstRow:{date:first,ohlc:prices.map(k=>bars[0][k]),volume:bars[0].volume,prints:prints[0]},lastRow:{date:last,ohlc:prices.map(k=>bars.at(-1)[k]),volume:bars.at(-1).volume,prints:prints.at(-1)}};
  return {screen,columns,bars,prints,dates,groupKeys,report}; // No original header, private column, or source text leaves the parser.
}

const tally=()=>({rows:0,matchingRows:0,finitePairs:0,emptyPairs:0,numericMisses:0,missingMisses:0,
  lines:Object.fromEntries(lines.map(n=>[n,{finitePairs:0,emptyPairs:0,numericMisses:0,missingMisses:0}])),differences:[]});

// A row matches only when all ten cells agree: finite pairs within the printed precision, or a blank on both sides (never a blank against 0).
export function scoreDay(sample, product) {
  assert.deepEqual(product.names,lines,'probe output names');assert.deepEqual(product.columns,sample.columns,'probe column order');
  const groups=Object.fromEntries(Object.keys(sample.report.groups).map(k=>[k,tally()]));
  for(const [i,date] of sample.dates.entries()){
    const g=groups[sample.groupKeys[i]];g.rows++;let ok=true;
    for(const [k,name] of lines.entries()){
      const native=sample.prints[i][k],calculated=product.series[k][i];
      assert.ok(calculated===null||Number.isFinite(calculated),'expected a finite output or a genuine blank');
      const line=g.lines[name],add=key=>{line[key]++;g[key]++;};
      if(native!==null&&calculated!==null)add('finitePairs');
      if(native===null&&calculated===null)add('emptyPairs');
      const kind=printedDifference(native,calculated);
      if(kind){ok=false;add(kind==='numeric'?'numericMisses':'missingMisses');g.differences.push({date,line:name,kind,print:native,calculated});}
    }
    if(ok)g.matchingRows++;
  }
  return groups;
}

export function dayVerdict(groups) {
  const populated=Object.values(groups).filter(g=>g.rows>0);
  if(populated.some(g=>g.matchingRows!==g.rows))return 'differences';
  const finiteByLine=Object.fromEntries(lines.map(n=>[n,populated.reduce((sum,g)=>sum+g.lines[n].finitePairs,0)]));
  if(!lines.every(n=>finiteByLine[n]>0))return 'insufficient-numeric-evidence';
  return 'within-printed-precision';
}
