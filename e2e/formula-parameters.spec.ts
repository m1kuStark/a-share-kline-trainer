import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

const name = 'M9_PARAM_MID'
const source = 'MID:MA(CLOSE,N);'
const parameters = [{ name: 'N', min: 2, max: 60, defaultValue: 3 }]

async function clean(page: Page) {
  const active = await page.request.get('/api/trainings/active')
  expect(active.status()).toBe(200)
  const { training } = await active.json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).status()).toBe(200)
  const library = await page.request.get('/api/formulas')
  expect(library.status()).toBe(200)
  for (const formula of (await library.json()).formulas) {
    if (formula.name === name) expect((await page.request.delete(`/api/formulas/${formula.id}`)).status()).toBe(204)
  }
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: '训练默认设置' }).click()
  const dialog = page.getByRole('dialog', { name: '训练默认设置' })
  await dialog.getByRole('button', { name: '公式指标', exact: true }).click()
  const editor = dialog.getByRole('region', { name: '公式指标', exact: true })
  await expect(editor).toBeVisible()
  await expect(editor.locator('.formula-list-pane')).not.toContainText('读取中')
  return { dialog, editor }
}

type Probe = {
  bars: () => { close: number }[]
  formulaEdges: (name: string) => { first: number | null; last: number | null } | null
  formulaIndicators: () => { name: string; paneId: string; hasResult: boolean }[]
  indicatorPanes: () => string[]
}

test.beforeEach(async ({ page }) => { await clean(page) })
test.afterEach(async ({ page }) => { await clean(page) })

test('公式参数：临时试算与保存缺省独立，重开后按缺省值挂主图', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const created = await page.request.post('/api/trainings', { data: {
    code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1_000_000,
  } })
  expect(created.status()).toBe(201)
  await page.goto('/')
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled({ timeout: 60_000 })
  const last = await page.evaluate(() => (window as unknown as { __trainerChart: Probe }).__trainerChart.bars().slice(-3).map(bar => bar.close))
  expect(last).toHaveLength(3)
  const average = (period: number) => last.slice(-period).reduce((sum, close) => sum + close, 0) / period
  expect(average(2).toFixed(3)).not.toBe(average(3).toFixed(3))
  const theme = page.locator('.theme-toggle')
  if (await theme.getAttribute('aria-label') === '切换到浅色主题') await theme.click()

  let { dialog, editor } = await openSettings(page)
  await editor.getByRole('button', { name: '新建', exact: true }).click()
  await editor.getByLabel('公式名称', { exact: true }).fill(name)
  await editor.getByLabel('公式源码', { exact: true }).fill(source)
  await editor.getByLabel('显示位置', { exact: true }).selectOption('main')
  await editor.getByRole('button', { name: '添加参数', exact: true }).click({ timeout: 5000 })
  await editor.getByLabel('参数名称 1', { exact: true }).fill('N')
  await editor.getByLabel('最小值 1', { exact: true }).fill('2')
  await editor.getByLabel('最大值 1', { exact: true }).fill('60')
  await editor.getByLabel('缺省值 1', { exact: true }).fill('3')
  const temp = editor.getByLabel('试算值 1', { exact: true })
  await editor.getByLabel('公式源码', { exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: evidencePath('formula-parameters-definition.png') })
  await editor.getByRole('button', { name: '校验', exact: true }).click()
  await expect(editor.locator('.formula-status')).toContainText('校验通过')
  await temp.fill('2')
  await editor.getByRole('button', { name: '预览', exact: true }).click()
  const preview = editor.getByLabel('公式预览', { exact: true })
  await expect(preview).toContainText(`MID（${average(2).toFixed(3)}）`)
  await expect(preview).toContainText('N=2')
  await expect(preview).toContainText('未保存')
  await expect(editor.getByLabel('公式列表')).not.toContainText(name)
  await preview.scrollIntoViewIfNeeded()
  await page.screenshot({ path: evidencePath('formula-parameters-edit.png') })

  await temp.fill('2.5')
  await expect(preview).toHaveCount(0)
  await editor.getByRole('button', { name: '预览', exact: true }).click()
  await expect(editor.getByRole('alert')).toContainText('正整数')
  await temp.fill('2')
  const saved = page.waitForResponse(response => response.url().endsWith('/api/formulas') && response.request().method() === 'POST')
  await editor.getByRole('button', { name: '保存新公式', exact: true }).click()
  const response = await saved
  expect(response.status()).toBe(201)
  expect(response.request().postDataJSON()).toMatchObject({ source, parameters })
  expect(response.request().postDataJSON()).not.toHaveProperty('parameterOverrides')
  const { id } = await response.json()
  await expect(editor.locator('.settings-saved')).toHaveText('已保存新公式')
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()

  const key = `FORMULA_${id}_0`
  await expect.poll(() => page.evaluate(key => {
    const hook = (window as unknown as { __trainerChart?: Probe }).__trainerChart
    const match = hook?.formulaIndicators().find(item => item.name === key)
    return match?.hasResult ? match.paneId : null
  }, key)).toBe('candle_pane')
  const onChart = await page.evaluate(key => {
    const hook = (window as unknown as { __trainerChart: Probe }).__trainerChart
    return { line: hook.formulaEdges(key), panes: hook.indicatorPanes() }
  }, key)
  expect(onChart.line?.last).toBeCloseTo(average(3), 9)
  expect(onChart.line?.last).not.toBeCloseTo(average(2), 6)
  expect(onChart.panes).toEqual(expect.arrayContaining(['candle_pane', 'VOL', 'MACD']))
  const draw = page.getByRole('button', { name: '划线', exact: true })
  if (await draw.getAttribute('aria-pressed') === 'true') await draw.click()
  await expect(page.locator('.drawing-toolbar-heading')).not.toBeVisible()
  await page.screenshot({ path: evidencePath('formula-parameters-chart.png') })

  await page.setViewportSize({ width: 1366, height: 768 })
  await theme.click()
  await expect(theme).toHaveAttribute('aria-label', '切换到浅色主题')
  ;({ dialog, editor } = await openSettings(page))
  await editor.getByLabel('公式列表').getByRole('button', { name: new RegExp(name) }).click()
  await expect(editor.getByLabel('公式源码', { exact: true })).toHaveValue(source)
  await expect(editor.getByLabel('缺省值 1', { exact: true })).toHaveValue('3')
  await expect(editor.getByLabel('试算值 1', { exact: true })).toHaveValue('')
  await editor.getByRole('button', { name: '预览', exact: true }).click()
  const reopened = editor.getByLabel('公式预览', { exact: true })
  await expect(reopened).toContainText(`MID（${average(3).toFixed(3)}）`)
  await expect(reopened).toContainText('按缺省值试算')
  await reopened.scrollIntoViewIfNeeded()
  await page.screenshot({ path: evidencePath('formula-parameters-dark.png') })
  await editor.getByRole('button', { name: '移除参数 1', exact: true }).click()
  await editor.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(editor.getByRole('alert')).toContainText('源码仍引用参数 N')
  await expect(editor.locator('.settings-saved')).toHaveCount(0)
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect.poll(() => page.evaluate(key => (window as unknown as { __trainerChart: Probe }).__trainerChart.formulaEdges(key)?.last ?? null, key)).toBeCloseTo(average(3), 9)
  expect(pageErrors).toEqual([])
})
