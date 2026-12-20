import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'
import { choosePaneIndicator, closeStudio, openStudio } from './support/formula-studio'
import { confirmRandomRequest, settleThroughConfirmation } from './training-flow'

// M9-04C 公式图表挂载真实浏览器回归：
// ① 用户在窗格菜单选中的公式在训练图渲染——主图公式挂 candle_pane，副图公式各占独立 pane（与 VOL/MACD/KDJ 同机制）；
// ② 推进与周/月周期切换后公式指标仍在且重算；
// ③ 只读回放页按回放 bars 渲染公式；
// ④ 随机训练不旁路 M7-01：不注入 StockContext，上下文函数给中文人话提示，不泄露名称/代码；
// ⑤ 截图证据（深浅主题/图形可读）。
// V14-PANE-DENSITY-01：旧训练图的七窗格用例需要三个内置副图与三个公式副图同时可见；
// 三个槽都从菜单选中公式后实测仍为四窗格。fixme 保留七窗格的布局与拖动契约；三槽训练图和七窗格回放分别实跑。

test.setTimeout(240_000)
const errors = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page }) => {
  await abandonActive(page)
  const list: string[] = []
  errors.set(page, list)
  page.on('pageerror', error => list.push(error.message))
})
test.afterEach(async ({ page }) => {
  try {
    expect(errors.get(page)).toEqual([])
  } finally {
    await cleanFormulas(page)
    const response = await page.request.get('/api/formulas')
    expect(response.status()).toBe(200)
    const payload = (await response.json()) as { formulas: Array<{ name: string }> }
    const leakedNames = payload.formulas.filter(formula => FORMULA_NAMES.includes(formula.name)).map(formula => formula.name)
    expect(leakedNames, 'formula-chart 夹具必须在每个用例后全部清理').toEqual([])
  }
})

const FORMULA_NAMES = ['CHART_MAIN', 'CHART_SUB', 'CHART_MACD', 'CHART_CTX', 'CHART_RANDOM_SUB', 'CHART_CLOCK', 'CHART_HISTORY', 'MASKED_DATE_SUB', 'CHART_INDEX_DAY', 'CHART_INDEX_PRICE', 'CHART_AXIS_PROBE']

async function cleanFormulas(page: Page): Promise<void> {
  const response = await page.request.get('/api/formulas')
  expect(response.status()).toBe(200)
  const payload = (await response.json()) as { formulas: Array<{ id: number; name: string; builtin: boolean }> }
  for (const formula of payload.formulas) {
    if (!formula.builtin && FORMULA_NAMES.includes(formula.name)) {
      const deleted = await page.request.delete('/api/formulas/' + formula.id)
      expect(deleted.status()).toBe(204)
    }
  }
}

async function createFormula(page: Page, name: string, source: string, placement: 'main' | 'sub'): Promise<number> {
  const response = await page.request.post('/api/formulas', { data: { name, description: 'M9-04C e2e', placement, source } })
  expect(response.status()).toBe(201)
  return (await response.json()).id
}

async function abandonActive(page: Page): Promise<void> {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post('/api/trainings/' + active.id + '/abandon')).ok()).toBe(true)
}

async function openTraining(page: Page): Promise<void> {
  const response = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1_000_000 } })
  expect(response.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 120_000 })
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
}

type FormulaProbe = { name: string; paneId: string; hasResult: boolean }
async function formulaProbe(page: Page): Promise<FormulaProbe[]> {
  return page.evaluate(() => {
    const hook = (window as any).__trainerChart
    if (!hook?.formulaIndicators) throw new Error('formulaIndicators probe missing')
    return hook.formulaIndicators() as FormulaProbe[]
  })
}

async function waitForFormula(page: Page, name: string): Promise<void> {
  await expect.poll(async () => (await formulaProbe(page)).some(item => item.name.startsWith(name)), { timeout: 30_000 }).toBe(true)
}

test('公式图表：主图叠加与副图窗格可见，周期切换与推进后仍存在', async ({ page }) => {
  await cleanFormulas(page)
  const mainId = await createFormula(page, 'CHART_MAIN', 'MAINLINE:MA(CLOSE,5);', 'main')
  const subId = await createFormula(page, 'CHART_SUB', 'SUB1:MA(CLOSE,10); SUB2:MA(CLOSE,20);', 'sub')
  await openTraining(page)

  await choosePaneIndicator(page, '主图', 'CHART_MAIN')
  await choosePaneIndicator(page, '副图 3', 'CHART_SUB')
  await waitForFormula(page, `FORMULA_${mainId}_0`)
  await waitForFormula(page, `FORMULA_${subId}_1`)
  const mainName = 'FORMULA_'
  await expect.poll(async () => (await formulaProbe(page)).length, { timeout: 30_000 }).toBeGreaterThan(0)
  const probes = await formulaProbe(page)
  const main = probes.filter(item => item.paneId === 'candle_pane')
  const sub = probes.filter(item => item.paneId !== 'candle_pane')
  expect(main.length).toBeGreaterThan(0)
  expect(sub.length).toBeGreaterThan(0)
  expect(main.every(item => item.name.startsWith(mainName))).toBe(true)
  // 副图公式输出共用一个 pane（两个输出线同窗格）
  expect(new Set(sub.map(item => item.paneId)).size).toBe(1)
  expect(sub.every(item => item.hasResult)).toBe(true)
  // 工具条可能已收起，避免为截图反而把它展开。
  const draw = page.getByRole('button', { name: '划线', exact: true })
  if (await draw.getAttribute('aria-pressed') === 'true') await draw.click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __trainerChart: { indicatorPanes: () => string[] } }).__trainerChart.indicatorPanes()))
    .toEqual(expect.arrayContaining(['candle_pane', 'VOL', 'MACD']))
  await page.screenshot({ path: evidencePath('formula-chart-training.png') })

  // 推进后仍存在且结果刷新
  const beforeAdvance = await page.evaluate(() => (window as any).__trainerChart.bars().at(-1).date as string)
  await page.getByRole('button', { name: '推进下一日', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.bars().at(-1).date as string), { timeout: 30_000 }).not.toBe(beforeAdvance)
  await waitForFormula(page, 'FORMULA_')

  // 周期切换（周K）后公式指标按新 bars 重建
  await page.getByRole('tab', { name: '周K', exact: true }).click()
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  await waitForFormula(page, 'FORMULA_')
  const weekly = await formulaProbe(page)
  expect(weekly.some(item => item.paneId === 'candle_pane')).toBe(true)
  expect(weekly.some(item => item.paneId !== 'candle_pane')).toBe(true)
  await page.screenshot({ path: evidencePath('formula-chart-weekly.png') })
})

