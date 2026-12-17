import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'
import { startTrainingFromForm } from './training-flow'
import { clickLockedStudioEntry, closeStudio, openStudio, studioEntry, studioRegion } from './support/formula-studio'

// V14-PREVIEW-MERGE-01：训练页顶栏的旧公式对话框已移除，公式工作台是唯一的公式 IDE。
// 真实现状（web/src/App.vue、formulaStudioPanel.ts）：入口只在左侧侧边栏；打开后是整页 region；
// 训练进行中入口锁定（aria-disabled），点击只留一条 role=alert 提示，不会打开工作台。
const names = ['E2E_WORKBENCH_CHANGE', 'E2E_WORKBENCH_LATE', 'E2E_WORKBENCH_PANE', 'E2E_WORKBENCH_PENDING', 'E2E_WORKBENCH_CONTEXT']
const formulaPath = '/api/formulas'

type ChartProbe = {
  bars: () => Array<{ date: string }>
  viewportMetrics: () => { width: number; bar: number; range: { from: number; to: number } }
  indicatorPanes: () => string[]
  formulaIndicators: () => Array<{ name: string; paneId: string }>
  panes: () => Array<{ id: string; top: number; height: number }>
  mode: () => { draw: string | null }
  formulaEdges: (key: string) => { last: number | null } | null
}

function isFormulaRequest(url: string, id?: number): boolean {
  return new URL(url).pathname === (id === undefined ? formulaPath : `${formulaPath}/${id}`)
}

async function cleanup(page: Page): Promise<void> {
  const active = await page.request.get('/api/trainings/active')
  expect(active.ok()).toBe(true)
  const { training } = await active.json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  const library = await page.request.get(formulaPath)
  expect(library.ok()).toBe(true)
  for (const item of (await library.json()).formulas) {
    if (!item.builtin && names.includes(item.name)) expect((await page.request.delete(`${formulaPath}/${item.id}`)).status()).toBe(204)
  }
}

function viewport(page: Page) {
  return page.evaluate(() => {
    const chart = (window as unknown as { __trainerChart: ChartProbe }).__trainerChart
    const bars = chart.bars()
    return { bars: bars.length, first: bars[0]?.date, last: bars.at(-1)?.date, ...chart.viewportMetrics() }
  })
}

async function activeState(page: Page) {
  const response = await page.request.get('/api/trainings/active')
  expect(response.ok()).toBe(true)
  const { training } = await response.json()
  expect(training?.currentDate).toBeTruthy()
  const { id, currentDate, currentPhase, status } = training
  return { id, currentDate, currentPhase, status }
}

async function startTraining(page: Page): Promise<void> {
  const response = await page.request.post('/api/trainings', {
    data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1_000_000 },
  })
  expect(response.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  await page.waitForFunction(() => (window as unknown as { __trainerChart?: ChartProbe }).__trainerChart?.bars().length)
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
}

async function setTheme(page: Page, next: 'light' | 'dark'): Promise<void> {
  const button = page.locator('.theme-toggle')
  const afterLabel = next === 'light' ? '切换到深色主题' : '切换到浅色主题'
  if (await button.getAttribute('aria-label') !== afterLabel) await button.click()
  await expect(button).toHaveAttribute('aria-label', afterLabel)
}

function lastFormulaValue(page: Page, id: number) {
  return page.evaluate(key => {
    const chart = (window as unknown as { __trainerChart: ChartProbe }).__trainerChart
    return chart.formulaEdges(key)?.last ?? null
  }, `FORMULA_${id}_0`)
}

function formulaMounted(page: Page, id: number) {
  return page.evaluate(key => {
    const chart = (window as unknown as { __trainerChart: ChartProbe }).__trainerChart
    return chart.formulaIndicators().some(indicator => indicator.name === key)
  }, `FORMULA_${id}_0`)
}

function drawingMode(page: Page) {
  return page.evaluate(() => (window as unknown as { __trainerChart: ChartProbe }).__trainerChart.mode().draw)
}

test.beforeEach(({ page }) => cleanup(page))
test.afterEach(({ page }) => cleanup(page))

