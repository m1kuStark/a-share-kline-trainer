import { confirmRandomCandidate } from './training-flow'
// 涨停起点（2026-11-28 用户拍板）：随机模式的可选条件，不新增独立模式。
// 覆盖：勾选后只替换起点，训练周期仍可选；创建载荷带 limitUpStart 与用户选择的
// window_months；训练页常驻「涨停起点」徽标、元信息保留标签；取消勾选恢复起始日。
import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

const CODE_INPUT = '股票代码，如 600519'
const STOCK_CODE = '300857'

const CURRENT_DATA_STATUS = {
  state: 'unchanged', needsUpdate: false, reason: '本地数据与数据源一致',
  source: { kind: 'tdx', name: '通达信本地数据', available: true },
  tdx: { available: true, root: 'C:/new_tdx' },
  online: { configured: false, provider: null },
  sourceMaxDate: '2026-09-24', lastCheckedAt: '2026-09-25T01:00:00.000Z', lastResult: null, revisionWarning: null,
  freshness: { state: 'current', expectedDate: '2026-09-24', sourceMaxDate: '2026-09-24', checkedAt: '2026-09-25T01:00:00.000Z', reason: '来源最大日期 2026-09-24 已达到应收收盘日 2026-09-24。' },
  calendar: { id: 'sse-2026-annual', from: '2026-01-01', through: '2026-12-31', version: 'e2e' },
}

async function openLauncher(page: Page): Promise<void> {
  const active = await (await page.request.get('/api/trainings/active')).json() as { training?: { id: number } | null }
  if (active.training) await page.request.post(`/api/trainings/${active.training.id}/abandon`)
  await page.route('**/api/data/status**', route => route.fulfill({ json: CURRENT_DATA_STATUS }))
  await page.goto('/')
  await expect(page.getByText(/数据已最新/)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('创建训练').first()).toBeVisible()
}

test('limit-up start keeps the period controls and uses the selected window', async ({ page }) => {
  test.setTimeout(120_000)
  await openLauncher(page)
  await page.getByRole('tab', { name: '随机模式' }).click()
  await expect(page.getByText('训练周期', { exact: true })).toBeVisible()
  await expect(page.getByText('起始日', { exact: true })).toBeVisible()

  // 勾选涨停起点：只隐藏起始日，训练周期仍在（不再固定 20 根）；自定义范围档不适用。
  const startCheckbox = page.getByLabel('涨停起点（从涨停日收盘开始）')
  await startCheckbox.check()
  const checkboxBox = await startCheckbox.boundingBox()
  expect(Math.round(checkboxBox?.width ?? 0)).toBe(16)
  expect(Math.round(checkboxBox?.height ?? 0)).toBe(16)
  await expect(page.getByText('训练周期', { exact: true })).toBeVisible()
  await expect(page.getByText('起始日', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '自定义范围', exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: '随机时间段 · 我选股票' }).click()
  await expect(page.getByPlaceholder(CODE_INPUT)).toBeVisible()
  await page.getByRole('button', { name: '6个月', exact: true }).click()
  await page.screenshot({ path: evidencePath('limit-up-start-panel.png') })

  // 真实目录检索选股（page.request 不经过 route mock）。
  await page.getByPlaceholder(CODE_INPUT).fill(STOCK_CODE)
  const suggestion = page.locator('.suggestions button').filter({ hasText: STOCK_CODE }).first()
  await expect(suggestion).toBeVisible({ timeout: 15_000 })
  await suggestion.click()
  await expect(page.getByText(/已选：/)).toBeVisible()

  const creation = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/trainings/random'))
  await page.getByRole('button', { name: '开始训练' }).click()
  const creationResponse = await creation
  expect(creationResponse.status()).toBe(201)
  expect((await creationResponse.json()).training.random.dimension).toBe('random_time')
  await expect(page.getByTestId('random-candidate')).toHaveCount(0)
  const body = creationResponse.request().postDataJSON() as Record<string, unknown>
  expect(body).toMatchObject({ dimension: 'random_time', code: STOCK_CODE, limitUpStart: true, window_months: 6 })
  expect(body).not.toHaveProperty('window_bars')
  expect(body).not.toHaveProperty('start_date')
  expect(body).not.toHaveProperty('end_date')

  await expect(page.locator('.training-topbar')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.random-mode-badge').filter({ hasText: '涨停起点' })).toBeVisible()
  const active = (await (await page.request.get('/api/trainings/active')).json()).training as {
    limitUpStart?: boolean
    range?: { barCount: number; mode?: string }
  }
  expect(active.limitUpStart).toBe(true)
  expect(active.range?.barCount).toBeGreaterThan(20)
  await page.screenshot({ path: evidencePath('limit-up-start-training.png') })
})

test('unchecking restores the start date and keeps the period controls', async ({ page }) => {
  await openLauncher(page)
  await page.getByRole('tab', { name: '随机模式' }).click()
  await expect(page.getByText('训练周期', { exact: true })).toBeVisible()
  await expect(page.getByText('起始日', { exact: true })).toBeVisible()
  await page.getByLabel('涨停起点（从涨停日收盘开始）').check()
  await expect(page.getByText('训练周期', { exact: true })).toBeVisible()
  await expect(page.getByText('起始日', { exact: true })).toHaveCount(0)
  await page.getByLabel('涨停起点（从涨停日收盘开始）').uncheck()
  await expect(page.getByText('训练周期', { exact: true })).toBeVisible()
  await expect(page.getByText('起始日', { exact: true })).toBeVisible()
})

test('服务器选股的涨停起点先确认，预览不含涨停日', async ({ page }) => {
  await openLauncher(page)
  await page.getByRole('tab', { name: '随机模式' }).click()
  await page.getByLabel('涨停起点（从涨停日收盘开始）').check()
  const draft = page.waitForResponse('**/api/trainings/random')
  const preview = page.waitForResponse('**/api/trainings/random/*/bars')
  await page.getByRole('button', { name: '开始训练', exact: true }).click()
  const { pending } = await (await draft).json()
  expect(pending).toMatchObject({ limitUpStart: true, tierLabel: '3个月' })
  await expect(page.getByTestId('random-candidate')).toContainText('涨停起点')
  const { bars } = await (await preview).json()
  expect(bars.length).toBeGreaterThanOrEqual(200)
  expect(bars.at(-1).date < pending.startDate).toBe(true)
  await confirmRandomCandidate(page)
  await expect(page.locator('.random-mode-badge').filter({ hasText: '涨停起点' })).toBeVisible()
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  expect(training).toMatchObject({ code: null, startDate: pending.startDate, limitUpStart: true })
})
