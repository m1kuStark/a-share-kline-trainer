import { openDrawingPanel } from './training-flow'
import { test, expect, type Page, type Browser } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { evidencePath } from './runtime'

async function verifySpace(page: Page, browser: Browser, width: number, height: number) {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const create = await page.request.post('/api/trainings',{data:{code:'600519',tier:'1Y',start_date:'2025-01-02',initial_cash:100_000_000}})
  expect(create.status()).toBe(201); const id=(await create.json()).training.id
  for(const [path,data] of [['trade',{side:'buy',shares:100}],['trade',{side:'buy',shares:200}],['next',{}],['trade',{side:'sell',shares:100}]] as const) expect((await page.request.post(`/api/trainings/${id}/${path}`,{data})).ok()).toBe(true)
  await page.setViewportSize({width,height}); await page.goto('/'); await expect(page.locator('.trade-marker-badge')).toHaveCount(2)
  await page.evaluate(async()=>{await document.fonts.ready; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))})
  const sizes=await page.evaluate(()=>{
    const h=(window as any).__trainerChart, host=document.querySelector('.chart-host')!, bar=h.bars().at(-1), pt=h.pointToPixel(bar.timestamp,bar.close)
    const main=host.querySelector('canvas')!.getBoundingClientRect(), box=host.getBoundingClientRect()
    return {frameHeight:document.querySelector('.chart-frame')!.clientHeight,hostHeight:box.height,mainHeight:main.height,plotWidth:main.width,axisWidth:box.width-main.width,rightGap:main.right-box.x-pt.x,rail:document.querySelector('.trade-marker-rail')?.clientHeight??0,ticks:h.yAxisTicks(),panes:h.panes(),axes:h.axisLabels?.().map((a:any)=>{const ctx=document.createElement('canvas').getContext('2d')!;ctx.font=`${a.style.weight} ${a.style.size}px ${a.style.family}`;return {pane:a.pane,width:a.width,ticks:a.ticks,required:Math.max(...a.ticks.map((t:string)=>ctx.measureText(t).width))+a.style.marginStart+a.style.marginEnd+3}}),date:bar.date}
  });writeFileSync(evidencePath(`size-${width}.json`),JSON.stringify({width,height,edge:browser.version(),...sizes},null,2)); await page.screenshot({path:evidencePath(`space-${width}.png`)})
  expect(sizes.hostHeight).toBe(sizes.frameHeight); expect(sizes.rightGap).toBeLessThan(45)
  expect(sizes.axes.find((a:any)=>a.pane==='MACD').ticks.some((t:string)=>t.startsWith('-'))).toBe(true); expect(sizes.ticks.some((t:string)=>t.length>=8)).toBe(true); for(const a of sizes.axes) expect(a.required,a.pane).toBeLessThanOrEqual(a.width+1)
  for (const name of ['VOL','MACD','KDJ']) expect(sizes.panes.find((p:any)=>p.name===name).height,name).toBeGreaterThan(100)
  expect(sizes.mainHeight).toBeGreaterThanOrEqual(230); expect(sizes.axisWidth).toBeLessThan(62)
  if (width === 1440) {
    await openDrawingPanel(page)
    await page.getByRole('button', { name: '折叠画线工具条' }).click()
    await expect(page.getByRole('button', {name:'展开画线工具条'})).toBeVisible()
    await page.locator('.chart-host').focus()
    for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowUp')
    await expect.poll(() => page.evaluate(() => {const r=(window as any).__trainerChart.visibleRange();return r.to-r.from})).toBeLessThan(55)
    await expect(page.locator('.trade-marker-badge')).toHaveCount(2)
    await page.mouse.move(8,8)
    await page.screenshot({path:evidencePath('wicks-zoom-1440.png')})
  }
  const snapshot = await page.request.get(`/api/trainings/${id}`)
  expect(snapshot.ok()).toBe(true)
  const trades: Array<{seq:number; date:string; side:string; shares:number}> = (await snapshot.json()).trades
  expect(trades.map(t => [t.side, t.shares])).toEqual([['buy', 100], ['buy', 200], ['sell', 100]])
  const [first, second, sale] = trades
  expect(first.date).toBe(second.date); expect(sale.date).not.toBe(first.date)
  const b = page.locator('.trade-marker-badge[data-side="buy"][data-count="2"]')
  const sell = page.locator('.trade-marker-badge[data-side="sell"][data-count="1"]')
  await expect(b).toHaveText('B2'); await expect(sell).toHaveText('S')
  await expect(page.getByRole('button', {name:'主图成交标记'})).toHaveCount(0)
  await expect(page.getByRole('button', {name:'成交与笔记', exact:true})).toHaveCount(0)
  await expect.poll(() => b.evaluate(el => {
    const r = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  }), {message:'marker must receive a real pointer'}).toBe(true)
  const panel = page.getByRole('dialog', {name:'成交详情'}), facts = panel.locator('.details-facts')
  const row = (seq:number) => panel.locator('.details-list button').filter({hasText:` · #${seq} · `})
  const notePath = (seq:number) => `/api/trainings/${id}/trades/${seq}/note`
  const note = panel.getByLabel('本次交易笔记')
  async function openSecond(key:'Enter'|'Space') {
    await b.focus(); await page.keyboard.press(key)
    await expect(panel).toBeVisible(); await expect(panel.locator('.details-list li')).toHaveCount(2)
    await expect(row(first.seq)).toHaveAttribute('aria-pressed','true')
    await row(second.seq).click(); await expect(facts).toContainText(`#${second.seq}`)
    await panel.getByRole('tab',{name:'笔记'}).click()
  }
  async function saveSecond(text:string) {
    await note.fill(text)
    const [saved] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === notePath(second.seq) && r.request().method() === 'PUT'),
      panel.getByRole('button',{name:'保存笔记'}).click(),
    ])
    expect(saved.ok()).toBe(true); expect((await saved.json()).note).toBe(text)
  }
  const bubble = b.locator('.trade-note-bubble')
  await expect(bubble).toHaveCount(0)
  await openSecond('Enter'); await saveSecond('第二笔：复核成交')
  await expect(bubble).toBeVisible()
  await expect(sell.locator('.trade-note-bubble')).toHaveCount(0)
  await panel.getByRole('button',{name:'关闭',exact:true}).click()
  await sell.click(); await expect(panel).toBeVisible()
  await expect(panel.locator('.details-list li')).toHaveCount(0) // Single sell opens its facts directly.
  await expect(facts).toContainText(`#${sale.seq}`); await expect(facts).toContainText(sale.date)
  await expect(facts).toContainText('卖出'); await expect(facts).toContainText(`${sale.shares} 股`)
  await panel.getByRole('button',{name:'关闭',exact:true}).click()
  await openSecond('Space'); await expect(note).toHaveValue('第二笔：复核成交'); await saveSecond('第二笔：已复核')
  await page.reload()
  await expect(bubble).toBeVisible()
  await openSecond('Enter'); await expect(note).toHaveValue('第二笔：已复核')
  for (const trade of [first, sale]) {
    const result = await page.request.get(notePath(trade.seq)); expect(result.ok()).toBe(true)
    expect((await result.json()).note).toBe('')
  }
  await page.screenshot({path:evidencePath(`notes-${width}.png`)})
}

test('shares recovered chart space and reopens the selected note at 1440', async ({page,browser}) => {
  await verifySpace(page,browser,1440,900)
})

test('shares recovered chart space and reopens the selected note at 1024', async ({page,browser}) => {
  await verifySpace(page,browser,1024,680)
})
