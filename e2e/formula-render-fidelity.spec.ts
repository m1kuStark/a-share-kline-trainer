import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'
import { choosePaneIndicator } from './support/formula-studio'

const examples = [
  { name: '版面探针', placement: 'main', source: `基线:MA(C,9);空项:IF(1,C,FINANCE(999)),NODRAW;DRAWTEXT_FIX(ISLASTBAR,0,0,0,'固定标题'),COLORMAGENTA;DRAWNUMBER_FIX(ISLASTBAR,0.3,0,0,12.25);` },
  { name: '方向探针', placement: 'sub', source: '数量:V/100,VOLSTICK;读数:V/100,NODRAW;' },
  { name: '数字探针', placement: 'sub', source: '差:C-O,COLORSTICK;读数一:O,NODRAW;读数二:C,NODRAW;读数三:H,NODRAW;读数四:L,NODRAW;读数五:V,NODRAW;DRAWNUMBER(ISLASTBAR,HHV(ABS(C-O),100),7);' },
]
async function clear(page: Page) {
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  const { formulas } = await (await page.request.get('/api/formulas')).json()
  for (const f of formulas) if (!f.builtin && examples.some(e => e.name === f.name)) expect((await page.request.delete('/api/formulas/' + f.id)).ok()).toBe(true)
}
test.beforeEach(({ page }) => clear(page))
test.afterEach(({ page }) => clear(page))
async function mount(page: Page, opened = false) {
  // Record actual draw calls without replacing data or altering coordinates.
  await page.addInitScript(() => {
    let logs = new WeakMap<HTMLCanvasElement, Map<string, number>>()
    const ctx = CanvasRenderingContext2D.prototype
    const text = ctx.fillText, fill = ctx.fillRect, clear = ctx.clearRect
    ctx.clearRect = function (...args) {
      if (args[0] === 0 && args[1] === 0) logs.delete(this.canvas)
      return clear.apply(this, args)
    }
    function log(c: CanvasRenderingContext2D, key: string, y: number) {
      if (!logs.has(c.canvas)) logs.set(c.canvas, new Map())
      logs.get(c.canvas)!.set(key, y)
    }
    ctx.fillText = function (...args) {
      if (['固定标题', '12.25', '7', '7.00'].includes(args[0])) log(this, args[0], args[2] - (this.textBaseline === 'bottom' ? 12 : 0))
      return text.apply(this, args)
    }
    ctx.fillRect = function (...args) {
      if (String(this.fillStyle).startsWith('rgba(145, 145, 145,') && args[2] > 0 && args[3] > 0) {
        if (args[2] > 8) log(this, 'gap', args[1])
        if (args[2] >= 3 && args[3] > 60 && args[0] >= this.canvas.clientWidth - 40) log(this, 'openingGap', args[1])
      }
      return fill.apply(this, args)
    }
    Object.assign(window, { resetPaintLog: () => { logs = new WeakMap() }, painted: (key: string, top: number) => [...document.querySelectorAll<HTMLCanvasElement>('.chart-host canvas')].flatMap(node => {
      const y = logs.get(node)?.get(key), rect = node.getBoundingClientRect()
      return y !== undefined && rect.width > 200 && Math.abs(rect.top - top) < 3 ? [rect.top + y] : []
    }) })
  })
  for (const data of examples) expect((await page.request.post('/api/formulas', { data })).status()).toBe(201)
  const response = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1000000,
    ...(opened ? { clock_mode: 'open_close' } : {}) } })
  expect(response.status()).toBe(201)
  if (opened) {
    const id = (await response.json()).training.id
    await page.route(`**/api/trainings/${id}/bars?**`, async route => {
      const original = await fetch(route.request().url())
      const data = await original.json()
      if (data.training.currentPhase === 'open') data.training.currentOpen = 2 * Math.max(...data.bars.map((b: { high: number }) => b.high))
      await route.fulfill({ response: original, json: data })
    })
  }
  await page.goto('/')
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled({ timeout: 60000 })
}
const locationOf = (page: Page, pane: string, text: string) => page.locator(`[data-pane-key="${pane}"]`).evaluate((el, key) => {
  const bounds = el.getBoundingClientRect(), ys: number[] = (window as any).painted(key, bounds.top - 4)
  return ys.length ? Math.min(...ys) - bounds.bottom : null
}, text)

