import { petLines } from '../web/src/companion/voice'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

// 新用户不继承其他旅程的「已领养」状态，真实经历选择、重载及设置。
test.use({ storageState: { cookies: [], origins: [] } })
const picker = (page: Page) => page.getByRole('dialog', { name: '想和谁一起练盘？' })
const cat = (page: Page) => page.locator('.rail-tip-button')
const mail = (page: Page) => page.getByRole('button', { name: '问题反馈与支持作者' })
const errors = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page }) => {
  const list: string[] = []
  errors.set(page, list)
  page.on('pageerror', e => list.push(e.message))
  const active = await (await page.request.get('/api/trainings/active')).json()
  if (active.training) expect((await page.request.post(`/api/trainings/${active.training.id}/abandon`)).ok()).toBe(true)
})
test.afterEach(({ page }) => expect(errors.get(page)).toEqual([]))

async function settings(page: Page) {
  await page.getByRole('button', { name: '训练默认设置' }).click()
  await page.getByRole('button', { name: '陪伴', exact: true }).click()
  return page.getByRole('region', { name: '陪伴', exact: true })
}
async function closeSettings(page: Page) {
  await page.getByRole('button', { name: '关闭', exact: true }).click()
}
async function start(page: Page) {
  const response = await page.request.post('/api/trainings', { data: {
    code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000, clock_mode: 'close_only', blind: false,
  } })
  expect(response.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-02')
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
}
// 读同一局部坐标经两层矩阵投影后的差，能抓到探探旋转后仍按水平坐标移瞳的错误。
async function gaze(area: Locator) {
  return area.locator('.gaze').first().evaluate(node => {
    const eye = node as SVGGraphicsElement, socket = node.parentElement as unknown as SVGGraphicsElement
    const a = new DOMPoint().matrixTransform(eye.getScreenCTM()!)
    const b = new DOMPoint().matrixTransform(socket.getScreenCTM()!)
    return { x: a.x - b.x, y: a.y - b.y }
  })
}

test('首次见面三猫同时在场，键盘选中并记住，再次启动不弹', async ({ page }) => {
  await page.route('**/api/trainings/history?limit=1', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), total: 0 } })
  })
  await page.goto('/')
  const dialog = picker(page)
  await expect(dialog).toBeVisible({ timeout: 6_000 })
  await expect(page.locator('.tour-card-position,.tip-bubble')).toHaveCount(0)
  await expect(dialog.getByRole('radio')).toHaveCount(3)
  await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '一起练盘' })).toBeDisabled()
  const shapes = await dialog.locator('.cranium').evaluateAll(heads => heads.map(head => head.querySelector('path')?.getAttribute('d')))
  expect(shapes.every(Boolean)).toBe(true)
  expect(new Set(shapes).size).toBe(3)
  await page.mouse.move(6, 10)
  for (const card of await dialog.locator('.pet-card').all()) await expect.poll(async () => (await gaze(card)).x).toBeLessThan(-1)
  await page.mouse.move(1420, 880)
  for (const card of await dialog.locator('.pet-card').all()) await expect.poll(async () => (await gaze(card)).x).toBeGreaterThan(1)
  await page.waitForTimeout(420) // 半拍转眼的过渡结束后留图
  await page.screenshot({ path: evidencePath('pets-first.png') })
  await dialog.getByRole('radio', { name: '盯盯' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(dialog.getByRole('radio', { name: '半拍' })).toBeChecked()
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(cat(page)).toHaveAccessibleName('摸摸半拍')
  await expect(page.locator('.tour-card-position')).toBeVisible()
  await page.reload()
  await expect(page.locator('.launcher')).toBeVisible()
  await expect(cat(page)).toHaveAccessibleName('摸摸半拍')
  await expect(picker(page)).toHaveCount(0)
})

