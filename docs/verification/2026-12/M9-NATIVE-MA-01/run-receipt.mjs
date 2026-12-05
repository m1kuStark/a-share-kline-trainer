// A compact receipt. Do not copy the full browser report, database, private files or HTTP request bodies.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, join, relative } from 'node:path'
const json = file => JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const manifest=json(process.argv[2]), dir=manifest.artifactsDir
const browser=json(join(dir,'browser-results.json')), stats=browser.stats
assert(stats.expected===31 && stats.unexpected===0 && stats.flaky===0 && stats.skipped===0,'read the incomplete/failed browser run before sealing a receipt')
const individual=[]
function walk(s){for(const sp of s.specs??[]) for(const t of sp.tests) individual.push({file:sp.file,title:sp.title,attempts:t.results.length,status:t.results[0]?.status});for(const x of s.suites??[])walk(x)}
for(const s of browser.suites)walk(s)
assert(individual.length===31 && individual.every(t=>t.attempts===1&&t.status==='passed'))
assert(individual.some(t=>t.title.includes('原生导出在 Edge 中')) && individual.some(t=>t.title.includes('旧方言挂图')))
const log=join(dir,'server.log'), requests=[]
for(const s of readFileSync(log,'utf8').split(/\r?\n/)){if(!s.startsWith('{'))continue;const item=JSON.parse(s);if(item.msg==='incoming request'&&item.req?.url)requests.push(item.req.url.split('?')[0])}
assert(requests.includes('/api/health')&&requests.includes('/api/trainings/active'),'missing live request evidence')
const chooser=requests.filter(u=>u==='/api/setup/select-directory').length;assert.equal(chooser,0)
const screenshot=join(dir,'screenshots','native-ma-parameter-fixture.png'), assets=join(manifest.webDir,'assets')
const touched=['web/src/formula-engine/interpreter/functions/math.ts','web/src/formula-engine/interpreter/Interpreter.ts','server/test/formula-native-ma.test.ts','e2e/formula-export-compare.spec.ts','e2e/formula-studio.spec.ts'];
console.log(JSON.stringify({task:'M9-NATIVE-MA-01',runId:manifest.runId,baseCommit:manifest.commit,dirtyWorkingTree:true,database:relative(manifest.runDir,manifest.databasePath),snapshotCutoff:json(join(manifest.tdxRoot,'snapshot.json')).cutoff,tests:individual.length,attempts:individual.length,retries:0,serverRequests:requests.length,chooseTdxDirectoryRequests:chooser,reportSha256:hash(join(dir,'browser-results.json')),serverLogSha256:hash(log),fixtureScreenshotSha256:hash(screenshot),webAssetHashes:Object.fromEntries(readdirSync(assets).filter(n=>/\.(js|css)$/.test(n)).sort().map(n=>[basename(n),hash(join(assets,n))])),sourceHashes:Object.fromEntries(touched.map(f=>[f,hash(join(manifest.root,f))]))},null,2))
