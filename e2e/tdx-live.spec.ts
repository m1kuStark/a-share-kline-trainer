import { expect, test, type Page } from '@playwright/test'

async function disconnected(page: Page) {
  // 共享旅程可能刚创建过训练。本场景模拟未开局首次连接，不结算上一条用例的训练。
  await page.route('**/api/trainings/active', route => route.fulfill({ json: { training: null } }))
  let active = false, refreshes = 0, restarts = 0
  await page.route('**/api/data/status', route => route.fulfill({ json: {
    state: 'idle', tdx: { available: active }, online: { configured: false }, lastResult: null,
    freshness: { state: active ? 'stale' : 'unknown' }, sourceMaxDate: active ? '2026-01-06' : null,
  } }))
  await page.route('**/api/setup/inspect', route => route.fulfill({ json: {
    check: { root: route.request().postDataJSON().root, recognized: true, readable: true, problems: [] },
  } }))
  await page.route('**/api/setup/save-choice', route => {
    active = true
    return route.fulfill({ json: { saved: true, applied: true, apply: { available: false } } })
  })
  await page.route('**/api/setup/apply', route => { restarts++; return route.abort() })
  await page.route('**/api/data/refresh', route => {
    refreshes++
    return route.fulfill({ json: { state: 'running', joined: false, taskId: 'job' } })
  })
  await page.goto('/')
  await page.locator('.data-update-btn.unavailable').click()
  const dialog = page.getByRole('dialog', { name: '连接通达信', exact: true })
  const field = dialog.getByLabel('通达信安装根目录')
  const check = dialog.getByRole('button', { name: '检查路径' })
  const save = dialog.getByRole('button', { name: '保存并连接' })
  await field.fill('D:\\行情 A')
  await check.click()
  await expect(save).toBeEnabled()
  return { check, field, save, calls: () => ({ restarts, refreshes }) }
}

test('变更路径必须重新检查，已应用的目录直接刷新日线', async ({ page }) => {
  const { check, field, save, calls } = await disconnected(page)
  await field.fill('D:\\行情 B')
  await expect(save).toBeDisabled()
  await check.click()
  await save.click()
  await expect(page.locator('.setup-connection-note')).toContainText('已切换到新的通达信目录')
  await expect(page.locator('.data-status-note')).toContainText('2026-01-06')
  expect(calls()).toEqual({ restarts: 0, refreshes: 1 })
  await page.getByRole('button', { name: '更新日线', exact: true }).click()
  await expect.poll(calls).toEqual({ restarts: 0, refreshes: 2 })
})

test('首次连接不沿用断开状态，也不调用受控重启', async ({ page }) => {
  const { save, calls } = await disconnected(page)
  await save.click()
  await expect(page.locator('.data-status-note')).toContainText('2026-01-06')
  expect(calls()).toEqual({ restarts: 0, refreshes: 1 })
})