test('训练中侧边栏公式入口锁定：只弹提示，不打开工作台，也不改已调高的公式副图', async ({ page }) => {
  // 训练进行中不能进公式 IDE（V14-FORMULA-LOCK-01）：入口 aria-disabled + 提示条，工作台不挂载。
  await page.setViewportSize({ width: 1600, height: 1000 })
  const created = await page.request.post(formulaPath, {
    data: { name: names[2], placement: 'sub', source: 'OUT:CLOSE*0+37;', enabled: true },
  })
  expect(created.status()).toBe(201)
  const { id } = await created.json() as { id: number }
  await startTraining(page)
  await expect.poll(() => lastFormulaValue(page, id)).toBe(37)

  const readLayout = () => page.evaluate(key => {
    const chart = (window as unknown as { __trainerChart: ChartProbe }).__trainerChart
    const paneId = chart.formulaIndicators().find(indicator => indicator.name === key)?.paneId
    const panes = chart.panes()
    const index = panes.findIndex(pane => pane.id === paneId)
    return { pane: panes[index], index, previousHeight: panes[index - 1]?.height }
  }, `FORMULA_${id}_0`)
  const original = await readLayout()
  expect(original.index).toBeGreaterThan(0)
  expect(original.pane.height).toBeGreaterThan(100)
  const separator = page.locator('.chart-host div[style*="cursor: ns-resize"][style*="height: 7px"]').nth(original.index - 1)
  const box = await separator.boundingBox()
  expect(box).not.toBeNull()
  const x = box!.x + box!.width * .58
  const y = box!.y + box!.height / 2
  await page.mouse.move(x, y)
  expect(await page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, { x, y })).toBe('ns-resize')
  await page.mouse.down()
  await page.mouse.move(x, y - 24, { steps: 12 })
  await page.mouse.up()
  await expect.poll(async () => (await readLayout()).pane.height - original.pane.height).toBeGreaterThan(10)
  const adjusted = (await readLayout()).pane

  const entry = studioEntry(page)
  await expect(entry).toHaveAttribute('aria-disabled', 'true')
  await expect(entry).toHaveAttribute('title', /训练进行中不能使用公式 IDE/)
  const before = await activeState(page)
  const beforeViewport = await viewport(page)
  await clickLockedStudioEntry(page)
  await expect(page.getByRole('alert').filter({ hasText: '训练进行中不能使用公式 IDE' })).toBeVisible()
  await expect(studioRegion(page)).toHaveCount(0)
  await expect(page.locator('main.workspace')).not.toHaveAttribute('inert', '')
  // 顶栏不再有旧入口；全局也只有侧边栏这一个按钮。
  await expect(page.locator('.training-topbar').getByRole('button', { name: '公式管理' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '公式管理', exact: true })).toHaveCount(0)
  expect(await activeState(page)).toEqual(before)
  expect(await viewport(page)).toEqual(beforeViewport)
  expect((await readLayout()).pane).toEqual(adjusted)
  await page.screenshot({ path: evidencePath('formula-workbench-locked.png'), animations: 'disabled' })
})

test('首页唯一入口打开整页工作台，保存的公式在开始训练后挂到图表', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '创建训练', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '公式管理', exact: true })).toHaveCount(0)
  const entry = studioEntry(page)
  await expect(entry).toBeVisible()
  await expect(entry).toHaveAttribute('aria-disabled', 'false')
  const studio = await openStudio(page)
  await expect(page.locator('main.workspace')).toHaveAttribute('inert', '')
  await studio.getByRole('button', { name: '+ 副图', exact: true }).click()
  await studio.getByLabel('公式名称', { exact: true }).fill(names[0])
  await studio.getByLabel('公式源码', { exact: true }).fill('OUT:CLOSE*0+17;')
  await studio.getByRole('button', { name: '校验', exact: true }).click()
  await expect(studio.locator('.status-validation')).toContainText('语法通过')
  const created = page.waitForResponse(response => isFormulaRequest(response.url()) && response.request().method() === 'POST')
  await studio.getByRole('button', { name: '保存', exact: true }).click()
  const response = await created
  expect(response.status()).toBe(201)
  const { id } = await response.json() as { id: number }
  await expect(studio.locator('.library-foot')).toContainText('已保存新公式')
  await page.screenshot({ path: evidencePath('formula-workbench-studio-light.png'), animations: 'disabled' })
  await closeStudio(page)
  await expect(page.locator('main.workspace')).not.toHaveAttribute('inert', '')

  // 训练开始后同一公式立即挂图；工作台同时被锁定，不能再改。
  await startTraining(page)
  await expect.poll(() => lastFormulaValue(page, id)).toBe(17)
  const panes = await page.evaluate(() => (window as unknown as { __trainerChart: ChartProbe }).__trainerChart.indicatorPanes())
  expect(panes).toEqual(expect.arrayContaining(['VOL', 'MACD']))
  await clickLockedStudioEntry(page)
  await expect(page.getByRole('alert').filter({ hasText: '训练进行中不能使用公式 IDE' })).toBeVisible()
  await expect(studioRegion(page)).toHaveCount(0)
})

