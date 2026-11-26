import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

test.setTimeout(240_000)
const errors = new WeakMap<Page, string[]>()
test.beforeEach(({ page }) => { const list: string[] = []; errors.set(page, list); page.on('pageerror', error => list.push(error.message)) })
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]) })
async function openChart(page: Page, phase = false): Promise<void> {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post(`/api/trainings/${active.id}/abandon`)
  const response = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1_000_000, ...(phase ? { clock_mode: 'open_close' } : {}) } })
  expect(response.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 120_000 })
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
}
const quote = (page: Page) => page.getByRole('group', { name: 'K线行情', exact: true })
const bars = (page: Page) => page.evaluate(() => (window as any).__trainerChart.bars() as Array<{ timestamp: number; date: string; open: number; high: number; low: number; close: number; volume: number; amount: number }>)
async function visibleStart(page: Page): Promise<number> {
  return page.evaluate(() => {
    const hook = (window as any).__trainerChart, list = hook.bars(), range = hook.visibleRange()
    const width = hook.viewportMetrics().width
    for (let index = Math.max(1, Math.ceil(range.from)); index < Math.min(range.to, list.length); index++) {
      const point = hook.pointToPixel(list[index].timestamp, list[index].close)
      if (point.x >= 100 && point.x <= width - 240) return index
    }
    throw Error('No real visible bar available for selection')
  })
}
async function position(page: Page, index: number): Promise<{ x: number; y: number }> {
  const point = await page.evaluate(index => {
    const hook = (window as any).__trainerChart
    const bar = hook.bars()[index]
    return hook.pointToPixel(bar.timestamp, bar.close)
  }, index)
  const host = (await page.locator('.chart-host').boundingBox())!
  // A constant main-pane y avoids overlay values outside the pane after price changes.
  return { x: host.x + point.x, y: host.y + 100 }
}
async function drag(page: Page, from: number, to: number, button: 'right' = 'right'): Promise<void> {
  const a = await position(page, from), b = await position(page, to)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down({ button })
  await page.mouse.move(b.x, b.y + 20, { steps: 10 })
  if (from !== to) await expect(page.locator('.statistics-selection')).toBeVisible()
  await page.mouse.up({ button })
  await expect(page.getByRole('dialog', { name: /区间统计/ })).toBeVisible()
}
const field = (page: Page, name: string) => page.getByRole('dialog', { name: /区间统计/ }).locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`) }) }).locator('dd')
const measurementCard = (page: Page) => page.getByRole('dialog', { name: /区间统计/ })
test('右键拖动 K 线形成区间统计：起止收盘/K线数/区间高低，拖动边界实时更新', async ({ page }) => {
  await openChart(page)
  const from = await visibleStart(page), to = from + 18, list = await bars(page)
  const before = await page.evaluate(() => ({ range: (window as any).__trainerChart.visibleRange(), drawings: (window as any).__trainerChart.drawings() }))
  const requests: string[] = []
  page.on('request', request => {
    const url = request.url()
    if ((url.includes('/bars?') || request.method() !== 'GET') && !/\/api\/diagnostics\/events$/.test(url)) requests.push(url)
  })
  await drag(page, from, to)
  const card = measurementCard(page)
  const metric = (label: string) => card.locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd')
  const startClose = list[from]!.close, endClose = list[to]!.close
  const highest = Math.max(...list.slice(from, to + 1).map(bar => bar.high)), lowest = Math.min(...list.slice(from, to + 1).map(bar => bar.low))
  expect(await metric('K线数量')).toHaveText('19 根')
  expect(parseFloat(await metric('起点收盘价').innerText())).toBeCloseTo(startClose, 1)
  expect(parseFloat(await metric('终点收盘价').innerText())).toBeCloseTo(endClose, 1)
  expect(parseFloat(await metric('价差').innerText())).toBeCloseTo(endClose - startClose, 1)
  expect(parseFloat(await metric('涨跌幅').innerText())).toBeCloseTo((endClose / startClose - 1) * 100, 1)
  expect(parseFloat(await metric('区间最高价').innerText())).toBeCloseTo(highest, 1)
  expect(parseFloat(await metric('区间最低价').innerText())).toBeCloseTo(lowest, 1)
  expect(await page.evaluate(() => (window as any).__trainerChart.measurement())).toMatchObject({ from, to, count: 19 })
  await expect(page.locator('.range-measure-handle[data-edge="start"]')).toBeVisible()
  await expect(page.locator('.range-measure-handle[data-edge="end"]')).toBeVisible()
  // 拖动右边界 +5 根：数据窗口实时更新（含新的起止收盘与 K 线数）
  const handle = await page.locator('.range-measure-handle[data-edge="end"]').boundingBox()
  const target = await position(page, to + 5)
  await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + handle!.height / 2)
  await page.mouse.down()
  await page.mouse.move(target.x, handle!.y + handle!.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(metric('K线数量')).toHaveText('24 根')
  expect(await page.evaluate(() => (window as any).__trainerChart.measurement())).toMatchObject({ from, to: to + 5, count: 24 })
  expect(parseFloat(await metric('终点收盘价').innerText())).toBeCloseTo(list[to + 5]!.close, 1)
  // 测量激活期间训练热键被吞掉，不会误推进/误交易/误删画线
  await page.keyboard.press('Space'); await page.keyboard.press('b'); await page.keyboard.press('Delete')
  await expect(card).toBeVisible()
  expect(await page.evaluate(() => ({ range: (window as any).__trainerChart.visibleRange(), drawings: (window as any).__trainerChart.drawings() }))).toEqual(before)
  expect(requests).toEqual([])
  await page.keyboard.press('Escape')
  await expect(card).not.toBeVisible()
})
test('两点测量的所有权与取消：画线/多选/价格轴/滚轮/周期切换/失焦均按既有仲裁', async ({ page }) => {
  await openChart(page)
  const from = await visibleStart(page), a = await position(page, from), b = await position(page, from + 8)
  // 画线模式激活时 Shift 点击属于取点链路，不启动测量
  const segment = page.locator('[data-tool-name="segment"]')
  if (!await segment.isVisible()) await page.locator('.other-tools-toggle').click()
  await segment.click()
  await page.keyboard.down('Shift'); await page.mouse.click(a.x, a.y - 48); await page.waitForTimeout(560); await page.mouse.click(b.x, b.y - 48); await page.keyboard.up('Shift')
  await expect(measurementCard(page)).not.toBeVisible()
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.mode().draw)).toBe(null)
  const before = await page.evaluate(() => ({ range: (window as any).__trainerChart.visibleRange(), drawings: (window as any).__trainerChart.drawings() }))
  // 多选模式：Shift 点击属于多选，不启动测量
  await page.locator('.draw-toolbar').getByRole('button', { name: '多选', exact: true }).click()
  await page.keyboard.down('Shift'); await page.mouse.click(a.x, a.y); await page.keyboard.up('Shift')
  await expect(measurementCard(page)).not.toBeVisible()
  await page.locator('.draw-toolbar').getByRole('button', { name: '多选', exact: true }).click()
  // 价格轴仍归自身手势，不启动测量
  const host = (await page.locator('.chart-host').boundingBox())!, width = await page.evaluate(() => (window as any).__trainerChart.viewportMetrics().width)
  await page.keyboard.down('Shift'); await page.mouse.click(host.x + width + 12, a.y); await page.keyboard.up('Shift')
  await expect(measurementCard(page)).not.toBeVisible()
  // Real drawing geometry owns its right-click. Start the next stats gesture in empty space instead.
  const anchor = await page.evaluate(() => (window as any).__trainerChart.geometry()[0].anchors[0])
  await page.mouse.click(host.x + anchor.x, host.y + anchor.y, { button: 'right' })
  await expect(page.locator('.ctx-menu')).toBeVisible(); await expect(measurementCard(page)).not.toBeVisible(); await page.keyboard.press('Escape')
  // 右拖建立区间；滚轮平移取消
  await drag(page, from, from + 8)
  await page.mouse.move(a.x, a.y); await page.mouse.wheel(0, -50)
  await expect(measurementCard(page)).not.toBeVisible()
  // 再次测量后切换周期取消
  await drag(page, await visibleStart(page), (await visibleStart(page)) + 5)
  await page.getByRole('tab', { name: '周K', exact: true }).click()
  await expect(measurementCard(page)).not.toBeVisible()
  await page.getByRole('tab', { name: '日K', exact: true }).click()
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  // 窗口失焦取消
  const other = await page.context().newPage()
  for (const tab of [page, other]) { const session = await page.context().newCDPSession(tab); await session.send('Emulation.setFocusEmulationEnabled', { enabled: false }) }
  await page.bringToFront()
  await drag(page, await visibleStart(page), (await visibleStart(page)) + 4)
  await other.bringToFront()
  await expect(measurementCard(page)).not.toBeVisible()
  await other.close(); await page.bringToFront()
  // 测量不改视窗/画线；普通左键点击图表外区域同样取消
  await drag(page, from, from + 8)
  await page.mouse.click(20, 20)
  await expect(measurementCard(page)).not.toBeVisible()
  expect(await page.evaluate(() => ({ range: (window as any).__trainerChart.visibleRange(), drawings: (window as any).__trainerChart.drawings() }))).toEqual(before)
})
test('周K/月K 两点区间统计跟随当前周期 K 线，Select Box 边界落在 K 线中心', async ({ page }) => {
  await openChart(page)
  for (const label of ['周K', '月K'] as const) {
    await page.getByRole('tab', { name: label, exact: true }).click()
    await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
    await page.waitForTimeout(800)
    // 取可见窗口靠右（近期）的 K 线：早年前复权价可能为负，涨跌幅按设计显示 --，不适合做区间 oracle
    const range = await page.evaluate(() => (window as any).__trainerChart.visibleRange())
    const from = Math.max(1, Math.floor(range.to) - 10), to = from + 5
    const chartBars = await page.evaluate(() => (window as any).__trainerChart.bars() as Array<{ timestamp: number; date: string; open: number; high: number; low: number; close: number }>)
    expect(chartBars[from]!.close).toBeGreaterThan(0)
    // 当前周期的 K 线数量必须与选中根数一致（此前后端已按 tf 聚合，库内 dataList 为唯一显示事实）
    expect(to).toBeLessThan(chartBars.length)
    await drag(page, from, to)
    const card = measurementCard(page)
    const metric = (name: string) => card.locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`) }) }).locator('dd')
    expect(await metric('K线数量')).toHaveText('6 根')
    expect(parseFloat(await metric('起点收盘价').innerText())).toBeCloseTo(chartBars[from]!.close, 1)
    expect(parseFloat(await metric('终点收盘价').innerText())).toBeCloseTo(chartBars[to]!.close, 1)
    const selected = chartBars.slice(from, to + 1)
    expect(parseFloat(await metric('区间最高价').innerText())).toBeCloseTo(Math.max(...selected.map(bar => bar.high)), 1)
    expect(parseFloat(await metric('区间最低价').innerText())).toBeCloseTo(Math.min(...selected.map(bar => bar.low)), 1)
    const expectedChangePct = (chartBars[to]!.close / chartBars[from]!.close - 1) * 100
    expect(parseFloat(await metric('涨跌幅').innerText())).toBeCloseTo(expectedChangePct, 1)
    // Select Box 左右边界＝起止 K 线中心（与十字线竖线同一位置），不是相邻 K 线间隙
    const centers = await page.evaluate(({ from, to }) => {
      const hook = (window as any).__trainerChart, list = hook.bars()
      return { from: hook.pointToPixel(list[from].timestamp, list[from].close).x, to: hook.pointToPixel(list[to].timestamp, list[to].close).x }
    }, { from, to })
    const host = (await page.locator('.chart-host').boundingBox())!
    const box = (await page.locator('.range-measure-box').boundingBox())!
    expect(Math.abs(box.x - (host.x + centers.from))).toBeLessThanOrEqual(2)
    expect(Math.abs(box.x + box.width - (host.x + centers.to))).toBeLessThanOrEqual(2)
    const handleStart = (await page.locator('.range-measure-handle[data-edge="start"]').boundingBox())!
    const handleEnd = (await page.locator('.range-measure-handle[data-edge="end"]').boundingBox())!
    expect(Math.abs(handleStart.x + handleStart.width / 2 - (host.x + centers.from))).toBeLessThanOrEqual(2)
    expect(Math.abs(handleEnd.x + handleEnd.width / 2 - (host.x + centers.to))).toBeLessThanOrEqual(2)
    await page.keyboard.press('Escape')
    await expect(card).not.toBeVisible()
  }
})

