import { petLines } from '../web/src/companion/voice'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

// PET-PICK-01：抚摸与反馈是两个独立操作。角色造型和初次选择见 companion-pick。
const title = '摸摸盯盯'
const feedback = (page: Page) => page.getByRole('button', { name: '问题反馈与支持作者', exact: true })
const errors = new WeakMap<Page, string[]>()
const trigger = (page: Page) => page.getByRole('button', { name: title, exact: true })
const settings = (page: Page) => page.getByRole('button', { name: '训练默认设置', exact: true })
const dialog = (page: Page) => page.getByRole('dialog', { name: '训练器反馈与赞助', exact: true })

test.beforeEach(async ({ page }) => {
  // 此套件核对未配置在线服务时的邮件表单、键盘与陪伴交互。正式收件入口另有实启测试。
  await page.route('**/api/feedback', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { mode: 'off' } }) : route.abort())
  await page.addInitScript(() => { try { localStorage.setItem('trainer.onboarding.seen', '1') } catch {} })
  const list: string[] = []
  errors.set(page, list)
  page.on('pageerror', error => list.push(error.message))
  const active = await (await page.request.get('/api/trainings/active')).json()
  if (active.training) expect((await page.request.post(`/api/trainings/${active.training.id}/abandon`)).ok()).toBe(true)
})
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]) })

async function launcher(page: Page) {
  await page.goto('/')
  await expect(page.locator('.launcher')).toBeVisible()
}

async function bounds(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box!
}

for (const id of ['watch', 'half', 'peek']) {
  test(`${id} 的眼睛、悬停与抚摸在两种实际显示尺寸下能复位`, async ({ page }) => {
    await page.addInitScript(key => localStorage.setItem('trainer_companion_pet', key), id)
    await page.goto('/')
    const button = page.locator('.rail-tip-button')
    const face = button.locator('[data-kitten-face]')
    await expect(face).toHaveAttribute('data-pet', id)
    await expect(face.locator('.gaze')).toHaveCount(2)
    await page.locator('.launcher-head').hover()
    await expect(face).toHaveCSS('width', '52px')
    await button.hover()
    await expect(face).toHaveCSS('width', '64px')
    await expect(face.locator(':scope > svg')).toHaveCSS('height', '64px')
    await expect(button).toHaveAttribute('data-kitten-expression', 'happy')
    await button.click()
    await expect(page.locator('.tip-bubble[data-kind=pat]')).toBeVisible()
    await expect(face.locator('.lidder')).toHaveCSS('opacity', '1')
    await expect(face.locator('.lidder')).toHaveCSS('opacity', '0')
    await page.locator('.launcher-head').hover()
    await expect(face).toHaveCSS('width', '52px', { timeout: 5100 })
  })
}

async function checkKitten(page: Page, size: 52 | 64, expression?: string) {
  const tip = trigger(page), face = tip.locator('[data-kitten-face]'), svg = face.locator('svg')
  if (expression) {
    await expect(tip).toHaveAttribute('data-kitten-expression', expression)
    await expect(face).toHaveAttribute('data-kitten-expression', expression)
  }
  await expect(svg).toHaveAttribute('viewBox', '0 0 144 144')
  for (const node of [face, svg]) {
    await expect(node).toHaveCSS('width', `${size}px`)
    await expect(node).toHaveCSS('height', `${size}px`)
  }
  const cat = await bounds(svg), settingsRect = await bounds(settings(page)), update = await bounds(page.locator('.update-entry'))
  expect(cat.x).toBeGreaterThanOrEqual(0)
  expect(cat.y).toBeGreaterThanOrEqual(update.y + update.height)
  expect(cat.y + cat.height).toBeLessThanOrEqual(settingsRect.y)
  const chart = page.locator('.chart-host').first()
  if (await chart.isVisible()) expect(cat.x + cat.width).toBeLessThanOrEqual((await bounds(chart)).x)
}

