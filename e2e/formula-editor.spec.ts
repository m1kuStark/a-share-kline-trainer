import { expect, test, type Locator, type Page } from '@playwright/test'
import { evidencePath } from './runtime'
import { clickLockedStudioEntry, openStudio } from './support/formula-studio'

async function clearTraining(page: Page) {
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).status()).toBe(200)
}
test.beforeEach(async ({ page }) => { await clearTraining(page); await page.setViewportSize({ width: 1440, height: 1020 }) })
test.afterEach(({ page }) => clearTraining(page))

async function draft(page: Page, source: string, mode: 'light' | 'dark' = 'light') {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '创建训练', exact: true })).toBeVisible()
  const theme = page.locator('.theme-toggle')
  const target = mode === 'light' ? '切换到深色主题' : '切换到浅色主题'
  if (await theme.getAttribute('aria-label') !== target) await theme.click()
  await expect(theme).toHaveAttribute('aria-label', target)
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: '+ 副图', exact: true }).click()
  const code = studio.getByLabel('公式源码', { exact: true })
  await code.fill(source)
  await code.press('Control+Home')
  await expect(code.locator('.cm-line').first()).toHaveText(source.split('\n')[0])
  return code
}

async function selectedText(page: Page) {
  return page.evaluate(() => {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed) return ''
    const lines = [...document.querySelectorAll<HTMLElement>('.formula-code-editor .cm-line')]
    const offset = (node: Node, nodeOffset: number): number | null => {
      const element = node instanceof Element ? node : node.parentElement
      const line = element?.closest<HTMLElement>('.cm-line')
      const index = line ? lines.indexOf(line) : -1
      if (index < 0) return null
      const range = document.createRange()
      range.selectNodeContents(line)
      range.setEnd(node, nodeOffset)
      const local = range.toString().length
      return lines.slice(0, index).reduce((sum, item) => sum + item.textContent!.length + 1, 0) + local
    }
    const anchor = offset(selection.anchorNode!, selection.anchorOffset)
    const focus = offset(selection.focusNode!, selection.focusOffset)
    if (anchor == null || focus == null) return selection.toString()
    const source = lines.map(line => line.textContent ?? '').join('\n')
    return source.slice(Math.min(anchor, focus), Math.max(anchor, focus))
  })
}
async function point(locator: Locator, dx?: number) {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return { x: box!.x + (dx ?? box!.width / 2), y: box!.y + box!.height / 2 }
}
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
}
async function selectionRect(page: Page) {
  return page.locator('.cm-search-current').first().evaluate(el => {
    const rect = el.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  })
}
async function editorSource(code: Locator) { return (await code.locator('.cm-line').allInnerTexts()).join('\n') }

async function expectVisibleInlineSelection(page: Page, line: Locator) {
  const text = await selectedText(page)
  expect(text.length).toBeGreaterThan(0)
  expect(text.length).toBeLessThan((await line.innerText()).length)
  const rect = page.locator('.cm-selectionLayer .cm-selectionBackground').first()
  await expect(rect).toBeVisible()
  const metrics = await rect.evaluate(el => {
    const box = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return { width: box.width, height: box.height, background: style.backgroundColor, opacity: Number(style.opacity) }
  })
  expect(metrics.width).toBeGreaterThan(0)
  expect(metrics.height).toBeGreaterThan(0)
  expect(metrics.background).not.toBe('transparent')
  expect(metrics.opacity).toBeGreaterThan(0)
  const box = (await rect.boundingBox())!
  const pixels = await page.evaluate(async bytes => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
    const ctx = new OffscreenCanvas(image.width, 1).getContext('2d')!
    ctx.drawImage(image, 0, 0)
    const pixel = (x: number) => Array.from(ctx.getImageData(x, 0, 1, 1).data.slice(0, 3))
    return [pixel(4), pixel(image.width - 4)]
  }, Array.from(await page.screenshot({ clip: {
    x: Math.round(box.x), y: Math.round(box.y) + 2,
    width: Math.ceil(box.width) + 16, height: 1,
  } })))
  expect(pixels[0]).not.toEqual(pixels[1])
}