test('quote is visible without dwell, tracks mouse/keyboard and never exposes unknown open-phase OHLC', async ({ page }) => {
  await openChart(page, true)
  const list = await bars(page), latest = list.at(-1)!
  await expect(quote(page).locator('[data-field="收"] b')).toHaveText(latest.close.toFixed(2))
  await expect(quote(page)).toContainText(latest.date)
  const currentDate = await page.locator('.training-current-date').innerText()
  expect(currentDate).not.toContain(latest.date)
  const range = await page.evaluate(() => (window as any).__trainerChart.visibleRange())
  const index = await visibleStart(page), point = await position(page, index)
  await page.mouse.move(point.x, point.y)
  await expect(quote(page).locator('[data-field="收"] b')).toHaveText(list[index]!.close.toFixed(2))
  await expect(quote(page)).toContainText('光标K线')
  const pct = (list[index]!.close / list[index - 1]!.close - 1) * 100
  expect(parseFloat((await quote(page).locator('[data-field="涨幅"] b').innerText()))).toBeCloseTo(pct, 2)
  await page.mouse.move(20, 20)
  await expect(quote(page).locator('[data-field="收"] b')).toHaveText(latest.close.toFixed(2))
  await page.keyboard.press('ArrowLeft')
  await expect(quote(page)).toContainText('光标K线')
  for (const label of ['周K', '月K', '日K']) {
    await page.getByRole('tab', { name: label, exact: true }).click()
    await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
    await expect(quote(page)).toContainText(label)
    const latestBar = (await bars(page)).at(-1)!
    await expect(quote(page).locator('[data-field="收"] b')).toHaveText(latestBar.close.toFixed(2))
  }
})

