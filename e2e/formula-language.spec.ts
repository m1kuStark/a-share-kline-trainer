import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'
import { clickLockedStudioEntry, closeStudio, openStudio } from './support/formula-studio'

const helper='M9_AffineProbe', name='语言组合验证'
const source=`倍率:=1+1;\n; {布局对照} 结果:"${helper}.值"(倍率)\n - C, COLORRED;\n披露:"${helper}.剩余"(倍率), NODRAW;`
async function clean(page:Page) {
  const active=(await (await page.request.get('/api/trainings/active')).json()).training
  if(active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).status()).toBe(200)
  for(const f of (await (await page.request.get('/api/formulas')).json()).formulas) if([helper,name].includes(f.name)) expect((await page.request.delete(`/api/formulas/${f.id}`)).status()).toBe(204)
}
test.beforeEach(({page})=>clean(page)); test.afterEach(({page})=>clean(page))
test('LANG-EDGE editor saves reopens and plots a composed formula as training advances', async ({page})=>{
  test.setTimeout(180_000)
  await page.setViewportSize({width:1440,height:940}); await page.goto('/')
  await expect(page.getByRole('heading',{name:'创建训练',exact:true})).toBeVisible()
  const theme=page.locator('.theme-toggle')
  if(await theme.getAttribute('aria-label')==='切换到浅色主题') await theme.click()
  await expect(theme).toHaveAttribute('aria-label','切换到深色主题')
  // 训练进行中公式 IDE 被锁定（V14-FORMULA-LOCK-01）：组合公式与其辅助式都在开训前存好，
  // 再让训练页按同一份已保存公式挂图；原先训练步内的「公式预览」读数改由挂图边值断言（同一组数值）。
  const studio=await openStudio(page)
  await studio.getByRole('button',{name:'+ 副图',exact:true}).click()
  await studio.getByLabel('公式名称',{exact:true}).fill(helper)
  await studio.getByLabel('公式源码',{exact:true}).fill('值:C*Scale+1; 剩余:CURRBARSCOUNT;')
  await studio.getByRole('tab',{name:'说明与参数',exact:true}).click()
  await studio.getByRole('checkbox',{name:/在图表启用/}).uncheck()
  await studio.getByRole('button',{name:'+ 添加参数',exact:true}).click()
  const row=studio.locator('.parameter-row').last(), inputs=row.locator('input')
  for(const [index,value] of [['0','Scale'],['1','1'],['2','6'],['3','4']] as const) await inputs.nth(Number(index)).fill(value)
  const firstWrite=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/formulas' && r.request().method()==='POST')
  await studio.getByRole('button',{name:'保存',exact:true}).click()
  expect((await firstWrite).status()).toBe(201)
  await expect(studio.locator('.library-foot')).toContainText('已保存新公式')

  await studio.getByRole('button',{name:'+ 主图',exact:true}).click()
  await studio.getByLabel('公式名称',{exact:true}).fill(name)
  await studio.getByLabel('公式源码',{exact:true}).fill(source)
  await studio.getByRole('button',{name:'校验',exact:true}).click()
  await expect(studio.locator('.status-validation')).toContainText('语法通过')
  const secondWrite=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/formulas' && r.request().method()==='POST')
  await studio.getByRole('button',{name:'保存',exact:true}).click()
  const savedResponse=await secondWrite
  expect(savedResponse.status()).toBe(201)
  const {id}=await savedResponse.json() as {id:number}
  await expect(studio.locator('.library-foot')).toContainText('已保存新公式')
  const saved=(await (await page.request.get('/api/formulas')).json()).formulas
  expect(saved.find((f:{name:string})=>f.name===helper)?.parameters).toEqual([{name:'Scale',min:1,max:6,defaultValue:4}])
  await closeStudio(page)

  const started=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1M',start_date:'2025-01-02',initial_cash:1000000,clock_mode:'close_only'}})
  expect(started.status(),await started.text()).toBe(201)
  const firstDay=(await started.json()).training.currentDate as string
  await page.goto('/')
  await expect(page.getByRole('button',{name:'刷新图表',exact:true})).toBeEnabled({timeout:60000})
  await expect(page.getByRole('status').filter({hasText:'正在记录'})).toBeVisible()
  const close=()=>page.evaluate(()=>(window as any).__trainerChart?.bars().at(-1)?.close as number)
  const day=()=>page.evaluate(()=>(window as any).__trainerChart?.bars().at(-1)?.date as string)
  await expect.poll(day).toBe(firstDay); const initial=await close(); expect(initial).toBeGreaterThan(0)
  const edge=(index=0)=>page.evaluate(key=>(window as any).__trainerChart?.formulaEdges(key)?.last as number,`FORMULA_${id}_${index}`)
  const disclosed=()=>edge(1)
  const mainPane=()=>page.evaluate(key=>(window as any).__trainerChart?.formulaIndicators()?.find((f:{name:string})=>f.name===key)?.paneId,`FORMULA_${id}_0`)
  await expect.poll(edge).toBeCloseTo(initial+1,8); await expect.poll(disclosed).toBe(1); await expect.poll(mainPane).toBe('candle_pane')
  // 训练进行中入口锁定：训练页不能改公式，工作台不挂载。
  const entry=page.getByRole('button',{name:'公式工作台',exact:true})
  await expect(entry).toHaveAttribute('aria-disabled','true')
  await clickLockedStudioEntry(page); await expect(page.getByRole('alert').filter({ hasText: '训练进行中不能使用公式 IDE' })).toBeVisible()
  await expect(page.getByRole('region',{name:'公式工作台',exact:true})).toHaveCount(0)
  await theme.click(); await expect(theme).toHaveAttribute('aria-label','切换到浅色主题')
  await expect(page.getByRole('status').filter({hasText:'正在记录'})).toBeVisible()
  const advance=page.waitForResponse(r=>r.request().method()==='POST' && /\/api\/trainings\/\d+\/next$/.test(new URL(r.url()).pathname))
  await page.getByRole('button',{name:'推进下一日',exact:true}).click()
  const advanced=await (await advance).json()
  const nextDay=advanced.snapshot.training.currentDate, next=advanced.bar.close
  expect(nextDay).toBe('2025-01-03'); expect(next).not.toBe(initial); await expect.poll(day).toBe(nextDay); await expect.poll(close).toBe(next)
  await expect.poll(edge).toBeCloseTo(next+1,8); await expect.poll(disclosed).toBe(1)
  const panes=await page.evaluate(()=>(window as any).__trainerChart.indicatorPanes()); expect(panes).toEqual(expect.arrayContaining(['candle_pane','VOL','MACD']))
  const toolbox=page.locator('.draw-toolbar-toggle'); if(await toolbox.getAttribute('aria-pressed')==='true') await toolbox.click()
  await page.screenshot({path:evidencePath('composed-training.png'),animations:'disabled'})
  await page.getByRole('button',{name:'放弃训练',exact:true}).click(); await page.getByRole('button',{name:'确认放弃',exact:true}).click()
  await expect(page.getByRole('heading',{name:'创建训练',exact:true})).toBeVisible()

  // 训练结束后重开工作台：保存的源码还在（训练中不允许重开）。
  const reopened=await openStudio(page)
  await reopened.locator('.library-row').filter({hasText:name}).click()
  await expect(reopened.getByLabel('公式源码',{exact:true})).toContainText('披露:')
  await page.setViewportSize({width:1024,height:768}); await reopened.getByLabel('公式源码',{exact:true}).scrollIntoViewIfNeeded(); await expect(reopened.getByLabel('公式源码',{exact:true})).toBeInViewport()
  await page.screenshot({path:evidencePath('composed-editor-compact.png'),animations:'disabled'})
  await closeStudio(page)
  await page.setViewportSize({width:1440,height:940})

  await page.getByRole('button',{name:'训练录像',exact:true}).click(); await page.locator('.recording-history-item').first().click()
  await expect(page.getByText('辅助公式（非录像）',{exact:true})).toBeVisible(); await expect.poll(day).toBe(firstDay); await expect.poll(edge).toBeCloseTo(initial+1,8)
  await expect.poll(disclosed).toBe(1); await expect.poll(mainPane).toBe('candle_pane')
  await page.getByRole('button',{name:'下一日',exact:true}).click(); await expect.poll(day).toBe(nextDay); await expect.poll(edge).toBeCloseTo(next+1,8)
  await expect.poll(disclosed).toBe(1); await expect.poll(mainPane).toBe('candle_pane')
  await page.screenshot({path:evidencePath('composed-replay.png'),animations:'disabled'})
})
