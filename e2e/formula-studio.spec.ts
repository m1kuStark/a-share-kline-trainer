import { expect, test as base, type Page } from '@playwright/test'
import { evidencePath, runtime } from './runtime'
import { DatabaseSync } from 'node:sqlite'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'

const name = '均线练习_M9'
const formula = '{训练工作台样本}\n快线:MA(CLOSE,N),COLORYELLOW;\n慢线:MA(CLOSE,10);'
const params = [{name:'N', min:2, max:60, defaultValue:3}]
async function clean(page: Page) {
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  for (const f of (await (await page.request.get('/api/formulas')).json()).formulas) {
    if (f.name === name && !f.builtin) expect((await page.request.delete('/api/formulas/'+f.id)).status()).toBe(204)
  }
}
async function start(page: Page, hidden=false) {
  const res = hidden ? await page.request.post('/api/trainings/random',{data:{dimension:'random_both', window_months:3,initial_cash:1_000_000}})
    : await page.request.post('/api/trainings',{data:{code:'600519',tier:'1Y',start_date:'2025-01-02',initial_cash:1_000_000}})
  expect(res.status(), await res.text()).toBe(201)
  await page.goto('/')
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.bars()?.length ?? 0)).toBeGreaterThan(0)
}
async function open(page: Page) {
  await page.getByRole('button',{name:'公式管理',exact:true}).click()
  const d = page.getByRole('dialog',{name:'公式管理'})
  await expect(d.locator('.formula-list-pane')).not.toContainText('读取中')
  return d
}
const readBars = (page:Page) => page.evaluate(() => (window as any).__trainerChart.bars().map((b:any)=>({date:b.date,close:b.close,volume:b.volume}))) as Promise<{date:string;close:number;volume:number}[]>
async function setTheme(page: Page, dark: boolean) {
  const toggle=page.locator('.theme-toggle'); if(await toggle.getAttribute('aria-label') === (dark?'切换到深色主题':'切换到浅色主题')) await toggle.click()
}
// Public journeys keep their cleanup; original-input cases must not create a reporter-owned page/request fixture.
const test = base.extend<{ studioCleanup: void }>({
  studioCleanup: [async ({ page }, use) => { await clean(page); try { await use() } finally { await clean(page) } }, { auto: true }],
})

test('编辑中文原式并定位本地语法错误', async ({page}) => {
  await start(page); const d=await open(page), source=d.getByLabel('公式源码',{exact:true})
  const raw='\n  {中文原式}\n均线:MA(CLOSE,5);\n坏线:CLOSE @ 2;'
  await source.fill(raw); await d.getByRole('button',{name:'校验',exact:true}).click()
  await expect(d.locator('.formula-status')).toContainText('@')
  const loc=d.getByRole('button',{name:'定位到第 4 行第 10 列'})
  await expect(loc).toBeVisible({timeout:3500}); await loc.click(); await expect(source).toBeFocused()
  expect(await source.evaluate((el: HTMLTextAreaElement)=>el.value.slice(el.selectionStart,el.selectionEnd))).toBe('@')
  await expect(source).toHaveValue(raw); expect(await d.locator('.source-gutter').innerText()).toMatch(/1\s+2\s+3\s+4/)
  await expect(d.locator('.source-highlight .tok-function').filter({hasText:'MA'})).toHaveCount(1)
  await page.keyboard.type('+'); await expect(source).toHaveValue(raw.replace('@','+')); await expect(loc).toHaveCount(0)
  await page.keyboard.press('Escape'); await expect(d).toHaveCount(0); await expect(page.getByRole('button',{name:'公式管理',exact:true})).toBeFocused()
})

// Test-only oracle for the three short windows used by this journey. The precomputed values below
// come from the isolated daily closes and Python struct (see M9-NATIVE-MA-01), not from the app.
// Unrolled binary32 registers also let the journey run against a different injected quote fixture.
function studioTdxMeans(closes:number[]) {
  expect(closes.length).toBeGreaterThanOrEqual(4)
  const [last,prev,third,fourth]=Float32Array.from(closes.slice(-4).reverse())
  const sums=Float32Array.of(last+prev,0,0); sums[1]=sums[0]+third; sums[2]=sums[1]+fourth
  return Float32Array.of(sums[0]/2,sums[1]/3,sums[2]/4)
}