test('right drag alone calculates inclusive ranges without requests or viewport/drawing changes', async ({ page }) => {
  await openChart(page)
  const range = await page.evaluate(() => (window as any).__trainerChart.visibleRange())
  const from = await visibleStart(page), to = from + 25
  const list = await bars(page), selected = list.slice(from, to + 1)
  // Finish a real drawing across the right-drag endpoint. Statistics must not
  // forward a right-click deletion to that drawing or change its coordinates.
  const tool = page.locator('[data-tool-name="segment"]')
  if (!await tool.isVisible()) await page.locator('.other-tools-toggle').click()
  await tool.click()
  const lineA = await position(page, to - 2), lineB = await position(page, to + 2)
  await page.mouse.click(lineA.x, lineA.y + 20)
  await page.waitForTimeout(560)
  await page.mouse.click(lineB.x, lineB.y + 20)
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.mode().draw)).toBeNull()
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.drawings().length)).toBe(1)
  const before = await page.evaluate(() => ({ range: (window as any).__trainerChart.visibleRange(), drawings: (window as any).__trainerChart.drawings() }))
  const requests: string[] = []
  page.on('request', request => { const url = request.url(); if ((url.includes('/bars?') || request.method() !== 'GET') && !/\/api\/diagnostics\/events$/.test(url)) requests.push(url) })
  for (const [a, b] of [[from, to], [to, from]]) {
    await drag(page, a!, b!)
    await expect(page.getByRole('dialog')).toContainText('26 根 K 线')
    await expect(field(page, '起始开盘价')).toHaveText(selected[0]!.open.toFixed(2))
    await expect(field(page, '终点收盘价')).toHaveText(selected.at(-1)!.close.toFixed(2))
    await expect(field(page, '区间最高价')).toContainText(Math.max(...selected.map(bar => bar.high)).toFixed(2))
    await expect(field(page, '总成交量（手）')).toHaveText((selected.reduce((sum, bar) => sum + bar.volume, 0) / 100).toFixed(2))
    await expect(field(page, '总成交额（万元）')).toHaveText((selected.reduce((sum, bar) => sum + bar.amount, 0) / 10000).toFixed(2))
    const date = await page.locator('.training-current-date').innerText()
    await page.keyboard.press('Space'); await page.keyboard.press('b'); await page.keyboard.press('Delete')
    expect(await page.locator('.training-current-date').innerText()).toBe(date)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).not.toBeVisible()
    await expect(page.locator('.statistics-selection')).not.toBeVisible()
  }
  const point = await position(page, from)
  await page.mouse.click(point.x, point.y, { button: 'right' })
  await expect(page.getByRole('menuitem', { name: /区间统计/ })).toHaveCount(0)
  // One bar remains measurable by narrowing the range, not by adding another entry point.
  await drag(page, from, from + 8)
  const edge = (await page.locator('[data-edge="end"]').boundingBox())!
  await page.mouse.move(edge.x + edge.width/2, edge.y + edge.height/2); await page.mouse.down(); await page.mouse.move(point.x, edge.y + edge.height/2); await page.mouse.up()
  await expect(page.getByRole('dialog')).toContainText('1 根 K 线')
  await page.getByRole('button', { name: '关闭区间统计' }).click()
  expect(await page.evaluate(() => ({ range: (window as any).__trainerChart.visibleRange(), drawings: (window as any).__trainerChart.drawings() }))).toEqual(before)
  expect(requests).toEqual([])
})

