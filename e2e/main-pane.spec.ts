import { expect, test, type Page } from '@playwright/test'
import { gzipSync } from 'node:zlib'
import { replayFactsFixture } from '../server/test/replay-facts-ac.fixture'
import { evidencePath } from './runtime'
import { choosePaneIndicator } from './support/formula-studio'
import { addBuiltinSubPane, commonDrawingToolbar, removeBuiltinSubPane } from './training-flow'

type Pane = { id: string; name: string; top: number; height: number; width: number }
const hide = (page: Page) => page.getByRole('button', { name: '隐藏主图', exact: true })
const restore = (page: Page) => page.getByRole('button', { name: '恢复主图', exact: true })
const panes = (page: Page): Promise<Pane[]> => page.evaluate(() => (window as any).__trainerChart.panes())
const capture = (page: Page) => page.evaluate(() => (window as any).__trainerChart.capture())
const count = (page: Page) => page.evaluate(() => {
  const { from, to } = (window as any).__trainerChart.visibleRange()
  return to - from
})
const settle = (page: Page) => page.evaluate(() => new Promise<void>(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))))

const errors = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page }) => {
  test.setTimeout(90_000)
  errors.set(page, [])
  page.on('pageerror', error => errors.get(page)!.push(error.message))
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
})
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]) })

test('restores a manual split even when hiding from a maximized subchart', async ({ page }) => {
  await start(page)
  const handle = page.locator('.chart-host div[style*="cursor: ns-resize"][style*="height: 7px"]').first()
  const box = (await handle.boundingBox())!
  const x = box.x + box.width * .6, y = box.y + box.height / 2
  const initial = (await panes(page))[1].height
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - 48)
  await page.waitForTimeout(35)
  await page.mouse.move(x, y - 49)
  await page.mouse.up()
  await expect.poll(async () => (await panes(page))[1].height).toBeGreaterThan(initial + 25)
  await settle(page)
  const original = await panes(page)
  const host = (await page.locator('.chart-host').boundingBox())!
  await page.mouse.dblclick(x, host.y + original[1].top + original[1].height / 2)
  await expect.poll(async () => (await panes(page))[0].height).toBe(0)
  await hide(page).click()
  await subchartsOnly(page, 3)
  await page.getByRole('tab', { name: '周K', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.bars().at(-1).chartTimeframe)).toBe('1W')
  await expect(page.locator('.loading-dot')).toBeHidden()
  await page.keyboard.press('Space')
  await expect(page.locator('.training-current-date')).toContainText('2025-01-03')
  await subchartsOnly(page, 3)
  await restore(page).click()
  await settle(page)
  expect((await panes(page)).map(p => p.height)).toEqual(original.map(p => p.height))
})

async function start(page: Page) {
  const created = await page.request.post('/api/trainings', {
    data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000 },
  })
  expect(created.status()).toBe(201)
  const { training } = await created.json()
  expect((await page.request.post(`/api/trainings/${training.id}/trade`, { data: { side: 'buy', weightPct: 10 } })).ok()).toBe(true)
  await page.goto('/')
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存', { timeout: 30_000 })
  await expect(page.locator('.trade-marker-badge')).toHaveCount(1)
  await expect(page.locator('.chart-quote')).toBeVisible()
  await expect(hide(page)).toBeEnabled()
  await settle(page)
  return training.id
}

async function subchartsOnly(page: Page, expected: number) {
  await expect(restore(page)).toBeEnabled()
  await expect.poll(async () => (await panes(page))[0].height).toBe(0)
  await settle(page)
  const [main, ...subs] = await panes(page)
  expect(main.id).toBe('candle_pane')
  expect(subs).toHaveLength(expected)
  // Check actual canvases as well as the library's own geometry. Only separators may occupy extra space.
  const bounds = await page.locator('.chart-host').evaluate(el => {
    const box = el.getBoundingClientRect()
    return Array.from(el.querySelectorAll('canvas'), canvas => {
      const r = canvas.getBoundingClientRect()
      return { top: r.top - box.top, height: r.height, width: r.width }
    })
  })
  expect(bounds[0].height).toBe(0)
  const axis = await page.evaluate(() => (window as any).__trainerChart.paneRects().xAxis)
  let edge = 0
  for (const sub of subs) {
    expect(Math.abs(sub.top - edge)).toBeLessThanOrEqual(2)
    expect(sub.height).toBeGreaterThan(40)
    expect(bounds.some(b => b.width > sub.width / 2 && Math.abs(b.top - sub.top) < 1 && Math.abs(b.height - sub.height) < 1)).toBe(true)
    edge = sub.top + sub.height
  }
  expect(edge).toBeCloseTo(axis.top)
  expect(axis.height).toBeGreaterThan(0)
  expect(await page.evaluate(() => (window as any).__trainerChart.xAxisLabels().length)).toBeGreaterThan(0)
  expect(await page.evaluate(() => {
    const chart = (window as any).__trainerChart
    return ['costLine', 'bsMark', 'phasePriceLine', 'orderTriggerMark'].map(name => chart.overlayCount(name))
  })).toEqual([0, 0, 0, 0])
  await expect(page.locator('[data-pane-key="main"], .chart-quote, .hover-card, .trade-marker-badge, .trade-marker-details, .order-tooltip, .anchor-dot, .kline-pop-ghost')).toHaveCount(0)
}