type FormulaEdges = { first: number | null; last: number | null }
const formulaEdges = (page: Page, id: number): Promise<FormulaEdges | null> => page.evaluate(
  id => (window as unknown as { __trainerChart: { formulaEdges: (name: string) => FormulaEdges | null } }).__trainerChart.formulaEdges(`FORMULA_${id}_0`), id,
)

test('公式图表：推进后刷新证券上下文并丢弃迟到的开盘响应', async ({ page }) => {
  await cleanFormulas(page)
  const formula = await createFormula(page, 'CHART_CLOCK', "NAMEOK:NAMELIKE('贵');", 'sub')
  const created = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1M', start_date: '2025-01-02', initial_cash: 1_000_000, clock_mode: 'open_close' } })
  expect(created.status()).toBe(201)
  const { id, currentDate } = (await created.json()).training
  const routePattern = '**/api/formulas/context?*'
  let releaseOpen!: () => void
  const delayOpen = new Promise<void>(resolve => { releaseOpen = resolve })
  let capturedOpen: { trainingId: number; currentDate: string; currentPhase: string } | undefined
  let openDelivered = false
  let routeError: string | undefined
  const afterAdvance: string[] = []
  await page.route(routePattern, async route => {
    const response = await route.fetch()
    if (!response.ok()) { await route.fulfill({ response }); return }
    const body = await response.json()
    if (body.observation?.currentPhase === 'open') {
      capturedOpen = body.observation
      await delayOpen
      try {
        // The delayed payload is intentionally distinguishable in the plotted NAMELIKE series.
        await route.fulfill({ status: 200, json: { ...body, name: '迟到上下文' } })
        openDelivered = true
      } catch (failure) { routeError = String(failure) }
    } else {
      afterAdvance.push(body.observation?.currentPhase)
      await route.fulfill({ response })
    }
  })
  try {
    await page.goto('/')
    const [firstContext] = await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname === '/api/formulas/context'),
      choosePaneIndicator(page, '副图 3', 'CHART_CLOCK'),
    ])
    const params = new URL(firstContext.url()).searchParams
    expect(params.get('trainingId')).toBe(String(id))
    expect(params.has('code')).toBe(false)
    await expect.poll(() => capturedOpen).toEqual({ trainingId: id, currentDate, currentPhase: 'open' })
    await expect(page.locator('.phase-tag')).toContainText('开盘阶段')
    await page.getByRole('button', { name: '推进下一日', exact: true }).click()
    await expect(page.locator('.phase-tag')).toContainText('收盘阶段')
    await expect.poll(() => afterAdvance).toContain('close')
    await expect.poll(() => formulaEdges(page, formula)).toEqual({ first: 1, last: 1 })
    releaseOpen()
    await expect.poll(() => openDelivered || !!routeError).toBe(true)
    expect(routeError).toBeUndefined()
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    expect(await formulaEdges(page, formula)).toEqual({ first: 1, last: 1 })
  } finally {
    releaseOpen()
    await page.unroute(routePattern)
  }
})

async function scrollPastLoadedStart(page: Page): Promise<void> {
  const draw = page.getByRole('button', { name: '划线', exact: true })
  if (await draw.getAttribute('aria-pressed') === 'true') await draw.click()
  await expect(page.locator('.draw-toolbar')).toBeHidden()
  // 实际载入量和柱宽决定还差多少像素到最早一根，固定滚动 6000px 在宽视口可能够不到左边界。
  const host = page.locator('.chart-host')
  const { x, y, distance } = await host.evaluate(el => {
    const chart = (window as any).__trainerChart
    const { width, bar, range } = chart.viewportMetrics()
    const candle = chart.panes().find((p: { id: string }) => p.id === 'candle_pane')
    const box = el.getBoundingClientRect()
    return { x: box.x + width * .65, y: box.y + candle.top + candle.height * .5,
      distance: Math.ceil((range.from + 5) * bar) }
  })
  expect(await host.evaluate((el, at) => el.contains(document.elementFromPoint(at.x, at.y)), { x, y }), '滚轮命中主图而不是悬浮面板').toBe(true)
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, distance)
}

test('公式图表：滚动补历史后公式覆盖新加载的K线', async ({ page }) => {
  await cleanFormulas(page)
  const formula = await createFormula(page, 'CHART_HISTORY', 'HIST:CLOSE;', 'sub')
  await openTraining(page)
  await choosePaneIndicator(page, '副图 3', 'CHART_HISTORY')
  const bars = () => page.evaluate(() => (window as unknown as { __trainerChart: { bars: () => Array<{ date: string; close: number }> } }).__trainerChart.bars())
  const initial = await bars()
  expect(initial.length).toBeGreaterThan(0)
  await expect.poll(async () => (await formulaEdges(page, formula))?.first).toBe(initial[0].close)
  const [response] = await Promise.all([
    page.waitForResponse(r => {
      const url = new URL(r.url())
      return /^\/api\/trainings\/\d+\/bars$/.test(url.pathname) && url.searchParams.get('tf') === '1D'
        && url.searchParams.get('before') === initial[0].date
    }, { timeout: 30_000 }),
    scrollPastLoadedStart(page),
  ])
  expect(response.ok()).toBe(true)
  const sample = (await response.json()).bars[0] as { date: string; close: number } | undefined
  expect(sample).toBeDefined()
  expect(sample!.date < initial[0].date).toBe(true)
  await expect.poll(async () => (await bars())[0].date).toBe(sample!.date)
  await expect.poll(async () => (await formulaEdges(page, formula))?.first).toBe(sample!.close)
})

test('公式图表：随机训练不泄露隐藏信息（上下文函数人话提示）', async ({ page }) => {
  await cleanFormulas(page)
  const priceId = await createFormula(page, 'CHART_RANDOM_SUB', 'RSUB:MA(CLOSE,5);', 'sub')
  await createFormula(page, 'CHART_CTX', "CTX:NAMELIKE('贵');", 'main')
  const response = await page.request.post('/api/trainings/random', {
    data: { dimension: 'random_stock', window_months: 1, initial_cash: 1_000_000 },
  })
  await confirmRandomRequest(page, response)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 120_000 })
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()

  await choosePaneIndicator(page, '副图 3', 'CHART_RANDOM_SUB')
  await choosePaneIndicator(page, '主图', 'CHART_CTX')
  // 单独核验非上下文公式有数值，不能把失败公式的空壳指标也计为成功。
  await expect.poll(async () => (await formulaProbe(page)).find(line => line.name === `FORMULA_${priceId}_0`)?.hasResult).toBe(true)
  const status = page.locator('.formula-chart-status')
  await expect(status).toBeVisible({ timeout: 30_000 })
  await expect(status).toContainText('上下文')
  // 隐藏名称/代码不得出现在页面文本（M7-01 不旁路）
  const body = await page.locator('body').innerText()
  expect(body).not.toContain('贵州茅台')
  expect(body).not.toContain('600519')
  await page.screenshot({ path: evidencePath('formula-chart-random.png') })
})

