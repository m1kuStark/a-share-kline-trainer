import { expect, test, type Locator, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

// THEME-CUSTOM-01 自定义主题配色（设置 → 主题配色）。
// 硬口径（用户 2026-12-06 拍板）：涨跌方向色锁死红涨绿跌、K 线锁死阳空阴实、主题只存本机浏览器。
// 数值与样式口径由 server/test/theme-customization.test.ts 的独立 oracle 锁定；本文件只锁设置页接线与本机落盘。

async function openThemeSection(page: Page): Promise<Locator> {
  const active = await (await page.request.get('/api/trainings/active')).json()
  if (active.training) await page.request.post(`/api/trainings/${active.training.id}/abandon`)
  await page.goto('/')
  await expect(page.getByRole('button', { name: '开始训练', exact: true })).toBeEnabled({ timeout: 30_000 })
  await page.getByRole('button', { name: '训练默认设置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '训练默认设置', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '主题配色', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: '主题配色', exact: true })).toBeVisible()
  return dialog
}

/** input[type=color] 不能 fill：直接写值并派发 input 事件（与用户拖动取色器同一事件） */
async function setColorInput(locator: Locator, hex: string): Promise<void> {
  await locator.evaluate((element, value) => {
    const input = element as HTMLInputElement
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, hex)
}

function rgbOf(hex: string): [number, number, number] {
  const full = hex.trim().replace('#', '')
  expect(full, `色值必须是 #rrggbb：${hex}`).toMatch(/^[0-9a-fA-F]{6}$/)
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)]
}

test('预设主题即时生效并落盘，重载后仍是同一预设', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const dialog = await openThemeSection(page)
  const presets = dialog.getByRole('radiogroup', { name: '预设主题' })
  await expect(presets.getByRole('radio')).toHaveCount(5)
  const comfort = presets.getByRole('radio', { name: /柔和深色/ })
  await comfort.click()
  await expect(comfort).toHaveAttribute('aria-checked', 'true')
  expect(await page.evaluate(() => localStorage.getItem('trainer_theme_state'))).toContain('comfort-dark')
  // 非经典预设：body 写入图表 CSS 变量并挂 theme-custom 类
  expect(await page.evaluate(() => document.body.classList.contains('theme-custom'))).toBe(true)
  expect(await page.evaluate(() => document.body.style.getPropertyValue('--color-up-chart'))).not.toBe('')
  await page.reload()
  await expect(page.getByRole('button', { name: '开始训练', exact: true })).toBeEnabled({ timeout: 30_000 })
  expect(await page.evaluate(() => localStorage.getItem('trainer_theme_state'))).toContain('comfort-dark')
  await page.screenshot({ path: evidencePath('theme-preset-comfort-dark.png') })
})

test('逐项自定义只改指定项；方向色越界被拉回红系/绿系；单项可恢复预设', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const dialog = await openThemeSection(page)
  await setColorInput(dialog.locator('#theme-background'), '#101820')
  await expect(dialog.locator('#theme-background')).toHaveValue('#101820')
  expect(await page.evaluate(() => document.body.style.getPropertyValue('--chart-background'))).toBe('#101820')
  // 未改动的项仍跟随预设
  expect(await page.evaluate(() => document.body.style.getPropertyValue('--color-down-chart'))).toBe('#16a34a')
  // 上涨色给绿色：必须被拉回红系，方向不反转
  await setColorInput(dialog.locator('#theme-up'), '#00ff00')
  const up = await page.evaluate(() => document.body.style.getPropertyValue('--color-up-chart'))
  expect(up).not.toBe('#00ff00')
  const [ur, ug, ub] = rgbOf(up)
  expect(ur > ug && ur > ub, `上涨色必须落在红系：${up}`).toBe(true)
  // 下跌色给红色：必须被拉回绿系
  await setColorInput(dialog.locator('#theme-down'), '#ff0000')
  const down = await page.evaluate(() => document.body.style.getPropertyValue('--color-down-chart'))
  const [dr, dg, db] = rgbOf(down)
  expect(dg > dr && dg > db, `下跌色必须落在绿系：${down}`).toBe(true)
  await page.screenshot({ path: evidencePath('theme-custom-direction-clamped.png') })
  // 单项恢复：按钮出现→点击→消失，取值回到预设
  const restoreUp = dialog.getByRole('button', { name: '恢复预设' }).first()
  await expect(restoreUp).toBeVisible()
  await dialog.locator('#theme-up').locator('xpath=following-sibling::button[1]').click()
  await expect(dialog.locator('#theme-up')).toHaveValue('#ef4444')
})

test('均线线色与「MA 设置」共用一份数据：主题页取色写进 MA 设置，换预设时只动没改过的线', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const dialog = await openThemeSection(page)
  const readMa = () => page.evaluate(() => JSON.parse(localStorage.getItem('trainer_ma_settings') ?? 'null'))
  await setColorInput(dialog.locator('#theme-ma-0'), '#12ab34')
  await expect(dialog.locator('#theme-ma-0')).toHaveValue('#12ab34')
  const stored = await readMa()
  expect(stored.lines[0].color).toBe('#12ab34')
  expect(stored.custom[0]).toBe(true)
  // 换预设：改过的那条不动，其余两条跟随新预设
  await dialog.getByRole('radio', { name: /高对比深色/ }).click()
  const afterPreset = await readMa()
  expect(afterPreset.lines[0].color).toBe('#12ab34')
  expect(afterPreset.lines[1].color).toBe('#38bdf8')
  expect(afterPreset.lines[2].color).toBe('#e879f9')
  // 单项恢复预设：回到当前预设色并清掉标记
  await dialog.locator('#theme-ma-0').locator('xpath=following-sibling::button[1]').click()
  const restored = await readMa()
  expect(restored.lines[0].color).toBe('#fbbf24')
  expect(restored.custom[0]).toBe(false)
})

