import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'
import { confirmRandomCandidate, startTrainingFromForm } from './training-flow'

// Keep the real launch form, search, create and training APIs. Only history eligibility is per visit.
test.use({ storageState: { cookies: [], origins: [] } })
test.beforeEach(async ({ page }) => {
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  await page.route('**/api/trainings/history?limit=1', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), total: 0 } })
  })
})
const state = (page: Page) => page.evaluate(() => ({
  seen: localStorage.getItem('trainer.onboarding.seen'),
  hints: localStorage.getItem('trainer.onboarding.trainingHints'),
  progress: JSON.parse(localStorage.getItem('trainer.onboarding.progress') ?? 'null'),
}))
const fresh = { seen: null, hints: null, progress: null }
async function visitMode(page: Page, update = false) {
  await page.goto('/')
  if (update) {
    const news = page.locator('.whats-new-dialog')
    await expect(news).toBeVisible()
    await expect(page.locator('.tour-card-position')).toHaveCount(0)
    await news.getByRole('button', { name: '知道了' }).click()
  }
  const picker = page.getByRole('dialog', { name: '想和谁一起练盘？' })
  await picker.locator('.pet-card').filter({ hasText: '盯盯' }).click()
  await picker.getByRole('button', { name: '和盯盯一起练盘' }).click()
  const card = page.locator('.tour-card-position')
  await expect(card).toContainText('1/6')
  return card
}
async function firstVisit(page: Page, update = false) {
  const card = await visitMode(page, update)
  await expect(card).toContainText('行情已连接')
  await card.getByRole('button', { name: '下一步' }).click()
  await expect(card).toContainText('2/6')
  return card
}

test('首局确认收卡并交给选股，校验失败不完成，开局续到第三步', async ({ page }) => {
  const card = await firstVisit(page)
  await card.getByRole('button', { name: '直接填表' }).click()
  await expect(page.locator('.tour-card-position,.tour-dim,.tour-ring')).toHaveCount(0)
  const code = page.getByRole('textbox', { name: '股票代码' })
  await expect(code).toBeFocused()
  await page.keyboard.type('600')
  await expect(code).toHaveValue('600')
  await expect(page.locator('.suggestions button').filter({ hasText: '600519' })).toBeVisible()
  await page.getByRole('button', { name: '开始训练', exact: true }).click()
  const confirm = page.getByRole('button', { name: '仍要开始训练', exact: true })
  const invalid = page.locator('.launcher .error-text')
  await expect(confirm.or(invalid)).toBeVisible()
  if (await confirm.isVisible()) await confirm.click()
  await expect(page.getByText('请先在搜索结果中点击选择一只股票').first()).toBeVisible()
  expect(await state(page)).toEqual(fresh)
  await expect(card).toHaveCount(0)
  await code.fill('600519')
  await page.locator('.suggestions button').filter({ hasText: '600519' }).click()
  await page.locator('input[type="date"]').fill('2026-09-01')
  await startTrainingFromForm(page)
  await expect(page.getByRole('button', { name: /新手引导 3\/6/ })).toBeVisible()
  expect(await state(page)).toMatchObject({ seen: '1', hints: 'pending', progress: { done: ['tdx-connect', 'launcher-form'], skipped: false } })
  await page.screenshot({ animations: 'disabled', path: evidencePath('guide-handoff-training.png') })
  // A visible chip isn't proof its card can actually be placed in the chart.
  const hint = page.getByRole('button', { name: /新手引导 3\/6/ })
  const expanded = page.getByRole('dialog', { name: '空格推进下一日' })
  await expect(page.locator('.pane-selector').first()).toBeVisible()
  for (const [width, height] of [[1440, 900], [1071, 728]]) {
    await page.setViewportSize({ width, height })
    await hint.click()
    await expect(expanded).toBeVisible({ timeout: 3_000 })
    await expect(hint).toHaveAttribute('aria-expanded', 'true')
    await expect(expanded.getByRole('heading')).toBeFocused()
    await expect.poll(() => expanded.evaluate(el => {
      const r = el.getBoundingClientRect()
      const host = document.querySelector('.chart-host')!.getBoundingClientRect()
      if (r.left < host.left || r.right > host.right - 64 || r.top < host.top || r.bottom > host.bottom - 28) return false
      return Array.from(document.querySelectorAll('.pane-selector, .draw-toolbar, .draw-toolbar-strip')).every(node => {
        const b = node.getBoundingClientRect()
        if (!b.width || !b.height) return true
        return r.bottom <= b.top || r.top >= b.bottom || (!node.matches('.pane-selector') && (r.right <= b.left || r.left >= b.right))
      })
    })).toBe(true)
    await page.screenshot({ path: evidencePath(`guide-training-${width}.png`) })
    if (width === 1440) await page.keyboard.press('Escape')
    else await expanded.getByRole('button', { name: '知道了' }).click()
    await expect(expanded).toHaveCount(0)
    await expect(hint).toBeFocused()
    expect((await state(page)).progress.done).toEqual(['tdx-connect', 'launcher-form'])
  }
  // Hold only the transport so a click cannot pass for an accepted advance.
  const next = '**/api/trainings/*/next'
  const date = page.locator('.training-current-date strong')
  await expect(date).toHaveText('2026-09-01')
  let resume!: () => void
  const pending = new Promise<void>(resolve => { resume = resolve })
  await page.route(next, async route => { await pending; await route.continue() }, { times: 1 })
  const response = page.waitForResponse(next)
  try {
    await Promise.all([page.waitForRequest(next), page.getByRole('button', { name: '推进下一日', exact: true }).click()])
    await expect(hint).toBeVisible()
    expect((await state(page)).progress.done).not.toContain('training-advance')
  } finally { resume() }
  const result = await response
  expect(result.status()).toBe(200)
  expect((await result.json()).snapshot.training.currentDate).toBe('2026-09-02')
  await expect(date).toHaveText('2026-09-02')
  await expect(page.getByRole('button', { name: /新手引导 4\/6/ })).toBeVisible()
  expect((await state(page)).progress.done).toContain('training-advance')
})

