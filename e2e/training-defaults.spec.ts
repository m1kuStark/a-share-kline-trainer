// M5-DEFAULTS-01 e2e（control-handoff-20260928-50）：默认资金/复权完整用户行为。
// 真实隔离服务＋冻结样本（300857）。覆盖 DEFAULTS-user-flow：
// 设置→保存重开持久→创建A→A活跃录制中改默认A不变→结束→B新默认→显式覆盖C；
// 保存失败/取消/重试、键盘路径、迟到读取不覆盖已编辑字段；840/1440 深浅与 pageerror。
import { expectRejectedSettings, saveTrainingSettings, trainingSettingsSaved } from './training-flow'
import { expect, test, type Page, type Response } from '@playwright/test'

const SAMPLE = { code: '300857', startDate: '2026-04-15' }

async function resetFullDefaults(page: Page): Promise<void> {
  const response = await page.request.put('/api/settings/training', {
    data: { feesEnabled: false, tPlusOne: true, initialCash: 1_000_000, adjustMode: 'forward', commissionRate: 0.00025, minimumCommission: 5, stampDutyRate: 0.0005 },
  })
  expect(response.status()).toBe(200)
}

async function abandonActive(page: Page): Promise<void> {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post(`/api/trainings/${active.id}/abandon`)
}

async function createSampleTraining(page: Page, overrides: Record<string, unknown> = {}): Promise<number> {
  const created = await page.request.post('/api/trainings', {
    data: { code: SAMPLE.code, tier: '1M', start_date: SAMPLE.startDate, blind: false, ...overrides },
  })
  expect(created.status()).toBe(201)
  return (await created.json()).training.id
}

async function openTrainingPage(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.locator('.training-topbar .workspace-title')).toContainText(SAMPLE.code)
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存', { timeout: 15_000 })
}

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: '训练默认设置' }).click()
  await expect(page.getByRole('dialog', { name: '训练默认设置' })).toBeVisible()
}

const isDefaultsRead = (response: Response) => response.request().method() === 'GET'
  && new URL(response.url()).pathname === '/api/settings/training'

// 必须先由真实服务生成旧响应，再延迟交付给浏览器。仅挂起请求会读到 PUT 后的新值。
async function holdOldDefaults(page: Page) {
  let resume!: () => void, captured!: (data: unknown) => void
  const gate = new Promise<void>(resolve => { resume = resolve })
  const body = new Promise<unknown>(resolve => { captured = resolve })
  await page.route('**/api/settings/training', async route => {
    expect(route.request().method()).toBe('GET')
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    captured(await response.json())
    await gate
    await route.fulfill({ response })
  }, { times: 1 })
  return {
    async captured() {
      expect(await body).toMatchObject({ initialCash: 1_000_000, adjustMode: 'forward' })
    },
    async deliver() {
      const delivered = page.waitForResponse(isDefaultsRead)
      resume()
      const response = await delivered
      expect(await response.finished()).toBeNull()
      expect(await response.json()).toMatchObject({ initialCash: 1_000_000, adjustMode: 'forward' })
      // 浏览器读完响应并完成渲染后再断言，不能只等到服务端收到请求。
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    },
    resume,
  }
}

