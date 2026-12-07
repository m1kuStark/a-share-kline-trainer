// Run from the candidate worktree: node docs/verification/2026-12/M9-FIGURES-01/corpus.cjs <workspace>
// Original source stays in its own workspace. This is adapter parity, not a TDX-client oracle.
// PRIVACY-REMOVE-01：私有原件目录名、文件名与指纹已脱敏为占位；复现需在本机按原名/原指纹准备原件。
const {readFileSync,readdirSync}=require('node:fs'), {resolve,join}=require('node:path'), {createHash}=require('node:crypto'), assert=require('node:assert/strict');
const root=process.cwd(), corpus=resolve(process.argv[2]||'../../..');require('tsx/cjs');
const {FormulaEngine}=require(join(root,'web/src/formula-engine/FormulaEngine.ts')), {scanFutureFunctions}=require(join(root,'web/src/formula-engine/futureFunctions.ts'));
const {evaluateOnBars}=require(join(root,'server/src/formulas/evaluate.ts')), {evaluateFormulaChart,toMarketData}=require(join(root,'web/src/formulaIndicators.ts'));
const bars=[];
for(let i=0;bars.length<240;i++) {const day=new Date(Date.UTC(2025,0,6+i));if([0,6].includes(day.getUTCDay())) continue;const j=bars.length,close=20+3*Math.sin(j*.15)+.01*j,open=close+.6*Math.cos(j*.17),volume=Math.round((120+55*Math.sin(j*.49))*100);bars.push({date:day.toISOString().slice(0,10),open,close,high:Math.max(open,close)+.4,low:Math.min(open,close)-.4,volume,amount:volume*close});}
// The private manuscript keeps its own file name; locate it by content hash instead of by name.
const privateDocs={'本机公式B.md':'<私有文稿/语料指纹>'};
const locate=(dir,digest)=>{for(const entry of readdirSync(dir,{withFileTypes:true})){if(!entry.isFile())continue;const bytes=readFileSync(join(dir,entry.name));if(createHash('sha256').update(bytes).digest('hex')===digest)return bytes}throw Error(`corpus file not found in ${dir}: sha256 ${digest}`)};
const files=[['main','语料块G主图公式_单行粘贴版.txt'],['sub','<私有子目录>/语料块H副图_单行粘贴版.txt'],['main','本机公式B.md'],['main','本机公式B.md','through-<私有输出列>']];
const out=[];
for(const [placement,relative,extract] of files){const digest=privateDocs[relative];const bytes=digest?locate(join(corpus,'tdx/<私有公式目录>'),digest):readFileSync(join(corpus,'tdx/<私有公式目录>',relative));let source=bytes.toString('utf8');if(relative.endsWith('.md')) source=source.match(/```c\r?\n([\s\S]+?)\r?\n```/)[1];
 if(extract) source=source.slice(0,source.indexOf('私列AK:=')).trimEnd();
 const context={code:'600000',name:'合成样本',industry:null}; const hash=createHash('sha256').update(source).digest('hex'); const mounted=evaluateFormulaChart({bars,stockContext:context,timeframe:'1D',formulas:[{id:1,name:relative,enabled:true,placement,source,parameters:[]}]})[0];
 const preview=evaluateOnBars({FormulaEngine,scanFutureFunctions},{source,stockContext:context,bars:toMarketData(bars),dates:bars.map(b=>b.date),limit:120,timeframe:'1D'});
 if(mounted.error || !preview.ok){out.push({relative,extract:extract??null,sha256:hash,length:source.length,error:mounted.error,previewError:preview.ok?null:preview.error.message});continue;}
 const first=preview.bars[0].plotTimestamp;assert.deepEqual(mounted.drawings.filter(d=>d.timestamp>=first),preview.drawings);
 assert.deepEqual(mounted.lines.map(l=>[l.name,l.style,l.points.slice(-120).map(p=>p.value)]),preview.outputs.map(o=>[o.name,o.style,o.data]));
 out.push({relative,extract:extract??null,sha256:hash,length:source.length,lines:mounted.lines.length,hidden:mounted.lines.filter(l=>l.style?.hidden).length,events:mounted.drawings.reduce((o,d)=>(o[d.function]=(o[d.function]??0)+1,o),{}),croppedEvents:preview.drawings.length,future:mounted.futureFunctions,warnings:mounted.warnings,last120Match:true});}
console.log(JSON.stringify({basis:'240 synthetic bars; identical inputs; no TDX client output',out},null,2));
