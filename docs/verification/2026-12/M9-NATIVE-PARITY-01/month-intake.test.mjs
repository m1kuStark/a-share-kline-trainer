import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {inspectMonth, scoreRoute, runRoutes} from './month-intake.mjs';

// Synthetic controls only, never native evidence. One January has two different trading days.
const sha=b=>createHash('sha256').update(b).digest('hex');
const records=[[20210108,1000,1100,900,1050],[20210129,1050,1200,950,1200],[20210226,1200,1300,1000,1300]];
const day=Buffer.alloc(32*records.length);for(const [i,row] of records.entries()){row.forEach((v,k)=>day.writeInt32LE(v,i*32+k*4));day.writeUInt32LE(12345,i*32+24);}
const spec={code:'654321',venue:'sz',sha256:sha(day),bytes:day.length,days:3,months:2,fileFirst:'2021-01-08',fileLast:'2021-02-26',discriminatingClosedCells:[{monthEnd:'2021-01-29',line:'K',productCalculated:100,splitCalculated:99.99}]};
const header=['时间','开盘','最高','最低','收盘','成交量','KDJ.J','非样本.私列','KDJ.D','KDJ.K'];
const lines=[['2021/01/29','10.00','12.00','9.00','12.00','24690','100.00','PRIVATE-CANARY','100.00','100.00'],['2021/02/26','12.00','13.00','10.00','13.00','12345','100.00','PRIVATE-CANARY','100.00','100.00'],['2021/03/02','13.00','14.00','12.00','14.00','111','100.00','PRIVATE-CANARY','100.00','100.00']];
const original=(rows=lines,headers=header,tail='#数据来源：通达信')=>Buffer.from(['样本 (654321)',headers.join('\t')+'\t',...rows.map(r=>r.join('\t')+'\t'),tail].join('\r\n'));
const basis=b=>({originalSha256:sha(b),code:spec.code,market:spec.venue,period:'1M',adjustment:'raw',parameters:[9,3,3],terminal:'通达信 V7.71',calculationFirstDay:'2021-01-08',capturedDate:'2021-03-03',displayedLastDate:'2021-03-02'});
const inspect=(b=original(),meta=basis(b),s=spec)=>inspectMonth({original:b,dayBytes:day,specimen:s,basis:meta});
const changed=(i,j,v)=>{const r=lines.map(row=>row.slice());r[i][j]=v;return original(r);};

