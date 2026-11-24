import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'
import type { TradeView } from '../web/src/api'

const toggle = (page: Page) => page.getByRole('button', { name: '主图成交标记', exact: true })
const rail = (page: Page) => page.locator('.trade-marker-badge')
async function start(page: Page, startDate = '2025-01-02') {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post(`/api/trainings/${active.id}/abandon`)
  const response = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', start_date: startDate, initial_cash: 100_000_000 } })
  expect(response.status()).toBe(201)
  return (await response.json()).training.id as number
}
// Read the composited chart pixels, not the overlay count or its template.
async function hasArrow(page: Page, timestamp: number, trade: TradeView, mirror = false) {
  const p = await page.evaluate(({ timestamp, trade, mirror }) => {
    const hook = (window as any).__trainerChart
    const real = trade.chartPrice ?? trade.price
    const value = mirror ? 2 * hook.bars()[0].close - real : real
    return hook.pointToPixel(timestamp, value)
  }, { timestamp, trade, mirror })
  const png = (await page.locator('.chart-host').screenshot({ scale: 'css' })).toString('base64')
  return page.evaluate(async ({ png, p, buy }) => {
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0))
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!
    ctx.drawImage(image, 0, 0); image.close()
    const dir = buy ? 1 : -1
    const [x,y] = [Math.round(p.x) - dir * 4, Math.round(p.y) + dir * 4]
    const [r,g,b] = ctx.getImageData(x, y, 1, 1).data
    return buy ? r === 232 && g === 137 && b === 24 : r === 36 && g === 166 && b === 217
  }, { png, p, buy: trade.side === 'buy' })
}

async function outsideWick(page:Page, timestamp:number, trade:TradeView) {
  const badge=page.locator(`.trade-marker-badge[data-side="${trade.side}"]`)
  if (await badge.count() !== 1) return false
  return badge.evaluate((el,{timestamp, side})=>{
    const h=(window as any).__trainerChart, bar=h.bars().find((b:any)=>b.timestamp===timestamp)
    if (!bar) return false
    const host=document.querySelector('.chart-host')!.getBoundingClientRect(), rect=el.getBoundingClientRect()
    const p=h.pointToPixel(timestamp,side==='buy'?bar.low:bar.high)
    const gap=side==='buy'?rect.top-host.top-p.y:p.y-(rect.bottom-host.top)
    return Math.abs(rect.left+rect.width/2-host.left-p.x)<1 && gap>=2 && gap<=5
  },{timestamp,side:trade.side})
}
test('places visible markers outside confirmed wicks and retains details with markers off', async ({ page }) => {
  test.setTimeout(120_000)
  const id = await start(page)
  for (const [path, data] of [['trade',{side:'buy',weightPct:10}],['next',{}],['trade',{side:'sell',shares:100}]] as const) {
    expect((await page.request.post(`/api/trainings/${id}/${path}`, {data})).ok()).toBe(true)
  }
  const { trades } = await (await page.request.get(`/api/trainings/${id}/bars?tf=1D`)).json() as { trades: TradeView[] }
  expect(trades.map(t => t.side)).toEqual(['buy','sell'])
  await page.goto('/'); await expect(rail(page)).toHaveCount(2)
  const advances: string[] = []
  page.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/next')) advances.push(req.url()) })
  // A native button inside the inert startup grid cannot receive keyboard focus.
  await expect(page.locator('.training-grid[inert]')).toHaveCount(0)
  await expect(toggle(page)).toHaveAttribute('aria-pressed','true')
  await toggle(page).focus(); await expect(toggle(page)).toBeFocused(); await page.keyboard.press('Space')
  await expect(toggle(page)).toHaveAttribute('aria-pressed','false'); await expect(rail(page)).toHaveCount(0); await page.keyboard.press('Space')
  await expect(page.locator('.training-current-date')).toContainText('2025-01-03')
  for (const [tab, timestamps] of [['日K',['2025-01-02','2025-01-03']], ['周K',['2024-12-30','2024-12-30']], ['月K',['2025-01-01','2025-01-01']]] as const) {
    await page.getByRole('tab', { name: tab, exact: true }).click()
    for (const [i, t] of trades.entries()) {
      const ts = Date.parse(timestamps[i]+'T00:00:00Z')
      try { await expect.poll(() => outsideWick(page,ts,t), { message: `${tab} ${t.side} ${t.date}` }).toBe(true) }
      catch (error) {
        const diag = await page.evaluate(({ts,t}) => { const h=(window as any).__trainerChart; return { last:h.bars().slice(-3), point:h.pointToPixel(ts,t.chartPrice??t.price), count:h.overlayCount('bsMark'), panes:h.panes() } }, {ts,t})
        console.log('FILL_DIAG', JSON.stringify({tab,t,ts,...diag})); await page.locator('.chart-host').screenshot({path:evidencePath('fill-diagnostic.png')}); throw error
      }
    }
  }
  await page.getByRole('tab', { name:'周K',exact:true }).click()
  await page.getByRole('button',{ name:'切换到浅色主题',exact:true }).click()
  for (const t of trades) await expect.poll(() => outsideWick(page,Date.parse('2024-12-30T00:00:00Z'),t)).toBe(true)
  await page.screenshot({path:evidencePath('fill-markers-week-light.png')})
  await page.getByRole('button',{ name:'切换到深色主题',exact:true }).click()
  await page.getByRole('tab', { name:'日K',exact:true }).click()
  const ts = Date.parse('2025-01-02T00:00:00Z')
  await page.getByRole('button',{name:'多空反转',exact:true}).click()
  await expect.poll(() => outsideWick(page,ts,trades[0])).toBe(true)
  await page.getByRole('button',{name:'多空反转',exact:true}).click()
  await page.screenshot({path:evidencePath('fill-markers-training.png')})
  await toggle(page).click(); await expect.poll(() => outsideWick(page,ts,trades[0])).toBe(false)
  await expect(rail(page)).toHaveCount(0); await page.getByRole('button',{name:'成交与笔记'}).click()
  await expect(page.locator('.trade-marker-details')).toBeVisible()
  expect(advances).toEqual([])
  expect(await page.evaluate(() => (window as any).__trainerChart.drawings())).toHaveLength(0)
})