async function checkRail(page: Page) {
  const tip = trigger(page)
  await expect(tip).toHaveClass(/\brail-tip-button\b/)
  await expect(tip).toBeVisible()
  await expect(tip).toBeInViewport({ ratio: 1 })
  await expect(tip).toBeEnabled()
  const t = await bounds(tip), s = await bounds(settings(page))
  expect(t.y + t.height).toBeLessThanOrEqual(s.y)
  expect([t.x, t.width]).toEqual([s.x, s.width])
  await expect(tip).toHaveText('')
  await expect(tip).toHaveAttribute('title', title)
  const face = await bounds(tip.locator('.rail-tip-face'))
  expect(Math.abs(face.y + face.height / 2 - (t.y + t.height / 2))).toBeLessThan(1)
  await checkKitten(page, await page.locator('.tip-bubble').isVisible() ? 64 : 52)
}

async function checkPat(page: Page) {
  const bubble = page.locator('.tip-bubble[data-kind="pat"]')
  await expect(page.locator('.tip-bubble')).toHaveCount(1)
  await expect(bubble).toHaveAttribute('role', 'status')
  await expect(bubble).toBeVisible()
  expect(petLines.watch.pat).toContain(await bubble.innerText())
  await expect(bubble).toHaveCSS('pointer-events', 'none')
  await expect(dialog(page)).toHaveCount(0)
  return bubble
}

async function checkAnchor(page: Page, bubble: Locator) {
  const t = await bounds(trigger(page)), b = await bounds(bubble)
  expect(b.x).toBeGreaterThanOrEqual(t.x + t.width)
  const cat = await bounds(trigger(page).locator('[data-kitten-face]'))
  expect(Math.abs(b.x - Math.max(t.x + t.width + 12, cat.x + cat.width + 5))).toBeLessThan(1)
  expect(Math.abs((b.y + b.height / 2) - (t.y + t.height / 2))).toBeLessThan(40)
  return b
}