test('公式图表：隐藏时间的月K不绘制公式，切回日K恢复', async ({ page }) => {
  await cleanFormulas(page)
  await createFormula(page, 'MASKED_DATE_SUB', 'D:DATE;', 'sub')
  const response = await page.request.post('/api/trainings/random', {
    data: { dimension: 'random_time', code: '600519', window_bars: 30, initial_cash: 1_000_000 },
  })
  expect(response.status()).toBe(201)
  await page.goto('/')
  const chart = page.locator('.chart-host')
  const ready = page.getByRole('button', { name: '刷新图表', exact: true })
  await expect(chart).toBeVisible()
  await expect(ready).toBeEnabled()
  await choosePaneIndicator(page, '副图 3', 'MASKED_DATE_SUB')
  await waitForFormula(page, 'FORMULA_')
  await page.getByRole('tab', { name: '月K', exact: true }).click()
  await expect(ready).toBeEnabled()
  await expect(page.locator('.formula-chart-status')).toContainText('月线公式暂不可用', { timeout: 4000 })
  await expect.poll(async () => (await formulaProbe(page)).length).toBe(0)
  await expect(chart).toBeVisible()
  await page.getByRole('tab', { name: '日K', exact: true }).click()
  await expect(ready).toBeEnabled()
  await waitForFormula(page, 'FORMULA_')
})

test('公式图表：周月不把行业日线画成周期值，切回日线恢复', async ({ page }) => {
  await cleanFormulas(page)
  const indexId = await createFormula(page, 'CHART_INDEX_DAY', 'IDX:HY_INDEXC;', 'sub')
  const priceId = await createFormula(page, 'CHART_INDEX_PRICE', 'PRICE:MA(CLOSE,5);', 'main')
  // 冻结的 Journey 只含个股及基准，不含行业日线。补一根确定性指数到真实上下文响应中。
  // 其训练/日期/阶段戳保持服务端原值，窗格开关和图表求值都走真实客户端。
  await page.route('**/api/formulas/context?*', async route => {
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    const payload = await response.json()
    const barsResponse = await page.request.get(`/api/trainings/${payload.observation.trainingId}/bars?tf=1D`)
    expect(barsResponse.ok()).toBe(true)
    const lastDisclosedDay = (await barsResponse.json()).bars.at(-1).date as string
    const [year, month, day] = lastDisclosedDay.split('-').map(Number)
    const timestamp = new Date(year, month - 1, day).getTime()
    await route.fulfill({ response, json: { ...payload, industryIndexBars: [{ timestamp, open: 101, high: 109, low: 99, close: 107, volume: 321, amount: 32100 }] } })
  })
  await openTraining(page)
  await choosePaneIndicator(page, '主图', 'CHART_INDEX_PRICE')
  await choosePaneIndicator(page, '副图 3', 'CHART_INDEX_DAY')
  const indexName = `FORMULA_${indexId}_0`
  const priceName = `FORMULA_${priceId}_0`
  const indexClose = () => page.evaluate(name => (window as any).__trainerChart.formulaEdges(name)?.last ?? null, indexName)
  await expect.poll(indexClose).toBe(107)
  await waitForFormula(page, priceName)
  const toolbarToggle = page.locator('.draw-toolbar-toggle')
  if (await toolbarToggle.getAttribute('aria-pressed') === 'true') await toolbarToggle.click()
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.indicatorPanes()))
    .toEqual(expect.arrayContaining(['candle_pane', 'VOL', 'MACD']))
  await page.screenshot({ path: evidencePath('formula-industry-daily.png') })

  for (const tab of ['周K', '月K']) {
    await page.getByRole('tab', { name: tab, exact: true }).click()
    await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
    await expect(page.locator('.formula-chart-status')).toContainText('行业指数仅支持日线')
    // 槽位保留菜单和诊断占位；不画日线的判据是整条行业序列没有有限值。
    await page.getByRole('button', { name: /副图 3 ·/ }).click()
    const detail = page.getByRole('dialog', { name: /副图 3 ·/ })
    await expect(detail).toContainText('行业指数仅支持日线')
    await detail.getByRole('button', { name: '关闭' }).click()
    await expect.poll(async () => (await formulaProbe(page)).find(line => line.name === indexName)?.hasResult).toBe(false)
    await expect.poll(async () => (await formulaProbe(page)).find(line => line.name === priceName)?.hasResult).toBe(true)
    if (tab === '周K') await page.screenshot({ path: evidencePath('formula-industry-weekly.png') })
  }

  await page.getByRole('tab', { name: '日K', exact: true }).click()
  await expect.poll(indexClose).toBe(107)
  await expect(page.locator('.formula-chart-status')).toHaveCount(0)
})

test('公式图表：待加载周期不拆开K线与公式，迟到历史不串轴', async ({ page }) => {
  await cleanFormulas(page)
  const formula = await createFormula(page, 'CHART_AXIS_PROBE', 'AXIS:VOL;', 'sub')
  await openTraining(page)
  await choosePaneIndicator(page, '副图 3', 'CHART_AXIS_PROBE')
  type ProbeBar = { date: string; volume: number }
  const chartBars = () => page.evaluate(() => (window as any).__trainerChart.bars() as ProbeBar[])
  const chartEdges = async () => {
    const list = await chartBars()
    return { first: list[0]?.date, last: list.at(-1)?.date, count: list.length }
  }
  const values = (list: ProbeBar[]) => ({ first: list[0]?.volume, last: list.at(-1)?.volume })
  const dailyBars = await chartBars()
  const dailyEdges = await chartEdges()
  await expect.poll(() => formulaEdges(page, formula)).toEqual(values(dailyBars))

  let releaseWeek!: () => void
  let releaseEarlier!: () => void
  const heldWeek = new Promise<void>(resolve => { releaseWeek = resolve })
  const heldEarlier = new Promise<void>(resolve => { releaseEarlier = resolve })
  const routePattern = '**/api/trainings/*/bars?*'
  let week: ProbeBar[] | undefined
  let earlier: { timeframe: string | null; bars: ProbeBar[] } | undefined
  let earlierDelivered = false
  await page.route(routePattern, async route => {
    const query = new URL(route.request().url()).searchParams
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    if (query.has('before') && !earlier) {
      earlier = { timeframe: query.get('tf'), bars: (await response.json()).bars }
      await heldEarlier
      await route.fulfill({ response })
      earlierDelivered = true
    } else if (!query.has('before') && query.get('tf') === '1W' && !week) {
      week = (await response.json()).bars
      await heldWeek
      await route.fulfill({ response })
    } else {
      await route.fulfill({ response })
    }
  })

  try {
    await page.getByRole('tab', { name: '周K', exact: true }).click()
    await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeDisabled()
    await expect.poll(() => week?.length ?? 0).toBeGreaterThan(0)
    expect(await chartEdges()).toEqual(dailyEdges)
    expect.soft(await formulaEdges(page, formula), '新周期在等待时，日K的公式继续使用日K').toEqual(values(dailyBars))

    await scrollPastLoadedStart(page)
    await expect.poll(() => earlier?.bars.length ?? 0).toBeGreaterThan(0)
    expect.soft(earlier?.timeframe, '补历史用已绘制的周期，不用待加载的周期').toBe('1D')
    expect(values(week!)).not.toEqual(values(dailyBars))
    releaseWeek()
    await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
    const weekEdges = { first: week![0].date, last: week!.at(-1)!.date, count: week!.length }
    await expect.poll(chartEdges).toEqual(weekEdges)
    await expect.poll(() => formulaEdges(page, formula)).toEqual(values(week!))

    const pendingHistory = () => page.evaluate(() => (window as any).__trainerChart.earlierPending())
    expect(await pendingHistory()).toBeGreaterThan(0)
    releaseEarlier()
    await expect.poll(() => earlierDelivered).toBe(true)
    await expect.poll(pendingHistory, { message: '前一次补历史已由图表消费或丢弃' }).toBe(0)
    expect(await chartEdges()).toEqual(weekEdges)
    expect(await formulaEdges(page, formula)).toEqual(values(week!))
  } finally {
    releaseWeek()
    releaseEarlier()
    await page.unrouteAll({ behavior: 'wait' })
  }
})

