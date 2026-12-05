// Count one complete zero-retry shard set. Never combine a focused retry or a different build.
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {join,dirname,resolve} from 'node:path';import {createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';
const dir=dirname(fileURLToPath(import.meta.url)), log=process.argv[2], exit=Number(process.argv[3]);assert(['journey-full.log','journey-final.log','journey-rc.log','journey-r3.log'].includes(log));assert([0,1].includes(exit));
const text=readFileSync(join(dir,log),'utf8');const refs=[...text.matchAll(/\[shard (\d+)\] Run manifest: (.+?)\s*$/gm)];const target=Number(text.match(/[（(]\s*(\d+) shards 并行[）)]/)?.[1]);assert.equal(refs.length,target);assert.equal(new Set(refs.map(m=>m[1])).size,target);
const sha=b=>createHash('sha256').update(b).digest('hex');const read=f=>JSON.parse(readFileSync(f,'utf8'));const zero=()=>({expected:0,unexpected:0,flaky:0,skipped:0});const total=zero(),formula=zero(), seen=new Set(); const failed=[],skipped=[];
function walk(suite,fn){for(const spec of suite.specs??[])for(const t of spec.tests)fn(spec,t); for(const child of suite.suites??[])walk(child,fn)}
const shards=refs.map(([,i,path])=>{
 const manifest=read(path.trim()); const file=join(manifest.artifactsDir,'browser-results.json');const report=read(file), counts=zero(), subset=zero();
 for(const suite of report.suites)walk(suite,(spec,t)=>{const uid=spec.id+'/'+t.projectName;assert(!seen.has(uid),`duplicate ${uid}`);seen.add(uid);assert(Object.hasOwn(total,t.status));counts[t.status]++;total[t.status]++;if(/(^|[\\/])formula[^\\/]*\.spec\.ts$/.test(spec.file)){subset[t.status]++;formula[t.status]++}
 if(t.status==='unexpected'||t.status==='skipped'){const item={shard:+i,file:spec.file,title:spec.title,status:t.results.map(r=>r.status),errors:t.results.flatMap(r=>(r.errors??[]).map(e=>e.message??e.value??String(e)))};(t.status==='unexpected'?failed:skipped).push(item)}});
 for(const k of Object.keys(counts))assert.equal(counts[k],report.stats[k],`${i}/${k}`);
 return {shard:+i,runId:manifest.runId,counts,formula:subset,reportSHA256:sha(readFileSync(file)),snapshotSHA256:sha(readFileSync(join(manifest.tdxRoot,'snapshot.json')))}
}).sort((a,b)=>a.shard-b.shard);
assert.equal(exit,total.unexpected?1:0);console.log(JSON.stringify({command:`node scripts/journey-parallel.mjs --shards ${target}`,log,exit,totals:total,formula,shards,failed,skipped},null,2));
