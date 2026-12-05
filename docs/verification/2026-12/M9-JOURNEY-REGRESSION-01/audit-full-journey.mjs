/** Read-only: certify that these results came from one fresh, complete cohort, not targeted reruns. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, '../../../..');
const coordinator = process.argv[2];
assert.ok(/^m9-complete-[0-9a-f-]{36}$/.test(coordinator), 'pass the isolated coordinator folder name');
const root = join(repo, '.runs', coordinator);
const bytes = p => readFileSync(p), json = p => JSON.parse(bytes(p).toString('utf8').replace(/^\uFEFF/, ''));
const hash = bytes => createHash('sha256').update(bytes).digest('hex'), sha = p => hash(bytes(p));
const receipt = json(join(root, 'receipt.json')), baseline = json(join(here, '../M9-NATIVE-PARITY-01/full-journey-20261203.json'));
const before = json(join(root, 'before.json')), after = json(join(root, 'after.json'));
assert.deepEqual(before.entries, after.entries, 'product or test source changed during run');
assert.equal(hash(JSON.stringify(before.entries)), before.sourceSHA256);
assert.equal(before.files, Object.keys(before.entries).length); assert.equal(before.files, receipt.sourceCount);
assert.equal(before.head, baseline.head); assert.equal(before.head, after.head); assert.equal(before.head, receipt.head);
assert.ok(receipt.sourceStable); assert.equal(before.sourceSHA256, receipt.sourceSHA256); assert.equal(before.sourceSHA256, receipt.sourceAfterSHA256);
const logPath = join(root, 'coordinator.log'), log = bytes(logPath).toString('utf8'); assert.equal(sha(logPath), receipt.coordinatorLogSHA256);
const oldPackage = json(join(here, 'v127-input-identity.json')); assert.equal(oldPackage.zipSHA256, receipt.migrationZipSHA256); assert.equal(oldPackage.release.version, '1.2.7');
const started = Date.parse(receipt.startedUTC), ended = Date.parse(receipt.endedUTC); assert.ok(started < ended);
const refs = [...log.matchAll(/^\[shard (\d+)\] Run manifest: (.+)[\\/](run-[0-9a-f-]{36})[\\/]manifest\.json\r?$/gm)]
  .map(m=>({shard:Number(m[1]), runDir:resolve(m[2],m[3]), id:m[3]})).sort((a,b)=>a.shard-b.shard);
assert.deepEqual(refs.map(s=>s.shard),baseline.shards.map(s=>s.shard)); assert.equal(new Set(refs.map(s=>s.id)).size,refs.length);
const projectKey = (id, project) => JSON.stringify([id,project]);
function* specifications(suite) { yield* suite.specs ?? []; for (const nested of suite.suites ?? []) yield* specifications(nested); }
function inventory(report) { return [...specifications(report)].flatMap(s=>s.tests.map(t=>({key:projectKey(s.id,t.projectName), id:s.id,project:t.projectName,file:basename(s.file),title:s.title,test:t}))); }
const oldKeys = new Set();
for (const b of baseline.shards) { const p=join(repo,'.runs',b.runId,'artifacts/browser-results.json'); assert.equal(sha(p),b.reportSHA256);
  for(const row of inventory(json(p))){assert.ok(!oldKeys.has(row.key),'duplicate baseline test');oldKeys.add(row.key);} }
assert.equal(oldKeys.size,baseline.uniqueTestProjectIds);
const totals={passed:0,failed:0,skipped:0,flaky:0}, seen=new Map(), byFile={}, problems=[], shards=[];
for (const {shard,runDir,id} of refs) {
  assert.equal(runDir,join(repo,'.runs',id)); assert.ok(!baseline.shards.some(s=>s.runId===id));
  const mp=join(runDir,'manifest.json'), rp=join(runDir,'artifacts/browser-results.json'), snap=join(runDir,'tdx-snapshot/snapshot.json');
  const mf=json(mp), r=json(rp); assert.equal(mf.commit,receipt.head); assert.equal(mf.runId,id); assert.equal(resolve(mf.root),repo); assert.equal(resolve(mf.tdxRoot),dirname(snap));
  assert.equal(sha(snap),receipt.tdxSnapshotSHA256); for(const input of json(snap).files){const content=bytes(join(dirname(snap),input.path));assert.equal(content.length,input.bytes);assert.equal(hash(content),input.sha256);}
  assert.deepEqual(r.config.shard,{current:shard,total:refs.length}); assert.equal(r.config.workers,1);
  assert.deepEqual(r.config.argv.slice(2),['test',`--shard=${shard}/${refs.length}`,'--retries=0']);
  assert.ok(Date.parse(mf.createdAt)>=started && Date.parse(r.stats.startTime)>=Date.parse(mf.createdAt) && Date.parse(r.stats.startTime)<=ended);
  const counts={passed:0,failed:0,skipped:0,flaky:0}; const rows=inventory(r);
  for(const {key,id:testId,project,file,title,test} of rows){assert.ok(!seen.has(key),'duplicate test in fresh cohort'); assert.ok(oldKeys.has(key),'not in original cohort');
    assert.equal(test.results.length,1,'retried or missing attempt'); const result=test.results[0]; assert.equal(result.retry,0);
    const status=result.status==='passed' && test.status==='expected' ? 'passed' : result.status==='skipped' && test.status==='skipped' ? 'skipped' : test.status==='flaky' ? 'flaky' : 'failed';
    seen.set(key,status); counts[status]++; totals[status]++; byFile[file]??={passed:0,failed:0,skipped:0,flaky:0};byFile[file][status]++;
    if(status!=='passed')problems.push({shard,testId,project,file,title,status,nativeStatus:result.status});
  }
  assert.deepEqual([counts.passed,counts.failed,counts.skipped,counts.flaky],[r.stats.expected,r.stats.unexpected,r.stats.skipped,r.stats.flaky]);
  const label=log.match(new RegExp('^\\s+(PASS|FAIL)\\s+\\d+s\\s+journey shard '+shard+'/'+refs.length+'\\s*$','m'));assert.ok(label,'missing child exit summary');
  assert.equal(label[1],(counts.failed||r.errors.length)?'FAIL':'PASS');
  shards.push({shard,id,port:mf.port,databasePath:mf.databasePath,runnerStatus:label[1],globalErrors:r.errors.length,manifestSHA256:sha(mp),reportSHA256:sha(rp),journeyLogSHA256:sha(join(runDir,'artifacts/journey.log')),counts});
}
assert.equal(new Set(shards.map(s=>s.port)).size,shards.length);assert.equal(new Set(shards.map(s=>s.databasePath)).size,shards.length);
assert.equal(seen.size,oldKeys.size,'missing baseline tests'); assert.equal(receipt.nativeExit,shards.some(s=>s.runnerStatus==='FAIL')?1:0);
const subset = re => Object.fromEntries(Object.entries(byFile).filter(([f])=>re.test(f)).sort(([a],[b])=>a.localeCompare(b)));
const priorNotPassed=baseline.notPassed.map(x=>({shard:x.shard,testId:x.testId,file:x.file,title:x.title,previous:x.result,now:seen.get(projectKey(x.testId,x.project))}));
console.log(JSON.stringify({scope:'One fresh three-shard isolated Edge cohort. Same test/project IDs as the verified baseline, one attempt each. Not TDX parity or user acceptance.',coordinator,head:receipt.head,sourceCount:before.files,sourceSHA256:before.sourceSHA256,sourceUnchanged:true,startedUTC:receipt.startedUTC,endedUTC:receipt.endedUTC,nativeExit:receipt.nativeExit,coordinatorReceiptSHA256:sha(join(root,'receipt.json')),coordinatorLogSHA256:receipt.coordinatorLogSHA256,tdxSnapshotSHA256:receipt.tdxSnapshotSHA256,migrationZipSHA256:receipt.migrationZipSHA256,uniqueTestProjectIds:seen.size,identicalToBaselineInventory:true,attemptsPerTest:1,sortedKeysSHA256:hash(JSON.stringify([...seen.keys()].sort())),totals,shards,formulaFiles:subset(/^formula-.*\.spec\.ts$/),kdj:byFile['kdj-indicator.spec.ts'],migration:byFile['migration-v127.spec.ts'],priorNotPassed,notPassed:problems},null,2));
