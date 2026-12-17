import { expect, test, type Page } from '@playwright/test'
import { gzipSync } from 'node:zlib'
import { replayFactsFixture } from '../server/test/replay-facts-ac.fixture'
import { compactRecording } from '../web/src/recording/compactCodec'
import { validateCompactRecording } from '../web/src/recording/compactValidation'
import { evidencePath } from './runtime'
import { choosePaneIndicator, clickLockedStudioEntry, closeStudio, openStudio, studioEntry, studioRegion } from './support/formula-studio'

const name = '周柱方言对照'
const tdx = 'tdx-a-share-v1'
const src = '量:VOL,VOLSTICK; 周期码:PERIOD,NODRAW; 日期码:DATE,NODRAW;'

async function clean(page: Page) {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  for (const f of (await (await page.request.get('/api/formulas')).json()).formulas) {
    if (f.name === name) expect((await page.request.delete('/api/formulas/'+f.id)).status()).toBe(204)
  }
}
test.beforeEach(({ page }) => clean(page))
test.afterEach(({ page }) => clean(page))

test('DIA-EDGE editing a stored formula preserves its weekly volume, period and date', async ({ page }) => {
  test.setTimeout(90000)
  const created = await page.request.post('/api/formulas', { data: { name, dialect: tdx, source: src, placement: 'sub', enabled: true } })
  expect(created.status()).toBe(201)
  const { id } = await created.json() as { id: number }
  await page.setViewportSize({ width: 1440, height: 940 }); await page.goto('/')
  await expect(page.getByRole('heading', { name: '创建训练', exact: true })).toBeVisible()
  const theme = page.locator('.theme-toggle')
  if (await theme.getAttribute('aria-label') === '切换到浅色主题') await theme.click()
  await expect(theme).toHaveAttribute('aria-label', '切换到深色主题')
  const studio = await openStudio(page)
  await studio.locator('.library-row').filter({ hasText: name }).click()
  await page.screenshot({ path: evidencePath('dialect-editor-light.png'), animations: 'disabled' })
  await closeStudio(page)

  const checkWeeklyChart = async () => {
    const started = await page.request.post('/api/trainings', { data: {
      code: '600519', tier: '1M', start_date: '2026-09-02', initial_cash: 1000000, clock_mode: 'close_only',
    } })
    expect(started.status(), await started.text()).toBe(201)
    await page.goto('/')
    await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled({ timeout: 60000 })
    // 保存启用标记不会把公式挂进训练图；选副图 3，保留 VOL 和 MACD 两个原生窗格。
    await choosePaneIndicator(page, '副图 3', name)
    await page.getByRole('tab', { name: '周K', exact: true }).click()
    const visibleVolume = () => page.evaluate(() => (window as any).__trainerChart?.bars().at(-1)?.volume)
    const edge = (index: number) => page.evaluate(key => (window as any).__trainerChart?.formulaEdges(key)?.last, `FORMULA_${id}_${index}`)
    await expect.poll(visibleVolume).toBe(7622006)
    await expect.poll(() => edge(0)).toBe(76220.0625)
    await expect.poll(() => edge(1)).toBe(6)
    await expect.poll(() => edge(2)).toBe(1260902)
    expect(await page.evaluate(() => (window as any).__trainerChart.indicatorPanes())).toEqual(expect.arrayContaining(['VOL','MACD']))
  }
  await checkWeeklyChart()
  // 训练进行中入口锁定，工作台不挂载。
  await expect(studioEntry(page)).toHaveAttribute('aria-disabled','true')
  await clickLockedStudioEntry(page)
  await expect(page.getByRole('alert').filter({hasText:'训练进行中不能使用公式 IDE'})).toBeVisible()
  await expect(studioRegion(page)).toHaveCount(0)
  await theme.click(); await expect(theme).toHaveAttribute('aria-label','切换到浅色主题')
  await page.screenshot({ path:evidencePath('dialect-week-chart.png'), animations:'disabled' })

  const active = await (await page.request.get('/api/trainings/active')).json()
  expect((await page.request.post(`/api/trainings/${active.training.id}/abandon`)).ok()).toBe(true)
  await page.goto('/')
  const reopened = await openStudio(page)
  await reopened.locator('.library-row').filter({ hasText: name }).click()
  await expect(reopened.locator('.status-validation')).toHaveText('语法通过')
  await expect(reopened.getByText(/口径|通达信 A 股 v1/)).toHaveCount(0)
  await expect(reopened.locator('.status-dialect, .dialect-check')).toHaveCount(0)
  await page.setViewportSize({ width:1024,height:768 })
  await reopened.getByRole('tab', { name: '说明与参数', exact: true }).click()
  const description = '周线输出检查'
  await reopened.getByLabel('说明', { exact: true }).fill(description)
  await page.screenshot({ path:evidencePath('dialect-editor-compact.png'), animations:'disabled' })
  const updated = page.waitForResponse(r => new URL(r.url()).pathname === `/api/formulas/${id}` && r.request().method() === 'PUT')
  await reopened.getByRole('button', { name: '保存', exact: true }).click()
  const saved = await updated
  expect(saved.request().postDataJSON()).toMatchObject({ source: src, description, dialect: tdx })
  expect(saved.ok()).toBe(true)
  expect(await saved.json()).toMatchObject({ id, source: src, description, dialect: tdx })
  await expect(reopened.locator('.library-foot')).toContainText('已保存修改')
  await closeStudio(page)
  await page.setViewportSize({ width:1440,height:940 })
  await checkWeeklyChart()
})

