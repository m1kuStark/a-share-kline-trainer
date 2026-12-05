// Injected only into the diagnostic's empty Edge context. Never persist IDs, payloads or SQL data.
(() => {
  const events = [], held = new Map(), released = new Set(); let nEnv = 0, nTx = 0, previous = '';
  const log = (stage, info = {}) => events.push({ ms: Math.round(performance.now()*10)/10, stage, ...info });
  const state = () => { const input = document.querySelector('input[aria-label="导入录制"]'); return {
    library: !!document.querySelector('.recording-library-actions'), disabled: input ? input.disabled : null,
    status: document.querySelector('.recording-library-actions [role="status"]')?.textContent?.trim() ?? null,
    replay: document.querySelector('.replay-day')?.textContent?.trim() ?? null,
    phase: document.querySelector('.replay-phase')?.textContent?.trim() ?? null } };
  new MutationObserver(() => { const s=state(),key=JSON.stringify(s); if(key!==previous){previous=key; log('ui',s)} }).observe(document,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['disabled']});
  globalThis.__gap = {events,state,release(i){released.add(i);held.get(i)?.();held.delete(i);log('release',{i})}};
  const fetch0=globalThis.fetch;
  globalThis.fetch=function(input,...rest){
    const path=new URL(typeof input==='string'||input instanceof URL?input:input.url,location.href).pathname;
    if(path!=='/api/env') return Reflect.apply(fetch0,this,[input,...rest]);
    const i=++nEnv;log('env-start',{i});const request=Reflect.apply(fetch0,this,[input,...rest]);
    const record=r=>{log('env-http',{i,status:r.status});return r};
    if(!globalThis.__gapHold){request.then(r=>{record(r);log('env-deliver',{i})},()=>log('env-error',{i}));return request}
    return request.then(async r=>{record(r);if(!released.has(i))await new Promise(resolve=>held.set(i,resolve));log('env-deliver',{i});return r});
  };
  const blobs=new WeakSet(), streams=new WeakMap(), readers=new WeakMap();
  document.addEventListener('change',e=>{const input=e.target;if(input instanceof HTMLInputElement&&input.getAttribute('aria-label')==='导入录制'){
    for(const f of input.files??[])blobs.add(f);log('file-change',{disabled:input.disabled,count:input.files?.length,bytes:input.files?.[0]?.size});}},true);
  function wrap(proto,name,observe){const real=proto[name];proto[name]=function(...args){const res=Reflect.apply(real,this,args);observe(this,args,res);return res}}
  wrap(Blob.prototype,'slice',(b,args,result)=>{if(blobs.has(b))blobs.add(result)});
  wrap(Blob.prototype,'arrayBuffer',(b,args,p)=>{if(blobs.has(b)){log('file-read-start',{bytes:b.size});p.then(buf=>log('file-read-done',{bytes:buf.byteLength}),()=>log('file-read-error'))}});
  wrap(Blob.prototype,'stream',(b,args,result)=>{if(blobs.has(b)){streams.set(result,'source');log('file-stream',{bytes:b.size})}});
  const Native=globalThis.DecompressionStream;
  globalThis.DecompressionStream=new Proxy(Native,{construct(target,args,newTarget){const ds=Reflect.construct(target,args,newTarget);streams.set(ds.readable,'inflate');log('inflate-start');return ds}});
  wrap(ReadableStream.prototype,'getReader',(s,args,r)=>{if(streams.has(s))readers.set(r,streams.get(s))});
  wrap(ReadableStreamDefaultReader.prototype,'read',(r,args,p)=>{const label=readers.get(r);if(label)p.then(x=>{if(x.done)log(label+'-eof');else log(label+'-chunk',{bytes:x.value?.byteLength})},()=>log(label+'-error'))});
  wrap(IDBDatabase.prototype,'transaction',(db,args,tx)=>{if(!db.name.endsWith('.imports'))return;const id=++nTx,stores=[...tx.objectStoreNames];log('idb-start',{id,mode:tx.mode,stores});
    for(const type of ['complete','abort','error'])tx.addEventListener(type,()=>log('idb-'+type,{id,mode:tx.mode,stores}),{once:true});});
})();