test('replay paints only fills already present in the current frame', async ({ page }) => {
  test.setTimeout(120_000)
  const id = await start(page); await page.goto('/')
  await page.getByRole('button',{ name:'推进下一日',exact:true }).click()
  await expect(page.locator('.training-current-date')).toContainText('2025-01-03')
  await page.getByRole('button',{ name:'买入',exact:true }).click(); await expect(rail(page)).toHaveCount(1)
  const trade: TradeView = (await (await page.request.get(`/api/trainings/${id}/bars?tf=1D`)).json()).trades[0]
  const done = page.waitForEvent('download'); await page.getByRole('button',{ name:'导出录制',exact:true }).click()
  const file = evidencePath('fill-recording.json.gz'); await (await done).saveAs(file)
  await page.getByRole('button',{ name:'训练录像',exact:true }).click(); await page.getByLabel('导入录制',{exact:true}).setInputFiles(file)
  await expect(page.getByRole('button',{name:'关闭回放'})).toBeVisible()
  const firstDay = page.getByRole('button',{name:'回到第一天'})
  if (await firstDay.isEnabled()) await firstDay.click()
  await expect(firstDay).toBeDisabled()
  await expect(page.getByRole('button', { name:'下一日',exact:true })).toBeEnabled()
  await toggle(page).focus(); await expect(toggle(page)).toBeFocused(); await page.keyboard.press('Space')
  await expect(toggle(page)).toHaveAttribute('aria-pressed','false'); await expect(firstDay).toBeDisabled(); await page.keyboard.press('Space')
  await page.getByRole('button',{name:'跳到最后一天'}).click(); await expect(rail(page)).toHaveCount(1)
  const ts = Date.parse('2025-01-03T00:00:00Z')
  await expect.poll(() => outsideWick(page,ts,trade)).toBe(true)
  await rail(page).click(); const panel=page.locator('.trade-marker-details'); await panel.getByRole('tab',{name:'笔记'}).click(); await expect(panel.getByText(/只读回放/)).toBeVisible(); await expect(panel.locator('textarea')).toHaveCount(0)
  await page.getByRole('button',{name:'回到第一天'}).click(); await expect(rail(page)).toHaveCount(0)
  await expect.poll(() => outsideWick(page,ts,trade)).toBe(false)
})

test('uses the adjusted chart price after a dividend on demand and keeps the raw fill price in details', async ({ page }) => {
  const id = await start(page, '2024-12-19')
  expect((await page.request.post(`/api/trainings/${id}/trade`, { data: { side: 'buy', shares: 100 } })).ok()).toBe(true)
  expect((await page.request.post(`/api/trainings/${id}/next`)).ok()).toBe(true)
  const trades: TradeView[] = (await (await page.request.get(`/api/trainings/${id}/bars?tf=1D`)).json()).trades
  expect(trades).toHaveLength(1)
  const [trade] = trades
  expect(trade.date).toBe('2024-12-19')
  expect(trade.price - trade.chartPrice!).toBeCloseTo(23.882, 2)
  await page.goto('/')
  await rail(page).click(); await page.getByRole('button',{name:'定位成交价'}).click()
  const timestamp = Date.parse('2024-12-19T00:00:00Z')
  await expect.poll(() => hasArrow(page, timestamp, trade)).toBe(true)
  expect(await hasArrow(page, timestamp, { ...trade, chartPrice: trade.price })).toBe(false)
  const price = page.locator('.trade-marker-details .details-facts div', { hasText: '成交价' }).locator('dd')
  await expect(price).toHaveText(`${trade.price.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 元`)
})