test('同轴试算与保存分开，缺时钟只清草稿', async ({page}) => {
  const created=await page.request.post('/api/formulas',{data:{name,source:formula,parameters:params,dialect:'tdx-a-share-v1',placement:'sub',enabled:true}})
  expect(created.status()).toBe(201); const {id}=await created.json(); const key=`FORMULA_${id}_0`
  await start(page); await setTheme(page,true); const bars=await readBars(page)
  // The toolbar still saves/previews at the same points. Its TDX output is *not* the legacy double oracle.
  expect([...studioTdxMeans([1528.97,1525,1524,1488])]).toEqual([1506,1512.3333740234375,1516.492431640625])
  const values=studioTdxMeans(bars.map(b=>b.close)), mean=(n:2|3|4)=>values[n-2]
  const live=()=>page.evaluate(k=>(window as any).__trainerChart.formulaEdges(k)?.last,key)
  await expect.poll(live).toBe(mean(3))
  const d=await open(page); await d.getByRole('button',{name:new RegExp(name)}).click()
  const base=d.getByRole('img',{name:'本步行情图',exact:true}), obs=d.getByLabel('观察柱读数',{exact:true}), preview=d.getByLabel('公式预览',{exact:true})
  // This must already be the training data, before the first evaluate request.
  await expect(base).toBeVisible({timeout:3500}); await expect(obs).toContainText(bars.at(-1)!.date)
  // Real canvas, not a legend or DOM count: locate a bearish candle column from independent OHLC.
  const sample=await page.evaluate(()=>{
    const tail=(window as any).__trainerChart.bars().slice(-120) as {open:number;close:number;volume:number}[]
    return tail.reduce((best,b,i)=>b.open-b.close>tail[best].open-tail[best].close?i:best,0)
  })
  const ink=await base.evaluate((node:HTMLCanvasElement,i)=>{
    const ctx=node.getContext('2d')!, r=node.width/node.clientWidth, x=Math.round((16+(i+.5)*(node.clientWidth-32)/120)*r)
    const pix=ctx.getImageData(x,0,1,node.height).data
    const count=(lo:number,hi:number)=>{let n=0;for(let y=Math.ceil(lo);y<hi;y++){const k=y*4;if(pix[k]===55&&pix[k+1]===184&&pix[k+2]===148&&pix[k+3]>200)n++}return n}
    return [count(22*r,node.height*.49),count(node.height*.49+19*r,node.height*.72)]
  },sample);expect(ink[0]).toBeGreaterThan(1);expect(ink[1]).toBeGreaterThan(1)
  await d.getByLabel('试算值 1',{exact:true}).fill('2'); await d.getByRole('button',{name:'预览',exact:true}).click()
  await expect(preview).toContainText(`快线（${mean(2).toFixed(3)}）`); await expect(d.getByLabel('工作台诊断')).toContainText('本步数据')
  const rect=await base.boundingBox(); expect(rect).not.toBeNull()
  await page.mouse.move(rect!.x+16+(rect!.width-32)*.5/120, rect!.y+rect!.height*.34)
  await expect(obs).toContainText(bars.at(-120)!.date); await expect(obs).toContainText(bars.at(-120)!.close.toFixed(2)); await expect(obs).toContainText(String(bars.at(-120)!.volume))
  let ema12=bars[0].close,ema26=ema12,dea=0
  for(const b of bars.slice(0,bars.length-119)){ema12+=(b.close-ema12)*2/13;ema26+=(b.close-ema26)*2/27;dea+=(ema12-ema26-dea)/5}
  await expect(obs).toContainText(`DIF ${(ema12-ema26).toFixed(3)}`);await expect(obs).toContainText(`DEA ${dea.toFixed(3)}`)
  await expect(preview).toContainText(`快线（${((bars.at(-121)!.close+bars.at(-120)!.close)/2).toFixed(3)}）`)
  const slider=d.getByRole('slider',{name:'观察柱'}); await slider.focus(); await slider.press('End'); await expect(obs).toContainText(bars.at(-1)!.date)
  await d.getByLabel('公式源码',{exact:true}).scrollIntoViewIfNeeded(); await page.screenshot({path:evidencePath('studio-dark.png'),animations:'disabled'})
  expect(await live()).toBe(mean(3))
  await d.getByLabel('公式源码',{exact:true}).fill('余时:FROMOPEN;'); await expect(preview).toHaveCount(0)
  await d.getByRole('button',{name:'校验',exact:true}).click(); await expect(d.locator('.formula-status')).toContainText('校验通过')
  await d.getByRole('button',{name:'预览',exact:true}).click(); await expect(d.getByLabel('公式数据依赖')).toContainText('实际首个缺项：FROMOPEN')
  await expect(base).toBeVisible(); await expect(obs).toContainText(bars.at(-1)!.date); await expect(preview).toHaveCount(0)
  await expect(d.getByRole('button',{name:/定位到第/})).toHaveCount(0); expect(await live()).toBe(mean(3)); await d.getByLabel('公式数据依赖').scrollIntoViewIfNeeded(); await page.screenshot({path:evidencePath('studio-missing-clock.png'),animations:'disabled'})
  await d.getByRole('button',{name:'关闭',exact:true}).click(); await setTheme(page,false); await open(page); await d.getByRole('button',{name:new RegExp(name)}).click()
  await expect(d.getByLabel('公式源码')).toHaveValue(formula); await d.getByRole('button',{name:'预览',exact:true}).click(); await expect(preview).toContainText(`快线（${mean(3).toFixed(3)}）`)
  await d.getByLabel('公式源码',{exact:true}).scrollIntoViewIfNeeded(); await page.screenshot({path:evidencePath('studio-light.png'),animations:'disabled'})
  await page.setViewportSize({width:620,height:800}); await d.getByLabel('公式源码',{exact:true}).scrollIntoViewIfNeeded(); await page.screenshot({path:evidencePath('studio-compact-editor.png'),animations:'disabled'}); await base.scrollIntoViewIfNeeded(); await page.screenshot({path:evidencePath('studio-compact-chart.png'),animations:'disabled'})
  expect(await d.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && Array.from(el.querySelectorAll('.settings-content')).every(c=>c.scrollWidth<=c.clientWidth+1))).toBe(true)
  await d.getByLabel('缺省值 1').fill('4'); await d.getByRole('button',{name:'保存修改',exact:true}).click(); await expect(d.locator('.settings-saved')).toHaveText('已保存修改'); await d.getByRole('button',{name:'关闭',exact:true}).click(); await expect.poll(live).toBe(mean(4))
})

