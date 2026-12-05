// LOCAL research probe, not a product evaluator. Report public API names only, never source text or strings.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FormulaEngine } from '../../../../web/src/formula-engine/FormulaEngine.ts';
import { visitFormulaNodes } from '../../../../web/src/formula-engine/parameters.ts';

const engine = new FormulaEngine();
// A bounded catalogue for evidence collection, NOT a claim that an entry is implemented or unavailable.
const surfaces = new Map(Object.entries({
  identity:['NAMELIKE','CODELIKE'], clock:['FROMOPEN','TOTALFZNUM'], liveQuote:['DYNAINFO'],
  membership:['HYBLOCK','DYBLOCK','GNBLOCK','FGBLOCK','ZSBLOCK','INBLOCK'],
  marketRules:['ZTPRICE','DTPRICE'], fixedDrawing:['DRAWTEXT_FIX','DRAWNUMBER_FIX'],
}));
const group = new Map([...surfaces].flatMap(([key,names]) => names.map(name => [name,key])));
function profile(source) {
  const observed = new Map();
  function add(kind, publicName) {
    if (!observed.has(kind)) observed.set(kind,new Set());
    observed.get(kind).add(publicName);
  }
  visitFormulaNodes(engine.parse(source).body,node => {
    if (node.type==='PeriodReference') {
      const family = node.indicator.toUpperCase();
      add('indicatorCalls', ['MACD','KDJ'].includes(family) ? family : '(user indicator)');
    } else if (node.type==='Identifier' || node.type==='FunctionCall') {
      const name = node.name.toUpperCase();
      if (group.has(name)) add(group.get(name), name);
      if (name==='FINANCE' && node.type==='FunctionCall') {
        const field = node.arguments[0];
        add('finance',field?.type==='NumberLiteral' && Number.isSafeInteger(field.value) ? `FINANCE(${field.value})` : 'FINANCE(expression)');
      }
    }
  });
  return Object.fromEntries([...observed.keys()].sort().map(key => [key,[...observed.get(key)].sort()]));
}
assert.deepEqual(profile("{ FINANCE(77) } X:C; DRAWTEXT(1,C,'FROMOPEN HYBLOCK');"),{});
assert.deepEqual(profile('Y:Test.V(FINANCE(7)+FINANCE(N));'), {finance:['FINANCE(7)','FINANCE(expression)'],indicatorCalls:['(user indicator)']});
assert.deepEqual(profile('Y:IF(0,FROMOPEN,0);'),{clock:['FROMOPEN']}); // mentions, not reachability
assert.deepEqual(profile('Y:HYBLOCK; Z:HYBLOCK; Q:"KDJ.K"(3,2,1);'),{indicatorCalls:['KDJ'],membership:['HYBLOCK']});
// The local originals keep their own file names; locate them by content hash instead of by name.
function locate(dir, digest) {
  for (const entry of readdirSync(dir, {withFileTypes:true})) {
    if (!entry.isFile()) continue;
    const bytes = readFileSync(join(dir, entry.name));
    if (createHash('sha256').update(bytes).digest('hex') === digest) return bytes;
  }
  throw new Error(`local original not found in ${dir}: sha256 ${digest}`);
}
if (process.argv[2]==='--self-test') {
  console.log('PASS: comments/text, expression-valued fields, nested arguments, deduplication and conditional mentions');
} else {
  assert(process.argv[2], 'Pass the local directory of exported TXT files or --self-test');
  const receipt = JSON.parse(readFileSync(new URL('../M9-DIALECT-01/terminal-library/probe-results.json',import.meta.url),'utf8'));
  const samples = receipt.samples.map(({name,rawSha256}) => {
    const data = locate(process.argv[2], rawSha256);
    assert.equal(createHash('sha256').update(data).digest('hex'),rawSha256, `changed input: ${name}`);
    const source = new TextDecoder('gb18030',{fatal:true}).decode(data);
    return { name, rawSha256, publicMentions:profile(source) };
  });
  console.log(JSON.stringify({scope:'Syntactic mentions in each root definition: no dependency expansion, runtime reachability or terminal parity claims.',samples},null,2));
}