test('默认设置→持久→A(80万/raw显式)→改默认(120万/forward)A不变→B新默认→C显式覆盖', async ({ page }: { page: Page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await resetFullDefaults(page)
  await abandonActive(page)

  // 首页采用默认初值（1,000,000 / 前复权）
  await page.goto('/')
  await expect(page.getByText('创建训练').first()).toBeVisible()
  await expect(page.locator('input[type="number"]').first()).toHaveValue('1000000')

  // 设置弹层：改默认 120万 / 不复权 → 保存成功 → 重开持久
  await openSettings(page)
  const dialog = page.getByRole('dialog', { name: '训练默认设置' })
  await expect(dialog).toContainText('默认只影响新训练')
  await dialog.getByLabel('默认初始资金（元）').fill('1200000')
  await dialog.getByRole('radio', { name: '不复权' }).click()
  await saveTrainingSettings(page, () => dialog.getByRole('button', { name: '保存设置' }).click())
  await dialog.getByRole('button', { name: '关闭' }).click()
  await expect(dialog).not.toBeVisible()
  expect(await (await page.request.get('/api/settings/training')).json())
    .toMatchObject({ initialCash: 1200000, adjustMode: 'raw' })

  // A 局：显式覆盖 80万/raw（默认已是120万/raw，显式值优先）
  const idA = await createSampleTraining(page, { initial_cash: 800_000, adjust_mode: 'raw' })
  const snapshotA = await (await page.request.get(`/api/trainings/${idA}/bars?tf=1D`)).json()
  expect(snapshotA.training.initialCash).toBe(800_000)
  expect(snapshotA.training.adjustMode).toBe('raw')
  await openTrainingPage(page)
  // A 交易并保持录制
  await page.getByRole('button', { name: '100%', exact: true }).click()
  await page.getByRole('button', { name: '买入', exact: true }).click()
  await expect(page.locator('.recording-strip')).toContainText('正在记录')

  // A 活跃录制中改默认：120万/forward → A 的资金/复权/规则与录像不变
  await openSettings(page)
  await dialog.getByLabel('默认初始资金（元）').fill('1200000')
  await dialog.getByRole('radio', { name: '前复权' }).click()
  await saveTrainingSettings(page, () => dialog.getByRole('button', { name: '保存设置' }).click())
  await page.keyboard.press('Escape')
  await expect(page.locator('.recording-strip')).toContainText('正在记录')
  const afterChange = await (await page.request.get(`/api/trainings/${idA}/bars?tf=1D`)).json()
  expect(afterChange.training.initialCash).toBe(800_000)
  expect(afterChange.training.adjustMode).toBe('raw')
  expect(afterChange.training.rules).toEqual(snapshotA.training.rules)
  expect(afterChange.account.equity).toBeCloseTo(snapshotA.account.equity, 6)

  // 结束 A → B 采用新默认（120万/forward）
  await page.getByRole('button', { name: '提前结算' }).click()
  await page.getByRole('button', { name: '确认结算' }).click()
  await page.getByRole('button', { name: '完成，返回首页' }).click()
  await abandonActive(page)
  const idB = await createSampleTraining(page)
  const snapshotB = await (await page.request.get(`/api/trainings/${idB}/bars?tf=1D`)).json()
  expect(snapshotB.training.initialCash).toBe(1_200_000)
  expect(snapshotB.training.adjustMode).toBe('forward')
  await abandonActive(page)

  // C 显式覆盖：60万/raw
  const idC = await createSampleTraining(page, { initial_cash: 600_000, adjust_mode: 'raw' })
  const snapshotC = await (await page.request.get(`/api/trainings/${idC}/bars?tf=1D`)).json()
  expect(snapshotC.training.initialCash).toBe(600_000)
  expect(snapshotC.training.adjustMode).toBe('raw')
  await abandonActive(page)
  expect(errors).toEqual([])
})

test('设置保存失败反馈/取消不保存/键盘路径；迟到读取不覆盖已编辑字段；1440深/840浅', async ({ page }: { page: Page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await resetFullDefaults(page)
  await abandonActive(page)
  await page.goto('/')
  await expect(page.getByText('创建训练').first()).toBeVisible()

  // 保存失败：服务端 400 → 错误反馈、不假称保存
  await openSettings(page)
  const dialog = page.getByRole('dialog', { name: '训练默认设置' })
  await page.route('**/api/settings/training', async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'initialCash 必须是 0.01 至 1,000,000,000 之间、至多两位小数的数字' }) })
  })
  await dialog.getByLabel('默认初始资金（元）').fill('800000')
  await expectRejectedSettings(page, async () => {
    await dialog.getByRole('button', { name: '保存设置' }).click()
    await expect(dialog.getByRole('alert').filter({ hasText: 'initialCash' })).toBeVisible()
    await expect(dialog).not.toContainText('已保存')
  })
  await page.unroute('**/api/settings/training')

  // 取消：不保存；✕ 关闭（E2E-SPEC-SYNC-01 B-7：弹层无「取消」按钮）还焦点设置入口
  await dialog.getByRole('button', { name: '关闭' }).click()
  await expect(dialog).not.toBeVisible()
  expect(await (await page.request.get('/api/settings/training')).json()).toMatchObject({ initialCash: 1_000_000 })
  const focusOnTrigger = await page.evaluate(() => {
    const trigger = document.querySelector('[aria-label="训练默认设置"]')
    return !!trigger && (trigger === document.activeElement || trigger.contains(document.activeElement))
  })
  expect(focusOnTrigger).toBe(true)

  // 键盘路径：重开 → Tab 环游不出弹层 → 保存成功
  await page.getByRole('button', { name: '训练默认设置' }).click()
  await expect(dialog).toBeVisible()
  for (let index = 0; index < 12; index += 1) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]')
      return !!d && d.contains(document.activeElement)
    })).toBe(true)
  }
  while (!(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent?.includes('保存设置')))) {
    await page.keyboard.press('Tab')
  }
  await saveTrainingSettings(page, () => page.keyboard.press('Enter'))
  await page.keyboard.press('Escape')

  // 返修 F4（显式门闩，非 sleep）：挂起 GET（旧默认）期间手动改字段，释放后用户输入保留
  await abandonActive(page)
  const old = await holdOldDefaults(page)
  try {
    await page.reload()
    await expect(page.getByText('创建训练').first()).toBeVisible()
    await old.captured()
    const cashInput = page.locator('input[type="number"]').first()
    await expect(cashInput).toBeEditable()
    await cashInput.fill('666666')
    await page.getByRole('button', { name: '不复权' }).last().click()
    await old.deliver()
    await expect(cashInput).toHaveValue('666666')
    await expect(page.getByRole('button', { name: '不复权' }).last()).toHaveClass(/selected/)
  } finally { old.resume() }

  // 返修 F4 真实点击创建：保存默认→表单未手改采用→实际点击创建
  // 数据守卫 mock 为 current：真实点击创建不被"建议先更新"确认弹窗拦截
  const CURRENT_DATA_STATUS = JSON.stringify({
    state: 'unchanged', needsUpdate: false, reason: '本地日线数据与数据源一致',
    source: { kind: 'tdx', name: '通达信本地数据', available: true },
    tdx: { available: true, root: 'C:/new_tdx' },
    online: { configured: false, provider: null },
    sourceMaxDate: '2026-09-24', lastCheckedAt: '2026-09-28T01:00:00.000Z', lastResult: null, revisionWarning: null,
    freshness: { state: 'current', expectedDate: '2026-09-24', sourceMaxDate: '2026-09-24', checkedAt: '2026-09-28T01:00:00.000Z', reason: '来源最大日期 2026-09-24 已达到应收收盘日 2026-09-24。' },
    calendar: { id: 'sse-2026-annual', from: '2026-01-01', through: '2026-12-31', version: 'e2e' },
  })
  await page.route('**/api/data/status**', route => route.fulfill({ json: CURRENT_DATA_STATUS }))
  await resetFullDefaults(page)
  // data/status 的 store 状态在页面加载时已取（unknown）：reload 使 current mock 生效
  await page.reload()
  await expect(page.getByText('创建训练').first()).toBeVisible()
  await page.route('**/api/settings/training', async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    const saved = { feesEnabled: false, tPlusOne: true, initialCash: 1200000, adjustMode: 'raw' }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1, ...saved, commissionRate: 0.00025, minimumCommission: 5, stampDutyRate: 0.0005, randomCooldownSessions: 10, lotSize: 100, execution: 'same-day-raw-close', weightBasis: 'total-equity', corporateActionPolicy: 'cash-shares-v1' }) })
  })
  await openSettings(page)
  const savedDialog = page.getByRole('dialog', { name: '训练默认设置' })
  await savedDialog.getByLabel('默认初始资金（元）').fill('1200000')
  await savedDialog.getByRole('radio', { name: '不复权' }).click()
  await saveTrainingSettings(page, () => savedDialog.getByRole('button', { name: '保存设置' }).click())
  await page.keyboard.press('Escape')
  await expect(savedDialog).not.toBeVisible()
  // 真实用户路径：搜索并选择股票后再点击创建
  // journey 返修：UI-03 后搜索框为双框（代码/名称），旧单框 placeholder 不存在
  await page.getByPlaceholder('股票代码，如 600519').fill('300857')
