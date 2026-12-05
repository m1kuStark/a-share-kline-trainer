// Read only archived, hash-checked TDX exports. Run in the M9 checkout with node --import tsx.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {aggregateBars} from '../../../../../server/src/tdx/kline.ts';
import {toFormulaBars} from '../../../../../server/src/formulas/data.ts';
import {bundleEngineProvider} from '../../../../../server/src/formulas/engine.ts';
import {evaluateOnBars} from '../../../../../server/src/formulas/evaluate.ts';
import {evaluateFormulaChart} from '../../../../../web/src/formulaIndicators.ts';
const inventory=JSON.parse(readFileSync(new URL('../../M9-FIGURES-01/tdx-historical-columns.json',import.meta.url),'utf8'));
function table(ref,label) {
  const bytes=readFileSync(new URL('../../../tdx-export/'+ref.file,import.meta.url));assert.equal(createHash('sha256').update(bytes).digest('hex'),ref.sha256);
  const rows=new TextDecoder('gb18030',{fatal:true}).decode(bytes).split(/\r?\n/).map(s=>s.split('\t').map(c=>c.trim()));const heads=rows.filter(r=>r[0]===label&&r.includes('收盘'));assert.equal(heads.length,1);const data=rows.filter(r=>/^\d{4}\/\d{2}\/\d{2}$/.test(r[0]));assert.equal(data.length,ref.rows);assert(data.every((r,i)=>!i||r[0]>data[i-1][0]));return {head:heads[0],rows:data};
}
function field(head,name){assert.equal(head.filter(s=>s===name).length,1);return head.indexOf(name);}
function num(s){assert.match(s,/^-?\d+(?:\.\d+)?$/);return Number(s);}
const day=table(inventory.day,'日期'),indices=['开盘','最高','最低','收盘','成交量','成交额'].map(k=>field(day.head,k));
const daily=day.rows.map(row=>{const [open,high,low,close,volume,amount]=indices.map(i=>num(row[i]));return {date:row[0].replaceAll('/','-'),open,high,low,close,volume,amount};});
// Only the one entire statement that is legible in the archived volume formula editor.
const source='量比:IF(REF(VOL,1)>0,VOL/REF(VOL,1),0),NODRAW;',dialect='tdx-a-share-v1',engine=await bundleEngineProvider();const reports=[];
for(const ref of inventory.comparisons){
  const tf=ref.period, {head,rows}=table(ref,'时间'), cols=head.flatMap((h,i)=>h==='本机公式C.私列AJ'?[i]:[]);assert.equal(cols.length,3);
  const full=aggregateBars(daily,tf,true);const groups=new Map(full.map((b,i)=>[b.periodEndDate,i]));
  const observations=rows.map(r=>{const index=groups.get(r[0].replaceAll('/','-'));assert.notEqual(index,undefined,'unmatched observed period end');return index;});assert(observations.every((k,i)=>!i||k===observations[i-1]+1));
  function measure(input,positionsMode){
    const preview=evaluateOnBars(engine,{source,dialect,bars:toFormulaBars(input,tf),dates:input.map(b=>b.date),timeframe:tf,limit:input.length});assert(preview.ok,preview.error);
    const [chart]=evaluateFormulaChart({bars:input,timeframe:tf,formulas:[{id:1,name:'量比核对',source,dialect,enabled:true,placement:'sub'}]});assert.equal(chart.error,null);
    const y=preview.outputs[0].data;assert.equal(preview.outputs[0].style.hidden,true);assert.deepEqual(chart.lines[0].points.map(p=>p.value),y);
    const columns=cols.map(col=>({column:col+1,printedNumeric:0,sameAtTwoDecimals:0,firstPrintDifference:null,printedBlank:0,bothUnavailable:0,firstBlankVsNumber:null,maxRawDifference:null}));
    for(let n=0;n<rows.length;n++){const index=positionsMode==='full'?observations[n]:n, value=y[index],date=rows[n][0];if(index>0){const prior=input[index-1].volume;const independent=prior>0?input[index].volume/prior:0;assert(Math.abs(value-independent)<1e-12,'unit-independent ratio');}
      cols.forEach((col,i)=>{const printed=rows[n][col],o=columns[i];if(printed===''){o.printedBlank++;if(value==null)o.bothUnavailable++;else o.firstBlankVsNumber??={date,computed:value};return;}
        assert.match(printed,/^-?\d+\.\d{2}$/);o.printedNumeric++;if(value!=null&&value.toFixed(2)===printed)o.sameAtTwoDecimals++;else o.firstPrintDifference??={date,printed,computed:value};if(value!=null)o.maxRawDifference=Math.max(o.maxRawDifference??0,Math.abs(num(printed)-value));
      });}
    return {barsRead:input.length,firstComputedPeriodEnd:input[0].periodEndDate,columns,firstValue:y[positionsMode==='full'?observations[0]:0],lastValue:y[positionsMode==='full'?observations.at(-1):rows.length-1]};
  }
  reports.push({timeframe:tf,file:ref.file,sha256:ref.sha256,observations:rows.length,firstPrintedPeriodEnd:rows[0][0],lastPrintedPeriodEnd:rows.at(-1)[0],lastPrinted:cols.map(c=>rows.at(-1)[c]),allAvailableHistory:measure(full,'full'),fromFirstExportedBar:measure(observations.map(i=>full[i]),'slice')});
}
console.log(JSON.stringify({basis:'One legible expression, not the entire volume formula. Compare literal two-decimal fields, not exact raw equality. Neither historical mode authenticates the terminal calculation start or its build. First exported blank is not zero.',source,dialect,m9Source:'d7cf295990f27df273f2514382bb40a838c9db1c',daily:inventory.day,reports},null,2));