import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {inspectDay,scoreDay,dayVerdict,lines} from './day-intake.mjs';
import {compareScreenExport} from '../../../../web/src/nativeExportComparison.ts';

// Synthetic controls only, never native evidence. Five weekdays; the frozen file ends after the third.
const sha=b=>createHash('sha256').update(b).digest('hex');
const dates=['2021-01-04','2021-01-05','2021-01-06','2021-01-07','2021-01-08'];
const closes=[10,12,11,13,14], shares=[12345,24690,13579,10000,7777];
const record=(i,buffer,at)=>{[Number(dates[i].replaceAll('-','')),1000,1500,900,closes[i]*100].forEach((v,k)=>buffer.writeInt32LE(v,at*32+k*4));buffer.writeUInt32LE(shares[i],at*32+24);};
const day=Buffer.alloc(32*3);for(const i of [0,1,2])record(i,day,i);
const codeOf=venue=>venue==='sh'?'600000':venue==='sz'?'000001':'920000';
const spec=(venue,bytes=day,first=dates[0],last=dates[2],code=codeOf(venue))=>({code,venue,purpose:'short Synthetic Exchange daily 本机公式E N=3',sha256:sha(bytes),bytes:bytes.length,days:bytes.length/32,fileFirst:first,fileLast:last});
// Hand oracle in ordinary decimal arithmetic: one lot is 100 shares; MA(C,3) needs three bars, REF(MA(V,3),1) four.
const lots=shares.map(v=>v/100), pavg=[null,null,(closes[0]+closes[1]+closes[2])/3,(closes[1]+closes[2]+closes[3])/3,(closes[2]+closes[3]+closes[4])/3];
const prevol=[null,null,null,(lots[0]+lots[1]+lots[2])/3,(lots[1]+lots[2]+lots[3])/3];
const two=value=>value===null?'':value.toFixed(2);
const printRows=venue=>dates.map((d,i)=>[venue==='bj'?'2.00':'1.00',venue==='bj'?'0.00':'1.00',venue==='bj'?'1.00':'0.00','0.00','0.00',two(pavg[i]),two(prevol[i]),two(lots[i]),two(lots[i]),((lots[i]-Math.trunc(lots[i]))*100).toFixed(2)]);
const header=['时间','开盘','最高','最低','收盘','成交量','非样本.私列',...lines.map(n=>'本机公式E.'+n)];
const row=(date,close,volume,prints)=>[date,'10.00','15.00','9.00',close.toFixed(2),String(volume),'PRIVATE-CANARY',...prints].join('\t')+'\t';
const rowsOf=(venue='sh')=>printRows(venue).map((p,i)=>row(dates[i].replaceAll('-','/'),closes[i],shares[i],p));
const original=(rows=rowsOf(),headers=header,tail='#数据来源：通达信',code=codeOf('sh'))=>Buffer.from([`样本 (${code})`,headers.join('\t')+'\t',...rows,tail].join('\r\n'));
const basis=(b,venue='sh',start=dates[0],code=codeOf(venue))=>({originalSha256:sha(b),code,market:venue,period:'1D',adjustment:'raw',parameters:[3],terminal:'通达信金融终端V7.71',calculationFirstDay:start,capturedDate:'2021-01-09',displayedLastDate:dates.at(-1)});
const inspect=(b=original(),meta=basis(b),s=spec('sh'),expectedTerminal='通达信金融终端V7.71')=>inspectDay({original:b,dayBytes:day,specimen:s,basis:meta,expectedTerminal});
const changed=(i,j,v)=>{const r=printRows('sh').map(line=>line.slice());r[i][j]=v;return original(r.map((p,k)=>row(dates[k].replaceAll('-','/'),closes[k],shares[k],p)));};
const source=['KIND:FINANCE(3);MAINOK:KIND=1;BJOK:KIND=2;GEMOK:KIND=3;STAROK:KIND=4;','PAVG:MA(C,N);PREVOL:REF(MA(V,N),1);','LOTS:VOL;ONE:MA(VOL,1);FRACT:(VOL-INTPART(VOL))*100;'].join('');
const parameter={name:'N',min:1,max:60,defaultValue:5,trial:3};
const product=(sample,venue,code=codeOf(venue))=>compareScreenExport(sample.screen,{name:'本机公式E',source,dialect:'tdx-a-share-v1',parameters:[parameter]},
  {code,market:venue,period:'1D',adjustment:'raw',seed:dates[0],nativeParameters:'N=3',digits:'2',flagMode:'none',confirmed:true});

