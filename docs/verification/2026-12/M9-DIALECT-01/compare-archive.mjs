// Run from the candidate tree: node --import tsx docs/verification/2026-12/M9-DIALECT-01/compare-archive.mjs
// All inputs are checked-in historical exports; do not discover a live data directory.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { aggregateBars } from '../../../../server/src/tdx/kline.ts'
import { toFormulaBars } from '../../../../server/src/formulas/data.ts'
import { evaluateOnBars } from '../../../../server/src/formulas/evaluate.ts'
import { bundleEngineProvider } from '../../../../server/src/formulas/engine.ts'
import { evaluateFormulaChart } from '../../../../web/src/formulaIndicators.ts'

const prior=JSON.parse(readFileSync(new URL('../M9-FIGURES-01/tdx-historical-columns.json',import.meta.url),'utf8'))
function read({file,sha256}, key) {
  const bytes=readFileSync(new URL('../../tdx-export/'+file,import.meta.url));assert.equal(createHash('sha256').update(bytes).digest('hex'),sha256)
  const lines=new TextDecoder('gb18030',{fatal:true}).decode(bytes).split(/\r?\n/).map(l=>l.split('\t').map(x=>x.trim()));const header=lines.find(row=>row[0]===key && row.includes('开盘'));assert(header)
  const rows=lines.filter(r=>/^\d{4}\/\d{2}\/\d{2}$/.test(r[0]));assert(rows.every((r,i)=>!i || rows[i-1][0]<r[0]));return {file,sha256,header,rows}
}
function number(s){assert.match(s,/^-?\d+(\.\d+)?$/);return Number(s)}
const day=read(prior.day,'日期'), cols=['开盘','最高','最低','收盘','成交量','成交额'].map(c=>{assert.equal(day.header.filter(h=>h===c).length,1);return day.header.indexOf(c)})
const bars=day.rows.map(row=>{const [open,high,low,close,volume,amount]=cols.map(c=>number(row[c]));return {date:row[0].replaceAll('/','-'),open,high,low,close,volume,amount}})
const source='数量:VOL; 周期码:PERIOD; 日期码:DATE;', engine=await bundleEngineProvider(), reports=[]
for(const entry of prior.comparisons){
  const data=read(entry,'时间'), timeframe=entry.period, code=timeframe==='1W'?6:7
  const groups=new Map(aggregateBars(bars,timeframe,true).map(b=>[b.periodEndDate,b]));const agg=data.rows.map(row=>{const b=groups.get(row[0].replaceAll('/','-'));assert(b,`Missing group ending on ${row[0]}`);return b})
  const api=evaluateOnBars(engine,{source,dialect:'tdx-a-share-v1',bars:toFormulaBars(agg,timeframe),dates:agg.map(b=>b.date),timeframe,limit:agg.length});assert(api.ok)
  const [plot]=evaluateFormulaChart({bars:agg,timeframe,formulas:[{id:1,name:'字段',source,dialect:'tdx-a-share-v1',enabled:true,placement:'sub'}]});assert.equal(plot.error,null)
  for(let i=0;i<3;i++)assert.deepEqual(plot.lines[i].points.map(p=>p.value),api.outputs[i].data)
  const out=api.outputs.map(o=>o.data), panes=data.header.flatMap((h,i)=>h==='私列C'?[i]:[]);assert.equal(panes.length,3)
  const priceVolume=data.header.indexOf('成交量');let matchingCopies=0
  const stats=panes.map((col,n)=>({occurrence:n+1,columnOneBased:col+1,numeric:0,blank:0,exact:0,withinHalfLot:0,withinOneLot:0,maxAbsLots:0,firstBeyondHalfLot:null}))
  data.rows.forEach((row,i)=>{
    const date=row[0].replaceAll('/','-');assert.equal(out[0][i],Math.fround(Math.fround(agg[i].volume)/100));assert.equal(out[1][i],code);assert.equal(out[2][i],Number(date.replaceAll('-',''))-19000000)
    if(panes.every(col=>row[col]!=='' && number(row[col])===number(row[priceVolume])))matchingCopies++
    panes.forEach((col,n)=>{const stat=stats[n];if(!row[col]){stat.blank++;return}const printed=number(row[col]),diff=Number(Math.abs(out[0][i]-printed).toFixed(6));stat.numeric++;if(diff===0)stat.exact++;if(diff<=.5)stat.withinHalfLot++;else stat.firstBeyondHalfLot??={date,engineLots:out[0][i],printedLots:printed};if(diff<=1)stat.withinOneLot++;stat.maxAbsLots=Math.max(stat.maxAbsLots,diff)})
  })
  const i=agg.length-1;reports.push({file:data.file,sha256:data.sha256,timeframe,rows:agg.length,dateRange:[agg[0].periodEndDate,agg[i].periodEndDate],allPanesEqualQuoteVolume:matchingCopies,previewChartExactRows:agg.length,columns:stats,last:{axisKey:agg[i].date,end:agg[i].periodEndDate,shares:agg[i].volume,lots:out[0][i],printed:panes.map(c=>number(data.rows[i][c])),period:out[1][i],date:out[2][i]}})
}
assert.deepEqual(reports[0].last,{axisKey:'2026-08-31',end:'2026-09-02',shares:7622006,lots:76220.0625,printed:[76220,76220,76220],period:6,date:1260902})
console.log(JSON.stringify({basis:'600519; OHLCVA from historical QFQ daily export. Volume columns are printed observations, not the private formula source. DATE is checked against exported period end; PERIOD against documented code, not a printed PERIOD column. No client build attribution.',source,day:{file:day.file,sha256:day.sha256,rows:bars.length},reports},null,2))