test('预览随配色即时变化；清除全部自定义与恢复默认主题回到经典深色零漂移', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const dialog = await openThemeSection(page)
  const preview = dialog.locator('.theme-preview')
  await expect(preview).toBeVisible()
  await setColorInput(dialog.locator('#theme-grid'), '#333333')
  await expect(preview.locator('line').first()).toHaveAttribute('stroke', '#333333')
  const clearAll = dialog.getByRole('button', { name: '清除全部自定义', exact: true })
  await expect(clearAll).toBeEnabled()
  await clearAll.click()
  await expect(clearAll).toBeDisabled()
  await expect(dialog.locator('#theme-grid')).toHaveValue('#292929')
  // 经典深色且无自定义：body 不再写任何图表变量，交回样式表
  expect(await page.evaluate(() => document.body.classList.contains('theme-custom'))).toBe(false)
  expect(await page.evaluate(() => document.body.style.getPropertyValue('--chart-background'))).toBe('')
  await dialog.getByRole('radio', { name: /暖调浅色/ }).click()
  await dialog.getByRole('button', { name: '恢复默认主题', exact: true }).click()
  const state = await page.evaluate(() => localStorage.getItem('trainer_theme_state'))
  expect(state).toContain('classic-dark')
  await page.screenshot({ path: evidencePath('theme-reset-classic-dark.png') })
})

/** 训练视图下打开主题配色分栏：设置面板是局部弹层，不卸载训练与图表 */
async function openThemeInTraining(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: '训练默认设置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '训练默认设置', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '主题配色', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: '主题配色', exact: true })).toBeVisible()
  return dialog
}

/** 建一笔训练并等图表与 MA 指标就绪（探针只在 journey 模式注入） */
async function openChart(page: Page): Promise<void> {
  const active = await (await page.request.get('/api/trainings/active')).json()
  if (active.training) await page.request.post(`/api/trainings/${active.training.id}/abandon`)
  const created = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000 } })
  expect(created.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 120_000 })
  await expect(page.locator('.loading-dot')).not.toBeVisible()
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.ma()?.periods)).toEqual([25, 60, 144])
}

const chartMa = (page: Page) => page.evaluate(() => (window as any).__trainerChart.ma())

test('主图均线实例真实取用「MA 设置」线色：主题页取色落到图表，换预设只动没改过的线', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await openChart(page)
  // 经典深色且无自定义：三条线是出厂默认色，不是主题另存的一份配色
  expect((await chartMa(page)).colors.slice(0, 3)).toEqual(['#f5a623', '#54b8cc', '#c793e0'])
  const dialog = await openThemeInTraining(page)
  await setColorInput(dialog.locator('#theme-ma-0'), '#12ab34')
  await expect.poll(async () => (await chartMa(page)).colors[0]).toBe('#12ab34')
  await dialog.getByRole('radio', { name: /高对比深色/ }).click()
  await expect.poll(async () => (await chartMa(page)).colors[1]).toBe('#38bdf8')
  expect((await chartMa(page)).colors[0]).toBe('#12ab34')
  await dialog.getByRole('button', { name: '恢复默认主题', exact: true }).click()
  await expect.poll(async () => (await chartMa(page)).colors.slice(0, 3)).toEqual(['#f5a623', '#54b8cc', '#c793e0'])
})

test('公式工作台「均线设置」未保存的草稿不改已发布标记：改色不保存，这条线仍跟随预设', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await openChart(page)
  // 进行中的训练锁住工作台。结算后留在同一张图上，不刷新页面或重置主题状态。
  const entry = page.getByRole('button', { name: '公式工作台', exact: true })
  await expect(entry).toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('button', { name: '提前结算', exact: true }).click()
  await page.getByRole('dialog', { name: '结束训练' }).getByRole('button', { name: '确认结算' }).click()
  await page.getByRole('dialog', { name: '训练结算' }).getByRole('button', { name: '留在当前界面' }).click()
  await expect(entry).toHaveAttribute('aria-disabled', 'false')
  // 均线设置现在在公式工作台里（训练页不再有 MA 设置按钮）：草稿只改 maDraft，不碰已发布标记
  await page.getByRole('button', { name: '公式工作台', exact: true }).click()
  await page.getByRole('tab', { name: '均线设置', exact: true }).click()
  await setColorInput(page.getByLabel('第 1 条均线颜色', { exact: true }), '#12ab34')
  // 不点「保存均线设置」，直接收起工作台
  await page.getByRole('button', { name: '公式工作台', exact: true }).click()
  const dialog = await openThemeInTraining(page)
  await expect(dialog.locator('#theme-ma-0')).toHaveValue('#f5a623')
  await expect(dialog.locator('#theme-ma-0').locator('xpath=following-sibling::button[1]')).toHaveCount(0)
  // 换预设：这条线没被标记，必须跟随预设色
  await dialog.getByRole('radio', { name: /高对比深色/ }).click()
  await expect(dialog.locator('#theme-ma-0')).toHaveValue('#fbbf24')
  await expect.poll(async () => (await chartMa(page)).colors[0]).toBe('#fbbf24')
})
