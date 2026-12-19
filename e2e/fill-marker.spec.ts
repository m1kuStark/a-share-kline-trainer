import { readRecordingArtifact } from './recording-file'
import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'
import type { TradeView } from '../web/src/api'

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
    const pane = h.panes().find((item:any) => item.name === 'candle_pane')
    const line = el.querySelector('line'), matrix = line?.getScreenCTM()
    if (!line || !matrix) return false
    const anchor = new DOMPoint(line.x1.baseVal.value, line.y1.baseVal.value).matrixTransform(matrix)
    const end = new DOMPoint(line.x2.baseVal.value, line.y2.baseVal.value).matrixTransform(matrix)
    const near = (x:number, y:number) => Math.abs(x - y) < .51
    const onEdge = ((near(end.x, rect.left) || near(end.x, rect.right)) && end.y >= rect.top && end.y <= rect.bottom)
      || ((near(end.y, rect.top) || near(end.y, rect.bottom)) && end.x >= rect.left && end.x <= rect.right)
    return rect.height === 20 && rect.left >= host.left && rect.right <= host.left + h.viewportMetrics().width
      && rect.top >= host.top + pane.top && rect.bottom <= host.top + pane.top + pane.height
      && near(anchor.x, p.x + host.left) && near(anchor.y, p.y + host.top) && onEdge
      && Math.hypot(anchor.x - end.x, anchor.y - end.y) >= 1
      && getComputedStyle(line).strokeWidth === '1px' && getComputedStyle(line).strokeDasharray !== 'none'
      && (rect.right < anchor.x || rect.left > anchor.x || (side === 'buy' ? rect.top > anchor.y : rect.bottom < anchor.y))
  },{timestamp,side:trade.side})
}
test('shows labeled markers outside confirmed wicks by default and opens details from the marker', async ({ page }) => {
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
  // 默认常显、无开关；两个方向各一枚可读徽标。
  await expect(rail(page)).toHaveCount(2)
  await expect(rail(page).filter({ hasText: 'B' })).toHaveCount(1)
  await expect(rail(page).filter({ hasText: 'S' })).toHaveCount(1)
  await rail(page).first().focus(); await expect(rail(page).first()).toBeFocused(); await page.keyboard.press('Enter')
  await expect(page.locator('.trade-marker-details')).toBeVisible(); await page.keyboard.press('Escape')
  await expect(page.locator('.trade-marker-details')).toHaveCount(0)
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
  await rail(page).first().click()
  await expect(page.locator('.trade-marker-details')).toBeVisible()
  await page.locator('.trade-marker-details').getByRole('tab',{name:'笔记'}).click()
  await expect(page.locator('.trade-marker-details textarea')).toBeVisible()
  await expect.poll(() => outsideWick(page,ts,trades[0])).toBe(true)
  expect(advances).toEqual([])
  expect(await page.evaluate(() => (window as any).__trainerChart.drawings())).toHaveLength(0)
})

