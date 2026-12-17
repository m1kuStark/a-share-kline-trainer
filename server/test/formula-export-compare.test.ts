import { expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { parseScreenExport, compareScreenExport, decodeScreenExport } from '../../web/src/nativeExportComparison'
import { loadPrivateCorpus, privateCorpusConfigPath } from './support/privateCorpus'

const source='X:C; Y:REF(C,1); STICKLINE(C>10,C,O,1,0);'
const draft={ name:'示例', source, parameters:[] }
const basis={ code:'600519', period:'1D', adjustment:'forward', seed:'2025-03-12', nativeParameters:'无', digits:'2', flagMode:'stickline', confirmed:true }
const header='时间\t开盘\t最高\t最低\t收盘\t成交量\t他式.X\t示例.X\t示例.Y\t示例.'
const table=(x='10.20',y='',flag='1.00')=>`贵州茅台 (600519)\r\n${header}\t\r\n2025/03/12\t10\t11\t9\t10\t300\t44.00\t10.00\t${y}\t0.00\t\r\n2025/03/13\t10\t11\t9\t10.2\t400\t55.00\t${x}\t10.00\t${flag}\t\r\n#数据来源:通达信\r\n`
const run=(text=table(),options=basis,formula=draft)=>compareScreenExport(parseScreenExport(text),formula,options)
it('locates a single printed 0.01 difference by bar date and named line',()=>{
  const good=run(); expect(good.matchingBars).toBe(2); expect(good.first).toBeNull()
  const result=run(table('10.21')); expect(result.matchingBars).toBe(1)
  expect(result.first).toMatchObject({kind:'numeric',index:1,date:'2025-03-13',line:'X',native:'10.21',calculated:10.2})
  expect(result.counts).toEqual({numeric:1,missing:0,condition:0}); expect(run(table('10.20').replace('9\t10.2\t400','9\t10.2049\t400')).counts.numeric).toBe(0)
})
it('separates null masks from numbers and trigger dates from drawing appearance',()=>{
  const r=run(table('10.21','0.00','0.00')); expect(r.counts).toEqual({numeric:1,missing:1,condition:1})
  expect(r.first).toMatchObject({kind:'missing',date:'2025-03-12',line:'Y',native:'0.00',calculated:null}); expect(r.conditions).toEqual({native:0,calculated:1}); expect(r.firstByKind.condition).toMatchObject({date:'2025-03-13',native:'未触发',calculated:true})
  expect(run(table('10.20','','2.00'),{...basis,flagMode:'none'}).conditions).toBeNull(); expect(()=>run(table('10.20','','2.00'))).toThrow(/条件/)
  expect(()=>run(table().replace('示例.Y','示例.Q'))).toThrow(/输出列/); expect(()=>run(table().replace('他式.X','示例.X'))).toThrow(/重复/)
})
it('rejects unverified basis before comparison and checks native parameters against the effective trial',()=>{
  for(const edit of [{code:'000001'},{period:'1W'},{adjustment:''},{seed:'2025-03-11'},{nativeParameters:''},{nativeParameters:'N=2'},{digits:''},{digits:'3'},{confirmed:false}]) expect(()=>run(table(),{...basis,...edit})).toThrow()
  const spec={...draft,source:'X:C; Y:REF(C,N); STICKLINE(C>10,C,O,1,0);',parameters:[{name:'N',min:1,max:3,defaultValue:2,trial:1}]}; const raw=parseScreenExport(table());
  expect(()=>compareScreenExport(raw,spec,{...basis,nativeParameters:'N=2'})).toThrow(/参数/)
  expect(compareScreenExport(raw,spec,{...basis,nativeParameters:'n=1'}).first).toBeNull()
})
it('rejects corrupt dates, missing market inputs, and misleading anonymous conditions',()=>{
  for(const text of [table().replace('2025/03/13','2025/03/12'),table().replace('2025/03/13','2025/02/30'),table().replace('2025/03/13','坏日期'),table().replace('\t9\t10.2\t400','\t\t10.2\t400'),table().replace('10.20\t10.00','?\t10.00'),table().replace('10.20\t10.00','10.20')]) expect(()=>run(text)).toThrow()
  expect(()=>run(table(),basis,{...draft,source:source.replace('X:C','X:AMO')})).toThrow(/成交额/); expect(()=>run(table(),basis,{...draft,source:source.replace('STICKLINE(C>10,C,O,1,0);','')})).toThrow(/条件/)
  expect(()=>parseScreenExport('2025/03/12,10')).toThrow(); expect(decodeScreenExport(new Uint8Array([0xb9,0xf3,0xd6,0xdd]))).toBe('贵州')
})
const directory=process.env.M9_COMPARE_WITNESS_DIR
if(directory) {
it('reproduces 420 three-line rows and 21 native trigger dates from unchanged local originals',()=>{
  // 本机原件按内容哈希定位；哈希与公式名都不入库，取自本机配置（缺配置直接失败，不静默跳过）。
  const hashes=loadPrivateCorpus()?.compareWitness
  if(!hashes) throw new Error('缺少本机配置 compareWitness：'+privateCorpusConfigPath())
  function witness(hash:string){for(const entry of readdirSync(directory,{withFileTypes:true})){if(!entry.isFile())continue;const bytes=readFileSync(join(directory,entry.name));if(createHash('sha256').update(bytes).digest('hex')===hash)return decodeScreenExport(bytes)}throw new Error('见证目录缺少哈希 '+hash+' 的原件')}
  const raw=witness(hashes.exportSha256),original=witness(hashes.codeSha256); const f=parseScreenExport(raw); const diffHeaders=f.headers.filter(h=>h.endsWith('.DIFF')); expect(diffHeaders).toHaveLength(1); const name=diffHeaders[0].slice(0,-'.DIFF'.length); const s={...draft,name,source:original}; const r=compareScreenExport(f,s,basis)
  expect(r.names).toEqual(['DIFF','DEA','MACD']); expect(f.bars).toHaveLength(420); expect(r.matchingBars).toBe(420); expect(r.conditions).toEqual({native:21,calculated:21});expect(r.first).toBeNull()
  // Change only the printed second-bar DIFF in memory. No edits to either original.
  const col=f.headers.indexOf(name+'.DIFF'); const changed=raw.split(/\r?\n/).map(s=>{const a=s.split('\t');if(a[0].trim()==='2025/03/13')a[col]='-0.37';return a.join('\t')}).join('\n'); const m=compareScreenExport(parseScreenExport(changed),s,basis)
  expect(m.matchingBars).toBe(419); expect(m.counts).toEqual({numeric:1,missing:0,condition:0});expect(m.first).toMatchObject({date:'2025-03-13',index:1,line:'DIFF',native:'-0.37',calculated:-0.3836669921875});
})
}
it('counts finite comparisons separately from equal empty masks and checks trigger dates, not just totals',()=>{
  const good=run();expect(good.finitePairs).toBe(3);expect(good.emptyPairs).toBe(1)
  const swapped=table('10.20','','0.00').replace('10.00\t\t0.00','10.00\t\t1.00');const r=run(swapped)
  expect(r.conditions).toEqual({native:1,calculated:1});expect(r.counts.condition).toBe(2);expect(r.first).toMatchObject({kind:'condition',date:'2025-03-12',native:'触发',calculated:false})
})
it('does not manufacture precision for a number whose printed quantum cannot be represented',()=>{
  expect(()=>run(table('9007199254740992.00'))).toThrow(/精度/)
})
it('refuses intraday clocks on daily exports and duplicate draft outputs or date columns',()=>{
 for(const field of ['TIME','HOUR','MINUTE','TIMESTAMP','TIME()'])expect(()=>run(table(),basis,{...draft,source:source.replace('X:C','X:'+field)})).toThrow(/日线.*时钟/)
 expect(()=>run(table(),basis,{...draft,source:'X:C+1; '+source})).toThrow(/重复.*X/)
 expect(()=>run(table().replace('他式.X','时间'))).toThrow(/时间/)
 expect(run(table(),basis,{...draft,source:source.replace('X:C','X:DAY')}).counts.numeric).toBe(2)
})
it('never calls an infinite numerical result a matching empty cell',()=>{
 const input=table().replace('44.00\t10.00','44.00\t').replace('55.00\t10.20','55.00\t');expect(()=>run(input,basis,{...draft,source:source.replace('X:C','X:EXP(C*1000)')})).toThrow(/2025-03-12.*X.*溢出/)
})
it('checks binary flags and native parameter identity as decimal text before converting',()=>{
 expect(()=>run(table('10.20','','0.99999999999999999'))).toThrow(/条件/)
 const t={...draft,parameters:[{name:'N',min:1,max:9,defaultValue:1}]};expect(()=>compareScreenExport(parseScreenExport(table()),t,{...basis,nativeParameters:'N=1.00000000000000001'})).toThrow(/参数/);expect(compareScreenExport(parseScreenExport(table()),t,{...basis,nativeParameters:'N=0001.0000'}).first).toBeNull()
})
it('accepts exact tiny parameters without collapsing neighbouring decimal text',()=>{
  const f=parseScreenExport(table());for(const [v,printed] of [[2**-23,'0.00000011920928955078125'],[2**-35,'0.00000000002910383045673370361328125'],[0.1,'0.10']] as const){const d={...draft,parameters:[{name:'N',min:0,max:1,defaultValue:v}]};expect(compareScreenExport(f,d,{...basis,nativeParameters:'N='+printed}).first).toBeNull();expect(()=>compareScreenExport(f,d,{...basis,nativeParameters:'N='+printed+'000000000000000001'})).toThrow(/参数/)}
})

// Deliberately synthetic screen tables. Independently chosen values or omissions are observations in the test only.
function proofTable(code:string, columns:string[], printed:string[][]) {
  return parseScreenExport([`工装题头 (${code})`, ['时间','开盘','最高','最低','收盘','成交量',...columns.map(n=>'证据.'+n)].join('\t'),
    ...printed.map((values,i)=>[`2025/03/${12+i}`,10,15,9,10+i,300+i,...values].join('\t')), '#数据来源:通达信'].join('\n'))
}
const proofDraft=(src:string)=>({...draft,name:'证据',source:src})
it('compares a draft without a dialect using the native daily PERIOD code',()=>{
  const file=proofTable('600519',['周期'],[['5.00']])
  const result=compareScreenExport(file,proofDraft('周期:PERIOD;'),{...basis,flagMode:'none'})
  expect(result.series).toEqual([[5]])
  expect(result.first).toBeNull()
})
it('uses only the confirmed venue and export code for identity-dependent output',()=>{
  const d=proofDraft('型:FINANCE(3);创业:型=3;'), b={...basis,flagMode:'none'}
  for(const [code,market,value] of [['000001','sz',1],['600036','sh',1],['920002','bj',2],['300750','sz',3],['688981','sh',4]] as const){
    const f=proofTable(code,['创业','型'],[[value===3?'1.00':'0.00',value+'.00']]);const r=compareScreenExport(f,d,{...b,code,market})
    expect(r.series).toEqual([[value===3?1:0],[value]]);expect(r.first).toBeNull()
    expect(()=>compareScreenExport(f,d,{...b,code})).toThrow(/证券市场/)
  }
  const f=proofTable('000001',['创业','型'],[['0.00','1.00']]);
  expect(()=>compareScreenExport(f,d,{...b,code:'000001',market:'sh'})).toThrow(/FINANCE\(3\)/)
  expect(()=>compareScreenExport(f,d,{...b,code:'000001',market:'other'})).toThrow(/证券市场/)
  expect(()=>compareScreenExport(f,d,{...b,code:'000002',market:'sz'})).toThrow(/证券代码/)
  const price=proofTable('000001',['价'],[['10.00']]);for(const market of ['', 'sh'])expect(compareScreenExport(price,proofDraft('价:C;'),{...b,code:'000001',market}).series).toEqual([[10]])
  // A changed native observation is not used to fill the calculated side.
  expect(compareScreenExport(proofTable('300750',['创业','型'],[['0.00','4.00']]),d,{...b,code:'300750',market:'sz'}).counts.numeric).toBe(2)
})
it('does not use a display name or fill external dependencies from a confirmed venue',()=>{
  const f=proofTable('000001',['值'],[['1.00']]), b={...basis,flagMode:'none',code:'000001',market:'sz'}
  expect(compareScreenExport(f,proofDraft("值:CODELIKE('00');"),b).first).toBeNull()
  for(const [source,reason] of [["NAMELIKE('工装')",/NAMELIKE/],['HY_INDEXC',/HY_INDEXC/],['FROMOPEN',/FROMOPEN/],['FINANCE(7)',/FINANCE\(7\)/],['AMOUNT',/成交额/]] as const)
    expect(()=>compareScreenExport(f,proofDraft('值:'+source+';'),b)).toThrow(reason)
})
it('classifies each named column without promoting empty pairs or a neighbouring match',()=>{
  // Projection labels have a different order from the draft. Compare all three rows, not the selected cursor.
  const f=proofTable('600036',['全空','前值','错价','错空','零'],[['','','10.00','','0.00'],['','10.00','11.01','','0.00'],['','11.00','12.00','11.00','0.00']]);
  const d={...proofDraft('前值:REF(C,1);零:0;错空:REF(C,1);错价:C;全空:REF(C,N);'),parameters:[{name:'N',min:1,max:99,defaultValue:2,trial:4}]};
  const r=compareScreenExport(f,d,{...basis,code:'600036',nativeParameters:'N=4',flagMode:'none'});
  expect(r.lineEvidence).toEqual([
    {name:'全空',status:'empty-only',finitePairs:0,emptyPairs:3,numericDifferences:0,missingDifferences:0,firstIndex:null},
    {name:'前值',status:'within-precision',finitePairs:2,emptyPairs:1,numericDifferences:0,missingDifferences:0,firstIndex:null},
    {name:'错价',status:'different',finitePairs:3,emptyPairs:0,numericDifferences:1,missingDifferences:0,firstIndex:1},
    {name:'错空',status:'different',finitePairs:1,emptyPairs:1,numericDifferences:0,missingDifferences:1,firstIndex:1},
    {name:'零',status:'within-precision',finitePairs:3,emptyPairs:0,numericDifferences:0,missingDifferences:0,firstIndex:null}]);
  expect(r.effectiveParameters).toEqual([{name:'N',value:4}]);expect(r.matchingBars).toBe(2)
  const withoutTrial={...d,parameters:[{...d.parameters[0],defaultValue:4,trial:undefined}]};expect(compareScreenExport(f,withoutTrial,{...basis,code:'600036',nativeParameters:'N=4',flagMode:'none'}).effectiveParameters).toEqual([{name:'N',value:4}]);
})

it('counts fixed-position drawings as drawing calls when matching anonymous condition columns',()=>{
  const fixed={...draft,source:source+"DRAWTEXT_FIX(ISLASTBAR,0,0,0,'T'); DRAWNUMBER_FIX(ISLASTBAR,0,0.5,0,C);"}
  expect(()=>run(table(),basis,fixed)).toThrow(/条件/)
  const unmapped=run(table(),{...basis,flagMode:'none'},fixed)
  expect(unmapped.first).toBeNull();expect(unmapped.conditions).toBeNull()
})

it('compares the exact binary draft value against closed decimal print bounds',()=>{
  // Interval oracles use exact decimal half-quanta (independent Fraction.from_float replay in the evidence pack).
  const cases:[string,string,boolean][]=[
    ['10000000000000.00','10000000000000.005859375',false],['10000000000000.00','10000000000000.00390625',true],
    ['-10000000000000.00','-10000000000000.005859375',false],['9.05','9.055000000000001',false],['-9.05','-9.055000000000001',false],
    ['9.05','9.055',true], ['-9.05','-9.055',true], ['+0001.12','1.125',true],['1.13','1.125',true],
    ['-1.12','-1.125',true],['-1.13','-1.125',true], ['1.12','1.1250000000000002',false],['1.13','1.1249999999999998',false],
    ['-1.12','-1.1250000000000002',false],['-1.13','-1.1249999999999998',false],['0','0.5',true],['0','-0.5',true],
    ['0','0.5000000000000001',false],['-0.000000','0.000000499',true],['0.000000','-0.000000501',false],
  ];
  for(const [printed,input,inBounds] of cases){const f=proofTable('600036',['值'],[[printed]]),d=proofDraft('值:'+input+';'),digits=String(printed.split('.')[1]?.length??0);
    const r=compareScreenExport(f,d,{...basis,code:f.code,digits,flagMode:'none'});
    expect(r.series[0][0]).toBe(Number(input));expect(r.lineEvidence[0].status,printed+' vs '+input).toBe(inBounds?'within-precision':'different');
    expect(r.counts.numeric).toBe(+!inBounds);expect(r.first?.kind??null).toBe(inBounds?null:'numeric');
  }
})
