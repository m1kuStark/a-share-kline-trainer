import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'
import { startTrainingFromForm } from './training-flow'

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

function toolbarEntry(page: Page) {
  return page.locator('.training-topbar').getByRole('button', { name: '公式管理', exact: true })
}

async function direct(page: Page) {
  await toolbarEntry(page).click({ timeout: 5_000 })
  const dialog = page.getByRole('dialog', { name: '公式管理', exact: true })
  await expect(dialog).toBeVisible()
  const editor = dialog.getByRole('region', { name: '公式指标' })
  await expect(editor).toBeVisible()
  return { dialog, editor }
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

test('训练栏直达公式管理并保持周期视区和训练时点', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await startTraining(page)
  await setTheme(page, 'light')
  const chart = page.locator('.chart-host')
  const weekly = page.getByRole('tab', { name: '周K', exact: true })
  const dailyFirst = (await viewport(page)).first
  await weekly.click()
  await expect.poll(async () => (await viewport(page)).first).not.toBe(dailyFirst)
  const rect = await chart.boundingBox()
  expect(rect).not.toBeNull()
  const unzoomed = (await viewport(page)).bar
  await page.mouse.move(rect!.x + rect!.width / 2, rect!.y + rect!.height / 4)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -120)
  await page.keyboard.up('Control')
  await expect.poll(async () => (await viewport(page)).bar).not.toBe(unzoomed)
  const beforeViewport = await viewport(page)
  const beforeTraining = await activeState(page)
  const writes: string[] = []
  const reads: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET' && (path.startsWith('/api/trainings/') || path.startsWith(formulaPath))) writes.push(path)
    if (request.method() === 'GET' && path === formulaPath) reads.push(path)
  })

  const entry = toolbarEntry(page)
  const stock = page.locator('.training-topbar .workspace-title')
  await expect(entry).toBeVisible({ timeout: 5_000 })
  const a = await stock.boundingBox()
  const b = await entry.boundingBox()
  expect(a).not.toBeNull()
  expect(b).not.toBeNull()
  expect(Math.abs(a!.y + a!.height / 2 - (b!.y + b!.height / 2))).toBeLessThan(3)
  expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.width)
  const panes = await page.evaluate(() => (window as unknown as { __trainerChart: ChartProbe }).__trainerChart.indicatorPanes())
  expect(panes).toEqual(expect.arrayContaining(['VOL', 'MACD']))
  await page.screenshot({ path: evidencePath('formula-workbench-toolbar-light.png'), animations: 'disabled' })

  const { dialog, editor } = await direct(page)
  await expect(dialog.getByRole('navigation', { name: '设置类别' })).toHaveCount(0)
  await expect(page.locator('main.workspace')).toHaveAttribute('inert', '')
  await expect(dialog).toBeFocused()
  await expect(editor.getByRole('button', { name: '新建' })).toBeEnabled()
  await page.keyboard.press('Space')
  await page.keyboard.press('b')
  await page.keyboard.press('s')
  const opened = reads.length
  expect(opened).toBeGreaterThan(0)
  await editor.getByLabel('公式名称').fill('未保存的草稿')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(entry).toBeFocused()
  await expect(weekly).toHaveAttribute('aria-selected', 'true')
  expect(await viewport(page)).toEqual(beforeViewport)
  expect(await activeState(page)).toEqual(beforeTraining)
  expect(reads).toHaveLength(opened)
  expect(writes).toEqual([])

  await page.setViewportSize({ width: 1600, height: 900 })
  await setTheme(page, 'dark')
  const second = await direct(page)
  await expect(second.editor.getByLabel('公式名称')).toHaveValue('')
  await page.screenshot({ path: evidencePath('formula-workbench-direct-dark.png'), animations: 'disabled' })
  await second.dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(entry).toBeFocused()
})

test('只读打开公式管理不重建已调高的公式副图', async ({ page }) => {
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

  const read = page.waitForResponse(response => isFormulaRequest(response.url()) && response.request().method() === 'GET')
  const { dialog, editor } = await direct(page)
  expect((await read).ok()).toBe(true)
  await expect(editor.getByText('读取中…', { exact: true })).toHaveCount(0)
  await expect(editor.locator(`button[data-formula-id="${id}"]`)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(toolbarEntry(page)).toBeFocused()
  expect((await readLayout()).pane).toEqual(adjusted)
})

test('键盘关闭公式弹层不会取消后台标注草稿', async ({ page }) => {
  await startTraining(page)
  await page.locator('.draw-toolbar').getByRole('button', { name: '文本', exact: true }).click()
  await expect(page.locator('.status-strip')).toContainText('画线模式：文本')
  const rect = await page.locator('.chart-host').boundingBox()
  expect(rect).not.toBeNull()
  await page.mouse.click(rect!.x + rect!.width * .55, rect!.y + rect!.height * .18)
  const input = page.getByRole('textbox', { name: '标注内容', exact: true })
  await input.fill('还没提交的图表标注')
  const entry = toolbarEntry(page)
  for (let i = 0; i < 90 && !await entry.evaluate(el => el === document.activeElement); i++) {
    await page.keyboard.press('Shift+Tab')
  }
  await expect(entry).toBeFocused()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: '公式管理', exact: true })
  await expect(dialog).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0, { timeout: 4_000 })
  await expect(input).toHaveValue('还没提交的图表标注')
  await expect(entry).toBeFocused()
})

