// Private offline test page: only the ordinary OHLCV bars and ticker are transferred, never formula text or other table columns.
import '../../../../web/src/indicators.ts';
import {init,dispose} from 'klinecharts';
import {FormulaEngine} from '../../../../web/src/formula-engine/FormulaEngine.ts';
import {toMarketData} from '../../../../web/src/formulaIndicators.ts';

window.monthRoutes=async (bars,code,params)=>{
  const market=toMarketData(bars,undefined,'1M',true),axes=['K','D','J'];
  const outs=new FormulaEngine().evaluate(axes.map(n=>`${n}:"KDJ.${n}"(${params.join(',')});`).join(''),market,
    {dialect:'tdx-a-share-v1',seriesTimeframe:'1M'}).outputs;
  if(outs.length!==3||axes.some((n,i)=>outs[i].name!==n||outs[i].data.length!==bars.length))throw Error('formula output shape mismatch');
  // Non-finite input is an anomaly and never a warm-up blank (month-intake.test.mjs negative control).
  if(bars.some(b=>![b.open,b.high,b.low,b.close].every(Number.isFinite)))throw Error('non-finite KDJ input anomaly');
  // A warm-up blank is null on the registered pane. The formula engine returns NaN for the same blank (its MA convention; the
  // product plot layer maps it to null), so only the formula route may present NaN, and only as an empty. Infinity stays an anomaly.
  const finiteOrEmpty=v=>{if(v===null)return null;if(!Number.isFinite(v))throw Error('non-finite KDJ calculation anomaly');return v;};
  const formulaBlankOrValue=v=>Number.isNaN(v)?null:finiteOrEmpty(v);
  const formula=bars.map((_,i)=>outs.map(o=>formulaBlankOrValue(o.data[i])));
  const el=document.querySelector('#chart'),chart=init(el);if(!chart)throw Error('chart init failed');
  try{
    chart.setDataLoader({getBars:({type,callback})=>callback(type==='init'?market:[],false)});
    chart.setSymbol({ticker:code});chart.setPeriod({type:'month',span:1});chart.createIndicator({name:'KDJ',calcParams:params});
    for(let i=0;i<300;i++){
      const indicators=chart.getIndicators({name:'KDJ'}),loaded=chart.getDataList();
      if(indicators.length===1&&loaded.length===market.length&&indicators[0].result.length===market.length){
        if(!loaded.every((b,j)=>['timestamp','open','high','low','close','chartTimeframe'].every(k=>b[k]===market[j][k])))throw Error('registered chart input mismatch');
        if(JSON.stringify(indicators[0].calcParams)!==JSON.stringify(params))throw Error('registered chart parameters mismatch');
        return {formula,pane:indicators[0].result.map(row=>axes.map(n=>finiteOrEmpty(row[n.toLowerCase()])))};
      }
      await new Promise(r=>setTimeout(r,25));
    }
    throw Error('registered KDJ did not populate');
  }finally{dispose(chart);}
};