test('工作台的旧方言挂图保留原双精度均值，试算不改已保存指标',async({page})=>{
  const res=await page.request.post('/api/formulas',{data:{name,source:formula,parameters:params,dialect:'trainer-legacy',placement:'sub',enabled:true}})
  expect(res.status()).toBe(201); const {id}=await res.json(), key=`FORMULA_${id}_0`
  await start(page); const bars=await readBars(page), mean=(n:number)=>bars.slice(-n).reduce((t,b)=>t+b.close,0)/n
  const live=()=>page.evaluate(k=>(window as any).__trainerChart.formulaEdges(k)?.last,key)
  await expect.poll(live).toBeCloseTo(mean(3),7)
  const d=await open(page);await d.getByRole('button',{name:new RegExp(name)}).click();await d.getByLabel('试算值 1',{exact:true}).fill('2');await d.getByRole('button',{name:'预览',exact:true}).click()
  await expect(d.getByLabel('公式预览',{exact:true})).toContainText(`快线（${mean(2).toFixed(3)}）`);expect(await live()).toBeCloseTo(mean(3),7)
  await d.getByLabel('缺省值 1').fill('4');await d.getByRole('button',{name:'保存修改',exact:true}).click();await expect(d.locator('.settings-saved')).toHaveText('已保存修改');await d.getByRole('button',{name:'关闭',exact:true}).click();await expect.poll(live).toBeCloseTo(mean(4),7)
})

test('拒绝中间一根错轴的试算，行情不变',async({page})=>{
  await start(page); const d=await open(page); await d.getByLabel('公式源码').fill('价:CLOSE;')
  await page.route('**/api/formulas/evaluate',async route=>{const res=await route.fetch(), json=await res.json(); expect(json.ok).toBe(true); json.bars[6].plotTimestamp=json.bars[5].plotTimestamp; await route.fulfill({response:res,json})})
  await d.getByRole('button',{name:'预览',exact:true}).click(); await expect(d.getByRole('alert')).toContainText('不同轴',{timeout:3500})
  await expect(d.getByLabel('公式预览',{exact:true})).toHaveCount(0); await expect(d.getByRole('img',{name:'本步行情图'})).toBeVisible()
})

