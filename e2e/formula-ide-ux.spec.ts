import { expect, test, type Locator, type Page } from '@playwright/test'
import type { FormulaPreviewResult } from '../web/src/api'
import { evidencePath } from './runtime'
import { choosePaneIndicator, closeStudio, openIndependentPreview, openStudio, studioEntry } from './support/formula-studio'

const stock = '600519'
const chartSource = 'M1:CLOSE; Z0:0;'
const runtimeSource = 'V1:VOL;\nV2:FROMOPEN;\nV3:FINANCE(41);\nV4:CLOSE;'
const testFormulas = ['E2E_UX_BAND', 'E2E_UX_NOTICE']
async function cleanup(page: Page): Promise<void> {
  const active = await page.request.get('/api/trainings/active')
  expect(active.ok()).toBe(true)
  const { training } = await active.json()
  if (training) expect((await page.request.post('/api/trainings/' + training.id + '/abandon')).ok()).toBe(true)
  const list = await page.request.get('/api/formulas')
  expect(list.ok()).toBe(true)
  for (const item of (await list.json()).formulas) {
    if (!item.builtin && testFormulas.includes(item.name)) expect((await page.request.delete('/api/formulas/' + item.id)).status()).toBe(204)
  }
}
test.beforeEach(async ({ page }) => {
  await cleanup(page)
  await page.setViewportSize({ width: 1600, height: 1000 })
})
test.afterEach(({ page }) => cleanup(page))
async function draft(page: Page, placement: '主图' | '副图' = '副图', theme?: 'light' | 'dark') {
  await page.goto('/')
  if (theme) {
    const toggle = page.locator('.theme-toggle'), opposite = theme === 'light' ? '切换到深色主题' : '切换到浅色主题'
    if ((await toggle.getAttribute('aria-label')) !== opposite) await toggle.click()
    await expect(toggle).toHaveAttribute('aria-label', opposite)
  }
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: '+ ' + placement, exact: true }).click()
  return studio
}
const sourceBox = (studio: Locator) => studio.getByLabel('公式源码', { exact: true })
async function validate(studio: Locator, text: string) {
  const source = sourceBox(studio), page = studio.page()
  await source.press('Control+a')
  await page.keyboard.insertText(text)
  const sent = page.waitForRequest(r => new URL(r.url()).pathname === '/api/formulas/validate' && r.postDataJSON()?.source === text)
  await studio.getByRole('button', { name: '校验', exact: true }).click()
  await sent
  await studio.getByRole('tab', { name: /^问题/ }).click()
}
async function trainingChart(page: Page) {
  expect((await page.request.post('/api/trainings', { data: {
    code: stock, tier: '1Y', start_date: '2025-01-02', initial_cash: 1_000_000,
  } })).status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
}
async function createFormula(page: Page, name: string, placement: 'main' | 'sub', source: string) {
  const res = await page.request.post('/api/formulas', { data: { name, placement, source, enabled: false } })
  expect(res.status()).toBe(201)
  return (await res.json()).id as number
}

test('全角提示与错误分区、去重；状态与右侧检查器一致', async ({ page }) => {
  const studio = await draft(page), status = studio.locator('.status-validation'), rows = studio.locator('.problem-row')
  const literal = "V3:STRCAT('行业：','X');"
  await validate(studio, literal)
  await expect(status).toHaveText('语法通过 · 1 处提示')
  await expect(studio.locator('.validation-grid dd').first()).toHaveText('语法通过 · 1 处提示')
  await page.screenshot({ path: evidencePath('ux-fullwidth-string.png') })
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('第 1 行第 14 列的全角冒号在字符串内')
  await rows.click()
  await expect(studio.locator('.status-position')).toHaveText('行 1，列 14')
  await validate(studio, 'V4:MA(C，5);')
  await expect(status).toHaveText('语法未通过（1 处错误）')
  await page.screenshot({ path: evidencePath('ux-fullwidth-code.png') })
  await expect(rows).toHaveCount(1)
  await rows.click()
  await expect(studio.locator('.status-position')).toHaveText('行 1，列 8')
  await expect(studio.locator('.cm-lintRange-error')).toHaveText('，')
})

test('缺分号：定位行列居中，重复点击重启闪烁，修复和撤销独立', async ({ page }) => {
  const studio = await draft(page), text = 'A1:CLOSE\nB1:OPEN'
  await validate(studio, text)
  const row = studio.locator('.problem-row.error'), flash = studio.locator('.cm-locate-flash')
  await row.click()
  await expect(studio.locator('.status-position')).toHaveText('行 2，列 1')
  await expect(flash).toHaveText('B1:OPEN')
  await page.screenshot({ path: evidencePath('ux-locate-flash.png') })
  await expect.poll(() => flash.evaluate(el => {
    const scroller = el.closest('.cm-scroller')!, a = el.getBoundingClientRect(), b = scroller.getBoundingClientRect()
    return Math.abs(a.top + a.height / 2 - b.top - scroller.clientHeight / 2) / scroller.clientHeight
  })).toBeLessThanOrEqual(.15)
  const initialStart = await flash.evaluate(async el => {
    const animation = el.getAnimations()[0]!
    await animation.ready // 第一帧提交前 startTime 为 null；它不是一次脉冲的开始时刻。
    return animation.startTime as number
  })
  expect(typeof initialStart).toBe('number')
  await row.click()
  await expect.poll(() => flash.evaluate(el => Number(el.getAnimations()[0]?.startTime) || 0)).toBeGreaterThan(initialStart)
  await expect(flash).toHaveCount(0, { timeout: 1200 })
  await page.screenshot({ path: evidencePath('ux-locate-settled.png') })
  const fix = studio.locator('.quick-fix-item').first()
  await expect(fix.locator('.quick-fix-row')).toContainText('第 1 行第 9 列')
  await fix.locator('.quick-fix-row').click()
  await expect(studio.locator('.status-position')).toHaveText('行 1，列 9')
  await expect(studio.locator('.cm-line').first()).toHaveText('A1:CLOSE')
  await fix.getByRole('button', { name: '一键修复', exact: true }).click()
  await expect(studio.locator('.cm-line').first()).toHaveText('A1:CLOSE;')
  await sourceBox(studio).press('Control+z')
  await expect(studio.locator('.cm-line').first()).toHaveText('A1:CLOSE')
})

async function checkLongLineScroll(page: Page, theme: 'light' | 'dark') {
  const studio = await draft(page, '副图', theme), content = sourceBox(studio), scroller = studio.locator('.cm-scroller')
  const track = studio.locator('.cm-hscroll'), thumb = track.locator('.cm-hscroll-thumb')
  await expect(track).toBeHidden() // 新建草稿没有横向溢出。
  const text = 'V:MA(' + ' '.repeat(4200) + 'C，5);'
  await validate(studio, text)
  expect(await scroller.evaluate(el => getComputedStyle(el).overflowX)).toBe('auto')
  expect(await scroller.evaluate(el => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0)
  await content.press('Control+Home')
  await expect(studio.locator('.status-position')).toHaveText('行 1，列 1')
  // 状态栏先更新光标，CodeMirror 在下一次测量时才完成物理滚动。
  await expect.poll(() => scroller.evaluate(el => el.scrollLeft)).toBeLessThanOrEqual(2)
  if (theme === 'light') {
    const wide = await scroller.evaluate(el => el.clientWidth)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => scroller.evaluate(el => el.clientWidth)).toBeLessThan(wide)
  }
  await content.press('Control+End')
  await expect.poll(() => scroller.evaluate(el => el.scrollLeft - el.clientWidth)).toBeGreaterThan(0)
  await content.press('Control+Home')
  await expect.poll(() => scroller.evaluate(el => el.scrollLeft)).toBeLessThanOrEqual(2)
  await studio.locator('.problem-row.error').click()
  const position = studio.locator('.status-position'), targetPosition = '行 1，列 ' + (text.indexOf('，') + 1)
  await expect(position).toHaveText(targetPosition)
  // 用错误字符本身的绘制盒，而不是折叠 DOM Selection（节点交界处可返回 0×0）。
  const character = studio.locator('.cm-lintRange-error').filter({ hasText: '，' })
  await expect(character).toHaveText('，')
  const measure = () => character.evaluate(el => {
    const scroller = el.closest('.cm-scroller')!, b = scroller.getBoundingClientRect(), char = el.getBoundingClientRect()
    return { scrollLeft: scroller.scrollLeft, charLeft: char.left, charRight: char.right, width: char.width,
      gutterRight: scroller.querySelector('.cm-gutters')!.getBoundingClientRect().right, viewRight: b.left + scroller.clientWidth }
  })
  const expectCharacterInView = async () => {
    await expect.poll(async () => {
      const m = await measure()
      return Math.min(m.charLeft - m.gutterRight, m.viewRight - m.charRight)
    }).toBeGreaterThanOrEqual(0)
    const m = await measure()
    expect(m.scrollLeft).toBeGreaterThan(0)
    expect(m.width).toBeGreaterThan(0)
    return m
  }
  const located = await expectCharacterInView()
  const nativeHeight = await scroller.evaluate(el => el.offsetHeight - el.clientHeight)
  let drag: { trackHeight: number; thumbWidth: number; before: number; after: number } | undefined
  if (nativeHeight < 4) {
    await expect(track).toBeVisible()
    await expect(track).toHaveAttribute('role', 'scrollbar')
    await expect(track).toHaveAttribute('aria-orientation', 'horizontal')
    await expect(track).toHaveAttribute('title', '拖动查看超长行')
    const { height: trackHeight, width: trackWidth } = (await track.boundingBox())!
    expect(trackHeight).toBeLessThanOrEqual(12)
    const dragThumb = async (dx: number) => {
      const box = (await thumb.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + dx, y, { steps: 8 })
      await page.mouse.up()
    }
    // 错误字符在行尾，定位已把滑块推到右端。先拖回 200px，再从滑块中点向右拖同样的距离。
    const scrollLeft = () => scroller.evaluate(el => el.scrollLeft)
    await expect(thumb).toHaveAttribute('aria-valuenow', String(Math.round(located.scrollLeft)))
    const { clientWidth, scrollWidth } = await scroller.evaluate(el => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }))
    const thumbWidth = (await thumb.boundingBox())!.width
    expect(Math.abs(thumbWidth - Math.max(24, trackWidth * clientWidth / scrollWidth))).toBeLessThan(1)
    await expect(thumb).toHaveAttribute('aria-valuemax', String(scrollWidth - clientWidth))
    await dragThumb(-200)
    await expect.poll(scrollLeft).toBeLessThan(located.scrollLeft)
    const before = await scrollLeft()
    await expect(thumb).toHaveAttribute('aria-valuenow', String(Math.round(before)))
    await dragThumb(200)
    await expect.poll(scrollLeft).toBeGreaterThan(before)
    drag = { trackHeight, thumbWidth, before, after: await scrollLeft() }
    await page.mouse.move(1, 1)
    await expect(track).toBeVisible() // 移出编辑器也不消失。
  } else {
    await expect(track).toBeHidden() // 原生滚动条占位时不能叠加第二条。
  }
  const m = await expectCharacterInView() // 拖动后不重新定位，直接量错误字符的绘制盒。
  await expect(position, '拖动滑块不能移动源码光标').toHaveText(targetPosition)
  if (theme === 'dark') await page.screenshot({ path: evidencePath('ux-long-line-scroll.png') })
  else await page.screenshot({ path: evidencePath('ux-long-line-scroll-light.png') })
  await expect(position, '截图不能移动源码光标').toHaveText(targetPosition)
  await test.info().attach('长行滚动与字符边界', { body: JSON.stringify({ ...m, nativeHeight, drag }), contentType: 'application/json' })
  if (drag) {
    await track.press('Home')
    await expect(thumb).toHaveAttribute('aria-valuenow', '0')
    await track.press('ArrowRight')
    await expect.poll(() => scroller.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
  }
  // 同一个编辑器接收新草稿的 modelValue，不应在空文档上留下旧滑轨。
  await studio.getByRole('button', { name: '+ 副图', exact: true }).click()
  await expect.poll(() => scroller.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await expect(track).toBeHidden()
}

test('超长单行由编辑器滚动；定位后的字符在可视区内', async ({ page }) => checkLongLineScroll(page, 'dark'))
test('超长单行在浅色主题与宿主缩窄后仍可拖动', async ({ page }) => checkLongLineScroll(page, 'light'))

test('工作台只从侧栏关闭并归还焦点', async ({ page }) => {
  const studio = await draft(page)
  await expect(studio.getByRole('button', { name: '返回', exact: true })).toHaveCount(0)
  await page.screenshot({ path: evidencePath('ux-studio-head.png') })
  await expect(studioEntry(page)).toHaveAttribute('aria-pressed', 'true')
  await closeStudio(page)
  await expect(studioEntry(page)).toHaveAttribute('aria-pressed', 'false')
})

test('独立预览的失败行回到原文、可定位，改草稿即清除', async ({ page }) => {
  const studio = await draft(page, '副图', 'light')
  await validate(studio, runtimeSource)
  const win = await openIndependentPreview(page, studio, stock)
  await expect(win.locator('.preview-window-unsupported li')).toHaveCount(2)
  await win.getByRole('button', { name: '关闭预览' }).click()
  const lines = studio.locator('.cm-failure-line-runtime')
  await expect(lines).toHaveText(['V2:FROMOPEN;', 'V3:FINANCE(41);'])
  await expect(lines.locator('.cm-lintRange-error').first()).toBeVisible()
  await expect(studio.locator('.status-validation')).toHaveText('语法可解析 · 2 行无法渲染')
  const row = studio.locator('.problem-row.error').filter({ hasText: '第 2 行' })
  const column = runtimeSource.split('\n')[1]!.indexOf('FROMOPEN') + 1
  expect(column).toBe(4)
  await expect(row.locator('.problem-at')).toHaveText(`第 2 行 第 ${column} 列`)
  await row.click()
  await expect(studio.locator('.cm-locate-flash')).toHaveText('V2:FROMOPEN;')
  await expect(studio.locator('.status-position')).toHaveText(`行 2，列 ${column}`)
  await page.screenshot({ path: evidencePath('ux-preview-failure-lines.png') })
  await validate(studio, 'V:CLOSE;')
  await expect(lines).toHaveCount(0)
  await expect(studio.locator('.problem-row.error')).toHaveCount(0)
  await expect(studio.locator('.status-validation')).toHaveText('语法通过')
})

test('唯一的预览失败行位置未知时，工作台报错但不定位或标亮源码', async ({ page }) => {
  const studio = await draft(page, '副图', 'light')
  await validate(studio, 'V1:VOL;\nV2:FROMOPEN;\nV3:CLOSE;')
  await studio.getByRole('tab', { name: '说明与参数' }).click()
  await page.route('**/api/formulas/preview', async route => {
    const response = await route.fetch()
    const result: FormulaPreviewResult = await response.json()
    // 保留真实求值和输出，仅模拟引擎没有给这条诊断附带位置。
    const call = result.unsupported?.[0]
    if (call) { call.line = null; call.column = null }
    await route.fulfill({ response, json: result })
  }, { times: 1 })
  const win = await openIndependentPreview(page, studio, stock)
  const notice = win.locator('.preview-window-unsupported')
  await expect(notice.locator('.preview-window-dependency-head')).toContainText('有 1 行出错或受上游影响、已留空')
  await expect(notice.locator('li')).toContainText('位置未知')
  await expect(win.getByRole('alert').filter({ hasText: '公式求值失败' })).toHaveCount(0)
  await win.getByRole('button', { name: '关闭预览' }).click()

  const summary = '语法可解析 · 1 行无法渲染（1 行位置未知）'
  await expect(studio.locator('.status-validation')).toHaveText(summary)
  await expect(studio.locator('.validation-grid dd.error')).toHaveText(summary)
  const row = studio.locator('.problem-row.error')
  await expect(row).toBeVisible()
  await expect(row).toContainText('位置未知')
  await expect(row).toBeDisabled()
  await expect(row.locator('.problem-at')).toHaveCount(0)
  await expect(studio.locator('.cm-failure-line, .cm-lintRange-error')).toHaveCount(0)
  await page.screenshot({ path: evidencePath('ux-preview-unknown-location.png') })
})

test('旧预览回执迟到不能盖掉新草稿的整式失败', async ({ page }) => {
  const studio = await draft(page)
  await validate(studio, runtimeSource)
  let release!: () => void, received!: () => void
  const hold = new Promise<void>(r => { release = r }), fetched = new Promise<void>(r => { received = r })
  // 只延迟真实回执，不造公式输出。新旧请求都在同一份独立行情快照上求值。
  await page.route('**/api/formulas/preview', async route => {
    if (route.request().postDataJSON().source !== runtimeSource) { await route.continue(); return }
    const actual = await route.fetch()
    received()
    await hold
    await route.fulfill({ response: actual })
  })
  const lateResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas/preview' && r.request().postDataJSON().source === runtimeSource)
  try {
    const win = await openIndependentPreview(page, studio, stock)
    await fetched
    await win.getByRole('button', { name: '关闭预览' }).click()
    await validate(studio, 'M:UNKNOWNFN(CLOSE,2);')
    await studio.getByRole('button', { name: '打开预览', exact: true }).click()
    await expect(win.getByRole('alert').filter({ hasText: '公式求值失败' })).toContainText('UNKNOWNFN')
    release()
    expect((await (await lateResponse).json()).unsupported).toHaveLength(2)
    await win.getByRole('button', { name: '关闭预览' }).click()
    await expect(studio.locator('.problem-row.error')).toContainText('UNKNOWNFN')
    await expect(studio.locator('.cm-failure-line')).toHaveCount(0)
    await expect(studio.locator('.status-validation')).toHaveText('预览失败 · 请查看问题列表')
  } finally { release() }
})

type Probe = {
  viewportMetrics(): { bar: number; range: { from: number; to: number } }
  yAxisRange(): { from: number; to: number } | null
  bars(): { high: number; low: number }[]
  formulaEdges(name: string): { last: number | null } | null
}
function metrics(page: Page) {
  return page.evaluate(() => {
    const probe = (window as unknown as { __trainerChart: Probe }).__trainerChart
    const { bar, range } = probe.viewportMetrics(), axis = probe.yAxisRange()!
    const bars = probe.bars().slice(range.from, range.to)
    const low = Math.min(...bars.map(b => b.low)), high = Math.max(...bars.map(b => b.high))
    return { bar, span: axis.to - axis.from, low, high, from: axis.from, to: axis.to, ratio: (axis.to - axis.from) / (high - low) }
  })
}
function zeroMounted(page: Page, id: number) {
  return page.evaluate(id => (window as unknown as { __trainerChart?: Probe }).__trainerChart?.formulaEdges('FORMULA_' + id + '_1')?.last, id)
}

test('预览主图只适配可见价格：原生纵轴手势、body 导航和周期均生效', async ({ page }) => {
  const studio = await draft(page, '主图', 'dark')
  await validate(studio, chartSource)
  const win = await openIndependentPreview(page, studio, stock)
  await expect.poll(() => zeroMounted(page, -1)).toBe(0)
  await expect.poll(async () => (await metrics(page)).ratio).toBeLessThanOrEqual(1.6)
  const before = await metrics(page)
  expect(before.high).toBeGreaterThan(before.low)
  expect(before.from).toBeLessThanOrEqual(before.low)
  expect(before.to).toBeGreaterThanOrEqual(before.high)
  await test.info().attach('预览主图可见价格带', { body: JSON.stringify(before), contentType: 'application/json' })
  const host = (await win.locator('.chart-host').boundingBox())!
  const axis = { x: host.x + host.width - 20, y: host.y + 70 }
  await page.mouse.move(axis.x, axis.y)
  await page.mouse.wheel(0, -240)
  await expect.poll(async () => Math.abs((await metrics(page)).span - before.span)).toBeGreaterThan(.001)
  await page.mouse.dblclick(axis.x, axis.y)
  await expect.poll(async () => Math.abs((await metrics(page)).span - before.span)).toBeLessThan(.001)
  await page.mouse.click(host.x + host.width / 2, host.y + 72)
  // 有些 Edge 版本点击画布会聚焦图表 DIV；点击窗外非控件标题明确把焦点交给 body。
  await studio.locator('.studio-brand h1').click()
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('BODY')
  await page.keyboard.press('ArrowUp')
  await expect.poll(async () => (await metrics(page)).bar).toBeGreaterThan(before.bar)
  await page.keyboard.press(']')
  await expect(win.getByRole('button', { name: '周K' })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => zeroMounted(page, -1)).toBe(0)
  await page.screenshot({ path: evidencePath('ux-preview-price-band.png') })
  await page.keyboard.press('Escape')
  await expect(win).toHaveCount(0)
})

test('训练主图同样收轴', async ({ page }) => {
  const id = await createFormula(page, testFormulas[0], 'main', chartSource)
  await trainingChart(page)
  await choosePaneIndicator(page, '主图', testFormulas[0])
  await expect.poll(() => zeroMounted(page, id)).toBe(0)
  await expect.poll(async () => (await metrics(page)).ratio).toBeLessThanOrEqual(1.6)
  const m = await metrics(page)
  expect(m.high).toBeGreaterThan(m.low)
  expect(m.ratio).toBeLessThanOrEqual(1.6)
  expect(m.from).toBeGreaterThan(0)
  await test.info().attach('training main chart price-band metrics', { body: JSON.stringify(m), contentType: 'application/json' })
  await page.screenshot({ path: evidencePath('ux-training-main-price-band.png') })
})

test('训练副图只显示角标，全部失败明细可滚动、关闭、忽略与重新挂载', async ({ page }) => {
  const n = 24, name = testFormulas[1]
  await createFormula(page, name, 'sub', Array.from({ length: n }, (_, i) => 'V' + (i + 1) + ':FROMOPEN;').join('\n'))
  await trainingChart(page)
  await choosePaneIndicator(page, '副图 1', name)
  const badge = page.getByRole('button', { name: /副图 1 · 24 行不生效/ })
  await expect(badge).toBeVisible()
  await page.screenshot({ path: evidencePath('ux-pane-badge-collapsed.png') })
  expect((await badge.boundingBox())!.height).toBeLessThanOrEqual(28)
  expect(await badge.evaluate(el => getComputedStyle(el).pointerEvents)).not.toBe('none')
  await badge.click()
  const panel = page.getByRole('dialog', { name: /副图 1 · 24 行不生效/ })
  await expect(panel).toBeVisible()
  await expect(badge).toHaveAttribute('aria-expanded', 'true')
  await expect(panel.locator('li')).toHaveCount(n)
  await expect(panel.locator('li').last()).toContainText('第 24 行')
  expect(await panel.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
  await panel.hover()
  await page.mouse.wheel(0, 1500)
  await expect.poll(() => panel.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  await expect(panel.locator('li').last()).toBeInViewport()
  await panel.getByRole('button', { name: '关闭' }).click()
  await expect(panel).toBeHidden()
  await badge.click()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(badge).toBeFocused()
  await badge.click()
  await page.screenshot({ path: evidencePath('ux-training-pane-notice.png') })
  await page.locator('.training-current-date').click()
  await expect(panel).toBeHidden()
  await badge.click()
  await panel.getByRole('button', { name: '不再提示' }).click()
  await expect(badge).toHaveCount(0)
  await choosePaneIndicator(page, '副图 1', '成交量 VOL')
  await choosePaneIndicator(page, '副图 1', name)
  await expect(badge).toBeVisible()
})