test('首局卡片在两种尺寸不压住选股，已选股再确认可继续开局', async ({ page }) => {
  const card = await firstVisit(page)
  const code = page.getByRole('textbox', { name: '股票代码' })
  for (const [width, height] of [[1440, 900], [1071, 728]]) {
    await page.setViewportSize({ width, height })
    for (const name of ['股票代码', '股票名称']) {
      const input = page.getByRole('textbox', { name })
      await expect.poll(() => input.evaluate(el => {
        const { left, top, width, height } = el.getBoundingClientRect()
        return [0.1, 0.5, 0.9].every(f => document.elementFromPoint(left + width * f, top + height / 2) === el)
      })).toBe(true)
      await input.click()
      await expect(input).toBeFocused()
    }
    await page.screenshot({ path: evidencePath(`guide-form-${width}.png`) })
  }
  await code.fill('600519')
  await page.locator('.suggestions button').filter({ hasText: '600519' }).click()
  await card.getByRole('button', { name: '直接填表' }).click()
  await expect(card).toHaveCount(0)
  await expect(page.getByRole('button', { name: '开始训练', exact: true })).toBeFocused()
  expect(await state(page)).toEqual(fresh)
})

test('跳过与重看不冒充首局确认，重看时仍能切换章节', async ({ page }) => {
  // Supply the desktop channel and version at the transport boundary, not the release-note state.
  await page.addInitScript(() => {
    Object.assign(window, { desktopUpdates: { channel: () => ({ kind: 'packaged' }), onUpdateEvent: () => () => {} } })
  })
  await page.route('**/api/health', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), currentVersion: '1.4.0' } })
  })
  const card = await firstVisit(page, true)
  await card.getByRole('button', { name: '跳过引导' }).click()
  const skipped = { seen: '1', hints: 'done', progress: null }
  expect(await state(page)).toEqual(skipped)
  const settings = page.getByRole('button', { name: '训练默认设置' })
  const news = page.locator('.whats-new-dialog')
  await expect(news).toHaveCount(0)
  await settings.click()
  await page.getByRole('button', { name: '关于与更新', exact: true }).click()
  await page.getByRole('button', { name: '新手引导', exact: true }).click()
  await expect(card).toContainText('1/6')
  await card.locator('.primary-button').click()
  await expect(card).toContainText('2/6')
  await card.getByRole('button', { name: '公式 IDE' }).click()
  await expect(card).toContainText('1/7')
  await expect(card).toContainText('打开公式工作台')
  await card.getByRole('button', { name: '关闭新手引导' }).click()
  await expect(card).toHaveCount(0)
  expect(await state(page)).toEqual(skipped)
})

