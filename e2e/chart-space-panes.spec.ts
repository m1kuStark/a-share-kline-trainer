import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

async function openTraining(page: Page, height: number) {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const created = await page.request.post('/api/trainings', {data:{code:'600519',tier:'1Y',start_date:'2025-01-02',initial_cash:100000000}})
  expect(created.status()).toBe(201)
  await page.setViewportSize({width:1280,height}); await page.goto('/')
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
}
const heightOf = (page:Page, name:string) => page.evaluate(n=>(window as any).__trainerChart.panes().find((p:any)=>p.name===n)?.height,name)

test('protects the candle on short windows and leaves a single subchart at its default', async ({page}) => {
  await openTraining(page,560)
  await expect.poll(()=>heightOf(page,'candle_pane')).toBeGreaterThanOrEqual(230)
  for (const name of ['VOL','MACD','KDJ']) await expect.poll(()=>heightOf(page,name)).toBeLessThan(100)
  for (const [pane, current] of [['副图 1', '成交量 VOL'], ['副图 3', 'KDJ']]) {
    await page.getByRole('button', { name: `切换${pane}指标，当前 ${current}`, exact: true }).click()
    const menu = page.getByRole('menu', { name: `${pane}指标`, exact: true })
    await expect(menu).toBeVisible()
    await menu.getByRole('menuitemradio', { name: '留空', exact: true }).click()
  }
  await page.reload()
  await expect.poll(()=>page.evaluate(()=>(window as any).__trainerChart?.panes()?.map((p:any)=>p.name))).toEqual(['candle_pane','MACD'])
  await expect.poll(()=>heightOf(page,'MACD')).toBe(100)
})

async function dragVolume(page:Page) {
  const before = await heightOf(page,'VOL')
  const separator = page.locator('.chart-host div[style*="cursor: ns-resize"][style*="height: 7px"]').first()
  const r = (await separator.boundingBox())!
  const x = r.x + r.width*.65, y = r.y + r.height/2
  await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x,y-34,{steps:8}); await page.mouse.up()
  await expect.poll(()=>heightOf(page,'VOL')).toBeGreaterThan(before + 20)
  return heightOf(page,'VOL')
}

test('keeps manual heights on training resize and across day changes in read-only replay', async ({page}) => {
  await openTraining(page,900)
  await expect.poll(()=>heightOf(page,'VOL')).toBe(108)
  const dragged = await dragVolume(page)
  await page.setViewportSize({width:1320,height:930}); await expect.poll(()=>heightOf(page,'VOL')).toBe(dragged)
  await page.getByRole('button',{name:'推进下一日',exact:true}).click()
  await expect(page.locator('.training-current-date')).toContainText('2025-01-03')
  const download = page.waitForEvent('download'); await page.getByRole('button',{name:'导出录制'}).click()
  const file=evidencePath('dragged-height.json.gz'); await (await download).saveAs(file)
  await page.getByRole('button',{name:'训练录像',exact:true}).click(); await page.getByLabel('导入录制',{exact:true}).setInputFiles(file)
  await expect(page.getByRole('button',{name:'关闭回放'})).toBeVisible()
  // Daily export intentionally stores paneHeights: {}; playback owns its viewport.
  const first=page.getByRole('button',{name:'回到第一天'}); if(await first.isEnabled()) await first.click()
  await expect.poll(()=>heightOf(page,'VOL')).toBe(100)
  const replayHeight=await dragVolume(page)
  await page.getByRole('button',{name:'跳到最后一天'}).click()
  await expect.poll(()=>heightOf(page,'VOL')).toBe(replayHeight)
})
