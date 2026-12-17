import { expect, test, type Locator, type Page, type Response } from '@playwright/test'
import { evidencePath } from './runtime'
import { choosePaneIndicator, closeStudio, openIndependentPreview, openStudio } from './support/formula-studio'

const name = 'M9_PARAM_MID'
const source = 'MID:MA(CLOSE,N);'
const parameters = [{ name: 'N', min: 2, max: 60, defaultValue: 3 }]
const code = '600519'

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

async function newDraft(page: Page, formulaSource: string): Promise<Locator> {
  await page.goto('/')
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: '+ 主图', exact: true }).click()
  await studio.getByLabel('公式名称', { exact: true }).fill(name)
  await studio.getByLabel('公式源码', { exact: true }).fill(formulaSource)
  await studio.getByRole('tab', { name: '说明与参数' }).click()
  await studio.getByRole('button', { name: '+ 添加参数', exact: true }).click()
  const row = studio.locator('.parameter-row')
  await row.getByLabel('名称', { exact: true }).fill('N')
  await row.getByLabel('最小', { exact: true }).fill('2')
  await row.getByLabel('最大', { exact: true }).fill('60')
  await row.getByLabel('缺省', { exact: true }).fill('3')
  return studio
}

const isPreview = (r: Response) => new URL(r.url()).pathname === '/api/formulas/preview' && r.request().method() === 'POST'
function average(bars: { close: number }[], period: number): number {
  expect(bars.length).toBeGreaterThanOrEqual(period)
  return bars.slice(-period).reduce((sum, bar) => sum + bar.close, 0) / period
}

test.beforeEach(async ({ page }) => { await clean(page) })
test.afterEach(async ({ page }) => { await clean(page) })

test('公式参数：工作台试算值作为 parameterOverrides 到达独立预览服务', async ({ page }) => {
  // 常数输出只依赖 N：即使行情样本扩充，也能区分「只发送了 7」与「服务端确实用 7 求值」。
  const formulaSource = 'MID:CLOSE*0+N;'
  const studio = await newDraft(page, formulaSource)
  await studio.getByLabel('试算', { exact: true }).fill('7')
  const [response, win] = await Promise.all([page.waitForResponse(isPreview), openIndependentPreview(page, studio, code)])
  expect(response.status()).toBe(200)
  expect(response.request().postDataJSON()).toMatchObject({ code, source: formulaSource, parameters, parameterOverrides: { N: 7 } })
  const body = await response.json()
  expect(body.ok).toBe(true)
  const last = body.outputs.find((line: { name: string }) => line.name === 'MID')?.data.at(-1)
  expect(last).toBe(7)
  await test.info().attach('parameterOverrides', { contentType: 'application/json', body: JSON.stringify({
    method: response.request().method(), path: new URL(response.url()).pathname, status: response.status(),
    request: response.request().postDataJSON(), ok: body.ok, last,
  }) })
  await expect(win.getByRole('list', { name: '公式输出图例' })).toHaveText('MID（7.000）')
  await win.getByRole('button', { name: '关闭预览' }).click()
  await expect(studio.getByRole('button', { name: new RegExp(name) })).toHaveCount(0)
})