test('restores a tall VOL split on a smaller screen without losing the preferred height', async ({ page }) => {
  const large = { width: 1600, height: 1080 }
  await page.setViewportSize(large)
  await start(page)
  const initial = await panes(page)
  expect(initial[1].name).toBe('VOL')
  const handle = page.locator('.chart-host div[style*="cursor: ns-resize"][style*="height: 7px"]').first()
  const box = (await handle.boundingBox())!
  const x = box.x + box.width * .6, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - 300)
  await page.waitForTimeout(35)
  await page.mouse.move(x, y - 301)
  await page.mouse.up()
  await settle(page)
  const preferred = await panes(page)
  expect(preferred[1].height).toBeGreaterThan(initial[1].height + 280)
  expect(preferred[0].height).toBeGreaterThan(100)
  await hide(page).click()
  await subchartsOnly(page, 3)
  await page.setViewportSize({ width: 1024, height: 680 })
  await subchartsOnly(page, 3)
  await restore(page).click()
  await settle(page)
  const compact = await panes(page)
  expect(compact.map(p => p.name)).toEqual(preferred.map(p => p.name))
  expect(compact[0].height).toBeGreaterThanOrEqual(99)
  expect((await page.locator('.chart-host canvas').first().boundingBox())!.height).toBeGreaterThanOrEqual(99)
  expect(compact[1].height).toBeLessThan(preferred[1].height)
  expect(compact.slice(1).every(p => p.height > 40)).toBe(true)
  // A second toggle must not promote the temporary compression to a preference.
  await hide(page).click()
  await subchartsOnly(page, 3)
  await restore(page).click()
  await settle(page)
  expect((await panes(page)).map(p => p.height)).toEqual(compact.map(p => p.height))
  await page.setViewportSize(large)
  await expect.poll(async () => (await panes(page)).map(p => p.height)).toEqual(preferred.map(p => p.height))
})

test('hiding the main pane clears a pinned trade price location', async ({ page }) => {
  await start(page)
  const arrows = () => page.evaluate(() => (window as any).__trainerChart.overlayCount('bsMark'))
  await page.locator('.trade-marker-badge').click()
  // Otherwise pointerdown outside the details would cancel the location before hiding.
  await page.getByRole('button', { name: '固定', exact: true }).click()
  await page.getByRole('button', { name: '定位成交价' }).click()
  await expect.poll(arrows).toBe(1)
  await hide(page).click()
  await subchartsOnly(page, 3)
  await restore(page).click()
  await expect(page.locator('.trade-marker-badge')).toHaveText('B')
  await settle(page)
  await expect(page.locator('.trade-marker-details')).toHaveCount(0)
  expect(await arrows()).toBe(0)
})

function legacyLines(timestamp: number, hidden: number, shown: number) {
  const line = (id: string, value: number, color: string) => ({
    id, name: 'horizontalStraightLine', paneId: 'candle_pane', points: [{ timestamp, value }],
    styles: { line: { color, size: 4, style: 'solid' } },
  })
  return [{ ...line('hidden', hidden, '#fb03df'), visible: false }, line('shown', shown, '#07fbc5')]
}

async function checkLegacyLines(page: Page) {
  // Both lines are in range. Sample actual paint, not the serialized visible flag.
  const ink = () => page.locator('.chart-host canvas').evaluateAll(nodes => {
    let hidden = 0, shown = 0
    for (const node of nodes) {
      const canvas = node as HTMLCanvasElement
      if (canvas.width < 200 || !canvas.height) continue
      const pixels = canvas.getContext('2d')!.getImageData(Math.floor(canvas.width / 2), 0, 32, canvas.height).data
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] === 251 && pixels[i + 1] === 3 && pixels[i + 2] === 223) hidden++
        if (pixels[i] === 7 && pixels[i + 1] === 251 && pixels[i + 2] === 197) shown++
      }
    }
    return { hidden, shown }
  })
  await expect.poll(async () => (await ink()).shown).toBeGreaterThan(30)
  expect((await ink()).hidden).toBe(0)
  expect((await capture(page)).drawings).toMatchObject([{ id: 'hidden', visible: false }, { id: 'shown' }])
}

