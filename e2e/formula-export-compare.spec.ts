import { confirmRandomRequest } from './training-flow'
import { expect, test, type Page, type Locator, type Request } from '@playwright/test'
import { evidencePath } from './runtime'
import { clickLockedStudioEntry, closeStudio, openStudio, studioEntry, studioRegion } from './support/formula-studio'
import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

async function clean(page:Page){const r=await page.request.get('/api/trainings/active');expect(r.ok()).toBe(true);const {training}=await r.json();if(training)expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)}
test.beforeEach(({page})=>clean(page));test.afterEach(({page})=>clean(page))
async function library(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '创建训练', exact: true })).toBeVisible()
  return openStudio(page)
}
async function draft(studio: Locator, name: string, source?: string) {
  await studio.getByRole('button', { name: '+ 副图', exact: true }).click()
  await studio.getByLabel('公式名称', { exact: true }).fill(name)
  if (source !== undefined) await studio.getByLabel('公式源码', { exact: true }).fill(source)
}
const openName='通达信导出对照'
async function compareEntry(studio: Locator) {
  const tab = studio.getByRole('tab', { name: '通达信对照', exact: true })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  return studio.getByRole('button', { name: openName, exact: true })
}
async function open(studio: Locator) {
  const button = await compareEntry(studio)
  await button.click()
  const panel = studio.getByRole('region', { name: '本地导出对照', exact: true })
  await expect(panel).toBeVisible()
  return panel
}
async function choose(panel:Locator,data:Buffer){await panel.getByLabel('导出文件',{exact:true}).setInputFiles({name:'日线.txt',mimeType:'text/plain',buffer:data});await expect(panel.getByLabel('原生证券代码')).toBeVisible()}
async function configure(panel:Locator,seed:string,flags=false){await panel.getByLabel('原生证券代码').fill('600519');await panel.getByLabel('原生周期').selectOption('1D');await panel.getByLabel('原生复权').selectOption('forward');await panel.getByLabel('原生起算日').fill(seed);await panel.getByLabel('原生参数').fill('无');await panel.getByLabel('输出小数位').selectOption('2');if(flags)await panel.getByLabel('无名列处理方式').selectOption('stickline');await panel.getByRole('checkbox',{name:/已核对/}).check();await panel.getByRole('button',{name:'开始逐柱对照'}).click()}
function fake(){const rows=Array.from({length:145},(_,i)=>{const d=new Date(Date.UTC(2025,0,2+i)).toISOString().slice(0,10).replaceAll('-','/'),v=(13+Math.sin(i*.29)+i*.015).toFixed(2);return `${d}\t${(+v-.16).toFixed(2)}\t${(+v+.31).toFixed(2)}\t${(+v-.44).toFixed(2)}\t${v}\t${32000+(i*1271)%42000}\t${i===1?(+v+.01).toFixed(2):v}`});return Buffer.from(['模拟样本 (600519)','时间\t开盘\t最高\t最低\t收盘\t成交量\t练习.X',...rows,'#数据来源:通达信'].join('\n'))}
test('本地草稿跳到尾窗以外的首个打印差异，改稿或换坏文件不留旧结果',async({page})=>{
  await page.setViewportSize({width:1366,height:900});await page.goto('/');const theme=page.locator('.theme-toggle');if(await theme.getAttribute('aria-label')==='切换到浅色主题')await theme.click();
  const s = await library(page)
  await draft(s, '练习', 'X:C;')
  const syntax = s.locator('.status-validation')
  await expect(syntax).toHaveText('语法通过')
  const before = await (await page.request.get('/api/formulas')).json()
  const requests: Request[] = []
  page.on('request', r => {
    const path = new URL(r.url()).pathname
    if (/^\/api\/(?:formulas|setup|trainings)(?:\/|$)/.test(path) && (r.method() !== 'GET' || path.includes('/evaluate'))) requests.push(r)
  })
  const p=await open(s);await choose(p,fake());await configure(p,'2025-01-02');const result=p.getByRole('region',{name:'逐柱结果'});await expect(result).toContainText('144 / 145');await expect(result).toContainText('未检验');const obs=result.getByRole('group',{name:'观察柱读数'});await expect(obs).toContainText('第 145 根');await result.getByRole('button',{name:'首个差异',exact:true}).click();await expect(obs).toContainText('第 2 根 · 2025-01-03');await expect(result.getByRole('table')).toContainText('13.31');await expect(result.getByRole('table')).toContainText('13.30');await expect(result.getByRole('img',{name:'导出行情图'})).toBeVisible();await result.getByRole('group',{name:'差异柱对照图表'}).screenshot({path:evidencePath('printed-first.png')});await result.getByRole('slider',{name:'观察柱'}).focus();await page.keyboard.press('ArrowRight');await expect(obs).toContainText('第 3 根');await expect(result.getByRole('table')).not.toContainText('13.31');
  expect(requests, '选文件和逐柱对照不求值、不写入公式库、设置或训练').toHaveLength(0)
  await s.getByLabel('公式源码', { exact: true }).fill('X:C+1;')
  await expect(result).toHaveCount(0)
  await expect(p.getByRole('checkbox', { name: /已核对/ })).not.toBeChecked()
  await p.getByLabel('导出文件', { exact: true }).setInputFiles({ name: '坏.txt', mimeType: 'text/plain', buffer: Buffer.from('损坏') })
  await expect(p.getByRole('alert')).toBeVisible()
  await expect(result).toHaveCount(0)
  // 在这些接口上只允许改稿的语法校验；请求体不含导出文件或行情。
  await expect(syntax).toHaveText('语法通过')
  expect(requests.map(r => [r.method(), new URL(r.url()).pathname])).toEqual([['POST', '/api/formulas/validate']])
  expect(requests[0].postDataJSON()).toEqual({ source: 'X:C+1;', parameters: [], dialect: 'trainer-legacy' })
  expect(await (await page.request.get('/api/formulas')).json()).toEqual(before)
})
test('训练与活动状态不明时不提供外部行情文件入口',async({page})=>{
  const s = await library(page)
  await page.route('**/api/trainings/active', r => r.fulfill({ status: 503, json: { message: '状态未证实' } }))
  await (await compareEntry(s)).click()
  await expect(s.getByRole('alert')).toContainText('不能确认无活动训练')
  await expect(s.getByLabel('导出文件', { exact: true })).toHaveCount(0)
  await page.unroute('**/api/trainings/active')
  await closeStudio(page)
  const r = await page.request.post('/api/trainings/random', { data: { dimension: 'random_both', window_months: 3, initial_cash: 1_000_000 } })
  await confirmRandomRequest(page, r)
  await page.goto('/')
  // 训练进行中公式 IDE 被锁定：入口只留提示，工作台不挂载，外部行情文件入口（只对首页开放）也就不存在。
  await expect(studioEntry(page)).toHaveAttribute('aria-disabled', 'true')
  await clickLockedStudioEntry(page)
  await expect(page.getByRole('alert').filter({ hasText: '训练进行中不能使用公式 IDE' })).toBeVisible()
  await expect(studioRegion(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: openName, exact: true })).toHaveCount(0)
  await expect(page.getByLabel('导出文件', { exact: true })).toHaveCount(0)
})
async function isolatedWitness(mode:'original'|'canary'){
 try{const {stdout}=await promisify(execFile)(process.execPath,['--import','tsx',resolve('docs/verification/2026-12/M9-IDE-COMPARE-01/privateWitness.ts')],{env:{...process.env,M9_PRIVATE_WITNESS_MODE:mode},windowsHide:true,timeout:90_000,maxBuffer:64_000});const r=JSON.parse(stdout.trim());if(!Number.isInteger(r.rows)||r.first!=='2025-03-13')throw Error('neutral receipt');return {rows:r.rows,first:'2025-03-13'}}catch(e){const code=/checkpoint:(start|home|original-hashes|positive|negative|failure-probe|configuration)\b/.exec(String((e as {stderr?:string}).stderr??''))?.[1]??'worker';throw new Error(`独立对照专项失败，检查点：${code}`)}
}
if(process.env.M9_COMPARE_WITNESS_DIR){
test('原生导出在 Edge 中三线与条件日期对齐并能定位单点负控',async()=>{expect(await isolatedWitness('original')).toEqual({rows:420,first:'2025-03-13'})})
}
if(process.env.M9_REPORT_CANARY){
test('独立原件流程不会把合成私件输入写进成功或失败报告',async()=>{expect(await isolatedWitness('canary')).toEqual({rows:2,first:'2025-03-13'})})
}
test('对照依据在等待活动查询时改变就丢弃请求，另一窗口开训后收起文件',async({page})=>{
  const s=await library(page);await draft(s,'练习','X:C;');const p=await open(s);await choose(p,fake());await configure(p,'2025-01-02');
  const report=p.getByRole('region',{name:'逐柱结果'}),confirm=p.getByRole('checkbox',{name:/已核对/});await expect(report).toBeVisible();await p.getByRole('button',{name:'查看对照依据'}).click();
  // Hold status only during submission, not while populating six unrelated form fields. A polling GET may also be in flight.
  let release!:()=>void,seen!:()=>void;const held=new Promise<void>(r=>release=r),observed=new Promise<void>(r=>seen=r);
  const active='**/api/trainings/active';await page.route(active,async route=>{seen();await held;await route.fulfill({json:{training:null}})});
  try{
    await p.getByRole('button',{name:'开始逐柱对照'}).click();await observed;await expect(report).toHaveCount(0);
    await p.getByLabel('原生证券代码').fill('000001');const done=page.waitForResponse(active);release();await done;
  }finally{release();await page.unrouteAll({behavior:'wait'})}
  await expect(confirm).not.toBeChecked();await expect(report).toHaveCount(0);await expect(p.getByRole('alert')).toHaveCount(0);
  // Establish a visible comparison, then create a real training outside this page. A real unmocked poll must revoke it.
  // No second mouse action is required, and no identity/status response is held across the slow training POST.
  await p.getByLabel('原生证券代码').fill('600519');await confirm.check();await p.getByRole('button',{name:'开始逐柱对照'}).click();await expect(report).toBeVisible();
  const r=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1M',start_date:'2025-01-02',initial_cash:1_000_000}});expect(r.status()).toBe(201);
  await expect(s.getByRole('alert')).toContainText('训练进行中');await expect(s.getByLabel('导出文件',{exact:true})).toHaveCount(0);await expect(s.getByRole('region',{name:'逐柱结果'})).toHaveCount(0)
})
test('回放设置不能给录像接入一份外部行情',async({page})=>{
  const r=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1M',start_date:'2025-01-02',initial_cash:1_000_000}});expect(r.status()).toBe(201);await page.goto('/');await expect(page.getByRole('status').filter({hasText:'正在记录'})).toBeVisible();await page.getByRole('button',{name:'推进下一日',exact:true}).click();await expect(page.getByRole('button',{name:'刷新图表',exact:true})).toBeEnabled();await page.getByRole('button',{name:'放弃训练',exact:true}).click();const end=page.getByRole('dialog',{name:'结束训练',exact:true});await expect(end.getByLabel('保留到本机训练历史',{exact:true})).toBeChecked();await end.getByRole('button',{name:'确认放弃',exact:true}).click();await expect(page.getByRole('heading',{name:'创建训练',exact:true})).toBeVisible();await page.getByRole('button',{name:'训练录像',exact:true}).click();await page.locator('.recording-history-item').first().click();await expect(page.getByRole('button',{name:'关闭回放'})).toBeVisible()
  const studio = await openStudio(page)
  await expect(studio.getByLabel('公式源码', { exact: true })).toBeVisible()
  const button = await compareEntry(studio)
  await expect(studio.getByText(/不读取外部导出文件/)).toBeVisible()
  await expect(button).toHaveCount(0)
  await expect(studio.getByLabel('导出文件', { exact: true })).toHaveCount(0)
  await closeStudio(page)
  await expect(page.getByRole('button', { name: '关闭回放', exact: true })).toBeVisible()
})
test('另窗开训时无需鼠标或再次比较也撤销已显示的对照',async({page})=>{
 const s=await library(page);await draft(s,'练习','X:C;');const p=await open(s);await choose(p,fake());await configure(p,'2025-01-02');await expect(p.getByRole('region',{name:'逐柱结果'})).toBeVisible();const r=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1M',start_date:'2025-01-02',initial_cash:1_000_000}});expect(r.status()).toBe(201);await expect(s.getByLabel('导出文件',{exact:true})).toHaveCount(0,{timeout:4500});await expect(s.getByRole('region',{name:'逐柱结果'})).toHaveCount(0);await expect(s.getByRole('alert')).toContainText('训练进行中')
})
test('读文件期间在另窗开训不可提交迟到字节',async({page})=>{
 await page.addInitScript(()=>{const raw=File.prototype.arrayBuffer;File.prototype.arrayBuffer=async function(){if(this.name==='日线.txt'){(window as any).__compareReadHeld=true;await new Promise<void>(r=>{(window as any).__compareReadResume=r})}return raw.call(this)}});const s=await library(page),p=await open(s);await p.getByLabel('导出文件',{exact:true}).setInputFiles({name:'日线.txt',mimeType:'text/plain',buffer:fake()});await expect.poll(()=>page.evaluate(()=>(window as any).__compareReadHeld)).toBe(true);const r=await page.request.post('/api/trainings/random',{data:{dimension:'random_both',window_months:3,initial_cash:1_000_000}});await confirmRandomRequest(page, r);await page.evaluate(()=>(window as any).__compareReadResume());await expect(s.getByRole('alert')).toContainText('训练进行中',{timeout:4500});await expect(s.getByLabel('原生证券代码')).toHaveCount(0)
})
test('活动状态请求一直挂起时自动到期撤销对照，不等返回或下一次点击',async({page})=>{
 const s=await library(page);await draft(s,'练习','X:C;');const p=await open(s);await choose(p,fake());await configure(p,'2025-01-02');await expect(p.getByRole('region',{name:'逐柱结果'})).toBeVisible();let seen!:()=>void,release!:()=>void;const observed=new Promise<void>(r=>seen=r),hold=new Promise<void>(r=>release=r);await page.route('**/api/trainings/active',async route=>{seen();await hold;await route.abort().catch(()=>{})});try{await observed;await expect(s.getByRole('alert')).toContainText('不能确认无活动训练',{timeout:5500});await expect(s.getByRole('region',{name:'逐柱结果'})).toHaveCount(0);await expect(s.getByLabel('导出文件',{exact:true})).toHaveCount(0)}finally{release();await page.unroute('**/api/trainings/active')}
})

