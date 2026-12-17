import { expect, test } from '@playwright/test'
import { evidencePath } from './runtime'
import { startTrainingFromForm } from './training-flow'
import { closeStudio, openStudio } from './support/formula-studio'

test.beforeEach(async ({ page }) => {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
})

test('M9 resume keeps ordinary settings and opens the formula library from the sidebar', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '训练默认设置' }).click()
  const dialog = page.getByRole('dialog', { name: '训练默认设置' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '默认设置', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '公式指标', exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: '偏好设置' }).click()
  await expect(dialog.getByRole('region', { name: '应用偏好' })).toBeVisible()
  await page.screenshot({ path: evidencePath('m9-resumed-settings.png') })
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  const studio = await openStudio(page)
  await expect(studio.getByRole('button', { name: /MA_BULL_MAIN/ })).toBeVisible()
  await expect(page.getByText('正在连接本地服务', { exact: false })).toBeHidden()
  await closeStudio(page)
})

test('M9 resume disables ending controls while it refreshes the chart after a trade', async ({ page }) => {
  await page.goto('/')
  await page.getByPlaceholder('股票代码，如 600519').fill('600519')
  await page.locator('.suggestions button').first().click()
  await page.locator('input[type="date"]').fill('2026-09-01')
  await startTrainingFromForm(page)

  const settle = page.getByRole('button', { name: '提前结算', exact: true })
  const abandon = page.getByRole('button', { name: '放弃训练', exact: true })
  await expect(settle).toBeEnabled()
  await expect(abandon).toBeEnabled()
  const barsPath = /\/api\/trainings\/\d+\/bars$/
  let releaseBars!: () => void
  const gate = new Promise<void>(resolve => { releaseBars = resolve })
  await page.route(url => barsPath.test(url.pathname), async route => {
    await gate
    await route.continue()
  })
  try {
    const reloading = page.waitForRequest(request => barsPath.test(new URL(request.url()).pathname))
    await page.getByRole('button', { name: '买入', exact: true }).click()
    await reloading
    await expect(page.locator('.status-message')).toContainText('买入成交')
    await expect(settle).toBeDisabled({ timeout: 3000 })
    await expect(abandon).toBeDisabled({ timeout: 3000 })
  } finally {
    releaseBars()
  }

  await expect(settle).toBeEnabled()
  await expect(abandon).toBeEnabled()
  await settle.click()
  const confirmation = page.getByRole('dialog', { name: '结束训练' })
  await expect(confirmation).toBeVisible()
  await expect(confirmation.getByRole('checkbox', { name: '保留到本机训练历史' })).toBeChecked()
})
