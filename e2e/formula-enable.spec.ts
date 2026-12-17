import { expect, test, type Locator, type Page } from '@playwright/test'
import { evidencePath } from './runtime'
import { choosePaneIndicator, closeStudio, openStudio, studioRegion } from './support/formula-studio'
import { settleThroughConfirmation } from './training-flow'

// 工作台保存的是库状态；训练中的手动选择是另一个操作，不能把它当作自动挂载或自动移除的证据。
// V14-FORMULA-AUTO-01：保存启用不会自动占槽，保存停用后下一场仍画旧线；两个 fixme 保留原期望，手选不能代替。
// 夹具只动本轮隔离库；只拦截专门验证保存失败的 PUT。
test.setTimeout(180_000)

type Formula = { id: number; name: string; source: string; builtin: boolean; enabled: boolean; placement: 'main' | 'sub' }
const CUSTOM = 'ENABLE_CUSTOM'
const errors = new WeakMap<Page, string[]>()

async function formulas(page: Page): Promise<Formula[]> {
  const response = await page.request.get('/api/formulas')
  expect(response.status()).toBe(200)
  return (await response.json()).formulas
}

async function resetFormulas(page: Page): Promise<void> {
  for (const item of await formulas(page)) {
    if (item.builtin && item.enabled) {
      expect((await page.request.put('/api/formulas/' + item.id, { data: { enabled: false } })).status()).toBe(200)
    } else if (!item.builtin && item.name === CUSTOM) {
      expect((await page.request.delete('/api/formulas/' + item.id)).status()).toBe(204)
    }
  }
}

test.beforeEach(async ({ page }) => {
  const pageErrors: string[] = []
  errors.set(page, pageErrors)
  page.on('pageerror', error => pageErrors.push(error.message))
  const activeResponse = await page.request.get('/api/trainings/active')
  expect(activeResponse.status()).toBe(200)
  const active = (await activeResponse.json()).training
  if (active) expect((await page.request.post('/api/trainings/' + active.id + '/abandon')).status()).toBe(200)
  await resetFormulas(page)
  await page.goto('/')
})

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
  await resetFormulas(page)
  expect(errors.get(page)).toEqual([])
})

async function startChart(page: Page): Promise<void> {
  const created = await page.request.post('/api/trainings', {
    data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1_000_000 },
  })
  expect(created.status()).toBe(201)
  await page.goto('/')
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled({ timeout: 60_000 })
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
}

async function chartLines(page: Page, id: number): Promise<Array<{ name: string; paneId: string; hasResult: boolean }>> {
  await expect.poll(() => page.evaluate(() => typeof (window as any).__trainerChart?.formulaIndicators)).toBe('function')
  return page.evaluate(formulaId => (window as any).__trainerChart.formulaIndicators()
    .filter((line: { name: string }) => line.name.startsWith('FORMULA_' + formulaId + '_')), id)
}

const enabled = (studio: Locator) => studio.getByRole('checkbox', { name: /在图表启用/ })

async function editSaved(page: Page, name: string): Promise<Locator> {
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: new RegExp(name) }).click()
  await studio.getByRole('tab', { name: '说明与参数' }).click()
  return studio
}

async function createCustom(page: Page, placement: Formula['placement'], on: boolean): Promise<Formula> {
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: placement === 'main' ? '+ 主图' : '+ 副图', exact: true }).click()
  await studio.getByLabel('公式名称', { exact: true }).fill(CUSTOM)
  await studio.getByLabel('公式源码', { exact: true }).fill('MA5:MA(CLOSE,5);')
  await enabled(studio).setChecked(on)
  // 显式校验会结束源码编辑触发的延迟校验；否则后到的校验回执可能先清掉创建成功提示。
  await studio.getByRole('button', { name: '校验', exact: true }).click()
  await expect(studio.locator('.status-validation')).toHaveText('语法通过')
  const [created] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas' && r.request().method() === 'POST'),
    studio.getByRole('button', { name: '保存', exact: true }).click(),
  ])
  expect(created.status()).toBe(201)
  expect(created.request().postDataJSON()).toMatchObject({ enabled: on, placement })
  const saved: Formula = await created.json()
  expect(saved).toMatchObject({ enabled: on, placement })
  await expect(studio.locator('.library-foot')).toContainText('已保存新公式')
  await expect(studio.getByRole('button', { name: new RegExp(CUSTOM) })).toBeVisible()
  return saved
}

