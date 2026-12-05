import { it, expect } from 'vitest'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { scanFutureFunctions } from '../../web/src/formula-engine/futureFunctions'
import { evaluateOnBars, validateSource } from '../src/formulas/evaluate.js'
import type { FormulaEngineModule } from '../src/formulas/engine.js'
import { evaluateFormulaChart, toMarketData } from '../../web/src/formulaIndicators'
import type { FormulaView } from '../../web/src/api'
const mod={FormulaEngine, scanFutureFunctions} as unknown as FormulaEngineModule, dialect='tdx-a-share-v1' as const
const rows=[{date:'2025-01-02',open:8,high:10,low:7,close:9,volume:200}]
const make=(id:number,name:string,source:string,enabled=false)=>({id,name,source,enabled,dialect,placement:'sub',parameters:[]} as FormulaView)
const helpers=[make(2,'MIDPROBE','Z:"INNERPROBE.X#DAY";'),make(3,'INNERPROBE',"X:NAMELIKE('B'); G:FINANCE(41);"),make(4,'UNUSED','X:DYNAINFO(6);'),make(5,'MACD','X:INBLOCK(1);')]
const library=Object.fromEntries(helpers.map(f=>[f.name,{source:f.source,dialect:f.dialect}]))
const preview=(source:string,stockContext: Record<string,unknown>|null=null,extra:Record<string,unknown>={})=>evaluateOnBars(mod,{source,bars:toMarketData(rows),dates:rows.map(b=>b.date),limit:1,timeframe:'1D',dialect,stockContext,auxiliaryFormulas:library,...extra})
const record=(r:any)=>{expect(r.dependencies,'dependency report absent').toBeDefined();return r.dependencies as {items:{field:string;state:string;axis:string;source:string;reason:string}[];firstMissing:string|null;complete:boolean}}
it('DATA-GRAPH expands actual helper lines without scanning strings or shadowed names',()=>{
 const src=`HYBLOCK:=3; A:HYBLOCK; {DYBLOCK} DRAWTEXT(1,C,'FROMOPEN'); M:"MACD.DIF#DAY"; X:"MIDPROBE.Z#DAY"; Y:"INNERPROBE.X#DAY";`
 expect(validateSource(mod,src)).not.toHaveProperty('dependencies'); const r=record(preview(src)); expect(r.complete).toBe(true); expect(r.items.map(i=>i.field).sort()).toEqual(['FINANCE(41)','NAMELIKE']); expect(r.firstMissing).toBe('NAMELIKE');
 const loop=record(preview('X:"LOOP.X#DAY";',null,{auxiliaryFormulas:{LOOP:'X:"LOOP.X#DAY"; Y:GNBLOCK;'}}));expect(loop.complete).toBe(false);expect(loop.firstMissing).toBe(null)
 const two=record(preview('A:"IDX.X#DAY"; B:"IDX.X#WEEK";', {code:'600519',name:'A',industry:null,industryIndexBars:toMarketData(rows)},{auxiliaryFormulas:{IDX:'X:HY_INDEXC;'}}));expect(two.items.map(i=>[i.axis,i.state]).sort()).toEqual([['1D','available'],['1W','unavailable']]);expect(two.firstMissing).toBe('HY_INDEXC')
})
it('DATA-FIRST attributes only the actual runtime blocker including a resolved finance argument',()=>{
 const s='P0:=41; A:FINANCE(P0); B:FROMOPEN;';const r=record(preview(s));expect(r.items.map(i=>i.field)).toContain('FINANCE(表达式)');expect(r.firstMissing).toBe('FINANCE(41)');
 const clock=record(preview('A:IF(0,FROMOPEN,1); B:DYNAINFO(5);'));expect(clock.firstMissing).toBe('FROMOPEN');expect(clock.items.map(i=>i.field)).toContain('DYNAINFO');
 const unsupported=record(preview('X:ZTPRICE(C,0.1); DRAWTEXT_FIX(1,0,0,0,\'TEST\');'));expect(unsupported.firstMissing).toBe('ZTPRICE');expect(unsupported.items.find(i=>i.field==='DRAWTEXT_FIX')?.state).toBe('unsupported');
 for(const bad of ['X:UNKNOWN_FN(1); B:FROMOPEN;','X:NAMELIKE(1); B:FROMOPEN;']) expect(record(preview(bad)).firstMissing).toBe(null)
})
it('DATA-TIME separates observed identity from undated membership across A and B',()=>{
 const a={code:'600519',name:'A',industry:{name:'TODAY_ONLY'}}, b={...a,name:'B'};const src="X:NAMELIKE('B');";const values=(r:any)=>r.outputs?.[0]?.data;
 expect(values(preview(src,a,{contextMode:'training'}))).toEqual([0]);expect(values(preview(src,b,{contextMode:'training'}))).toEqual([1]);expect(record(preview(src,b,{contextMode:'training'})).items[0].state).toBe('available');
 // GET /context may expose a display fallback. It is not a security name for calculation.
 const display={...b,name:b.code};const byName="X:NAMELIKE('60');";
 expect.soft(record(preview(byName,display,{contextMode:'training'}))).toMatchObject({firstMissing:'NAMELIKE',items:[{state:'unavailable'}]});
 const mounted=evaluateFormulaChart({bars:rows,timeframe:'1D',formulas:[make(15,'DISPLAY',byName,true)],contextMode:'training',stockContext:display});
 expect.soft(record(mounted[0]).firstMissing).toBe('NAMELIKE');
 const sector="S:=HYBLOCK; X:1;"; const historic=preview(sector,b,{contextMode:'training'});expect(historic.ok).toBe(false);expect(record(historic).items[0]).toMatchObject({field:'HYBLOCK',state:'unavailable',reason:expect.stringMatching(/历史|生效/)});
 const allowed=preview(sector,b,{contextMode:'standalone'});expect(allowed.ok).toBe(true); const current=record(allowed);expect(current.firstMissing).toBe(null);expect(current.items[0].source).toMatch(/目录|上下文/);
 for(const mode of ['masked','replay']) {const r=record(preview(src,b,{contextMode:mode}));expect(r.firstMissing).toBe('NAMELIKE');expect(r.items[0]).toMatchObject({state:'unavailable',reason:expect.stringMatching(mode==='replay'?/录像|回放/:/盲训|遮蔽/)});expect(JSON.stringify(r)).not.toMatch(/600519|TODAY_ONLY/)}
})
it('DATA-PATH shares preview chart and replay results without poisoning a sibling',()=>{
 const src='X:"MIDPROBE.Z#DAY"; Y:FROMOPEN;'; const stock={code:'600519',name:'B',industry:null};const run=(mode:'training'|'replay')=>evaluateFormulaChart({bars:rows,timeframe:'1D',formulas:[make(1,'ROOT',src,true),...helpers,make(6,'OTHER','V:C;',true)],stockContext:stock,contextMode:mode});
 for(const mode of ['training','replay'] as const){const [root,sibling]=run(mode);const r=record(root);expect(r).toEqual(record(preview(src,stock,{contextMode:mode})));expect(r.firstMissing).toBe(mode==='training'?'FINANCE(41)':'NAMELIKE');expect(sibling.error).toBeNull();expect(sibling.lines[0].points[0].value).toBe(9)}
})