async function checkDialog(page: Page) {
  const box = dialog(page)
  await expect(box).toBeVisible()
  await expect(page.locator('.rail-tip-button')).not.toHaveAttribute('data-kitten-animating', 'true')
  await expect(page.locator('.rail-tip-button [data-kitten-face]')).toHaveCSS('width', '52px')
  await expect(box).toHaveAttribute('aria-modal', 'true')
  await expect(box.getByRole('tablist').getByRole('tab')).toHaveText(['问题反馈', '赞助与打赏'])
  await expect(box.getByRole('tab', { name: '问题反馈' })).toHaveAttribute('aria-selected', 'true')
  expect(await box.locator('.tip-form-foot').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await expect(box.getByRole('button', { name: '关闭', exact: true })).toBeFocused()
  await expect(page.locator('.tip-bubble')).toHaveCount(0)
}

async function checkSponsorship(page: Page) {
  const box = dialog(page)
  await expect(box.getByRole('tab', { name: '赞助与打赏' })).toHaveAttribute('aria-selected', 'true')
  await expect(box.getByRole('heading', { name: '赞助与打赏', exact: true })).toBeVisible()
  await expect(box.getByText('训练器的所有功能都免费开放，赞助完全自愿，不影响任何功能。', { exact: true })).toBeVisible()
  const email = box.getByRole('link', { name: 'starkdu@foxmail.com', exact: true })
  await expect(email).toBeVisible()
  await expect(email).toHaveAttribute('href', 'mailto:starkdu@foxmail.com')
  await expect(box).not.toContainText('GitHub')
  await expect(box.locator('.tip-note')).toHaveCount(0)
  await expect(box.getByRole('img')).toHaveCount(2)
  for (const name of ['微信', '支付宝']) {
    await expect(box.locator('figure').getByText(name, { exact: true })).toBeVisible()
    const img = box.getByRole('img', { name: `${name}收款码`, exact: true })
    await expect(img).toBeVisible()
    await expect.poll(() => img.evaluate(el => el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0)).toBe(true)
  }
  await expect(page.locator('.tip-bubble')).toHaveCount(0)
}

test('两种主题下摸猫与反馈互不触发，反馈保留键盘切页和还焦点', async ({ page }) => {
  await launcher(page)
  await checkRail(page)
  for (const theme of ['light', 'dark'] as const) {
    const isDark = () => page.locator('body').evaluate(el => el.classList.contains('dark'))
    if (await isDark() !== (theme === 'dark')) await page.locator('.theme-toggle').click()
    await expect.poll(isDark).toBe(theme === 'dark')
    await trigger(page).hover()
    await expect.poll(() => trigger(page).getAttribute('data-kitten-animating')).toBe('true')
    await expect.poll(() => trigger(page).evaluate(el => [...el.querySelectorAll('*')].some(node => node.getAnimations().some(a => a.playState === 'running')))).toBe(true)
    await expect(page.locator('.tip-bubble')).toHaveCount(0)
    await trigger(page).click()
    const bubble = await checkPat(page)
    const b = await checkAnchor(page, bubble)
    expect(b.x + b.width).toBeLessThan(await page.evaluate(() => window.innerWidth / 2))
    await bubble.evaluate(async el => { await Promise.all(el.getAnimations().map(a => a.finished)) })
    await page.screenshot({ path: evidencePath(`tip-hover-${theme}.png`) })

    await feedback(page).click()
    await checkDialog(page)
    await page.screenshot({ path: evidencePath(`tip-feedback-${theme}.png`) })
    // 用键盘切页，保持光标在触发器的原坐标，继续覆盖撤罩后的 stationary 路径。
    await page.keyboard.press('Tab')
    await expect(dialog(page).getByRole('tab', { name: '问题反馈' })).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await checkSponsorship(page)
    await page.screenshot({ path: evidencePath(`tip-dialog-${theme}.png`) })
    if (theme === 'light') {
      await page.keyboard.press('Escape') // 光标仍在触发器上，不能把还焦点误认成新一轮悬停。
    } else {
      await dialog(page).getByRole('button', { name: '关闭', exact: true }).click()
    }
    await expect(dialog(page)).toHaveCount(0)
    await expect(feedback(page)).toBeFocused()
    await expect(page.locator('.tip-bubble')).toHaveCount(0)
  }
})

test('小花猫从登场到空闲循环，悬停打断、收势后恢复', async ({ page }) => {
  test.setTimeout(45_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('trainer_companion_enabled', '0')
    const phases: string[] = []
    Object.assign(window, { kittenPhases: phases })
    new MutationObserver(() => {
      const phase = document.querySelector('.rail-tip-button')?.getAttribute('data-kitten-phase')
      if (phase && phases.at(-1) !== phase) phases.push(phase)
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-kitten-phase'] })
  })
  await launcher(page)
  await checkKitten(page, 52, 'neutral')
  const phases = () => page.evaluate(() => (window as typeof window & { kittenPhases: string[] }).kittenPhases.join(','))
  await expect.poll(phases).toContain('enter,land,breathe,blink,swish,breathe')
  await trigger(page).hover()
  await expect(page.locator('.tip-bubble')).toHaveCount(0)
  await checkKitten(page, 64, 'happy')
  await page.locator('.launcher-head').hover()
  await expect(page.locator('.tip-bubble')).toHaveCount(0)
  await expect.poll(phases).toContain('hover,rest,breathe')
  await checkKitten(page, 52, 'neutral')
})

for (const [date, expression] of [['2024-09-27', 'excited'], ['2024-09-19', 'concerned']] as const) {
  test(`真实训练：${date} 买入后语录与 ${expression} 同步呈现`, async ({ page }) => {
    const response = await page.request.post('/api/trainings', { data: {
      code: '600519', tier: '1Y', start_date: date, initial_cash: 100_000_000, clock_mode: 'close_only', blind: false,
    } })
    expect(response.status()).toBe(201)
    await page.goto('/')
    await expect(page.locator('.training-current-date strong')).toHaveText(date)
    await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
    await expect(page.locator('.loading-dot')).not.toBeVisible()
    await page.getByRole('button', { name: '100%', exact: true }).click()
    await page.locator('.chart-host').first().press('b')
    await expect(page.locator('.status-message')).toContainText('买入成交')
    const bubble = page.locator('.tip-bubble[data-kind="companion"]')
    await expect(bubble).toBeVisible({ timeout: 5000 })
    await checkKitten(page, 64, expression)
    await checkAnchor(page, bubble)
    expect(await bubble.innerText()).not.toMatch(/Q\d+|BVID|出处|作者/)
    await expect(trigger(page)).not.toHaveAttribute('data-kitten-animating', 'true')
    await page.screenshot({ path: evidencePath(`kitten-training-64-${expression}.png`) })
  })
}

test('离开不致谢，连续摸猫替换同一个气泡并重置计时', async ({ page }) => {
  await launcher(page)
  // 只读见证每次 DOM 更新后的气泡数量，不注入样式、不改节点。
  const probe = await page.evaluateHandle(() => {
    let peak = 0
    const observer = new MutationObserver(() => { peak = Math.max(peak, document.querySelectorAll('.tip-bubble').length) })
    observer.observe(document.body, { childList: true, subtree: true })
    return { finish: () => { observer.disconnect(); return peak } }
  })
  await trigger(page).hover()
  await expect(page.locator('.tip-bubble')).toHaveCount(0)
  await trigger(page).click()
  const first = await (await checkPat(page)).innerText()
  await page.locator('.launcher-head').hover()
  await page.waitForTimeout(1300)
  await trigger(page).click()
  expect(await (await checkPat(page)).innerText()).not.toBe(first)
  await page.waitForTimeout(2900)
  await checkPat(page)
  await expect(page.locator('.tip-bubble')).toHaveCount(0, { timeout: 1500 })
  expect(await probe.evaluate(p => p.finish())).toBe(1)
  await probe.dispose()
})

test('keyboard, reposition and 390px QR layout; clicking the backdrop restores focus', async ({ page }) => {
  await launcher(page)
  await settings(page).press('Shift+Tab')
  await expect(trigger(page)).toBeFocused()
  await trigger(page).press('Enter')
  const bubble = await checkPat(page)
  await page.setViewportSize({ width: 390, height: 704 })
  const b = await checkAnchor(page, bubble)
  expect(b.x + b.width).toBeLessThanOrEqual(390 - 8)
  expect(b.y).toBeGreaterThanOrEqual(8)
  expect(b.y + b.height).toBeLessThanOrEqual(704 - 8)
  await page.keyboard.press('Shift+Tab')
  await expect(feedback(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await checkDialog(page)
  const sponsor = dialog(page).getByRole('tab', { name: '赞助与打赏' })
  await sponsor.click()
  await checkSponsorship(page)
  const panel = await bounds(dialog(page).locator('.tip-dialog'))
  expect(panel.x).toBeGreaterThanOrEqual(8)
  expect(panel.x + panel.width).toBeLessThanOrEqual(390 - 8)
  for (const img of await dialog(page).getByRole('img').all()) {
    const qr = await bounds(img)
    expect(qr.x).toBeGreaterThanOrEqual(panel.x)
    expect(qr.x + qr.width).toBeLessThanOrEqual(panel.x + panel.width)
  }
  await dialog(page).getByRole('img', { name: '微信收款码' }).click()
  const close = dialog(page).getByRole('button', { name: '关闭', exact: true })
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  const email = dialog(page).getByRole('link', { name: 'starkdu@foxmail.com', exact: true })
  await page.keyboard.press('Shift+Tab')
  await expect(email).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await page.mouse.click(4, 4)
  await expect(dialog(page)).toHaveCount(0)
  await expect(feedback(page)).toBeFocused()
  await expect(page.locator('.tip-bubble')).toHaveCount(0)
})

test('training rail stays enabled and an open dialog suppresses bubbles over the chart and trigger', async ({ page }) => {
  const response = await page.request.post('/api/trainings', {
    data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000 },
  })
  expect(response.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible()
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await expect(page.locator('.loading-dot')).not.toBeVisible()
  await checkRail(page)
  await trigger(page).hover()
  await trigger(page).press('Enter')
  const bubble = await checkPat(page)
  await checkAnchor(page, bubble)
  await bubble.evaluate(async el => { await Promise.all(el.getAnimations().map(a => a.finished)) })
  await page.screenshot({ path: evidencePath('tip-training.png') })
  const chart = await bounds(page.locator('.chart-host').first()), t = await bounds(trigger(page))
  await feedback(page).click()
  await checkDialog(page)
  for (const target of [chart, t]) {
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2)
    await expect(page.locator('.tip-bubble')).toHaveCount(0)
    await expect(dialog(page)).toBeVisible()
  }
  await page.keyboard.press('Escape')
  await expect(feedback(page)).toBeFocused()
  await expect(page.locator('.tip-bubble')).toHaveCount(0)
})

test('training: native Space on the focused tip opens the dialog without advancing a day', async ({ page }) => {
  const response = await page.request.post('/api/trainings', {
    data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000 },
  })
  expect(response.status()).toBe(201)
  await page.goto('/')
  const date = page.locator('.training-current-date strong')
  await expect(date).toHaveText('2025-01-02')
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await settings(page).press('Shift+Tab')
  await expect(trigger(page)).toBeFocused()
  await page.keyboard.press('Space')
  await checkPat(page)
  await page.keyboard.press('Shift+Tab')
  await expect(feedback(page)).toBeFocused()
  await page.keyboard.press('Space')
  await expect(dialog(page)).toBeVisible({ timeout: 4_000 })
  await expect(dialog(page).getByRole('button', { name: '关闭', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(feedback(page)).toBeFocused()
  await expect(page.locator('.tip-bubble')).toHaveCount(0)
  await expect(date).toHaveText('2025-01-02')
})

type TipWitness = typeof window & { tipWitness: { peak: number; events: { kind: string | null; at: number }[] } }
async function observeBubbles(page: Page) {
  await page.addInitScript(() => {
    const state: TipWitness['tipWitness'] = { peak: 0, events: [] }
    ;(window as TipWitness).tipWitness = state
    new MutationObserver(() => {
      const nodes = document.querySelectorAll('.tip-bubble'), kind = nodes[0]?.getAttribute('data-kind') ?? null
      state.peak = Math.max(state.peak, nodes.length)
      if (kind !== (state.events.at(-1)?.kind ?? null)) state.events.push({ kind, at: performance.now() })
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-kind'] })
  })
}
const witness = (page: Page) => page.evaluate(() => (window as TipWitness).tipWitness)

test('启动问候一次，约七秒收起；从陪伴分栏关闭后重载不再问候', async ({ page }) => {
  await observeBubbles(page)
  await launcher(page)
  const bubble = page.locator('.tip-bubble[data-kind="greeting"]')
  await expect(bubble).toBeVisible({ timeout: 3000 })
  await expect(bubble).toHaveAttribute('role', 'status')
  await expect(bubble).toHaveCSS('pointer-events', 'none')
  expect((await checkAnchor(page, bubble)).width).toBeLessThanOrEqual(240)
  await checkKitten(page, 64)
  await page.screenshot({ path: evidencePath('tip-greeting.png') })
  await expect(bubble).toHaveCount(0, { timeout: 8100 })
  const { events } = await witness(page), duration = events[1]!.at - events[0]!.at
  expect(events.map(e => e.kind)).toEqual(['greeting', null])
  expect(duration).toBeGreaterThanOrEqual(6800); expect(duration).toBeLessThan(7800)
  await page.getByRole('button', { name: '历史训练', exact: true }).click()
  await page.getByRole('button', { name: '训练', exact: true }).click()
  await expect(page.locator('.launcher')).toBeVisible()
  await page.waitForTimeout(1500)
  expect((await witness(page)).events.filter(e => e.kind === 'greeting')).toHaveLength(1)
  await settings(page).click()
  await page.getByRole('button', { name: '陪伴', exact: true }).click()
  const toggle = page.getByRole('checkbox', { name: '训练中的陪伴语录' })
  await expect(toggle).toBeChecked()
  await page.screenshot({ path: evidencePath('tip-settings-companion.png') })
  await toggle.uncheck()
  await page.reload()
  await expect(page.locator('.launcher')).toBeVisible()
  await page.waitForTimeout(3000)
  expect((await witness(page)).events.filter(e => e.kind === 'greeting')).toHaveLength(0)
})

test('问候气泡点击透传且撤销，悬停和离开均保持安静', async ({ page }) => {
  await launcher(page)
  const greeting = page.locator('.tip-bubble[data-kind="greeting"]')
  await expect(greeting).toBeVisible({ timeout: 3000 })
  const rect = await bounds(greeting), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
  expect(await page.evaluate(({ x, y }) => !document.elementFromPoint(x, y)?.closest('.tip-bubble'), { x, y })).toBe(true)
  await page.mouse.click(x, y)
  await expect(greeting).toHaveCount(0)
  await trigger(page).hover()
  await expect(page.locator('.tip-bubble')).toHaveCount(0)
  await page.locator('.launcher-head').hover()
  await expect(page.locator('.tip-bubble')).toHaveCount(0)
  await expect(page.locator('.tip-bubble')).toHaveCount(0, { timeout: 4200 })
})

test('训练中卖出后按场景出现无署名陪伴语录；关闭小花猫动画不影响语录', async ({ page }) => {
  await observeBubbles(page)
  const response = await page.request.post('/api/trainings', { data: {
    code: '600519', tier: '1Y', start_date: '2025-04-01', initial_cash: 100_000_000, clock_mode: 'close_only', blind: false,
  } })
  expect(response.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  const lastBar = () => page.evaluate(() => (window as Window & {
    __trainerChart?: { bars(): { date: string; close: number }[] }
  }).__trainerChart?.bars().at(-1))
  await expect.poll(async () => (await lastBar())?.date).toBe('2025-04-01')
  await settings(page).click()
  const preferences = page.getByRole('dialog', { name: '训练默认设置' })
  await preferences.getByRole('button', { name: '动画效果', exact: true }).click()
  const kittenMotion = preferences.getByRole('checkbox', { name: '小花猫动画' })
  await expect(kittenMotion).toBeChecked()
  await kittenMotion.uncheck()
  expect(await page.evaluate(() => localStorage.getItem('trainer_kitten_motion'))).toBe('0')
  await preferences.getByRole('button', { name: '陪伴', exact: true }).click()
  const companionMotion = preferences.getByRole('checkbox', { name: '训练中的陪伴语录' })
  await expect(companionMotion).toBeChecked()
  await companionMotion.uncheck()
  await expect(companionMotion).not.toBeChecked()
  await preferences.getByRole('button', { name: '关闭', exact: true }).click()

  await page.getByRole('button', { name: '100%', exact: true }).click()
  await page.locator('.chart-host').first().press('b')
  await expect(page.locator('.status-message')).toContainText('买入成交')
  await expect(page.locator('.loading-dot')).not.toBeVisible()
  await expect(page.locator('.tip-bubble[data-kind="companion"]')).toHaveCount(0)
  const first = (await lastBar())!.date
  await page.locator('.chart-host').first().press('Space')
  await expect.poll(async () => (await lastBar())?.date).not.toBe(first)
  await expect(page.locator('.loading-dot')).not.toBeVisible()
  await settings(page).click()
  await expect(preferences).toBeVisible()
  await preferences.getByRole('button', { name: '陪伴', exact: true }).click()
  await companionMotion.check()
  await expect(companionMotion).toBeChecked()
  await preferences.getByRole('button', { name: '关闭', exact: true }).click()
  await page.locator('.chart-host').first().press('s')
  await expect(page.locator('.status-message')).toContainText('卖出成交')
  await expect(page.locator('.loading-dot')).not.toBeVisible()

  const bubble = page.locator('.tip-bubble[data-kind="companion"]')
  await expect(bubble).toHaveCount(1, { timeout: 5000 })
  await expect(bubble).toHaveAttribute('role', 'status')
  expect((await checkAnchor(page, bubble)).width).toBeLessThanOrEqual(240)
  expect(await bubble.getAttribute('data-kind')).toBe('companion')
  await expect(bubble).toHaveCSS('pointer-events', 'none')
  const bubbleRect = await bounds(bubble)
  expect(await page.evaluate(({ x, y }) => !document.elementFromPoint(x, y)?.closest('.tip-bubble'), { x: bubbleRect.x + bubbleRect.width / 2, y: bubbleRect.y + bubbleRect.height / 2 })).toBe(true)
  expect(await bubble.innerText()).not.toMatch(/Q\d+|BVID|出处|作者/)
  await expect(trigger(page)).not.toHaveAttribute('data-kitten-animating', 'true')
  await checkKitten(page, 64, 'neutral')
  expect(await trigger(page).evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
  await page.screenshot({ path: evidencePath('tip-companion-training.png') })
  await trigger(page).hover(); await expect(page.locator('.tip-bubble')).toHaveCount(0)
  await page.locator('.chart-host').first().hover(); await expect(page.locator('.tip-bubble')).toHaveCount(0)
  await expect(page.locator('.tip-bubble')).toHaveCount(0, { timeout: 4200 })
  const state = await witness(page)
  expect(state.peak).toBe(1); expect(state.events.filter(e => e.kind === 'companion')).toHaveLength(1)
  await settings(page).click()
  await expect(preferences).toBeVisible()
  await preferences.getByRole('button', { name: '动画效果', exact: true }).click()
  await kittenMotion.check()
  await expect(kittenMotion).toBeChecked()
  expect(await page.evaluate(() => localStorage.getItem('trainer_kitten_motion'))).toBe('1')
  await preferences.getByRole('button', { name: '关闭', exact: true }).click()
  await page.mouse.move(0, 0)
  await trigger(page).hover()
  await expect(trigger(page)).toHaveAttribute('data-kitten-animating', 'true')
})
test('问题反馈先校验，再保存本机草稿并复制；切页保留输入', async ({ page, context }) => {
  await launcher(page)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
  // Journey 的隔离构建不一定能解析 package.json（health 可返回 null）。
  // 保留真实 health 身份，只固定版本字段，验证 UI 确实使用本次响应而非硬编码。
  const version = '0.0.0-journey', origin = new URL(page.url()).origin, unexpected: string[] = []
  let healthReads = 0
  await page.route('**/api/health', async route => {
    const response = await route.fetch()
    healthReads++
    await route.fulfill({ response, json: { ...await response.json(), currentVersion: version } })
  })
  page.on('request', request => {
    const url = new URL(request.url())
    if ((/^https?:$/.test(url.protocol) && url.origin !== origin) || request.postData()?.includes('测试现象')) unexpected.push(url.pathname)
  })
  await feedback(page).click(); await checkDialog(page)
  const box = dialog(page), send = box.getByRole('button', { name: '保存并复制' }), status = box.getByRole('status')
  await expect(box.getByText('内容只保存在本机。复制后，请粘贴到邮件中发送。')).toBeVisible()
  await expect(box.getByLabel('版本', { exact: true })).toHaveValue(version)
  await expect(box.getByLabel('版本', { exact: true })).not.toBeEditable()
  expect(healthReads).toBeGreaterThan(0)
  await send.click(); await expect(status).toHaveText('请先填写「现象」和「复现步骤」。')
  await expect(box.getByText('本机已有 0 条草稿')).toBeVisible()
  await box.getByLabel('现象', { exact: true }).fill('测试现象')
  await box.getByLabel('复现步骤', { exact: true }).fill('测试步骤')
  await box.getByRole('tab', { name: '赞助与打赏' }).click(); await checkSponsorship(page)
  await box.getByRole('tab', { name: '问题反馈' }).click()
  await expect(box.getByLabel('现象', { exact: true })).toHaveValue('测试现象')
  await send.click(); await expect(status).toHaveText('已保存并复制。请粘贴到邮件中发送。')
  await expect(box.getByText('本机已有 1 条草稿')).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('trainer_feedback_drafts_v1')!)))
    .toEqual({ version: 1, items: [{ id: expect.any(String), createdAt: expect.any(String), symptom: '测试现象', steps: '测试步骤', expected: '', appVersion: version, contact: '' }] })
  expect(unexpected).toEqual([])
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(`【现象】\n测试现象\n【复现步骤】\n测试步骤\n【期望结果】（未填写）\n【版本】${version}\n【联系方式】（未填写）`)
})

test('health 失败标未知，复制权限被拒仍保留草稿和可手动复制的文本', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(crypto, 'randomUUID', { value: undefined }) // 草稿保存不依赖安全上下文的 UUID/剪贴板能力。
    Object.defineProperty(navigator.clipboard, 'writeText', { value: async () => { throw new DOMException('denied', 'NotAllowedError') } })
  })
  await launcher(page)
  await page.route('**/api/health', route => route.fulfill({ status: 503, body: '' }))
  await feedback(page).click()
  const box = dialog(page)
  await expect(box.getByLabel('版本', { exact: true })).toHaveValue('未知')
  await box.getByLabel('现象', { exact: true }).fill('甲'); await box.getByLabel('复现步骤', { exact: true }).fill('乙')
  await box.getByRole('button', { name: '保存并复制' }).click()
  await expect(box.getByRole('status')).toHaveText('已保存到本机草稿，但复制失败，请手动选中复制。')
  await expect(box.getByLabel('手动复制内容')).toHaveValue(/【版本】未知/)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('trainer_feedback_drafts_v1')!).items.length)).toBe(1)
})

