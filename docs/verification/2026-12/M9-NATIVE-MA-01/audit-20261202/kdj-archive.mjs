// Archived period OHLC and named KDJ values, not a V7.71 sample. All inputs are hash-locked.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { FormulaEngine } from '../../../../../web/src/formula-engine/FormulaEngine.ts';
import { toMarketData } from '../../../../../web/src/formulaIndicators.ts';
const old=JSON.parse(readFileSync(new URL('../../M9-FIGURES-01/tdx-historical-columns.json',import.meta.url),'utf8'));
const get=({file,sha256},key)=>{
  const bytes=readFileSync(new URL('../../../tdx-export/'+file,import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),sha256);
  const rr=new TextDecoder('gb18030',{fatal:true}).decode(bytes).split(/\r?\n/).map(s=>s.split('\t').map(t=>t.trim()));
  const heads=rr.filter(r=>r[0]===key&&r.includes('开盘')); assert.equal(heads.length,1);
  const col=name=>{const i=heads[0].indexOf(name); assert(i>=0&&heads[0].lastIndexOf(name)===i); return i};
  const rows=rr.filter(r=>/^\d{4}\/\d{2}\/\d{2}$/.test(r[0])); assert(rows.length&&rows.every((r,i)=>!i||r[0]>rows[i-1][0])); return {rows,col};
};
const num=s=>{assert(s!=='' && Number.isFinite(Number(s))); return Number(s)};
const key=(d,p)=>{if(p==='1M')return d.slice(0,7); const date=new Date(d.replaceAll('/','-')+'T00:00:00Z');date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);return date.toISOString().slice(0,10)};
const day=get(old.day,'日期'),vi=day.col('成交量');const result=[];
for (const ref of old.comparisons) {
  const p=ref.period; const native=get(ref,'时间'), groups=new Map();
  for(const r of day.rows){const k=key(r[0],p);groups.set(k,{last:r[0],volume:(groups.get(k)?.volume??0)+num(r[vi])})}
  const px=['开盘','最高','最低','收盘'].map(native.col), kdj=['KDJ.K','KDJ.D','KDJ.J'].map(native.col);
  const bars=native.rows.map(r=>{const g=groups.get(key(r[0],p));assert.equal(g?.last,r[0]);const [open,high,low,close]=px.map(i=>num(r[i])); return {date:r[0].replaceAll('/','-'),open,high,low,close,volume:g.volume}});
  const out=new FormulaEngine().evaluate('K:"KDJ.K"(9,3,3); D:"KDJ.D"(9,3,3); J:"KDJ.J"(9,3,3);',toMarketData(bars),{dialect:'tdx-a-share-v1',seriesTimeframe:p}).outputs;
  assert.deepEqual(out.map(o=>o.name),['K','D','J']); assert(out.every(o=>o.data.length===bars.length));
  let withinHalf=0, withinArchivedRule=0; const beyond=[];
  native.rows.forEach((r,i)=>{ const diff=Math.max(...kdj.map((col,j)=>Math.abs(out[j].data[i]-num(r[col]))));assert(Number.isFinite(diff)); if(diff<=0.005)withinHalf++;if(diff<=0.00500001)withinArchivedRule++;else beyond.push(bars[i].date)});
  result.push({period:p,rows:bars.length,withinHalf,withinArchivedRule,beyond,sha256:ref.sha256});
}
console.log(JSON.stringify({basis:'archived printed period OHLC; V7.71 identity and actual KDJ parameters not recorded',dialect:'tdx-a-share-v1',calculationParameters:[9,3,3],daySha256:old.day.sha256,result},null,2));
process.exitCode=result.some(r=>r.withinHalf!==r.rows)?1:0;