test('all frozen months use the last trading date and exact OHLC; open snapshot is separate; outputs map by column name',()=>{
 const x=inspect();assert.equal(x.report.eligible,true);assert.deepEqual(x.report.alignment,{frozenMonths:2,matchingMonths:2,issues:[]});assert.deepEqual(x.report.groups,{frozenClosed:2,postCutoffUnverified:0,captureMonth:1});assert.equal(x.report.witnesses[0].reading,'100.00');assert.equal(x.report.witnesses[0].classification,'product-only');assert.ok(!JSON.stringify(x.report).includes('PRIVATE-CANARY'));
 const swapped=changed(0,9,'99.99');assert.equal(inspect(swapped).report.witnesses[0].classification,'split-only');
});
test('reject a changed last trading date, price, missing interior month, or a native-only early month before interpreting a precision witness',()=>{
 const more=lines[0].slice();more[0]='2020/12/31';for(const [b,kind] of [[changed(1,0,'2021/02/25'),'end-date'],[changed(0,1,'10.01'),'ohlc'],[original([lines[0],lines[2]]),'missing-native-month'],[original([more,...lines]),'extra-native-month']]){const x=inspect(b);assert.equal(x.report.eligible,false);assert.ok(x.report.alignment.issues.some(i=>i.kind===kind));assert.equal(x.report.witnesses[0].classification,'not-adjudicated');}
});
test('missing real basis, wrong actual parameters/market/start/end, changed SHA or capture earlier than the export never qualify',()=>{
 const b=original();for(const m of [null,{parameters:[9,4,3]},{adjustment:'forward'},{period:'1D'},{market:'sh'},{calculationFirstDay:'2021-01-29'},{displayedLastDate:'2021-02-26'},{originalSha256:'0'.repeat(64)},{capturedDate:'2021-02-26'},{terminal:''}]){const x=inspect(b,m===null?null:{...basis(b),...m});assert.equal(x.report.eligible,false);assert.equal(x.report.witnesses[0].classification,'not-adjudicated');}assert.throws(()=>inspect(b,basis(b),{...spec,sha256:'0'.repeat(64)}),/frozen/i);
});
test('unknown warm-up stays blank, not zero; two-decimal prints, numeric misses and empty pairs are distinct',()=>{
 const x=inspect(changed(0,9,'  '));assert.deepEqual(x.prints[0],[null,'100.00','100.00']);assert.equal(x.report.witnesses[0].classification,'native-empty');const v=[[null,100,100],[100,100,100],[100,100,100.02]];const p=scoreRoute(x,v);assert.equal(p.frozenClosed.matchingRows,2);assert.equal(p.frozenClosed.emptyPairs,1);assert.equal(p.captureMonth.numericMisses,1);v[0][0]=0;assert.equal(scoreRoute(x,v).frozenClosed.missingMisses,1);assert.throws(()=>inspect(changed(0,9,'100.0')),/print/i);assert.throws(()=>scoreRoute(x,[[0,0,0]]),/length/i);v[0][0]=Infinity;assert.throws(()=>scoreRoute(x,v),/finite/i);
});
test('reject duplicate indicator column or two native bars in one month; the source footer is mandatory',()=>{
 assert.throws(()=>inspect(original(lines,header.map(h=>h==='非样本.私列'?'KDJ.K':h))),/KDJ.K/);const b=lines[0].slice();b[0]='2021/01/25';assert.throws(()=>inspect(original([b,...lines])),/one row per month/i);assert.throws(()=>inspect(original(lines,header,'#not-native')),/来源|export/i);
});
test('exercise the product formula and registered KDJ pane in offline Edge, distinguishing the finite/empty and post-cutoff negative controls',async()=>{
 const sample=inspect(changed(0,9,''));const out=await runRoutes(sample.bars,spec.code);for(const name of ['formula','pane']){const s=scoreRoute(sample,out[name]);assert.equal(s.frozenClosed.missingMisses,1);assert.equal(s.frozenClosed.numericMisses,0);assert.equal(s.captureMonth.matchingRows,1);assert.deepEqual(out[name][1],[100,100,100]);}assert.ok(out.edge);
});

test('a flat opening month is an empty on both product routes, the first month with a range seeds K/D, and a native print there is a miss',async()=>{
 // Public OHLC of the first three 605180 months and their terminal prints (V7.71, 2026-12-03); no other column of that table.
 const bars=[['2021-04-30',32.23,32.23,32.23,32.23],['2021-05-31',35.45,42.90,32.38,33.79],['2021-06-30',33.58,39.54,33.00,37.00]].map(([date,open,high,low,close])=>({date,open,high,low,close,volume:1}));
 const out=await runRoutes(bars,'605180');
 for(const name of ['formula','pane']){
  assert.deepEqual(out[name][0],[null,null,null],name);
  [[14.62,14.62,14.62],[24.65,17.96,38.02]].forEach((print,i)=>print.forEach((p,j)=>assert.ok(Math.abs(out[name][i+1][j]-p)<=0.005,`${name} ${bars[i+1].date} ${j}`)));
 }
 const sample={bars,groupKeys:['frozenClosed','frozenClosed','captureMonth'],report:{groups:{frozenClosed:2,captureMonth:1}}};
 const prints=[[null,null,null],['14.62','14.62','14.62'],['24.65','17.96','38.02']];
 for(const name of ['formula','pane']){
  const s=scoreRoute({...sample,prints},out[name]);assert.equal(s.frozenClosed.emptyPairs,3);assert.equal(s.frozenClosed.matchingRows,2);assert.equal(s.captureMonth.matchingRows,1);
  const invented=[['10.00','10.00','10.00'],...prints.slice(1)];assert.equal(scoreRoute({...sample,prints:invented},out[name]).frozenClosed.missingMisses,3);
 }
});