test('range statistics and point measurement stay on real prices while the price mirror is on', async ({ page }) => {
  await openChart(page)
  const from = await visibleStart(page), to = from + 17
  const real = await bars(page), selected = real.slice(from, to + 1)
  const base = real[from - 1]?.close ?? selected[0]!.open
  const expected = {
    pct: (selected[selected.length - 1]!.close / base - 1) * 100,
    change: selected[selected.length - 1]!.close - base,
    high: Math.max(...selected.map(bar => bar.high)),
    low: Math.min(...selected.map(bar => bar.low)),
  }
  const readStats = async () => {
    const dialog = page.getByRole('dialog', { name: /区间统计/ })
    await expect(dialog).toBeVisible()
    const snapshot = {
      pct: parseFloat(await field(page, '区间涨跌幅').innerText()),
      change: parseFloat(await field(page, '区间涨跌额').innerText()),
      high: parseFloat(await field(page, '区间最高价').innerText()),
      low: parseFloat(await field(page, '区间最低价').innerText()),
    }
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
    return snapshot
  }
  // 关闭镜像：统计＝真实序列手算值（既有基线）
  await drag(page, from, to, 'right')
  const plain = await readStats()
  expect(plain.pct).toBeCloseTo(expected.pct, 1)
  expect(plain.change).toBeCloseTo(expected.change, 1)
  expect(plain.high).toBeCloseTo(expected.high, 1)
  expect(plain.low).toBeCloseTo(expected.low, 1)

  // 开启多空反转：库内喂入镜像序列，统计仍必须以 loadedData 真实序列计算
  const toggle = page.getByRole('button', { name: '多空反转', exact: true })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.bars()[5].close)).not.toBeCloseTo(real[5]!.close, 2)
  await drag(page, from, to, 'right')
  const mirrored = await readStats()
  expect(mirrored.pct).toBeCloseTo(expected.pct, 1)
  expect(mirrored.change).toBeCloseTo(expected.change, 1)
  expect(mirrored.high).toBeCloseTo(expected.high, 1)
  expect(mirrored.low).toBeCloseTo(expected.low, 1)

  // 两点测量：区间口径以真实 loadedData 收盘价计算（镜像态显示真实价，不撒谎）
  await drag(page, from, to)
  const metric = (label: string) => measurementCard(page).locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd')
  const readNumber = async (label: string) => parseFloat(await metric(label).innerText())
  expect(await readNumber('起点收盘价')).toBeCloseTo(real[from]!.close, 1)
  expect(await readNumber('终点收盘价')).toBeCloseTo(real[to]!.close, 1)
  expect(await readNumber('价差')).toBeCloseTo(real[to]!.close - real[from]!.close, 1)
  expect(await readNumber('涨跌幅')).toBeCloseTo((real[to]!.close / real[from]!.close - 1) * 100, 1)
  await page.keyboard.press('Escape')
  await expect(measurementCard(page)).not.toBeVisible()

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
})

test('statistics and persistent quote fit both themes and desktop sizes; drawing right-click retains priority', async ({ page }) => {
  await openChart(page)
  for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size)
    for (const mode of ['dark', 'light']) {
      if (await page.locator('body').evaluate(body => body.classList.contains('dark')) !== (mode === 'dark')) await page.locator('.theme-toggle').click()
      const range = await page.evaluate(() => (window as any).__trainerChart.visibleRange())
      const from = await visibleStart(page)
      await drag(page, from, from + 20)
      const dialog = page.getByRole('dialog'), box = (await dialog.boundingBox())!
      const paneHeight = await page.evaluate(() => (window as any).__trainerChart.paneRects().candle.height)
      const plotTop = (await page.locator('.chart-host').boundingBox())!.y
      expect(box.y + box.height).toBeLessThanOrEqual(plotTop + paneHeight + 1)
      expect(box.x).toBeGreaterThanOrEqual(0); expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(size.width); expect(box.y + box.height).toBeLessThanOrEqual(size.height)
      expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
      expect(await quote(page).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
      await page.screenshot({ path: evidencePath(`chart-analysis-${mode}-${size.width}.png`) })
      await page.keyboard.press('Escape')
      await page.mouse.move(20, 20)
      await page.screenshot({ path: evidencePath(`chart-quote-${mode}-${size.width}.png`) })
      await drag(page, from, from + 20)
      const card = measurementCard(page), bounds = (await card.boundingBox())!
      expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.y).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.width)
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(size.height)
      expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
      await expect(card.locator('dt').filter({ hasText: /^累计换手率$/ })).toBeVisible()
      expect(await card.locator('dl > div').count()).toBeGreaterThanOrEqual(19)
      await page.screenshot({ path: evidencePath(`point-measure-${mode}-${size.width}.png`) })
      await page.keyboard.press('Escape')
    }
  }
  const tool = page.locator('[data-tool-name="segment"]')
  if (!await tool.isVisible()) await page.locator('.other-tools-toggle').click()
  await tool.click()
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.mode().draw)).toBe('segment')
  const point = await position(page, await visibleStart(page))
  await page.mouse.click(point.x, point.y, { button: 'right' })
  await expect(page.getByRole('menu', { name: '图表区间菜单' })).not.toBeVisible()
})

test('recording replay supports statistics with no training writes', async ({ page }) => {
  await openChart(page)
  await page.getByRole('button', { name: '推进下一日', exact: true }).click()
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  await page.waitForTimeout(600)
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  await page.request.post(`/api/trainings/${active.id}/abandon`)
  await page.goto('/')
  await expect(page.getByPlaceholder('股票代码，如 600519')).toBeVisible({ timeout: 120_000 })
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  await expect(page.getByRole('heading', { name: '训练录像', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '训练录像', exact: true })).toBeEnabled({ timeout: 30_000 })
  await page.locator('[data-recording-source="local"] .recording-history-open').first().click()
  await expect(page.getByRole('button', { name: '关闭回放' })).toBeVisible()
  const requests: string[] = []
  page.on('request', request => { const url = request.url(); if ((request.method() !== 'GET' || url.includes('/bars?')) && !/\/api\/diagnostics\/events$/.test(url)) requests.push(url) })
  const range = await page.evaluate(() => (window as any).__trainerChart.visibleRange())
  const from = await visibleStart(page)
  await drag(page, from, from + 10)
  await expect(quote(page)).toBeVisible()
  await expect(page.getByRole('dialog')).toContainText('11 根 K 线')
  await page.keyboard.press('Escape')
  await drag(page, from, from + 10)
  await expect(measurementCard(page).locator('dl > div').filter({ has: page.locator('dt', { hasText: /^K线数量$/ }) }).locator('dd')).toHaveText('11 根')
  await page.keyboard.press('Escape')
  const a = await position(page, from + 9), b = await position(page, from)
  await page.getByRole('button', { name: '价格尺', exact: true }).click(); await page.mouse.click(a.x, a.y); await page.mouse.click(b.x, b.y+32)
  const ruler = page.getByRole('group', { name: '价格尺读数' }); await expect(ruler.getByLabel('B 价格')).toBeVisible()
  expect(Number(await ruler.getByLabel('A 位置').inputValue())).toBeGreaterThan(Number(await ruler.getByLabel('B 位置').inputValue()))
  expect(await ruler.innerText()).not.toMatch(/成交|\d{4}-\d{2}-\d{2}/); await page.keyboard.press('Escape')
  expect(requests).toEqual([])
})

