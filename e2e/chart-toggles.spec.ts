import { addBuiltinSubPane, builtinPaneButton, removeBuiltinSubPane, commonDrawingToolbar } from './training-flow'
import { evidencePath } from './runtime'
import { expect, test, type Page } from '@playwright/test'

// v1.4 窗格选择器取代 M6-04 的三个同期开关。第一个用例保留旧矩阵 ID，位置按新规格验收：
// ① 周期行只留视图开关；副图左上按钮展开单选菜单，唯一选中项必须对应窗格。
// ② 每次留空、重新添加后核对全部三个固定槽（含空位）和实际绘制窗格，刷新后再读。
// ③ 部分副图关闭时其余窗格的框选/双击最大化/画线保存恢复语义不变（TOG-OFF-COMPAT，
//    沿用 KDJ 关闭机制；回放 paneHeights 守卫的源码契约见 frontend-contract M6-01/M6-04 块）。
// KDJ 数值口径由 server/test/kdj-indicator.test.ts 的独立 oracle 锁定，此处不重复数值断言。

type Pane = { id: string; name: string; top: number; height: number; width: number; left: number }
const errors = new WeakMap<Page, string[]>()

test.beforeEach(({ page }) => {
  const list: string[] = []
  errors.set(page, list)
  page.on('pageerror', error => list.push(error.message))
})
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]) })

async function openChart(page: Page): Promise<void> {
  const active = await (await page.request.get('/api/trainings/active')).json()
  if (active.training) await page.request.post(`/api/trainings/${active.training.id}/abandon`)
  const response = await page.request.post('/api/trainings', {
    data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000 },
  })
  expect(response.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await expect(page.locator('.loading-dot')).not.toBeVisible()
  // 默认偏好（全开）：candle/VOL/MACD/KDJ 四个绘图窗格
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.panes().length)).toBe(4)
}

async function panes(page: Page): Promise<Pane[]> {
  return page.evaluate(() => (window as any).__trainerChart.panes())
}

async function paneNames(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as any).__trainerChart.indicatorPanes())
}

const builtins = ['VOL', 'MACD', 'KDJ'] as const

test('the three indicator toggles sit in the period row with aria-pressed and no topbar KDJ button', async ({ page }) => {
  await openChart(page)
  const row = page.locator('.training-context')
  const tabs = row.getByRole('tablist', { name: 'K线周期' })
  await expect(tabs.getByRole('tab')).toHaveText(['日K', '周K', '月K'])
  const invert = row.getByRole('button', { name: '多空反转', exact: true })
  await expect(invert).toHaveAttribute('aria-pressed', 'false')
  const tabsBox = (await tabs.boundingBox())!, view = (await invert.boundingBox())!
  expect(view.y + view.height).toBeGreaterThan(tabsBox.y)
  expect(view.y).toBeLessThan(tabsBox.y + tabsBox.height)
  const host = (await page.locator('.chart-host').boundingBox())!
  for (const [index, name] of builtins.entries()) {
    await expect(row.getByRole('button', { name, exact: true })).toHaveCount(0)
    await expect(page.locator('.top-actions').getByRole('button', { name, exact: true })).toHaveCount(0)
    const button = builtinPaneButton(page, index + 1, name)
    await expect(button).toBeVisible()
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    const box = (await button.boundingBox())!, pane = (await panes(page))[index + 1]!
    expect(box.y).toBeGreaterThanOrEqual(host.y + pane.top)
    expect(box.y).toBeLessThan(host.y + pane.top + box.height)
    expect(box.y + box.height).toBeLessThanOrEqual(host.y + pane.top + pane.height)
    expect(box.x).toBeGreaterThanOrEqual(host.x)
    expect(box.x).toBeLessThan(host.x + pane.width / 2)
    await button.click()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    const menu = page.getByRole('menu', { name: `副图 ${index + 1}指标`, exact: true })
    const current = menu.getByRole('menuitemradio', { checked: true })
    await expect(current).toHaveAccessibleName(name === 'VOL' ? '成交量 VOL' : name)
    await expect(current.locator('.pane-menu-check')).toBeVisible()
    await expect(current.locator('.pane-menu-check')).toHaveText('✓')
    await button.click()
    await expect(menu).toBeHidden()
  }
  await expect(page.locator('.theme-toggle')).toBeVisible()
  await page.screenshot({ path: evidencePath('chart-toggles-period-row.png') })
})