test('validate exact cents before binary64 and reject nonpositive or unrepresentable prices even beyond the frozen window',()=>{
 assert.throws(()=>inspect(changed(0,1,'10.0000000000000001')),/cent|price/i);
 assert.throws(()=>inspect(changed(2,3,'0.00')),/cent|price/i);
 assert.throws(()=>inspect(changed(2,2,'999999999999999999999999.00')),/cent|price/i);
 assert.equal(inspect(changed(0,1,'10.0000')).report.eligible,true);
 const h=[...header,'成交额'],r=lines.map(row=>[...row,'12345.67']);const x=inspect(original(r,h));assert.deepEqual(Object.keys(x.bars[0]).sort(),['date','open','high','low','close','volume'].sort());
});
test('require affirmative version, forbid a future capture, never promote late or skipped post-cutoff months to confirmed closes',()=>{
 const b=original();for(const terminal of ['未确认','V7.71 未核实','unknown','N/A'])assert.equal(inspect(b,{...basis(b),terminal}).report.eligible,false);
 assert.equal(inspect(b,{...basis(b),capturedDate:'2099-04-01'}).report.eligible,false);
 const late=inspect(b,{...basis(b),capturedDate:'2021-04-01'});assert.equal(late.report.groups.postCutoffUnverified,1);assert.equal(late.report.groups.captureMonth,0);
 const apr=[...lines[2]];apr[0]='2021/04/01';const gap=original([...lines.slice(0,2),apr]);const y=inspect(gap,{...basis(gap),capturedDate:'2021-04-02',displayedLastDate:'2021-04-01'});assert.deepEqual(y.report.postCutoffCoverage.missingCalendarMonths,['2021-03']);assert.equal(y.report.postCutoffCoverage.closure,'unverified');
});
test('empty-only line is not numerical agreement and an exceptional NaN is not a warm-up blank',async()=>{
 const b=changed(2,9,'');const x=inspect(b),val=[[100,100,100],[100,100,100],[null,100,100]],r=scoreRoute(x,val);
 assert.equal(r.captureMonth.lines.K.status,'empty-only'); assert.equal(r.captureMonth.lines.D.status,'within-printed-precision');
 const {routeVerdict}=await import('./month-intake.mjs');assert.equal(routeVerdict(r,r),'insufficient-numeric-evidence');val[2][0]=100;assert.equal(routeVerdict(scoreRoute(x,val),r),'differences');
 const broken=x.bars.map((bar,i)=>i===0?{...bar,high:NaN,low:NaN,close:NaN}:bar);await assert.rejects(runRoutes(broken,spec.code),/non-finite|calculation anomaly/i);
});
test('reject the raw original or its byte-identical aliases as basis; a single actually checked exhibit may cover multiple roles',async()=>{
 const {checkProofs}=await import('./replay-month-intake.mjs');const orig=original(),other=Buffer.from('reviewed exhibit only'),side=Buffer.from('metadata file');const rawName='sample.txt';const kinds=['identity','adjustment','parameters','start'];
 function check(file,bytes,reviewed=true){return checkProofs({proof:Object.fromEntries(kinds.map(role=>[role,{file,sha256:sha(bytes),reviewed}])),name:rawName,originalSha:sha(orig),basisSha:sha(side),readEvidence:()=>bytes});}
 for(const [name,bytes] of [['SAMPLE.TXT',orig],['copy.txt',orig],['metadata-copy.txt',side]])assert.deepEqual(check(name,bytes).missingProof,kinds);
 assert.deepEqual(check('screen.png',other,false).missingProof,kinds);assert.deepEqual(check('screen.png',other).missingProof,[]);
});
test('use only the selected manifest and validate preregistration against both earlier independent receipts before chambering predictions',async()=>{
 const {loadRegistration}=await import('./replay-month-intake.mjs');const one=Buffer.from('{"specimens":[]}'),other=Buffer.from('{"specimens":[{}]}'),events=['capture-offline-only','capture-frozen-replay'].map(label=>JSON.stringify({label,exit:0,stdoutSha256:sha(one)})).join('\n');
 const from=(contents,ledger=events)=>name=>{if(['logs/capture-offline-only.out','logs/capture-frozen-replay.out'].includes(name))return contents;if(name==='gates.jsonl')return Buffer.from(ledger);throw Error('unrelated archive must not be read');};
 assert.equal(loadRegistration(false,from(one),{preregistration:sha(one)}).sha256,sha(one));assert.throws(()=>loadRegistration(false,from(other),{preregistration:sha(one)}),/preregistration/i);assert.throws(()=>loadRegistration(false,from(one,events.split('\n')[0]),{preregistration:sha(one)}),/preregistration/i);
});