test('公式图表：周期重置时旧加载器不能用新轴补历史', async ({ page }) => {
  const pattern = '**/api/trainings/*/bars?*'
  let initialDailyFirst: string | undefined
  let dailyHistoryBefore: string | null = null
  const weeklyBefore: string[] = []
  let releaseDaily!: () => void
  const heldDaily = new Promise<void>(resolve => { releaseDaily = resolve })
  await page.route(pattern, async route => {
    const params = new URL(route.request().url()).searchParams
    const before = params.get('before')
    const tf = params.get('tf')
    if (before && tf === '1W') weeklyBefore.push(before)
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    if (tf === '1D' && !before && params.has('warmup') && !initialDailyFirst) {
      // A legitimate short page of the real fixture forces the chart's left edge to be visible.
      const payload = await response.json()
      expect(payload.hasMore).toBe(true)
      expect(payload.bars.length).toBeGreaterThan(20)
      const bars = payload.bars.slice(-20)
      initialDailyFirst = bars[0].date
      return route.fulfill({ response, json: { ...payload, bars } })
    }
    if (tf === '1D' && before && !dailyHistoryBefore) {
      dailyHistoryBefore = before
      await heldDaily
    }
    await route.fulfill({ response })
  })
  try {
    await openTraining(page)
    await expect.poll(() => dailyHistoryBefore).not.toBeNull()
    expect(dailyHistoryBefore).toBe(initialDailyFirst)
    await page.getByRole('tab', { name: '周K', exact: true }).click()
    await expect(page.locator('.chart-date-status')).toContainText('右端周K')
    await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
    expect(weeklyBefore, '旧日线 loader 的游标不会跟新周线周期一起发出').not.toContain(initialDailyFirst)
  } finally {
    releaseDaily()
    await page.unrouteAll({ behavior: 'wait' })
  }
})

test('公式图表：只读回放页按录像 bars 渲染公式', async ({ page }) => {
  test.setTimeout(180_000)
  await cleanFormulas(page)
  await createFormula(page, 'CHART_SUB', 'SUB1:MA(CLOSE,10);', 'sub')
  await createFormula(page, 'CHART_MACD', 'B:MA(CLOSE,20);', 'sub')
  await createFormula(page, 'CHART_RANDOM_SUB', 'C:MA(CLOSE,30);', 'sub')
  const response = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1M', start_date: '2025-01-02', initial_cash: 1_000_000 } })
  expect(response.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 120_000 })
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await choosePaneIndicator(page, '副图 1', 'CHART_SUB')
  await choosePaneIndicator(page, '副图 2', 'CHART_MACD')
  await choosePaneIndicator(page, '副图 3', 'CHART_RANDOM_SUB')
  await expect(page.getByRole('status').filter({ hasText: '正在记录' })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: '推进下一日', exact: true }).click()
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  // 放弃并保留录像 → 从录像库进入只读回放
  await expect.poll(async () => (await formulaProbe(page)).length).toBeGreaterThan(0)
  await page.getByRole('button', { name: '放弃训练', exact: true }).click()
  const end = page.getByRole('dialog', { name: '结束训练', exact: true })
  await expect(end).toBeVisible()
  await expect(end.getByLabel('保留到本机训练历史', { exact: true })).toBeChecked()
  await end.getByRole('button', { name: '确认放弃', exact: true }).click()
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  const item = page.locator('.recording-history-item').first()
  await expect(item).toBeVisible({ timeout: 30_000 })
  const replayFormulaRequests: string[] = []
  page.on('request', request => {
    if (/^\/api\/formulas(?:\/|$)/.test(new URL(request.url()).pathname)) replayFormulaRequests.push(request.url())
  })
  await item.click()
  await expect(page.locator('.chart-host')).toBeVisible({ timeout: 60_000 })
  await expect.poll(async () => (await formulaProbe(page)).length, { timeout: 60_000 }).toBeGreaterThan(0)
  const replay = await formulaProbe(page)
  expect(replay.some(probe => probe.paneId !== 'candle_pane')).toBe(true)
  expect(new Set(replay.map(probe => probe.paneId)).size).toBe(3)
  expect(replayFormulaRequests, '打开回放只重算页面已加载的公式，不再读取公式 API').toEqual([])
  await expect(page.getByText('辅助公式（非录像）', { exact: true })).toBeVisible()
  await page.screenshot({ path: evidencePath('formula-chart-replay.png') })
  // The same dense-pane contract applies after replay restores recorded native pane heights.
  for (const theme of ['dark', 'light']) {
    const dark = await page.locator('body').evaluate(body => body.classList.contains('dark'))
    if (dark !== (theme === 'dark')) await page.locator('.theme-toggle').click()
    for (const size of [{ width: 1440, height: 900 }, { width: 1366, height: 768 }, { width: 1024, height: 768 }, { width: 1008, height: 641 }]) {
      await page.setViewportSize(size)
      await expect.poll(() => page.evaluate(() => {
        const panes = (window as any).__trainerChart.panes() as Array<{ id: string; height: number }>
        return panes.length === 7 && panes.every(pane => pane.height > 0)
      })).toBe(true)
      const canvasSizes = await page.locator('.chart-host canvas').evaluateAll(canvases => canvases.map(canvas => ({
        width: (canvas as HTMLCanvasElement).width, height: (canvas as HTMLCanvasElement).height,
      })))
      expect(canvasSizes.length).toBeGreaterThan(0)
      expect(canvasSizes.every(size => size.width > 0 && size.height > 0)).toBe(true)
      await page.screenshot({ path: evidencePath(`formula-dense-replay-${size.width}x${size.height}-${theme}.png`) })
    }
  }

  // Reload discards the page-local formula library but not this browser's recording.
  await page.reload()
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  await page.locator('.recording-history-item').first().click()
  await expect(page.locator('.replay-chart .chart-host')).toBeVisible()
  await expect(page.getByText('辅助公式（非录像）', { exact: true })).toHaveCount(0)
  expect(await formulaProbe(page)).toEqual([])
  expect(replayFormulaRequests, '全新页面加载同一录像也不请求公式库').toEqual([])
})