test('首次已连接点模式、选股和开始后，高亮真实推进键，操作才计入进度', async ({ page }) => {
  const card = await visitMode(page)
  await page.screenshot({ animations: 'disabled', path: evidencePath('guide-mode.png') })
  await page.getByRole('tab', { name: '经典模式' }).click()
  await expect(card).toContainText('2/6')
  await page.getByRole('textbox', { name: '股票代码' }).fill('600519')
  await page.locator('.suggestions button').filter({ hasText: '600519' }).click()
  await expect(card).toContainText('选择训练日期')
  await card.getByRole('button', { name: '确认日期' }).click()
  await expect(card).toContainText('确认设置，开始训练')
  expect(await state(page)).toEqual(fresh)
  await startTrainingFromForm(page)
  await expect(page.locator('.task-spotlight')).toBeVisible()
  expect((await state(page)).progress.done).toEqual(['tdx-connect', 'launcher-form'])
  await page.screenshot({ animations: 'disabled', path: evidencePath('guide-live.png') })
  await expect(page.getByRole('button', { name: '推进下一日', exact: true })).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: /新手引导 4\/6/ })).toBeVisible()
  await expect(page.locator('.task-spotlight')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '公式工作台', exact: true })).toHaveAttribute('aria-disabled', 'true')
})

test('分章实操：高亮选股与开局，切到公式工作台真实校验、预览，切回不丢草稿', async ({ page }) => {
  const card = await firstVisit(page)
  await expect(card.getByRole('button', { name: '公式 IDE' })).toBeVisible()
  await page.setViewportSize({ width: 1071, height: 728 })
  const dimmed = page.getByRole('button', { name: '历史排行' })
  expect(await dimmed.evaluate(el => {
    const rect = el.getBoundingClientRect()
    return document.elementFromPoint(rect.x + 10, rect.y + 10)?.classList.contains('tour-dim')
  })).toBe(true)
  await expect(card).not.toContainText(/回放|排行|赞助/)
  const dim = page.locator('.tour-dim').first()
  await expect(dim).toBeVisible()
  expect(await dim.evaluate(el => Number(getComputedStyle(el).backgroundColor.match(/, ([\d.]+)\)$/)?.[1]))).toBeGreaterThanOrEqual(.5)
  const code = page.getByRole('textbox', { name: '股票代码' })
  await code.fill('600519')
  await page.locator('.suggestions button').filter({ hasText: '600519' }).click()
  await expect(card.getByRole('heading')).toHaveText('选择训练日期')
  await card.getByRole('button', { name: '确认日期' }).click()
  await expect(card.getByRole('heading')).toHaveText('确认设置，开始训练')
  await expect(page.locator('[data-tour="launcher-start"]')).toBeInViewport()
  await page.screenshot({ animations: 'disabled', path: evidencePath('guide-start.png') })
  await card.getByRole('button', { name: '公式 IDE' }).click()
  await page.getByRole('button', { name: '公式工作台', exact: true }).click()
  const studio = page.getByRole('region', { name: '公式工作台', exact: true })
  await expect(studio).toBeVisible()
  await expect(card).toContainText('新建主图')
  await page.screenshot({ animations: 'disabled', path: evidencePath('guide-ide.png') })
  await studio.getByRole('button', { name: '+ 主图', exact: true }).click()
  await expect(card).toContainText('例线:MA(C,5);')
  await page.screenshot({ animations: 'disabled', path: evidencePath('guide-editor.png') })
  const editor = studio.getByLabel('公式源码', { exact: true })
  await editor.click()
  await page.keyboard.insertText('例线:MA(C,5);')
  await expect(card.getByRole('heading')).toHaveText('校验这条公式')
  await studio.getByRole('button', { name: '校验', exact: true }).click()
  await expect(card.getByRole('heading')).toHaveText('选择预览证券')
  const search = studio.getByRole('searchbox', { name: '预览证券代码或名称' })
  await search.fill('600519')
  await studio.getByRole('list', { name: '证券候选' }).getByRole('button').first().click()
  await expect(card.getByRole('heading')).toHaveText('打开独立预览')
  await page.screenshot({ animations: 'disabled', path: evidencePath('guide-preview.png') })
  await studio.getByRole('button', { name: '打开预览' }).click()
  const preview = page.getByRole('dialog', { name: '独立预览窗口' })
  await expect(preview.locator('canvas').first()).toBeVisible()
  await expect(preview.getByRole('list', { name: '公式输出图例' })).toContainText('例线')
  await page.screenshot({ animations: 'disabled', path: evidencePath('guide-preview-chart.png') })
  await expect(card).not.toBeVisible()
  await preview.getByRole('button', { name: '关闭预览' }).click()
  await expect(card).toContainText('保存')
  await card.getByRole('button', { name: '第一章 开始训练', exact: true }).click()
  await expect(studio).toBeHidden()
  await expect(code).toHaveValue('600519')
  await card.getByRole('button', { name: '公式 IDE' }).click()
  await page.getByRole('button', { name: '公式工作台', exact: true }).click()
  await expect(editor).toHaveText('例线:MA(C,5);')
  await card.getByRole('button', { name: '结束引导' }).click()
  await expect(card).toHaveCount(0)
  await expect(studio).toBeVisible()
  expect((await state(page)).progress).toBeNull()
})

