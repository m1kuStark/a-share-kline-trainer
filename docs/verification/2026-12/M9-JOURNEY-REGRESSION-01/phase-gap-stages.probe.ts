// Standalone evidence only, not collected by e2e. Use the exact retained full-run builds,
// fresh SQLite/Edge namespaces, real HTTP and the SAME freshly generated gzip in all arms.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile, mkdir, cp, readdir } from 'node:fs/promises'
import { resolve, dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { expect } from '@playwright/test'
import { createRun, startServer, type RunManifest } from '../../../../scripts/runtime/run'
import { prepareJourneySnapshot } from '../../../../scripts/runtime/snapshot'
import { replayFactsFixture } from '../../../../server/test/replay-facts-ac.fixture'
import { CompactRecorder } from '../../../../web/src/recording/compactRecorder'
import { MemoryCompactStorage } from '../../../../web/src/recording/compactStorage'
import { writeRecordingFile } from '../../../../web/src/recording/recordingFile'

const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../../..')
const hash=(b:Uint8Array|string)=>createHash('sha256').update(b).digest('hex'), sha=async(p:string)=>hash(await readFile(p))
const json=async(p:string)=>JSON.parse(await readFile(p,'utf8')), rel=(p:string)=>relative(root,p).split(sep).join('/')
const save=(p:string,o:unknown)=>writeFile(p,JSON.stringify(o,null,2)+'\n')
const pair=await json(join(here,'phase-gap-pair.json')), failRun=join(root,'.runs',pair.fullRun.id), snap=join(failRun,'tdx-snapshot')
assert.equal(process.cwd(),root);assert.equal(await sha(join(failRun,'manifest.json')),pair.fullRun.manifest.sha256)
assert.equal(await sha(join(snap,'snapshot.json')),pair.tdxSnapshotSHA256)
async function assetMap(dir:string,prefix=''):Promise<Record<string,string>> {const out:Record<string,string>={};for(const ent of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){const p=join(dir,ent.name),k=prefix+ent.name;if(ent.isDirectory())Object.assign(out,await assetMap(p,k+'/'));else if(ent.isFile())out[k]=await sha(p);else throw Error('Unsupported artifact: '+k)}return out}
const serverAssets=await assetMap(join(failRun,'server'));assert.ok(Object.keys(serverAssets).length);assert.deepEqual(await assetMap(join(failRun,'web')),pair.comparedWebAssets)
const fixture=replayFactsFixture(),[opening,closing]=fixture.checkpoints
for(const c of [opening!,closing!])Object.assign(c.training!.training,{blind:true,currentDate:null,code:null,name:null})
const recorder=new CompactRecorder(new MemoryCompactStorage(),fixture);await recorder.start(null,opening!);await recorder.pause(opening!);assert.equal(recorder.begin('training.advance'),null);await recorder.resume(closing!)
const buffer=Buffer.from(await (await writeRecordingFile(await recorder.export())).arrayBuffer());assert.equal(buffer.readUInt16BE(0),0x1f8b)
const file={name:'phase-gap.gz',mimeType:'application/gzip',buffer},observer=await readFile(join(here,'phase-gap-observer.js'),'utf8')
const exp=join(root,'.runs','phase-gap-stages-'+randomUUID());await mkdir(exp);console.log('Diagnostic: '+exp)
await writeFile(join(exp,'same-probe-fixture.gz'),buffer);const started=new Date().toISOString()
type EventRow={stage:string,ms:number,i?:number,id?:number,mode?:string,stores?:string[],bytes?:number,disabled?:boolean}
type Observation={ events:EventRow[], state:{library:boolean,disabled:boolean|null,status:string|null,replay:string|null,phase:string|null} }
async function observe(page:Page):Promise<Observation>{return page.evaluate(()=>({events:[...(window as any).__gap.events],state:(window as any).__gap.state()}))}
async function waitEnv(page:Page,count:number){await page.waitForFunction(n=>(window as any).__gap.events.filter((x:any)=>x.stage==='env-http'&&x.i<=n).length===n,count,{timeout:15_000})}
async function release(page:Page,...ids:number[]){await page.evaluate(nums=>nums.forEach(i=>(window as any).__gap.release(i)),ids)}
async function facts(page:Page){const day=page.locator('.replay-day'),phase=page.locator('.replay-phase'),region=page.getByRole('region',{name:'录像事实'}),fills=region.getByLabel('查看成交');const first='第 1 / 2 步 · 日期已遮蔽';
  await expect(day).toHaveText(first,{timeout:15_000});await expect(phase).toHaveText('开盘'); await expect(fills.locator('option')).toHaveCount(1);
  await page.getByRole('button',{name:'下一日',exact:true}).click();await expect(day).toHaveText('第 2 / 2 步 · 日期已遮蔽');await expect(phase).toHaveText('收盘');await fills.selectOption('2');await expect(region).toContainText('收盘触发，仅此步可见');
  await page.getByRole('button',{name:'上一日',exact:true}).click();await expect(day).toHaveText(first);await expect(phase).toHaveText('开盘');await expect(fills.locator('option')).toHaveCount(1);await expect(region).toContainText('开盘试仓');await expect(region).not.toContainText('收盘触发');}
function checkStages(out:Observation){const list=out.events, ix=(stage:string,where:(e:EventRow)=>boolean=()=>true)=>list.findIndex(x=>x.stage===stage&&where(x)),read=(x:EventRow)=>x.mode==='readonly'&&x.stores?.length===1&&x.stores[0]==='recordings',write=(x:EventRow)=>x.mode==='readwrite'&&!!x.stores?.includes('recordings')&&!!x.stores?.includes('summaries');
  const stages=[ix('file-change'),ix('file-read-done'),ix('file-stream'),ix('inflate-start'),ix('inflate-eof'),ix('idb-start',write),ix('idb-complete',write),ix('idb-start',read),ix('idb-complete',read),ix('ui',e=>!!(e as any).replay)];assert.ok(stages.every((v,i)=>v>=0&&(!i||v>stages[i-1]!)),JSON.stringify(stages));return {fileChanged:list[stages[0]!]!.ms,changeDisabled:list[stages[0]!]!.disabled,fileReadDone:list[stages[1]!]!.ms,gzipStart:list[stages[3]!]!.ms,gzipEOF:list[stages[4]!]!.ms,importCommitted:list[stages[6]!]!.ms,replayReadCommitted:list[stages[8]!]!.ms,firstReplay:list[stages[9]!]!.ms,envRequests:list.filter(x=>x.stage==='env-start').length}}
const arms:any[]=[]
for(const mode of ['early-natural','early-held','ready-held'] as const){
  const run:RunManifest=await createRun(root,'journey',{tdxRoot:snap});assert.equal(run.commit,pair.head);await prepareJourneySnapshot(run);assert.equal(await sha(join(run.tdxRoot!,'snapshot.json')),pair.tdxSnapshotSHA256);
  for(const f of (await json(join(run.tdxRoot!,'snapshot.json'))).files)assert.equal(await sha(join(run.tdxRoot!,f.path)),f.sha256);
  await cp(join(failRun,'server'),run.serverDir,{recursive:true});await cp(join(failRun,'web'),run.webDir,{recursive:true});assert.deepEqual(await assetMap(run.serverDir),serverAssets);assert.deepEqual(await assetMap(run.webDir),pair.comparedWebAssets);
  const svc=await startServer(run);let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined,page:Page|undefined;
  const arm:any={mode,runId:run.runId,manifest:rel(run.manifestPath),port:run.port,fixtureSHA256:hash(buffer),status:'incomplete'};arms.push(arm)
  try{browser=await chromium.launch({channel:'msedge',headless:true});arm.edge=browser.version();const ctx=await browser.newContext({viewport:{width:1440,height:900}});await ctx.addInitScript({content:`globalThis.__gapHold=${mode!=='early-natural'};\n`+observer});page=await ctx.newPage();const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(run.baseURL!);await page.getByRole('button',{name:'训练录像',exact:true}).click();const input=page.getByLabel('导入录制',{exact:true});
    if(mode==='ready-held'){await waitEnv(page,2);await expect(input).toBeDisabled();await release(page,1,2);await expect(input).toBeEnabled({timeout:15_000});const chooser=page.waitForEvent('filechooser');await input.click();await (await chooser).setFiles(file)}else{await input.setInputFiles(file)}
    if(mode==='early-held'){await waitEnv(page,3);await release(page,1,2);await expect(page.getByRole('status').filter({hasText:'正在处理录像…'})).toBeVisible({timeout:15_000});arm.held=await observe(page);assert.equal(arm.held.state.library,true);assert.equal(arm.held.state.disabled,true);assert.equal(arm.held.state.replay,null);assert.equal(arm.held.events.filter((e:EventRow)=>e.stage==='file-change'&&e.disabled===true).length,1);assert.equal(arm.held.events.filter((e:EventRow)=>e.stage==='file-stream'||e.stage==='inflate-start'||(e.stage==='idb-start'&&e.mode==='readwrite')).length,0);await page.screenshot({path:join(run.artifactsDir,'held-before-replay.png')});await release(page,3)}
    await facts(page);arm.observed=await observe(page);arm.stages=checkStages(arm.observed);if(mode==='early-held')assert.equal(arm.stages.envRequests,3);if(mode==='ready-held'){assert.equal(arm.stages.changeDisabled,false);assert.equal(arm.stages.envRequests,2)}assert.deepEqual(errors,[]);arm.status='passed';await page.screenshot({path:join(run.artifactsDir,'back-to-opening.png')});
  }catch(e){arm.status='failed';arm.error=String(e);throw e}
  finally{try{if(page&&!page.isClosed())arm.last=await observe(page);await save(join(run.artifactsDir,'stages.json'),arm);await save(join(exp,'arms.json'),arms.map(a=>({mode:a.mode,runId:a.runId,status:a.status,error:a.error})));}finally{try{await browser?.close()}finally{await svc.stop()}}}
  console.log(mode,arm.status,JSON.stringify(arm.stages));
}
assert.equal(new Set(arms.map(a=>a.runId)).size,3);await save(join(exp,'receipt.json'),{startedUTC:started,endedUTC:new Date().toISOString(),scope:'Independent diagnostic, not the original cohort or an acceptance suite. Same gzip across arms, not the archived historical payload. The held arms delay delivery of actual HTTP responses; no prices, payloads, storage responses or clocks replaced.',head:pair.head,originalFailure:pair.fullRun.id,originalEvidenceSHA256:await sha(join(here,'phase-gap-pair.json')),observerSHA256:await sha(join(here,'phase-gap-observer.js')),probeSHA256:await sha(fileURLToPath(import.meta.url)),snapshotSHA256:pair.tdxSnapshotSHA256,serverArtifactsSHA256:hash(JSON.stringify(serverAssets)),fixtureSHA256:hash(buffer),fixtureBytes:buffer.length,arms:await Promise.all(arms.map(async a=>{const ar=join(root,'.runs',a.runId,'artifacts');const names=['stages.json','server.log','back-to-opening.png',...(a.mode==='early-held'?['held-before-replay.png']:[])];return {mode:a.mode,runId:a.runId,edge:a.edge,status:a.status,stages:a.stages,heldState:a.held?.state,manifest:a.manifest,manifestSHA256:await sha(join(root,a.manifest)),assets:await Promise.all(names.map(async n=>({path:rel(join(ar,n)),sha256:await sha(join(ar,n))})))}}))});console.log('Receipt: '+join(exp,'receipt.json'));