test('带参均线按三根试算保留暖机空值，昨均量按终端精度打印', async ({page})=>{
  // Public four-bar fixture, not a native export. N=3 differs from the draft default of 5.
  const s = await library(page)
  await draft(s, 'M9MACHECK')
  await s.getByRole('tab', { name: '说明与参数', exact: true }).click()
  const parameters = s.getByRole('group', { name: /^数值参数/ })
  await parameters.getByRole('button', { name: '+ 添加参数', exact: true }).click()
  for (const [label, value] of [['名称', 'N'], ['最小', '1'], ['最大', '60'], ['缺省', '5'], ['试算', '3']]) {
    await parameters.getByLabel(label, { exact: true }).fill(value)
  }
  await s.getByLabel('公式源码', { exact: true }).fill('PAVG:MA(C,N); PREVOL:REF(MA(V,N),1);')
  const p=await open(s); const rows=[
    ['2025/03/03',10,10000000,'',''], ['2025/03/04',11,10000000,'',''],
    ['2025/03/05',12,10000008,'11.00',''], ['2025/03/06',13,10000000,'12.00','100000.02'],
  ] as const
  const fixture=['公开工装 (600519)','时间\t开盘\t最高\t最低\t收盘\t成交量\tM9MACHECK.PAVG\tM9MACHECK.PREVOL',
    ...rows.map(([date,c,v,a,b])=>[date,c,c+1,c-1,c,v,a,b].join('\t')),'#数据来源:通达信'].join('\r\n')
  await choose(p,Buffer.from(fixture)); await p.getByLabel('原生证券代码').fill('600519');await p.getByLabel('原生周期').selectOption('1D');await p.getByLabel('原生复权').selectOption('forward');await p.getByLabel('原生起算日').fill('2025-03-03');await p.getByLabel('输出小数位').selectOption('2');
  const confirm=p.getByRole('checkbox',{name:/已核对/}),run=p.getByRole('button',{name:'开始逐柱对照'}),result=p.getByRole('region',{name:'逐柱结果'});
  await p.getByLabel('原生参数').fill('N=5');await confirm.check();await run.click();await expect(p).toContainText('原生参数与草稿试算值不一致');await expect(result).toHaveCount(0)
  await p.getByLabel('原生参数').fill('N=3');await confirm.check();await run.click()
  await expect(result).toContainText('4 / 4');await expect(result).toContainText('两侧均有数值 3 格，均为空 5 格');await expect(result.getByRole('button',{name:'首个差异',exact:true})).toBeDisabled()
  const readings=result.getByRole('table',{name:'原表与草稿读数'});await expect(readings.getByRole('row',{name:/PREVOL/})).toContainText('100000.0234375');await expect(readings).toContainText('2025-03-06');
  await result.screenshot({path:evidencePath('native-ma-parameter-fixture.png')})
})