const inlineSource = '均线:MA(CLOSE, 12) + MA(OPEN, 6), COLORRED;'
for (const mode of ['light', 'dark'] as const) {
  test(`inline mouse selection is visible on the active line · ${mode}`, async ({ page }) => {
    const code = await draft(page, `${inlineSource}\n参考:MA(CLOSE, 5);\n差值:CLOSE - OPEN;`, mode)
    const line = code.locator('.cm-line').first()
    await expect(line).toHaveClass(/cm-activeLine/)
    await drag(page, await point(line, 46), await point(line, 192))
    await expect(line).toHaveClass(/cm-activeLine/)
    const text = await selectedText(page)
    await expectVisibleInlineSelection(page, line)
    await page.screenshot({ path: evidencePath(`selection-${mode}.png`), animations: 'disabled' })
    await code.press('Control+f')
    await expect(page.getByRole('searchbox', { name: '查找' })).toHaveValue(text)
    await page.keyboard.press('Escape')
  })
}

test('line-number click, drag, shift-click, and outside auto-scroll select complete source lines', async ({ page }) => {
  const lines = Array.from({ length: 100 }, (_, index) => `公式${index + 1}:CLOSE + ${index + 1};`)
  const source = lines.join('\n')
  const code = await draft(page, source)
  const gutters = page.locator('.formula-code-editor .cm-lineNumbers .cm-gutterElement')
  const gutter = (number: number) => gutters.filter({ hasText: new RegExp('^' + number + '$') }).first()
  await drag(page, await point(gutter(17)), await point(gutter(20)))
  await expect.poll(() => selectedText(page)).toBe(lines.slice(16, 20).join('\n'))
  await page.screenshot({ path: evidencePath('line-number-drag.png'), animations: 'disabled' })
  await gutter(6).click()
  await expect.poll(() => selectedText(page)).toBe(lines[5])
  await gutter(9).click({ modifiers: ['Shift'] })
  await expect.poll(() => selectedText(page)).toContain(lines[8])

  const scroller = page.locator('.formula-code-editor .cm-scroller')
  await scroller.evaluate(el => { el.scrollTop = 0 })
  const before = await scroller.evaluate(el => el.scrollTop)
  const first = await point(gutter(4))
  const viewport = await scroller.boundingBox()
  expect(viewport).not.toBeNull()
  await page.mouse.move(first.x, first.y)
  await page.mouse.down()
  await page.mouse.move(first.x, viewport!.y + viewport!.height + 80, { steps: 18 })
  await expect.poll(() => scroller.evaluate(el => el.scrollTop), { timeout: 5000 }).toBeGreaterThan(before)
  await expect.poll(async () => (await selectedText(page)).split('\n').length, { timeout: 5000 }).toBeGreaterThan(4)
  await page.mouse.up()
})

test('triple click selects a line and Tab/Shift+Tab indent source without leaving the editor', async ({ page }) => {
  const source = 'A:CLOSE;\nB:OPEN;\nC:HIGH;'
  const code = await draft(page, source)
  const secondLine = code.locator('.cm-line').nth(1)
  const target = await point(secondLine, 48)
  await page.mouse.click(target.x, target.y, { clickCount: 3 })
  await expect.poll(() => selectedText(page)).toBe('B:OPEN;')
  await code.press('Control+a')
  await code.press('Tab')
  await expect.poll(() => editorSource(code)).toBe('  A:CLOSE;\n  B:OPEN;\n  C:HIGH;')
  await expect(code).toBeFocused()
  await code.press('Shift+Tab')
  await expect.poll(() => editorSource(code)).toBe(source)
  await expect(code).toBeFocused()
})

