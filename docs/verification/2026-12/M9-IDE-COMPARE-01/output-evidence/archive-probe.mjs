/** Verification-only replay of the previously identified private original. Never print its source or rows. */
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {compareScreenExport,decodeScreenExport,parseScreenExport} from '../../../../../web/src/nativeExportComparison.ts'
const dir=process.argv[2];if(!dir)throw Error('Pass the authorized local original directory; no automatic search.')
const fingerprint=b=>createHash('sha256').update(b).digest('hex')
// The local originals keep their own file names; locate them by content hash instead of by name.
function original(hash){for(const entry of readdirSync(dir,{withFileTypes:true})){if(!entry.isFile())continue;const b=readFileSync(join(dir,entry.name));if(fingerprint(b)===hash)return decodeScreenExport(b)}throw Error(`local original not found in ${dir}: sha256 ${hash}`)}
const tableHash='5c468427f75b03279ca19afccbb08800c83ef3fcdb038f4cb84a3a1e1e79a98c',sourceHash='ce148938a683c5299ed92f626f98daf2698c78e32aaad9005d74e3d8494fcc09';
const text=original(tableHash),file=parseScreenExport(text),name='本机公式A';
const draft={name,source:original(sourceHash),dialect:'tdx-a-share-v1',parameters:[]};
const basis={code:'600519',period:'1D',adjustment:'forward',seed:'2025-03-12',digits:'2',nativeParameters:'无',flagMode:'stickline',confirmed:true};
function compare(f){const r=compareScreenExport(f,draft,basis);return {rows:f.rows.length,matching:r.matchingBars,lines:r.lineEvidence,conditionCounts:r.conditions,conditionDateDifferences:r.counts.condition}}
const actual=compare(file);assert.equal(actual.rows,420);assert.equal(actual.matching,420);assert.deepEqual(actual.conditionCounts,{native:21,calculated:21});assert.equal(actual.conditionDateDifferences,0);
for(const line of actual.lines){const at=file.headers.indexOf(name+'.'+line.name),finite=file.rows.filter(row=>row[at]!=='').length;assert.ok(finite>0);assert.deepEqual(line,{name:line.name,status:'within-precision',finitePairs:finite,emptyPairs:actual.rows-finite,numericDifferences:0,missingDifferences:0,firstIndex:null})}
// Two separate negative controls: reparse an in-memory copy, disturb different printed columns/dates. Never write the original.
const changed=parseScreenExport(text),d=changed.headers.indexOf(name+'.DIFF'),e=changed.headers.indexOf(name+'.DEA');assert.notEqual(d,-1);assert.notEqual(e,-1);assert.ok(changed.rows[1][d] && changed.rows[3][e]);changed.rows[1][d]=(Number(changed.rows[1][d])+.02).toFixed(2);changed.rows[3][e]='';
const negative=compare(changed);assert.equal(negative.matching,418);assert.deepEqual(negative.lines.map(l=>[l.name,l.status,l.numericDifferences,l.missingDifferences,l.firstIndex]),[['DIFF','different',1,0,1],['DEA','different',0,1,3],['MACD','within-precision',0,0,null]]);assert.deepEqual(actual,compare(parseScreenExport(original(tableHash))));
console.log(JSON.stringify({evidenceClass:'replay of the existing screen export, not a new native witness',tableHash,sourceHash,from:file.bars[0].date,to:file.bars.at(-1).date,actual,inMemoryNegative:negative,missingFromThisOriginal:['M9FNCHECK','M9MACHECK','M9VOLCHECK'].filter(name=>!file.headers.some(h=>h.startsWith(name+'.'))) },null,2))
