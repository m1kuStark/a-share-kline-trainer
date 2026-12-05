import { expect, test, type Page } from '@playwright/test'
import { gzipSync } from 'node:zlib'
import { replayFactsFixture } from '../server/test/replay-facts-ac.fixture'
import { compactRecording } from '../web/src/recording/compactCodec'
import { validateCompactRecording } from '../web/src/recording/compactValidation'
import { evidencePath } from './runtime'

const name = '周柱方言对照'
const legacy = 'trainer-legacy', tdx = 'tdx-a-share-v1'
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

test('DIA-EDGE editor previews saves reopens and plots the selected units', async ({ page }) => {
  test.setTimeout(90000)
  const started = await page.request.post('/api/trainings', { data: {
    code: '600519', tier: '1M', start_date: '2026-09-02', initial_cash: 1000000, clock_mode: 'close_only',
  } })
  expect(started.status(), await started.text()).toBe(201)
  await page.setViewportSize({ width: 1440, height: 940 }); await page.goto('/')
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled({ timeout: 60000 })
  const toolbox = page.locator('.draw-toolbar-toggle'), theme = page.locator('.theme-toggle')
  if (await toolbox.getAttribute('aria-pressed') === 'true') await toolbox.click()
  if (await theme.getAttribute('aria-label') === '切换到浅色主题') await theme.click()
  await expect(theme).toHaveAttribute('aria-label', '切换到深色主题')
  const weekly = page.getByRole('tab', { name: '周K', exact: true })
  await weekly.click()
  const visibleVolume = () => page.evaluate(() => (window as any).__trainerChart?.bars().at(-1)?.volume)
  await expect.poll(visibleVolume).toBe(7622006)

  const manage = page.getByRole('button', { name: '公式管理', exact: true }), editor = page.getByRole('dialog')
  const button = (label: string) => editor.getByRole('button', { name: label, exact: true })
  const dialect = editor.getByLabel('公式口径', { exact: true }), resultPanel = editor.getByLabel('公式预览', { exact: true })
  await manage.click(); await button('新建').click()
  await editor.getByLabel('公式名称').fill(name); await editor.getByLabel('公式源码').fill(src)
  await expect(dialect).toHaveValue(legacy)
  async function preview(volume: number, period: number, date: number) {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas/evaluate')
    await button('预览').click(); const result = await (await response).json()
    expect(result.ok).toBe(true)
    expect(result.outputs.map((o: { data:number[] }) => o.data.at(-1))).toEqual([volume,period,date])
    await expect(resultPanel).toContainText(`量（${volume.toFixed(3)}）`)
  }
  await preview(7622006,102,20260831); await dialect.selectOption(tdx)
  await expect(resultPanel).toHaveCount(0); await preview(76220.0625,6,1260902)
  await dialect.scrollIntoViewIfNeeded(); await page.screenshot({ path:evidencePath('dialect-editor-light.png'), animations:'disabled' })
  await resultPanel.scrollIntoViewIfNeeded(); await page.screenshot({ path:evidencePath('dialect-week-preview.png'), animations:'disabled' })
  await button('保存新公式').click(); await expect(editor.locator('.settings-saved')).toContainText('已保存')
  const item = editor.getByRole('button', { name:new RegExp(name) }), id = await item.getAttribute('data-formula-id'); expect(id).toBeTruthy()
  await button('关闭').click()
  const edge = (index:number) => page.evaluate(key => (window as any).__trainerChart?.formulaEdges(key)?.last,`FORMULA_${id}_${index}`)
  await expect.poll(() => edge(0)).toBe(76220.0625); await expect.poll(() => edge(1)).toBe(6); await expect.poll(() => edge(2)).toBe(1260902)
  expect(await page.evaluate(() => (window as any).__trainerChart.indicatorPanes())).toEqual(expect.arrayContaining(['VOL','MACD']))
  await theme.click(); await expect(theme).toHaveAttribute('aria-label','切换到浅色主题')
  await page.screenshot({ path:evidencePath('dialect-week-chart.png'), animations:'disabled' })

  await page.reload(); await manage.click(); await item.click(); await expect(dialect).toHaveValue(tdx)
  await page.setViewportSize({ width:1024,height:768 }); await dialect.scrollIntoViewIfNeeded(); await expect(dialect).toBeInViewport()
  await page.screenshot({ path:evidencePath('dialect-editor-compact.png'), animations:'disabled' })
  // Saving only the dialect must also invalidate the live chart computation.
  await dialect.selectOption(legacy); await button('保存修改').click(); await expect(editor.locator('.settings-saved')).toContainText('已保存修改'); await button('关闭').click()
  await weekly.click(); await expect.poll(visibleVolume).toBe(7622006); await expect.poll(() => edge(0)).toBe(7622006)
})

// Import through the production decoder and warm the page-local library through Settings.
async function openDialectRecording(page:Page, hiddenTime:boolean, variant?: "chart-only" | "empty" | "stock") {
  const result=await page.request.post('/api/formulas',{data:{name,dialect:tdx,source:'日:DATE; 量:VOL;',placement:'sub',enabled:true}})
  expect(result.status()).toBe(201); const { id }=await result.json()
  await page.goto('/'); await page.getByRole('button',{name:'训练默认设置'}).click()
  const settings=page.getByRole('dialog',{name:'训练默认设置'}); await settings.getByRole('button',{name:'公式指标'}).click()
  await expect(settings.getByLabel('公式列表')).toContainText(name); await settings.getByRole('button',{name:'关闭',exact:true}).click()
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
