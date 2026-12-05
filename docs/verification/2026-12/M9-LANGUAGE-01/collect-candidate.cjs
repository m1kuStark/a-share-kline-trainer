// Identify the uncommitted language candidate precisely. Do not read or hash private exports here.
const {readFileSync,existsSync}=require('node:fs'); const {execFileSync}=require('node:child_process');
const {resolve,relative,join,sep}=require('node:path');const {createHash}=require('node:crypto');const assert=require('node:assert/strict');
const root=resolve(__dirname,'../../../..'); const sha=b=>createHash('sha256').update(b).digest('hex');
const load=n=>JSON.parse(readFileSync(join(__dirname,n),'utf8'));
const card=JSON.parse(readFileSync(join(root,'docs/work-items/tasks/M9-LANGUAGE-01.md'),'utf8').match(/```json\s*([\s\S]+?)\s*```/)[1]);
const files=Object.fromEntries(card.allowed_paths.filter(p=>/^(web|server|e2e)\//.test(p)&&p.endsWith('.ts')).sort().map(p=>[p,sha(readFileSync(join(root,p)))]));
const receipts=['spelling-binding.log','workspace-binding.log','related-bindings.json','spelling-formula.log','spelling-build.log','spelling-unit.log','spelling-m2.log','spelling-edge.log','docs-gates.json','final-samples.json','final-mutations.json','capability-mentions.json','macd-warmup.json','macd-warmup.png','composed-training.png','composed-replay.png','composed-preview-light.png','composed-editor-final.png','full-journey-attempt.json','final-full-journey.json','review.md','matrix.yaml'];
const receiptHashes=Object.fromEntries(receipts.map(p=>[p,sha(readFileSync(join(__dirname,p)))]));
const runId='run-49c00885-0097-486e-9e6c-d3eaac014af0';
const visualBase=join(root,'.runs',runId); const b=JSON.parse(readFileSync(join(visualBase,'artifacts/browser-results.json'),'utf8'));
assert.equal(b.stats.expected,1); assert.equal(b.stats.unexpected,0); assert.equal(b.stats.skipped,0);
const linkPattern=/\[[^\]\n]*\]\((?!https?:|#|mailto:)([^)\s]+)\)/g;
for(const doc of ['README.md','gates.md','reproduce.md','next-data.md','review.md'])for(const m of readFileSync(join(__dirname,doc),'utf8').matchAll(linkPattern))assert(existsSync(resolve(__dirname,m[1].split('#')[0])),'missing linked artifact '+m[1]);
const shaHead=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();assert.equal(shaHead,card.base_commit);
const gitFiles=[...new Set(['diff','untracked'].flatMap(kind=>execFileSync('git',['-C',root,...(kind==='diff'?['diff','--name-only','-z','HEAD']:['ls-files','--others','--exclude-standard','-z'])]).toString('utf8').split('\0').filter(Boolean)))];
for(const p of gitFiles)assert(card.allowed_paths.some(a=>a.endsWith('/**')?p.startsWith(a.slice(0,-2)):p===a),'outside task manifest: '+p);
const countWithoutSelf = gitFiles.filter(p=>p !== relative(root,join(__dirname,'candidate-receipt.json')).split(sep).join('/')).length;
console.log(JSON.stringify({task:card.id,baseCommit:card.base_commit,head:shaHead,branch:execFileSync('git',['-C',root,'branch','--show-current'],{encoding:'utf8'}).trim(),changedAndUntrackedWithoutThisReceipt:countWithoutSelf,sourceIdentity:sha(Buffer.from(JSON.stringify(files),'utf8')),sourceFileSHA256:files,receiptSHA256:receiptHashes,targetedEdge:{runId,reportSHA256:sha(readFileSync(join(visualBase,'artifacts/browser-results.json'))),snapshotSHA256:sha(readFileSync(join(visualBase,'tdx-snapshot/snapshot.json'))),stats:b.stats},lastFullBrowserBeforeSpelling:load('final-full-journey.json').totals,documents:load('docs-gates.json'),limitations:['No exact terminal result columns for these three originals','No installation, acceptance, commit, merge or publication','Third full browser run after final spelling-only fix not performed; no release action']},null,2));