test('toggling each indicator removes and restores its pane immediately with independent persistence', async ({ page }) => {
  await openChart(page)
  await expect.poll(() => paneNames(page)).toEqual(['candle_pane', ...builtins])
  const slots: (typeof builtins[number] | null)[] = [...builtins]
  async function verifySlots() {
    await expect.poll(() => paneNames(page)).toEqual(['candle_pane', ...slots.filter(Boolean)])
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('trainer_chart_panes_v1')!).sub)
    expect(stored).toEqual(slots.map(name => name ? { kind: 'builtin', name } : { kind: 'none' }))
    for (const [index, name] of builtins.entries()) {
      await expect(builtinPaneButton(page, index + 1, name)).toHaveCount(slots[index] ? 1 : 0)
    }
    await expect(page.getByRole('button', { name: '添加副图', exact: true })).toHaveCount(slots.includes(null) ? 1 : 0)
  }
  for (const [index, name] of builtins.entries()) {
    await removeBuiltinSubPane(page, index + 1, name)
    slots[index] = null
    await verifySlots()
  }
  await page.reload()
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 15_000 })
  await verifySlots()
  for (const [index, name] of builtins.entries()) {
    await addBuiltinSubPane(page, name)
    slots[index] = name
    await verifySlots()
  }
  await page.reload()
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 15_000 })
  await verifySlots()
  await page.screenshot({ path: evidencePath('chart-toggles-all-back-on.png') })
})

test('box select, dbl-click maximize and drawing save/restore keep their semantics with some subcharts off', async ({ page }) => {
  await openChart(page)
  // 关 KDJ 与 MACD：只剩主图＋VOL，其余窗格交互语义必须不变
  await removeBuiltinSubPane(page, 3, 'KDJ')
  await removeBuiltinSubPane(page, 2, 'MACD')
  await expect.poll(() => paneNames(page)).toEqual(['candle_pane', 'VOL'])
  const host = (await page.locator('.chart-host').boundingBox())!

  // 框选缩放从主图启动照常
  const before = await page.evaluate(() => (window as any).__trainerChart.visibleRange())
  await page.mouse.move(host.x + host.width * .3, host.y + 150)
  await page.mouse.down()
  await page.mouse.move(host.x + host.width * .7, host.y + 150, { steps: 10 })
  await expect(page.locator('.select-rect')).toBeVisible()
  await page.mouse.up()
  await expect(page.locator('.select-rect')).not.toBeVisible()
  const after = await page.evaluate(() => (window as any).__trainerChart.visibleRange())
  expect(after.to - after.from).toBeLessThan(before.to - before.from)

  // 双击 VOL 窗格：最大化（主图高度归零），再双击还原
  const vol = (await panes(page)).find(pane => pane.name === 'VOL')!
  await page.mouse.dblclick(host.x + vol.width * .45, host.y + vol.top + vol.height * .5)
  await expect.poll(async () => (await panes(page))[0].height).toBe(0)
  await page.mouse.dblclick(host.x + vol.width * .45, host.y + 100)
  await expect.poll(async () => (await panes(page))[0].height).toBeGreaterThan(0)

  // 画线落在主图：保存刷新（KDJ/MACD 仍关）后按语义 paneId 恢复
  await commonDrawingToolbar(page).getByRole('button', { name: '线段', exact: true }).click()
  const candle = (await panes(page))[0]
  await page.mouse.click(host.x + candle.width * .25, host.y + candle.top + candle.height * .3)
  await page.waitForTimeout(560)
  await page.mouse.click(host.x + candle.width * .65, host.y + candle.top + candle.height * .7)
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.drawings().length)).toBe(1)
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  const saved = await page.evaluate(() => (window as any).__trainerChart.drawings())
  expect(saved[0].paneId).toBe('candle_pane')
  await page.reload()
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.drawings?.().length)).toBe(1)
  const restored = await page.evaluate(() => (window as any).__trainerChart.drawings())
  expect(restored[0].paneId).toBe('candle_pane')
  await page.screenshot({ path: evidencePath('chart-toggles-off-compat-drawing.png') })
})