test('隐藏时间的工作台只显示观察柱序',async({page})=>{
  await start(page,true); const bars=await readBars(page), reads:string[]=[], bodies:any[]=[]
  page.on('request',r=>{const path=new URL(r.url()).pathname; if(/\/(bars|klines|stocks|select-directory)(\/|$)/.test(path)) reads.push(path); if(path==='/api/formulas/evaluate') bodies.push(r.postDataJSON())})
  const d=await open(page); await expect(d.getByLabel('预览证券代码')).toHaveCount(0,{timeout:3500})
  await d.getByLabel('公式源码').fill('价:CLOSE;'); await d.getByRole('button',{name:'预览',exact:true}).click(); await expect(d.getByLabel('公式预览',{exact:true})).toContainText('日期已隐藏')
  const slider=d.getByRole('slider',{name:'观察柱'}); await slider.focus(); await slider.press('Home'); const obs=d.getByLabel('观察柱读数',{exact:true}); await expect(obs).toContainText(`第 ${Math.max(1,bars.length-119)} 根`)
  expect(await d.innerText()).not.toMatch(/\d{4}-\d{2}-\d{2}|600519|贵州茅台/); expect(await obs.innerText()).not.toContain(bars.at(-1)!.date)
  await page.screenshot({path:evidencePath('studio-hidden.png'),animations:'disabled'}); expect(reads).toEqual([]); expect(bodies).toHaveLength(1); expect(bodies[0]).toHaveProperty('trainingId'); expect(bodies[0]).not.toHaveProperty('code'); expect(bodies[0]).not.toHaveProperty('bars'); expect(JSON.stringify(bodies[0])).not.toContain('"open":')
})

test('深浅主题源码都有可读对比，滚动多行原式不丢行列',async({page})=>{
  await start(page)
  for(const dark of [true,false]){
    await setTheme(page,dark);const d=await open(page),src=d.getByLabel('公式源码',{exact:true})
    const raw=['{多行中文}',...Array.from({length:80},(_,i)=>`均线${i}:MA(CLOSE,5);`),'末线:CLOSE @;'].join('\n');await src.fill(raw)
    const contrast=await d.locator('.source-shell').evaluate(el=>{
      const lum=(rgb:string)=>{const [r,g,b]=rgb.match(/[\d.]+/g)!.slice(0,3).map(n=>Number(n)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b}
      const bg=lum(getComputedStyle(el).backgroundColor)
      return ['function','field','number','comment'].map(k=>{const fg=lum(getComputedStyle(el.querySelector('.tok-'+k)!).color);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)})
    });expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5)
    await d.getByRole('button',{name:'校验',exact:true}).click();await d.getByRole('button',{name:'定位到第 82 行第 10 列'}).click()
    await expect(src).toBeFocused();expect(await src.evaluate((e:HTMLTextAreaElement)=>[e.scrollTop>0,e.value.slice(e.selectionStart,e.selectionEnd)])).toEqual([true,'@']);await expect(src).toHaveValue(raw)
    await d.getByRole('button',{name:'关闭',exact:true}).click()
  }
})

test('存量盲训公开时点为空时不把行情日期印回工作台',async({page})=>{
  const made=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1Y',start_date:'2025-01-02',initial_cash:100000,blind:true}});expect(made.status()).toBe(201)
  await page.goto('/');await expect.poll(()=>page.evaluate(()=>(window as any).__trainerChart?.bars()?.length??0)).toBeGreaterThan(0)
  const d=await open(page);await d.getByLabel('公式源码').fill('收:CLOSE;');await d.getByRole('button',{name:'预览',exact:true}).click()
  await expect(d.getByLabel('公式预览',{exact:true})).toBeVisible();expect(await d.innerText()).not.toMatch(/\d{4}-\d{2}-\d{2}|600519|贵州茅台/)
})