test('训练结束后入口恢复，关闭工作台后焦点回到侧边栏且不写训练数据', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await startTraining(page)
  const entry = studioEntry(page)
  await expect(entry).toHaveAttribute('aria-disabled', 'true')
  const before = await activeState(page)
  expect((await page.request.post(`/api/trainings/${before.id}/abandon`)).ok()).toBe(true)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '创建训练', exact: true })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: '训练进行中不能使用公式 IDE' })).toHaveCount(0)
  await expect(entry).toHaveAttribute('aria-disabled', 'false')

  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET' && (path.startsWith('/api/trainings/') || path.startsWith(formulaPath))) writes.push(path)
  })
  const studio = await openStudio(page)
  await expect(studio.getByLabel('公式名称', { exact: true })).toBeVisible()
  await closeStudio(page)
  expect(writes).toEqual([])
})

test('重开工作台时正在写入的公式不可从旧列表起草', async ({ page }) => {
  const oldSource = 'OUT:CLOSE*0+41;'
  const newSource = 'OUT:CLOSE*0+43;'
  const created = await page.request.post(formulaPath, { data: { name: names[3], placement: 'sub', source: oldSource } })
  expect(created.status()).toBe(201)
  const { id } = await created.json() as { id: number }
  await page.goto('/')
  const first = await openStudio(page)
  await first.locator('.library-row').filter({ hasText: names[3] }).click()
  await first.getByLabel('公式源码', { exact: true }).fill(newSource)

  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const putStarted = page.waitForRequest(request => isFormulaRequest(request.url(), id) && request.method() === 'PUT')
  const putResponse = page.waitForResponse(response => isFormulaRequest(response.url(), id) && response.request().method() === 'PUT')
  await page.route(`**${formulaPath}/${id}`, async route => {
    if (route.request().method() === 'PUT') await held
    await route.continue()
  })
  let reopened: Awaited<ReturnType<typeof openStudio>>
  try {
    await first.getByRole('button', { name: '保存', exact: true }).click()
    await putStarted
    await closeStudio(page)
    reopened = await openStudio(page)
    const list = await (await page.request.get(formulaPath)).json()
    expect(list.formulas.find((item: { id: number }) => item.id === id)?.source).toBe(oldSource)
    await expect(reopened.getByText('读取公式库…', { exact: true })).toHaveCount(0)
    const row = reopened.locator('.library-row').filter({ hasText: names[3] })
    await expect(row).toBeVisible()
    await expect(row).toBeDisabled({ timeout: 2_000 })
    await expect(reopened.getByRole('button', { name: '+ 主图', exact: true })).toBeEnabled()
  } finally {
    release()
    expect((await putResponse).ok()).toBe(true)
  }
  await reopened!.locator('.library-row').filter({ hasText: names[3] }).click()
  await expect(reopened!.getByLabel('公式源码', { exact: true })).toContainText(newSource)
  await reopened!.getByRole('tab', { name: '说明与参数', exact: true }).click()
  await reopened!.getByLabel('说明', { exact: true }).fill('只编辑说明，保留已经保存的源码')
  await reopened!.getByRole('button', { name: '保存', exact: true }).click()
  await expect(reopened!.locator('.library-foot')).toContainText('已保存修改')
  const current = await (await page.request.get(formulaPath)).json()
  expect(current.formulas.find((item: { id: number }) => item.id === id)).toMatchObject({
    source: newSource, description: '只编辑说明，保留已经保存的源码',
  })
})

test('公式保存晚于关闭仍在开始训练后挂图', async ({ page }) => {
  // 关闭工作台不能再打断在途保存：下次挂图必须取到新值。
  await page.goto('/')
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: '+ 副图', exact: true }).click()
  await studio.getByLabel('公式名称', { exact: true }).fill(names[1])
  await studio.getByLabel('公式源码', { exact: true }).fill('OUT:CLOSE*0+31;')
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  let committed!: (result: { id: number; status: number }) => void
  const onCommit = new Promise<{ id: number; status: number }>(resolve => { committed = resolve })
  await page.route('**/api/formulas', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    const actual = await route.fetch()
    const body = await actual.json()
    committed({ id: body.id, status: actual.status() })
    await hold
    await route.fulfill({ response: actual })
  })
  const delivered = page.waitForResponse(response => isFormulaRequest(response.url()) && response.request().method() === 'POST')
  let id: number
  try {
    await studio.getByRole('button', { name: '保存', exact: true }).click()
    const result = await onCommit
    expect(result.status).toBe(201)
    id = result.id
    await closeStudio(page)
  } finally {
    release()
  }
  expect((await delivered).ok()).toBe(true)
  await startTraining(page)
  await expect.poll(() => lastFormulaValue(page, id)).toBe(31)
  expect(await formulaMounted(page, id)).toBe(true)
})