test('random-time quote and range statistics keep dates concealed', async ({ page }) => {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post(`/api/trainings/${active.id}/abandon`)
  const response = await page.request.post('/api/trainings/random', { data: { dimension: 'random_time', code: '600519', window_bars: 40, initial_cash: 1_000_000 } })
  expect(response.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 120_000 })
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  await expect(quote(page).locator('.chart-quote-date')).toContainText('*')
  const from = await visibleStart(page)
  await drag(page, from, from + 12)
  await expect(page.getByRole('dialog').locator('.range-stat-dates')).toContainText('*')
  expect(await page.getByRole('dialog').innerText()).not.toMatch(/\d{4}-\d{2}-\d{2}/)
  await page.keyboard.press('Escape')
  await drag(page, from, from + 12)
  expect(await measurementCard(page).innerText()).not.toMatch(/\d{4}-\d{2}-\d{2}/)
  await page.keyboard.press('Escape')
  const a = await position(page, from + 9), b = await position(page, from)
  await page.getByRole('button', { name: '价格尺', exact: true }).click(); await page.mouse.click(a.x, a.y); await page.mouse.click(b.x, b.y+32)
  const ruler = page.getByRole('group', { name: '价格尺读数' }); await expect(ruler.getByLabel('B 价格')).toBeVisible()
  expect(Number(await ruler.getByLabel('A 位置').inputValue())).toBeGreaterThan(Number(await ruler.getByLabel('B 位置').inputValue()))
  expect(await ruler.innerText()).not.toMatch(/成交|\d{4}-\d{2}-\d{2}/); await page.keyboard.press('Escape')

})

test('RULER-ENTRY 右拖松手直接统计；静止右击和 Shift 两击均不选区', async ({ page }) => {
  await openChart(page)
  await expect(page.getByRole('button', { name: '测量', exact: true })).toHaveCount(0)
  const i = await visibleStart(page), a = await position(page, i), b = await position(page, i + 12)
  await page.mouse.move(a.x, a.y); await page.mouse.down({ button: 'right' }); await page.mouse.move(b.x, b.y, { steps: 5 }); await page.mouse.up({ button: 'right' })
  await page.screenshot({ path: evidencePath('right-release.png') })
  await expect(page.getByRole('dialog', { name: /区间统计/ })).toContainText('13 根 K 线', { timeout: 2000 })
  await page.keyboard.press('Escape')
  await page.mouse.click(a.x, a.y, { button: 'right' })
  await expect(page.getByRole('menuitem', { name: /区间统计/ })).toHaveCount(0)
  await page.keyboard.down('Shift'); await page.mouse.click(a.x, a.y); await page.mouse.click(b.x, b.y); await page.keyboard.up('Shift')
  await expect(page.locator('.range-measure-panel,.range-stat-dialog,.measure-anchor-line')).toHaveCount(0)
})

test('RULER-FREE 同柱空白两价可拖、可精确改位置和价格，不显示成交量', async ({ page }) => {
  await openChart(page)
  const start = await visibleStart(page), point = await position(page, start)
  const trigger = page.getByRole('button', { name: '价格尺', exact: true }); await expect(trigger).toBeVisible({ timeout: 2000 }); await trigger.click()
  await page.mouse.click(point.x, point.y); await page.mouse.click(point.x, point.y + 45)
  const panel = page.getByRole('group', { name: '价格尺读数' }); await expect(panel).toBeVisible()
  const first = panel.getByLabel('A 价格'), second = panel.getByLabel('B 价格')
  expect(Number(await first.inputValue())).toBeGreaterThan(Number(await second.inputValue()))
  await expect(panel.getByLabel('A 位置')).toHaveValue(await panel.getByLabel('B 位置').inputValue())
  const old = Number(await second.inputValue()); await page.mouse.move(point.x + 5, point.y + 45); await page.mouse.down(); await page.mouse.move(point.x + 32, point.y + 62, {steps: 6}); await page.mouse.up()
  expect(Number(await second.inputValue())).toBeLessThan(old)
  await panel.getByLabel('B 位置').fill(String(start + 2.5)); await panel.getByLabel('B 位置').press('Enter')
  await first.fill('1400.25'); await first.press('Enter'); await second.fill('1386.25'); await second.press('Enter')
  await expect(panel.getByLabel('B 位置')).toHaveValue(String(start + 2.5)); await expect(panel).toContainText('-14.00'); await expect(panel).toContainText('-1.00%'); expect(await panel.innerText()).not.toMatch(/成交|振幅|区间高低/)
  await page.screenshot({ path: evidencePath('price-ruler-edit.png') }); await page.keyboard.press('Escape'); await expect(panel).not.toBeVisible()
})

test('RULER-SNAP-OFFSET 整根柱内横向偏移仍吸附高/低，结果按涨跌着色', async ({ page }) => {
  await openChart(page)
  const real = await bars(page), panel = page.getByRole('group', { name: '价格尺读数' }), host = (await page.locator('.chart-host').boundingBox())!
  const sample = await page.evaluate(() => {
    const hook = (window as any).__trainerChart, list = hook.bars(), range = hook.visibleRange(), plot = hook.paneRects().candle, width = hook.viewportMetrics().width
    for (let i = Math.max(1, Math.ceil(range.from) + 1); i < Math.min(list.length, range.to) - 1; i++) {
      const bar = list[i], high = hook.pointToPixel(bar.timestamp, bar.high), low = hook.pointToPixel(bar.timestamp, bar.low)
      const next = hook.pointToPixel(list[i + 1].timestamp, bar.close)
      const barWidth = Math.abs(next.x - hook.pointToPixel(bar.timestamp, bar.close).x)
      if (high.x < 120 || high.x > width - 260 || barWidth < 4) continue
      if (Math.min(high.y, low.y) < 48 || Math.max(high.y, low.y) > plot.height - 24) continue
      if (low.y - high.y < 24) continue
      const others = [bar.open, bar.close].map(v => hook.pointToPixel(bar.timestamp, v).y)
      // The 4px test offsets must land nearer to high/low than to any other OHLC pixel.
      if (Math.min(...others.map(y => Math.abs(high.y - y)), Math.abs(low.y - high.y)) < 14) continue
      if (Math.min(...others.map(y => Math.abs(low.y - y)), Math.abs(low.y - high.y)) < 14) continue
      return { i, high, low, barWidth }
    }
    throw Error('No visible bar with enough vertical range for an offset snap test')
  })
  const dx = Math.min(2.5, Math.max(1, sample.barWidth / 2 - 0.5))
  const click = (p: {x:number;y:number}) => page.mouse.click(host.x + p.x + dx, host.y + p.y)
  await page.getByRole('button', { name: '价格尺', exact: true }).click(); await panel.getByLabel('吸附 OHLC').check()
  await click({ x: sample.high.x, y: sample.high.y - 4 }); await click({ x: sample.low.x, y: sample.low.y + 4 })
  expect(Number(await panel.getByLabel('A 价格').inputValue())).toBe(Number(real[sample.i]!.high.toFixed(2)))
  expect(Number(await panel.getByLabel('B 价格').inputValue())).toBe(Number(real[sample.i]!.low.toFixed(2)))
  await expect(panel.locator('small')).toHaveText(['高','低'])
  const result = panel.locator('.ruler-result')
  await expect(result).toHaveClass(/\bdown\b/)
  // 暗色面板的下跌色 token；不拿页面同名 class 自比较，避免两边一起错也通过。
  expect(await result.evaluate(el => getComputedStyle(el).color)).toBe('rgb(82, 179, 148)')
  await page.screenshot({ path: evidencePath('ruler-snap-offset.png') })
})