test('旧用户可暂不领养，信封一直可用，设置能领养、更换和关闭', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('trainer.onboarding.seen', '1')
    localStorage.setItem('trainer.whatsNew.seenVersion', '1.3.9')
    localStorage.setItem('trainer_companion_enabled', '0')
  })
  await page.route('**/api/health', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), currentVersion: '1.4.0' } })
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await expect(picker(page)).toBeVisible()
  await expect(page.locator('.product-version')).toContainText('1.4.0')
  await picker(page).getByRole('button', { name: '暂不领养' }).click()
  await page.reload()
  await expect(page.locator('.launcher')).toBeVisible()
  await expect(picker(page)).toHaveCount(0)
  await expect(cat(page)).toHaveCount(0)
  await mail(page).click()
  await expect(page.getByRole('tab', { name: '问题反馈' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await expect(mail(page)).toBeFocused()
  if (!await page.locator('body').evaluate(el => el.classList.contains('dark'))) await page.locator('.theme-toggle').click()
  for (const name of ['盯盯', '探探']) {
    const area = await settings(page)
    await expect(area.getByRole('checkbox', { name: '训练中的陪伴语录' })).not.toBeChecked()
    await area.locator('.pet-card').filter({ hasText: name }).click()
    await area.getByRole('button', { name: '和' + name + '一起练盘' }).click()
    await expect(area.getByRole('radio', { name })).toBeChecked()
    if (name === '探探') {
      await page.waitForTimeout(850) // 从墙后探头完毕，记录稳定造型
      await page.screenshot({ path: evidencePath('pets-settings-dark.png') })
    }
    await area.getByRole('radio', { name }).press('Escape')
    await expect(area).toHaveCount(0, { timeout: 2500 })
    await expect(cat(page)).toHaveAccessibleName('摸摸' + name)
    await cat(page).click()
    await expect(page.locator('.tip-bubble,.tip-overlay')).toHaveCount(0)
  }
  const area = await settings(page)
  await area.getByRole('button', { name: '关闭陪伴' }).click()
  await closeSettings(page)
  await page.reload()
  await expect(mail(page)).toBeVisible()
  await expect(cat(page)).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('trainer_companion_pet'))).toBe('off')
})

test('训练中不弹首次邀请，三只猫都追随图表远端和账户区，关闭后回正', async ({ page }) => {
  test.setTimeout(55_000)
  await start(page)
  await expect(picker(page)).toHaveCount(0)
  await expect(cat(page)).toHaveCount(0)
  for (const name of ['盯盯', '半拍', '探探']) {
    const area = await settings(page)
    await area.locator('.pet-card').filter({ hasText: name }).click()
    await area.getByRole('button', { name: '和' + name + '一起练盘' }).click()
    await closeSettings(page)
    const pet = cat(page)
    await expect(pet).toHaveAccessibleName('摸摸' + name)
    const chart = page.locator('.chart-host').first()
    const rect = (await chart.boundingBox())!
    await page.mouse.move(rect.x + 24, rect.y + 28)
    await expect.poll(async () => (await gaze(pet)).y).toBeLessThan(-1)
    await page.mouse.move(rect.x + rect.width - 35, rect.y + rect.height / 2)
    await expect.poll(async () => (await gaze(pet)).x).toBeGreaterThan(1)
    await page.mouse.move(-5, -5)
    await expect.poll(async () => (await gaze(pet)).x, { timeout: 2000 }).toBe(0)
    await page.mouse.move(1410, 875)
    await expect.poll(async () => (await gaze(pet)).y).toBeGreaterThan(0)
    await expect(page.locator('.tip-bubble')).toHaveCount(0)
    await pet.press('Space')
    await expect(page.locator('.tip-bubble[data-kind=pat]')).toBeVisible()
    await expect(page.locator('.tip-bubble')).not.toContainText(/赞助|支持|咖啡/)
    await expect(page.locator('.tip-overlay')).toHaveCount(0)
    await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-02')
    await page.waitForTimeout(620)
    await page.screenshot({ path: evidencePath(`pets-training-${name}.png`) })
  }
  const area = await settings(page)
  await area.getByRole('checkbox', { name: '眼神跟随鼠标' }).uncheck()
  await closeSettings(page)
  await page.reload()
  await expect(cat(page)).toHaveAccessibleName('摸摸探探')
  await page.mouse.move(1050, 90)
  // 跨过合帧和眼神过渡，不能把移动前的零位移当作关闭成功。
  await page.waitForTimeout(420)
  expect(await gaze(cat(page))).toEqual({ x: 0, y: 0 })
})