test('search selection remains visible over runtime and downstream failure lines', async ({ page }) => {
  test.setTimeout(120_000)
  const source = 'P0:=41;\nA:=NOSUCHNAME+1;\nB:=A+1;\nC:FROMOPEN;'
  const code = await draft(page, source)
  await page.getByRole('searchbox', { name: '预览证券代码或名称' }).fill('600519')
  await page.getByRole('button', { name: '打开预览', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '独立预览窗口' })
  await expect(preview).toBeVisible()
  await expect(preview.locator('.preview-window-unsupported')).toContainText('有 3 行', { timeout: 60000 })
  await expect(code.locator('.cm-line').nth(1)).toHaveClass(/cm-failure-line-runtime/)
  await expect(code.locator('.cm-line').nth(2)).toHaveClass(/cm-failure-line-downstream/)
  await preview.getByRole('button', { name: '关闭预览' }).click()
  const failingLine = code.locator('.cm-line').nth(1)
  await drag(page, await point(failingLine, 25), await point(failingLine, 88))
  await expect(failingLine).toHaveClass(/cm-activeLine/)
  await expect(failingLine).toHaveClass(/cm-failure-line-runtime/)
  await expectVisibleInlineSelection(page, failingLine)
  await page.screenshot({ path: evidencePath('failure-line-selection.png'), animations: 'disabled' })
})
for (const mode of ['light', 'dark'] as const) {
  test(`Chinese search and replace panel · ${mode}`, async ({ page }) => {
    const longComment = `{${'editor-scrollbar '.repeat(30)}}`
    const source = `A:MA(CLOSE, 5);\nB:MA(CLOSE, 5);\nC:ma(close, 5);\n${longComment}`
    const code = await draft(page, source, mode)
    await code.press('Control+f')
    const panel = page.getByRole('search', { name: '在公式源码中查找' })
    const search = page.getByRole('searchbox', { name: '查找' })
    await expect(panel).toBeVisible()
    await expect(search).toHaveValue('')
    await search.fill('MA')
    await expect(panel).toContainText('第 1 个，共 3 个')
    await expect(page.locator('.cm-search-match')).toHaveCount(3)
    await expect(page.locator('.cm-search-current')).toHaveCount(1)
    for (const label of ['区分大小写', '全字匹配', '使用正则', '上一个', '下一个']) {
      await expect(page.getByRole('button', { name: label })).toBeVisible()
    }
    const caseButton = page.getByRole('button', { name: '区分大小写' })
    await page.keyboard.press('Alt+c'); await expect(caseButton).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Alt+c'); await expect(caseButton).toHaveAttribute('aria-pressed', 'false')
    const wordButton = page.getByRole('button', { name: '全字匹配' })
    await page.keyboard.press('Alt+w'); await expect(wordButton).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Alt+w'); await expect(wordButton).toHaveAttribute('aria-pressed', 'false')
    const regexButton = page.getByRole('button', { name: '使用正则' })
    await page.keyboard.press('Alt+r'); await expect(regexButton).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Alt+r'); await expect(regexButton).toHaveAttribute('aria-pressed', 'false')
    expect(await page.locator('body').innerText()).not.toMatch(/find|next|previous|match case|by word|replace all/i)
    await page.screenshot({ path: evidencePath(`search-${mode}.png`), animations: 'disabled' })
    const panelBox = (await panel.boundingBox())!
    const scrollBar = page.locator('.formula-code-editor .cm-hscroll')
    await expect(scrollBar).toBeVisible()
    const scrollBox = (await scrollBar.boundingBox())!
    expect(panelBox.y + panelBox.height).toBeLessThan(scrollBox.y)

    await search.press('Enter')
    await expect(panel).toContainText('第 2 个，共 3 个')
    const second = await selectionRect(page)
    await search.press('Shift+Enter')
    await expect(panel).toContainText('第 1 个，共 3 个')
    const first = await selectionRect(page)
    expect(second?.y).not.toBe(first?.y)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(code).toBeFocused()
    const closedFirst = await selectionRect(page)
    await code.press('F3')
    const closedNext = await selectionRect(page)
    expect(closedNext?.y).not.toBe(closedFirst?.y)
    await code.press('Shift+F3')
    const closedPrevious = await selectionRect(page)
    expect(closedPrevious?.y).toBe(closedFirst?.y)

    await code.press('Control+h')
    await expect(page.getByRole('textbox', { name: '替换' })).toBeVisible()
    await expect(page.getByRole('button', { name: '全部替换' })).toBeVisible()
    await page.screenshot({ path: evidencePath(`search-replace-${mode}.png`), animations: 'disabled' })
    await search.fill('MA')
    await page.getByRole('textbox', { name: '替换' }).fill('EMA')
    await page.getByRole('button', { name: '全部替换' }).click()
    await expect(panel).toContainText('已替换 3 处')
    await expect(code).toContainText('A:EMA(CLOSE, 5);')
    await expect(code).toContainText('C:EMA(close, 5);')

    await page.getByRole('button', { name: '使用正则' }).click()
    await search.fill('(')
    await expect(panel).toContainText('正则表达式无效')
    await expect(page.getByRole('button', { name: '全部替换' })).toBeDisabled()
    expect(await editorSource(code)).toContain('A:EMA(CLOSE, 5);')
  })
}