async function changeEnabled(page: Page, studio: Locator, formula: Formula, on: boolean): Promise<void> {
  await expect(enabled(studio)).toBeChecked({ checked: !on })
  await enabled(studio).setChecked(on)
  const [saved] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === `/api/formulas/${formula.id}` && r.request().method() === 'PUT'),
    studio.getByRole('button', { name: '保存', exact: true }).click(),
  ])
  expect(saved.status()).toBe(200)
  const payload = saved.request().postDataJSON()
  expect(payload.enabled).toBe(on)
  if (formula.builtin) {
    expect(payload).not.toHaveProperty('name')
    expect(payload).not.toHaveProperty('source')
    expect(payload).not.toHaveProperty('parameters')
  }
  await expect(studio.locator('.library-foot')).toContainText('已保存修改')
  expect((await formulas(page)).find(item => item.id === formula.id)?.enabled).toBe(on)
}

async function exerciseSaved(page: Page, formula: Formula, count: number): Promise<void> {
  const studio = await editSaved(page, formula.name)
  if (formula.builtin) {
    await expect(studio.getByLabel('公式名称', { exact: true })).toBeDisabled()
    await expect(studio.getByLabel('公式源码', { exact: true })).toHaveAttribute('contenteditable', 'false')
  }
  await changeEnabled(page, studio, formula, true)
  await closeStudio(page)
  await startChart(page)
  const pane = formula.placement === 'main' ? '主图' : '副图 3'
  await choosePaneIndicator(page, pane, formula.name)
  const plotted = async () => {
    await expect.poll(async () => (await chartLines(page, formula.id)).map(line => line.hasResult)).toEqual(Array(count).fill(true))
    const lines = await chartLines(page, formula.id)
    expect(new Set(lines.map(line => line.paneId)).size).toBe(1)
    expect(lines[0].paneId === 'candle_pane').toBe(formula.placement === 'main')
  }
  await plotted()
  await page.screenshot({ path: evidencePath(`formula-enabled-${formula.name}-${formula.placement}.png`) })
  await page.reload()
  await plotted()
  // 先在图上移除，验证视图记忆；随后结算再编辑库标记，不能在运行的训练里打开 IDE。
  await choosePaneIndicator(page, pane, formula.placement === 'main' ? 'MA 均线' : 'KDJ')
  await expect.poll(() => chartLines(page, formula.id)).toEqual([])
  await page.reload()
  await expect(page.getByRole('button', { name: `切换${pane}指标，当前 ${formula.placement === 'main' ? 'MA 均线' : 'KDJ'}`, exact: true })).toBeVisible()
  await expect.poll(() => chartLines(page, formula.id)).toEqual([])
  await settleThroughConfirmation(page, 'home')
  const reopenedAfterUse = await editSaved(page, formula.name)
  await changeEnabled(page, reopenedAfterUse, formula, false)
  await closeStudio(page)
  await page.reload()
  const reopened = await editSaved(page, formula.name)
  await expect(enabled(reopened)).not.toBeChecked()
  expect((await formulas(page)).find(item => item.id === formula.id)).toMatchObject({ enabled: false, source: formula.source, placement: formula.placement })
}

async function exerciseCustom(page: Page, placement: Formula['placement']): Promise<void> {
  const saved = await createCustom(page, placement, false)
  await closeStudio(page)
  await startChart(page)
  await expect.poll(() => chartLines(page, saved.id)).toEqual([])
  await settleThroughConfirmation(page, 'home')
  await exerciseSaved(page, saved, 1)
}

test('公式启停：自定义副图创建停用、启停保存与手动挂图跨刷新', async ({ page }) => {
  await exerciseCustom(page, 'sub')
})
test('公式启停：自定义主图创建停用、启停保存与手动挂图跨刷新', async ({ page }) => {
  await exerciseCustom(page, 'main')
})