test('首邀避让：行情断连时不打扰，恢复后才邀请', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('trainer.onboarding.seen', '1'))
  await page.route('**/api/env', async route => {
    const response = await route.fetch()
    const env = await response.json()
    await route.fulfill({ response, json: { ...env, tdx: { ...env.tdx, connected: false } } })
  })
  await page.goto('/')
  await expect(page.locator('.launcher')).toBeVisible()
  await page.waitForTimeout(650)
  await expect(page.locator('.pet-initial')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('trainer_companion_pet'))).toBeNull()
  await page.unroute('**/api/env')
  await page.reload()
  await expect(picker(page)).toBeVisible()
})

test('首邀避让：其他页面请求退出时能直接拒绝，不代选宠物', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('trainer.onboarding.seen', '1'))
  await page.route('**/api/lifecycle/session', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), heartbeatIntervalMs: 400 } })
  })
  let sendOnce = false
  await page.route('**/api/lifecycle/heartbeat', async route => {
    if (!sendOnce) return route.continue()
    sendOnce = false
    await route.fulfill({ json: { ok: true, phase: 'awaiting', pendingExit: { requestId: 'pet-exit', requestedByMe: false } } })
  })
  await page.route('**/api/lifecycle/cancel-exit', route => route.fulfill({ json: { phase: 'cancelled' } }))
  await page.goto('/')
  await expect(picker(page)).toBeVisible()
  sendOnce = true
  await expect(page.locator('.exit-overlay[role="alertdialog"]')).toBeVisible()
  await expect(page.locator('.pet-initial')).toHaveCount(0, { timeout: 2500 })
  const cancelled = page.waitForRequest('**/api/lifecycle/cancel-exit')
  await page.getByRole('button', { name: '拒绝', exact: true }).click()
  expect((await cancelled).postDataJSON().requestId).toBe('pet-exit')
  await expect(picker(page)).toBeVisible()
  await expect(picker(page).getByRole('radio', { checked: true })).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('trainer_companion_pet'))).toBeNull()
})

test('抚摸手势：小手、长按折返蹭头、松手无气泡，再单击才开口', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('trainer_companion_pet', 'watch'))
  await start(page)
  const pet = cat(page)
  const face = pet.locator('.cranium')
  const angle = () => face.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).b)
  const lid = pet.locator('[data-kitten-lids]')
  const bubble = page.locator('.tip-bubble')
  await pet.hover()
  await expect(pet).toHaveCSS('cursor', 'grab')
  const box = (await pet.boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.down()
  await page.waitForTimeout(340)
  await expect(pet).toHaveCSS('cursor', 'grabbing')
  await expect(lid).toHaveCSS('opacity', '0')
  await page.mouse.move(x + 14, y, { steps: 4 })
  await expect(lid).toHaveCSS('opacity', '0')
  await page.mouse.move(x - 14, y, { steps: 5 })
  await expect(lid).toHaveCSS('opacity', '1')
  await expect(pet.locator('[data-kitten-eyes]').first()).toHaveCSS('opacity', '0')
  await expect.poll(angle).toBeLessThan(-0.23)
  // 取歪头后的真实轮廓，而非旋转后的矩形包围盒；左耳连同描边都应在窗口里。
  const leftEdge = await face.locator(':scope > path').first().evaluate((outline: SVGPathElement) => {
    const m = outline.getScreenCTM()!, step = outline.getTotalLength() / 160
    const xs = Array.from({ length: 160 }, (_, i) => outline.getPointAtLength(i * step).matrixTransform(m).x)
    return Math.min(...xs) - parseFloat(getComputedStyle(outline).strokeWidth) * Math.hypot(m.a, m.b) / 2
  })
  expect(leftEdge).toBeGreaterThan(0)
  await page.mouse.move(x + 14, y, { steps: 5 })
  await expect.poll(angle).toBeGreaterThan(0.1)
  await expect(pet).toHaveCSS('cursor', 'grabbing')
  await expect(bubble).toHaveAttribute('data-kind', 'stroke')
  expect(petLines.watch.stroke).toContain(await bubble.innerText())
  await page.mouse.up()
  await expect(lid).toHaveCSS('opacity', '0')
  await expect(pet).toHaveCSS('cursor', 'grab')
  await expect(bubble).toHaveCount(0)
  await pet.click()
  expect(petLines.watch.pat).toContain(await page.locator('.tip-bubble[data-kind=pat]').innerText())
  await expect(page.locator('.tip-overlay')).toHaveCount(0)
  await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-02')
})

