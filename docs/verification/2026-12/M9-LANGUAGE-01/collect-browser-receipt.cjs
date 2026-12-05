// Reread the official isolated-run artifacts. Preserve all unexpected errors, not just totals.
const {readFileSync}=require('node:fs'); const {join,resolve,relative}=require('node:path');
const {createHash}=require('node:crypto'); const assert=require('node:assert/strict');
const repo=resolve(__dirname,'../../../..'), input=process.argv[2];
assert(input && /^(full-journey-attempt|final-full-journey)\.log$/.test(input));
const original=readFileSync(join(__dirname,input),'utf8');
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const keys=[...original.matchAll(/\[shard (\d+)\] Run manifest: .*?[\\/](run-[0-9a-f-]{36})[\\/]manifest\.json/g)].map(m=>({shard:+m[1],id:m[2]})).sort((a,b)=>a.shard-b.shard);
assert.equal(keys.length,3); assert.equal(new Set(keys.map(r=>r.id)).size,3);
const shards=keys.map(({shard,id})=>{
  const file=join(repo,'.runs',id,'artifacts/browser-results.json'), j=JSON.parse(readFileSync(file,'utf8'));
  const unusual=[], formula={expected:0,unexpected:0,flaky:0,skipped:0};
  function walk(suite){
    for(const spec of suite.specs||[])for(const test of spec.tests||[]){
      if(/(?:^|[\\/])formula[^\\/]*\.spec\.ts$/.test(spec.file)) formula[test.status]++;
      if(test.status!=='expected') unusual.push({file:spec.file,line:spec.line,title:spec.title,status:test.status,annotations:test.annotations,
        errors:test.results.flatMap(r=>(r.errors||[]).map(e=>String(e.message||e.value).replace(/\x1b\[[0-9;]*m/g,'')))});
    }
    (suite.suites||[]).forEach(walk);
  }
  walk(j); const {expected,unexpected,skipped,flaky}=j.stats;
  assert.equal(unusual.length,unexpected+skipped+flaky);
  const end=original.match(new RegExp('  (PASS|FAIL)\\s+\\d+s\\s+journey shard '+shard+'/3')); assert(end,'shard completion receipt absent');
  return {shard,runId:id,outcome:end[1],expected,unexpected,skipped,flaky,formula,unusual,artifacts:relative(repo,file).replaceAll('\\','/'),reportSHA256:hash(file),manifestSHA256:hash(join(repo,'.runs',id,'manifest.json')),snapshotSHA256:hash(join(repo,'.runs',id,'tdx-snapshot/snapshot.json'))};
});
const totals=Object.fromEntries(['expected','unexpected','skipped','flaky'].map(k=>[k,shards.reduce((n,s)=>n+s[k],0)]));
const formula=Object.fromEntries(Object.keys(totals).map(k=>[k,shards.reduce((n,s)=>n+s.formula[k],0)]));
console.log(JSON.stringify({command:'npm run journey:parallel -- --shards 3',log:input,exit:shards.every(s=>s.outcome==='PASS')?0:1,totals,formula,shards},null,2));
