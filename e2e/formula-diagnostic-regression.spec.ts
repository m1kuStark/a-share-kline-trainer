import { expect, test } from '@playwright/test'
import { evidencePath, runtime } from './runtime'
import { openIndependentPreview, openStudio } from './support/formula-studio'

// The preceding chart suite can leave a running training in the same journey DB.
// Only reset the isolated fixture; the product must keep its in-training lock.
test.beforeEach(async ({ page }) => {
  const run = runtime()
  const health = await page.request.get('/api/health')
  expect(health.ok()).toBe(true)
  expect((await health.json()).runId).toBe(run.runId)
  const active = await page.request.get('/api/trainings/active')
  expect(active.ok()).toBe(true)
  const { training } = await active.json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).status()).toBe(200)
})

for (const theme of ['light', 'dark']) test(`公式诊断：保留有效值、定位原文、区分问题数与留空数 ${theme}`, async ({ page }) => {
  await page.setViewportSize(theme === 'light' ? { width: 1366, height: 768 } : { width: 1600, height: 1000 })
  await page.goto('/')
  const toggle = page.locator('.theme-toggle')
  const label = theme === 'light' ? '切换到深色主题' : '切换到浅色主题'
  if (await toggle.getAttribute('aria-label') !== label) await toggle.click()
  await expect(toggle).toHaveAttribute('aria-label', label)
  await expect(page.getByRole('button', { name: '公式工作台', exact: true })).toBeEnabled()
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: '+ 副图', exact: true }).click()
  const editor = studio.getByLabel('公式源码', { exact: true })
  const rows = studio.locator('.problem-row')
  const problems = studio.getByRole('tab', { name: /^问题/ })
  const shot = (name: string) => page.screenshot({ path: evidencePath(`diagnostic-${theme}-${name}.png`), animations: 'disabled' })
  async function input(source: string) {
    await editor.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(source)
    await studio.getByRole('button', { name: '校验', exact: true }).click()
  }
  async function preview(source: string) {
    await input(source)
    await studio.getByRole('searchbox', { name: '预览证券代码或名称' }).fill('')
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas/preview' && r.request().postDataJSON()?.source === source)
    const win = await openIndependentPreview(page, studio, '600519')
    const result = await (await response).json()
    expect(result.ok).toBe(true)
    await expect(win.locator('canvas').first()).toBeVisible()
    return { win, result }
  }
  async function locate(token: RegExp, line: number, column: number) {
    await rows.filter({ hasText: token }).click()
    await expect(studio.locator('.status-position')).toHaveText(`行 ${line}，列 ${column}`)
  }
  const valid = await preview('输出:IF(1,5,FINANCE(999));\n对照:CLOSE/300;')
  const data: number[] = valid.result.outputs[0].data
  expect(data.length).toBeGreaterThan(1)
  expect(data.every(x => x === 5)).toBe(true)
  await expect(valid.win.locator('.preview-window-unsupported')).toContainText('FINANCE')
  const incorrect = /行不生效|已留空|删掉|注释掉|行无法渲染/
  await expect(valid.win).not.toContainText(incorrect)
  await shot('retained')
  await valid.win.getByRole('button', { name: '关闭预览' }).click()
  await problems.click()
  await expect(studio).not.toContainText(incorrect)
  await expect(rows.filter({ hasText: 'FINANCE' })).toHaveCount(1)
  await shot('notice')
  const multi = await preview('甲:CLOSE+\n  FINANCE(999);\n乙:OPEN+\n MISSING;\n有效:C;')
  await expect(multi.win.locator('.preview-window-unsupported')).toContainText('有 2 行')
  await multi.win.getByRole('button', { name: '关闭预览' }).click()
  await problems.click()
  await locate(/FINANCE/, 2, 3)
  await locate(/MISSING/, 4, 2)
  const pair = await preview('甲:FINANCE(999)+MISSING;\n乙:CLOSE;')
  await expect(pair.win.locator('.preview-window-unsupported')).toContainText('有 1 行')
  await pair.win.getByRole('button', { name: '关闭预览' }).click()
  await problems.click()
  await expect(studio.locator('.status-validation')).toContainText('1 行无法渲染')
  await expect(rows).toHaveCount(2)
  await locate(/FINANCE/, 1, 3)
  await locate(/MISSING/, 1, 16)
  await shot('tokens')
  await input('A:C COLORRED;\nB:KDJ.K(9);')
  await problems.click()
  await expect(rows.filter({ hasText: 'KDJ' })).toContainText('3 个参数')
  await locate(/KDJ/, 2, 3)
  await expect(rows.filter({ hasText: 'KDJ' })).not.toContainText('上一条语句的分号')
  await shot('blocker')
  await input('A:C COLORRED;\nB:KDJ.K(9,3,3);')
  await expect(studio.locator('.status-validation')).toContainText('语法通过')
  await expect(rows.filter({ hasText: 'KDJ' })).toHaveCount(0)
  await input('A:C COLORRED;\nB:@;')
  await problems.click()
  await expect(rows.filter({ hasText: '无法识别' })).toHaveCount(1)
  await expect(rows.filter({ hasText: '样式前没有逗号' })).toHaveCount(0)
  await locate(/无法识别/, 2, 3)
  await shot('lexer')
  for (const suffix of ['', ' COLORRED']) {
    const more = await preview(`A:FOO+\n BAR${suffix};B:C;`)
    await expect(more.win.locator('.preview-window-unsupported')).toContainText('有 1 行')
    await more.win.getByRole('button', { name: '关闭预览' }).click()
    await problems.click()
    await expect(studio.locator('.status-validation')).toContainText('1 行无法渲染')
    await locate(/FOO/, 1, 3)
    await locate(/BAR/, 2, 2)
    await shot(suffix ? 'legacy' : 'names')
  }
})
