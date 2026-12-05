// Visual evidence from candidate numerical outputs, not a native-terminal screenshot or a complete drawing renderer.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {FormulaEngine} from '../../../../web/src/formula-engine/FormulaEngine.ts';
import {evaluateFormulaChart} from '../../../../web/src/formulaIndicators.ts';
import {toFormulaBars} from '../../../../server/src/formulas/data.ts';

const check=(bytes,expected)=>assert.equal(createHash('sha256').update(bytes).digest('hex'),expected);
// The local original keeps its own file name; locate it by content hash instead of by name.
const locate=(dir,digest)=>{for(const entry of readdirSync(dir,{withFileTypes:true})){if(!entry.isFile())continue;const bytes=readFileSync(join(dir,entry.name));if(createHash('sha256').update(bytes).digest('hex')===digest)return bytes}throw Error(`local original not found in ${dir}: sha256 ${digest}`)};
const decode=b=>new TextDecoder('gb18030',{fatal:true}).decode(b);
assert(process.argv[2], 'Pass the private directory of the exported originals');
const receipt=JSON.parse(readFileSync(new URL('./final-samples.json',import.meta.url),'utf8'));
const target=receipt.samples.find(s=>s.name==='本机公式A'), bytes=locate(process.argv[2],target.rawSha256);
check(bytes,target.rawSha256); const source=decode(bytes);
const archive=readFileSync(new URL('../../tdx-export/tdx_qfq_600519.txt',import.meta.url)); check(archive,receipt.input.sha256);
const rows=decode(archive).split(/\r?\n/).map(r=>r.split('\t').map(c=>c.trim()));
const heads=rows.filter(r=>r[0]==='日期'&&r.includes('收盘'));assert.equal(heads.length,1);
const columns=['开盘','最高','最低','收盘','成交量','成交额'].map(c=>{assert.equal(heads[0].filter(s=>s===c).length,1);return heads[0].indexOf(c);});
const bars=rows.filter(r=>/^\d{4}\/\d{2}\/\d{2}$/.test(r[0])).slice(0,receipt.input.bars).map(r=>{
  const [open,high,low,close,volume,amount]=columns.map(c=>{assert.match(r[c],/^-?\d+(?:\.\d+)?$/);return Number(r[c]);});
  return {date:r[0].replaceAll('/','-'),open,high,low,close,volume,amount};
});
assert.equal(bars.length,520); assert.equal(bars[0].date,receipt.input.first); assert.equal(bars.at(-1).date,receipt.input.last);
const formula={id:1,name:target.name,source,placement:'sub',dialect:'tdx-a-share-v1',enabled:true,parameters:[]};
const [plot]=evaluateFormulaChart({bars,timeframe:'1D',formulas:[formula]}); assert.equal(plot.error,null);
const byName=new Map(plot.lines.map(l=>[l.name,l.points.map(p=>p.value)]));assert.deepEqual([...byName.keys()],['DIFF','DEA','MACD']);
const first=Object.fromEntries([...byName].map(([k,vs])=>[k,vs.findIndex(v=>v!==null)+1])); assert.deepEqual(first,{DIFF:26,DEA:34,MACD:34});
const count=64, cutoff=bars[count-1].date, [prefix]=evaluateFormulaChart({bars:bars.slice(0,count),timeframe:'1D',formulas:[formula]});
assert.equal(prefix.error,null);for(const l of prefix.lines)assert.deepEqual(l.points.map(p=>p.value),byName.get(l.name).slice(0,count));
const events=new FormulaEngine().evaluate(source,toFormulaBars(bars,'1D'),{seriesTimeframe:'1D',dialect:'tdx-a-share-v1'}).drawings;
assert.equal(events.length,21); const spans=events.filter(e=>e.function==='STICKLINE'&&e.barIndex<count).map(e=>e.barIndex+1);
console.log(JSON.stringify({input:receipt.input,formulaSHA256:target.rawSha256,first,displayed:count,cutoff,extraSticklineBars:spans,points:bars.slice(0,count).map((b,i)=>({date:b.date,o:b.open,h:b.high,l:b.low,c:b.close,volume:b.volume,dif:byName.get('DIFF')[i],dea:byName.get('DEA')[i],macd:byName.get('MACD')[i]}))}));