test('抚摸手势：拖出捕获、失焦与关闭动作均不误点，仍可正常单击', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('trainer_companion_pet', 'peek'))
  await start(page)
  const pet = cat(page)
  const lid = pet.locator('[data-kitten-lids]')
  const bubble = page.locator('.tip-bubble')
  async function rub() {
    await pet.hover()
    const box = (await pet.boundingBox())!
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.mouse.down()
    await page.waitForTimeout(340)
    await page.mouse.move(x, y - 12)
    await page.mouse.move(x, y + 12)
  }
  await rub()
  await expect(lid).toHaveCSS('opacity', '1')
  await page.mouse.move(300, 300)
  await expect(lid).toHaveCSS('opacity', '1')
  await page.mouse.up()
  await expect(lid).toHaveCSS('opacity', '0')
  await expect(pet.locator('.rail-tip-face')).toHaveCSS('width', '52px')
  await expect(bubble).toHaveCount(0)
  await rub()
  await expect(lid).toHaveCSS('opacity', '1')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(lid).toHaveCSS('opacity', '0')
  await page.mouse.up()
  await expect(bubble).toHaveCount(0)
  await pet.press('Space')
  await expect(page.locator('.tip-bubble[data-kind=pat]')).toBeVisible()
  await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-02')
  await page.evaluate(() => localStorage.setItem('trainer_kitten_motion', '0'))
  await page.reload()
  await rub()
  await expect(lid).toHaveCSS('opacity', '0')
  await expect(pet.locator('.cranium')).toHaveCSS('transform', 'none')
  await expect(bubble).toHaveAttribute('data-kind', 'stroke')
  await page.mouse.up()
  await expect(bubble).toHaveCount(0)
  await pet.click()
  await expect(page.locator('.tip-bubble[data-kind=pat]')).toBeVisible()
  await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-02')
})

test('FB01 普通训练无成交也主动陪伴，快速推进不连发', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('trainer_companion_pet', 'half'))
  await start(page)
  await expect(page.getByRole('status').filter({ hasText: '正在记录' })).toBeVisible()
  const host = page.locator('.chart-host').first()
  await host.hover()
  for (const date of ['2025-01-03', '2025-01-06', '2025-01-07']) {
    await host.press('Space')
    await expect(page.locator('.training-current-date strong')).toHaveText(date)
    await expect(page.locator('.loading-dot')).not.toBeVisible()
  }
  const greeting = page.locator('.tip-bubble[data-kind=training]')
  await expect(greeting).toBeVisible({ timeout: 2500 })
  const line = await greeting.innerText()
  expect(petLines.half.training).toContain(line)
  await host.press('Space')
  await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-08')
  await expect(greeting).toHaveText(line)
  await page.screenshot({ path: evidencePath('pet-training.png') })
})

