/** Read-only monthly intake. No registration by file name alone; no fabricated native measurements. */
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {join,basename,dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parseDayBuffer} from '../../../../server/src/tdx/dayfile.ts';
import {inspectMonth,runRoutes,scoreRoute,routeVerdict,digest} from './month-intake.mjs';
import {MAX_EXPORT_BYTES} from '../../../../web/src/nativeExportComparison.ts';

const here=dirname(fileURLToPath(import.meta.url));
const archiveBase='../M9-IDE-COMPARE-01/output-evidence/native-capture';
const json=b=>JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
const shaPattern=/^[a-f\d]{64}$/;
const roles=['identity','adjustment','parameters','start'];
const safeName=s=>typeof s==='string'&&s.length>0&&s.length<=160&&!/[\\/:\x00-\x1f]/.test(s)&&s!=='.'&&s!=='..'&&basename(s)===s&&!/[. ]$/.test(s);

function bytesOf(folder,file,limit){
  assert.ok(safeName(file));const base=realpathSync(folder),path=realpathSync(join(base,file));
  assert.equal(dirname(path),base,'evidence must stay in its declared directory');const stat=statSync(path);
  assert.ok(stat.isFile()&&stat.size>0&&stat.size<=limit,'invalid evidence size');return readFileSync(path);
}
function optional(folder,file,limit){try{return bytesOf(folder,file,limit);}catch(err){if(err?.code==='ENOENT')return null;throw err;}}

// These are identities of previously acquired files, NOT expected indicator values. Sources:
// capture-next.md and the immutable month-intake-prior-native-control stdout (receipt in gates.jsonl).
const acquisitionPins=Object.freeze({
  preregistration:'96a68cc479a7fe5d27630c625283304bd40671e95f4bd8ea163a6e5806f77594',
  archiveManifest:'44ec3a1e285e3cd35b4d3c34cc1ef1cd0119879ac2ea30b6992fdabb92673750',
  archiveReport:'78f9c124ac58e01f979eae722ecf4ae428b577126d2b260e5017c6d5a635fcdf',
});
export function loadRegistration(archive,read=name=>readFileSync(join(here,name)),pins=acquisitionPins){
  if(archive){
    const bytes=read(`${archiveBase}/batch-01-inputs.json`),sha256=digest(bytes),reportSha256=digest(read(`${archiveBase}/batch-01-report.md`));
    assert.ok(sha256===pins.archiveManifest&&reportSha256===pins.archiveReport,'archive acquisition identity changed');
    return {manifest:json(bytes),sha256,reportSha256};
  }
  const bytes=read('logs/capture-offline-only.out'),sha256=digest(bytes),replaySha=digest(read('logs/capture-frozen-replay.out'));
  assert.ok(sha256===pins.preregistration&&replaySha===sha256,'preregistration outputs must match each other and the independent pin');
  const receipts=read('gates.jsonl').toString('utf8').split(/\r?\n/).filter(line=>line.trim()).map(line=>JSON.parse(line));
  for(const label of ['capture-offline-only','capture-frozen-replay']){
    const rows=receipts.filter(r=>r.label===label);
    assert.ok(rows.length===1&&rows[0].exit===0&&rows[0].signal==null&&rows[0].stdoutSha256===sha256,`preregistration receipt mismatch: ${label}`);
  }
  return {manifest:json(bytes),sha256};
}

// Verify the exact decimal rational represented by each parameter token, BEFORE JSON.parse loses digits.
function exactIntegerToken(token,value){
  if(!Number.isSafeInteger(value)||typeof token!=='string'||token.length>96)return false;
  const m=/^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token);if(!m)return false;
  const frac=m[3]??'',shift=Number(m[4]??0)-frac.length;
  if(Math.abs(shift)>96)return false;
  const digits=BigInt((m[1]??'')+m[2]+frac),n=BigInt(value);
  return shift>=0?digits*10n**BigInt(shift)===n:digits===n*10n**BigInt(-shift);
}
export function parseBasis(bytes){
  const literals=new WeakMap();
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes),function(key,value,ctx){
    if(Array.isArray(this)&&typeof value==='number'){let tokens=literals.get(this);if(!tokens)literals.set(this,tokens=[]);tokens[key]=ctx?.source;}
    if(key==='parameters'&&Array.isArray(value)){
      const tokens=literals.get(value)??[];assert.ok(value.every((v,i)=>exactIntegerToken(tokens[i],v)),'non-exact parameter literal');
    }
    return value;
  });
}