test('1218 translucent B and S keep high contrast and distinct hover and keyboard rings', async ({ page }) => {
  const id = await start(page)
  for (const [path, data] of [['trade',{side:'buy',weightPct:10}],['next',{}],['trade',{side:'sell',shares:100}]] as const) {
    expect((await page.request.post(`/api/trainings/${id}/${path}`, {data})).ok()).toBe(true)
  }
  await page.goto('/')
  await expect(rail(page)).toHaveCount(2)
  for (const theme of ['dark','light']) {
    if (theme === 'light') await page.getByRole('button', { name: '切换到浅色主题' }).click()
    await page.mouse.move(10, 10)
    await page.screenshot({ path: evidencePath(`1218-badges-${theme}.png`) })
    for (const badge of await rail(page).all()) {
      const ink = await badge.evaluate((el, dark) => {
        const style = getComputedStyle(el), line = el.querySelector('line')
        const stroke = line && getComputedStyle(line)
        const rgb = stroke?.stroke.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0]
        const [lr, lg, lb] = rgb.map(c => c <= 10 ? c / 3294.6 : ((c / 255 + .055) / 1.055) ** 2.4)
        const lum = .2126 * lr + .7152 * lg + .0722 * lb
        const [r, g, b, alpha = 1] = style.backgroundColor.match(/[\d.]+/g)!.map(Number)
        // A white chart is the worst background for white lettering on a translucent chip.
        const linear = (value: number) => ((1 - alpha + alpha * value / 255 + .055) / 1.055) ** 2.4
        const luminance = .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b)
        return { alpha, contrast: 1.05 / (luminance + .05), color: style.color, opacity: style.opacity,
          stroke: stroke?.strokeWidth, pattern: stroke?.strokeDasharray, height: line?.getTotalLength(),
          lineContrast: dark ? (lum + .05) / .05 : 1.05 / (lum + .05) }
      }, theme === 'dark')
      expect(ink.alpha).toBeLessThan(1)
      expect(ink.contrast).toBeGreaterThanOrEqual(4.5)
      expect(ink).toMatchObject({ color: 'rgb(255, 255, 255)', opacity: '1', stroke: '1px' })
      expect(ink.pattern).toMatch(/^[\d.]+px, [\d.]+px$/)
      expect(ink.lineContrast).toBeGreaterThanOrEqual(4.5)
      expect(ink.height).toBeGreaterThanOrEqual(4)
      const background = () => badge.evaluate(el => getComputedStyle(el).backgroundColor)
      const resting = await background()
      await badge.hover()
      expect(await background()).toBe(resting.replace(/^rgba/, 'rgb').replace(/, [\d.]+\)$/, ')'))
      if (await badge.getAttribute('data-side') === 'buy') await page.screenshot({ path: evidencePath(`1218-hover-${theme}.png`) })
      await page.mouse.move(10, 10)
      await expect(page.locator('.trade-marker-details')).toHaveCount(0)
      expect(await background()).toBe(resting)
    }
    const buy = rail(page).first()
    const ring = () => buy.evaluate(el => getComputedStyle(el).boxShadow)
    const idle = await ring()
    await buy.hover()
    await expect(page.locator('.trade-marker-details')).toBeVisible()
    expect(await ring()).not.toBe(idle)
    await page.mouse.move(10, 10)
    await expect(page.locator('.trade-marker-details')).toHaveCount(0)
    await rail(page).last().focus()
    await page.keyboard.press('Shift+Tab')
    await expect(buy).toBeFocused()
    expect(await buy.evaluate(el => el.matches(':focus-visible') && !el.matches(':hover'))).toBe(true)
    await expect(buy).toHaveCSS('background-color', 'rgb(145, 50, 21)')
    expect(await ring()).not.toBe(idle)
    await page.screenshot({ path: evidencePath(`1218-focus-${theme}.png`) })
    await page.keyboard.press('Tab')
    const sell = rail(page).last()
    await expect(sell).toBeFocused()
    expect(await sell.evaluate(el => el.matches(':focus-visible') && !el.matches(':hover'))).toBe(true)
    await expect(sell).toHaveCSS('background-color', 'rgb(29, 79, 157)')
    await page.keyboard.press('Escape')
  }
})

