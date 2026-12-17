import { expect, test, type Locator, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

async function readable(dialog: Locator) {
  await expect(dialog).toBeVisible()
  expect(await dialog.evaluate(el => {
    const rect = el.getBoundingClientRect()
    return rect.left >= 0 && rect.top >= 0 && rect.bottom <= innerHeight + 1 && rect.right <= innerWidth + 1
      && el.scrollWidth <= el.clientWidth + 1 && Array.from(el.querySelectorAll('li, p')).every(row => row.scrollWidth <= row.clientWidth + 1)
  })).toBe(true)
}

async function openDesktop(page: Page, seen: '1.3.9' | null) {
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  // v1.3.9 had no read marker. Seed the additional case only, never the real upgrade path.
  await page.addInitScript(seed => {
    Object.assign(window, { desktopUpdates: { channel: () => ({ kind: 'packaged' }), onUpdateEvent: () => () => {} } })
    if (seed && !localStorage.getItem('trainer.whatsNew.seenVersion')) localStorage.setItem('trainer.whatsNew.seenVersion', seed)
    localStorage.setItem('trainer_theme', 'light')
  }, seen)
  await page.route('**/api/health', async route => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: { ...await res.json(), currentVersion: '1.4.0' } })
  })
  await page.goto('/')
  return errors
}

test('从无已读键的 v1.3.9 升级只提示本版，关闭后仍能查看完整历史', async ({ page }) => {
  const errors = await openDesktop(page, null)
  const auto = page.getByRole('dialog', { name: '已更新到 v1.4.0' })
  await readable(auto)
  const readMarker = () => page.evaluate(() => localStorage.getItem('trainer.whatsNew.seenVersion'))
  expect(await readMarker()).toBeNull()
  await expect(auto.locator('summary strong')).toHaveText(['v1.4.0'])
  await expect(auto.locator('li')).toHaveCount(4)
  await expect(auto).toContainText('更新日志')
  await page.screenshot({ path: evidencePath('notes-first.png'), animations: 'disabled' })
  await auto.getByRole('button', { name: '知道了' }).click()
  expect(await readMarker()).toBe('1.4.0')
  await page.reload()
  await expect(page.getByRole('button', { name: '开始训练', exact: true })).toBeEnabled()
  await expect(page.locator('.product-version')).toContainText('1.4.0')
  await expect(auto).toHaveCount(0)
  await page.getByRole('button', { name: '关于与更新：检查并安装新版本', exact: true }).click()
  await page.getByRole('button', { name: '更新日志', exact: true }).click()
  const history = page.getByRole('dialog', { name: '更新日志' })
  await readable(history)
  await expect(history.locator('summary strong')).toHaveText(['v1.4.0', 'v1.3.9'])
  expect(errors).toEqual([])
})

test('升级后只自动展示新版本一次，关于页能重看两版和本地使用说明', async ({ page }) => {
  const errors = await openDesktop(page, '1.3.9')
  const auto = page.getByRole('dialog', { name: '已更新到 v1.4.0' })
  await readable(auto)
  await expect(auto.locator('summary strong')).toHaveText(['v1.4.0'])
  await expect(auto.locator('li')).toHaveCount(4)
  const items = await auto.locator('li').allTextContents()
  for (const word of ['公式 IDE', '预览', '缺口', '新手引导', '邮件']) expect(items.join(' ')).toContain(word)
  await expect(auto.locator('summary')).toContainText('说明更新于')
  await expect(page.locator('body')).not.toHaveClass(/\bdark\b/)
  await page.screenshot({ path: evidencePath('notes-auto.png'), animations: 'disabled' })
  await auto.getByRole('button', { name: '知道了' }).click()
  expect(await page.evaluate(() => localStorage.getItem('trainer.whatsNew.seenVersion'))).toBe('1.4.0')
  await page.reload()
  await expect(page.locator('.product-version')).toContainText('1.4.0')
  await expect(page.getByRole('button', { name: '开始训练', exact: true })).toBeEnabled()
  await expect(auto).toHaveCount(0)
  await page.locator('.theme-toggle').click()
  await expect(page.locator('body')).toHaveClass(/\bdark\b/)
  await page.setViewportSize({ width: 1024, height: 680 })
  await page.getByRole('button', { name: '训练默认设置', exact: true }).click()
  await page.getByRole('button', { name: '关于与更新', exact: true }).click()
  await page.getByRole('button', { name: '更新日志', exact: true }).click()
  const history = page.getByRole('dialog', { name: '更新日志' })
  await readable(history)
  await expect(history.locator('summary strong')).toHaveText(['v1.4.0', 'v1.3.9'])
  expect(await history.locator('details').first().locator('li').allTextContents()).toEqual(items)
  await page.screenshot({ path: evidencePath('notes-history.png'), animations: 'disabled' })
  await history.getByRole('button', { name: '知道了' }).click()
  await page.getByRole('button', { name: '使用说明', exact: true }).click()
  const help = page.getByRole('dialog', { name: '使用说明' })
  await readable(help)
  for (const word of ['训练中不能', '公式 IDE', '保存并复制', '邮件']) await expect(help).toContainText(word)
  await page.screenshot({ path: evidencePath('notes-help.png'), animations: 'disabled' })
  await help.getByRole('button', { name: '知道了' }).click()
  await expect(help).toHaveCount(0)
  expect(errors).toEqual([])
})
