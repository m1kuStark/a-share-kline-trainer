/** Preserve the child's native status and the provenance of this exact run. Never replace a prior receipt. */
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync, appendFileSync, readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {join,relative,resolve,sep,isAbsolute} from 'node:path';
import {redactLocalAppData} from './gate-utils.mjs';
const dir=fileURLToPath(new URL('./',import.meta.url)),root=fileURLToPath(new URL('../../../../',import.meta.url));
const [label,...args]=process.argv.slice(2);
if(!/^[a-z0-9-]+$/.test(label??'')||!args.length)throw Error('Usage: node gate.mjs stage-gate ...node arguments');
const log=join(dir,'logs',label+'.out'),err=join(dir,'logs',label+'.err');
if(existsSync(log)||existsSync(err))throw Error('Receipts are immutable; choose a new label');
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const base=relative(root,dir).split(sep).join('/'),archiveBase='docs/verification/2026-12/M9-IDE-COMPARE-01/output-evidence/native-capture';
const candidates=args.filter(a=>/\.(?:[cm]?js|ts)$/i.test(a));
const commands=candidates.map(a=>relative(root,resolve(root,a)).split(sep).join('/')).filter(a=>!a.startsWith('../')&&!isAbsolute(a));
const monthly=commands.includes(`${base}/replay-month-intake.mjs`),controls=commands.includes(`${base}/month-intake.test.mjs`);
const daily=commands.includes(`${base}/replay-day-intake.mjs`),dayControls=commands.includes(`${base}/day-intake.test.mjs`);
const tree=(dir,out=[])=>{for(const e of readdirSync(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())tree(p,out);else if(/\.ts$/.test(e.name))out.push(relative(root,p).split(sep).join('/'));}return out;};
const dailySources=daily||dayControls?[
  'server/src/tdx/dayfile.ts','web/src/nativeExportComparison.ts','web/src/formulaPlot.ts','web/src/formula-engine/colors.ts','web/src/formulaIndicators.ts','web/src/indicators.ts',
  `${archiveBase}/batch-01-inputs.json`,`${archiveBase}/batch-01-report.md`,`${base}/logs/capture-offline-only.out`,`${base}/logs/capture-frozen-replay.out`,
  'docs/verification/2026-12/M9-FINANCE-TYPE-01/capture/M9FNCHECK_单行粘贴版.txt','docs/verification/2026-12/M9-NATIVE-MA-01/capture/M9MACHECK_单行粘贴版.txt','docs/verification/2026-12/M9-NATIVE-MA-01/capture/M9VOLCHECK_单行粘贴版.txt',
  ...tree(join(root,'web/src/formula-engine'))
]:[];
const files=new Set([`${base}/gate.mjs`,`${base}/gate-utils.mjs`,...commands]);
const product=['server/src/tdx/dayfile.ts','web/src/formula-engine/interpreter/Context.ts','web/src/indicators.ts','web/src/components/KlineChart.vue','web/src/formulaIndicators.ts','web/src/nativeExportComparison.ts'];
if(monthly||controls||daily||dayControls||!commands.some(a=>a==='scripts/docs.ts'))for(const f of product)files.add(f);
if(monthly||controls)for(const n of ['month-intake.mjs','month-chart-entry.mjs','replay-month-intake.mjs','month-intake.test.mjs'])files.add(`${base}/${n}`);
if(daily||dayControls){for(const n of ['day-intake.mjs','replay-day-intake.mjs','day-intake.test.mjs','replay-month-intake.mjs','month-intake.mjs','month-chart-entry.mjs','gate-utils.mjs'])files.add(`${base}/${n}`);for(const f of dailySources)files.add(f);}
if(monthly&&!args.includes('--archive-control'))for(const n of ['logs/capture-offline-only.out','logs/capture-frozen-replay.out'])files.add(`${base}/${n}`);
if((monthly&&args.includes('--archive-control'))||commands.includes(`${archiveBase}/batch-01-replay.mjs`)){
  files.add(`${archiveBase}/batch-01-inputs.json`);if(monthly)files.add(`${archiveBase}/batch-01-report.md`);
}
const snapshot=()=>Object.fromEntries([...files].map(f=>{try{return [f,sha(join(root,f))];}catch{return [f,null];}}));
const start=new Date().toISOString(),sourceHashes=snapshot(),unavailable=Object.keys(sourceHashes).filter(f=>sourceHashes[f]===null);
// If a required source was absent at preflight, attest to that; do NOT spawn and invent a child exit.
const result=unavailable.length?null:spawnSync(process.execPath,args,{cwd:root,maxBuffer:96*1024*1024,windowsHide:true,env:{...process.env,NO_COLOR:'1'}});
const sourceHashesAfter=snapshot(),changedSources=[...files].filter(f=>sourceHashes[f]!==sourceHashesAfter[f]);
const sourceStable=unavailable.length===0&&changedSources.length===0;
const exit=result?.status??null,effectiveExit=sourceStable&&exit!==null&&!result?.error?exit:2;
writeFileSync(log,result?.stdout??'',{flag:'wx'});writeFileSync(err,result?.stderr??'',{flag:'wx'});
const local=process.env.LOCALAPPDATA;
const event={label,start,end:new Date().toISOString(),exit,effectiveExit,signal:result?.signal??null,execution:unavailable.length?'preflight-unavailable':result?.error?'spawn-error':'ran',node:process.version,
 args:args.map(a=>redactLocalAppData(a,local)),sourceHashes,sourceHashesAfter,sourceStable,unavailable,changedSources,stdoutSha256:sha(log),stderrSha256:sha(err)};
if(result?.error)event.spawnErrorCode=result.error.code??'unspecified';
appendFileSync(join(dir,'gates.jsonl'),JSON.stringify(event)+'\n');console.log(`${label}: child ${exit}, gate ${effectiveExit}, stable=${sourceStable}, ${relative(root,log)}`);process.exitCode=effectiveExit;