test('公式图表：桌面尺寸与深浅主题可读（视觉证据）', async ({ page }) => {
  await cleanFormulas(page)
  await createFormula(page, 'CHART_MAIN', 'MAINLINE:MA(CLOSE,5);', 'main')
  await createFormula(page, 'CHART_SUB', 'SUB1:MA(CLOSE,10); SUB2:MA(CLOSE,20);', 'sub')
  await openTraining(page)
  await choosePaneIndicator(page, '主图', 'CHART_MAIN')
  await choosePaneIndicator(page, '副图 3', 'CHART_SUB')
  const presets = [
    { width: 1440, height: 900, theme: 'light' },
    { width: 1366, height: 705, theme: 'light' },
    { width: 1024, height: 680, theme: 'light' },
    { width: 1440, height: 900, theme: 'dark' },
  ]
  for (const preset of presets) {
    // 不重载页面（避免打断进行中的录制会话）：只改视口与主题，主题经顶栏切换按钮同步
    const themeButton = page.locator('.theme-toggle')
    const aria = await themeButton.getAttribute('aria-label')
    const isDark = aria === '切换到浅色主题'
    if ((preset.theme === 'dark') !== isDark) await themeButton.click()
    await page.setViewportSize({ width: preset.width, height: preset.height })
    await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
    await expect.poll(async () => (await formulaProbe(page)).length, { timeout: 30_000 }).toBeGreaterThan(0)
    const probes = await formulaProbe(page)
    expect(probes.some(item => item.paneId === 'candle_pane')).toBe(true)
    expect(probes.some(item => item.paneId !== 'candle_pane')).toBe(true)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    // 收起悬浮划线工具面板，避免遮挡下侧公式窗格（视觉证据清晰）
    const toolbarToggle = page.locator('.draw-toolbar-toggle')
    if (await toolbarToggle.getAttribute('aria-pressed') === 'true') await toolbarToggle.click()
    await expect(page.locator('.draw-toolbar')).toBeHidden()
    await page.screenshot({ path: evidencePath('formula-chart-' + preset.width + 'x' + preset.height + '-' + preset.theme + '.png') })
  }
})

async function openThreeFormulas(page: Page): Promise<void> {
  await cleanFormulas(page)
  await createFormula(page, 'CHART_SUB', 'A:MA(CLOSE,5);', 'sub')
  await createFormula(page, 'CHART_MACD', 'B:MA(CLOSE,10);', 'sub')
  await createFormula(page, 'CHART_RANDOM_SUB', 'C:MA(CLOSE,20);', 'sub')
  await page.setViewportSize({ width: 1600, height: 1000 })
  await openTraining(page)
  await choosePaneIndicator(page, '副图 1', 'CHART_SUB')
  await choosePaneIndicator(page, '副图 2', 'CHART_MACD')
  await choosePaneIndicator(page, '副图 3', 'CHART_RANDOM_SUB')
  await expect.poll(async () => new Set((await formulaProbe(page)).filter(line => line.hasResult).map(line => line.paneId)).size).toBe(3)
}

test('公式图表：三个副图槽位分别挂公式，拖高后换回内置指标保留槽位高度', async ({ page }) => {
  await openThreeFormulas(page)
  type LayoutPane = { id: string; name: string; top: number; height: number; width: number }
  const readPanes = () => page.evaluate(() => (window as any).__trainerChart.panes() as LayoutPane[])
  const selector = (slot: number) => page.getByRole('button', { name: new RegExp(`^切换副图 ${slot}指标，当前 `) })
  const settlePanes = async () => {
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    let previous = ''
    await expect.poll(async () => {
      const current = JSON.stringify((await readPanes()).map(pane => [pane.id, pane.top, pane.height]))
      const stable = previous === current
      previous = current
      return stable
    }).toBe(true)
  }
  await settlePanes()
  const baseline = await readPanes()
  const ids = baseline.map(pane => pane.id)
  expect(baseline.map(pane => pane.name)).toHaveLength(4)
  expect(baseline[0].id).toBe('candle_pane')
  expect(new Set((await formulaProbe(page)).filter(line => line.hasResult && line.paneId !== 'candle_pane').map(line => line.paneId)).size).toBe(3)
  for (const pane of baseline) expect(pane.height).toBeGreaterThan(0)

  for (const theme of ['dark', 'light']) {
    const dark = await page.locator('body').evaluate(body => body.classList.contains('dark'))
    if (dark !== (theme === 'dark')) await page.locator('.theme-toggle').click()
    for (const size of [{ width: 1440, height: 900 }, { width: 1366, height: 768 }, { width: 1024, height: 768 }]) {
      await page.setViewportSize(size)
      await settlePanes()
      const current = await readPanes()
      expect(current.map(pane => pane.id)).toEqual(ids)
      expect(current).toHaveLength(4)
      for (const pane of current) expect(pane.height).toBeGreaterThan(0)
      expect(current.find(pane => pane.id === 'candle_pane')!.height).toBeGreaterThan(0)
      const bounds = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: innerWidth, sh: document.documentElement.scrollHeight, h: innerHeight }))
      expect(bounds.sw).toBeLessThanOrEqual(bounds.w)
      expect(bounds.sh).toBeLessThanOrEqual(bounds.h)
      for (const slot of [1, 2, 3]) await expect(selector(slot)).toBeVisible()
      await page.screenshot({ path: evidencePath(`formula-dense-${size.width}x${size.height}-${theme}.png`) })
    }
  }

  await page.setViewportSize({ width: 1600, height: 1000 })
  await settlePanes()
  const before = await readPanes()
  const separator = page.locator('.chart-host div[style*="cursor: ns-resize"][style*="height: 7px"]').nth(1)
  const rect = await separator.boundingBox()
  expect(rect).not.toBeNull()
  const x = rect!.x + rect!.width * .58
  const y = rect!.y + rect!.height / 2
  expect(await page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, { x, y })).toBe('ns-resize')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 18, { steps: 10 })
  const during = await readPanes()
  await page.mouse.up()
  await settlePanes()
  const resized = await readPanes()
  expect(Math.abs(during[1].height - before[1].height)).toBeGreaterThan(10)
  expect(Math.abs(during[2].height - before[2].height)).toBeGreaterThan(10)
  expect(Math.abs(resized[1].height - during[1].height)).toBeLessThanOrEqual(1)
  expect(Math.abs(resized[2].height - during[2].height)).toBeLessThanOrEqual(1)
  const preferred = resized.slice(1).map(pane => Math.round(pane.height))
  await page.setViewportSize({ width: 1024, height: 768 })
  await settlePanes()
  expect((await readPanes()).every(pane => pane.height > 0)).toBe(true)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await settlePanes()
  await expect.poll(async () => (await readPanes()).slice(1).map(pane => Math.round(pane.height))).toEqual(preferred)

  await choosePaneIndicator(page, '副图 1', '成交量 VOL')
  await choosePaneIndicator(page, '副图 2', 'MACD')
  await choosePaneIndicator(page, '副图 3', 'KDJ')
  await expect.poll(() => formulaProbe(page)).toEqual([])
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.indicatorPanes())).toEqual(['candle_pane', 'VOL', 'MACD', 'KDJ'])
  await expect.poll(async () => (await readPanes()).slice(1).map(pane => Math.round(pane.height))).toEqual(preferred)
})