test('训练页固定标题与副图整数避开读数和诊断，换尺寸和主题不回退', async ({ page }) => {
  await mount(page)
  await choosePaneIndicator(page, '主图', examples[0].name)
  await choosePaneIndicator(page, '副图 1', examples[1].name)
  await choosePaneIndicator(page, '副图 2', examples[2].name)
  for (const [width, height] of [[1600, 1000], [1071, 728]]) {
    await page.setViewportSize({ width, height })
    await page.locator('.theme-toggle').click()
    await expect.poll(() => locationOf(page, 'main', '固定标题')).toBeGreaterThanOrEqual(1)
    await expect.poll(() => locationOf(page, 'main', '12.25')).toBeGreaterThanOrEqual(1)
    await expect.poll(() => locationOf(page, 'sub:1', '7')).toBeGreaterThanOrEqual(0)
    const main = page.locator('[data-pane-key="main"]')
    await expect(main).toContainText('空项')
    const badge = main.locator('.pane-failure')
    if (width > 1200) {
      await expect(badge).toBeVisible()
      await expect.poll(() => badge.evaluate(b => {
        const badge = b.getBoundingClientRect(), header = b.parentElement!.getBoundingClientRect()
        const legend = b.parentElement!.querySelector('.formula-readouts')!.getBoundingClientRect()
        return badge.bottom <= header.bottom && badge.right <= legend.left && legend.bottom <= header.bottom
      })).toBe(true)
      await page.screenshot({ path: evidencePath('formula-header-notice.png') })
      await badge.click()
      await page.getByRole('button', { name: '不再提示' }).click()
      await expect(badge).toHaveCount(0)
    }
    await page.screenshot({path: evidencePath(`formula-scene-${width}.png`)})
  }
})

test('灰带在未挂公式、切换主图和推进后均可绘制', async ({ page }) => {
  await mount(page)
  await expect.poll(() => locationOf(page, 'main', 'gap')).not.toBeNull()
  await choosePaneIndicator(page, '主图', examples[0].name)
  await page.evaluate(() => (window as any).resetPaintLog())
  const before = await page.evaluate(() => (window as any).__trainerChart.bars().at(-1).date)
  await page.keyboard.press('Space')
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.bars().at(-1).date)).not.toBe(before)
  await expect.poll(() => locationOf(page, 'main', 'gap')).not.toBeNull()
})


test('开盘临时灰带在末端缩放后仍在场，收盘替换不残留', async ({ page }) => {
  await mount(page, true)
  await expect(page.locator('.phase-tag')).toContainText('开盘阶段')
  const exists = () => locationOf(page, 'main', 'openingGap')
  await expect.poll(exists).not.toBeNull()
  const before = await page.evaluate(() => (window as any).__trainerChart.viewportMetrics().bar)
  await page.keyboard.press('ArrowUp')
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.viewportMetrics().bar)).toBeGreaterThan(before)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await expect.poll(exists).not.toBeNull()
  await page.screenshot({ path: evidencePath('opening-gap-zoom.png') })
  const date = () => page.evaluate(() => (window as any).__trainerChart.bars().at(-1).date)
  const last = await date()
  await page.keyboard.press('Space')
  await expect(page.locator('.phase-tag')).toContainText('收盘阶段')
  await expect.poll(date).not.toBe(last)
  await expect.poll(exists).toBeNull()
})

test('固定指针平移和补历史后，读数跟随光标所在柱而非旧索引', async ({ page }) => {
  await mount(page)
  await choosePaneIndicator(page, '副图 1', examples[2].name)
  const close = page.locator('[data-pane-key="sub:0"] .formula-readouts span').filter({ hasText: '读数二' }).locator('b')
  await expect(close).toHaveText(/\d+\.\d{3}/)
  const host = page.locator('.chart-host')
  const pointer = await host.evaluate(el => {
    const chart = (window as any).__trainerChart, box = el.getBoundingClientRect()
    const p = chart.paneRects().candle
    return { x: Math.round(box.x + chart.viewportMetrics().width * .65), y: Math.round(box.y + p.top + p.height / 2) }
  })
  const atPointer = () => host.evaluate((el, x) => {
    const chart = (window as any).__trainerChart, bars = chart.bars()
    const { bar, range } = chart.viewportMetrics()
    const target = x - el.getBoundingClientRect().left
    const nearest = bars.slice(range.from, range.to).map((b: { timestamp: number; close: number }) => ({
      dist: Math.abs(chart.pointToPixel(b.timestamp, b.close).x - target), value: b.close.toFixed(3),
    })).sort((a: {dist: number}, b: {dist: number}) => a.dist - b.dist)[0]
    return { value: nearest.value, from: range.from, bar, count: bars.length }
  }, pointer.x)
  await page.mouse.move(pointer.x, pointer.y)
  const first = await atPointer()
  await expect(close).toHaveText(first.value)
  await page.mouse.wheel(0, Math.round(15 * first.bar))
  await expect.poll(async () => (await atPointer()).from).toBeLessThan(first.from)
  const second = await atPointer()
  expect(second.value).not.toBe(first.value)
  await expect(close).toHaveText(second.value)
  await page.mouse.wheel(0, Math.ceil((second.from + 5) * second.bar))
  await expect.poll(async () => (await atPointer()).count, { timeout: 15000 }).toBeGreaterThan(second.count)
  await expect(close).toHaveText((await atPointer()).value)
})
