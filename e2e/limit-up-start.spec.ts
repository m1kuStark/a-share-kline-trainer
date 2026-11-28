// 涨停起点（2026-11-28 用户拍板）：随机模式的可选条件，不新增独立模式。
// 覆盖：勾选后周期档/起始日退场；创建载荷只带 limitUpStart 与维度必需字段；
// 创建后固定 20 根窗口、训练页常驻「涨停起点」徽标、元信息保留标签。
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

test('limit-up start hides the period controls and creates a fixed 20-bar window', async ({ page }) => {
  test.setTimeout(120_000)
  await openLauncher(page)
  await page.getByRole('tab', { name: '随机模式' }).click()
  await page.getByRole('button', { name: '随机时间段 · 我选股票' }).click()
  await expect(page.getByPlaceholder(CODE_INPUT)).toBeVisible()

  // 默认随机面板有周期档；勾选涨停起点后周期与自定义根数退场。
  await expect(page.getByText('训练周期', { exact: true })).toBeVisible()
  const startCheckbox = page.getByLabel('涨停起点（从涨停次日收盘开始）')
  await startCheckbox.check()
  const checkboxBox = await startCheckbox.boundingBox()
  expect(Math.round(checkboxBox?.width ?? 0)).toBe(16)
  expect(Math.round(checkboxBox?.height ?? 0)).toBe(16)
  await expect(page.getByText('训练周期', { exact: true })).toHaveCount(0)
  await expect(page.getByText('训练窗口长度（交易日）', { exact: true })).toHaveCount(0)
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
  const body = creationResponse.request().postDataJSON() as Record<string, unknown>
  expect(body).toMatchObject({ dimension: 'random_time', code: STOCK_CODE, limitUpStart: true })
  expect(body).not.toHaveProperty('window_months')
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
  expect(active.range?.barCount).toBe(20)
  await page.screenshot({ path: evidencePath('limit-up-start-training.png') })
})

test('unchecking restores the random period controls', async ({ page }) => {
  await openLauncher(page)
  await page.getByRole('tab', { name: '随机模式' }).click()
  await expect(page.getByText('训练周期', { exact: true })).toBeVisible()
  await expect(page.getByText('起始日', { exact: true })).toBeVisible()
  await page.getByLabel('涨停起点（从涨停次日收盘开始）').check()
  await expect(page.getByText('训练周期', { exact: true })).toHaveCount(0)
  await expect(page.getByText('起始日', { exact: true })).toHaveCount(0)
  await page.getByLabel('涨停起点（从涨停次日收盘开始）').uncheck()
  await expect(page.getByText('训练周期', { exact: true })).toBeVisible()
  await expect(page.getByText('起始日', { exact: true })).toBeVisible()
})
