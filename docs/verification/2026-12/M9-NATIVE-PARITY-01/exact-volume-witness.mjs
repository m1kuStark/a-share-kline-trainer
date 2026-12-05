/** Verification-only witness; the acceptance intake stays replay-day-intake.mjs.
 * The intake feeds the product comparator the volume column the terminal exported. The product itself reads the exact
 * uint32 share count of the frozen .day. From 2^24 shares upward the two numbers differ, so this replays a day table a
 * second time with the exact frozen count in place of the exported value on the frozen-overlap rows. Rows after the
 * frozen cutoff keep the exported value: no independent input exists for them. Read-only; never emits original text,
 * headers or local paths. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compareScreenExport,MAX_EXPORT_BYTES} from '../../../../web/src/nativeExportComparison.ts';
import {inspectDay,scoreDay,dayVerdict,digest,lines as probeLines,probeName,trial,parameterName} from './day-intake.mjs';
import {loadProbes,selectSpecimen,optional,sourceHashes} from './replay-day-intake.mjs';
import {loadRegistration,parseBasis,checkProofs} from './replay-month-intake.mjs';

const frozenDays=bytes=>{const out=[];for(let i=0;i<bytes.length;i+=32){const d=String(bytes.readUInt32LE(i));out.push({date:`${d.slice(0,4)}-${d.slice(4,6)}-${d.slice(6)}`,volume:bytes.readUInt32LE(i+24)});}return out;};

async function main(args){
  const print=value=>console.log(JSON.stringify(value,null,2));let phase='arguments';
  try{
    assert.ok(args.length===2,'usage: exact-volume-witness.mjs BATCH_ROOT CODE');
    const originals=join(args[0],'originals');
    phase='preregistered-input';const registration=loadRegistration(false),archive=loadRegistration(true);
    const specimen=selectSpecimen(registration.manifest,args[1]),name=`${specimen.code}-daily-raw-${probeName}-N${trial}.txt`;
    const ids={kind:'batch-03-exact-volume-witness',code:specimen.code,venue:specimen.venue,preregistrationSha256:registration.sha256,archiveManifestSha256:archive.sha256,
      originalSha256:null,basisSha256:null,proofHashes:{},missingProof:null};
    phase='frozen-input';const dayBytes=readFileSync(join(args[0],'offline',specimen.relativeFile));assert.equal(digest(dayBytes),specimen.sha256,'frozen fingerprint');
    phase='original';const original=optional(originals,name,MAX_EXPORT_BYTES);
    if(!original){print({...ids,state:'awaiting-original',product:null});return 2;}
    ids.originalSha256=digest(original);
    phase='capture-basis';const evidence=optional(originals,`${specimen.code}-daily-raw-${probeName}-N${trial}.basis.json`,32768);
    const basis=evidence?parseBasis(evidence):null;ids.basisSha256=evidence?digest(evidence):null;
    Object.assign(ids,checkProofs({proof:basis?.proof,name,originalSha:ids.originalSha256,basisSha:ids.basisSha256,readEvidence:file=>optional(originals,file,32*1024*1024)}));
    phase='shape-and-basis';const data=inspectDay({original,dayBytes,specimen,basis:ids.missingProof.length?null:basis,expectedTerminal:archive.manifest.terminal});
    if(!data.report.eligible){print({...ids,state:'incomparable',observations:data.report,product:null});return 2;}
    phase='product-comparator';const probes=loadProbes(archive.manifest),parameter=archive.manifest.parameter;
    assert.equal(parameter.name,parameterName);assert.equal(parameter.trial,trial);assert.deepEqual(basis.parameters,[trial]);
    const run=screen=>compareScreenExport(screen,{name:probeName,source:probes.source,dialect:'tdx-a-share-v1',parameters:[parameter]},
      {code:specimen.code,market:specimen.venue,terminalVersion:archive.manifest.terminal,period:'1D',adjustment:'raw',seed:screen.bars[0].date,
       nativeParameters:`${parameterName}=${trial}`,digits:String(archive.manifest.digits),flagMode:'none',confirmed:true});
    phase='witness';const frozen=frozenDays(dayBytes);
    // The eligible export starts at the frozen first day and holds every frozen day: its leading rows are the frozen days in order.
    assert.ok(frozen.length<=data.dates.length&&frozen.every((f,i)=>f.date===data.dates[i]),'frozen days are not the leading export rows');
    const substituted=data.screen.bars.map((bar,i)=>i<frozen.length?{...bar,volume:frozen[i].volume}:bar);
    const changedDays=data.screen.bars.filter((bar,i)=>bar.volume!==substituted[i].volume).length;
    const summarize=res=>{const groups=scoreDay(data,res);return {state:dayVerdict(groups),
      groups:Object.fromEntries(Object.entries(groups).map(([k,g])=>[k,{rows:g.rows,matchingRows:g.matchingRows,numericMisses:g.numericMisses,missingMisses:g.missingMisses}]))};};
    const asExported=run(data.screen),withExact=run({...data.screen,bars:substituted});
    // Where the two inputs made the product print differently: counts per line, never the values.
    const changedCells=Object.fromEntries(probeLines.map((n,k)=>[n,asExported.series[k].reduce((count,v,i)=>count+Number(v!==withExact.series[k][i]),0)]));
    const a=summarize(asExported),w=summarize(withExact);
    const state=a.state!=='within-printed-precision'?'exported-replay-not-within-printed-precision'
      :w.state==='within-printed-precision'?'exact-volume-still-within-printed-precision':'exact-volume-differs';
    print({...ids,state,observations:{rows:data.dates.length,frozenDays:frozen.length,changedDays,volumeAlignment:data.report.volumeAlignment},
      asExported:a,withExact:w,changedCells,probeSha256:probes.sha256,sourceHashes:sourceHashes()});
    return state==='exact-volume-still-within-printed-precision'?0:state==='exact-volume-differs'?1:2;
  }catch{ // Parser errors can contain private input. Never emit original text, headers or local paths.
    print({state:'invalid-or-unavailable',phase,product:null});return 2;
  }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)process.exitCode=await main(process.argv.slice(2));