test('RULER-SNAP-RETRO 自由尺点后在面板勾选吸附立即按同柱最近 OHLC 重算', async ({ page }) => {
  await openChart(page)
  const real = await bars(page), panel = page.getByRole('group', { name: '价格尺读数' }), host = (await page.locator('.chart-host').boundingBox())!
  const sample = await page.evaluate(() => {
    const hook = (window as any).__trainerChart, list = hook.bars(), range = hook.visibleRange()
    for (let i = Math.max(1, Math.ceil(range.from)); i < Math.min(list.length, range.to); i++) {
      const b = list[i], high = hook.pointToPixel(b.timestamp, b.high), low = hook.pointToPixel(b.timestamp, b.low)
      if (high.x < 120 || high.x > hook.viewportMetrics().width - 260 || low.y - high.y < 24) continue
      const others = [b.open, b.close].map(v => hook.pointToPixel(b.timestamp, v).y)
      // The 6px free points must still be nearer to high/low than to any other OHLC pixel.
      if (Math.min(...others.map(y => Math.abs(high.y - y)), Math.abs(low.y - high.y)) < 10) continue
      if (Math.min(...others.map(y => Math.abs(low.y - y)), Math.abs(low.y - high.y)) < 10) continue
      return { i, high, low }
    }
    throw Error('No visible bar for retroactive snap test')
  })
  await page.getByRole('button', { name: '价格尺', exact: true }).click()
  await expect(panel.getByLabel('吸附 OHLC')).not.toBeChecked()
  await page.mouse.click(host.x + sample.high.x, host.y + sample.high.y - 6)
  await page.mouse.click(host.x + sample.low.x, host.y + sample.low.y + 6)
  const freeA = Number(await panel.getByLabel('A 价格').inputValue()), freeB = Number(await panel.getByLabel('B 价格').inputValue())
  expect(freeA).not.toBe(Number(real[sample.i]!.high.toFixed(2)))
  expect(freeB).not.toBe(Number(real[sample.i]!.low.toFixed(2)))
  await panel.getByLabel('吸附 OHLC').check()
  await expect.poll(async () => Number(await panel.getByLabel('A 价格').inputValue())).toBe(Number(real[sample.i]!.high.toFixed(2)))
  await expect.poll(async () => Number(await panel.getByLabel('B 价格').inputValue())).toBe(Number(real[sample.i]!.low.toFixed(2)))
  await expect(panel.locator('small')).toHaveText(['高','低'])
  await expect(panel.locator('.ruler-result')).toHaveClass(/\bdown\b/)
  await page.screenshot({ path: evidencePath('ruler-snap-retro-down.png') })
  await panel.getByLabel('B 价格').fill(String(real[sample.i]!.high + 10)); await panel.getByLabel('B 价格').press('Enter')
  await expect(panel.locator('.ruler-result')).toHaveClass(/\bup\b/)
  await page.screenshot({ path: evidencePath('ruler-snap-retro-up.png') })
})

