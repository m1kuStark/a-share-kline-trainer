// Local-only diagnostics. Reads only the three explicitly named exports and one pinned OHLCV archive.
// Never stores the formula bodies. No TDX process, network, DB or importer is used by this probe.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {FormulaEngine} from '../../../../../web/src/formula-engine/FormulaEngine.ts';
import {scanFutureFunctions} from '../../../../../web/src/formula-engine/futureFunctions.ts';
import {evaluateOnBars, validateSource} from '../../../../../server/src/formulas/evaluate.ts';
import {toFormulaBars} from '../../../../../server/src/formulas/data.ts';
import {evaluateFormulaChart} from '../../../../../web/src/formulaIndicators.ts';

const folder = process.argv[2];
assert(folder, 'Pass the private directory of the three TXT exports as the sole argument');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const decode = bytes => new TextDecoder('gb18030', {fatal:true}).decode(bytes); // CP936 exports; ASCII is a subset.
// The local originals keep their own file names; locate them by content hash instead of by name.
const locate = (dir, digest) => { for (const entry of readdirSync(dir, {withFileTypes:true})) { if (!entry.isFile()) continue; const bytes = readFileSync(join(dir, entry.name)); if (sha(bytes) === digest) return bytes; } throw new Error(`local original not found in ${dir}: sha256 ${digest}`); };
const definitions = [
  ['本机公式B','main','750bd635498cddca105490d398bc2f9ea0895507ab66b535467e2a24289fa139'],
  ['本机公式C','sub','ab744e1dc171e5f388365d2a34aef24f44906a9deb1b06234e42c22f3d239075'],
  ['本机公式A','sub','ce148938a683c5299ed92f626f98daf2698c78e32aaad9005d74e3d8494fcc09'],
];
const raw = readFileSync(new URL('../../../tdx-export/tdx_qfq_600519.txt', import.meta.url));
assert.equal(sha(raw), 'a6fc78d023e6ca250f911eed9a6e6ee7cb581564bfa9cd7b95d0b7ea804c8c74');
const rows = decode(raw).split(/\r?\n/).map(s => s.split('\t').map(s => s.trim()));
const heads = rows.filter(r => r[0]==='日期' && r.includes('收盘'));
assert.equal(heads.length, 1);
const fields = ['开盘','最高','最低','收盘','成交量','成交额'].map(name => {
  assert.equal(heads[0].filter(x=>x===name).length,1); return heads[0].indexOf(name);
});
const daily = rows.filter(r=>/^\d{4}\/\d{2}\/\d{2}$/.test(r[0]));
assert.equal(daily.length,5996);
const bars = daily.slice(0,520).map(r=>{
  const [open,high,low,close,volume,amount]=fields.map(i=>{assert.match(r[i],/^-?\d+(?:\.\d+)?$/);return Number(r[i]);});
  return {date:r[0].replaceAll('/','-'),open,high,low,close,volume,amount};
});
assert(bars.every((b,i)=>!i||b.date>bars[i-1].date));
const engine={FormulaEngine,scanFutureFunctions}, dialect='tdx-a-share-v1', timeframe='1D';
const stockContext={code:'600519',name:'贵州茅台',industry:null};
const options={dialect,timeframe,stockContext,bars:toFormulaBars(bars,timeframe),dates:bars.map(b=>b.date),limit:bars.length};
const samples=definitions.map(([name,placement,expected])=>{
  const bytes=locate(folder,expected);
  assert.equal(sha(bytes),expected,`${name}: different source; do not compare under this receipt`);
  const source=decode(bytes); // input is not joined, normalized, edited or stripped of comments
  const lines=source.replace(/(?:\r?\n)+$/,'').split(/\r?\n/).length;
  const parse=validateSource(engine,source);
  const preview=evaluateOnBars(engine,{source,...options});
  const [chart]=evaluateFormulaChart({bars,timeframe,stockContext,formulas:[{id:1,name,placement,source,dialect,enabled:true}]});
  assert.equal(preview.ok, chart.error===null,`${name}: opposite adapter outcomes`);
  const item={name,placement,bytes:bytes.length,lines,rawSha256:sha(bytes),parse:parse.ok?{ok:true}:{ok:false,error:parse.error}};
  if (!preview.ok) return {...item,preview:{ok:false,error:preview.error},chart:{ok:false,error:chart.error}};
  assert.deepEqual(preview.outputs.map(o=>o.name),chart.lines.map(l=>l.name));
  for(const [i,o] of preview.outputs.entries()){
    assert.equal(o.data.length,bars.length);assert.deepEqual(o.data, chart.lines[i].points.map(p=>p.value));
    assert.deepEqual(o.style, chart.lines[i].style);
  }
  assert.deepEqual(preview.drawings,chart.drawings);
  return {...item,preview:{ok:true,outputs:preview.outputs.map(o=>({name:o.name,firstFiniteBar:o.data.findIndex(Number.isFinite)+1||null,drawMethod:o.style?.drawMethod??null})),drawings:preview.drawings.length,drawingTypes:[...new Set(preview.drawings.map(d=>d.function))],warnings:preview.warnings},chart:{ok:true,valuesStylesEventsEqualToPreview:true,warnings:chart.warnings}};
});
// Independent, non-private examples isolate the syntax failures and vary only one token/line break.
const syntaxCases = {
  inlineOr:'A:=C>O OR H>L; X:A;',newlineBeforeOr:'A:=C>O\n OR H>L; X:A;',
  comments:'X:C; {a}{b} Y:O;',commentsThenEmptyStatement:'X:C; {a}{b}; Y:O;',
};
const syntax=Object.fromEntries(Object.entries(syntaxCases).map(([id,source])=>{
  const r=validateSource(engine,source);return [id,r.ok?{ok:true}:{ok:false,error:r.error}];
}));
assert(syntax.inlineOr.ok && syntax.comments.ok,'positive parse controls failed');
console.log(JSON.stringify({dialect,timeframe,input:{symbol:'600519',priceBasis:'archived forward-adjusted daily OHLCV',sha256:sha(raw),bars:bars.length,first:bars[0].date,last:bars.at(-1).date},samples,syntax,scope:'Source-tree preview and chart adapters only. No native output columns for these exact exports, pixel check, intraday timestamp, financial or sector snapshots, production build or installed trainer.'},null,2));
