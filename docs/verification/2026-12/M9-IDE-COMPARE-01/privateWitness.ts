import { chromium, type Browser, type Page, type Locator } from 'playwright'
import { readFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { runtime, evidencePath } from '../../../../e2e/runtime'

// The local originals keep their own file names; locate them by content hash instead of by name.
async function locate(directory:string,digest:string){
  for(const entry of await readdir(directory,{withFileTypes:true})){
    if(!entry.isFile())continue
    const bytes=await readFile(join(directory,entry.name))
    if(createHash('sha256').update(bytes).digest('hex')===digest)return bytes
  }
  throw new Error(`local original not found in ${directory}: sha256 ${digest}`)
}

/** NOT Playwright Test's page fixture: no reporters, per-action step values, traces, video or auto failure DOM.
 * Only this neutral checkpoint ID crosses into the Test runner, including on failure. Never attach the error. */
async function privateComparisonWitness(input:{directory:string}|{canary:string;fail:boolean}) {
  if(process.env.DEBUG||process.env.PWDEBUG||process.env.DEBUG_FILE)throw new Error('专项目录禁止调试输出。')
  let browser:Browser|undefined, stage='start'
  try{
    let raw:Buffer,src:string,name:string,mutated:Buffer, rows=420, seed='2025-03-12', label='DIFF', trigger='原表 21 天 · 草稿 21 天', second='2025-03-13',printed='-0.37',calculated='-0.383666'
    if('directory' in input){
      stage='original-hashes';raw=await locate(input.directory,'5c468427f75b03279ca19afccbb08800c83ef3fcdb038f4cb84a3a1e1e79a98c');const code=await locate(input.directory,'ce148938a683c5299ed92f626f98daf2698c78e32aaad9005d74e3d8494fcc09');
      const decode=(b:Buffer)=>new TextDecoder('gb18030',{fatal:true}).decode(b);src=decode(code);name='本机公式A';const data=decode(raw).split(/\r?\n/).map(l=>l.split('\t')),col=data.find(a=>a[0].trim()==='时间')!.findIndex(h=>h.trim()==='本机公式A.DIFF');if(col<0)throw Error('header');const bar=data.find(a=>a[0].trim()==='2025/03/13')!;if(bar[col].trim()!=='-0.38')throw Error('sample');bar[col]='-0.37';mutated=Buffer.from(data.map(a=>a.join('\t')).join('\n'))
    }else{
      name='练习';src=`{${input.canary}}\nX:C;`; rows=2;label='X';printed='10.21';calculated='10.20'; trigger='无名条件列未对照';raw=Buffer.from(`${input.canary} (600519)\n时间\t开盘\t最高\t最低\t收盘\t成交量\t练习.X\n2025/03/12\t10\t11\t9\t10\t100\t10.00\n2025/03/13\t10\t11\t9\t10.2\t100\t10.20\n#数据来源:通达信`);mutated=Buffer.from(raw.toString().replace('100\t10.20','100\t10.21'))
    }
    stage='home';browser=await chromium.launch({channel:'msedge'});const page:Page=await browser.newPage({baseURL:runtime().baseURL,viewport:{width:1440,height:960}});await page.goto('/');await page.getByRole('heading',{name:'创建训练',exact:true}).waitFor();await page.getByRole('button',{name:'训练默认设置'}).click();const s=page.getByRole('dialog',{name:'训练默认设置'});await s.getByRole('button',{name:'公式指标'}).click();await s.getByRole('button',{name:'新建',exact:true}).click();await s.getByLabel('公式名称').fill(name);await s.getByLabel('公式口径').selectOption('tdx-a-share-v1');await s.getByLabel('公式源码',{exact:true}).fill(src);await s.getByRole('button',{name:'通达信导出对照',exact:true}).click();const p=s.getByRole('region',{name:'本地导出对照'}), result=p.getByRole('region',{name:'逐柱结果'}), frame=result.getByRole('group',{name:'差异柱对照图表'})
    async function run(bytes:Buffer){await p.getByLabel('导出文件',{exact:true}).setInputFiles({name:'export.txt',mimeType:'text/plain',buffer:bytes});await p.getByLabel('原生证券代码').fill('600519');await p.getByLabel('原生周期').selectOption('1D');await p.getByLabel('原生复权').selectOption('forward');await p.getByLabel('原生起算日').fill(seed);await p.getByLabel('原生参数').fill('无');await p.getByLabel('输出小数位').selectOption('2');if('directory' in input)await p.getByLabel('无名列口径').selectOption('stickline');await p.getByRole('checkbox',{name:/已核对/}).check();await p.getByRole('button',{name:'开始逐柱对照'}).click()}
    async function contains(el:Locator,token:string){await el.waitFor();if(!(await el.innerText()).includes(token))throw Error('comparison assertion')}
    stage='positive';await run(raw);await contains(result,`${rows} / ${rows}`);await contains(result,trigger);if(!await result.getByRole('button',{name:'首个差异',exact:true}).isDisabled())throw Error('unexpected difference');if((await frame.boundingBox())!.width<=760)throw Error('narrow');if('directory' in input)await frame.screenshot({path:evidencePath('native-match.png')})
    stage='negative';await run(mutated);await contains(result,`${rows-1} / ${rows}`);await result.getByRole('button',{name:'首个差异',exact:true}).click();await contains(result.getByRole('group',{name:'观察柱读数'}),`第 2 根 · ${second}`);const line=result.getByRole('row').filter({hasText:label});await contains(line,printed);await contains(line,calculated);if('directory' in input)await frame.screenshot({path:evidencePath('native-first.png')});stage='failure-probe';if('fail' in input&&input.fail)throw new Error(input.canary)
    return {rows,first:second}
  }catch{throw new Error(`独立对照专项失败，检查点：${stage}（原式、原表及调用参数不进入报告）。`)}
  finally{await browser?.close().catch(()=>{})}
}

// This is a standalone process, not a second Playwright browser owned by the Test worker.
// The parent receives only this allowlisted summary; errors from tool APIs never cross the boundary.
const mode=process.env.M9_PRIVATE_WITNESS_MODE
const input=mode==='original' && process.env.M9_COMPARE_WITNESS_DIR?{directory:process.env.M9_COMPARE_WITNESS_DIR}:
  mode==='canary' && process.env.M9_REPORT_CANARY?{canary:process.env.M9_REPORT_CANARY,fail:process.env.M9_REPORT_FAIL==='1'}:null
if(!input){console.error('private witness configuration missing');process.exitCode=2}
else privateComparisonWitness(input).then(receipt=>console.log(JSON.stringify(receipt)),(err:unknown)=>{
  const checkpoint=err instanceof Error?/检查点：(start|home|original-hashes|positive|negative|failure-probe)/.exec(err.message)?.[1]:null
  console.error('checkpoint:'+(checkpoint??'configuration'));process.exitCode=1
})
