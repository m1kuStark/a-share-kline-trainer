import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

const panel = (page: Page) => page.locator('.text-edit-panel')
const editor = (page: Page) => panel(page).getByRole('textbox', { name: '标注内容' })
const tool = (page: Page, name: string) => page.locator('.draw-toolbar').getByRole('button', { name, exact: true })
const save = (page: Page) => panel(page).getByRole('button', { name: '确定' }).click()
const drawings = (page: Page) => page.evaluate(() => (window as any).__trainerChart.drawings())
const shot = (page: Page, name: string) => page.screenshot({ path: evidencePath(`1218-${name}.png`) })

test.beforeEach(async ({ page }) => {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const response = await page.request.post('/api/trainings', {
    data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000 },
  })
  expect(response.status()).toBe(201)
  await page.addInitScript(() => {
    localStorage.setItem('trainer.drawToolbarMode.v1', JSON.stringify('panel'))
    localStorage.setItem('trainer.drawToolbar.position.v1', JSON.stringify({ x: 1112, y: 120 }))
  })
  await page.goto('/')
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await expect(page.locator('.loading-dot')).not.toBeVisible()
  await expect.poll(() => page.evaluate(() => !!(window as any).__trainerChart?.bars?.().length)).toBe(true)
  await page.getByRole('combobox', { name: '吸附', exact: true }).selectOption({ label: '关闭' })
})

async function place(page: Page, x = .36) {
  if (!await tool(page, '文本').isVisible()) await page.locator('.other-tools-toggle').click()
  await tool(page, '文本').click()
  const point = await page.evaluate(x => {
    const rect = document.querySelector('.chart-host')!.getBoundingClientRect()
    const pane = (window as any).__trainerChart.panes().find((p: any) => p.name === 'candle_pane')
    return { x: rect.left + pane.width * x, y: rect.top + pane.top + pane.height * .46 }
  }, x)
  await page.mouse.click(point.x, point.y)
  await expect(panel(page)).toBeVisible()
}

async function edit(page: Page) {
  const point = await page.evaluate(() => {
    const rect = document.querySelector('.chart-host')!.getBoundingClientRect()
    const anchor = (window as any).__trainerChart.geometry()[0].anchors[0]
    return { x: rect.left + anchor.x, y: rect.top + anchor.y }
  })
  await page.mouse.click(point.x, point.y, { button: 'right' })
  await page.locator('.ctx-menu').getByRole('button', { name: /编辑/ }).click()
  await expect(panel(page)).toBeVisible()
}

test('1218 first keystroke reaches new text and subsequent editors without a focus click', async ({ page }) => {
  const date = await page.locator('.training-current-date').innerText()
  await place(page)
  await page.keyboard.press('b')
  await expect(editor(page)).toHaveValue('b')
  await expect(editor(page)).toBeFocused()
  await page.keyboard.insertText(' 区间标注')
  await shot(page, 'first-key')
  await save(page)
  await edit(page)
  await page.keyboard.press('s')
  await expect(editor(page)).toHaveValue('b 区间标注s')
  await expect(editor(page)).toBeFocused()
  await shot(page, 'edit-key')
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await place(page, .55)
  await page.keyboard.insertText('第二条')
  await expect(editor(page)).toHaveValue('第二条')
  await page.keyboard.press('Escape')
  expect((await drawings(page)).map((d: any) => d.extendData.text)).toEqual(['b 区间标注'])
  expect(await page.locator('.training-current-date').innerText()).toBe(date)
  await expect(page.locator('.trade-marker-badge')).toHaveCount(0)
})

const collapse = (page: Page) => panel(page).getByRole('checkbox', { name: '收起为图标' })
const reader = (page: Page) => page.getByRole('dialog', { name: '标注全文' })
const body = '  观察记录\n<b>不是标签</b>\n' + '保留原文。'.repeat(180) + '\n最后一行  '

async function iconCenter(page: Page) {
  return page.evaluate(() => {
    const chart = (window as any).__trainerChart
    const rect = document.querySelector('.chart-host')!.getBoundingClientRect()
    const [a, , b] = chart.geometry()[0].polygon
    const x = rect.left + (a.x + b.x) / 2, y = rect.top + (a.y + b.y) / 2
    return { x, y, width: b.x - a.x, height: b.y - a.y, hit: chart.hitTest(x, y) }
  })
}

async function readIcon(page: Page) {
  const point = await iconCenter(page)
  expect(point).toMatchObject({ width: 22, height: 22, hit: (await drawings(page))[0].id })
  await page.mouse.click(point.x, point.y)
  await expect(reader(page)).toBeVisible()
  expect(await reader(page).locator('p').textContent()).toBe(body)
  await expect(reader(page).locator('b')).toHaveCount(0)
  await expect(panel(page)).toHaveCount(0)
  return point
}