// 保留 PET-FEEDBACK-DISCOVERY 绑定名。每次短跳后停顿，停留在反馈页时循环。
test('首次和升级入口有红点，反馈为默认页，赞助只短暂闪动且支持减弱动态效果', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await launcher(page)
  const dot = feedback(page).locator('.feedback-new')
  await expect(dot).toBeVisible()
  await page.screenshot({ path: evidencePath('feedback-dot.png') })
  await feedback(page).click()
  await expect(dot).toHaveCount(0)
  const sponsor = dialog(page).getByRole('tab', { name: '赞助与打赏', exact: true })
  const feedbackTab = dialog(page).getByRole('tab', { name: '问题反馈' })
  await expect(feedbackTab).toHaveAttribute('aria-selected', 'true')
  const spark = sponsor.locator('.sponsor-spark')
  await expect(spark).toBeVisible()
  await expect.poll(() => spark.evaluate(el => el.getAnimations().some(a => a.playState === 'running' && Number(a.effect?.getComputedTiming().duration) < 4000 && Number(a.effect?.getComputedTiming().iterations) === Infinity && getComputedStyle(el).transform !== 'none'))).toBe(true)
  await page.screenshot({ path: evidencePath('feedback-spark.png') })
  await sponsor.click()
  await expect(sponsor).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(feedback(page)).toBeVisible()
  await expect(dot).toHaveCount(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await feedback(page).click()
  await expect(feedbackTab).toHaveAttribute('aria-selected', 'true')
  await expect(spark).toBeVisible()
  expect(await spark.evaluate(el => el.getAnimations().length)).toBe(0)
})