// Warm the page-local library in the studio before importing through the production decoder.
async function openDialectRecording(page:Page, hiddenTime:boolean, variant?: "chart-only" | "empty" | "stock") {
  const result=await page.request.post('/api/formulas',{data:{name,dialect:tdx,source:'日:DATE; 量:VOL;',placement:'sub',enabled:true}})
  expect(result.status()).toBe(201); const { id }=await result.json()
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '创建训练', exact: true })).toBeVisible()
  const studio = await openStudio(page)
  const library = studio.getByRole('complementary', { name: '公式库', exact: true })
  await expect(library.getByRole('button').filter({ has: page.getByText(name, { exact: true }) })).toBeVisible()
  await closeStudio(page)
  await page.getByRole('button',{name:'训练录像',exact:true}).click()
  const file=replayFactsFixture(), first=file.checkpoints[0]!.training!.training, last=file.checkpoints[1]!.training!.training
  if(hiddenTime) first.random={dimension:'random_time',hideTime:true,hideStock:false,remainingBars:10}
  else {first.blind=true;first.currentDate=null;first.code=null;first.name=null}
  last.status='abandoned';last.settleDate=last.currentDate
  if (variant==='chart-only') {
    Object.assign(first,{blind:false, code:'600000', name:'回放样本', clockMode:'close_only', currentPhase:'close', currentDate:'2026-01-02',startDate:'2026-01-02',currentClose:10})
    file.checkpoints[0]!.training!.trades=[]
    file.checkpoints[0]!.chart!.bars=file.checkpoints[0]!.chart!.bars.filter(bar=>bar.date<='2026-01-02')
    file.checkpoints[1]!.training=null // Jan 5 chart is new; Jan 2 metadata is only carried over
  }
  if (variant==='stock') first.random={dimension:'random_stock',hideTime:false,hideStock:true,remainingBars:10}
  const compact=compactRecording(file)
  if(hiddenTime) {
    compact.schemaVersion=3
    for (const entry of compact.resources.trainingMeta) {
      const meta=entry.value
      if(variant==='empty' && meta.status==='running') Reflect.set(meta,'random',{}) // valid old file, incomplete optional field
      meta.tier='RANGE';meta.range={version:1,mode:'random',requestedStart:meta.startDate,requestedEnd:null,
        startDate:meta.startDate,endDate:meta.plannedEnd,barCount:22,sourceFingerprint:'synthetic-disclosure-fixture',notes:[]}
    }
  }
  validateCompactRecording(compact)
  const api:string[]=[]; page.on('request', r=>{if(new URL(r.url()).pathname.startsWith('/api/formulas')) api.push(r.url())})
  await page.getByLabel('导入录制',{exact:true}).setInputFiles({name:'disclosure.gz',mimeType:'application/gzip',buffer:gzipSync(JSON.stringify(compact))})
  await expect(page.getByRole('button',{name:'关闭回放'})).toBeVisible()
  return {api, edge:(i:number)=>page.evaluate(key=>(window as any).__trainerChart?.formulaEdges(key)?.last ?? null,`FORMULA_${id}_${i}`),
    badge:page.getByText('辅助公式（非录像）',{exact:true}), period:(tab:string)=>page.getByRole('tab',{name:tab,exact:true}).click()}
}