// Public controlled observations, not a second witness from TongdaXin. No local export or profile is copied.
const proofDates=['2025/03/03','2025/03/04','2025/03/05','2025/03/06','2025/03/07','2025/03/10']
function proofExport(columns:string[],rows:string[][]){return Buffer.from([`公开演示 (000001)`,['时间','开盘','最高','最低','收盘','成交量',...columns.map(n=>'证据.'+n)].join('\t'),
  ...rows.map((cells,i)=>[proofDates[i],10+i*.1,11+i*.1,9+i*.1,10+i*.1,30900+i*1680,...cells].join('\t')),'#数据来源:通达信'].join('\n'))}
async function proofBasis(p:Locator){await p.getByLabel('原生证券代码').fill('000001');await p.getByLabel('原生周期').selectOption('1D');await p.getByLabel('原生复权').selectOption('raw');await p.getByLabel('原生起算日').fill('2025-03-03');await p.getByLabel('原生参数').fill('无');await p.getByLabel('输出小数位').selectOption('2')}
async function confirmProof(p:Locator){await p.getByRole('checkbox',{name:/已核对/}).check();await p.getByRole('button',{name:'开始逐柱对照'}).click()}
test('逐列证据区分数值、差异和纯空值，换市场撤销并不猜证券身份',async({page})=>{
  await page.setViewportSize({width:1440,height:960});await page.goto('/');const theme=page.locator('.theme-toggle');if(await theme.getAttribute('aria-label')==='切换到浅色主题')await theme.click();
  const s=await library(page);await draft(s,'证据','品种:FINANCE(3);价:C;暖机:REF(C,10);基准:C;');const p=await open(s)
  const data=proofExport(['价','品种','暖机','基准'],proofDates.map((_,i)=>[(10+i*.1+(i===2?.01:0)).toFixed(2),i===0?'2.00':'1.00','',(10+i*.1).toFixed(2)]))
  await choose(p,data);await proofBasis(p);await confirmProof(p);const report=p.getByRole('region',{name:'逐柱结果'});await expect(p.getByRole('alert')).toContainText('证券市场');await expect(report).toHaveCount(0)
  const venue=p.getByLabel('原生证券市场'),version=p.getByLabel('终端版本');await expect(venue).toHaveValue('');await venue.selectOption('sz');await version.fill('演示工装，不是终端原件');await confirmProof(p)
  const list=report.getByRole('list',{name:'逐列核对'});await expect(list).toBeVisible();await expect(report).toContainText('深圳（人工核对）');await expect(report).toContainText('演示工装，不是终端原件');await expect(report).toContainText('草稿实算：无');
  const lines=list.getByRole('listitem');await expect(lines.filter({hasText:'暖机'})).toContainText('仅空值位置相同');await expect(lines.filter({hasText:'基准'})).toContainText('本表打印精度内一致');await expect(lines.filter({hasText:'品种'})).toContainText('有差异');await expect(lines.filter({hasText:'价'})).toContainText('数值差 1');
  await report.getByRole('button',{name:'定位 价 首差'}).click();await expect(report.getByRole('table',{name:'原表与草稿读数'})).toContainText('2025-03-05');await report.getByRole('button',{name:'定位 品种 首差'}).click();await expect(report.getByRole('table',{name:'原表与草稿读数'})).toContainText('2025-03-03')
  await report.screenshot({path:evidencePath('column-evidence-light.png')});await p.getByRole('button',{name:'查看对照依据'}).click();await venue.selectOption('sh');await expect(report).toHaveCount(0);await expect(p.getByRole('checkbox',{name:/已核对/})).not.toBeChecked();await confirmProof(p);await expect(p.getByRole('alert')).toContainText('FINANCE(3)');await expect(report).toHaveCount(0)
  await choose(p,data);await expect(venue).toHaveValue('');await expect(version).toHaveValue('');await expect(p.getByRole('checkbox',{name:/已核对/})).not.toBeChecked()
})
test('全空导出只说明空值位置，单侧空缺仍报告差异',async({page})=>{
  await page.setViewportSize({width:1024,height:800});await page.goto('/');const theme=page.locator('.theme-toggle');if(await theme.getAttribute('aria-label')==='切换到深色主题')await theme.click();const s=await library(page);await draft(s,'证据','暖机:REF(C,10);');const p=await open(s)
  for(const difference of [false,true]){
    await choose(p,proofExport(['暖机'],[[''],[difference?'0.00':'']]));await proofBasis(p);await confirmProof(p);const report=p.getByRole('region',{name:'逐柱结果'});await expect(report).toBeVisible();await expect(report).toContainText('没有可成对核对的数值');await expect(report).toContainText('版本未记录');await expect(report.getByRole('heading')).not.toContainText('根一致');const row=report.getByRole('list',{name:'逐列核对'}).getByRole('listitem');await expect(row).toContainText(difference?'有差异':'仅空值位置相同');await expect(row).toContainText(`空值差 ${difference?1:0}`)
    if(difference){await report.getByRole('button',{name:'定位 暖机 首差'}).click();await expect(report.getByRole('table',{name:'原表与草稿读数'})).toContainText('2025-03-04');await report.screenshot({path:evidencePath('column-evidence-dark.png')})}
  }
})