test('only a named and confirmed TDX version is evidence; metadata parameters must be exact before binary64 rounding',async()=>{
 const b=original();for(const terminal of ['同花顺 9.90','通达信 V7.71（未验证）','7.71','通达信 V7.71?']){
   const x=inspect(b,{...basis(b),terminal});assert.equal(x.report.eligible,false,terminal);assert.ok(x.report.missingBasis.includes('terminal'));}
 for(const terminal of ['通达信金融终端V7.71','通达信 V8.12'])assert.equal(inspect(b,{...basis(b),terminal}).report.eligible,true);
 const {parseBasis}=await import('./replay-month-intake.mjs');const meta=JSON.stringify(basis(b));const read=raw=>parseBasis(Buffer.from(meta.replace('[9,3,3]',raw)));
 for(const raw of ['[9.0000000000000001,3,3]','[9,3,2.99999999999999999]'])assert.throws(()=>read(raw),/parameter/i);
 assert.deepEqual(read('[9.0,3,30e-1]').parameters,[9,3,3]);
});
test('impossible weekend market rows after cutoff are rejected; capture on a weekend is allowed',()=>{
 for(const d of ['2021/03/06','2021/03/07']){const b=changed(2,0,d);assert.throws(()=>inspect(b,{...basis(b),capturedDate:'2021-03-08',displayedLastDate:d.replaceAll('/','-')}),/weekend|session/i);}
 const b=original();assert.equal(inspect(b,{...basis(b),capturedDate:'2021-03-06'}).report.eligible,true);
});
test('BOM, encoding, whitespace or renamed copies of the original table and sidecar are not independent evidence',async()=>{
 const {checkProofs}=await import('./replay-month-intake.mjs');const orig=original(),side=Buffer.from(JSON.stringify(basis(orig))),roles=['identity','adjustment','parameters','start'];
 function check(bytes){const ref={file:'sample-note.txt',sha256:sha(bytes),reviewed:true};return checkProofs({proof:Object.fromEntries(roles.map(r=>[r,ref])),name:'raw.txt',originalSha:sha(orig),basisSha:sha(side),readEvidence:()=>bytes}).missingProof;}
 const lf=orig.toString('utf8').replaceAll('\r\n','\n');for(const copy of [Buffer.from('\uFEFF'+lf),Buffer.from('\uFEFF'+lf,'utf16le'),Buffer.from(JSON.stringify(JSON.parse(side),null,2))])assert.deepEqual(check(copy),roles);
 assert.deepEqual(check(Buffer.from('Reviewed observations from the original application settings, not a table.')),[]);
});
test('registration pins independent evidence as well as both saved outputs, and archive mode pins manifest AND capture report',async()=>{
 const {loadRegistration}=await import('./replay-month-intake.mjs');const locked=Buffer.from('{"specimens":[]}'),changed=Buffer.from('{"specimens":[{}]}');
 const ledger=bytes=>Buffer.from(['capture-offline-only','capture-frozen-replay'].map(label=>JSON.stringify({label,exit:0,stdoutSha256:sha(bytes)})).join('\n'));
 const get=(one,two,rec)=>n=>({'logs/capture-offline-only.out':one,'logs/capture-frozen-replay.out':two,'gates.jsonl':rec})[n];
 assert.throws(()=>loadRegistration(false,get(locked,changed,ledger(locked)),{preregistration:sha(locked)}),/preregistration/i);
 assert.throws(()=>loadRegistration(false,get(changed,changed,ledger(changed)),{preregistration:sha(locked)}),/preregistration/i);
 const manifest=Buffer.from('{"samples":[]}'),report=Buffer.from('old report'),pins={archiveManifest:sha(manifest),archiveReport:sha(report)};
 const archive=(m,r)=>name=>{if(name.endsWith('/batch-01-inputs.json'))return m;if(name.endsWith('/batch-01-report.md'))return r;throw Error('must not read batch02');};
 assert.equal(loadRegistration(true,archive(manifest,report),pins).reportSha256,sha(report));
 assert.throws(()=>loadRegistration(true,archive(changed,report),pins),/archive/i);assert.throws(()=>loadRegistration(true,archive(manifest,changed),pins),/archive/i);
});