await expect(page.locator(".suggestions button").first()).toBeVisible()
await page.locator(".suggestions button").first().click()
  await expect(page.getByText(/已选：协创数据/)).toBeVisible()
  await page.getByRole('button', { name: '开始训练' }).click()
  await expect(page.locator('.training-topbar .workspace-title')).toContainText(SAMPLE.code, { timeout: 15_000 })
  const createdViaClick = await (await page.request.get('/api/trainings/active')).json()
  expect(createdViaClick.training.initialCash).toBe(1_200_000)
  expect(createdViaClick.training.adjustMode).toBe('raw')
  await abandonActive(page)
  expect(errors).toEqual([])
})

test('返修F4 modal迟到GET：保存130万/raw成功后释放旧GET，表单不回退且已保存保持；DB为新值', async ({ page }: { page: Page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await resetFullDefaults(page)
  await abandonActive(page)
  // 先让首页完成自己的读取；只扣住随后打开的设置面板的响应。
  const [initial] = await Promise.all([page.waitForResponse(isDefaultsRead), page.goto('/')])
  expect(await initial.finished()).toBeNull()
  await expect(page.getByText('创建训练').first()).toBeVisible()
  const old = await holdOldDefaults(page)
  const dialog = page.getByRole('dialog', { name: '训练默认设置' })
  try {
    await openSettings(page)
    await expect(dialog).toBeVisible()
    await old.captured()
    await dialog.getByLabel('默认初始资金（元）').fill('1300000')
    await dialog.getByRole('radio', { name: '不复权' }).click()
    await saveTrainingSettings(page, () => dialog.getByRole('button', { name: '保存设置' }).click())
    await old.deliver()
  } finally { old.resume() }
  await expect(dialog.getByLabel('默认初始资金（元）')).toHaveValue('1300000')
  await expect(dialog.getByRole('radio', { name: '不复权' })).toBeChecked()
  await expect(trainingSettingsSaved(page)).toBeVisible()
  expect(await (await page.request.get('/api/settings/training')).json())
    .toMatchObject({ initialCash: 1_300_000, adjustMode: 'raw' })
  await abandonActive(page)
  expect(errors).toEqual([])
})

test('返修F5 设置保存使在途预览失效：加载所有权释放可重新预览；旧响应不覆盖新请求', async ({ page }: { page: Page }) => {
  test.setTimeout(150_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await resetFullDefaults(page)
  await abandonActive(page)
  await page.goto('/')
  await expect(page.getByText('创建训练').first()).toBeVisible()
  // journey 返修：UI-03 后搜索框为双框（代码/名称），旧单框 placeholder 不存在
  await page.getByPlaceholder('股票代码，如 600519').fill('300857')
await expect(page.locator(".suggestions button").first()).toBeVisible()
await page.locator(".suggestions button").first().click()
  await expect(page.getByText(/已选：协创数据/)).toBeVisible()
  // 门闩：先装路由再进自定义范围（UI-03 后预览为 400ms 防抖自动触发，无手动按钮）。
  // 第一个到达的请求＝在途旧预览：释放时以“投毒 endDate”回包——若版本守卫失守，
  // 陈旧响应会把结果写成 1999-12-31，最终断言即可抓到；第二个到达的＝失效后自动
  // 重新生成的新预览，放行真实服务端响应。
  let releasePreview!: () => void
  const previewGate = new Promise<void>(resolve => { releasePreview = resolve })
  let arrivals = 0
  let secondArrived!: () => void
  const secondArrivedPromise = new Promise<void>(resolve => { secondArrived = resolve })
  await page.route('**/api/training-ranges/preview', async route => {
    const isFirst = arrivals === 0
    arrivals += 1
    if (arrivals === 2) secondArrived()
    await previewGate
    if (isFirst) {
      const body = route.request().postDataJSON() as { range?: { startDate?: string; count?: number } }
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          version: 1, previewId: 'poisoned-stale', code: '300857', market: 'sz',
          request: { mode: 'bars', startDate: body.range?.startDate ?? '2026-04-15', count: body.range?.count ?? 60 },
          requestedStart: '2026-04-15', requestedEnd: null,
          startDate: '2026-04-15', endDate: '1999-12-31', barCount: 1,
          notes: [], sourceFingerprint: 'stale', expiresAt: '2999-01-01T00:00:00.000Z',
        }),
      })
      return
    }
    await route.continue()
  })
  await page.getByRole('button', { name: '自定义范围' }).click()
  // E2E-SPEC-SYNC-01 B-8：v1.0.3 起自定义范围＝起始日＋结束日双输入（Launcher.vue），
  // 按字段标签定位（label 无 for 关联，走结构过滤）；结束日默认今天——超出冻结样本
  // 覆盖（末根 2026-09-16）会被预览拒绝，须填入覆盖内的起止对
  const rangeField = (label: string) => page.locator('.form-field').filter({ has: page.locator('label', { hasText: label }) }).locator('input[type="date"]').first()
  await rangeField('起始日').fill('2026-04-15')
  await rangeField('结束日').fill('2026-09-15')
  // 首次（旧）预览在途：加载提示由该请求持有
  await expect(page.getByText('范围校验生成中')).toBeVisible()
  // 在途期间：设置保存使默认复权变化 → 在途预览失效并自动重新生成（F5：旧请求
  // 迟到被丢弃、不得永久占用加载所有权；新请求由新请求自己持有加载态）
  await openSettings(page)
  const dialog = page.getByRole('dialog', { name: '训练默认设置' })
  await dialog.getByRole('radio', { name: '不复权' }).click()
  await saveTrainingSettings(page, () => dialog.getByRole('button', { name: '保存设置' }).click())
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  // 失效后的自动重新预览确实发出（第二个请求到达门闩，确定性等待，不靠 sleep）
  await secondArrivedPromise
  expect(arrivals).toBeGreaterThanOrEqual(2)
  // 释放两个在途请求：投毒旧响应必须被丢弃，新响应落地
  releasePreview()
  // 范围 2026-04-15.. 在冻结样本覆盖内：新预览成功显示真实区间（非 1999 投毒值）
  await expect(page.getByText(/实际 2026-04-15 ~ /)).toBeVisible({ timeout: 8_000 })
  await expect(page.getByText(/1999-12-31/)).toHaveCount(0)
  await expect(page.getByText('范围校验生成中')).toBeHidden()
  await abandonActive(page)
  expect(errors).toEqual([])
})

