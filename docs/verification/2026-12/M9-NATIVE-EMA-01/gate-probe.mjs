// Negative control: run exactly the comparator on the SHA-locked originals but
// displace one candidate DIFF value in memory. Never edit a source, raw export or good receipt.
import assert from 'node:assert/strict'; import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os'; import {join} from 'node:path'; import {pathToFileURL} from 'node:url'; import {spawnSync} from 'node:child_process';
const script=new URL('./compare.mjs',import.meta.url), out=mkdtempSync(join(tmpdir(),'m9-native-red-'));
try {
  let src=readFileSync(script,'utf8').replace(/from '(\.[^']+)'/g,(_,id)=>'from '+JSON.stringify(new URL(id,script).href));
  const seam='let same=true;'; assert.equal(src.split(seam).length,2);src=src.replace(seam,'if(i===1)candidate[0]+=0.01; '+seam);
  const output="new URL('./'+n,import.meta.url)";assert.equal(src.split(output).length,2);src=src.replace(output,`new URL(n,${JSON.stringify(pathToFileURL(join(out,'placeholder')).href)})`);
  const result=spawnSync(process.execPath,['--import','tsx','--input-type=module','-',process.argv[2],'after'],{input:src,stdio:['pipe','inherit','inherit']});if(result.error)throw result.error;process.exitCode=result.status??2;
} finally {rmSync(out,{recursive:true,force:true})}