test('编辑未写完不移动焦点或遮住输入，校验有错可以改，再验证成功后不自动保存', async ({ page }) => {
  const card = await firstVisit(page)
  await card.getByRole('button', { name: '公式 IDE' }).click()
  await page.getByRole('button', { name: '公式工作台', exact: true }).click()
  const studio = page.getByRole('region', { name: '公式工作台', exact: true })
  await studio.getByRole('button', { name: '+ 主图', exact: true }).click()
  const editor = studio.getByLabel('公式源码', { exact: true })
  const before = await (await page.request.get('/api/formulas')).json()
  await editor.click()
  await page.keyboard.insertText('试线:')
  await expect(editor).toBeFocused()
  await expect(card.getByRole('heading')).toHaveText('输入一条公式')
  await page.keyboard.insertText('MA(;')
  await studio.getByRole('button', { name: '校验', exact: true }).click()
  await expect(card).toContainText('校验没通过')
  await card.getByRole('button', { name: '继续编辑' }).click()
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('例线:MA(C,5);')
  await card.getByRole('button', { name: '去校验' }).click()
  await studio.getByRole('button', { name: '校验', exact: true }).click()
  await expect(card.getByRole('heading')).toHaveText('选择预览证券')
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
  await expect(studio).toBeVisible()
  expect(await (await page.request.get('/api/formulas')).json()).toEqual(before)
})

