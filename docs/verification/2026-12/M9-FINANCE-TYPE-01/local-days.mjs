// Read-only TDX .day samples through the isolated compiled server + production engine.
// Expected board values below are test oracles from the public TDX definition, not terminal captures.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import Fastify from 'fastify';
const [manifestPath,root]=process.argv.slice(2); if(!manifestPath||!root) throw Error('usage: node local-days.mjs <isolated production manifest> <TDX root>');
const run=JSON.parse(await readFile(resolve(manifestPath),'utf8'));
const built=file=>import(pathToFileURL(join(run.serverDir,file)).href);
const {registerApi}=await built('api.js'),{migrateDatabase}=await built('db.js');
const sha=b=>createHash('sha256').update(b).digest('hex');
const db=new DatabaseSync(':memory:'),app=Fastify(); const records=[];
const count=10; // minimum supported API window; check every returned bar.
const examples=[['sh600036',1],['bj920002',2],['sz300750',3],['sh688981',4],['sz000001',1],['sh000001',null],['000001',null]];
try {
 migrateDatabase(db);await registerApi(app,{host:'127.0.0.1',port:0,tdxRoot:resolve(root),databasePath:':memory:'},db);
 const request=async(code,source)=>{const res=await app.inject({method:'POST',url:'/api/formulas/evaluate',payload:{code,source,dialect:'tdx-a-share-v1',timeframe:'1D',limit:count}});assert.equal(res.statusCode,200,res.body);return res.json();};
 for(const [symbol,official] of examples){
   // Existing file routing for ambiguous bare 000001 is Shenzhen, not proof of a Shenzhen identity.
   const fileSymbol=symbol==='000001'?'sz000001':symbol, file=join(root,'vipdoc',fileSymbol.slice(0,2),'lday',fileSymbol+'.day');
   const raw=await readFile(file); assert.ok(raw.length>=32*count && raw.length%32===0);
   const rawDates=[],rawCloses=[];for(let off=raw.length-32*count;off<raw.length;off+=32){const d=String(raw.readUInt32LE(off));rawDates.push(d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6));rawCloses.push(raw.readInt32LE(off+16)/100);}
   const price=await request(symbol,'P:CLOSE;');assert.equal(price.ok,true);assert.deepEqual(price.bars.map(b=>b.date),rawDates);assert.deepEqual(price.outputs[0].data,rawCloses);
   const r=await request(symbol,'TYPEVAL:FINANCE(3); MATCHMAIN:FINANCE(3)=1; MATCHBJ:FINANCE(3)=2; MATCHGEM:FINANCE(3)=3; MATCHSTAR:FINANCE(3)=4;');
   const item=r.dependencies.items.find(i=>i.field==='FINANCE(3)');assert.equal(r.ok,official!==null);
   if(official!==null){assert.equal(item.state,'available');assert.equal(r.dependencies.firstMissing,null);assert.deepEqual(r.outputs.map(o=>o.data),[official,...[1,2,3,4].map(n=>+(n===official))].map(n=>Array(count).fill(n)));}
   else {assert.equal(item.state,'unavailable');assert.equal(r.dependencies.firstMissing,'FINANCE(3)');assert.equal(r.outputs,undefined);}
   assert.equal(sha(await readFile(file)),sha(raw));records.push({input:symbol,file:fileSymbol+'.day',sha256:sha(raw),barsInFile:raw.length/32,datesChecked:rawDates,rawCloses,expected:official,observed:r.outputs?.map(o=>o.data.at(-1))??null,reported:item.state,firstMissing:r.dependencies.firstMissing});
 }
 console.log(JSON.stringify({source:'public TDX and exchange product ranges, applied to real read-only .day inputs; not a V7.71 FINANCE export',database:':memory:',manifestPath:resolve(manifestPath),engineSha256:sha(await readFile(join(run.serverDir,'formulas','engine-bundle','index.mjs'))),records},null,2));
} finally {await app.close();db.close();}