it('DATA-ROUTE does not invent an auxiliary route for refused or undeclared provider lines',()=>{
 const aux={MACD:'EXTRA:FINANCE(41);',HLP:'X:FROMOPEN;'};const source='X:"MACD.EXTRA#DAY";';
 const refused=preview(source,null,{auxiliaryFormulas:aux});expect(refused).toMatchObject({ok:false,error:{message:expect.stringMatching(/没有输出线/)} });
 expect.soft(record(refused)).toMatchObject({complete:true,firstMissing:null,items:[]});
 const e=new FormulaEngine(), data=toMarketData(rows), helper='X:"HLP.X#DAY";';const custom={getLine:()=>[42]};
 const opt={dialect,auxiliaryFormulas:aux,builtinIndicators:custom};expect(e.evaluate(helper,data,opt).outputs[0].data).toEqual([42]);
 expect.soft(e.inspectDependencies(helper,opt)).toMatchObject({complete:false,items:[]});
 expect.soft(e.inspectDependencies(helper,{...opt,builtinIndicators:{...custom,ownsLine:()=>true}})).toMatchObject({complete:true,items:[]});
 // On a legacy weekly axis, a catalog rejection cannot become the same-named TDX helper's axis error.
 const weekly={seriesTimeframe:'1W' as const,auxiliaryFormulas:{MACD:{source:aux.MACD,dialect}}};
 expect.soft(()=>e.evaluate(source,data,weekly)).toThrow(/内置指标.*没有输出线/);
 expect.soft(e.inspectDependencies(helper,{...opt,builtinIndicators:{getLine:()=>undefined,routeLine:()=> 'defer'}})).toMatchObject({complete:true,items:[{field:'FROMOPEN'}]});
 // Returning false is not a promised deferral: a custom callable can implement a different signature.
 const opaqueCall={getLine:()=>undefined,callLine:()=>[18],ownsLine:()=>false};
 expect(e.evaluate('X:MACD.EXTRA(5);',data,{builtinIndicators:opaqueCall}).outputs[0].data).toEqual([18]);
 for(const [route,line] of [['owned',undefined],['rejected',undefined],['defer',[1]]] as const) {
   expect.soft(()=>e.evaluate(helper,data,{...opt,builtinIndicators:{routeLine:()=>route,getLine:()=>line ? [...line]:undefined},auxiliaryFormulas:{HLP:'X:42;'}})).toThrow(/提供器/);
 }
 expect(record(preview(helper,null,{auxiliaryFormulas:aux}))).toMatchObject({complete:true,firstMissing:'FROMOPEN',items:[{field:'FROMOPEN'}]});
})
it('DATA-VALUE distinguishes an unusable argument and an unobserved dated index field',()=>{
 for(const src of ['X:FINANCE(REF(C,1));','X:MACD.DIF(FROMOPEN,26,9);']){
   const res=preview(src);expect(res.ok).toBe(false);expect.soft(record(res).firstMissing,src).toBeNull();if(!res.ok)expect.soft(res.error.message).toMatch(/固定|编号|有限/)
 }
 expect(record(preview('P0:=41; X:FINANCE(P0);')).firstMissing).toBe('FINANCE(41)');
 const [current]=toMarketData(rows), other={...current,timestamp:current.timestamp-86400000,amount:18};
 for(const [list,state,value] of [[[other],'unavailable',null],[[other,current],'unavailable',null],[[other,{...current,amount:0}],'available',0]] as const){
  const res=preview('X:HY_INDEXA;',{code:'600000',name:'A',industry:null,industryIndexBars:list});expect(res).toMatchObject({ok:true,outputs:[{data:[value]}]});expect.soft(record(res)).toMatchObject({firstMissing:null,items:[{field:'HY_INDEXA',state}]})
 }
})