for (const preset of [
  { name: 'MA_BULL_MAIN', placement: 'main', lines: 4 },
  { name: 'WEEK_MACD_SUB', placement: 'sub', lines: 3 },
  { name: 'MACD_CROSS_SUB', placement: 'sub', lines: 3 },
]) {
  test(`公式启停：内置 ${preset.name} 按预设位置手动挂载、刷新和停用`, async ({ page }) => {
    const formula = (await formulas(page)).find(item => item.builtin && item.name === preset.name)!
    expect(formula).toMatchObject({ enabled: false, placement: preset.placement })
    await exerciseSaved(page, formula, preset.lines)
  })
}

test('公式启停：保存失败显示错误并清除上次成功提示', async ({ page }) => {
  const saved = await createCustom(page, 'sub', true)
  const studio = studioRegion(page)
  await studio.getByRole('tab', { name: '说明与参数' }).click()
  await studio.getByLabel('说明', { exact: true }).fill('先显示一次成功保存，再核对失败不保留旧提示。')
  await studio.getByRole('button', { name: '保存', exact: true }).click()
  await expect(studio.locator('.library-foot')).toContainText('已保存修改')
  await enabled(studio).uncheck()
  const path = '**/api/formulas/' + saved.id
  await page.route(path, route => route.request().method() === 'PUT'
    ? route.fulfill({ status: 503, json: { message: '保存故障（回归测试）' } }) : route.continue())
  await studio.getByRole('button', { name: '保存', exact: true }).click()
  await expect(studio.getByRole('alert')).toContainText('保存故障')
  await expect(studio.locator('.library-foot')).not.toContainText('已保存修改')
  expect((await formulas(page)).find(item => item.id === saved.id)?.enabled).toBe(true)
  await page.unroute(path)
  await closeStudio(page)
  await page.reload()
  const reopened = await editSaved(page, CUSTOM)
  await expect(enabled(reopened)).toBeChecked()
  await expect(reopened.locator('.library-foot')).not.toContainText('已保存')
  await closeStudio(page)
  await startChart(page)
  await choosePaneIndicator(page, '副图 3', CUSTOM)
  await expect.poll(async () => (await chartLines(page, saved.id)).map(line => line.hasResult)).toEqual([true])
})

// 首场直接验证启用回执，不用菜单选择替代自动挂图。
test('V14-FORMULA-AUTO-01：保存启用后首次进入训练应自动挂图，不手动选窗格', async ({ page }) => {
  const saved = await createCustom(page, 'main', true)
  await closeStudio(page)
  await startChart(page)
  await expect.poll(async () => (await chartLines(page, saved.id)).map(line => line.paneId)).toEqual(['candle_pane'])
})

// 停用回执应撤销原选择，而不是等用户下一场手动换回内置。
test('V14-FORMULA-AUTO-01：保存停用应自动移除原已选公式，不手动换回内置指标', async ({ page }) => {
  const saved = await createCustom(page, 'sub', true)
  await closeStudio(page)
  await startChart(page)
  await choosePaneIndicator(page, '副图 3', CUSTOM)
  await expect.poll(() => chartLines(page, saved.id)).toHaveLength(1)
  // 回首页后再改库标记，下一场沿用同一浏览器的槽位；不在运行中强开 IDE，也不手动清槽。
  await settleThroughConfirmation(page, 'home')
  await changeEnabled(page, await editSaved(page, CUSTOM), saved, false)
  await closeStudio(page)
  const [library] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas' && r.request().method() === 'GET'),
    startChart(page),
  ])
  expect(library.ok()).toBe(true)
  expect((await library.json()).formulas.find((item: Formula) => item.id === saved.id)).toMatchObject({ enabled: false })
  await expect.poll(() => chartLines(page, saved.id)).toEqual([])
  await expect(page.getByRole('button', { name: '切换副图 3指标，当前 ' + CUSTOM, exact: true })).toHaveCount(0)
})