test('1218 remembers confirmed collapse but not cancellation and restores each mode with undo and reload', async ({ page }) => {
  test.setTimeout(90_000)
  await place(page)
  await expect(collapse(page)).not.toBeChecked()
  await page.keyboard.insertText(body)
  await save(page)
  const original = await drawings(page)
  expect(original[0].extendData.text).toBe(body)
  await edit(page)
  await collapse(page).check()
  await shot(page, 'collapse-edit')
  await save(page)
  const collapsed = await drawings(page)
  expect(collapsed).toEqual([{ ...original[0], extendData: { ...original[0].extendData, collapsed: true } }])
  await page.mouse.move(10, 10)
  await shot(page, 'icon')
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  const puts: string[] = []
  page.on('request', req => { if (req.method() === 'PUT' && req.url().endsWith('/drawings')) puts.push(req.url()) })
  const point = await readIcon(page)
  const text = reader(page).locator('p')
  await shot(page, 'read')
  await text.hover()
  await page.mouse.wheel(0, 2000)
  await expect.poll(() => text.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2)
  await page.keyboard.press('Escape')
  await expect(reader(page)).toHaveCount(0)
  await readIcon(page)
  await page.keyboard.press('b')
  await page.keyboard.press('Delete')
  await expect(reader(page)).toBeVisible()
  await expect(page.locator('.trade-marker-badge')).toHaveCount(0)
  await page.mouse.click(point.x - 75, point.y)
  await expect(reader(page)).toHaveCount(0)
  expect(await drawings(page)).toEqual(collapsed)
  expect(puts).toEqual([])
  await tool(page, '撤销').click()
  await expect.poll(() => drawings(page)).toEqual(original)
  await tool(page, '重做').click()
  await expect.poll(() => drawings(page)).toEqual(collapsed)
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!(window as any).__trainerChart?.bars?.().length)).toBe(true)
  await expect.poll(() => drawings(page)).toEqual(collapsed)
  await readIcon(page)
  await page.keyboard.press('Escape')
  await place(page, .52)
  await expect(collapse(page)).toBeChecked()
  await collapse(page).uncheck()
  await page.keyboard.press('Escape')
  await place(page, .52)
  await expect(collapse(page)).toBeChecked()
  await page.keyboard.press('Escape')
  await edit(page)
  await expect(editor(page)).toHaveValue(body)
  await collapse(page).uncheck()
  await save(page)
  await expect.poll(() => drawings(page)).toEqual(original)
  await place(page, .52)
  await expect(collapse(page)).not.toBeChecked()
  await page.keyboard.press('Escape')
})

test('1218 only the 22px icon reads, not the anchor or outline tolerance around it', async ({ page }) => {
  await place(page)
  await page.keyboard.insertText('命中边界')
  await collapse(page).check()
  await save(page)
  const { x, y, width, height, hit } = await iconCenter(page)
  expect([width, height, hit]).toEqual([22, 22, (await drawings(page))[0].id])
  const hitAt = (dx: number, dy: number) => page.evaluate(([px, py]) =>
    (window as any).__trainerChart.hitTest(px, py), [x + dx, y + dy])
  for (const dx of [-11, 11]) expect(await hitAt(dx, 0)).toBe(hit)
  // For [100,122], the first two probes are x=95 and 127. The last one is near the anchor.
  for (const [dx, dy] of [[-16, 0], [16, 0], [0, -16], [0, 16], [-16, -11]] as const) {
    expect(await hitAt(dx, dy)).toBeNull()
    await page.mouse.click(x + dx, y + dy)
    await expect(reader(page)).toHaveCount(0)
  }
  await page.mouse.click(x, y)
  await expect(reader(page)).toBeVisible()
})

