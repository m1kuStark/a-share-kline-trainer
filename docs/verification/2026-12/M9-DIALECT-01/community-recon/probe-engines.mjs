// Research only. From the M9 checkout: node --import tsx <this file> <pinned HQChart webhqchart directory>.
// Doesn't open a database, fetch data, or accept a user formula. Both paths receive exactly the synthetic prefix.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';
import {FormulaEngine} from '../../../../../web/src/formula-engine/FormulaEngine.ts';
const hqSHA='14b1ce9166d91578d8bdda42ec103d81e23c767c';
const files={ 'umychart.js':'375e5442ff463cb24c182e7a24ddb145ab2ea4e55e7a9bf3faa937a8e49169ac', 'umychart.complier.js':'9d6eb6d6a9053c6d05e1cbf65062c6f2a92c8cdaebde5a25ce2be47393ba647f', 'umychart.index.data.js':'5a603ea225bec5125e3ef2cf87f588b30a9b7e34f7d619b05d60cd58ab474c5f' };
assert(process.argv[2],'Missing directory containing the three upstream webhqchart files');
let http=0;
const hq=vm.createContext({window:{},document:{},console:{log(){},warn(){},error(){}},JSNetwork:{HttpRequest(){++http;throw Error('HTTP disabled');}}});
// The pinned upstream files keep their own names; locate them by content hash instead of by name.
const locate=(dir,digest)=>{for(const entry of readdirSync(dir,{withFileTypes:true})){if(!entry.isFile())continue;const bytes=readFileSync(join(dir,entry.name));if(createHash('sha256').update(bytes).digest('hex')===digest)return bytes}throw Error(`pinned upstream file not found in ${dir}: sha256 ${digest}`)};
for(const [file,sha] of Object.entries(files)) {const bytes=locate(process.argv[2],sha);assert.equal(createHash('sha256').update(bytes).digest('hex'),sha,file);vm.runInContext(bytes.toString('utf8'),hq,{filename:file,timeout:5000});}
const bars=[];
for(let t=Date.UTC(2025,0,6);bars.length<175;t+=86400000) {const d=new Date(t);if([0,6].includes(d.getUTCDay()))continue;const i=bars.length, c=[10,11,9,13,8,12,7,14,8,12][i%10]+Math.floor(i/20)*0.5;bars.push({timestamp:t,open:10,close:c,high:Math.max(10,c)+1,low:Math.min(10,c)-1,volume:10000+i*125,amount:c*(10000+i*125)});}
const cases={parameter:'均线:MA(CLOSE,N);', drawing:"量:VOL,VOLSTICK; 比:VOL/REF(VOL,1),NODRAW; STICKLINE(C>O,H,L,2,0),COLORRED; DRAWTEXT(C>O,L,'标'),COLORYELLOW;", ema:'快:EMA(C,3);', kdj:'K值:"KDJ.K"(5,2,3);', quotedWeek:'周值:"MACD.DIF#WEEK";', bareWeek:'周值:MACD.DIF#WEEK;', clock:'时钟:FROMOPEN;', repaint:'回:BACKSET(C>12,2);'};
function m9(source,series) {
  try {const r=new FormulaEngine().evaluate(source,series,{dialect:'tdx-a-share-v1',seriesTimeframe:'1D',...(source===cases.parameter?{parameters:[{name:'N',min:1,max:8,defaultValue:3}]}:{})});
    const drawings={};for(const e of r.drawings??[]) (drawings[e.function]??=[]).push(e.barIndex);
    return {lines:r.outputs.map(o=>({name:o.name,data:o.data,hidden:o.style?.hidden===true,method:o.style?.drawMethod??null})),drawings,requests:[]};
  }catch(e){return {error:e.message,requests:[]};}
}
function hqRun(source,series,allowNested=true){
  const tuples=series.map((b,i)=>[Number(new Date(b.timestamp).toISOString().slice(0,10).replaceAll('-','')),series[i-1]?.close??b.open,b.open,b.high,b.low,b.close,b.volume,b.amount]);
  const data=new hq.ChartData(); data.Data=tuples.map(t=>Object.assign(new hq.HistoryData(),Object.fromEntries(['Date','YClose','Open','High','Low','Close','Vol','Amount'].map((k,i)=>[k,t[i]]))));
  let result,error;const requests=[];
  hq.JSComplier.Execute(source,{Symbol:'600000.sh',Data:data,SourceData:data,Arguments:[{Name:'N',Value:3}],NetworkFilter(q,cb){
    q.PreventDefault=true;const name=q.Name, symbol=q.Request?.Data?.symbol?.toLowerCase(),period=q.Request?.Data?.period; const served=allowNested&&name==='JSSymbolData::GetSymbolData'&&symbol==='600000.sh'&&[0,1].includes(period);
    requests.push({name,period:period??null,served,rows:served?series.length:0});if(!served)throw Error('Offline provider declined: '+name);
    cb({name:'synthetic',symbol,data:tuples});
  },Callback:r=>result=r},e=>{error=e.message??String(e);});
  if(error)return {error,requests};assert(result,'provider did not return a result');const drawings={};
  for(const o of result.filter(o=>o.Draw))drawings[o.Name]=Array.from(o.Draw.DrawData).flatMap((v,i)=>v==null?[]:[i]);
  return {lines:Array.from(result.filter(o=>!o.Draw),o=>({name:o.Name,data:Array.from(o.Data),hidden:o.IsShow===false,method:o.Type===6?'volstick':null,hqType:o.Type})),drawings,requests};
}
// Null means unavailable in this presentation, not zero; string outputs stay strings.
const safe=x=>typeof x==='number'&&!Number.isFinite(x)?null:x??null;
function summarize(r){if(r.error)return r;return {lines:r.lines.map(({data,...o})=>({...o,length:data.length,firstNumeric:data.findIndex(Number.isFinite),first5:data.slice(0,5).map(safe),last:safe(data.at(-1))})),drawings:Object.fromEntries(Object.entries(r.drawings).map(([n,v])=>[n,{count:v.length,first:v.slice(0,4)}])),requests:r.requests};}
const report={};for(const [key,source] of Object.entries(cases)){
  const a=m9(source,bars),b=hqRun(source,bars);
  const pairs=(a.lines??[]).flatMap(x=>{const y=b.lines?.find(o=>o.name===x.name);if(!y)return [];assert.equal(x.data.length,y.data.length);const ids=x.data.map((_,i)=>i).filter(i=>Number.isFinite(x.data[i])&&Number.isFinite(y.data[i]));const gap=i=>Math.abs(x.data[i]-y.data[i]);const first=x.data.findIndex((v,i)=>{const w=y.data[i];return Number.isFinite(v)&&Number.isFinite(w)?gap(i)>1e-9:safe(v)!==safe(w);});return [{name:x.name,comparable:ids.length,maxAbs:ids.length?Math.max(...ids.map(gap)):null,firstDifferent:first<0?null:{bar:first,m9:safe(x.data[first]),hq:safe(y.data[first])}}];});
  if(key==='parameter')for(const v of [a,b]){assert.equal(v.lines[0].data[2],10);assert.equal(v.lines[0].data[3],11);}
  if(key==='drawing'){const expected=bars.flatMap((x,i)=>x.close>x.open?[i]:[]);for(const v of [a,b]){assert.equal(v.lines[0].data[1],101.25);assert.equal(v.lines[0].method,'volstick');assert.equal(v.lines[1].hidden,true);assert.deepEqual(v.drawings.STICKLINE,expected);assert.deepEqual(v.drawings.DRAWTEXT,expected);}}
  if(key==='kdj'){for(const v of [a,b])assert(v.lines[0].data.some(Number.isFinite));assert(b.requests.some(q=>q.served));}
  if(key==='quotedWeek'){assert(a.lines[0].data.some(Number.isFinite));assert(b.lines[0].data.every(x=>x==='MACD.DIF#WEEK'));}
  if(key==='bareWeek')assert(b.lines[0].data.some(Number.isFinite));
  if(key==='clock'){assert.match(a.error,/FROMOPEN/);assert.match(b.error,/declined/);}
  report[key]={source,m9:summarize(a),hq:summarize(b),pairs};
}
const noProvider=hqRun(cases.kdj,bars,false);assert.match(noProvider.error,/declined/);
// Control for a rewritten historical mark: in this fixture bar 3 is the first close >12.
const repaint={};for(const [name,run] of [['m9',m9],['hq',hqRun]]){const before=run(cases.repaint,bars.slice(0,3)).lines[0].data[2],after=run(cases.repaint,bars.slice(0,4)).lines[0].data[2];assert.equal(before,0);assert.equal(after,1);repaint[name]={bar:2,atPrefix3:before,atPrefix4:after};}
assert.equal(http,0);
console.log(JSON.stringify({basis:'Synthetic weekdays, no exchange holidays or true terminal output; differences have no presumed winner. Draw events are not pixel comparisons.',rows:bars.length,hqSHA,files,m9Source:'d7cf295990f27df273f2514382bb40a838c9db1c',report,kdjWithoutHistoryProvider:noProvider,repaint,transportAttempts:http},null,2));