// No test fixture receives originals. The child returns one token or a fixed checkpoint, never its exception.
async function isolatedStudioWitness(mode: 'original' | 'synthetic') {
  const stages = /^(?:studio-checkpoint:)(configuration|session|input|validate|evaluate|values|missing|probe|hidden-line|page-closed|failure-control|receipt|cleanup)$/m
  try {
    const { stdout } = await promisify(execFile)(process.execPath,
      ['--import', 'tsx', resolve('e2e/support/studio-witness.ts'), mode],
      { env: { ...process.env, DEBUG: '', PWDEBUG: '' }, windowsHide: true, timeout: 85_000, maxBuffer: 32_768 })
    if (stdout.trim() !== 'studio-ok') throw Error('unexpected worker receipt')
  } catch (error) {
    const child = error as { stderr?: string, code?: number | string }
    let stage = stages.exec(String(child.stderr ?? '').replace(/\r/g, ''))?.[1] ?? 'worker'
    if (stage === 'failure-control' && (child.code !== 3 || mode !== 'synthetic' || process.env.M9_STUDIO_CANARY_FAIL !== '1')) stage = 'worker'
    throw new Error(`工作台原件验证失败：${stage}`)
  }
}
function registerIsolatedWitnesses(test: typeof base) {
  if (process.env.M9_STUDIO_WITNESS_DIR) {
    test('本机三份未改原式在工作台给出本步结果或确切缺项', async () => {
      test.setTimeout(95_000); await isolatedStudioWitness('original')
    })
  }
  if (process.env.M9_STUDIO_REPORT_GUARD) {
    test('工作台验证器拒绝关闭页和隐藏读数', async () => {
      test.setTimeout(95_000); await isolatedStudioWitness('synthetic')
    })
  } else if (process.env.M9_STUDIO_REPORT_CANARY) {
    test('工作台原件报告边界使用独立合成标记', async () => {
      test.setTimeout(95_000); await isolatedStudioWitness('synthetic')
    })
  }
}
registerIsolatedWitnesses(base)

