// Read only. Certify the focused rerun against the failed cohort without counting it in the cohort.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, basename, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const here=dirname(fileURLToPath(import.meta.url)), repo=resolve(here,'../../../..');
const bytes=p=>readFileSync(p), json=p=>JSON.parse(bytes(p)), sha=p=>createHash('sha256').update(bytes(p)).digest('hex');
const rel=p=>relative(repo,p).split(sep).join('/');
const ref=p=>({path:rel(p),sha256:sha(p)});
const full=json(join(here,'post-review-full.json'));
const dirName=process.argv[2]; assert.match(dirName??'',/^phase-gap-focus-[0-9a-f-]{36}$/);
const outer=join(repo,'.runs',dirName), intake=json(join(outer,'intake.json')), receipt=json(join(outer,'receipt.json'));
const [failure]=full.notPassed; assert.equal(full.notPassed.length,1); assert.equal(full.nativeExit,1);
assert.equal(failure.file,'replay-phase-gap.spec.ts'); assert.equal(intake.testId,failure.testId);
assert.equal(intake.originalFullCoordinator,full.coordinator); assert.equal(intake.head,full.head);
assert.equal(receipt.command,'npm run journey -- e2e/replay-phase-gap.spec.ts --retries=0'); assert.equal(receipt.nativeExit,0);
assert.equal(sha(join(outer,'outer.log')),receipt.outerLogSHA256);
const matches=[...bytes(join(outer,'outer.log')).toString().matchAll(/^Run manifest: (.+[\\/](run-[0-9a-f-]{36})[\\/]manifest\.json)\r?$/gm)]; assert.equal(matches.length,1);
const [,focusManifest,focusId]=matches[0]; assert.equal(resolve(focusManifest),join(repo,'.runs',focusId,'manifest.json'));
const failShard=full.shards.find(s=>s.shard===failure.shard);assert.ok(failShard);assert.notEqual(focusId,failShard.id);
const before=json(join(repo,'.runs',full.coordinator,'before.json')),after=json(join(repo,'.runs',full.coordinator,'after.json'));
const spec='e2e/'+failure.file;assert.equal(before.entries[spec],after.entries[spec]);assert.equal(before.entries[spec],intake.specSHA256);assert.equal(intake.specSHA256,receipt.specAfterSHA256);assert.equal(sha(join(repo,spec)),intake.specSHA256);
function* specs(s){yield* s.specs??[];for(const c of s.suites??[]) yield* specs(c)}
function assetHashes(dir, prefix=''){return Object.fromEntries(readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(e=>{const p=join(dir,e.name),k=prefix+e.name;return e.isDirectory()?Object.entries(assetHashes(p,k+'/')):[[k,sha(p)]]}))}
function readSide(id,expected){
  const runDir=join(repo,'.runs',id),mp=join(runDir,'manifest.json'),mf=json(mp),rp=join(runDir,'artifacts/browser-results.json'),r=json(rp);
  assert.equal(mf.commit,full.head);assert.equal(mf.runId,id);assert.equal(resolve(mf.root),repo);assert.equal(resolve(mf.runDir),runDir);assert.equal(resolve(mf.databasePath),join(runDir,'trainer.sqlite'));
  const snapshot=join(runDir,'tdx-snapshot/snapshot.json'),sn=json(snapshot);assert.equal(resolve(mf.tdxRoot),dirname(snapshot));assert.equal(sha(snapshot),full.tdxSnapshotSHA256);assert.equal(sha(snapshot),intake.snapshotSHA256);
  for(const f of sn.files){const p=join(dirname(snapshot),f.path);assert.equal(bytes(p).length,f.bytes);assert.equal(sha(p),f.sha256)}
  assert.equal(r.errors.length,0); const all=[...specs(r)].flatMap(s=>s.tests.map(t=>({s,t})));const hit=all.filter(({s,t})=>s.id===failure.testId&&t.projectName===failure.project);assert.equal(hit.length,1);
  const [{s,t}]=hit;assert.equal(basename(s.file),failure.file);assert.equal(s.title,failure.title);assert.equal(t.results.length,1);const result=t.results[0];assert.equal(result.status,expected);assert.equal(result.retry,0);
  const lp=join(runDir,'artifacts/server.log'),start=Date.parse(result.startTime),end=start+result.duration;
  const lines=bytes(lp).toString().split(/\r?\n/).filter(l=>l.startsWith('{')).map(l=>JSON.parse(l));const env=[];
  for(const req of lines.filter(l=>l.time>=start&&l.time<=end&&l.req?.method==='GET'&&l.req.url==='/api/env')){const res=lines.find(l=>l.reqId===req.reqId&&l.res);assert.ok(res);env.push({requestId:req.reqId,requestMs:req.time-start,responseMs:res.time-start,status:res.res.statusCode,serverMs:Math.round(res.responseTime)})}
  const base={id,port:mf.port,manifest:ref(mp),report:ref(rp),serverLog:ref(lp),snapshot:ref(snapshot),verifiedSnapshotFiles:sn.files.length,attempt:1,status:result.status,startUTC:result.startTime,durationMs:result.duration,environmentRequests:env};
  if(expected==='failed'){
    assert.equal(sha(mp),failShard.manifestSHA256);assert.equal(sha(rp),failShard.reportSHA256);assert.equal(t.status,'unexpected');assert.deepEqual(r.config.shard,{current:failure.shard,total:full.shards.length});
    const a=result.attachments.find(a=>a.name==='error-context');assert.ok(a);const p=resolve(a.path);assert.ok(p.startsWith(join(runDir,'artifacts','test-results')+sep));const text=bytes(p).toString('utf8');
    for(const fact of ["locator('.replay-day')",'Timeout: 15000ms','element(s) not found','region "训练录像库"','button "导入录制" [disabled]','status: 正在处理录像…','导入的分享录像 (0)'])assert.ok(text.includes(fact),fact);
    Object.assign(base,{context:ref(p),attachmentNames:result.attachments.map(a=>a.name),lastObserved:{view:'训练录像库',importDisabled:true,status:'正在处理录像…',importedCount:0,firstReplayLabelMissing:true,timeoutMs:15000}});
  }else{
    assert.equal(all.length,1);assert.equal(r.stats.expected,1);assert.equal(r.stats.unexpected+r.stats.flaky+r.stats.skipped,0);assert.equal(t.status,'expected');assert.deepEqual(r.config.argv.slice(2),['test',spec,'--retries=0']);assert.ok(start>=Date.parse(receipt.startedUTC)&&end<=Date.parse(receipt.endedUTC));
    Object.assign(base,{screenshots:['phase-gap-close.png','phase-gap-back-open.png'].map(n=>{const p=join(runDir,'artifacts/screenshots',n);assert.equal(bytes(p).readUInt32BE(0),0x89504e47);return ref(p)})});
  }
  return {base,assets:assetHashes(join(runDir,'web'))};
}
const red=readSide(failShard.id,'failed'),solo=readSide(focusId,'passed');assert.notEqual(red.base.port,solo.base.port);assert.deepEqual(red.assets,solo.assets);
console.log(JSON.stringify({scope:'Original 360/361 cohort and one separate focused attempt. No retry or replacement of a result. No original browser-stage timings; server timestamps do not by themselves identify the client-side blocking operation.',head:full.head,testId:failure.testId,project:failure.project,specSHA256:intake.specSHA256,tdxSnapshotSHA256:intake.snapshotSHA256,fullCohort:ref(join(here,'post-review-full.json')),before:ref(join(repo,'.runs',full.coordinator,'before.json')),after:ref(join(repo,'.runs',full.coordinator,'after.json')),comparedWebAssets:red.assets,fullRun:red.base,focusedRun:{...solo.base,outerIntake:ref(join(outer,'intake.json')),outerLog:ref(join(outer,'outer.log')),outerReceipt:ref(join(outer,'receipt.json')),nativeExit:receipt.nativeExit},inputLimit:'Same spec and frozen market data; the recorder creates fresh IDs and timestamps. The original gzip was not archived; identical recording bytes are not claimed.'},null,2));
