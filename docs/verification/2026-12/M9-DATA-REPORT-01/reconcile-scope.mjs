// Supplement only. A union attribution is NOT a replacement for docs:impact's single-card result.
import {readFileSync,existsSync} from 'node:fs';import {execFileSync} from 'node:child_process';import {join,dirname,resolve,posix} from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../../..');const ids=['M9-NATIVE-EMA-01','M9-DATA-REPORT-01','M9-LANGUAGE-01','M9-DIALECT-01','M9-FIGURES-01','M9-WORKBENCH-01','M9-PARAMETERS-01','M9-RESUME-01'];
const meta=id=>JSON.parse(readFileSync(join(root,'docs/work-items/tasks',id+'.md'),'utf8').match(/```json\s*([\s\S]*?)\s*```/)[1]);const cards=ids.map(meta);
const hash=data=>createHash('sha256').update(data).digest('hex');const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).split('\0').filter(Boolean);
const changed=[...new Set([...git('diff','--name-only','-z','HEAD'),...git('ls-files','--others','--exclude-standard','-z')])].sort();
const rows=changed.map(path=>({path,cards:cards.filter(c=>c.allowed_paths.some(g=>posix.matchesGlob(path,g))).map(c=>c.id)}));
const prev=JSON.parse(readFileSync(join(here,'../M9-LANGUAGE-01/candidate-receipt.json'),'utf8')).sourceFileSHA256;
const historicalChanged=Object.entries(prev).filter(([p,h])=>!existsSync(join(root,p))||hash(readFileSync(join(root,p)))!==h).map(([p])=>p);
const notAssigned=rows.filter(r=>!r.cards.length).map(r=>r.path);const outsidePair=historicalChanged.filter(path=>!cards.slice(0,2).some(c=>c.allowed_paths.some(g=>posix.matchesGlob(path,g))));
console.log(JSON.stringify({base:git('rev-parse','HEAD')[0].trim(),total:rows.length,notAssigned,sampledPriorProductFiles:Object.keys(prev).length,historicalChanged,outsidePair,
 limitations:'Path attribution and sampled historical SHA checks only. Earlier uncommitted slices are not reconstructed from HEAD. Single-card docs:impact results remain separate.',rows},null,2));
