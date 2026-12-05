// Independent expected types transcribed from TDX's published FINANCE(3) entry, not BOARD_TYPE.
// Identity fixtures, not observations from a second terminal session. Exit 1 means a REAL product discrepancy.
import { FormulaEngine } from '../../../../../web/src/formula-engine/FormulaEngine.ts';
const engine = new FormulaEngine();
const bars = [{ open:1,high:1,low:1,close:1,volume:100,timestamp:Date.UTC(2024,0,2) }];
const src='TYPEVAL:FINANCE(3); MATCHGEM:FINANCE(3)=3;';
const ids=[['600036','main',1],['300750','ChiNext',3],['688981','STAR',4],['920002','BSE',2]];
const rows=ids.map(([code,board,official])=>{
  const options={ dialect:'tdx-a-share-v1',seriesTimeframe:'1D',contextMode:'standalone',stockContext:{code,name:'',industry:null} };
  const items=engine.inspectDependencies(src,options,undefined,bars[0]).items;
  const [type,gem]=engine.evaluate(src,bars,options).outputs.map(o=>o.data[0]);
  return {code,board,official,type,gemExpected:Number(official===3),gemCalculated:gem,reportedState:items.find(i=>i.field==='FINANCE(3)')?.state,wrong:type!==official || gem!==Number(official===3)};
});
console.log(JSON.stringify({basis:'public TDX function manual; not a V7.71 screen export',source:'https://help.tdx.com.cn/gspt/docs/markdown/redword/functionlist.html',rows},null,2));
process.exitCode=rows.some(r=>r.wrong)?1:0;