test('无快照的存量训练可看已加载量价但不向求值器试算',async({page})=>{
  const made=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1Y',start_date:'2025-01-02',initial_cash:1_000_000}});expect(made.status()).toBe(201)
  const {training}=await made.json(), db=new DatabaseSync(runtime().databasePath)
  try{expect(db.prepare('UPDATE trainings SET snapshot_id=NULL WHERE id=?').run(training.id).changes).toBe(1)}finally{db.close()}
  const loaded=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/trainings/${training.id}/bars`);await page.goto('/');expect((await(await loaded).json()).training.snapshot).toMatchObject({state:'legacy',creationVerification:'unverifiable'})
  await expect.poll(()=>page.evaluate(()=>(window as any).__trainerChart?.bars()?.length??0)).toBeGreaterThan(0);const bars=await readBars(page),d=await open(page),bodies:string[]=[]
  page.on('request',r=>{if(new URL(r.url()).pathname==='/api/formulas/evaluate') bodies.push(r.method())})
  await d.getByLabel('公式源码').fill('收:CLOSE;'); await d.getByRole('button',{name:'预览',exact:true}).click()
  await expect(d.getByRole('alert')).toContainText('不可变行情快照',{timeout:4000});await expect(d.getByLabel('公式预览',{exact:true})).toHaveCount(0); await expect(d.getByLabel('观察柱读数')).toContainText(bars.at(-1)!.close.toFixed(2));expect(bodies).toEqual([])
})

test('存量盲训没有遮蔽日历时不求值包括辅助式的草稿',async({page})=>{
  const helper=await page.request.post('/api/formulas',{data:{name:'STUDIO_DATE_HELPER',source:'D:DATE,NODRAW;',placement:'sub',enabled:false}});expect(helper.status()).toBe(201);const id=(await helper.json()).id
  try{
    const made=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1Y',start_date:'2025-01-02',initial_cash:100000,blind:true}});expect(made.status()).toBe(201)
    await page.goto('/');await expect.poll(()=>page.evaluate(()=>(window as any).__trainerChart?.bars()?.length??0)).toBeGreaterThan(0);const d=await open(page),posts:string[]=[]
    page.on('request',r=>{if(new URL(r.url()).pathname==='/api/formulas/evaluate') posts.push(r.method())})
    for(const dialect of ['trainer-legacy','tdx-a-share-v1']){
      await d.getByLabel('公式口径',{exact:true}).selectOption(dialect)
      for(const source of ['日历:DATE,NODRAW;','中:=TIMESTAMP; 日历:中;','日历:"STUDIO_DATE_HELPER.D";']){
        await d.getByLabel('公式源码').fill(source);await d.getByRole('button',{name:'校验',exact:true}).click();await expect(d.locator('.formula-status')).toContainText('校验通过');await d.getByRole('button',{name:'预览',exact:true}).click()
        await expect(d.getByRole('alert')).toContainText('遮蔽日历',{timeout:4000});await expect(d.getByLabel('公式预览',{exact:true})).toHaveCount(0);expect(await d.innerText()).not.toMatch(/20250102\.000|1250102\.000|2025-01-02/)
      }
    }expect(posts).toEqual([]);await expect(d.getByRole('img',{name:'本步行情图'})).toBeVisible()
  }finally{expect((await page.request.delete('/api/formulas/'+id)).status()).toBe(204)}
})

test('非法参数声明不把可解析的源码报为语法失败',async({page})=>{
  await start(page);const d=await open(page), diag=d.getByLabel('工作台诊断'),source=d.getByLabel('公式源码');await source.fill('收:CLOSE;');await d.getByRole('button',{name:'校验',exact:true}).click();await expect(d.locator('.formula-status')).toContainText('校验通过')
  await d.getByRole('button',{name:'添加参数',exact:true}).click();await d.getByLabel('参数名称 1').fill('N');await d.getByLabel('最小值 1').fill('5');await d.getByLabel('最大值 1').fill('2');await d.getByLabel('缺省值 1').fill('3'); await d.getByRole('button',{name:'校验',exact:true}).click()
  await expect(d.locator('.formula-status')).toContainText('最小值不能大于最大值');await expect(diag.locator('dt').first()).toHaveText('语法');await expect(diag.locator('dt + dd').first()).toHaveText('未判定',{timeout:4000});await expect(d.locator('.formula-status')).toContainText('参数声明');await expect(d.getByRole('button',{name:/定位到第/})).toHaveCount(0)
  await d.getByLabel('最大值 1').fill('8');await d.getByLabel('缺省值 1').fill('6');await d.getByRole('button',{name:'预览',exact:true}).click();await expect(diag).toContainText('已通过');await expect(d.getByLabel('公式预览',{exact:true})).toBeVisible()
})

test('创业板品种号在工作台与挂图一致，错市场不冒充',async({page})=>{
  const source='品种:FINANCE(3); 创业:FINANCE(3)=3;', errors:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  const create=await page.request.post('/api/formulas',{data:{name,source,dialect:'tdx-a-share-v1',placement:'sub',enabled:true}})
  expect(create.status()).toBe(201);const {id}=await create.json()
  const begin=await page.request.post('/api/trainings',{data:{code:'300857',tier:'1Y',start_date:'2025-01-02',initial_cash:1_000_000}})
  expect(begin.status(),await begin.text()).toBe(201)
  const ctx=(r:{url():string})=>r.url().includes('/api/formulas/context?trainingId=')
  const seen=page.waitForResponse(ctx);await page.goto('/');const identity=await (await seen).json()
  const edge=(i:number)=>page.evaluate(key=>(window as any).__trainerChart?.formulaEdges(key)?.last??null,`FORMULA_${id}_${i}`)
  await expect.poll(()=>edge(0)).toBe(3);await expect.poll(()=>edge(1)).toBe(1);expect(identity).toMatchObject({code:'300857',market:'sz'})
  await setTheme(page,true);await page.screenshot({path:evidencePath('finance-type-chart-dark.png'),animations:'disabled'})
  await setTheme(page,false);const d=await open(page);await d.getByRole('button',{name:new RegExp(name)}).click();await d.getByRole('button',{name:'预览',exact:true}).click()
  const preview=d.getByLabel('公式预览',{exact:true});await expect(preview).toContainText('品种（3.000）');await expect(preview).toContainText('创业（1.000）')
  await expect(d.getByLabel('公式数据依赖')).toContainText('本步可用');await expect(d.getByRole('img',{name:'本步行情图'})).toBeVisible()
  await page.screenshot({path:evidencePath('finance-type-studio-light.png'),animations:'disabled'})
  // Failure injection only: the preview's server remains real; contradict the saved chart's returned venue.
  await page.route('**/api/formulas/context?trainingId=*',async route=>{const response=await route.fetch(),body=await response.json();await route.fulfill({response,json:{...body,market:'sh'}})})
  await page.reload();await expect(page.locator('.formula-chart-status')).toContainText('FINANCE(3)');expect(await edge(0)).toBeNull();expect(await edge(1)).toBeNull();expect(errors).toEqual([])
})

// These two counterexamples came from independent review, after the first green run.
test('同市场错证券不落图，行情仍是本次训练',async({page})=>{
  const create=async(n:string,source:string)=>{const r=await page.request.post('/api/formulas',{data:{name:n,source,dialect:'tdx-a-share-v1',placement:'sub',enabled:true}});expect(r.status()).toBe(201);return (await r.json()).id as number}
  const id=await create(name,'品种:FINANCE(3); 创业:FINANCE(3)=3;'), priceId=await create('FTPRICE','价格:CLOSE;')
  try{
    const begin=await page.request.post('/api/trainings',{data:{code:'300857',tier:'1Y',start_date:'2025-01-02',initial_cash:1_000_000}});expect(begin.status()).toBe(201)
    const edge=(key:string)=>page.evaluate(k=>(window as any).__trainerChart?.formulaEdges(k)?.last??null,key)
    await page.goto('/');await expect.poll(()=>edge(`FORMULA_${id}_0`)).toBe(3);const before=await readBars(page);expect(before.length).toBeGreaterThan(1)
    const price=before.at(-1)!.close;await expect.poll(()=>edge(`FORMULA_${priceId}_0`)).toBe(price)
    await page.route('**/api/formulas/context?trainingId=*',async route=>{const r=await route.fetch(),body=await r.json();await route.fulfill({response:r,json:{...body,code:'002594'}})})
    const delivered=page.waitForResponse(r=>r.url().includes('/api/formulas/context?trainingId='));await page.reload();expect(await (await delivered).json()).toMatchObject({code:'002594',market:'sz'})
    await expect.poll(()=>edge(`FORMULA_${priceId}_0`)).toBe(price);expect(await readBars(page)).toEqual(before)
    await expect(page.locator('.formula-chart-status')).toContainText('当前训练标的不符');await expect(page.locator('.formula-chart-status')).toContainText('FINANCE(3)')
    expect(await edge(`FORMULA_${id}_0`)).toBeNull();expect(await edge(`FORMULA_${id}_1`)).toBeNull()
  }finally{expect((await page.request.delete('/api/formulas/'+priceId)).status()).toBe(204)}
})

test('同时引用新旧辅助式在工作台可看见两种依据',async({page})=>{
  const helpers:number[]=[]
  try{
    for(const [helper,dialect] of [['FTOLD','trainer-legacy'],['FTNEW','tdx-a-share-v1']]){const r=await page.request.post('/api/formulas',{data:{name:helper,source:'K:FINANCE(3);',dialect,placement:'sub',enabled:false}});expect(r.status()).toBe(201);helpers.push((await r.json()).id)}
    const begin=await page.request.post('/api/trainings',{data:{code:'300857',tier:'1Y',start_date:'2025-01-02',initial_cash:1_000_000}});expect(begin.status()).toBe(201);await page.goto('/')
    const d=await open(page);await d.getByRole('button',{name:'新建',exact:true}).click();await d.getByLabel('公式名称').fill(name);await d.getByLabel('公式口径').selectOption('tdx-a-share-v1')
    const old='旧:"FTOLD.K#DAY";', fresh='新:"FTNEW.K#DAY";';let firstText:string|undefined
    for(const src of [old+fresh,fresh+old]){await d.getByLabel('公式源码',{exact:true}).fill(src);await d.getByRole('button',{name:'预览',exact:true}).click()
      const preview=d.getByLabel('公式预览',{exact:true});await expect(preview).toContainText('旧（2.000）');await expect(preview).toContainText('新（3.000）')
      const items=d.getByLabel('公式数据依赖').locator('li');await expect(items).toHaveCount(1);await expect(items).toContainText('代码前缀约定');await expect(items).toContainText('通达信公开编号')
      const text=await items.innerText();if(firstText)expect(text).toBe(firstText);firstText=text
    }
  }finally{for(const id of helpers)expect((await page.request.delete('/api/formulas/'+id)).status()).toBe(204)}
})