test('随机模式选择全随机再开局，成功推进后交棒', async ({ page }) => {
  const card = await visitMode(page)
  await page.getByRole('tab', { name: '随机模式' }).click()
  await expect(card).toContainText('选择随机方式', { timeout: 3000 })
  await page.screenshot({ animations: 'disabled', path: evidencePath('guide-random.png') })
  await page.getByRole('button', { name: '全随机', exact: true }).click()
  await expect(card).toContainText('确认设置，开始训练')
  const creating = page.waitForResponse('**/api/trainings/random')
  await page.getByRole('button', { name: '开始训练', exact: true }).click()
  const guard = page.getByRole('dialog', { name: '建议先更新日线数据' })
  await expect(guard.or(page.getByTestId('random-candidate'))).toBeVisible()
  if (await guard.isVisible()) await guard.getByRole('button', { name: '仍要开始训练' }).click()
  expect((await creating).status()).toBe(201)
  await confirmRandomCandidate(page)
  await expect(page.locator('.advance-button')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.task-spotlight')).toHaveCount(0, { timeout: 3000 })
  await expect(page.getByRole('button', { name: /新手引导 3\/6/ })).toBeFocused()
  expect((await state(page)).progress.done).toEqual(['tdx-connect', 'launcher-form'])
  await page.locator('.advance-button').focus()
  const result = page.waitForResponse('**/next')
  await page.keyboard.press('Space')
  const { snapshot } = await (await result).json()
  expect(snapshot.training.random).toMatchObject({ hideStock: true, hideTime: true })
  await expect(page.locator('.training-current-date')).toContainText('剩余未推进')
  await expect(page.getByRole('button', { name: /新手引导 4\/6/ })).toBeVisible()
})

test('随机时间段下高亮真实选股输入框，选择标的后才提示开局', async ({ page }) => {
  const card = await visitMode(page)
  await page.getByRole('tab', { name: '随机模式' }).click()
  await page.getByRole('button', { name: '随机时间段 · 我选股票' }).click({timeout: 3000})
  await expect(card).toContainText('选一只股票')
  await page.getByRole('textbox', { name: '股票代码' }).fill('600519')
  await page.locator('.suggestions button').filter({ hasText: '600519' }).click()
  await expect(card).toContainText('确认设置，开始训练')
})

test('盲练隐藏时点也可通过真实推进完成提示，不要求透露日期', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('trainer.onboarding.trainingHints', 'pending')
    localStorage.setItem('trainer_companion_pet', 'watch')
  })
  const created = await page.request.post('/api/trainings', { data: {
    code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1_000_000, clock_mode: 'close_only', blind: true,
  } })
  expect(created.status()).toBe(201)
  await page.goto('/')
  await expect(page.getByRole('button', { name: /新手引导 3\/6/ })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '正在记录' })).toBeVisible()
  const before = (await (await page.request.get('/api/trainings/active')).json()).training
  const tick = page.waitForResponse('**/next')
  await page.keyboard.press('Space')
  const after = (await (await tick).json()).snapshot.training
  expect(before.currentDate).toBeNull()
  expect(after.currentDate).toBeNull()
  expect(before.blindStep).toBeTruthy()
  expect(after.blindStep).not.toBe(before.blindStep)
  const sources = (blindStep: string) => page.request.post('/api/formulas/chart-sources', { data: {
    trainingId: after.id, sources: ['值:C;'], timeframe: '1D',
    observation: { status: 'running', currentPhase: 'close', currentDate: null, blind: true, randomMode: null, blindStep },
  } })
  expect((await sources(before.blindStep)).status()).toBe(409)
  const current = await sources(after.blindStep)
  expect(current.ok()).toBe(true)
  expect(await current.json()).toMatchObject({ identity: null, dateOffsetDays: null,
    observation: { currentDate: null, currentPhase: 'close', blindStep: after.blindStep } })
  await expect(page.getByRole('button', { name: /新手引导 4\/6/ })).toBeVisible()
  await expect(page.locator('.task-spotlight')).toHaveCount(0)
})

async function guideDraft(page: Page) {
  const card = await firstVisit(page)
  await card.getByRole('button', { name: '公式 IDE' }).click()
  await page.getByRole('button', { name: '公式工作台', exact: true }).click()
  await page.getByRole('button', { name: '+ 主图', exact: true }).click()
  const editor = page.getByLabel('公式源码', { exact: true })
  await editor.click()
  await page.keyboard.insertText('保留:MA(C,7);')
  await expect(card).toContainText('校验这条公式')
  return { card, editor }
}

async function restoreGuideDraft(page: Page, action: string) {
  const { card, editor } = await guideDraft(page)
  await card.getByRole('button', { name: '第一章 开始训练' }).click()
  await card.getByRole('button', { name: action }).click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: '公式工作台', exact: true }).click()
  await expect(editor).toHaveText('保留:MA(C,7);', { timeout: 3000 })
}
test('切章后直接填表，不丢失工作台未保存草稿', async ({ page }) => restoreGuideDraft(page, '直接填表'))
test('切章后跳过引导，不丢失工作台未保存草稿', async ({ page }) => restoreGuideDraft(page, '跳过引导'))

