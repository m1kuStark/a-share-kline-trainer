import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'
import { transformSync } from 'esbuild'
import * as Vue from 'vue'
import { expect, it, vi } from 'vitest'
import * as api from '../../web/src/api'
import * as library from '../../web/src/formulaLibraryChanges'
import * as errorText from '../../web/src/errorText'

// Run the editor's actual SFC setup, Vue lifecycle/watches, API and shared publication.
// Only the transport is delayed and the DOM renderer omitted (Edge covers the rendered panel).
function mountEditor() {
  const filename='FormulaSettings.vue'; const src=readFileSync(new URL('../../web/src/components/'+filename,import.meta.url),'utf8')
  const {descriptor}=parse(src,{filename}); const script=compileScript(descriptor,{id:'dep-race'}).content
  const js=transformSync(script,{loader:'ts',format:'cjs',platform:'node'}).code; const module={exports:{} as any}
  const deps:Record<string,unknown>={vue:Vue,'../api':api,'../formulaLibraryChanges':library,'../errorText':errorText,'./FormulaPlotPreview.vue':{}}
  Function('require','module','exports',js)((id:string)=>{if(!(id in deps))throw Error('unexpected editor dependency '+id);return deps[id]},module,module.exports)
  const renderer=Vue.createRenderer<any,any>({createElement:()=>({}),createText:()=>({}),createComment:()=>({}),insert(){},remove(){},setText(){},setElementText(){},parentNode:()=>null,nextSibling:()=>null,patchProp(){}})
  const app=renderer.createApp({...module.exports.default,render:()=>null});const view=app.mount({})
  return {editor:view.$.setupState as any,close:()=>app.unmount()}
}
it('DATA-RACE discards a late preview when a helper definition is replaced',async()=>{
 const saved={id:8,name:'HLP',source:'X:FROMOPEN;',placement:'sub',enabled:false,builtin:false,dialect:'tdx-a-share-v1',parameters:[],futureFunctions:[],description:'',createdAt:'',updatedAt:''} as api.FormulaView
 const root={...saved,id:9,name:'ROOT',source:'X:"HLP.X#DAY";'};const json=(v:unknown)=>new Response(JSON.stringify(v),{status:200});
 let release!:(v:Response)=>void, fail!:(e:Error)=>void, observed:Record<string,unknown>|null=null;let helper=saved
 vi.stubGlobal('fetch',vi.fn(async (url:string,init?:RequestInit)=>{
   if(url==='/api/formulas')return json({formulas:[helper,root]});if(url==='/api/trainings/active')return json({training:null});
   if(url==='/api/formulas/8'&&init?.method==='PUT'){helper={...helper,...JSON.parse(String(init.body))};return json(helper)}
   if(url==='/api/formulas/evaluate'){observed=JSON.parse(String(init?.body));return new Promise<Response>((resolve,reject)=>{release=resolve;fail=reject})}throw Error('unexpected '+url)
 }));const app=mountEditor();
 try{await vi.waitFor(()=>expect(library.formulaLibrary.value).toContainEqual(root));app.editor.select(root);
   for(const reject of [false,true]){observed=null;const pending=app.editor.runPreview();await vi.waitFor(()=>expect(observed).not.toBeNull());expect.soft(observed).toMatchObject({draftId:9,draftName:'ROOT'});
     await api.updateFormula(8,{source:reject?'X:HIGH;':'X:C;'});expect(library.formulaLibrary.value.find(f=>f.id===8)?.source).toBe(helper.source);
     if(reject)fail(Error('obsolete transport'));else release(json({ok:false,error:{message:'obsolete clock'},warnings:['obsolete warning'],dependencies:{items:[{field:'FROMOPEN'}],firstMissing:'FROMOPEN',complete:true}}));
     await pending;expect.soft(app.editor.dependencies).toBeUndefined();expect.soft(app.editor.previewError).toBe('');expect.soft(app.editor.trialWarnings).toEqual([]);expect(app.editor.busy).toBe(false)
   }
 }finally{app.close();vi.unstubAllGlobals();library.publishFormulaLibrary([])}
})