test('the frozen days align on exact cents and shares, later days are a separate group, and only whitelisted fields leave the parser',()=>{
  const x=inspect();assert.equal(x.report.eligible,true);assert.deepEqual(x.report.alignment,{frozenDays:3,matchingDays:3,issues:[]});
  assert.deepEqual(x.report.groups,{frozenOverlap:3,postCutoffUnverified:2});assert.deepEqual(x.report.blanks,{KIND:0,MAINOK:0,BJOK:0,GEMOK:0,STAROK:0,PAVG:2,PREVOL:3,LOTS:0,ONE:0,FRACT:0});
  assert.ok(Object.values(x.report.blanksAreLeadingRows).every(Boolean));assert.deepEqual(x.report.boardPrints,{KIND:['1.00'],MAINOK:['1.00'],BJOK:['0.00'],GEMOK:['0.00'],STAROK:['0.00']});
  assert.equal(x.report.firstRow.volume,12345);assert.equal(x.report.lastRow.date,dates.at(-1));
  const text=JSON.stringify(x.report);for(const secret of ['PRIVATE-CANARY','非样本.私列','数据来源'])assert.ok(!text.includes(secret),secret);
});
test('reject a changed price or volume, a missing interior day, a day the frozen file lacks, history before the listing day or a changed frozen fingerprint',()=>{
  const text=original().toString('utf8').split('\r\n');
  const price=text.map(l=>l.startsWith('2021/01/05')?l.replace('\t10.00\t','\t10.01\t'):l), volume=text.map(l=>l.startsWith('2021/01/06\t')?l.replace('\t13579\t','\t13580\t'):l);
  const dropped=text.filter(l=>!l.startsWith('2021/01/05\t'));
  for(const [linesOf,kind] of [[price,'ohlc'],[volume,'volume'],[dropped,'missing-native-day']]){
    const b=Buffer.from(linesOf.join('\r\n')),x=inspect(b,basis(b));assert.equal(x.report.eligible,false,kind);assert.ok(x.report.alignment.issues.some(i=>i.kind===kind),kind);
  }
  // The frozen file itself lacks an interior day, or starts one day later than the export.
  const gap=Buffer.concat([day.subarray(0,32),day.subarray(64)]),b=original();
  const lacking=inspectDay({original:b,dayBytes:gap,specimen:spec('sh',gap),basis:basis(b)});assert.deepEqual(lacking.report.alignment.issues.map(i=>i.kind),['native-day-not-in-frozen']);
  const late=day.subarray(32),before=inspectDay({original:b,dayBytes:late,specimen:spec('sh',late,dates[1]),basis:basis(b,'sh',dates[1])});
  assert.deepEqual(before.report.alignment.issues.map(i=>i.kind),['native-rows-before-frozen']);assert.equal(before.report.alignment.matchingDays,2);
  assert.throws(()=>inspect(b,basis(b),{...spec('sh'),sha256:'0'.repeat(64)}),/frozen/i);
});
test('native volume may use the terminal float32 representation, but any other changed volume is refused',()=>{
  const large=Buffer.from(day);large.writeUInt32LE(114459947,24);
  const text=original().toString('utf8').replace('\t12345\t','\t114459944\t'),b=Buffer.from(text);
  const x=inspectDay({original:b,dayBytes:large,specimen:spec('sh',large),basis:basis(b)});
  assert.equal(x.report.eligible,true);assert.deepEqual(x.report.volumeAlignment,{exact:2,float32Rounded:1,other:0});
  const bad=Buffer.from(text.replace('\t114459944\t','\t114459945\t'));
  const refused=inspectDay({original:bad,dayBytes:large,specimen:spec('sh',large),basis:basis(bad)});
  assert.equal(refused.report.eligible,false);assert.ok(refused.report.alignment.issues.some(i=>i.kind==='volume'));
});
test('missing real basis or wrong parameters, market, start, end, SHA, terminal or capture date never qualify',()=>{
  const b=original();for(const m of [null,{parameters:[5]},{adjustment:'forward'},{period:'1M'},{market:'bj'},{calculationFirstDay:dates[1]},{displayedLastDate:dates[3]},{originalSha256:'0'.repeat(64)},{capturedDate:dates[3]},{terminal:'未确认'},{terminal:'通达信 V7.71?'}]){
    const x=inspect(b,m===null?null:{...basis(b),...m});assert.equal(x.report.eligible,false,JSON.stringify(m));}
  assert.equal(inspect(b,basis(b)).report.eligible,true);
  assert.equal(inspect(b,{...basis(b),terminal:'通达信 V8.12'}).report.eligible,false);
  assert.equal(inspect(b,{...basis(b),capturedDate:'2099-01-01'}).report.eligible,false);
});
test('a weekend row, a duplicate or eleventh probe column, a missing source footer and a badly formed print are refused before any comparison',()=>{
  const weekend=original().toString('utf8').replace('2021/01/08','2021/01/09');
  assert.throws(()=>inspect(Buffer.from(weekend),basis(Buffer.from(weekend))),/weekend|session/i);
  assert.throws(()=>inspect(original(rowsOf(),header.map(h=>h==='本机公式E.私列F'?'本机公式E.私列D':h))),/本机公式E.私列D/);
  assert.throws(()=>inspect(original(rowsOf(),[...header,'本机公式E.X'])),/exactly the named probe outputs/i);
  assert.throws(()=>inspect(original(rowsOf(),header,'#not-native')),/来源|export/i);
  assert.throws(()=>inspect(changed(0,lines.indexOf('KIND'),'1.0')),/print/i);
});
test('the product comparator agrees with the hand oracle on all ten lines; a blank against 0 is a missing cell and a displaced print is numeric',()=>{
  const venue='sh',x=inspect(),res=product(x,venue);
  assert.deepEqual(res.names,lines);assert.deepEqual(res.effectiveParameters,[{name:'N',value:3}]);assert.equal(res.conditions,null);
  const groups=scoreDay(x,res);assert.equal(dayVerdict(groups),'within-printed-precision');
  assert.equal(groups.frozenOverlap.matchingRows,3);assert.equal(groups.postCutoffUnverified.matchingRows,2);
  assert.equal(groups.frozenOverlap.lines.PAVG.emptyPairs,2);assert.equal(groups.frozenOverlap.lines.PREVOL.emptyPairs,3);assert.equal(groups.postCutoffUnverified.lines.PREVOL.emptyPairs,0);
  const invented=inspect(changed(0,lines.indexOf('PAVG'),'0.00'));const zero=scoreDay(invented,product(invented,venue));
  assert.equal(dayVerdict(zero),'differences');assert.equal(zero.frozenOverlap.matchingRows,2);assert.equal(zero.frozenOverlap.lines.PAVG.missingMisses,1);assert.equal(zero.frozenOverlap.lines.PAVG.numericMisses,0);
  const displaced=inspect(changed(1,lines.indexOf('LOTS'),'246.91'));const numeric=scoreDay(displaced,product(displaced,venue));
  assert.equal(numeric.frozenOverlap.lines.LOTS.numericMisses,1);assert.equal(numeric.frozenOverlap.lines.LOTS.missingMisses,0);assert.equal(dayVerdict(numeric),'differences');
  const difference=numeric.frozenOverlap.differences[0];assert.deepEqual({date:difference.date,line:difference.line,kind:difference.kind,print:difference.print},{date:dates[1],line:'LOTS',kind:'numeric',print:'246.91'});assert.ok(Math.abs(difference.calculated-246.9)<0.005);
  const erased=inspect(changed(2,lines.indexOf('FRACT'),''));const gone=scoreDay(erased,product(erased,venue)).frozenOverlap.lines.FRACT;
  assert.equal(gone.missingMisses,1);assert.equal(gone.finitePairs,2);
});
test('the board flags follow the market the basis declares: Shanghai and Shenzhen main boards are 1, Beijing is 2',()=>{
  for(const [venue,prints] of [['sh',['1.00','1.00','0.00','0.00','0.00']],['sz',['1.00','1.00','0.00','0.00','0.00']],['bj',['2.00','0.00','1.00','0.00','0.00']]]){
    const code=codeOf(venue),b=original(rowsOf(venue),header,'#数据来源：通达信',code);
    const x=inspectDay({original:b,dayBytes:day,specimen:spec(venue,day,dates[0],dates[2],code),basis:basis(b,venue,dates[0],code)});assert.equal(x.report.eligible,true,venue);
    assert.deepEqual(lines.slice(0,5).map(n=>x.report.boardPrints[n]),prints.map(p=>[p]),venue);
    assert.equal(dayVerdict(scoreDay(x,product(x,venue,code))),'within-printed-precision',venue);
  }
});
test('select only the preregistered short-history specimen and read the probe text in the archived order under the pinned fingerprints',async()=>{
  const {selectSpecimen,loadProbes}=await import('./replay-day-intake.mjs');
  const manifest={specimens:[{code:'1',purpose:'precision holdout, raw monthly 9/3/3'},{code:'2',purpose:'short X daily 本机公式E N=3'},{code:'3',purpose:'short Y daily 本机公式E N=5'}]};
  assert.equal(selectSpecimen(manifest,'2').code,'2');for(const code of ['1','3','4'])assert.throws(()=>selectSpecimen(manifest,code),/preregistered/i);
  const files=['M9FNCHECK_单行粘贴版.txt','M9MACHECK_单行粘贴版.txt','M9VOLCHECK_单行粘贴版.txt'],texts=['KIND:1;','PAVG:2;','LOTS:3;'];
  const archive={dailyProbe:'本机公式E',probes:files.map((file,i)=>({file,bytes:Buffer.byteLength(texts[i]),sha256:sha(Buffer.from(texts[i]))}))};
  const read=path=>{const i=files.findIndex(f=>path.endsWith('/'+f));assert.ok(i>=0,'must not read anything else: '+path);return Buffer.from(texts[i]);};
  assert.equal(loadProbes(archive,read).source,'KIND:1;PAVG:2;LOTS:3;');
  assert.throws(()=>loadProbes({...archive,dailyProbe:'OTHER'},read),/archived daily probe/i);
  assert.throws(()=>loadProbes({...archive,probes:[{...archive.probes[0],sha256:'0'.repeat(64)},...archive.probes.slice(1)]},read),/fingerprint/i);
});
test('missing optional evidence returns null instead of throwing and existing evidence stays inside its directory',async()=>{
  const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
  const {optional}=await import('./replay-day-intake.mjs'),dir=mkdtempSync(join(tmpdir(),'m9-day-intake-'));
  try{
    assert.equal(optional(dir,'missing.txt',1024),null);writeFileSync(join(dir,'proof.txt'),'proof');
    assert.deepEqual(optional(dir,'proof.txt',1024),Buffer.from('proof'));assert.throws(()=>optional(dir,'../proof.txt',1024));
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('daily provenance includes comparator and pinned probe dependency fingerprints',async()=>{
  const {sourceHashes}=await import('./replay-day-intake.mjs'),hashes=sourceHashes();
  for(const file of ['web/src/formulaPlot.ts','web/src/formula-engine/colors.ts','web/src/formulaIndicators.ts','web/src/indicators.ts','server/src/tdx/dayfile.ts',
    'docs/verification/2026-12/M9-NATIVE-PARITY-01/month-intake.mjs','docs/verification/2026-12/M9-IDE-COMPARE-01/output-evidence/native-capture/batch-01-inputs.json',
    'docs/verification/2026-12/M9-FINANCE-TYPE-01/capture/M9FNCHECK_单行粘贴版.txt'])assert.ok(hashes[file],file);
});
test('local evidence paths are redacted for both Windows and forward-slash spellings',async()=>{
  const {redactLocalAppData}=await import('./gate-utils.mjs'),local='C:\\Users\\tester\\AppData\\Local';
  assert.equal(redactLocalAppData('C:/Users/tester/AppData/Local/KLineTrainer/a.txt',local),'$LOCALAPPDATA/KLineTrainer/a.txt');
  assert.equal(redactLocalAppData('C:\\Users\\tester\\AppData\\Local\\KLineTrainer\\a.txt',local),'$LOCALAPPDATA/KLineTrainer/a.txt');
  assert.equal(redactLocalAppData('D:/elsewhere/a.txt',local),'D:/elsewhere/a.txt');
});
test('every probe line needs numerical evidence, not only one populated column',()=>{
  const group={rows:1,matchingRows:1,lines:Object.fromEntries(lines.map(n=>[n,{finitePairs:n==='PAVG'?0:1,emptyPairs:n==='PAVG'?1:0,numericMisses:0,missingMisses:0}]))};
  assert.equal(dayVerdict({frozenOverlap:group}),'insufficient-numeric-evidence');
});
test('an all-blank agreement is not numerical evidence and scoreDay refuses a non-finite calculated value',()=>{
  const blank={frozenOverlap:{rows:1,matchingRows:1,lines:Object.fromEntries(lines.map(n=>[n,{finitePairs:0,emptyPairs:1,numericMisses:0,missingMisses:0}]))}};
  assert.equal(dayVerdict(blank),'insufficient-numeric-evidence');
  const x=inspect(),res=product(x,'sh');res.series[0][0]=NaN;assert.throws(()=>scoreDay(x,res),/finite output|blank/i);
});