test('C-BADGE keeps both dashed leaders legible against the actual custom chart background', async ({ page }) => {
  const id = await start(page)
  for (const [path, data] of [['trade', { side: 'buy', shares: 200 }], ['next', {}], ['trade', { side: 'sell', shares: 100 }]] as const) {
    expect((await page.request.post(`/api/trainings/${id}/${path}`, { data })).ok()).toBe(true)
  }
  // Seed the isolated browser's saved settings. Include the old dark buy / light sell
  // strokes themselves, plus a midtone where neither fixed palette is safe.
  await page.goto('/')
  for (const [mode, background] of [['dark', '#ff966c'], ['light', '#245baa'], ['dark', '#757575']] as const) {
    await page.evaluate(({ mode, background }) => {
      localStorage.setItem('trainer_theme_state', JSON.stringify({
        version: 1, presetId: 'classic-' + mode, overrides: { chart: { background } },
      }))
    }, { mode, background })
    await page.reload()
    const rgb = background.slice(1).match(/../g)!.map(hex => parseInt(hex, 16))
    await expect(page.locator('.chart-host')).toHaveCSS('background-color', `rgb(${rgb.join(', ')})`)
    await expect(rail(page)).toHaveCount(2)
    for (const side of ['buy', 'sell']) {
      const line = page.locator(`.trade-marker-badge[data-side="${side}"] line`)
      await expect(line).toHaveCSS('stroke-width', '1px')
      await expect(line).toHaveCSS('stroke-dasharray', '4px, 2px')
      const stroke = await line.evaluate(el => getComputedStyle(el).stroke)
      expect(stroke).toMatch(/^rgb\(/)
      const luminance = (channels: number[]) => {
        const [r, g, b] = channels.map(n => n <= 10 ? n / 3294.6 : ((n / 255 + .055) / 1.055) ** 2.4)
        return .2126 * r + .7152 * g + .0722 * b
      }
      const a = luminance(rgb), b = luminance(stroke.match(/\d+/g)!.map(Number))
      const contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
      expect.soft(contrast, `${mode} ${side}: ${stroke} on ${background}`).toBeGreaterThanOrEqual(4.5)
    }
    await page.screenshot({ path: evidencePath(`1219-leaders-${background.slice(1)}.png`) })
  }
})

test('1218 keeps a clickable badge connected to the wick at the bottom pane edge', async ({ page }) => {
  const id = await start(page)
  expect((await page.request.post(`/api/trainings/${id}/trade`, { data: { side: 'buy', shares: 100 } })).ok()).toBe(true)
  await page.goto('/')
  const badge = rail(page).first()
  await expect(badge).toBeVisible()
  const wick = () => page.evaluate(() => {
    const chart = (window as any).__trainerChart, bar = chart.bars().at(-1)
    const { x, y } = chart.pointToPixel(bar.timestamp, bar.low)
    const host = document.querySelector('.chart-host')!.getBoundingClientRect()
    const pane = chart.panes().find((item:any) => item.name === 'candle_pane')
    return { x: host.x + x, y: host.y + y, bottom: host.y + pane.top + pane.height }
  })
  const startPoint = await wick()
  await page.mouse.move(startPoint.x - 260, startPoint.y - 40)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(startPoint.x - 260, startPoint.bottom - 49, { steps: 12 })
  await page.mouse.up({ button: 'middle' })
  await page.mouse.move(10, 10)
  await expect.poll(async () => (await wick()).bottom - (await wick()).y).toBeLessThan(20)
  const target = await wick()
  expect(target.y).toBeLessThanOrEqual(target.bottom)
  await expect(badge).toBeVisible()
  const box = await badge.boundingBox()
  expect(box!.y + box!.height).toBeLessThanOrEqual(target.bottom)
  expect(box!.x + box!.width < target.x || box!.x > target.x).toBe(true)
  const trade: TradeView = (await (await page.request.get('/api/trainings/'+id+'/bars?tf=1D')).json()).trades[0]
  expect(await outsideWick(page, Date.parse(trade.date + 'T00:00:00Z'), trade)).toBe(true)
  expect(await geometryConflicts(page)).toEqual([])
  await page.screenshot({ path: evidencePath('1218-wick-edge.png') })
  await badge.click()
  await expect(page.getByRole('dialog', { name: '成交详情' })).toBeVisible()
})

test('replay paints only fills already present in the current frame', async ({ page }) => {
  test.setTimeout(120_000)
  const id = await start(page); await page.goto('/')
  await page.getByRole('button',{ name:'推进下一日',exact:true }).click()
  await expect(page.locator('.training-current-date')).toContainText('2025-01-03')
  await page.getByRole('button',{ name:'买入',exact:true }).click(); await expect(rail(page)).toHaveCount(1)
  const trade: TradeView = (await (await page.request.get(`/api/trainings/${id}/bars?tf=1D`)).json()).trades[0]
  const secret = 'REPLAY_PRIVATE_NOTE_1219'
  await rail(page).click()
  await page.getByRole('tab',{ name:'笔记' }).click()
  await page.getByLabel('本次交易笔记').fill(secret)
  await page.getByRole('button',{ name:'保存笔记' }).click()
  await expect(page.locator('.trade-note-bubble')).toHaveCount(1)
  await page.keyboard.press('Escape')
  const done = page.waitForEvent('download'); await page.getByRole('button',{ name:'导出录制',exact:true }).click()
  const file = evidencePath('fill-recording.json.gz'); await (await done).saveAs(file)
  expect(JSON.stringify(await readRecordingArtifact(file))).not.toContain(secret)
  const noteReads: string[] = []
  page.on('request', req => { if (/\/trade-note-seqs|\/trades\/\d+\/note/.test(req.url())) noteReads.push(req.url()) })
  await page.evaluate(() => {
    const get = Storage.prototype.getItem
    ;(window as any).noteCacheReads = []
    Storage.prototype.getItem = function (key) {
      if (key.startsWith('trainer.trade-note.')) (window as any).noteCacheReads.push(key)
      return get.call(this, key)
    }
  })
  await page.getByRole('button',{ name:'训练录像',exact:true }).click(); await page.getByLabel('导入录制',{exact:true}).setInputFiles(file)
  await expect(page.getByRole('button',{name:'关闭回放'})).toBeVisible()
  const firstDay = page.getByRole('button',{name:'回到第一天'})
  if (await firstDay.isEnabled()) await firstDay.click()
  await expect(firstDay).toBeDisabled()
  await expect(page.getByRole('button', { name:'下一日',exact:true })).toBeEnabled()
  await expect(rail(page)).toHaveCount(0)
  await page.getByRole('button',{name:'跳到最后一天'}).click(); await expect(rail(page)).toHaveCount(1)
  const ts = Date.parse('2025-01-03T00:00:00Z')
  await expect.poll(() => outsideWick(page,ts,trade)).toBe(true)
  await expect(page.locator('.trade-note-bubble')).toHaveCount(0)
  await rail(page).click(); const panel=page.locator('.trade-marker-details'); await panel.getByRole('tab',{name:'笔记'}).click(); await expect(panel.getByText(/只读回放/)).toBeVisible(); await expect(panel.locator('textarea')).toHaveCount(0)
  await page.getByRole('button',{name:'回到第一天'}).click(); await expect(rail(page)).toHaveCount(0)
  await expect.poll(() => outsideWick(page,ts,trade)).toBe(false)
  await expect(page.locator('.trade-note-bubble')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(secret)
  expect(noteReads).toEqual([])
  expect(await page.evaluate(() => (window as any).noteCacheReads)).toEqual([])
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
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.overlayCount('bsMark'))).toBe(1)
  // 默认常显的成交徽标可能正好盖住定位三角；核验合成像素前只隐藏徽标层，不动图表。
  const layer = page.locator('.trade-marker-layer')
  await layer.evaluate(el => { (el as HTMLElement).style.visibility = 'hidden' })
  await expect.poll(() => hasArrow(page, timestamp, trade)).toBe(true)
  expect(await hasArrow(page, timestamp, { ...trade, chartPrice: trade.price })).toBe(false)
  await layer.evaluate(el => { (el as HTMLElement).style.visibility = '' })
  const price = page.locator('.trade-marker-details .details-facts div', { hasText: '成交价' }).locator('dd')
  await expect(price).toHaveText(`${trade.price.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 元`)
})

