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
 expect(validateSource(mod,src)).not.toHaveProperty('dependencies'); const g=preview(src); const r=record(g); expect(r.complete).toBe(true); expect(r.items.map(i=>i.field).sort()).toEqual(['FINANCE(41)','NAMELIKE']);
 // V14-FORMULA-CTX-01：取不到数据与缺上下文改为按行留空：求值成功 → 没有首缺；受影响的行整段留空，其余语句照常出值。
 expect((g as any).ok).toBe(true); expect(r.firstMissing).toBe(null);
 const gouts=(g as any).outputs as any[]; const gline=(n:string)=>gouts.find(o=>o.name===n)?.data;
 expect(gline('A')).toEqual([3]); expect(gline('X')).toEqual([null]); expect(gline('Y')).toEqual([null]);
 expect((g as any).unsupported.some((u:any)=>u.kind==='runtime'&&/上下文/.test(u.reason))).toBe(true);
 const loop=record(preview('X:"LOOP.X#DAY";',null,{auxiliaryFormulas:{LOOP:'X:"LOOP.X#DAY"; Y:GNBLOCK;'}}));expect(loop.complete).toBe(false);expect(loop.firstMissing).toBe(null)
 const twoRes=preview('A:"IDX.X#DAY"; B:"IDX.X#WEEK";', {code:'600519',name:'A',industry:null,industryIndexBars:toMarketData(rows)},{auxiliaryFormulas:{IDX:'X:HY_INDEXC;'}});const two=record(twoRes);expect(two.items.map(i=>[i.axis,i.state]).sort()).toEqual([['1D','available'],['1W','unavailable']]);
 // V14-FORMULA-CTX-01：行业指数用在周线轴属用法错（FormulaUsageError）→ 仍整条报错，不得按行留空；它不是数据缺项 → 没有首缺。
 expect((twoRes as any).ok).toBe(false);expect((twoRes as any).error.message).toMatch(/行业指数仅支持日线/);expect(two.firstMissing).toBe(null)
})
it('DATA-FIRST attributes only the actual runtime blocker including a resolved finance argument',()=>{
 const s='P0:=41; A:FINANCE(P0); B:FROMOPEN;';const res=preview(s);const r=record(res);expect(r.items.map(i=>i.field)).toContain('FINANCE(表达式)');
 // V14-FORMULA-CTX-01：FINANCE(41) 本机取不到、FROMOPEN 是 pending 能力 → 两者都按行留空，求值成功 → 没有首缺。
 expect(r.firstMissing).toBe(null);expect((res as any).warnings.join('；')).toMatch(/FINANCE\(41\) 不支持/);
 expect((res as any).outputs.map((o:any)=>[o.name,o.data])).toEqual([['A',[null]],['B',[null]]]);
 expect((res as any).unsupported.some((u:any)=>u.kind==='runtime'&&/FROMOPEN/.test(u.reason))).toBe(true);
 const clock=record(preview('A:IF(0,FROMOPEN,1); B:DYNAINFO(5);'));expect(clock.firstMissing).toBe(null);expect(clock.items.map(i=>i.field)).toContain('DYNAINFO');
 // V14-FORMULA-06：ZTPRICE/DTPRICE 已由引擎派发，不再是 pending 的 unsupported 缺项，也不占 firstMissing。
 const unsupported=record(preview('X:ZTPRICE(C,0.1); Y:DTPRICE(C,0.1); DRAWTEXT_FIX(1,0,0,0,\'TEST\');'));expect(unsupported.firstMissing).toBe(null);
 expect(unsupported.items.map(i=>i.field)).not.toContain('ZTPRICE');expect(unsupported.items.map(i=>i.field)).not.toContain('DTPRICE');
 // V14-FORMULA-04：DRAWTEXT_FIX 已由引擎派发，不再是依赖报告里的 unsupported 绘图缺项，也不占 firstMissing。
 expect(unsupported.items.map(i=>i.field)).not.toContain('DRAWTEXT_FIX');expect(unsupported.items.find(i=>i.field==='DRAWTEXT_FIX')).toBeUndefined();
 for(const bad of ['X:UNKNOWN_FN(1); B:FROMOPEN;','X:NAMELIKE(1); B:FROMOPEN;']) expect(record(preview(bad)).firstMissing).toBe(null)
})
it('DATA-TIME separates observed identity from undated membership across A and B',()=>{
 const a={code:'600519',name:'A',industry:{name:'TODAY_ONLY'}}, b={...a,name:'B'};const src="X:NAMELIKE('B');";const values=(r:any)=>r.outputs?.[0]?.data;
 expect(values(preview(src,a,{contextMode:'training'}))).toEqual([0]);expect(values(preview(src,b,{contextMode:'training'}))).toEqual([1]);expect(record(preview(src,b,{contextMode:'training'})).items[0].state).toBe('available');
 // GET /context may expose a display fallback. It is not a security name for calculation.
 const display={...b,name:b.code};const byName="X:NAMELIKE('60');";
 const byNameRes=preview(byName,display,{contextMode:'training'});
 // V14-FORMULA-CTX-01：身份字段为空改为按行留空：不再整条失败，但不得把代码占位当名称（必须留空，不得出 0/1）。
 expect.soft(record(byNameRes)).toMatchObject({firstMissing:null,items:[{state:'unavailable'}]});
 expect.soft((byNameRes as any).outputs[0].data).toEqual([null]);
 const mounted=evaluateFormulaChart({bars:rows,timeframe:'1D',formulas:[make(15,'DISPLAY',byName,true)],contextMode:'training',stockContext:display});
 expect.soft(record(mounted[0]).firstMissing).toBe(null);
 expect.soft(mounted[0].error).toBeNull();
 expect.soft(mounted[0].lines[0].points.map(p=>p.value)).toEqual([null]);
 const sector="S:=HYBLOCK; X:1;"; const historic=preview(sector,b,{contextMode:'training'});
 // V14-FORMULA-CTX-01：训练推进日不得用现势目录补算历史归属 → 该行留空，其余语句照常出值。
 expect(historic.ok).toBe(true);expect(record(historic).items[0]).toMatchObject({field:'HYBLOCK',state:'unavailable',reason:expect.stringMatching(/历史|生效/)});
 expect((historic as any).outputs.map((o:any)=>[o.name,o.data])).toEqual([['X',[1]]]);
 expect((historic as any).unsupported.some((u:any)=>u.kind==='runtime'&&/HYBLOCK/.test(u.reason))).toBe(true);
 expect(JSON.stringify(historic)).not.toMatch(/TODAY_ONLY/);
 const allowed=preview(sector,b,{contextMode:'standalone'});expect(allowed.ok).toBe(true); const current=record(allowed);expect(current.firstMissing).toBe(null);expect(current.items[0].source).toMatch(/目录|上下文/);
 for(const mode of ['masked','replay']) {const res=preview(src,b,{contextMode:mode});const r=record(res);expect(r.firstMissing).toBe(null);expect(r.items[0]).toMatchObject({state:'unavailable',reason:expect.stringMatching(mode==='replay'?/录像|回放/:/盲训|遮蔽/)});expect(JSON.stringify(r)).not.toMatch(/600519|TODAY_ONLY/);expect(JSON.stringify(res)).not.toMatch(/600519|TODAY_ONLY/);expect((res as any).outputs[0].data).toEqual([null])}
})
it('DATA-PATH shares preview chart and replay results without poisoning a sibling',()=>{
 const src='X:"MIDPROBE.Z#DAY"; Y:FROMOPEN;'; const stock={code:'600519',name:'B',industry:null};const run=(mode:'training'|'replay')=>evaluateFormulaChart({bars:rows,timeframe:'1D',formulas:[make(1,'ROOT',src,true),...helpers,make(6,'OTHER','V:C;',true)],stockContext:stock,contextMode:mode});
 for(const mode of ['training','replay'] as const){const [root,sibling]=run(mode);const r=record(root);expect(r).toEqual(record(preview(src,stock,{contextMode:mode})));// V14-FORMULA-CTX-01：训练下 FINANCE(41)/FROMOPEN、回放下 NAMELIKE 都按行留空 → 求值成功，没有首缺。
 expect(r.firstMissing).toBe(null);expect(root.error).toBeNull();expect(root.lines.map(l=>l.name)).toEqual(['X','Y']);expect(root.lines[1].points.map(p=>p.value)).toEqual([null]);expect(root.lines[0].points.map(p=>p.value)).toEqual(mode==='training'?[1]:[null]);expect(sibling.error).toBeNull();expect(sibling.lines[0].points[0].value).toBe(9)}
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
 // V14-FORMULA-CTX-01：FROMOPEN 属 pending 能力 → 按行留空，求值成功 → 没有首缺；依赖报告仍如实列出该缺项。
 const helperRes=preview(helper,null,{auxiliaryFormulas:aux});
 expect(record(helperRes)).toMatchObject({complete:true,firstMissing:null,items:[{field:'FROMOPEN'}]});
 expect((helperRes as any).ok).toBe(true);
 expect((helperRes as any).outputs.map((o:any)=>[o.name,o.data])).toEqual([['X',[null]]]);
 expect((helperRes as any).unsupported.some((u:any)=>u.kind==='runtime'&&/FROMOPEN/.test(u.reason))).toBe(true);
})
it('DATA-VALUE distinguishes an unusable argument and an unobserved dated index field',()=>{
 // V14-FORMULA-10：FINANCE 的编号不是固定数字 → 按行提示并留空，不再整体报错。
 const dynamic=preview('X:FINANCE(REF(C,1));');expect(dynamic.ok).toBe(true);expect((dynamic as any).outputs[0].data).toEqual([null]);expect((dynamic as any).warnings.join('；')).toMatch(/FINANCE\(表达式\) 不支持/)
 // FROMOPEN 仍按既有口径报错（它不是专有数据名单里的项）。
 const blocked=preview('X:MACD.DIF(FROMOPEN,26,9);');expect(blocked.ok).toBe(false);expect.soft(record(blocked).firstMissing).toBeNull();if(!blocked.ok)expect.soft(blocked.error.message).toMatch(/固定|编号|有限/)
 const resolved=preview('P0:=41; X:FINANCE(P0);');expect(resolved.ok).toBe(true);expect(record(resolved).firstMissing).toBeNull();expect((resolved as any).warnings.join('；')).toMatch(/FINANCE\(41\) 不支持/);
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
  const res=await run("X:NAMELIKE('60');",{contextMode:'provided',stockContext:{name:'60伪造'}});
  // V14-FORMULA-CTX-01：名称取不到（只剩代码占位）→ 按行留空：不再整条失败，但不得出 0/1 把代码占位当名称。
  expect.soft(res).toMatchObject(name==='浦发银行'?{ok:true,outputs:[{data:[0]}],dependencies:{items:[{state:'available'}]}}:{ok:true,outputs:[{data:[null]}],dependencies:{firstMissing:null,items:[{state:'unavailable'}]}});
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
   // V14-FORMULA-10：编号不是固定数字 → 整行留空并按行提示；仍不得把逐根变化的编号提升成窗口常数。
   expect.soft(res).toMatchObject({ok:true});expect.soft((res as any).outputs[0].data,d).toEqual(closes.map(()=>null));expect.soft((res as any).warnings.join('；'),d).toMatch(/FINANCE\(表达式\) 不支持/)
   expect.soft(chart.error,d).toBeNull();expect.soft(chart.lines[0].points.map(p=>p.value),d).toEqual(closes.map(()=>null));expect.soft(chart.dependencies?.firstMissing,d).toBeNull();}
 }
 expect(preview('N0:=IF(1,3,4); X:FINANCE(N0);',ctx)).toMatchObject({ok:true,outputs:[{data:[1]}]})
 const resolvedId=preview('N0:=41; X:FINANCE(N0);');expect(resolvedId.ok).toBe(true);expect(record(resolvedId).firstMissing).toBeNull();expect((resolvedId as any).warnings.join('；')).toMatch(/FINANCE\(41\) 不支持/)
})
it('DATA-ARITY rejects malformed clock calls without a data blocker',()=>{
 for(const src of ['X:FROMOPEN(1);','X:FROMOPEN(FROMOPEN);'])expect(preview(src)).toMatchObject({ok:false,error:{message:expect.stringMatching(/0 个参数|0 arguments/)},dependencies:{firstMissing:null}});
 // V14-FORMULA-CTX-01：pending 能力（FROMOPEN）可留空 → 求值成功，没有首缺；该行整段留空并按行说明。
 for(const src of ['X:FROMOPEN;','X:FROMOPEN();']){const res=preview(src);expect(record(res).firstMissing).toBe(null);expect((res as any).ok).toBe(true);expect((res as any).outputs.map((o:any)=>[o.name,o.data])).toEqual([['X',[null]]]);expect((res as any).unsupported.some((u:any)=>u.kind==='runtime'&&/FROMOPEN/.test(u.reason))).toBe(true)}
})
it('DATA-BARE follows provider fallback for unshadowed bare aliases on the right axis',()=>{
 const e=new FormulaEngine(), b=toMarketData(rows), provider={getLine:()=>undefined,routeLine:()=> 'defer' as const};
 for(const alias of ['DIF','DEA','MACD']){
  const opt={builtinIndicators:provider,auxiliaryFormulas:{MACD:{source:`${alias}:FROMOPEN;`,dialect}}}, src=`X:${alias};`;let error:unknown;let lines:any;try{lines=e.evaluate(src,b,opt).outputs}catch(e){error=e}
  // V14-FORMULA-CTX-01：辅助式里的 FROMOPEN 按行留空 → 不再整条报错；依赖报告仍如实列出 helper 归属的缺项，但没有首缺。
  expect.soft(error).toBeUndefined();
  expect.soft(e.inspectDependencies(src,opt,error)).toMatchObject({complete:true,items:[{origin:'helper',field:'FROMOPEN'}],firstMissing:null});
  expect.soft(lines.map((o:any)=>[o.name,o.data])).toEqual([['X',[NaN]]]);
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
   const {preview:p,chart}=both(src,tf,has);
   if(src.startsWith('V:FINANCE(')){
     // V14-FORMULA-10：FINANCE 的编号不是固定数值 → 按行提示并留空，不再整体报错；固定实参里的辅助公式仍不被展开。
     expect.soft(p.ok,src).toBe(true);expect.soft((p as any).warnings.join('；'),src).toMatch(/FINANCE\(表达式\) 不支持/);expect.soft(chart.error,src).toBeNull();
   } else {
     expect.soft(chart.error).toMatch(/固定/);expect.soft(p).toMatchObject({ok:false,error:{message:expect.stringMatching(/固定/)},dependencies:{firstMissing:null,complete:true}});
   }
   expect.soft(record(p).items.filter(i=>i.field==='FROMOPEN')).toEqual([]);
 }
 for(const src of ['V:EMA(C,HLP.X());','V:FROMOPEN(HLP.X());']){
   const {preview:p}=both(src,'1D',true,'tdx-a-share-v1');expect.soft(record(p).items.filter(i=>i.field==='FROMOPEN' && (i as any).origin==='helper').length).toBe(src.startsWith('V:FROMOPEN')?1:0);
   expect.soft(record(p).firstMissing).toBeNull();
 }
 const executed=both('N0:=HLP.X(); V:FINANCE(N0);','1D',true).preview;
 // V14-FORMULA-CTX-01：FROMOPEN 与 FINANCE(表达式) 都按行留空 → 求值成功，没有首缺；缺项仍如实列出（含 helper 归属）。
 expect(record(executed)).toMatchObject({firstMissing:null,items:expect.arrayContaining([expect.objectContaining({field:'FROMOPEN',origin:'helper'})])});
 expect((executed as any).ok).toBe(true);
 expect(both('N0:=HLP.X(); V:FINANCE(N0);','1W',true).chart.error).toMatch(/已聚合.*#DAY/);
})
