// Read-only evidence: give the same historical bar each of two observed catalog values.
// Neither is a dated membership series; the product must not present either as historical fact.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readDayFileRange } from '../../../../../server/src/tdx/dayfile.ts';
import { industryByCode, loadIndustryCatalog } from '../../../../../server/src/tdx/industry.ts';
import { toFormulaBars } from '../../../../../server/src/formulas/data.ts';
import { evaluateOnBars } from '../../../../../server/src/formulas/evaluate.ts';
import { FormulaEngine } from '../../../../../web/src/formula-engine/FormulaEngine.ts';
import { scanFutureFunctions } from '../../../../../web/src/formula-engine/futureFunctions.ts';
import { evaluateFormulaChart } from '../../../../../web/src/formulaIndicators.ts';

const root = process.argv[2]; assert(root, 'give the observed TDX root, read only');
const observation = JSON.parse(await readFile(new URL('./source.json', import.meta.url), 'utf8'));
const target = observation.differencesBetweenObservations.find(s => s.symbol === 'sz301313');
assert(target); assert.equal(target.effectiveFrom, null); assert.equal(target.publishedAt, null);
const hash = b => createHash('sha256').update(b).digest('hex');
for (const f of ['tdxhy.cfg','tdxzs3.cfg']) {
  assert.equal(hash(await readFile(join(root, 'T0002', 'hq_cache', f))), observation.files[f], 'catalog changed: capture a separate observation');
}
const loaded = await loadIndustryCatalog({tdxRoot:root}); assert(loaded.ok);
const code = target.symbol.slice(2), member = industryByCode(loaded.catalog).get(code);
assert.equal(member?.id,target.current.index); assert.equal(member?.name,target.current.name);
const archiveDate = observation.rankMarketDate;
const dates = [archiveDate, '2026-11-16', '2026-11-30'];
const file = join(root, 'vipdoc', 'sz', 'lday', `${target.symbol}.day`);
const rows = await readDayFileRange(file, dates[0], '2026-12-01');
const sample = dates.map(d => {const row=rows.find(b => b.date===d); assert(row,`missing test price bar ${d}`);return row;});
const formula = {id:1, name:'PITOBS', source:'DRAWTEXT(1,C,HYBLOCK); X:1;', placement:'main', parameters:[], enabled:true, dialect:'tdx-a-share-v1'};
const checks = [];
for (const bar of sample) {
  for (const [catalog, sector] of Object.entries({rank:target.old, local:target.current})) {
    const stock = { code, name:target.name, industry:{ name:sector.name, indexCode:`sh${sector.index}` } };
    for (const mode of ['training','standalone','masked','replay']) {
      const result = evaluateOnBars({FormulaEngine, scanFutureFunctions}, {...formula, bars:toFormulaBars([bar]), dates:[bar.date],
        timeframe:'1D', limit:1, stockContext:stock, contextMode:mode});
      const [chart] = evaluateFormulaChart({bars:[bar], timeframe:'1D', formulas:[formula], contextMode:mode, stockContext:stock});
      assert.deepEqual(result.dependencies, chart.dependencies); assert.equal(result.ok, chart.error===null);
      if (mode === 'standalone') {
        assert(result.ok); assert.equal(result.dependencies.firstMissing,null);
        assert.deepEqual(result.drawings.map(x=>x.text), [sector.name]); assert.deepEqual(chart.drawings,result.drawings);
      } else {
        assert(!result.ok); assert.equal(result.dependencies.firstMissing,'HYBLOCK');
        assert.equal(result.dependencies.items.find(x=>x.field==='HYBLOCK')?.state,'unavailable');
        assert.deepEqual(chart.drawings,[]); const disclosed=JSON.stringify([result.dependencies, chart.error, result.error]);
        for(const value of [target.old.name,target.current.name,code,target.name]) assert(!disclosed.includes(value));
      }
      checks.push({bar:bar.date, catalog, mode, ok:result.ok, firstMissing:result.dependencies.firstMissing, label:result.ok ? result.drawings[0].text : null});
    }
  }
}
console.log(JSON.stringify({symbol:target.symbol,dates,columnsTested:'three individual raw daily bars; no price or signal comparison',
  priceBarSha256:hash(JSON.stringify(sample)), hasLocalPriceBarOn20261201:rows.some(b=>b.date==='2026-12-01'), previewAndChartPairs:checks.length,
  effectiveFrom:null,publishedAt:null,checks},null,2));
