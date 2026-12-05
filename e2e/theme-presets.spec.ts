import { expect, test } from '@playwright/test'
import { evidencePath } from './runtime'

test.use({ actionTimeout: 15_000 })

test('LOCAL-THEME-PRESETS settings apply, survive reload, and restore classic themes', async ({ page }) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const active = await (await page.request.get('/api/trainings/active')).json()
  if (active.training) await page.request.post(`/api/trainings/${active.training.id}/abandon`)
  const created = await page.request.post('/api/trainings', { timeout: 120_000, data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000 } })
  expect(created.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 120_000 })
  const frame = page.locator('.chart-frame')
  const initialDate = await page.locator('.training-current-date').textContent()
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [name, background] of [['柔和深色', 'rgb(25, 31, 36)'], ['经典浅色', 'rgb(255, 255, 255)'], ['经典深色', 'rgb(0, 0, 0)']] as const) {
      await page.getByRole('button', { name: '训练默认设置', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '训练默认设置', exact: true })
      await dialog.getByRole('button', { name: '主题设置', exact: true }).click()
      await dialog.getByRole('radio', { name, exact: true }).check()
      await expect(dialog.getByRole('radio', { name, exact: true })).toBeChecked()
      expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
      await page.screenshot({ path: evidencePath(`theme-settings-${width}-${name}.png`) })
      await dialog.getByRole('button', { name: '关闭', exact: true }).click()
      await expect(page.locator('.chart-panel')).toHaveCSS('background-color', background)
      if (name === '柔和深色') await expect(page.locator('.chart-quote [data-field="涨幅"] b')).toHaveCSS('color', 'rgb(126, 159, 196)')
      if (name === '经典浅色') await expect(page.locator('.chart-quote [data-field="涨幅"] b')).toHaveCSS('color', 'rgb(39, 142, 121)')
      await expect(page.locator('.training-current-date')).toHaveText(initialDate!)
      await page.screenshot({ path: evidencePath(`theme-chart-${width}-${name}.png`) })
      expect(await frame.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
    }
  }
  await page.getByRole('button', { name: '训练默认设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '训练默认设置', exact: true })
  await settings.getByRole('button', { name: '主题设置', exact: true }).click()
  await settings.getByRole('radio', { name: '柔和深色', exact: true }).check()
  await settings.getByRole('button', { name: '关闭', exact: true }).click()
  await page.reload()
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 120_000 })
  await expect(page.locator('.chart-host')).toHaveCSS('background-color', 'rgb(25, 31, 36)')
  await expect(page.locator('body')).toHaveClass(/chart-comfort/)
  await page.getByRole('button', { name: '训练默认设置', exact: true }).click()
  await settings.getByRole('button', { name: '主题设置', exact: true }).click()
  await expect(settings.getByRole('radio', { name: '柔和深色', exact: true })).toBeChecked()
  expect(errors).toEqual([])
})