// Independent oracle: intersect the rendered hit targets with each visible high-low
// segment and the middle half of each candle body, not the layout function's boxes.
async function geometryConflicts(page: Page) {
  return page.evaluate(() => {
    const chart = (window as any).__trainerChart, host = document.querySelector('.chart-host')!.getBoundingClientRect()
    const { bar, width, range } = chart.viewportMetrics()
    const pane = chart.panes().find((p:any) => p.name === 'candle_pane')
    const boxes = [...document.querySelectorAll('.trade-marker-badge,.trade-note-bubble')].map(el => el.getBoundingClientRect())
    const issues: string[] = []
    for (const [i, a] of boxes.entries()) {
      if (a.left < host.left || a.right > host.left + width || a.top < host.top + pane.top
        || a.bottom > host.top + pane.top + pane.height) issues.push('clipped ' + i)
      for (const b of boxes.slice(i + 1)) {
        if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) issues.push('overlap ' + i)
      }
      for (const c of chart.bars().slice(range.from, range.to)) {
        const p = (v:number) => chart.pointToPixel(c.timestamp, v)
        const x = host.x + p(c.close).x
        const hits = (r:number, high:number, low:number) => a.left < x + r && a.right > x - r
          && a.top <= host.y + p(low).y && a.bottom >= host.y + p(high).y
        if (hits(.5, c.high, c.low) || hits(bar * .25, Math.max(c.open,c.close), Math.min(c.open,c.close))) {
          issues.push(i + ' x ' + c.date)
        }
      }
    }
    return issues
  })
}

test('C-BADGE avoids visible candles and noted neighbours through real zoom changes', async ({ page }) => {
  const id = await start(page)
  for (let i = 0; i < 6; i++) {
    if (i) expect((await page.request.post('/api/trainings/'+id+'/next')).ok()).toBe(true)
    const data = { side: i % 3 === 2 ? 'sell' : 'buy', shares: 100 }
    expect((await page.request.post('/api/trainings/'+id+'/trade', { data })).ok()).toBe(true)
  }
  // Leave disclosed bars on the right: zoom may pin the last candle directly
  // to the axis, which intentionally clips badges narrower than half a chip.
  for (let i = 0; i < 10; i++) expect((await page.request.post('/api/trainings/'+id+'/next')).ok()).toBe(true)
  for (const seq of [2, 3, 6]) {
    expect((await page.request.put('/api/trainings/'+id+'/trades/'+seq+'/note', { data: { note: '有笔记' } })).ok()).toBe(true)
  }
  await page.goto('/')
  await expect(rail(page)).toHaveCount(6)
  await page.locator('.chart-host').focus()
  const count = () => page.evaluate(() => { const r = (window as any).__trainerChart.visibleRange(); return r.to - r.from })
  for (const [key, presses] of [['ArrowDown', 4], ['ArrowUp', 10]] as const) {
    const before = await count()
    const started = performance.now()
    for (let i = 0; i < presses; i++) await page.keyboard.press(key)
    await expect.poll(count).not.toBe(before)
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    const metrics = await page.evaluate(() => {
      const h = (window as any).__trainerChart
      return { ...h.viewportMetrics(), xs: h.bars().slice(-16, -10).map((bar:any) => h.pointToPixel(bar.timestamp,bar.close).x) }
    })
    console.log('1219 zoom', key, { presses, journeyMs: Math.round(performance.now() - started), ...metrics })
    await expect(rail(page)).toHaveCount(6)
    await page.screenshot({ path: evidencePath('1219-markers-' + key + '.png') })
    expect.soft(await geometryConflicts(page)).toEqual([])
    expect.soft(await page.locator('.trade-note-bubble').count()).toBe(3)
  }
})