test('在工作台设置里重看从公式章进入，退出仍保留原文', async ({ page }) => {
  const { card, editor } = await guideDraft(page)
  await card.getByRole('button', { name: '跳过引导' }).click()
  await page.getByRole('button', { name: '训练默认设置' }).click()
  await page.getByRole('button', { name: '关于与更新', exact: true }).click()
  await page.getByRole('button', { name: '新手引导', exact: true }).click()
  await expect(card.getByRole('button', { name: '公式 IDE' })).toHaveAttribute('aria-pressed', 'true', { timeout: 3000 })
  await expect(card).toContainText('校验这条公式')
  await card.getByRole('button', { name: '关闭新手引导' }).click()
  await expect(editor).toHaveText('保留:MA(C,7);')
})

async function replaySettings(page: Page) {
  await page.getByRole('button', { name: '训练默认设置' }).click()
  await page.getByRole('button', { name: '关于与更新', exact: true }).click()
  await page.getByRole('button', { name: '新手引导', exact: true }).click()
  return page.locator('.tour-card-position')
}

test('重看引导沿用既有公式的未保存修改，不引导重置为新主图', async ({ page }) => {
  const name = '重看练习'
  const created = await page.request.post('/api/formulas', { data: { name, placement: 'main', source: '参考:MA(C,6);' } })
  expect(created.status()).toBe(201)
  const { id } = await created.json()
  try {
    const first = await visitMode(page)
    await first.getByRole('button', { name: '跳过引导' }).click()
    await page.getByRole('button', { name: '公式工作台', exact: true }).click()
    await page.locator('.library-row').filter({ hasText: name }).click()
    const editor = page.getByLabel('公式源码', { exact: true })
    await editor.fill('参考:MA(C,11);')
    const card = await replaySettings(page)
    await expect(card).toContainText('校验这条公式', { timeout: 3000 })
    await expect(card.locator('h2')).toBeFocused()
    await page.getByRole('button', { name: '校验', exact: true }).click()
    await expect(card).toContainText('选择预览证券')
    await card.getByRole('button', { name: '关闭新手引导' }).click()
    await expect(editor).toHaveText('参考:MA(C,11);')
    const { formulas } = await (await page.request.get('/api/formulas')).json()
    expect(formulas.find((f: { id: number }) => f.id === id).source).toBe('参考:MA(C,6);')
  } finally { expect((await page.request.delete(`/api/formulas/${id}`)).ok()).toBe(true) }
})

async function settledGuide(page: Page, studio: boolean) {
  const first = await visitMode(page)
  await first.getByRole('button', { name: '跳过引导' }).click()
  expect((await page.request.post('/api/trainings', {
    data: { code: '600519', tier: '1M', start_date: '2026-09-01' },
  })).status()).toBe(201)
  await page.reload()
  await page.getByRole('button', { name: '提前结算', exact: true }).click()
  await page.getByRole('dialog', { name: '结束训练' }).getByRole('button', { name: '确认结算' }).click()
  await page.getByRole('dialog', { name: '训练结算' }).getByRole('button', { name: '留在当前界面' }).click()
  if (studio) {
    await page.getByRole('button', { name: '公式工作台', exact: true }).click()
    await page.getByRole('button', { name: '+ 主图', exact: true }).click()
    await page.getByLabel('公式源码', { exact: true }).fill('尾盘:MA(C,13);')
  }
  const card = await replaySettings(page)
  await expect(card).toContainText(studio ? '校验这条公式' : '行情已连接', { timeout: 4000 })
  await expect(card.locator('h2')).toBeFocused()
  await card.getByRole('button', { name: '关闭新手引导' }).click()
  if (studio) await expect(page.getByLabel('公式源码', { exact: true })).toHaveText('尾盘:MA(C,13);')
  else await expect(page.getByRole('heading', { name: '创建训练', exact: true })).toBeVisible()
  expect((await (await page.request.get('/api/trainings/active')).json()).training).toBeNull()
}
test('重看引导从结算留页回到启动页，不重新开局', async ({ page }) => settledGuide(page, false))
test('重看引导从结算留页的工作台进入公式章，草稿保留', async ({ page }) => settledGuide(page, true))

test('重看引导焦点交给标题，不被设置按钮抢回', async ({ page }) => {
  const first = await visitMode(page)
  await first.getByRole('button', { name: '跳过引导' }).click()
  const card = await replaySettings(page)
  await expect(card).toBeVisible()
  await expect(card.locator('h2')).toBeFocused({ timeout: 2000 })
})