// Permit an independent screenshot or UTF-8/UTF-16/GB capture note, never another screen export or basis form.
function independentExhibit(bytes){
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||
     (bytes[0]===255&&bytes[1]===216&&bytes[2]===255))return true;
  let text;
  try{
    const codec=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':null;
    if(codec)text=new TextDecoder(codec,{fatal:true}).decode(bytes);
    else{try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{text=new TextDecoder('gb18030',{fatal:true}).decode(bytes);}}
  }catch{return false;}
  if(!text.trim()||text.includes('\0')||text.split(/\r\n|\n|\r/).some(line=>/^\s*时间\s*\t/.test(line)||/^\s*#\s*数据来源\s*[:：]\s*通达信\s*$/.test(line)))return false;
  try{const obj=JSON.parse(text);if(obj&&typeof obj==='object'&&('originalSha256' in obj||'proof' in obj))return false;}catch{ /* ordinary text note */ }
  return true;
}

// A reviewed exhibit may cover several roles. A copy of the original/sidecar cannot corroborate either.
export function checkProofs({proof,name,originalSha,basisSha,readEvidence}){
  const proofHashes={},missingProof=[],hashByFile=new Map();
  for(const role of roles){
    const ref=proof?.[role];
    if(!shaPattern.test(originalSha??'')||!shaPattern.test(basisSha??'')||ref?.reviewed!==true||!safeName(ref.file)||
       ref.file.toLowerCase()===name.toLowerCase()||/\.basis\.json$/i.test(ref.file)||!shaPattern.test(ref.sha256??'')){
      missingProof.push(role);continue;
    }
    if(!hashByFile.has(ref.file)){const bytes=readEvidence(ref.file);hashByFile.set(ref.file,bytes?.length&&independentExhibit(bytes)?digest(bytes):null);}
    const actual=hashByFile.get(ref.file);
    if(actual!==ref.sha256||actual===originalSha||actual===basisSha){missingProof.push(role);continue;}
    proofHashes[role]=actual;
  }
  return {proofHashes,missingProof};
}

async function main(args){
  const print=value=>console.log(JSON.stringify(value,null,2));let phase='arguments';
  try{
    assert.ok(args.length===2,'usage: replay-month-intake.mjs BATCH_ROOT CODE | --archive-control BATCH01_ROOT');
    const archive=args[0]==='--archive-control',folder=archive?args[1]:args[0],originals=join(folder,'originals');
    phase=archive?'archive-manifest':'preregistered-input';const registration=loadRegistration(archive),{manifest}=registration;
    let specimen,name,basis,dayBytes,expectedOriginal=null;
    const ids={kind:archive?'previous-native-control':'batch-02-intake',preregistrationSha256:archive?null:registration.sha256,
      basisSha256:null,proofHashes:{},missingProof:null};
    if(archive){
      const raw=manifest.samples.filter(s=>s.adjustment==='raw');assert.equal(raw.length,1,'only the pinned raw batch-01 control is eligible');
      const s=raw[0],day=s.files.offline;dayBytes=bytesOf(join(folder,'preparation'),day.file,2**24);
      assert.equal(dayBytes.length,day.bytes);assert.equal(digest(dayBytes),day.sha256);
      const days=parseDayBuffer(dayBytes);specimen={code:s.code,venue:s.market,bytes:day.bytes,days:days.length,months:new Set(days.map(b=>b.date.slice(0,7))).size,fileFirst:days[0].date,fileLast:days.at(-1).date,sha256:day.sha256};
      name=s.files.monthly.file;expectedOriginal=s.files.monthly;
      // Prior capture documented the first day and complete exports. This is not batch-02 start-date evidence.
      basis={code:s.code,market:s.market,period:'1M',adjustment:s.adjustment,parameters:manifest.monthlyParams,terminal:manifest.terminal,calculationFirstDay:s.listed,capturedDate:manifest.captured,displayedLastDate:manifest.captured,originalSha256:expectedOriginal.sha256};
      ids.proofHashes={archivedInputManifest:registration.sha256,archivedBasisReport:registration.reportSha256};ids.missingProof=[];
    }else{
      const s=manifest.specimens.find(s=>s.code===args[1]&&(s.purpose.startsWith('flat-opening')||s.purpose.startsWith('precision holdout')));
      assert.ok(s,'select one preregistered monthly code');specimen=s;
      dayBytes=readFileSync(join(folder,'offline',s.relativeFile));assert.equal(digest(dayBytes),s.sha256,'frozen fingerprint');
      name=`${s.code}-monthly-raw-KDJ-9-3-3.txt`;
    }
    ids.code=specimen.code;phase='original';const original=optional(originals,name,MAX_EXPORT_BYTES);
    if(!original){print({...ids,state:'awaiting-original',originalSha256:null,product:null});return 2;}
    const originalSha=digest(original);
    if(expectedOriginal){assert.equal(originalSha,expectedOriginal.sha256);assert.equal(original.length,expectedOriginal.bytes);}
    else{
      phase='capture-basis';const evidence=optional(originals,`${specimen.code}-monthly-raw-KDJ-9-3-3.basis.json`,32768);
      basis=evidence?parseBasis(evidence):null;ids.basisSha256=evidence?digest(evidence):null;
      Object.assign(ids,checkProofs({proof:basis?.proof,name,originalSha,basisSha:ids.basisSha256,readEvidence:file=>optional(originals,file,32*1024*1024)}));
    }
    phase='shape-and-basis';const data=inspectMonth({original,dayBytes,specimen,basis:ids.missingProof.length?null:basis});
    if(!data.report.eligible){print({...ids,state:'incomparable',observations:data.report,product:null});return 2;}
    phase='candidate-routes';const routes=await runRoutes(data.bars,specimen.code),formula=scoreRoute(data,routes.formula),pane=scoreRoute(data,routes.pane);
    const state=routeVerdict(formula,pane);print({...ids,state,observations:data.report,edge:routes.edge,browserBundleSha256:routes.browserBundleSha256,product:{formula,pane}});
    return state==='within-printed-precision'?0:state==='differences'?1:2;
  }catch{ // Parser errors can contain private input. Never emit original text, headers or local paths.
    print({state:'invalid-or-unavailable',phase,product:null});return 2;
  }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)process.exitCode=await main(process.argv.slice(2));
