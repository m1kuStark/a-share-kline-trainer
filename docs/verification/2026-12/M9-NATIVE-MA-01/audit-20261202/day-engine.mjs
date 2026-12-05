// Verification only: Python feeds independent expectations, not the product's inputs.
// The product reader decodes the pinned .day range itself. No terminal indicator output here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FormulaEngine } from '../../../../../web/src/formula-engine/FormulaEngine.ts';
import { readDayFileRange } from '../../../../../server/src/tdx/dayfile.ts';

const { root, from, to, cases } = JSON.parse(readFileSync(0, 'utf8'));
const engine = new FormulaEngine();
const output = [];
for (const sample of cases) {
  const { market, code } = sample;
  const bars = await readDayFileRange(join(root, 'vipdoc', market, 'lday', `${market}${code}.day`), from, to);
  assert.deepEqual(bars, sample.bars, `${code}: raw OHLCV, amount and dates`);
  assert(bars.length >= 20);
  const marketBars = bars.map(b => ({...b, timestamp: Date.parse(`${b.date}T00:00:00Z`)}));
  const options = {dialect:'tdx-a-share-v1', seriesTimeframe:'1D', contextMode:'standalone', stockContext:{code,name:'',industry:null}, parameters:[{ name:'N', min:1, max:60, defaultValue:5 }]};
  const priceAndVolume = (input, n, alias='P') => engine.evaluate(`${alias}:MA(C,N); Q:REF(MA(V,N),1);`, input, {...options,parameterOverrides:{N:n}}).outputs.map(o=>o.data);
  const center = Math.trunc(bars.length/2);
  const shifted = marketBars.map(b => ({...b, timestamp:b.timestamp+28*86400000}));
  const shocked = marketBars.map((b,i) => i!==center ? b : {...b,close:b.close+2,high:Math.max(b.high,b.close+2),volume:b.volume+1_000_000});
  const changed = (before, after) => before.flatMap((x,i) => Object.is(x,after[i]) ? [] : [i]);
  for(const {n,expected} of sample.windows) {
    const actual = priceAndVolume(marketBars, n);
    assert.deepEqual(actual, expected.map(line=>line.map(v=>v===null?NaN:v)), `${code} N=${n}: independent binary32 model`);
    assert.deepEqual(priceAndVolume(shifted,n,'RENAMED'), actual, `${code}: OHLCV-only formula is insensitive to date labels and output name`);
    assert.deepEqual(priceAndVolume(marketBars.slice(0,center+1),n), actual.map(line=>line.slice(0,center+1)), `${code}: disclosed prefix`);
    const affected=priceAndVolume(shocked,n).map((line,i)=>changed(actual[i],line));
    assert.deepEqual(affected, [0,1].map(lag=>Array.from({length:n},(_,j)=>center+lag+j)),`${code}: one edited input affects only its own windows`);
    const finite = actual.flat().filter(Number.isFinite).length;
    output.push({market,code,n,from:bars[0].date,to:bars.at(-1).date,bars:bars.length,finite,missing:2*bars.length-finite,shockChanged:affected.map(x=>x.length),prefixBars:center+1,rangeSha256:sample.rangeSha256});
  }
}
console.log(JSON.stringify(output));