test('刚超出打印半个末位的草稿不可显示为数值对齐',async({page})=>{
  const s=await library(page);await draft(s,'证据','价:9.055000000000001;');const p=await open(s);await choose(p,proofExport(['价'],[['9.05']]));await proofBasis(p);await confirmProof(p)
  const report=p.getByRole('region',{name:'逐柱结果'}),line=report.getByRole('list',{name:'逐列核对'}).getByRole('listitem');await expect(line).toContainText('有差异');await expect(line).toContainText('数值差 1');await report.getByRole('button',{name:'定位 价 首差'}).click();const row=report.getByRole('row',{name:/价 9\.05/});await expect(row).toContainText('9.055000000000001');await expect(row).toContainText('数值差异')
})
test('只有条件日期错位时不混入具名列标题，首差仍能定位',async({page})=>{
  const s=await library(page);await draft(s,'证据','价:C;STICKLINE(C>10,C,O,1,0);');const p=await open(s);await choose(p,proofExport(['价',''],[['10.00','1.00'],['10.10','0.00']]));await proofBasis(p);await p.getByLabel('无名列处理方式').selectOption('stickline');await confirmProof(p);
  const report=p.getByRole('region',{name:'逐柱结果'});await expect(report.getByRole('heading')).toHaveText(/2\s*\/\s*2\s*根具名列无差异/);await expect(report.getByRole('listitem')).toContainText('本表打印精度内一致');await expect(report).toContainText('原表 1 天 · 草稿 1 天');await expect(report.locator('.metrics > div').filter({hasText:'条件日期差异'})).toContainText('2 天');await report.getByRole('button',{name:'首个差异',exact:true}).click();const t=report.getByRole('table',{name:'原表与草稿读数'});await expect(t).toContainText('2025-03-03');await expect(t.getByRole('row',{name:/条件日期/}).getByRole('cell')).toHaveText(['触发','未触发','日期差异'])
})