test('keeps legacy hidden drawings invisible and persists only their saved visibility', async ({ page }) => {
  const id = await start(page)
  const url = `/api/trainings/${id}/drawings`
  const { timestamp, from, to } = await page.evaluate(() => {
    const chart = (window as any).__trainerChart
    return { timestamp: chart.bars().at(-1).timestamp, ...chart.yAxisRange() }
  })
  const lines = legacyLines(timestamp, from + (to - from) * .35, from + (to - from) * .65)
  expect((await page.request.put(url, { data: lines })).ok()).toBe(true)
  await page.reload()
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await checkLegacyLines(page)
  const before = (await capture(page)).drawings
  expect(before[1]).not.toHaveProperty('visible')
  await hide(page).click()
  await subchartsOnly(page, 3)
  expect((await capture(page)).drawings).toEqual(before)
  await restore(page).click()
  await checkLegacyLines(page)
  const host = (await page.locator('.chart-host').boundingBox())!
  const height = (await panes(page))[0].height
  await commonDrawingToolbar(page).getByRole('button', { name: '线段', exact: true }).click()
  await page.mouse.click(host.x + host.width * .25, host.y + height * .2)
  await page.mouse.click(host.x + host.width * .6, host.y + height * .8)
  await expect.poll(async () => (await capture(page)).drawings.length).toBe(3)
  await hide(page).click()
  await subchartsOnly(page, 3)
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  const saved = (await (await page.request.get(url)).json()).drawings
  expect(saved).toHaveLength(3)
  expect(saved.filter((d: { visible?: boolean }) => d.visible === false)).toEqual([before[0]])
})

test('respects legacy hidden drawings in read-only replay', async ({ page }) => {
  const file = replayFactsFixture()
  for (const cp of file.checkpoints) cp.chart!.drawings = legacyLines(Date.UTC(2025, 11, 22), 9.6, 10.4)
  await page.goto('/')
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  await page.getByLabel('导入录制', { exact: true }).setInputFiles({
    name: 'visibility.gz', mimeType: 'application/gzip', buffer: gzipSync(JSON.stringify(file)),
  })
  await expect(page.getByRole('button', { name: '关闭回放' })).toBeVisible()
  await checkLegacyLines(page)
})

test('hides the price pane and restores drawings trades and recording geometry', async ({ page }) => {
  await start(page)
  const original = await panes(page)
  expect(original.map(p => p.name)).toEqual(['candle_pane', 'VOL', 'MACD', 'KDJ'])
  const host = (await page.locator('.chart-host').boundingBox())!
  await commonDrawingToolbar(page).getByRole('button', { name: '线段', exact: true }).click()
  await page.mouse.click(host.x + host.width * .25, host.y + original[0].height * .3)
  await page.mouse.click(host.x + host.width * .65, host.y + original[0].height * .7)
  await expect.poll(async () => (await capture(page)).drawings.length).toBe(1)
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  const before = await capture(page)
  expect(before.drawings[0].paneId).toBe('candle_pane')
  expect(before.view.paneHeights.candle_pane).toBeGreaterThan(0)
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.hover-card')).toBeVisible()
  await hide(page).click()
  await subchartsOnly(page, 3)
  expect((await panes(page)).slice(1).every((p, i) => p.height > original[i + 1].height)).toBe(true)
  expect((await capture(page)).view).toEqual(before.view)
  expect((await capture(page)).drawings).toEqual(before.drawings)
  await page.keyboard.press('Space')
  await expect(page.locator('.training-current-date')).toContainText('2025-01-03')
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.bars().at(-1).date)).toBe('2025-01-03')
  await expect(page.locator('.status-message')).toHaveText('推进至 2025-01-03')
  await page.keyboard.press('ArrowLeft')
  await subchartsOnly(page, 3)
  await page.mouse.move(host.x + host.width / 2, host.y + 65)
  await page.waitForTimeout(1150) // Beyond the documented hover delay.
  await expect(page.locator('.hover-card')).toHaveCount(0)
  const bars = await count(page)
  await page.keyboard.press('ArrowUp')
  await expect.poll(() => count(page)).toBeLessThan(bars)
  await settle(page)
  expect(await count(page)).toBeLessThan(bars)
  await page.screenshot({ path: evidencePath('main-pane-hidden.png') })
  for (const [key, tf] of [[']', '1W'], ['[', '1D']]) {
    await page.keyboard.press(key)
    await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.bars().at(-1).chartTimeframe)).toBe(tf)
    await subchartsOnly(page, 3)
  }
  await restore(page).click()
  await expect(page.locator('.trade-marker-badge')).toHaveText('B')
  await expect(page.locator('.status-message')).toHaveText(/^推进至 2025-01-03，收盘 \d+\.\d{2}$/)
  await expect(page.locator('.chart-quote')).toBeVisible()
  await expect(page.locator('[data-pane-key="main"]')).toContainText('MA 均线')
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.hover-card')).toBeVisible()
  await settle(page)
  expect((await panes(page)).map(p => p.height)).toEqual(original.map(p => p.height))
  expect((await capture(page)).drawings).toEqual(before.drawings)
  const anchors = await page.evaluate(() => (window as any).__trainerChart.geometry()[0].anchors)
  const x = host.x + (anchors[0].x + anchors[1].x) / 2, y = host.y + (anchors[0].y + anchors[1].y) / 2
  await page.mouse.click(x, y)
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.singleSelected())).toBe(before.drawings[0].id)
  expect(await page.evaluate(() => (window as any).__trainerChart.costLine()?.value)).toBeGreaterThan(0)
  await page.screenshot({ path: evidencePath('main-pane-restored.png') })
})