test('设置页等目录选择器时不能重复打开或保存旧值，编辑后撤销旧校验', async ({ page }) => {
  let release!: () => void
  const done = new Promise<void>(resolve => { release = resolve })
  let calls = 0
  await page.route('**/api/setup/select-directory', async route => {
    calls++
    await done
    await route.fulfill({ json: { status: 'cancelled' } })
  })
  await page.route('**/api/settings/tdx-path/validate', route => route.fulfill({ json: {
    check: { root: route.request().postDataJSON().root, recognized: true, readable: true, dailyFileCount: 3, problems: [] },
  } }))
  await page.goto('/')
  await page.getByRole('button', { name: '训练默认设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '训练默认设置', exact: true })
  await settings.getByRole('button', { name: '数据目录', exact: true }).click()
  const field = settings.getByLabel('通达信安装根目录', { exact: true })
  const save = settings.getByRole('button', { name: '保存数据目录', exact: true })
  const actions = settings.locator('.settings-actions').filter({ hasText: '保存数据目录' })
  await field.fill('D:\\行情 A')
  await expect(save).toBeEnabled()
  await actions.getByRole('button', { name: '选择文件夹…' }).click()
  try {
    await expect(actions.getByRole('button', { name: '已打开选择器…' })).toBeDisabled()
    await expect(save).toBeDisabled()
    await expect(field).toBeDisabled()
    await expect.poll(() => calls).toBe(1)
  } finally { release() }
  await expect(save).toBeEnabled()
  await expect(field).toHaveValue('D:\\行情 A')
  await actions.getByRole('button', { name: '检查此路径' }).click()
  await expect(settings.locator('.settings-tdx-check')).toContainText('该目录可用')
  await field.fill('D:\\行情 B')
  await expect(settings.locator('.settings-tdx-check')).toHaveCount(0)
})

test('手动更新重读已选股票的末日，不覆盖用户手填日期', async ({ page }) => {
  let updates = 0, searches = 0
  await page.route('**/api/trainings/active', route => route.fulfill({ json: { training: null } }))
  await page.route('**/api/data/status', route => route.fulfill({ json: {
    state: updates ? 'updated' : 'idle', tdx: { available: true }, online: { configured: false },
    lastResult: updates ? { outcome: 'updated', message: '更新完成' } : null,
    freshness: { state: 'stale' }, sourceMaxDate: '2026-11-20',
  } }))
  await page.route('**/api/data/refresh', route => {
    updates++
    return route.fulfill({ json: { state: 'running', joined: false, taskId: String(updates) } })
  })
  await page.route('**/api/stocks?**', route => {
    searches++
    return route.fulfill({ json: { total: 1, items: [{ code: '600001', name: '测试', market: 'sh', bars: 100 + updates, lastDate: `2026-11-${10 + updates}` }] } })
  })
  await page.goto('/')
  await page.getByRole('textbox', { name: '股票代码' }).fill('600001')
  await page.locator('.suggestions button').filter({ hasText: '600001' }).click()
  const date = page.locator('[data-guide="dates"] input[type=date]').first()
  await expect(date).toHaveValue('2026-08-10')
  const refresh = page.getByRole('button', { name: '更新日线', exact: true })
  await refresh.click()
  await expect(date).toHaveValue('2026-08-11')
  await date.fill('2025-01-06')
  await refresh.click()
  await expect.poll(() => searches).toBe(3)
  await expect(date).toHaveValue('2025-01-06')
  await expect(page.locator('.suggestions button')).toHaveCount(0)
})

test('重读股票时不能按旧日期开局，失败必须先重新选股', async ({ page }) => {
  let release!: () => void, requests = 0, attempts = 0, updated = false
  const deferred = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/trainings/active', route => route.fulfill({ json: { training: null } }))
  await page.route('**/api/trainings', route => { attempts++; return route.abort() })
  await page.route('**/api/data/status', route => route.fulfill({ json: {
    state: updated ? 'updated' : 'idle', tdx: { available: true }, online: { configured: false },
    lastResult: updated ? { outcome: 'updated', message: '更新完成' } : null,
    freshness: { state: updated ? 'current' : 'stale' }, sourceMaxDate: '2026-11-20',
  } }))
  await page.route('**/api/data/refresh', route => {
    updated = true
    return route.fulfill({ json: { state: 'running', joined: false, taskId: 'batch' } })
  })
  await page.route('**/api/stocks?**', async route => {
    if (++requests === 2) { await deferred; return route.abort() }
    await route.fulfill({ json: { total: 1, items: [{ code: '600001', name: '测试', market: 'sh', bars: 100, lastDate: updated ? '2026-11-20' : '2026-11-10' }] } })
  })
  await page.goto('/')
  const code = page.getByRole('textbox', { name: '股票代码' })
  const choice = page.locator('.suggestions button').filter({ hasText: '600001' })
  const start = page.getByRole('button', { name: '开始训练', exact: true })
  await code.fill('600001')
  await choice.click()
  await expect(start).toBeEnabled()
  await page.getByRole('button', { name: '更新日线', exact: true }).click()
  try {
    await expect.poll(() => requests).toBe(2)
    await expect(start).toBeDisabled({ timeout: 3000 })
  } finally { release() }
  await expect(page.getByText('未能重读所选股票的最新日期，请重新选择。')).toBeVisible()
  await start.click()
  await expect(page.getByText('请先在搜索结果中点击选择一只股票')).toBeVisible()
  expect(attempts).toBe(0)
  await code.fill('600')
  await choice.click()
  await expect(page.locator('[data-guide="dates"] input[type=date]').first()).toHaveValue('2026-08-20')
  await expect(start).toBeEnabled()
})
