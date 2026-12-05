/** Read the runner's collection-only receipt. Never count --list rows as executed tests. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, '../../../..');
const bytes = file => readFileSync(file), json = file => JSON.parse(bytes(file).toString('utf8').replace(/^\uFEFF/, ''));
const hash = data => createHash('sha256').update(data).digest('hex');
function* specs(suite) { yield* suite.specs ?? []; for (const child of suite.suites ?? []) yield* specs(child); }
function rows(report) { return [...specs(report)].flatMap(s => s.tests.map(t => ({id:s.id, project:t.projectName, file:basename(s.file), title:s.title, attempts:t.results.length}))); }
function sortedUnique(entries) {
  const keys = entries.map(r => { assert.ok(typeof r.id === 'string' && r.id.length && typeof r.project === 'string', 'missing test/project identity'); return JSON.stringify([r.id,r.project]); }).sort();
  assert.equal(new Set(keys).size, keys.length, 'duplicate test/project identity'); return keys;
}
export function compareCollection(baseline, collected) {
  const old = sortedUnique(baseline), fresh = sortedUnique(collected);
  const a = new Set(old), b = new Set(fresh), missing = old.filter(k => !b.has(k)), extra = fresh.filter(k => !a.has(k));
  assert.ok(!missing.length && !extra.length, `collection identity mismatch: missing=${missing.length} extra=${extra.length} ${JSON.stringify({missing,extra})}`);
  assert.ok(collected.every(r => r.attempts === 0), 'not a collection-only report');
  return {uniqueTestProjectIds:fresh.length, missing:0, extra:0, duplicates:0, sortedKeysSHA256:hash(JSON.stringify(fresh)), attemptsExecuted:0};
}
export function auditInventory(folderName) {
  assert.match(folderName ?? '', /^m9-inventory-[0-9a-f-]{36}$/);
  const coord = join(repo,'.runs',folderName), outer = json(join(coord,'receipt.json')), log = bytes(join(coord,'outer.log'));
  assert.equal(outer.nativeExit,0,'project runner failed'); assert.equal(hash(log),outer.outerLogSHA256); assert.equal(outer.command,'npm run journey -- --list --retries=0');
  const manifests = [...log.toString().matchAll(/^Run manifest: (.+?\/manifest\.json|.+?\\manifest\.json)\r?$/gm)]; assert.equal(manifests.length,1,'expected one owned manifest');
  const mp=resolve(manifests[0][1]), mf=json(mp), run=join(repo,'.runs',mf.runId); assert.match(mf.runId,/^run-[0-9a-f-]{36}$/);
  assert.equal(mp,join(run,'manifest.json')); assert.equal(mf.mode,'journey'); assert.equal(resolve(mf.root),repo); assert.equal(resolve(mf.databasePath),join(run,'trainer.sqlite'));
  const reportPath=join(run,'artifacts/browser-results.json'), report=json(reportPath); assert.deepEqual(report.config.argv.slice(2),['test','--list','--retries=0']); assert.deepEqual(report.errors,[]); assert.equal(report.config.workers,1);
  const times=[outer.startedUTC,mf.createdAt,report.stats.startTime,outer.endedUTC].map(Date.parse); assert.ok(times.every((n,i)=>Number.isFinite(n)&&(!i||n>=times[i-1])),'outside collection time interval');
  const baseline=json(join(here,'../M9-NATIVE-PARITY-01/full-journey-20261203.json')); assert.equal(mf.commit,baseline.head); assert.equal(baseline.shards.length,3);
  const reference=baseline.shards.flatMap(s=>{assert.notEqual(s.runId,mf.runId);const p=join(repo,'.runs',s.runId,'artifacts/browser-results.json');assert.equal(hash(bytes(p)),s.reportSHA256);return rows(json(p));}); assert.equal(reference.length,baseline.uniqueTestProjectIds);
  const snapshot=join(run,'tdx-snapshot/snapshot.json'), snap=json(snapshot), oldSnapshot=join(repo,'.runs',baseline.shards[0].runId,'tdx-snapshot/snapshot.json'); assert.equal(resolve(mf.tdxRoot),dirname(snapshot)); assert.equal(hash(bytes(snapshot)),hash(bytes(oldSnapshot))); for(const f of snap.files){const b=bytes(join(dirname(snapshot),f.path));assert.equal(b.length,f.bytes);assert.equal(hash(b),f.sha256);}
  const now=rows(report), identity=compareCollection(reference,now), priorMissing=json(join(here,'full-pre-review-rejected.json')).missing;
  const recovered=priorMissing.map(m=>{const hits=now.filter(r=>r.id===m.testId && r.file===m.file && r.title===m.title);assert.equal(hits.length,1);return {id:hits[0].id,project:hits[0].project,file:m.file,title:m.title};}); const migration=now.filter(r=>r.file==='migration-v127.spec.ts');assert.equal(migration.length,1);
  return {scope:'Collection only; no browser assertions ran. Exact test/project identities from all original three shards.',coordinator:folderName,runId:mf.runId,head:mf.commit,command:outer.command,nativeExit:outer.nativeExit,startedUTC:outer.startedUTC,endedUTC:outer.endedUTC,outerLogSHA256:hash(log),manifestSHA256:hash(bytes(mp)),reportSHA256:hash(bytes(reportPath)),snapshotSHA256:hash(bytes(snapshot)),baselineReportsSHA256:baseline.shards.map(s=>s.reportSHA256),specFiles:new Set(now.map(r=>r.file)).size,...identity,recovered,migration:{id:migration[0].id,project:migration[0].project}};
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) console.log(JSON.stringify(auditInventory(process.argv[2]),null,2));
