import { expect, test, type Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { evidencePath } from './runtime'

async function start(page: Page, random = false) {
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  const data = random ? { code: '600519', dimension: 'random_time', window_bars: 40, initial_cash: 100_000_000 }
    : { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000 }
  const create = await page.request.post(`/api/trainings${random ? '/random' : ''}`, { data })
  expect(create.status()).toBe(201)
  const { training: { id } } = await create.json()
  for (const shares of [100, 200]) expect((await page.request.post(`/api/trainings/${id}/trade`, { data: { side: 'buy', shares } })).ok()).toBe(true)
  const snap = await (await page.request.get(`/api/trainings/${id}`)).json()
  await page.goto('/')
  await expect(page.locator('.trade-marker-badge')).toHaveText('B2')
  return { id, trades: snap.trades as Array<{seq:number;date:string}> }
}

const panel = (p: Page) => p.locator('.trade-marker-details')
const ledger = (p: Page) => p.getByRole('button', { name: '成交与笔记' })
const calendar = /\d{4}-\d{2}-\d{2}/

test('random time masks marker names and trade rows without losing selection or price projection', async ({page}) => {
  const { id, trades } = await start(page, true)
  const badge = page.locator('.trade-marker-badge')
  const [first, second] = trades
  const revealed = (await (await page.request.post(`/api/trainings/${id}/reveal`)).json()).training.startDate
  expect(first.date).not.toBe(revealed)
  const name = await badge.getAttribute('aria-label')
  expect.soft(name).not.toMatch(calendar)
  expect.soft((await badge.getAttribute('title')) ?? '').not.toMatch(calendar)
  await badge.focus(); await page.keyboard.press('Enter')
  const rows = panel(page).locator('.details-list button')
  await rows.nth(1).click()
  const dateFact = panel(page).locator('.details-facts div').filter({has: page.getByText('日期',{exact:true})}).locator('dd')
  expect.soft(await rows.allTextContents()).toEqual([expect.not.stringMatching(calendar), expect.not.stringMatching(calendar)])
  expect.soft(await dateFact.innerText()).toBe('******')
  await expect(panel(page).locator('.details-facts')).toContainText(`#${second.seq}`)
  await panel(page).getByRole('button', { name:'定位成交价' }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.overlayCount('bsMark'))).toBe(1)
  await page.screenshot({path:evidencePath('random-time-masked.png')})
  await panel(page).getByRole('button',{name:'关闭',exact:true}).click()
  await page.getByRole('button',{name:'显示被隐藏的信息'}).click()
  await page.getByRole('dialog',{name:'显示随机训练隐藏信息'}).getByRole('button',{name:'确认显示',exact:true}).click()
  await expect(badge).toHaveAccessibleName(new RegExp(revealed))
  await ledger(page).click(); await rows.nth(1).click(); await expect(dateFact).toHaveText(revealed)
  await expect(rows.nth(1)).toContainText(revealed)
  await panel(page).getByRole('button',{name:'关闭',exact:true}).click()
  await page.getByRole('button',{name:'恢复星号遮蔽'}).click(); await ledger(page).click()
  await expect(dateFact).toHaveText('******'); await expect(panel(page)).not.toContainText(calendar)
})

test('chart actions clear the candle legend at 1024 without reserving a new chart row', async ({page}) => {
  await page.setViewportSize({width:1024,height:680}); await start(page)
  const rects = await page.evaluate(() => {
    const box = (s:string) => document.querySelector(s)!.getBoundingClientRect().toJSON()
    return { plot:box('.chart-host canvas'), controls:box('.chart-view-controls'), frame:box('.chart-frame'), host:box('.chart-host') }
  })
  expect(rects.host.height).toBe(rects.frame.height)
  expect(rects.controls.bottom, 'no chart action should cover the first canvas legend row').toBeLessThanOrEqual(rects.plot.top)
  await ledger(page).click(); await expect(panel(page).locator('.details-list li')).toHaveCount(2)
})

test('hides a partially offscreen candle badge but retains every execution in the ledger', async ({page}) => {
  const {trades} = await start(page)
  const badge = page.locator('.trade-marker-badge'), layer = page.locator('.trade-marker-layer')
  const width = (await badge.boundingBox())!.width
  const plot = (await layer.boundingBox())!, ts = Date.parse(`${trades[0].date}T00:00:00Z`)
  const anchor = () => page.evaluate(t => (window as any).__trainerChart.pointToPixel(t, 1).x as number, ts)
  await page.locator('.chart-host').focus()
  // Shift+Left pans by one real bar. Stop when the candle is still inside but its badge wouldn't fit.
  for (let i = 0; i < 12; i++) {
    const x = await anchor()
    if (plot.width - x < width / 2) break
    await page.keyboard.press('Shift+ArrowLeft')
    await expect.poll(anchor).toBeGreaterThan(x)
  }
  const gap = plot.width - await anchor()
  expect(gap).toBeGreaterThanOrEqual(0); expect(gap).toBeLessThan(width / 2)
  const center = await anchor()
  writeFileSync(evidencePath('badge-edge.json'), JSON.stringify({plotWidth:plot.width,center,badgeWidth:width,unclippedRight:center+width/2},null,2))
  await expect(badge).toHaveCount(0)
  await ledger(page).click(); await expect(panel(page).locator('.details-list li')).toHaveCount(trades.length)
  await panel(page).locator('.details-list button').nth(1).click(); await expect(panel(page).locator('.details-facts')).toContainText(`#${trades[1].seq}`)
})