test('RULER-SNAP 真实刻度与镜像邻近高收：只有明确最近的价吸附，关闭后允许右侧留白', async ({ page }) => {
  await openChart(page)
  const real = await bars(page), panel = page.getByRole('group', { name: '价格尺读数' }), host = (await page.locator('.chart-host').boundingBox())!
  const before = await page.evaluate(() => ({ range: (window as any).__trainerChart.visibleRange(), drawings: (window as any).__trainerChart.drawings() }))
  const writes: string[] = []; page.on('request', req => { if ((req.method() !== 'GET' || req.url().includes('/bars?')) && !req.url().includes('/api/diagnostics/events')) writes.push(req.url()) })
  for (const mirror of [false, true]) {
    if (mirror && await page.locator('body').evaluate(b => b.classList.contains('dark'))) await page.locator('.theme-toggle').click()
    if (mirror) { await page.getByRole('button', { name: '多空反转', exact: true }).click(); await expect.poll(async () => (await bars(page)).at(-1)!.close).not.toBe(real.at(-1)!.close) }
    const sample = await page.evaluate(mirror => {
      const hook = (window as any).__trainerChart, list = hook.bars(), range = hook.visibleRange(), plot = hook.paneRects().candle, width = hook.viewportMetrics().width
      for (let i = Math.max(0, Math.ceil(range.from)); i < Math.min(list.length, range.to); i++) {
        const b = list[i], coords = [b.open, b.close, b.high, b.low].map(v => hook.pointToPixel(b.timestamp,v)); const close = coords[1], high = coords[mirror ? 3 : 2]
        if (high.x < 120 || high.x > width/2 - 30 || Math.min(close.y, high.y) < 48 || Math.max(close.y, high.y) > plot.height-24) continue
        if (Math.abs(high.y-close.y) < 2 || Math.abs(high.y-close.y) > 8 || coords.some((p,i) => i !== 1 && p.y === close.y) || coords.some((p,i) => i !== (mirror ? 3 : 2) && p.y === high.y)) continue
        return {i, high, close, width}
      }
      throw Error('No visible bar with distinct neighbouring high and close pixels')
    }, mirror)
    const click = (p: {x:number;y:number}) => page.mouse.click(host.x + p.x, host.y + p.y)
    await page.getByRole('button', { name: '价格尺', exact:true }).click(); await panel.getByLabel('吸附 OHLC').check()
    await click(sample.high); await click(sample.close)
    expect(Number(await panel.getByLabel('A 价格').inputValue())).toBe(Number(real[sample.i]!.high.toFixed(2)))
    expect(Number(await panel.getByLabel('B 价格').inputValue())).toBe(Number(real[sample.i]!.close.toFixed(2)))
    await expect(panel.locator('small')).toHaveText(['高','收']); await page.screenshot({path: evidencePath(`ruler-snap-${mirror?'mirror':'normal'}.png`)})
    // A and B hit boxes overlap. A drag at its own dot must leave B intact.
    const bPrice = await panel.getByLabel('B 价格').inputValue(); await panel.getByLabel('吸附 OHLC').uncheck()
    await page.mouse.move(host.x+sample.high.x,host.y+sample.high.y); await page.mouse.down(); await page.mouse.move(host.x+sample.high.x+28,host.y+sample.high.y-12,{steps:4}); await page.mouse.up()
    await expect(panel.getByLabel('B 价格')).toHaveValue(bPrice); await expect(panel.locator('small')).toHaveText(['收'])
    await panel.getByLabel('A 位置').fill(String(sample.i + 5)); await panel.getByLabel('A 位置').press('Enter')
    // Enter the real close; the endpoint must land on the *displayed* close on either axis.
    await panel.getByLabel('A 价格').fill(bPrice); await panel.getByLabel('A 价格').press('Enter')
    const handle = (await page.locator('[data-ruler-point="A"]').boundingBox())!
    const expected = await page.evaluate(i => { const h=(window as any).__trainerChart,b=h.bars();return h.pointToPixel(b[i+5].timestamp,b[i].close) },sample.i)
    expect(Math.abs(handle.x+handle.width/2-host.x-expected.x)).toBeLessThanOrEqual(1); expect(Math.abs(handle.y+handle.height/2-host.y-expected.y)).toBeLessThanOrEqual(1)
    await click({x:sample.width-10,y:210}); await click({x:sample.width-30,y:255}); expect(Number(await panel.getByLabel('A 位置').inputValue())).toBeGreaterThan(real.length-1)
    expect(Number(await panel.getByLabel('B 位置').inputValue())).toBeLessThan(Number(await panel.getByLabel('A 位置').inputValue()))
    await expect(panel.locator('small')).toHaveCount(0); await page.screenshot({path:evidencePath(`ruler-blank-${mirror?'mirror':'normal'}.png`)})
    await page.keyboard.press('Escape')
  }
  expect(await page.evaluate(() => ({ range: (window as any).__trainerChart.visibleRange(), drawings: (window as any).__trainerChart.drawings() }))).toEqual(before)
  expect(writes.filter(url => !url.includes('/settings'))).toEqual([]) // mirror switch itself is a view preference
})

test('RULER-HANDOFF 尺端点只占左键，右拖直接切为统计且不遗留尺', async ({ page }) => {
  await openChart(page); const i=await visibleStart(page), a=await position(page,i), b=await position(page,i+9)
  await page.getByRole('button',{name:'价格尺',exact:true}).click(); await page.mouse.click(a.x,a.y); await page.mouse.click(b.x,b.y+30)
  await expect(page.locator('[data-ruler-point="A"]')).toBeVisible()
  await page.mouse.move(a.x,a.y); await page.mouse.down({button:'right'}); await page.mouse.move(b.x,b.y,{steps:6}); await page.mouse.up({button:'right'})
  await expect(measurementCard(page)).toContainText('10 根 K 线',{timeout:2000}); await expect(page.getByRole('group',{name:'价格尺读数'})).toHaveCount(0)
})

test('RULER-CANCEL 右拖过程中滚轮作废旧选区；下次右拖有效，面板内滚轮只滚列表', async ({ page }) => {
  await openChart(page)
  const i = await visibleStart(page), a = await position(page,i), b = await position(page,i+12)
  await page.mouse.move(a.x,a.y); await page.mouse.down({button:'right'}); await page.mouse.move(b.x,b.y,{steps:6})
  await expect(page.locator('.statistics-selection')).toBeVisible()
  const range = await page.evaluate(() => (window as any).__trainerChart.visibleRange())
  await page.mouse.wheel(0, 85)
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.visibleRange())).not.toEqual(range)
  await page.mouse.up({button:'right'})
  await expect(measurementCard(page)).toHaveCount(0,{timeout:2000}); await expect(page.locator('.statistics-selection')).toHaveCount(0)
  const next = await visibleStart(page); await drag(page,next,next+5); await expect(measurementCard(page)).toContainText('6 根 K 线')
  const list = measurementCard(page).locator('dl'); await list.hover(); await page.mouse.wheel(0,130)
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0); await expect(measurementCard(page)).toBeVisible()
})

