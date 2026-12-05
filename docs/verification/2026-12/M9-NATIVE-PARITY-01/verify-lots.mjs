/** Separate from the screen-only comparator: source = exact .day integers; expected = same-date native prints. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDayBuffer } from '../../../../server/src/tdx/dayfile.ts';
import { FormulaEngine } from '../../../../web/src/formula-engine/FormulaEngine.ts';
import { parseScreenExport, decodeScreenExport, printedDifference } from '../../../../web/src/nativeExportComparison.ts';
const manifest = JSON.parse(readFileSync(new URL('../M9-IDE-COMPARE-01/output-evidence/native-capture/batch-01-inputs.json', import.meta.url), 'utf8'));
const bytes=(area,meta)=>{const b=readFileSync(join(process.argv[2],area,meta.file));assert.equal(b.length,meta.bytes);assert.equal(createHash('sha256').update(b).digest('hex'),meta.sha256);return b};
const names=['LOTS','ONE','FRACT'];
const audit=manifest.samples.map(({code,files})=>{
  const b=parseDayBuffer(bytes('preparation',files.offline)); const table=parseScreenExport(decodeScreenExport(bytes('originals',files.daily))); assert.equal(table.code,code);
  const rows=new Map(table.bars.map((bar,i)=>[bar.date,table.rows[i]]));assert.equal(rows.size,table.rows.length);
  const ix=names.map(name=>{const key=manifest.dailyProbe+'.'+name,i=table.headers.indexOf(key);assert(i>=0&&i===table.headers.lastIndexOf(key));return i});
  const market=b.map(bar=>({...bar,timestamp:Date.parse(bar.date+'T00:00:00Z')}));
  const series=new FormulaEngine().evaluate('LOTS:VOL; ONE:MA(V,1); FRACT:(V-INTPART(V))*100;',market,{dialect:'tdx-a-share-v1',seriesTimeframe:'1D'}).outputs;
  assert.deepEqual(series.map(o=>o.name),names);assert(series.every(o=>o.data.length===b.length));
  const differences=Object.fromEntries(names.map(name=>[name,0]));
  b.forEach((bar,i)=>{const row=rows.get(bar.date);assert(row,bar.date);ix.forEach((col,j)=>{assert(/^[+-]?\d+\.\d{2}$/.test(row[col]));if(printedDifference(row[col],series[j].data[i])!==null)differences[names[j]]++})});
  return {code,rows:b.length,comparedCells:names.length*b.length,differences};
});
console.log(JSON.stringify({audit},null,2));if(audit.some(r=>Object.values(r.differences).some(n=>n)))process.exitCode=1;