test('启动页已启用的证券上下文公式在首次挂图时出值', async ({ page }) => {
  await page.goto('/')
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: '+ 副图', exact: true }).click()
  await studio.getByLabel('公式名称', { exact: true }).fill(names[4])
  await studio.getByLabel('公式源码', { exact: true }).fill("NAMEOK:NAMELIKE('贵');")
  const write = page.waitForResponse(response => isFormulaRequest(response.url()) && response.request().method() === 'POST')
  await studio.getByRole('button', { name: '保存', exact: true }).click()
  const response = await write
  expect(response.status()).toBe(201)
  const { id, enabled } = await response.json()
  expect(enabled).toBe(true)
  await expect(studio.locator('.library-foot')).toContainText('已保存新公式')
  await closeStudio(page)
  await page.getByLabel('股票代码', { exact: true }).fill('600519')
  await page.locator('.suggestions button').filter({ hasText: '600519' }).click()

  let contextRead = false
  page.on('response', received => {
    if (new URL(received.url()).pathname === '/api/formulas/context' && received.ok()) contextRead = true
  })
  await startTrainingFromForm(page)
  await page.waitForFunction(() => (window as unknown as { __trainerChart?: ChartProbe }).__trainerChart?.bars().length)
  const before = await activeState(page)
  await expect.poll(async () => ({ contextRead, value: await lastFormulaValue(page, id) }), { timeout: 5_000 })
    .toEqual({ contextRead: true, value: 1 })
  expect(await activeState(page)).toEqual(before)
})

test('训练中鼠标或键盘触发公式入口只出提示，不取消后台标注草稿', async ({ page }) => {
  await startTraining(page)
  await setTheme(page, 'light')
  const toolbar = page.getByRole('button', { name: '划线', exact: true })
  if (await toolbar.getAttribute('aria-pressed') !== 'true') await toolbar.click()
  const expand = page.getByRole('button', { name: '展开全部划线工具' })
  if (await expand.isVisible()) await expand.click()
  const tools = page.locator('.draw-toolbar')
  const textTool = tools.getByRole('button', { name: '文本', exact: true })
  if (!await textTool.isVisible()) await tools.getByRole('button', { name: /^其他工具/ }).click()
  await textTool.click()
  await expect(page.locator('.status-strip')).toContainText('画线模式：文本')
  expect(await drawingMode(page)).toBe('textAnnotation')
  const rect = await page.locator('.chart-host').boundingBox()
  expect(rect).not.toBeNull()
  await page.mouse.click(rect!.x + rect!.width * .55, rect!.y + rect!.height * .18)
  const draft = page.getByRole('textbox', { name: '标注内容', exact: true })
  await draft.fill('鼠标操作前未提交的标注')
  const entry = studioEntry(page)
  const draw = await drawingMode(page)
  // 文本工具是单点取位：弹出未提交的草稿后，取点模式应退出。
  expect(draw).toBeNull()
  await expect(entry).toHaveAttribute('aria-disabled', 'true')
  await clickLockedStudioEntry(page)
  await expect(page.getByRole('alert').filter({ hasText: '训练进行中不能使用公式 IDE' })).toBeVisible()
  await expect(studioRegion(page)).toHaveCount(0)
  await expect(draft).toHaveValue('鼠标操作前未提交的标注', { timeout: 2_000 })
  expect(await drawingMode(page)).toBe(draw)

  for (let i = 0; i < 90 && !await entry.evaluate(el => el === document.activeElement); i++) {
    await page.keyboard.press('Shift+Tab')
  }
  await expect(entry).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: '训练进行中不能使用公式 IDE' })).toBeVisible()
  await expect(studioRegion(page)).toHaveCount(0)
  await expect(draft).toHaveValue('鼠标操作前未提交的标注')
  expect(await drawingMode(page)).toBe(draw)
})
