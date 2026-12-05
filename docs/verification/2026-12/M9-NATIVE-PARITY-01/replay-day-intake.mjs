/** Read-only daily intake for the three preregistered short-history tables. No registration by file name alone; no fabricated native measurements. */
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync,readdirSync} from 'node:fs';
import {join,basename,dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {compareScreenExport,MAX_EXPORT_BYTES} from '../../../../web/src/nativeExportComparison.ts';
import {loadRegistration,parseBasis,checkProofs} from './replay-month-intake.mjs';
import {inspectDay,scoreDay,dayVerdict,digest,lines as probeLines,probeName,trial,parameterName} from './day-intake.mjs';

const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../../../');
const probeDirs={'M9FNCHECK_单行粘贴版.txt':'docs/verification/2026-12/M9-FINANCE-TYPE-01/capture',
  'M9MACHECK_单行粘贴版.txt':'docs/verification/2026-12/M9-NATIVE-MA-01/capture','M9VOLCHECK_单行粘贴版.txt':'docs/verification/2026-12/M9-NATIVE-MA-01/capture'};
const safeName=s=>typeof s==='string'&&s.length>0&&s.length<=160&&!/[\\/:\x00-\x1f]/.test(s)&&s!=='.'&&s!=='..'&&basename(s)===s&&!/[. ]$/.test(s);

export function optional(folder,file,limit){
  assert.ok(safeName(file));const base=realpathSync(folder);let path;
  try{path=realpathSync(join(base,file));}catch(err){if(err?.code==='ENOENT')return null;throw err;}
  let stat;try{stat=statSync(path);}catch(err){if(err?.code==='ENOENT')return null;throw err;}
  assert.equal(dirname(path),base,'evidence must stay in its declared directory');
  assert.ok(stat.isFile()&&stat.size>0&&stat.size<=limit,'invalid evidence size');return readFileSync(path);
}

export function selectSpecimen(manifest,code){
  const s=manifest.specimens.find(s=>s.code===code&&s.purpose.startsWith('short ')&&s.purpose.endsWith(`daily ${probeName} N=${trial}`));
  assert.ok(s,'select one preregistered short-history daily code');return s;
}

// The probe text is the same three archived single-line formulas batch-01 used, read from the repository and checked against the pinned archive manifest.
export function loadProbes(archive,read=file=>readFileSync(join(root,file))){
  assert.equal(archive.dailyProbe,probeName,'archived daily probe');
  const parts=archive.probes.map(p=>{const dir=probeDirs[p.file];assert.ok(dir,'known probe file');const bytes=read(`${dir}/${p.file}`);
    assert.equal(bytes.length,p.bytes,'probe size');assert.equal(digest(bytes),p.sha256,'probe fingerprint');return bytes.toString('utf8');});
  return {source:parts.join(''),sha256:Object.fromEntries(archive.probes.map(p=>[p.file,p.sha256]))};
}

function tree(dir,out=[]){for(const e of readdirSync(dir,{withFileTypes:true})){const p=`${dir}/${e.name}`;if(e.isDirectory())tree(p,out);else if(/\.ts$/.test(e.name))out.push(p);}return out;}
// Provenance of this exact run: the intake tools and the product code the comparator executes. The gate stores this output immutably.
export function sourceHashes(){
  const files=['docs/verification/2026-12/M9-NATIVE-PARITY-01/day-intake.mjs','docs/verification/2026-12/M9-NATIVE-PARITY-01/replay-day-intake.mjs',
    'docs/verification/2026-12/M9-NATIVE-PARITY-01/replay-month-intake.mjs','docs/verification/2026-12/M9-NATIVE-PARITY-01/month-intake.mjs','docs/verification/2026-12/M9-NATIVE-PARITY-01/month-chart-entry.mjs',
    'docs/verification/2026-12/M9-IDE-COMPARE-01/output-evidence/native-capture/batch-01-inputs.json',
    ...Object.entries(probeDirs).map(([file,dir])=>`${dir}/${file}`),
    'server/src/tdx/dayfile.ts','web/src/nativeExportComparison.ts','web/src/formulaPlot.ts','web/src/formula-engine/colors.ts','web/src/formulaIndicators.ts','web/src/indicators.ts',
    ...tree(join(root,'web/src/formula-engine')).map(f=>f.slice(root.length+1).replaceAll('\\','/'))];
  return Object.fromEntries([...new Set(files)].map(f=>[f,digest(readFileSync(join(root,f)))]));
}

async function main(args){
  const print=value=>console.log(JSON.stringify(value,null,2));let phase='arguments';
  try{
    assert.ok(args.length===2,'usage: replay-day-intake.mjs BATCH_ROOT CODE');
    const originals=join(args[0],'originals');
    phase='preregistered-input';const registration=loadRegistration(false),archive=loadRegistration(true);
    const specimen=selectSpecimen(registration.manifest,args[1]);
    const name=`${specimen.code}-daily-raw-${probeName}-N${trial}.txt`;
    const ids={kind:'batch-03-day-intake',code:specimen.code,venue:specimen.venue,preregistrationSha256:registration.sha256,archiveManifestSha256:archive.sha256,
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
    const res=compareScreenExport(data.screen,{name:probeName,source:probes.source,dialect:'tdx-a-share-v1',parameters:[parameter]},
      {code:specimen.code,market:specimen.venue,terminalVersion:archive.manifest.terminal,period:'1D',adjustment:'raw',seed:data.dates[0],
       nativeParameters:`${parameterName}=${trial}`,digits:String(archive.manifest.digits),flagMode:'none',confirmed:true});
    assert.deepEqual(res.names,probeLines);assert.deepEqual(res.effectiveParameters,[{name:parameterName,value:trial}]);assert.equal(res.conditions,null);
    const groups=scoreDay(data,res),state=dayVerdict(groups);
    print({...ids,state,observations:data.report,product:{names:res.names,effectiveParameters:res.effectiveParameters,rows:data.dates.length,matchingBars:res.matchingBars,
      tolerance:res.tolerance,groups,probeSha256:probes.sha256,sourceHashes:sourceHashes()}});
    return state==='within-printed-precision'?0:state==='differences'?1:2;
  }catch{ // Parser errors can contain private input. Never emit original text, headers or local paths.
    print({state:'invalid-or-unavailable',phase,product:null});return 2;
  }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)process.exitCode=await main(process.argv.slice(2));