/** 等待 Launcher 默认读取完成（开始训练按钮解除禁用），超时判失败。 */
async function tab_playwright_waitReady(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: '开始训练' })).toBeEnabled({ timeout: 5_000 })
}

test('840浅色与1440深色下设置弹层完整可读；录制不卸载', async ({ page }: { page: Page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await resetFullDefaults(page)
  await abandonActive(page)
  const id = await createSampleTraining(page)
  await openTrainingPage(page)
  await page.getByRole('button', { name: '100%', exact: true }).click()
  await page.getByRole('button', { name: '买入', exact: true }).click()
  await expect(page.locator('.recording-strip')).toContainText('正在记录')

  await page.setViewportSize({ width: 840, height: 900 })
  await page.getByRole('button', { name: '切换到浅色主题' }).click()
  await openSettings(page)
  await expect(page.getByRole('dialog', { name: '训练默认设置' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  await openSettings(page)
  await expect(page.getByRole('dialog', { name: '训练默认设置' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.recording-strip')).toContainText('正在记录')
  await abandonActive(page)
  expect(errors).toEqual([])
})

test('随机冷却场数默认 10，校验整数范围，允许关闭且重开后仍生效', async ({ page }) => {
  await abandonActive(page)
  await resetFullDefaults(page)
  await page.goto('/')
  await openSettings(page)
  const dialog = page.getByRole('dialog', { name: '训练默认设置' })
  const input = dialog.getByLabel('随机冷却场数', { exact: true })
  const save = dialog.getByRole('button', { name: '保存设置' })
  await expect(input).toHaveValue('10')
  for (const bad of ['-1', '0.5', '1001', '']) {
    await input.fill(bad)
    await expect(save).toBeDisabled()
    await expect(dialog.getByRole('alert').filter({ hasText: '随机冷却场数' })).toBeVisible()
  }
  for (const valid of ['0', '27', '10']) {
    await input.fill(valid)
    await saveTrainingSettings(page, () => save.click())
    expect((await (await page.request.get('/api/settings/training')).json()).randomCooldownSessions).toBe(Number(valid))
    await page.keyboard.press('Escape')
    await openSettings(page)
    await expect(input).toHaveValue(valid)
  }
})
