// Read metadata for the two catalog types only. Do not copy installation files or enumerate portfolios.
import {loadIndustryCatalog,industryByCode} from '../../../../server/src/tdx/industry.ts';
import {readFileSync,existsSync} from 'node:fs'; import {createHash} from 'node:crypto'; import {join} from 'node:path';
const inputs=process.argv.slice(2);if(inputs.length!==2)throw Error('expected current catalog root and isolated fixture root');
const result=[];
for(const [n,root] of inputs.entries()){
 const paths=['T0002/hq_cache/tdxhy.cfg','T0002/hq_cache/tdxzs3.cfg','vipdoc/sh/lday/sh880380.day'];
 const files=paths.map(path=>{const f=join(root,path);return existsSync(f)?{path,present:true,sha256:createHash('sha256').update(readFileSync(f)).digest('hex')}:{path,present:false}});
 const found=await loadIndustryCatalog({tdxRoot:root});const member=found.ok?industryByCode(found.catalog).get('600519'):null;
 result.push({source:n?'isolated-journey-fixture':'local-current-catalog',files,readable:found.ok,member:member?{code:'600519',id:member.id,name:member.name,blockCode:member.blockCode}:null,
   datedMembershipAvailableInLoader:false,qualifier:'Only the existing trainer loader is inspected; no inference about other archives or earlier dates.'});
}console.log(JSON.stringify(result,null,2));