test('两入口共享公式库且成功写入在关闭前更新图表', async ({ page }) => {
  await startTraining(page)
  const settings = page.getByRole('button', { name: '训练默认设置', exact: true })
  await settings.click()
  const settingsDialog = page.getByRole('dialog', { name: '训练默认设置', exact: true })
  await settingsDialog.getByRole('button', { name: '公式指标', exact: true }).click()
  const legacy = settingsDialog.getByRole('region', { name: '公式指标' })
  await legacy.getByLabel('公式名称').fill(names[0])
  await legacy.getByLabel('公式源码').fill('OUT:CLOSE*0+17;')
  const created = page.waitForResponse(r => isFormulaRequest(r.url()) && r.request().method() === 'POST')
  await legacy.getByRole('button', { name: '保存新公式', exact: true }).click()
  const response = await created
  expect(response.status()).toBe(201)
  const { id } = await response.json() as { id: number }
  await expect(legacy.locator('.settings-saved')).toHaveText('已保存新公式')
  await expect.poll(() => lastFormulaValue(page, id), { timeout: 6_000 }).toBe(17)
  await expect(settingsDialog).toBeVisible()
  await settingsDialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(settings).toBeFocused()

  const { dialog, editor } = await direct(page)
  await editor.locator(`button[data-formula-id="${id}"]`).click()
  const reads: string[] = []
  page.on('request', request => {
    if (request.method() === 'GET' && isFormulaRequest(request.url())) reads.push(request.url())
  })
  await editor.getByLabel('公式源码').fill('OUT:CLOSE*0+23;')
  await editor.getByRole('button', { name: '校验', exact: true }).click()
  await expect(editor.locator('.formula-status')).toContainText('校验通过')
  await editor.getByRole('button', { name: '预览', exact: true }).click()
  await expect(editor.getByRole('img', { name: '公式预览曲线：OUT' })).toBeVisible()
  expect(await lastFormulaValue(page, id)).toBe(17)
  expect(reads).toEqual([])

  await editor.getByLabel('公式源码').fill('OUT:MA(;')
  const rejected = page.waitForResponse(r => isFormulaRequest(r.url(), id) && r.request().method() === 'PUT')
  await editor.getByRole('button', { name: '保存修改', exact: true }).click()
  expect((await rejected).status()).toBeGreaterThanOrEqual(400)
  await expect(editor.getByRole('alert')).toBeVisible()
  expect(await lastFormulaValue(page, id)).toBe(17)
  expect(reads).toEqual([])

  // Formula persistence still succeeds even when the subsequent list endpoint is unavailable.
  await page.route('**/api/formulas', async route => {
    if (route.request().method() === 'GET') await route.fulfill({ status: 503, json: { error: 'fixture list unavailable' } })
    else await route.continue()
  })
  await editor.getByLabel('公式源码').fill('OUT:CLOSE*0+23;')
  await editor.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(editor.locator('.settings-saved')).toHaveText('已保存修改')
  await expect.poll(() => lastFormulaValue(page, id), { timeout: 6_000 }).toBe(23)
  await editor.locator(`button[data-formula-id="${id}"]`).click()
  await expect(editor.getByLabel('公式源码')).toHaveValue('OUT:CLOSE*0+23;')
  await editor.getByRole('button', { name: '删除', exact: true }).click()
  await editor.getByRole('button', { name: '再次点击确认删除', exact: true }).click()
  await expect(editor.locator('.settings-saved')).toHaveText('已删除公式')
  await expect.poll(() => formulaMounted(page, id)).toBe(false)
  await expect(dialog).toBeVisible()
  expect(reads).toEqual([])
})