test('1218 single confirmation remembers an unchanged mode and bulk edits leave the default alone', async ({ page }) => {
  test.setTimeout(60_000)
  await place(page)
  await page.keyboard.insertText('第一条')
  await collapse(page).check()
  await save(page)
  const first = await iconCenter(page)
  await place(page, .60)
  await page.keyboard.insertText('第二条')
  await collapse(page).uncheck()
  await save(page)
  const second = await page.evaluate(id => {
    const rect = document.querySelector('.chart-host')!.getBoundingClientRect()
    const anchor = (window as any).__trainerChart.geometry().find((item: any) => item.id !== id).anchors[0]
    return { x: rect.left + anchor.x, y: rect.top + anchor.y }
  }, first.hit)
  await page.mouse.click(first.x, first.y, { button: 'right' })
  await page.locator('.ctx-menu').getByRole('button', { name: /编辑/ }).click()
  await expect(collapse(page)).toBeChecked()
  await save(page)
  await place(page, .48)
  await expect(collapse(page)).toBeChecked()
  await page.keyboard.press('Escape')
  await tool(page, '多选').click()
  await page.mouse.click(first.x, first.y)
  await page.mouse.click(second.x, second.y)
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.selectedCount())).toBe(2)
  await page.mouse.click(first.x, first.y, { button: 'right' })
  await page.locator('.ctx-menu').getByRole('button', { name: /编辑/ }).click()
  const bulk = page.locator('.overlay-edit-panel')
  await expect(bulk).toBeVisible()
  await bulk.locator('.edit-tabs button').first().click()
  await expect(bulk.locator('textarea')).toHaveValue('第一条')
  await bulk.getByRole('checkbox', { name: '收起为图标' }).uncheck()
  await bulk.getByRole('button', { name: '确定' }).click()
  await expect.poll(async () => (await drawings(page)).map((d: any) => d.extendData.collapsed)).toEqual([false, false])
  await tool(page, '多选').click()
  await place(page, .48)
  await expect(collapse(page)).toBeChecked()
  await page.keyboard.press('Escape')
})

test('1218 dragging and multiselecting the icon do not open the reader or lose its mode', async ({ page }) => {
  await place(page)
  await page.keyboard.insertText('移动测试')
  await collapse(page).check()
  await save(page)
  const before = (await drawings(page))[0]
  const point = await iconCenter(page)
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  await page.mouse.move(point.x + 84, point.y + 32, { steps: 8 })
  await page.mouse.up()
  await expect(reader(page)).toHaveCount(0)
  await expect.poll(async () => (await drawings(page))[0].points).not.toEqual(before.points)
  const moved = await iconCenter(page)
  await tool(page, '多选').click()
  await page.mouse.click(moved.x, moved.y)
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.selectedCount())).toBe(1)
  await expect(reader(page)).toHaveCount(0)
  expect((await drawings(page))[0].extendData).toEqual(before.extendData)
})

test('1218 recorded icon reads offline without editing or leaking across replay days', async ({ page }) => {
  test.setTimeout(90_000)
  await page.getByRole('button', { name: '推进下一日', exact: true }).click()
  await expect(page.locator('.training-current-date')).toContainText('2025-01-03')
  await place(page)
  await page.keyboard.insertText(body)
  await collapse(page).check()
  await save(page)
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出录制', exact: true }).click()
  const file = evidencePath('1218-annotation.json.gz')
  await (await download).saveAs(file)
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  // The library resolves local entries via GET /api/trainings/:id before playback.
  // Wait for this row to be identified before testing a completely offline import.
  await expect(page.locator('[data-recording-source="local"] .recording-item-brief').filter({hasText:'600519'}).first()).toBeVisible()
  const reads: string[] = []
  page.on('request', req => {
    const path = new URL(req.url()).pathname
    if (req.method() === 'GET' && /^\/api\/(trainings|trades|trade-notes|notes)(\/|$)/.test(path)) reads.push(path)
  })
  await page.route('**/api/**', route => route.abort())
  await page.getByLabel('导入录制', { exact: true }).setInputFiles(file)
  await expect(page.getByRole('button', { name: '关闭回放' })).toBeVisible()
  const writes: string[] = []
  page.on('request', req => {
    if (req.url().includes('/api/trainings') && req.method() !== 'GET') writes.push(req.url())
  })
  await page.getByRole('button', { name: '跳到最后一天' }).click()
  await expect.poll(() => page.evaluate(() => !!(window as any).__trainerChart?.bars?.().length)).toBe(true)
  await expect.poll(() => drawings(page)).toHaveLength(1)
  const before = await drawings(page)
  await page.getByRole('button', { name: '切换到浅色主题' }).click()
  const point = await readIcon(page)
  await shot(page, 'replay-light')
  await page.keyboard.press('Escape')
  await expect(reader(page)).toHaveCount(0)
  await page.mouse.click(point.x, point.y, { button: 'right' })
  await expect(page.locator('.ctx-menu,.text-edit-panel')).toHaveCount(0)
  await page.keyboard.press('Delete')
  expect(await drawings(page)).toEqual(before)
  await readIcon(page)
  await page.getByRole('button', { name: '回到第一天' }).click()
  await expect(reader(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: '回到第一天' })).toBeDisabled()
  await expect.poll(() => page.evaluate(() => !!(window as any).__trainerChart?.bars?.().length)).toBe(true)
  await expect.poll(() => drawings(page)).toHaveLength(0)
  expect(writes).toEqual([])
  expect(reads).toEqual([])
})