test('FB01 持续折返才分句回应，停手不刷屏，松开不补单击', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('trainer_companion_pet', 'peek'))
  await start(page)
  const pet = cat(page), bubble = page.locator('.tip-bubble[data-kind=stroke]')
  await pet.hover()
  const box = (await pet.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2
  const sweep = async () => { await page.mouse.move(x + 14, y); await page.mouse.move(x - 14, y) }
  await page.mouse.down(); await page.waitForTimeout(340); await sweep()
  await expect(bubble).toBeVisible({ timeout: 850 })
  const first = await bubble.innerText()
  expect(petLines.peek.stroke).toContain(first)
  await page.waitForTimeout(240)
  await page.screenshot({ path: evidencePath('pet-stroke.png') })
  await sweep(); await expect(bubble).toHaveText(first)
  await page.waitForTimeout(2800); await sweep()
  await expect(bubble).toBeVisible(); expect(await bubble.innerText()).not.toBe(first)
  await page.waitForTimeout(3000); await expect(bubble).toHaveCount(0)
  await sweep(); await expect(bubble).toBeVisible()
  await page.mouse.up(); await expect(page.locator('.tip-bubble')).toHaveCount(0)
  await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-02')
})

test('FB01 盲训按真实推进发普通陪伴，关闭语录后不再出现', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('trainer_companion_pet', 'watch'))
  const created = await page.request.post('/api/trainings', { data: {
    code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000, clock_mode: 'close_only', blind: true,
  } })
  expect(created.status()).toBe(201)
  await page.goto('/')
  const host = page.locator('.chart-host').first(), line = page.locator('.tip-bubble[data-kind=training]')
  const advance = async () => {
    await expect(page.getByRole('status').filter({ hasText: '正在记录' })).toBeVisible()
    await host.hover()
    await Promise.all([page.waitForResponse(r => r.url().includes('/next') && r.ok()), host.press('Space')])
    await expect(page.locator('.loading-dot')).not.toBeVisible()
  }
  await advance(); await expect(line).toBeVisible({ timeout: 2500 })
  expect(await line.innerText()).not.toMatch(/\d|贵州|茅台|成交|持仓/)
  await page.evaluate(() => localStorage.setItem('trainer_companion_enabled','0'))
  await page.reload(); await advance(); await expect(page.locator('.tip-bubble')).toHaveCount(0)
  await cat(page).click(); await expect(page.locator('.tip-bubble')).toHaveCount(0)
})

test('FB02 恢复在训局仍有启动问候，不当成推进', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('trainer_companion_pet', 'watch'))
  await start(page)
  await expect(page.locator('.tip-bubble[data-kind=greeting]')).toBeVisible({ timeout: 3200 })
  await expect(page.locator('.tip-bubble[data-kind=training]')).toHaveCount(0)
})

test('FB02 水平换成垂直的同向折返也能续句', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('trainer_companion_pet', 'watch'))
  await start(page)
  const pet = cat(page), bubble = page.locator('.tip-bubble[data-kind=stroke]')
  await pet.hover(); const box = (await pet.boundingBox())!, x = box.x + box.width/2, y = box.y + box.height/2
  await page.mouse.down()
  try {
    await page.waitForTimeout(340); await page.mouse.move(x + 12, y); await page.mouse.move(x - 12, y)
    await expect(bubble).toBeVisible(); const first = await bubble.innerText()
    await page.waitForTimeout(2700); await expect(bubble).toHaveCount(0)
    await page.mouse.move(x - 12, y + 12); await page.mouse.move(x - 12, y - 12)
    await expect(bubble).toBeVisible({ timeout: 900 }); expect(await bubble.innerText()).not.toBe(first)
  } finally { await page.mouse.up() }
  await expect(bubble).toHaveCount(0)
})