test('RULER-ABS 普通与镜像的非 OHLC 绝对实价：同柱空白与右侧留白独立校验 A、B 和差额', async ({page}) => {
  await openChart(page)
  const original = await bars(page), basis = original[0]!.close, i = await visibleStart(page), candle = original[i]!
  const host = (await page.locator('.chart-host').boundingBox())!, panel = page.getByRole('group',{name:'价格尺读数'})
  // Derive oracle prices in the REAL domain, strictly above the bar's high, not from the UI or its inverse pixel helper.
  const expectedA = Number((candle.high + 43.17).toFixed(2)), expectedB = Number((candle.high + 79.53).toFixed(2))
  expect(Math.min(expectedA,expectedB)).toBeGreaterThan(candle.high)
  for (const mirror of [false,true]) {
    if (mirror) { await page.getByRole('button',{name:'多空反转',exact:true}).click();await expect.poll(async () => (await bars(page))[i]!.high).toBeCloseTo(2*basis-candle.low,5) }
    const xy = await page.evaluate(({mirror,basis,ts,a,b}) => {
      const h=(window as any).__trainerChart, project=(price:number)=>h.pointToPixel(ts,mirror ? 2*basis-price : price)
      const range=h.yAxisRange(), height=h.paneRects().candle.height
      return { a: project(a), b: project(b), width:h.viewportMetrics().width, lastX:h.pointToPixel(h.bars().at(-1).timestamp,h.bars().at(-1).close).x, height, unit: Math.abs(range.to-range.from)/height }
    },{mirror,basis,ts:candle.timestamp,a:expectedA,b:expectedB})
    for (const p of [xy.a,xy.b]) { expect(p.y).toBeGreaterThan(28); expect(p.y).toBeLessThan(xy.height-2) }
    const tolerance = xy.unit + 0.005 + 1e-8 // one physical CSS pixel of linear price axis plus rounding to cents
    expect(Number.isFinite(tolerance)).toBe(true);expect(tolerance).toBeLessThan(Math.abs(expectedB-expectedA)/4)
    for (const blank of [false,true]) {
      // CHART-SPACE-02 reduced the right margin from 80px to 24px: the only trailing blank
      // is a narrow strip beyond the last bar centre, so stay inside it while still proving
      // that both points are past the newest bar.
      const xA = blank ? xy.width-8 : xy.a.x, xB = blank ? xy.width-16 : xy.b.x
      if (blank) expect(Math.min(xA,xB)).toBeGreaterThan(xy.lastX+5)
      await page.getByRole('button',{name:'价格尺',exact:true}).click();await expect(panel.getByLabel('吸附 OHLC')).not.toBeChecked()
      await page.mouse.click(host.x+xA,host.y+xy.a.y);await page.mouse.click(host.x+xB,host.y+xy.b.y)
      const observedA=Number(await panel.getByLabel('A 价格').inputValue()), observedB=Number(await panel.getByLabel('B 价格').inputValue())
      expect(Math.abs(observedA-expectedA)).toBeLessThanOrEqual(tolerance); expect(Math.abs(observedB-expectedB)).toBeLessThanOrEqual(tolerance)
      const actualChange=Number(await panel.locator('.ruler-result strong').innerText())
      expect(Math.abs(actualChange-(expectedB-expectedA))).toBeLessThanOrEqual(tolerance*2);expect(actualChange).toBeCloseTo(observedB-observedA,2)
      await expect(panel.locator('small')).toHaveCount(0);await page.keyboard.press('Escape')
    }
  }
})

test('SETTLE-OVERLAY 结算层覆盖悬浮画线工具栏', async ({ page }) => {
  await openChart(page)
  const toolbar = page.locator('.draw-toolbar.is-floating')
  await expect(toolbar).toBeVisible()
  const box = (await toolbar.boundingBox())!
  const hitBefore = await page.evaluate(({x,y}) => !!document.elementFromPoint(x,y)?.closest('.draw-toolbar'), { x: box.x + 60, y: box.y + 30 })
  expect(hitBefore).toBe(true)
  await page.getByRole('button', { name: '提前结算' }).click()
  const end = page.getByRole('dialog', { name: '结束训练' })
  await end.getByRole('button', { name: '确认结算' }).click()
  const result = page.getByRole('dialog', { name: '训练结算' })
  await expect(result).toBeVisible()
  // The floating toolbar keeps its DOM and position; the settlement layer must own the hit test.
  const hit = await page.evaluate(({x,y}) => {
    const el = document.elementFromPoint(x,y)
    return { mask: !!el?.closest('.settle-mask'), toolbar: !!el?.closest('.draw-toolbar'), tag: el?.tagName ?? null }
  }, { x: box.x + 60, y: box.y + 30 })
  expect(hit.mask).toBe(true)
  expect(hit.toolbar).toBe(false)
  await page.screenshot({ path: evidencePath('settle-overlay.png') })
  await result.getByRole('button', { name: '留在当前界面' }).click()
})

test('RULER-PREPEND 延迟历史返回时取消已按住的右拖，不能把旧柱序交给新序列', async ({page}) => {
  await openChart(page)
  const oldCount=(await bars(page)).length, host=(await page.locator('.chart-host').boundingBox())!
  let release!: () => void, requested = false
  const held = new Promise<void>(resolve => { release=resolve })
  // Delay the response, not its contents. Real server, real candles, real gestures.
  await page.route(url => url.pathname.endsWith('/bars') && url.searchParams.has('before'), async route => {
    const response=await route.fetch(); requested=true; await held; await route.fulfill({response})
  })
  try {
    await page.mouse.move(host.x+host.width*.7,host.y+150); await page.mouse.down(); await page.mouse.move(host.x+host.width*.3,host.y+150,{steps:10}); await page.mouse.up()
    await page.mouse.move(host.x+host.width*.4,host.y+150); await page.mouse.wheel(0,6000)
    await expect.poll(()=>requested).toBe(true); expect((await bars(page)).length).toBe(oldCount)
    // At the extreme left the library can display only padding while load-more is pending.
    // Recenter on known bars with the user's Home shortcut BEFORE starting the right drag.
    await page.keyboard.press('Home'); await expect.poll(() => page.evaluate(() => {
      const h=(window as any).__trainerChart, w=h.viewportMetrics().width
      return h.bars().filter((b:any) => {const x=h.pointToPixel(b.timestamp,b.close).x;return x>80 && x<w-80}).length
    })).toBeGreaterThan(12)
    const pair=await page.evaluate(() => {const h=(window as any).__trainerChart,l=h.bars(),w=h.viewportMetrics().width;const xs=l.map((b:any)=>h.pointToPixel(b.timestamp,b.close).x).filter((x:number)=>x>8 && x<w-8); if(xs.length<2)throw Error('Need two old visible bars');return [xs[0],xs[Math.min(8,xs.length-1)]]})
    await page.mouse.move(host.x+pair[0]!,host.y+100); await page.mouse.down({button:'right'}); await page.mouse.move(host.x+pair[1]!,host.y+100,{steps:4}); await expect(page.locator('.statistics-selection')).toBeVisible()
    release(); await expect.poll(async ()=>(await bars(page)).length).toBeGreaterThan(oldCount)
    await page.mouse.up({button:'right'}); await expect(measurementCard(page)).toHaveCount(0); await expect(page.locator('.statistics-selection')).toHaveCount(0)
    const next=await visibleStart(page);await drag(page,next,next+2);await expect(measurementCard(page)).toContainText('3 根 K 线')
  } finally { release() }
})