test('keeps a formula on the shared time axis across periods and never leaves an empty chart', async ({ page }) => {
  const ids: number[] = []
  try {
    for (const [placement, name, source] of [['main', 'PANE_MAIN', 'M:MA(CLOSE,5);'], ['sub', 'PANE_SUB', 'S:CLOSE;']]) {
      const response = await page.request.post('/api/formulas', { data: { name, placement, source } })
      expect(response.status()).toBe(201)
      ids.push((await response.json()).id)
    }
    await start(page)
    await choosePaneIndicator(page, '主图', 'PANE_MAIN')
    await choosePaneIndicator(page, '副图 3', 'PANE_SUB')
    const readout = page.locator('[data-pane-key="sub:2"] .formula-readouts b')
    await expect(readout).toHaveText(/^\d+\.\d{3}$/)
    await hide(page).click()
    for (const [tf, key] of [['1D', ''], ['1W', ']'], ['1D', '[']]) {
      if (key) await page.keyboard.press(key)
      await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.bars().at(-1).chartTimeframe)).toBe(tf)
      await subchartsOnly(page, 3)
      const point = await page.evaluate(() => {
        const chart = (window as any).__trainerChart, bar = chart.bars().at(-15)
        return { x: chart.pointToPixel(bar.timestamp, 0, 'VOL').x, text: bar.close.toFixed(3) }
      })
      const host = (await page.locator('.chart-host').boundingBox())!
      const vol = (await panes(page))[1]
      expect(vol.name).toBe('VOL')
      await page.mouse.move(host.x + point.x, host.y + vol.top + vol.height / 2)
      await expect(readout).toHaveText(point.text)
    }
    await removeBuiltinSubPane(page, 1, 'VOL')
    await removeBuiltinSubPane(page, 2, 'MACD')
    await page.setViewportSize({ width: 1024, height: 680 })
    await subchartsOnly(page, 1)
    // The new control must not squeeze the symbol down to a single character.
    expect(await page.locator('.training-topbar .workspace-title').evaluate(el => el.clientWidth)).toBeGreaterThanOrEqual(80)
    await page.keyboard.press(']')
    await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.bars().at(-1).chartTimeframe)).toBe('1W')
    await subchartsOnly(page, 1)
    await expect(readout).toHaveText(/^\d+\.\d{3}$/)
    await restore(page).click()
    await expect(page.locator('[data-pane-key="main"] .formula-readouts b')).toHaveText(/^\d+\.\d{3}$/)
    await expect(page.locator('[data-pane-key="main"]')).toContainText('PANE_MAIN')
    await hide(page).click()
    await subchartsOnly(page, 1)
    await expect(readout).toBeVisible()
    await page.screenshot({ path: evidencePath('main-pane-formula-only.png') })
    await page.getByRole('button', { name: /切换副图 3指标/ }).click()
    await page.getByRole('menuitemradio', { name: '留空' }).click()
    await expect(hide(page)).toBeDisabled()
    await expect.poll(async () => (await panes(page))[0].height).toBeGreaterThan(200)
    await expect(page.locator('.chart-quote')).toBeVisible()
    await addBuiltinSubPane(page, 'MACD')
    await hide(page).click()
    await subchartsOnly(page, 1)
  } finally {
    for (const id of ids) await page.request.delete('/api/formulas/' + id)
  }
})

test('space immediately after hiding the main pane advances rather than undoing the toggle', async ({page}) => {
  await start(page)
  await hide(page).click()
  await subchartsOnly(page, 3)
  await page.keyboard.press('Space')
  await expect(page.locator('.training-current-date')).toContainText('2025-01-03', {timeout: 3500})
  await subchartsOnly(page, 3)
  await restore(page).click()
  await page.keyboard.press('Space')
  await expect(page.locator('.training-current-date')).not.toContainText('2025-01-03', {timeout: 3500})
  await expect(hide(page)).toBeEnabled()
})