// Real Node child and gate process in a disposable, unrelated directory. No original or product source is changed.
async function withGateFixture(changeDuringRun,check){
 const fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os'),{spawnSync}=await import('node:child_process');
 const tmp=fs.realpathSync(os.tmpdir()),root=fs.mkdtempSync(path.join(tmp,'m9-intake-gate-')),v='docs/verification/2026-12/M9-NATIVE-PARITY-01';
 const put=(p,data)=>{const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,data);};
 try{
   for(const f of ['server/src/tdx/dayfile.ts','web/src/formula-engine/interpreter/Context.ts','web/src/indicators.ts','web/src/components/KlineChart.vue','web/src/formulaIndicators.ts','web/src/nativeExportComparison.ts',...['month-intake.mjs','month-chart-entry.mjs','month-intake.test.mjs','logs/capture-offline-only.out','logs/capture-frozen-replay.out'].map(x=>v+'/'+x)])put(f,'start');
   put(v+'/gate.mjs',fs.readFileSync(new URL('./gate.mjs',import.meta.url)));const target='web/src/indicators.ts';
   put(v+'/replay-month-intake.mjs',changeDuringRun?`import {writeFileSync} from 'node:fs';writeFileSync('${target}','changed');console.log('changed');`:`console.log('awaiting-original');process.exitCode=2;`);
   const child=spawnSync(process.execPath,[v+'/gate.mjs','fixture',v+'/replay-month-intake.mjs','batch','sample'],{cwd:root,encoding:'utf8',windowsHide:true});assert.ifError(child.error);
   const ledger=path.join(root,v,'gates.jsonl');assert.ok(fs.existsSync(ledger),'the wrapper must record the child even without unrelated archive files');const event=JSON.parse(fs.readFileSync(ledger,'utf8').trim());check(child,event,target);
 }finally{assert.equal(path.dirname(fs.realpathSync(root)),tmp);assert.match(path.basename(root),/^m9-intake-gate-/);fs.rmSync(root,{recursive:true,force:true});}
}
test('new-batch receipt keeps the genuine missing-input exit even without the old archive',async()=>{
 await withGateFixture(false,(child,rec)=>{assert.equal(child.status,2);assert.equal(rec.exit,2);assert.equal(rec.effectiveExit,2);assert.equal(rec.sourceStable,true);assert.ok(!Object.keys(rec.sourceHashes).some(p=>p.includes('batch-01')));});
});
test('gate records both source fingerprints and does not mark a drifted zero-exit child as a successful gate',async()=>{
 await withGateFixture(true,(child,rec,target)=>{assert.equal(child.status,2);assert.equal(rec.exit,0);assert.equal(rec.effectiveExit,2);assert.equal(rec.sourceStable,false);assert.equal(rec.sourceHashes[target],sha(Buffer.from('start')));assert.equal(rec.sourceHashesAfter[target],sha(Buffer.from('changed')));});
});