test('公式参数：临时试算与保存缺省独立，重开后按缺省值挂主图', async ({ page }) => {
  test.setTimeout(120_000)
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const studio = await newDraft(page, source)
  await studio.getByRole('button', { name: '校验', exact: true }).click()
  await expect(studio.locator('.status-validation')).toHaveText('语法通过')
  await page.screenshot({ path: evidencePath('formula-parameters-definition.png') })
  const trial = studio.getByLabel('试算', { exact: true })
  await trial.fill('2')
  // 独立窗用自己的前复权日线，不能拿训练推进日的收盘价验算这扇窗。
  const [quote, preview] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === `/api/kline/${code}`),
    openIndependentPreview(page, studio, code),
  ])
  expect(quote.ok()).toBe(true)
  const previewBars = (await quote.json()).bars
  await expect(preview.getByRole('list', { name: '公式输出图例' })).toHaveText(`MID（${average(previewBars, 2).toFixed(3)}）`)
  await page.screenshot({ path: evidencePath('formula-parameters-edit.png') })
  await preview.getByRole('button', { name: '关闭预览' }).click()
  await trial.fill('2.5')
  const invalid = await openIndependentPreview(page, studio, code)
  await expect(invalid.getByRole('alert')).toContainText('正整数')
  await expect(invalid.getByRole('list', { name: '公式输出图例' })).toHaveCount(0)
  await invalid.getByRole('button', { name: '关闭预览' }).click()

  await trial.fill('2')
  const [saved] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas' && r.request().method() === 'POST'),
    studio.getByRole('button', { name: '保存', exact: true }).click(),
  ])
  expect(saved.status()).toBe(201)
  expect(saved.request().postDataJSON()).toMatchObject({ source, parameters })
  expect(saved.request().postDataJSON()).not.toHaveProperty('parameterOverrides')
  const { id } = await saved.json()
  await expect(studio.locator('.library-foot')).toContainText('已保存新公式')
  await closeStudio(page)

  await page.setViewportSize({ width: 1366, height: 768 })
  const theme = page.locator('.theme-toggle')
  if (await theme.getAttribute('aria-label') !== '切换到浅色主题') await theme.click()
  await expect(theme).toHaveAttribute('aria-label', '切换到浅色主题')
  const reopened = await openStudio(page)
  await reopened.getByRole('button', { name: new RegExp(name) }).click()
  await reopened.getByRole('tab', { name: '说明与参数' }).click()
  await expect(reopened.getByLabel('公式源码', { exact: true })).toHaveText(source)
  await expect(reopened.getByLabel('缺省', { exact: true })).toHaveValue('3')
  await expect(reopened.getByLabel('试算', { exact: true })).toHaveValue('')
  const [defaultResponse, defaultWin] = await Promise.all([page.waitForResponse(isPreview), openIndependentPreview(page, reopened, code)])
  expect(defaultResponse.status()).toBe(200)
  expect(defaultResponse.request().postDataJSON()).not.toHaveProperty('parameterOverrides')
  await expect(defaultWin.getByRole('list', { name: '公式输出图例' })).toHaveText(`MID（${average(previewBars, 3).toFixed(3)}）`)
  await page.screenshot({ path: evidencePath('formula-parameters-dark.png') })
  await defaultWin.getByRole('button', { name: '关闭预览' }).click()
  await reopened.getByTitle('删除参数', { exact: true }).click()
  await reopened.getByRole('button', { name: '保存', exact: true }).click()
  await expect(reopened.getByRole('alert')).toContainText('源码仍引用参数 N')
  await expect(reopened.locator('.library-foot')).not.toContainText('已保存修改')
  await closeStudio(page)

  const created = await page.request.post('/api/trainings', { data: {
    code, tier: '1Y', start_date: '2025-01-02', initial_cash: 1_000_000,
  } })
  expect(created.status()).toBe(201)
  await page.goto('/')
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  await choosePaneIndicator(page, '主图', name)
  type Probe = {
    bars: () => { close: number }[]
    formulaEdges: (key: string) => { last: number | null } | null
    formulaIndicators: () => { name: string; paneId: string; hasResult: boolean }[]
    indicatorPanes: () => string[]
  }
  const chart = () => page.evaluate(key => {
    const hook = (window as unknown as { __trainerChart: Probe }).__trainerChart
    return { bars: hook.bars().slice(-3), line: hook.formulaEdges(key)?.last,
      indicator: hook.formulaIndicators().find(item => item.name === key), panes: hook.indicatorPanes() }
  }, `FORMULA_${id}_0`)
  await expect.poll(async () => (await chart()).indicator).toMatchObject({ hasResult: true, paneId: 'candle_pane' })
  const { bars, line, panes } = await chart()
  expect(line).toBeCloseTo(average(bars, 3), 9)
  expect(line).not.toBeCloseTo(average(bars, 2), 6)
  expect(panes).toEqual(expect.arrayContaining(['candle_pane', 'VOL', 'MACD']))
  const draw = page.getByRole('button', { name: '划线', exact: true })
  if (await draw.getAttribute('aria-pressed') === 'true') await draw.click()
  await expect(page.locator('.drawing-toolbar-heading')).not.toBeVisible()
  await page.screenshot({ path: evidencePath('formula-parameters-chart.png') })
  expect(pageErrors).toEqual([])
})
