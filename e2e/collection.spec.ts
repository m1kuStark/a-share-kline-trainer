import { test, expect, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function create(page: Page, code: string, start: string) {
  const created = await page.request.post('/api/trainings', { data: { code, tier: '1M', start_date: start } })
  expect(created.status()).toBe(201)
  const id = (await created.json()).training.id as number
  expect((await page.request.post('/api/trainings/' + id + '/trade', { data: { side: 'buy', shares: 100 } })).ok()).toBe(true)
  expect((await page.request.post('/api/trainings/' + id + '/next')).ok()).toBe(true)
  expect((await page.request.post('/api/trainings/' + id + '/settle')).ok()).toBe(true)
  return id
}

test('收藏将历史拖入和点选加入分组，刷新可回顾，移出与删组不删原局', async ({ page }) => {
  test.setTimeout(100_000)
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post('/api/trainings/' + active.id + '/abandon')).ok()).toBe(true)
  const one = await create(page, '300857', '2026-09-01')
  const two = await create(page, '600519', '2026-09-01')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('.submit-button')).toBeVisible()
  await expect(btn(page, '历史训练')).toHaveCount(0)
  await btn(page, '收藏').click({ timeout: 5000 })
  const rail = page.getByRole('complementary', { name: '历史训练' })
  const row = (id: number) => rail.locator('[data-training-id="' + id + '"]')
  const folder = (name: string) => page.locator('.collection-folder').filter({ hasText: name })
  for (const name of ['量价配合', '需要复盘', '周线练习']) {
    await btn(page, '新建分组').click()
    await page.getByLabel('分组名称').fill(name)
    await btn(page, '保存分组').click()
    await expect(folder(name)).toContainText('0 局')
  }
  await row(one).dragTo(folder('量价配合'))
  await expect(folder('量价配合')).toContainText('1 局')
  await row(two).getByRole('button', {name:'添加到分组'}).click()
  await page.getByRole('dialog').getByRole('button', { name: /量价配合/ }).click()
  await expect(folder('量价配合')).toContainText('2 局')
  await row(two).dragTo(folder('需要复盘'))
  await expect(folder('需要复盘')).toContainText('1 局')
  let releaseEnv!: () => void
  const gate = new Promise<void>(resolve => { releaseEnv = resolve })
  const env = page.waitForRequest('**/api/env')
  await page.route('**/api/env', async route => { await gate; await route.continue() }, { times: 1 })
  await page.reload()
  await btn(page, '收藏').click()
  await btn(page, '打开分组 量价配合').click()
  await env
  const member = page.locator('.collection-member')
  await expect(member).toHaveCount(2)
  // Delay the namespace past the old three-second retry window. History
  // remains readable, but recording availability must not be guessed.
  await page.waitForTimeout(3400)
  const status = page.locator('.collection-desk')
  try {
    await expect(status).not.toContainText('尚未完成安装隔离初始化', { timeout: 600 })
    await expect(status.getByRole('status').filter({hasText:'正在关联录像'})).toBeVisible()
  }
  finally { releaseEnv() }
  await expect(status.getByRole('status').filter({hasText:'正在关联录像'})).toHaveCount(0)
  await member.filter({hasText:'600519'}).getByRole('button', { name:/成绩单/ }).click()
  await expect(page.getByRole('dialog', { name: '成绩单', exact:true })).toContainText('600519')
  await btn(page, '关闭成绩单').click()
  await rail.getByRole('searchbox').fill('300857')
  await expect(row(one)).toBeVisible()
  await expect(row(two)).toHaveCount(0)
  await rail.getByRole('searchbox').clear()
  await expect(row(two)).toBeVisible()
  for (const [width, height, mode] of [[1440,900,'dark'],[1024,680,'light'],[840,760,'light']] as const) {
    await page.setViewportSize({ width, height })
    const toggle = btn(page, mode === 'dark' ? '切换到深色主题' : '切换到浅色主题')
    if (await toggle.count()) await toggle.click()
    await expect(member.first()).toBeInViewport()
    for (const selector of ['.history-page', '.collection-desk', '.collection-rail']) {
      await expect.poll(() => page.locator(selector).evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
    }
    await page.screenshot({ path: evidencePath('collection-' + width + '.png') })
  }
  await member.filter({hasText:'600519'}).getByRole('button', {name:'移出分组'}).click()
  await expect(member).toHaveCount(1)
  await expect(folder('需要复盘')).toContainText('1 局')
  await btn(page, '重命名分组').click()
  await page.getByLabel('分组名称').fill('量价复盘')
  await btn(page, '保存分组').click()
  await expect(folder('量价复盘')).toContainText('1 局')
  await btn(page, '删除分组').click()
  await page.getByRole('alertdialog').getByRole('button',{name:'删除分组'}).click()
  await expect(folder('量价复盘')).toHaveCount(0)
  await expect(row(one)).toBeVisible()
  await expect(row(two)).toBeVisible()
  await btn(page, '历史明细').click()
  for (const id of [one,two]) await expect(page.locator('.history-row[data-training-id="' + id + '"]')).toBeVisible()
  expect(errors).toEqual([])
})

test('分组守卫拒绝后迟到的历史响应不得重开旧局', async ({ page }) => {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post('/api/trainings/' + active.id + '/abandon')
  await create(page, '300857', '2026-04-15')
  await page.goto('/')
  await expect(page.locator('.submit-button')).toBeVisible()
  // Freeze the actual successful history response after transport. Unlike a
  // stalled route this survives auto-removal of a different Playwright route.
  await page.evaluate(() => {
    const original = window.fetch.bind(window)
    let held!: () => void, release!: () => void
    const arrived = new Promise<void>(resolve => { held = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    Object.assign(window, { resumeHistory: release })
    let first = true
    window.fetch = async (...args) => {
      const url = new URL(args[0] instanceof Request ? args[0].url : String(args[0]), location.href)
      if (first && url.pathname === '/api/trainings/collections') {
        first = false
        await arrived
        return Response.json({error:'已有活动局',code:'HISTORY_ACTIVE_TRAINING'}, {status:409})
      }
      const response = await original(...args)
      if (url.pathname === '/api/trainings/history' && url.searchParams.get('limit') === '20') {
        if (response.status !== 200) throw new Error('expected successful original history')
        held()
        await gate
      }
      return response
    }
  })
  await btn(page, '收藏').click()
  await expect(page.locator('.history-guard')).toBeVisible({timeout:5000})
  await btn(page, '历史明细').click()
  await page.evaluate(() => (window as any).resumeHistory())
  await page.waitForTimeout(300)
  await expect(page.locator('.history-guard')).toBeVisible({timeout:1000})
  await expect(page.locator('.history-row')).toHaveCount(0)
})