test('DIA-REPLAY running blind recordings use only their labels, even after visiting a revealed step', async ({page}) => {
  const p=await openDialectRecording(page,false)
  await p.period('周K'); await expect.poll(()=>p.edge(0)).toBe(1251229); await expect(p.badge).toHaveAttribute('title',/已披露的周标签/)
  await p.period('月K'); await expect.poll(()=>p.edge(0)).toBe(1260101); await expect(p.badge).toHaveAttribute('title',/已披露的月标签/)
  await page.locator('.replay-head h2').click(); await page.keyboard.press('PageDown')
  await expect.poll(()=>p.edge(0)).toBe(1260105); await expect(p.badge).not.toHaveAttribute('title',/标签/)
  await page.keyboard.press('PageUp'); await expect.poll(()=>p.edge(0)).toBe(1260101)
  expect(p.api).toEqual([])
})

test('DIA-REPLAY hidden-time v3 recordings refuse monthly formulas but retain native bars', async ({page}) => {
  const p=await openDialectRecording(page,true)
  await p.period('月K'); await expect.poll(()=>p.edge(0)).toBeNull(); await expect.poll(()=>p.edge(1)).toBeNull()
  await expect(page.getByText(/隐藏时间的训练中月线公式暂不可用/)).toBeVisible(); await expect(page.locator('.replay-chart .chart-host')).toBeVisible()
  await p.period('周K'); await expect.poll(()=>p.edge(0)).toBe(1251229); await expect(p.badge).toHaveAttribute('title',/已披露的周标签/)
  expect(p.api).toEqual([])
})


test('DIA-PROVENANCE a chart-only checkpoint cannot borrow a formerly public monthly calendar', async ({page}) => {
  const p=await openDialectRecording(page,false,'chart-only'); await p.period('月K'); await expect.poll(()=>p.edge(0)).toBe(1260102)
  await page.locator('.replay-head h2').click(); await page.keyboard.press('PageDown')
  await expect.poll(()=>p.edge(0)).toBeNull(); await expect.poll(()=>p.edge(1)).toBeNull()
  await expect(page.getByText(/未记录该步的时间披露状态/)).toBeVisible()
  await p.period('周K'); await expect.poll(()=>p.edge(0)).toBeNull()
  // Formula failure is atomic, but the recorded candles remain available.
  await expect(page.locator('.replay-chart .chart-host')).toBeVisible(); expect(p.api).toEqual([])
})

test('DIA-PROVENANCE incomplete random disclosure refuses the month while random stock still plots it', async ({page}) => {
  const exposed=await openDialectRecording(page,true,'stock');await exposed.period('月K'); await expect.poll(()=>exposed.edge(0)).toBe(1260103)
  expect(exposed.api).toEqual([]); await page.getByRole('button',{name:'关闭回放'}).click(); await clean(page)
  const unknown=await openDialectRecording(page,true,'empty');await unknown.period('月K')
  await expect.poll(()=>unknown.edge(0)).toBeNull(); await expect.poll(()=>unknown.edge(1)).toBeNull()
  await expect(page.getByText(/未记录该步的时间披露状态/)).toBeVisible(); await unknown.period('周K'); await expect.poll(()=>unknown.edge(0)).toBeNull(); expect(unknown.api).toEqual([])
})