import Fastify from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { mkdir,mkdtemp,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrateDatabase } from '../src/db.js'
import { registerFormulaRoutes } from '../src/formulas/api.js'
it('DATA-HTTP uses the draft root and does not promote a code placeholder to a known name',async()=>{
 const root=await mkdtemp(join(tmpdir(),'m9-dep-api-')), db=new DatabaseSync(':memory:'), app=Fastify(), code='600000';
 try{const dir=join(root,'vipdoc','sh','lday');await mkdir(dir,{recursive:true});const bytes=Buffer.alloc(32);bytes.writeInt32LE(20250102);for(const offset of [4,8,12,16])bytes.writeInt32LE(900,offset);await writeFile(join(dir,`sh${code}.day`),bytes);
 migrateDatabase(db);registerFormulaRoutes(app,{host:'127.0.0.1',port:0,databasePath:':memory:',tdxRoot:root},db,{engine:async()=>mod});
 const post=(url:string,payload:Record<string,unknown>)=>app.inject({method:'POST',url:'/api/formulas'+url,payload});
 const evalReq=(body:Record<string,unknown>)=>post('/evaluate',{code,...body});const run=async(source:string,extras:Record<string,unknown>={})=>{const r=await evalReq({source,dialect,...extras});expect(r.statusCode,r.body).toBe(200);return r.json()};
 for(const name of [null,code,'浦发银行']){if(name!==null)db.prepare("INSERT OR REPLACE INTO stocks(code,market,name,type,bars,mtime,last_date) VALUES (?,'sh',?,'stock',1,0,'2025-01-02')").run(code,name);
  const res=await run("X:NAMELIKE('60');",{contextMode:'provided',stockContext:{name:'60伪造'}});expect.soft(res).toMatchObject(name==='浦发银行'?{ok:true,outputs:[{data:[0]}],dependencies:{items:[{state:'available'}]}}:{ok:false,dependencies:{firstMissing:'NAMELIKE',items:[{state:'unavailable'}]}});
  expect(await run("X:CODELIKE('60');")).toMatchObject({ok:true,outputs:[{data:[1]}]});}
 const create=await post('',{name:'SELF',source:'X:C;',placement:'sub',enabled:true,dialect});expect(create.statusCode,create.body).toBe(201);const id=create.json().id;
 const source='X:"SELF.X#DAY";'; const chart=evaluateFormulaChart({bars:rows,timeframe:'1D',formulas:[make(id,'SELF',source,true)]})[0];expect(chart.error).toMatch(/环/);
 expect.soft(await run(source,{draftId:id,draftName:'self'})).toMatchObject({ok:false,error:{message:expect.stringMatching(/环/)},dependencies:chart.dependencies});
 expect.soft(await run('X:"RENAMED.X#DAY";',{draftId:id,draftName:'RENAMED'})).toMatchObject({ok:false,error:{message:expect.stringMatching(/环/)}});
 expect.soft(await run(source,{draftId:id,draftName:'RENAMED'})).toMatchObject({ok:false,error:{message:expect.stringMatching(/未注册/)}});
 expect.soft(await run('X:"NEWFORM.X#DAY";',{draftName:'NEWFORM'})).toMatchObject({ok:false,error:{message:expect.stringMatching(/环/)}});
 expect.soft((await evalReq({source:'X:C;',draftName:'SELF'})).statusCode).toBe(409);
 expect.soft((await evalReq({source:'X:C;',draftId:id+500,draftName:'GONE'})).statusCode).toBe(404);
 expect.soft((await evalReq({formulaId:id,draftName:'SELF'})).statusCode).toBe(400);
 expect((await app.inject('/api/formulas/'+id)).json()).toMatchObject({name:'SELF',source:'X:C;',enabled:true});
 }finally{await app.close();db.close();await rm(root,{recursive:true,force:true})}
})
it('DATA-CODE never promotes a varying financial identifier to a window constant',()=>{
 const ctx={code:'600000',name:'A',industry:null};for(const closes of [[3],[3,41],[41,3],[3,3]])for(const arg of ['C','REF(C,1)','IF(C,3,3)']){
  const input=closes.map((close,i)=>({...rows[0],close,date:`2025-01-0${i+2}`})),source=`X:FINANCE(${arg});`;
  for(const d of ['trainer-legacy','tdx-a-share-v1'] as const){const res=preview(source,ctx,{dialect:d,bars:toMarketData(input),dates:input.map(b=>b.date),limit:closes.length});const chart=evaluateFormulaChart({bars:input,timeframe:'1D',stockContext:ctx,formulas:[{...make(1,'CHECK',source,true),dialect:d}]})[0];
   expect.soft(res).toMatchObject({ok:false,error:{message:expect.stringMatching(/固定/)},dependencies:{firstMissing:null}});expect.soft(chart.error).toMatch(/固定/);expect.soft(chart.dependencies?.firstMissing).toBeNull();}
 }
 expect(preview('N0:=IF(1,3,4); X:FINANCE(N0);',ctx)).toMatchObject({ok:true,outputs:[{data:[1]}]});expect(record(preview('N0:=41; X:FINANCE(N0);')).firstMissing).toBe('FINANCE(41)')
})
it('DATA-ARITY rejects malformed clock calls without a data blocker',()=>{
 for(const src of ['X:FROMOPEN(1);','X:FROMOPEN(FROMOPEN);'])expect(preview(src)).toMatchObject({ok:false,error:{message:expect.stringMatching(/0 个参数|0 arguments/)},dependencies:{firstMissing:null}});
 for(const src of ['X:FROMOPEN;','X:FROMOPEN();'])expect(record(preview(src)).firstMissing).toBe('FROMOPEN');
})
it('DATA-BARE follows provider fallback for unshadowed bare aliases on the right axis',()=>{
 const e=new FormulaEngine(), b=toMarketData(rows), provider={getLine:()=>undefined,routeLine:()=> 'defer' as const};
 for(const alias of ['DIF','DEA','MACD']){
  const opt={builtinIndicators:provider,auxiliaryFormulas:{MACD:{source:`${alias}:FROMOPEN;`,dialect}}}, src=`X:${alias};`;let error:unknown;try{e.evaluate(src,b,opt)}catch(e){error=e}
  expect.soft(e.inspectDependencies(src,opt,error)).toMatchObject({complete:true,items:[{origin:'helper',field:'FROMOPEN'}],firstMissing:'FROMOPEN'});
  const safe=`${alias}:=3; X:${alias};`;expect(e.evaluate(safe,b,opt).outputs[0].data).toEqual([3]);expect(e.inspectDependencies(safe,opt)).toMatchObject({items:[],complete:true});
 }
 const opts={seriesTimeframe:'1W' as const,builtinIndicators:provider,auxiliaryFormulas:{MACD:{source:'DIF:PERIOD;',dialect},WRAP:'V:DIF;'}};
 expect.soft(()=>e.evaluate('R:"WRAP.V#DAY";',b,opts)).toThrow(/已聚合.*#DAY/);
 expect(e.evaluate('R:"WRAP.V#WEEK";',b,opts).outputs[0].data).toEqual([6]);
 expect(e.evaluate('R:"WRAP.V#DAY";',b,{...opts,auxiliaryFormulas:{...opts.auxiliaryFormulas,WRAP:'DIF:=3; V:DIF;'}}).outputs[0].data).toEqual([3]);
 expect(e.inspectDependencies('X:DIF;',{builtinIndicators:{getLine:()=>[4]},auxiliaryFormulas:opts.auxiliaryFormulas})).toMatchObject({complete:false,items:[]});
})
it('DATA-NOCALL bypasses callable claims on a getLine-only provider',()=>{
 const e=new FormulaEngine(), b=toMarketData([2,4,6].map((close,i)=>({...rows[0],close,date:`2025-01-0${i+2}`})));
 const custom={getLine:()=>undefined,routeLine:(_:string,__:string,called:boolean)=>called?'rejected' as const:'defer' as const,validateCall(){throw Error('plugin cannot validate non-existent callLine')}};
 const src='X:MACD.DIF(2,3,2);';expect(e.evaluate(src,b,{builtinIndicators:custom}).outputs[0].data).toEqual([NaN,NaN,1]);expect(e.inspectDependencies(src,{builtinIndicators:custom})).toMatchObject({complete:true,items:[]});
})
it('DATA-BIND-SCOPE never expands a helper used only inside a fixed argument',()=>{
 const leaf={source:'X:FROMOPEN;',dialect}, root='R:WRAP.V#DAY;', b=toMarketData(rows);
 const both=(src:string,tf:'1D'|'1W',useLeaf:boolean,hd:'tdx-a-share-v1'|'trainer-legacy'='trainer-legacy')=>{
   const lib={WRAP:{source:src,dialect:hd},...(useLeaf?{HLP:leaf}:{})};const p=preview(root,null,{dialect:'trainer-legacy',timeframe:tf,bars:b,auxiliaryFormulas:lib});
   const chart=evaluateFormulaChart({bars:rows,timeframe:tf,formulas:[{...make(1,'ROOT',root,true),dialect:'trainer-legacy'},{...make(2,'WRAP',src),dialect:hd},...(useLeaf?[make(3,'HLP',leaf.source)]:[])]})[0];
   expect(chart.dependencies).toEqual(p.dependencies);return {preview:p,chart};
 };
 for(const has of [false,true])for(const tf of ['1D','1W'] as const)for(const src of ['V:FINANCE(HLP.X());','V:MACD.DIF(HLP.X(),26,9);']){
   const {preview:p,chart}=both(src,tf,has); expect.soft(chart.error).toMatch(/固定/);expect.soft(p).toMatchObject({ok:false,error:{message:expect.stringMatching(/固定/)},dependencies:{firstMissing:null,complete:true}});
   expect.soft(record(p).items.filter(i=>i.field==='FROMOPEN')).toEqual([]);
 }
 for(const src of ['V:EMA(C,HLP.X());','V:FROMOPEN(HLP.X());']){
   const {preview:p}=both(src,'1D',true,'tdx-a-share-v1');expect.soft(record(p).items.filter(i=>i.field==='FROMOPEN' && (i as any).origin==='helper').length).toBe(src.startsWith('V:FROMOPEN')?1:0);
   expect.soft(record(p).firstMissing).toBeNull();
 }
 const executed=both('N0:=HLP.X(); V:FINANCE(N0);','1D',true).preview;expect(record(executed)).toMatchObject({firstMissing:'FROMOPEN',items:expect.arrayContaining([expect.objectContaining({field:'FROMOPEN',origin:'helper'})])});
 expect(both('N0:=HLP.X(); V:FINANCE(N0);','1W',true).chart.error).toMatch(/已聚合.*#DAY/);
})

it('DATA-FIXED-DRAW keeps display-only fixed text from blocking numeric preview',()=>{
 const source="DRAWTEXT(C>0,C,CON2STR(C,2)); DRAWTEXT_FIX(1,0,0,0,'FIX'); DRAWNUMBER_FIX(1,0,0,0,9); X:C;";
 const res=preview(source);expect(res).toMatchObject({ok:true,outputs:[{data:[9]}]});
 const numeric=preview('DRAWTEXT(C>0,C,CON2STR(C,2)); X:C;');expect(numeric.ok).toBe(true);
 expect(preview('DRAWNUMBER_FIX(1,0,0,0,9); X:C;')).toMatchObject({ok:true,outputs:[{data:[9]}]});
 for(const src of ['DRAWTEXT_FIX(1,0,0,0);','DRAWNUMBER_FIX(1,0,0);'])expect(preview(src)).toMatchObject({ok:false,error:{message:expect.stringMatching(/arguments|参数/)}});
})
it('DATA-VAR2STR-UNIMPLEMENTED reports the per-bar string sequence instead of faking the last value',()=>{
 const source="DRAWTEXT(C>0,C,VAR2STR(C,2)); X:C;";
 const strict=preview(source);expect(strict.ok).toBe(false);if(strict.ok)return;
 expect(record(strict).firstMissing).toBe('VAR2STR');
 const compatible=preview(source,null,{contextMode:'standalone'});expect(compatible.ok).toBe(true);if(!compatible.ok)return;
 expect(compatible.outputs.map(line=>line.name)).toEqual(['X']);
 expect(compatible.warnings.some(warning=>warning.includes('VAR2STR'))).toBe(true);
})
it('DATA-TDX-BUILTINS covers TR, external index symbols and breadth-only fields',()=>{
 const tr=preview('X:TR; A:C;');expect(tr).toMatchObject({ok:true,outputs:[{name:'X',data:[3]},{name:'A',data:[9]}]});
 const external=preview('P:"999999$CLOSE"; A:C;');expect(external.ok).toBe(false);expect(record(external).firstMissing).toBe('999999$CLOSE');
 const breadth=preview('X:HY_INDEXADV; A:C;',null,{contextMode:'standalone'});expect(breadth.ok).toBe(true);
 expect(breadth.outputs.map(line=>line.name)).toEqual(['A']);
 expect(breadth.warnings.some(warning=>warning.includes('HY_INDEXADV'))).toBe(true);
})

it('DATA-PREVIEW-COMPAT skips only unavailable statements in independent preview',()=>{
  const source="Z:STRCAT(DYBLOCK,''); A:C; B:MA(C,2);";
  const strict=preview(source);expect(strict.ok).toBe(false);if(strict.ok)return;
  expect(record(strict).firstMissing).toBe('DYBLOCK');
  const compatible=preview(source,null,{contextMode:'standalone'});expect(compatible.ok).toBe(true);if(!compatible.ok)return;
  expect(compatible.outputs.map(line=>line.name)).toEqual(['A','B']);
  expect(compatible.outputs.map(line=>line.data)).toEqual([[9],[null]]);
  expect(compatible.warnings.some(warning=>warning.includes('兼容预览')&&warning.includes('DYBLOCK'))).toBe(true);
  expect(preview(source,null,{contextMode:'training'}).ok).toBe(false);
  // Compatibility never hides malformed formulas or reference cycles.
  expect(preview('Z:FROMOPEN(1); A:C;',null,{contextMode:'standalone'}).ok).toBe(false);
  // Downstream uses of a skipped definition are skipped too, but an undeclared name stays fatal.
  const cascading=preview("Z:STRCAT(DYBLOCK,''); B:MA(Z,2); A:C;",null,{contextMode:'standalone'});
  expect(cascading.ok).toBe(true);
  expect(cascading.outputs.map(line=>line.name)).toEqual(['A']);
  expect(cascading.warnings.some(warning=>warning.includes('Z')&&warning.includes('已跳过'))).toBe(true);
  expect(preview('Z:MA(TYPO_NAME,2); A:C;',null,{contextMode:'standalone'}).ok).toBe(false);
})
