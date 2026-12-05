// Starts and stops only this process's owned dev preview. Does not open a browser or change a selection.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {runRuntime} from '../../../../scripts/runtime.ts';
import {readRun} from '../../../../scripts/runtime/run.ts';
assert.equal(process.platform,'win32'); assert(!process.env.TDX_ROOT?.trim(), 'unset TDX_ROOT for the smoke');
const expected=String.raw`D:\MySoftWares\TDX`;
let manifest, resolveReady, rejectReady;
const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
const log=console.log; // runtime reports its own manifest, no .runs discovery or guessed port
console.log=(...args)=>{ const msg=String(args[0]);
  if(msg.startsWith('Run manifest: ')) manifest=msg.slice('Run manifest: '.length);
  if(msg.startsWith('Isolated server: ')) resolveReady(msg.slice('Isolated server: '.length));
};
const timeout=setTimeout(()=>rejectReady(new Error('owned preview not ready in 120 seconds')),120_000);
const running=runRuntime(process.cwd(),['preview']); running.catch(rejectReady);
let result;
try {
  const url=await ready; const run=await readRun(manifest); assert.equal(url,run.baseURL);
  const response=await fetch(`${url}/api/settings/tdx-path`,{signal:AbortSignal.timeout(5000)}); assert(response.ok);
  const {effectiveRoot,effectiveSource}=await response.json(); assert.equal(effectiveRoot,expected); assert.equal(effectiveSource,'saved-choice');
  const saved=JSON.parse(await readFile(join(run.runDir,'saved-tdx-choice.json'),'utf8')); assert.equal(saved.root,expected);
  assert.equal(run.databasePath,join(run.runDir,'trainer.sqlite'));
  result={run:run.runId,head:run.commit,mode:run.mode,envInput:'unset',effectiveRoot,effectiveSource,choiceInRun:true,sqliteInRun:true};
} finally {
  clearTimeout(timeout); process.emit('SIGINT','SIGINT');
  try {await running;} finally {console.log=log;}
}
log(JSON.stringify({...result,ownedPreviewStopped:true},null,2));