test('公式保存晚于关闭回执仍更新训练图表', async ({ page }) => {
  await startTraining(page)
  const chart = await page.locator('.chart-host').elementHandle()
  const before = await activeState(page)
  await page.locator('.draw-toolbar').getByRole('button', { name: '水平直线', exact: true }).click()
  await expect(page.locator('.status-strip')).toContainText('画线模式：水平直线')
  const draw = await drawingMode(page)
  expect(draw).toBeTruthy()
  const { dialog, editor } = await direct(page)
  await editor.getByLabel('公式名称').fill(names[1])
  await editor.getByLabel('公式源码').fill('OUT:CLOSE*0+31;')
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
  let id: number
  try {
    await editor.getByRole('button', { name: '保存新公式', exact: true }).click()
    const result = await onCommit
    expect(result.status).toBe(201)
    id = result.id
    expect(await formulaMounted(page, id)).toBe(false)
    // When the disabled save button loses focus, Escape takes the document fallback.
    await expect(page.locator('body')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(toolbarEntry(page)).toBeFocused()
    expect(await drawingMode(page)).toBe(draw)
    expect(await formulaMounted(page, id)).toBe(false)
  } finally {
    release()
  }
  await expect.poll(() => lastFormulaValue(page, id)).toBe(31)
  expect(await chart.evaluate(node => node === document.querySelector('.chart-host'))).toBe(true)
  expect(await activeState(page)).toEqual(before)
  expect(await drawingMode(page)).toBe(draw)
})

test('重开时正在写入的公式不可从旧列表起草', async ({ page }) => {
  const oldSource = 'OUT:CLOSE*0+41;'
  const newSource = 'OUT:CLOSE*0+43;'
  const created = await page.request.post(formulaPath, { data: { name: names[3], placement: 'sub', source: oldSource } })
  expect(created.status()).toBe(201)
  const { id } = await created.json() as { id: number }
  await startTraining(page)
  const first = await direct(page)
  await first.editor.locator(`button[data-formula-id="${id}"]`).click()
  await first.editor.getByLabel('公式源码').fill(newSource)

  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const putStarted = page.waitForRequest(request => isFormulaRequest(request.url(), id) && request.method() === 'PUT')
  const putResponse = page.waitForResponse(response => isFormulaRequest(response.url(), id) && response.request().method() === 'PUT')
  await page.route(`**${formulaPath}/${id}`, async route => {
    if (route.request().method() === 'PUT') await held
    await route.continue()
  })
  let reopened: Awaited<ReturnType<typeof direct>>
  try {
    await first.editor.getByRole('button', { name: '保存修改', exact: true }).click()
    await putStarted
    await first.dialog.getByRole('button', { name: '关闭', exact: true }).click()
    const listReady = page.waitForResponse(response => isFormulaRequest(response.url()) && response.request().method() === 'GET')
    reopened = await direct(page)
    const list = await (await listReady).json()
    expect(list.formulas.find((item: { id: number }) => item.id === id)?.source).toBe(oldSource)
    await expect(reopened.editor.getByText('读取中…', { exact: true })).toHaveCount(0)
    const row = reopened.editor.locator(`button[data-formula-id="${id}"]`)
    await expect(row).toBeVisible()
    await expect(row).toBeDisabled({ timeout: 2_000 })
    await expect(reopened.editor.getByRole('button', { name: '新建', exact: true })).toBeEnabled()
  } finally {
    release()
    expect((await putResponse).ok()).toBe(true)
  }
  await reopened!.editor.locator(`button[data-formula-id="${id}"]`).click()
  await expect(reopened!.editor.getByLabel('公式源码')).toHaveValue(newSource)
  await reopened!.editor.getByLabel('公式说明').fill('只编辑说明，保留已经保存的源码')
  await reopened!.editor.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(reopened!.editor.locator('.settings-saved')).toHaveText('已保存修改')
  const current = await (await page.request.get(formulaPath)).json()
  expect(current.formulas.find((item: { id: number }) => item.id === id)).toMatchObject({
    source: newSource, description: '只编辑说明，保留已经保存的源码',
  })
})

test('启动页已启用的证券上下文公式在首次挂图时出值', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '训练默认设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '训练默认设置', exact: true })
  await settings.getByRole('button', { name: '公式指标', exact: true }).click()
  const editor = settings.getByRole('region', { name: '公式指标' })
  await editor.getByLabel('公式名称').fill(names[4])
  await editor.getByLabel('公式源码').fill("NAMEOK:NAMELIKE('贵');")
  const write = page.waitForResponse(response => isFormulaRequest(response.url()) && response.request().method() === 'POST')
  await editor.getByRole('button', { name: '保存新公式', exact: true }).click()
  const response = await write
  expect(response.status()).toBe(201)
  const { id, enabled } = await response.json()
  expect(enabled).toBe(true)
  await expect(editor.locator('.settings-saved')).toHaveText('已保存新公式')
  await settings.getByRole('button', { name: '关闭', exact: true }).click()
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

test('鼠标打开与关闭公式窗口不会取消后台标注草稿', async ({ page }) => {
  await startTraining(page)
  await page.locator('.draw-toolbar').getByRole('button', { name: '文本', exact: true }).click()
  await expect(page.locator('.status-strip')).toContainText('画线模式：文本')
  const rect = await page.locator('.chart-host').boundingBox()
  expect(rect).not.toBeNull()
  await page.mouse.click(rect!.x + rect!.width * .55, rect!.y + rect!.height * .18)
  const draft = page.getByRole('textbox', { name: '标注内容', exact: true })
  await draft.fill('鼠标操作前未提交的标注')
  const { dialog, editor } = await direct(page)
  await editor.getByLabel('公式名称').click()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(draft).toHaveValue('鼠标操作前未提交的标注', { timeout: 2_000 })
  await expect(toolbarEntry(page)).toBeFocused()
})