test.fixme('V14-PANE-DENSITY-01：dense formula panes keep main K lines visible and restore roomy pane heights', async ({ page }) => {
  await openThreeFormulas(page)
  const toolbarToggle = page.locator('.draw-toolbar-toggle')
  if (await toolbarToggle.getAttribute('aria-pressed') === 'true') await toolbarToggle.click()
  await expect(page.locator('.draw-toolbar')).toBeHidden()
  type LayoutPane = { id: string; name: string; top: number; height: number; width: number }
  const readPanes = () => page.evaluate(() => (window as any).__trainerChart.panes() as LayoutPane[])
  await expect.poll(async () => (await readPanes()).length).toBe(7)
  const settlePanes = async () => {
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    let previous = ''
    await expect.poll(async () => {
      const key = JSON.stringify((await readPanes()).map(pane => [pane.id, pane.top, pane.height]))
      const stable = previous === key
      previous = key
      return stable
    }, { timeout: 8_000, intervals: [120, 120, 120, 120] }).toBe(true)
  }
  await settlePanes()
  const preferred = await readPanes()
  const ids = preferred.map(pane => pane.id)
  const formulaIds = new Set((await formulaProbe(page)).filter(item => item.paneId !== 'candle_pane').map(item => item.paneId))
  expect(formulaIds.size).toBe(3)
  // v1.3.9 reclaim policy shares 24px across the three built-in panes in this roomy fixture (108px each).
  for (const pane of preferred.filter(item => item.id !== 'candle_pane')) expect(pane.height).toBeCloseTo(formulaIds.has(pane.id) ? 120 : 108, 1)
  const expectNormal = async () => {
    await settlePanes()
    await expect.poll(async () => (await readPanes()).find(pane => pane.id === 'candle_pane')!.height).toBeGreaterThanOrEqual(99.9)
    const current = await readPanes()
    expect(current.map(pane => pane.id)).toEqual(ids)
    for (const pane of current) expect(pane.height).toBeGreaterThan(0)
    for (const pane of current.filter(item => item.id !== 'candle_pane')) expect(pane.height).toBeGreaterThanOrEqual(formulaIds.has(pane.id) ? 89.9 : 29.9)
    const pageBox = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, width: innerWidth, scrollHeight: document.documentElement.scrollHeight, height: innerHeight }))
    expect(pageBox.scrollWidth).toBeLessThanOrEqual(pageBox.width)
    expect(pageBox.scrollHeight).toBeLessThanOrEqual(pageBox.height)
  }
  // Main K lines must exist before evaluating the provisional 100px presentation reserve.
  await page.setViewportSize({ width: 1366, height: 768 })
  await settlePanes()
  const initialDensePanes = await readPanes()
  await test.info().attach('dense-main-visibility', { body: JSON.stringify(initialDensePanes, null, 2), contentType: 'application/json' })
  expect(initialDensePanes.find(pane => pane.id === 'candle_pane')!.height).toBeGreaterThan(0)
  for (const theme of ['dark', 'light']) {
    const dark = await page.locator('body').evaluate(body => body.classList.contains('dark'))
    if (dark !== (theme === 'dark')) await page.locator('.theme-toggle').click()
    for (const size of [{ width: 1440, height: 900 }, { width: 1366, height: 768 }, { width: 1024, height: 768 }]) {
      await page.setViewportSize(size)
      await expectNormal()
      await page.screenshot({ path: evidencePath(`formula-dense-${size.width}x${size.height}-${theme}.png`) })
    }
  }
  // Existing maximize behavior remains intentional: main zero until restoration.
  const host = (await page.locator('.chart-host').boundingBox())!
  const macd = (await readPanes()).find(pane => pane.name === 'MACD')!
  await page.mouse.dblclick(host.x + macd.width * .45, host.y + macd.top + macd.height * .5)
  await expect.poll(async () => (await readPanes()).find(pane => pane.id === 'candle_pane')!.height).toBe(0)
  await page.mouse.dblclick(host.x + host.width * .45, host.y + 100)
  await expectNormal()
  await page.setViewportSize({ width: 1600, height: 1000 })
  await expect.poll(async () => (await readPanes()).filter(pane => pane.id !== 'candle_pane').map(pane => Math.round(pane.height))).toEqual(preferred.filter(pane => pane.id !== 'candle_pane').map(pane => Math.round(pane.height)))
  await settlePanes()

  // Reuse pane-resize.spec.ts's actual seven-pixel separator hit band and 58% horizontal coordinate.
  // Separator 1 is VOL/MACD: both sides are subpanes and remain above their original minimum.
  const beforeDrag = await readPanes()
  const separator = page.locator('.chart-host div[style*="cursor: ns-resize"][style*="height: 7px"]').nth(1)
  const separatorBox = (await separator.boundingBox())!
  expect(separatorBox.height).toBeGreaterThanOrEqual(7)
  const dragX = separatorBox.x + separatorBox.width * .58
  const dragY = separatorBox.y + separatorBox.height / 2
  await page.mouse.move(dragX, dragY)
  expect(await page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, { x: dragX, y: dragY })).toBe('ns-resize')
  await page.mouse.down()
  await page.mouse.move(dragX, dragY + 15, { steps: 12 })
  await expect(page.locator('.select-rect')).not.toBeVisible()
  await expect(page.locator('.multi-rect')).not.toBeVisible()
  await expect.poll(async () => Math.abs((await readPanes())[1]!.height - beforeDrag[1]!.height)).toBeGreaterThan(10)
  await page.mouse.up()
  await settlePanes()
  const userPreferred = await readPanes()
  expect(userPreferred.map(pane => pane.id)).toEqual(ids)
  // These post-release assertions catch an allocator that immediately erases the user's drag.
  expect(Math.abs(userPreferred[1]!.height - beforeDrag[1]!.height)).toBeGreaterThan(10)
  expect(Math.abs(userPreferred[2]!.height - beforeDrag[2]!.height)).toBeGreaterThan(10)
  expect(userPreferred[1]!.height + userPreferred[2]!.height).toBeCloseTo(beforeDrag[1]!.height + beforeDrag[2]!.height, 5)
  let requestedHeights = userPreferred.filter(pane => pane.id !== 'candle_pane').map(pane => Math.round(pane.height))
  // Two cycles catch repeated rebalancing that progressively replaces preferred heights with compressed ones.
  for (const narrow of [{ width: 1024, height: 768 }, { width: 1366, height: 768 }]) {
    await page.setViewportSize(narrow)
    await expectNormal()
    await page.setViewportSize({ width: 1600, height: 1000 })
    await expect.poll(async () => (await readPanes()).filter(pane => pane.id !== 'candle_pane').map(pane => Math.round(pane.height))).toEqual(requestedHeights)
    await settlePanes()
  }

  // Regression killer: a separator drag while the panes are already compressed must not spring back.
  await page.setViewportSize({ width: 1366, height: 768 })
  await expectNormal()
  const compressedBefore = await readPanes()
  const compressedSeparatorBox = (await separator.boundingBox())!
  const compressedX = compressedSeparatorBox.x + compressedSeparatorBox.width * .58
  const compressedY = compressedSeparatorBox.y + compressedSeparatorBox.height / 2
  expect(compressedSeparatorBox.height).toBeGreaterThanOrEqual(7)
  await page.mouse.move(compressedX, compressedY)
  expect(await page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, { x: compressedX, y: compressedY })).toBe('ns-resize')
  await page.mouse.down()
  const compressedMouseDown = await readPanes()
  await page.mouse.move(compressedX, compressedY + 20, { steps: 12 })
  await expect.poll(async () => Math.abs((await readPanes())[1]!.height - compressedBefore[1]!.height)).toBeGreaterThan(15)
  const compressedMouseMove = await readPanes()
  await page.mouse.up()
  const compressedMouseUp = await readPanes()
  await settlePanes()
  const compressedSettled = await readPanes()
  // Attach all four observations before any no-bounce assertion can fail.
  await test.info().attach('dense-compressed-separator-drag', {
    body: JSON.stringify({ before: compressedBefore, mousedown: compressedMouseDown, mousemove: compressedMouseMove, mouseup: compressedMouseUp, settled: compressedSettled }, null, 2),
    contentType: 'application/json',
  })
  expect(Math.abs(compressedMouseMove[1]!.height - compressedMouseDown[1]!.height)).toBeGreaterThan(15)
  expect(Math.abs(compressedMouseMove[2]!.height - compressedMouseDown[2]!.height)).toBeGreaterThan(15)
  expect(compressedMouseMove[1]!.height + compressedMouseMove[2]!.height).toBeCloseTo(compressedMouseDown[1]!.height + compressedMouseDown[2]!.height, 5)
  for (const index of [1, 2]) {
    expect(compressedMouseUp[index]!.height, `compressed immediate pointerup pane ${index}`).toBeCloseTo(compressedMouseMove[index]!.height, 1)
    expect(compressedSettled[index]!.height, `compressed settled pointerup pane ${index}`).toBeCloseTo(compressedMouseMove[index]!.height, 1)
  }
  const compressedUserHeights = compressedMouseMove.filter(pane => pane.id !== 'candle_pane').map(pane => Math.round(pane.height))
  await page.setViewportSize({ width: 1600, height: 1000 })
  await settlePanes()
  const wideAfterCompressedDrag = await readPanes()
  requestedHeights = wideAfterCompressedDrag.filter(pane => pane.id !== 'candle_pane').map(pane => Math.round(pane.height))
  // A drag in the compressed layout must survive decompression as a changed user request.
  expect(Math.abs(wideAfterCompressedDrag[1]!.height - userPreferred[1]!.height)).toBeGreaterThan(10)
  expect(Math.abs(wideAfterCompressedDrag[2]!.height - userPreferred[2]!.height)).toBeGreaterThan(10)

  // Actual minimum Electron content viewport: emergency compression may lower the effective floors.
  // This case locks visibility and identity only, not the 90px/100px normal-density thresholds.
  await page.setViewportSize({ width: 1008, height: 641 })
  await settlePanes()
  const minimumContent = await readPanes()
  expect(minimumContent.map(pane => pane.id)).toEqual(ids)
  expect(minimumContent).toHaveLength(7)
  for (const pane of minimumContent) expect(pane.height, `minimum-content:${pane.id}`).toBeGreaterThan(0)
  expect(minimumContent.find(pane => pane.id === 'candle_pane')!.height).toBeGreaterThan(0)
  await page.screenshot({ path: evidencePath('formula-dense-electron-content-1008x641.png') })
  await page.setViewportSize({ width: 1600, height: 1000 })
  await expect.poll(async () => (await readPanes()).filter(pane => pane.id !== 'candle_pane').map(pane => Math.round(pane.height))).toEqual(requestedHeights)

  // Return to the exact compressed viewport: the native pre-release drag heights must reappear.
  await page.setViewportSize({ width: 1366, height: 768 })
  await expectNormal()
  await expect.poll(async () => (await readPanes()).filter(pane => pane.id !== 'candle_pane').map(pane => Math.round(pane.height))).toEqual(compressedUserHeights)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await expect.poll(async () => (await readPanes()).filter(pane => pane.id !== 'candle_pane').map(pane => Math.round(pane.height))).toEqual(requestedHeights)

  await page.setViewportSize({ width: 1366, height: 768 })
  await expectNormal()
  // A window resize during a held drag must not turn native reflow into a new preference.
  const interruptedBefore = await readPanes()
  // The preceding downward drag leaves MACD near its 30px minimum; donate VOL's remaining space instead.
  expect(interruptedBefore[1]!.height - 30, 'held-drag donor has room above its native minimum').toBeGreaterThan(15)
  const interruptedDelta = -15
  const interruptedBoundary = (await page.locator('.chart-host div[style*="cursor: ns-resize"][style*="height: 7px"]').nth(1).boundingBox())!
  const interruptedX = interruptedBoundary.x + interruptedBoundary.width * .58
  const interruptedY = interruptedBoundary.y + interruptedBoundary.height / 2
  await page.mouse.move(interruptedX, interruptedY)
  await page.mouse.down()
  await page.mouse.move(interruptedX, interruptedY + interruptedDelta, { steps: 12 })
  await page.waitForTimeout(25)
  await page.mouse.move(interruptedX, interruptedY + interruptedDelta)
  await settlePanes()
  expect(Math.abs((await readPanes())[1]!.height - interruptedBefore[1]!.height)).toBeGreaterThan(10)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await settlePanes()
  await page.mouse.up()
  await settlePanes()
  const interruptedRestored = await readPanes()
  expect(interruptedRestored.slice(1).map(pane => Math.round(pane.height))).toEqual(requestedHeights)
  await test.info().attach('dense-resize-during-held-drag', {
    body: JSON.stringify({ before: interruptedBefore, restored: interruptedRestored }, null, 2), contentType: 'application/json',
  })
  await page.setViewportSize({ width: 1366, height: 768 })
  await expectNormal()
  const mainBoundarySnapshots: unknown[] = []
  const dragMainBoundary = async (label: string, delta: number) => {
    await settlePanes()
    const before = await readPanes()
    const firstBoundary = page.locator('.chart-host div[style*="cursor: ns-resize"][style*="height: 7px"]').first()
    const box = (await firstBoundary.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(7)
    const x = box.x + box.width * .58
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    expect(await page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, { x, y })).toBe('ns-resize')
    await page.mouse.down()
    const mousedown = await readPanes()
    await page.mouse.move(x, y + delta, { steps: 12 })
    // 10.0.3 throttles separator moves at 20ms without a trailing call.
    // Deliver the endpoint again after that window; waiting for layout cannot replay a dropped move.
    await page.waitForTimeout(25)
    await page.mouse.move(x, y + delta)
    await expect(page.locator('.select-rect')).not.toBeVisible()
    await expect(page.locator('.multi-rect')).not.toBeVisible()
    // Let native measure/layout finish while the pointer is still down.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    const mousemove = await readPanes()
    await page.mouse.up()
    const mouseup = await readPanes()
    await settlePanes()
    const settled = await readPanes()
    mainBoundarySnapshots.push({ label, delta, before, mousedown, mousemove, mouseup, settled })
    await test.info().attach(`dense-main-boundary-${label}`, {
      body: JSON.stringify(mainBoundarySnapshots, null, 2), contentType: 'application/json',
    })
    expect(mousemove.map(pane => pane.id)).toEqual(ids)
    expect(mousemove[0]!.height - mousedown[0]!.height, `${label}: native main change`).toBeCloseTo(delta, 0)
    expect(mousemove[1]!.height - mousedown[1]!.height, `${label}: native first sub change`).toBeCloseTo(-delta, 0)
    for (const index of [0, 1]) {
      expect(mouseup[index]!.height, `${label}: immediate mouseup pane ${index}`).toBeCloseTo(mousemove[index]!.height, 1)
      expect(settled[index]!.height, `${label}: settled mouseup pane ${index}`).toBeCloseTo(mousemove[index]!.height, 1)
    }
    return { before, mousemove, settled }
  }
  const mainBeforeRoundtrip = await readPanes()
  const growBy = Math.min(20, Math.floor((mainBeforeRoundtrip[1]!.height - 30) / 2))
  expect(growBy, 'first sub has room above its original minimum').toBeGreaterThanOrEqual(10)
  const grownMain = await dragMainBoundary('grow', growBy)
  expect(grownMain.settled[0]!.height).toBeGreaterThan(mainBeforeRoundtrip[0]!.height + 9)
  // Leave 2px above the initial floor so native equality/rounding is not the oracle.
  // A ratcheted main minHeight equal to the grown main prevents this reverse drag.
  const shrunkMain = await dragMainBoundary('shrink-back', -(growBy - 2))
  expect(shrunkMain.settled[0]!.height).toBeLessThan(grownMain.settled[0]!.height - 7)
  expect(shrunkMain.settled[0]!.height).toBeCloseTo(mainBeforeRoundtrip[0]!.height + 2, 0)
  const committedSubHeights = shrunkMain.settled.slice(1).map(pane => Math.round(pane.height))
  await page.setViewportSize({ width: 1600, height: 1000 })
  await settlePanes()
  await expect.poll(async () => (await readPanes()).slice(1).map(pane => Math.round(pane.height))).toEqual(committedSubHeights)
  // The main-boundary gesture commits this visible layout for subsequent formula-free panes.
  const mainBoundaryCommittedWide = await readPanes()

  // 训练中 IDE 锁定。结算后留在原图，再从工作台停用，保留下面的自动移除与高度断言。
  await settleThroughConfirmation(page, 'chart')
  const studio = await openStudio(page)
  for (const name of ['CHART_SUB', 'CHART_MACD', 'CHART_RANDOM_SUB']) {
    await studio.getByRole('button', { name: new RegExp(name) }).click()
    await studio.getByRole('tab', { name: '说明与参数' }).click()
    const enabled = studio.getByRole('checkbox', { name: /在图表启用/ })
    await expect(enabled).toBeChecked()
    await enabled.uncheck()
    const [saved] = await Promise.all([
      page.waitForResponse(r => /^\/api\/formulas\/\d+$/.test(new URL(r.url()).pathname) && r.request().method() === 'PUT'),
      studio.getByRole('button', { name: '保存', exact: true }).click(),
    ])
    expect(saved.status()).toBe(200)
    expect(await saved.json()).toMatchObject({ name, enabled: false })
  }
  await closeStudio(page)
  await expect.poll(async () => (await readPanes()).map(pane => pane.name)).toEqual(['candle_pane', 'VOL', 'MACD', 'KDJ'])
  await expect.poll(async () => (await formulaProbe(page)).length).toBe(0)
  await settlePanes()
  const nativePanes = await readPanes()
  expect(nativePanes).toHaveLength(4)
  for (const pane of nativePanes) expect(pane.height).toBeGreaterThan(0)
  // Formula-free native panes retain the manually requested heights after the last formula disappears.
  const nativeRequested = mainBoundaryCommittedWide.filter(pane => ['VOL', 'MACD', 'KDJ'].includes(pane.name))
  for (const pane of nativePanes.filter(pane => pane.id !== 'candle_pane')) expect(pane.height).toBeCloseTo(nativeRequested.find(request => request.name === pane.name)!.height, 1)
  await page.screenshot({ path: evidencePath('formula-dense-all-disabled-native-four-panes.png') })
})