test('built-in formula source remains searchable while replacement controls stay disabled', async ({ page }) => {
  await page.goto('/')
  const studio = await openStudio(page)
  await studio.locator('.library-row').filter({ hasText: 'MA_BULL_MAIN' }).click()
  const code = studio.getByLabel('公式源码', { exact: true })
  await expect(code).toHaveAttribute('contenteditable', 'false')
  await code.focus()
  await expect(code).toBeFocused()
  await page.keyboard.press('Control+f')
  const panel = page.getByRole('search', { name: '在公式源码中查找' })
  await expect(panel).toBeVisible()
  const search = page.getByRole('searchbox', { name: '查找' })
  await search.fill('MA')
  const count = panel.locator('.formula-search-count')
  await expect(count).not.toContainText('无结果')
  for (const [shortcut, name] of [['Alt+c', '区分大小写'], ['Alt+w', '全字匹配'], ['Alt+r', '使用正则']]) {
    const option = panel.getByRole('button', { name })
    await page.keyboard.press(shortcut)
    await expect(option).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press(shortcut)
    await expect(option).toHaveAttribute('aria-pressed', 'false')
  }
  await page.keyboard.press('Control+h')
  for (const control of [
    panel.getByRole('textbox', { name: '替换' }),
    panel.getByRole('button', { name: '替换', exact: true }),
    panel.getByRole('button', { name: '全部替换' }),
  ]) {
    await expect(control).toBeDisabled()
    await expect(control).toHaveAttribute('title', '内置公式只读，不能替换')
  }
  await page.keyboard.press('Enter')
  await expect(count).toHaveText(/^第 2 个，共 \d+ 个$/)
  await expect(search).toBeFocused()
  await page.keyboard.press('Shift+Enter')
  await expect(count).toHaveText(/^第 1 个，共 \d+ 个$/)
  await panel.getByRole('button', { name: '收起替换' }).click()
  await panel.getByRole('button', { name: '展开替换' }).click()
  await expect(search).toBeFocused()
  await page.screenshot({ path: evidencePath('search-readonly.png'), animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(code).toBeFocused()
  await code.locator('.cm-line').first().click()
  await page.keyboard.press('Control+h')
  await expect(panel).toBeVisible()
  await expect(search).toBeFocused()
})
test('training-lock notice auto-dismisses, resets on repeat, closes manually, and clears when training ends', async ({ page }) => {
  const start = await page.request.post('/api/trainings', { data: {
    code: '600519', tier: '1M', start_date: '2025-01-02', initial_cash: 1000000, clock_mode: 'close_only',
  } })
  expect(start.status()).toBe(201)
  await page.goto('/')
  const alert = page.getByRole('alert').filter({ hasText: '训练进行中不能使用公式 IDE；训练结束后或退出模拟训练模式后才能使用公式 IDE。' })
  await clickLockedStudioEntry(page)
  await expect(alert).toBeVisible()
  await expect(alert).toBeHidden({ timeout: 7500 })
  await clickLockedStudioEntry(page)
  await expect(alert).toBeVisible()
  await page.getByRole('button', { name: '关闭提示' }).click()
  await expect(alert).toHaveCount(0)
  await clickLockedStudioEntry(page)
  await expect(alert).toBeVisible()
  await page.getByRole('button', { name: '放弃训练' }).click()
  await page.getByRole('button', { name: '确认放弃' }).click()
  await expect(page.getByRole('heading', { name: '创建训练', exact: true })).toBeVisible()
  await expect(alert).toHaveCount(0)
})
