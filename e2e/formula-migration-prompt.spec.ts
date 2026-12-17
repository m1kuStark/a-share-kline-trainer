import { expect, test, type Page } from '@playwright/test'
import { evidencePath, runtime } from './runtime'
import { openStudio } from './support/formula-studio'

test.beforeEach(async ({ page }) => {
  const health = await page.request.get('/api/health')
  expect((await health.json()).runId).toBe(runtime().runId)
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  // Isolate only the OS boundary. Never read or overwrite the developer's clipboard.
  await page.addInitScript(() => {
    const writes: string[] = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { writes.push(text) }, readText: async () => writes.at(-1),
    } })
  })
})

async function draft(page: Page, dark: boolean) {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.setViewportSize(dark ? { width: 1280, height: 720 } : { width: 1440, height: 900 })
  await page.goto('/')
  const toggle = page.locator('.theme-toggle')
  const label = dark ? '切换到浅色主题' : '切换到深色主题'
  if (await toggle.getAttribute('aria-label') !== label) await toggle.click()
  await expect(toggle).toHaveAttribute('aria-label', label)
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: '+ 副图', exact: true }).click()
  const editor = studio.getByLabel('公式源码', { exact: true })
  const name = studio.getByLabel('公式名称', { exact: true })
  await name.fill('LOCAL_DRAFT_873')
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('T873:CLOSE+83871;')
  await studio.getByRole('button', { name: '校验', exact: true }).click()
  await expect(studio.locator('.status-validation')).toHaveText('语法通过')
  const copy = studio.getByRole('button', { name: '复制 AI 转换提示词', exact: true })
  await expect(copy).toBeInViewport({ ratio: 1, timeout: 4000 })
  const panel = studio.getByRole('region', { name: '公式转换指引' })
  return { studio, copy, panel, editor, name, errors }
}

test('一键复制转换提示词不含草稿而本机操作日志只记按钮', async ({ page }) => {
  // Wait for the existing 2 s local action batch to flush the preceding editor actions.
  const ready = page.waitForRequest(r => new URL(r.url()).pathname === '/api/diagnostics/events'
    && !!r.postData()?.includes('"label":"校验"'))
  const { studio, copy, panel, editor, name, errors } = await draft(page, false)
  await ready
  await page.waitForLoadState('networkidle')
  const localTrace = new URL('/api/diagnostics/events', page.url()).href
  const network: string[] = [], batches: string[] = []
  page.on('request', r => {
    if (r.url() === localTrace && r.method() === 'POST') batches.push(r.postData() ?? '')
    else network.push(`${r.method()} ${r.url()}`)
  })
  await copy.click()
  await expect(panel).toBeInViewport({ ratio: 1 })
  await expect(panel).toContainText('提示词已复制')
  await expect(panel).toContainText('私有公式')
  await expect(panel).toContainText('校验')
  const payload = await page.evaluate(() => navigator.clipboard.readText())
  expect(payload).toContain('K 线训练器 v')
  expect(payload).toContain('无法等价迁移')
  expect(payload).toContain('首个代码块默认只依赖本证券 K 线')
  expect(payload).toContain('逐字比对原常量和比较符')
  expect(payload).toContain('只要有一个可独立保留的有效输出')
  expect(payload).toContain('"KDJ.K"(3,2,2)')
  expect(payload).toContain('"399005$CLOSE"')
  expect(payload).not.toMatch(/LOCAL_DRAFT_873|T873|83871|https?:/)
  await page.screenshot({ path: evidencePath('migration-light.png'), animations: 'disabled' })
  expect(payload).toContain('VOLSTICK')
  expect(payload).toContain('COLORSTICK')
  expect(payload).toContain('不得把柱形降级为折线')
  await panel.getByRole('button', { name: '查看提示词' }).click()
  await expect(panel.getByRole('textbox')).toHaveValue(payload)
  expect(await panel.getByRole('textbox').evaluate(el => el.scrollTop)).toBe(0)
  await panel.getByRole('button', { name: '关闭转换指引' }).click()
  await expect(panel).toBeHidden()
  await expect(name).toHaveValue('LOCAL_DRAFT_873')
  await expect(editor).toHaveText('T873:CLOSE+83871;')
  await expect.poll(() => batches.join('')).toContain('关闭转换指引')
  const events = batches.flatMap(raw => {
    expect(raw).not.toMatch(/LOCAL_DRAFT_873|T873|83871|原公式源码|无法等价迁移/)
    const body = JSON.parse(raw)
    expect(Object.keys(body).sort()).toEqual(['clientId', 'events', 'sessionId'])
    return body.events
  })
  expect(events).toEqual(['复制 AI 转换提示词', '查看提示词', '关闭转换指引'].map(label =>
    ({ type: 'ui', action: 'click', data: { tag: 'button', label } })))
  expect(network).toEqual([])
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('T991:HIGH;')
  await studio.getByRole('button', { name: '校验', exact: true }).click()
  await expect(studio.locator('.status-validation')).toHaveText('语法通过')
  await copy.click()
  await expect(panel).toContainText('提示词已复制')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toEqual(payload)
  await editor.click()
  await expect(panel).toBeHidden()
  await expect(editor).toHaveText('T991:HIGH;')
  expect(errors).toEqual([])
})

test('复制被拒和接口缺失均可手动全选相同提示词', async ({ page }) => {
  const { copy, panel, editor, errors } = await draft(page, true)
  await copy.press('Enter')
  await expect(panel).toContainText('提示词已复制')
  const payload = await page.evaluate(() => navigator.clipboard.readText())
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  for (const denied of [true, false]) {
    await page.evaluate(reject => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: reject ? {
        writeText: async () => { throw new DOMException('Denied', 'NotAllowedError') },
      } : undefined })
    }, denied)
    await copy.press('Enter')
    await expect(panel).toBeInViewport({ ratio: 1 })
    await expect(panel).not.toContainText('提示词已复制')
    await expect(panel).toContainText('Ctrl+C')
    const manual = panel.getByRole('textbox')
    await expect(manual).toBeFocused()
    await expect(manual).toHaveAttribute('readonly', '')
    await expect(manual).toHaveValue(payload)
    expect(await manual.evaluate(el => el.scrollTop)).toBe(0)
    expect(await manual.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(payload)
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    if (denied) await page.screenshot({ path: evidencePath('migration-dark.png'), animations: 'disabled' })
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(copy).toBeFocused()
    await editor.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText(' {继续编辑}')
    await expect(editor).toHaveText('T873:CLOSE+83871; {继续编辑}')
    await page.keyboard.press('Control+z')
    await expect(editor).toHaveText('T873:CLOSE+83871;')
  }
  await expect(editor).toHaveText('T873:CLOSE+83871;')
  expect(errors).toEqual([])
})
