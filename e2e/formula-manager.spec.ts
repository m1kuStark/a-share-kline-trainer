import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'
import { closeStudio, openIndependentPreview, openStudio } from './support/formula-studio'

// 公式库在侧边栏工作台；试算结果只在独立预览窗，不能用设置对话框代替这两个入口。
const FORMULA_NAMES = ['E2E_MA5', '周线MACD', 'E2E_UI_MA5', 'E2E_UI_MACD', 'E2E_UI_KDJ']

async function cleanFormulas(page: Page): Promise<void> {
  const response = await page.request.get('/api/formulas')
  expect(response.ok()).toBe(true)
  const payload = (await response.json()) as { formulas: Array<{ id: number; name: string; builtin: boolean }> }
  for (const formula of payload.formulas) {
    if (!formula.builtin && FORMULA_NAMES.includes(formula.name)) {
      expect((await page.request.delete('/api/formulas/' + formula.id)).status()).toBe(204)
    }
  }
}

test.beforeEach(async ({ page }) => {
  const active = await page.request.get('/api/trainings/active')
  expect(active.ok()).toBe(true)
  const { training } = await active.json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  await cleanFormulas(page)
  await page.goto('/')
})
test.afterEach(async ({ page }) => { await cleanFormulas(page) })

test('公式指标：新建/校验/预览/保存持久化/删除（副图指标）', async ({ page }) => {
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: '+ 副图', exact: true }).click()
  await studio.getByLabel('公式名称', { exact: true }).fill('E2E_MA5')
  await studio.getByLabel('公式源码', { exact: true }).fill('MA5:MA(CLOSE,5);\nMA10:MA(CLOSE,10);')
  await expect(studio.getByRole('combobox', { name: /^位置/ })).toHaveValue('sub')
  await studio.getByRole('button', { name: '校验', exact: true }).click()
  await expect(studio.locator('.status-validation')).toHaveText('语法通过')

  const win = await openIndependentPreview(page, studio, '600519')
  await expect(win.locator('.preview-adjust')).toContainText('前复权')
  await expect(win.locator('.chart-host canvas').first()).toBeVisible()
  const legend = win.getByRole('list', { name: '公式输出图例' })
  await expect(legend.getByRole('listitem')).toHaveText([/^MA5（\d+\.\d{3}）$/, /^MA10（\d+\.\d{3}）$/])
  await page.screenshot({ path: evidencePath('formula-manager-independent-preview.png') })
  await win.getByRole('button', { name: '关闭预览' }).click()
  await studio.getByRole('button', { name: '保存', exact: true }).click()
  await expect(studio.locator('.library-foot')).toContainText('已保存新公式')
  await expect(studio.getByRole('button', { name: /E2E_MA5/ })).toBeVisible()
  await closeStudio(page)

  const reopened = await openStudio(page)
  const item = reopened.getByRole('button', { name: /E2E_MA5/ })
  await item.click()
  await expect(reopened.getByLabel('公式源码', { exact: true })).toContainText('MA5:MA(CLOSE,5);')
  await reopened.getByRole('tab', { name: '说明与参数' }).click()
  await reopened.getByRole('button', { name: '删除公式' }).click()
  await expect(item).toBeVisible()
  await reopened.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(item).toHaveCount(0)
  await expect(reopened.locator('.library-foot')).toContainText('已删除公式')
})

test('公式指标：中文错误/未来函数标记/全角告警/中文名单行导入', async ({ page }) => {
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: '+ 副图', exact: true }).click()
  await studio.getByLabel('公式名称', { exact: true }).fill('周线MACD')
  const source = studio.getByLabel('公式源码', { exact: true })
  const validate = studio.getByRole('button', { name: '校验', exact: true })
  const problems = studio.getByRole('region', { name: '问题列表' })
  await source.fill('A:MA(CLOSE,;')
  await validate.click()
  await expect(studio.locator('.status-validation')).toContainText('语法未通过')
  await expect(problems.getByRole('button', { name: /错误.*第\s*1\s*行/ })).toBeVisible()

  await source.fill('A:MA(CLOSE,5); B:BACKSET(CLOSE>OPEN,3);')
  await validate.click()
  await expect(studio.locator('.status-validation')).toHaveText('语法通过 · 1 处提示')
  await expect(problems).toContainText('BACKSET 是未来函数')

  await source.fill('MA5:MA(CLOSE，5);')
  await validate.click()
  await expect(problems).toContainText('全角')
  await expect(source).toHaveText('MA5:MA(CLOSE，5);')

  await source.fill('MA5:MA(CLOSE,5); MA10:MA(CLOSE,10);')
  await validate.click()
  await expect(studio.locator('.status-validation')).toHaveText('语法通过')
  await studio.getByRole('button', { name: '保存', exact: true }).click()
  await expect(studio.getByRole('button', { name: /周线MACD/ })).toBeVisible()
  await closeStudio(page)
})

test('公式指标：桌面尺寸与深浅主题布局无横向溢出（视觉证据）', async ({ page }) => {
  const presets = [
    { width: 1440, height: 900, theme: 'light' },
    { width: 1366, height: 705, theme: 'light' },
    { width: 1024, height: 680, theme: 'light' },
    { width: 1440, height: 900, theme: 'dark' },
  ]
  for (const name of ['E2E_UI_MA5', 'E2E_UI_MACD', 'E2E_UI_KDJ']) {
    const created = await page.request.post('/api/formulas', { data: { name, description: '视觉证据', placement: name === 'E2E_UI_MA5' ? 'main' : 'sub', source: 'MA5:MA(CLOSE,5);' } })
    expect(created.status()).toBe(201)
  }
  for (const preset of presets) {
    await page.setViewportSize({ width: preset.width, height: preset.height })
    const button = page.locator('.theme-toggle')
    const label = preset.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'
    if (await button.getAttribute('aria-label') !== label) await button.click()
    await expect(button).toHaveAttribute('aria-label', label)
    const studio = await openStudio(page)
    await expect(studio.getByRole('button', { name: /E2E_UI_MA5/ })).toBeVisible()
    await expect(studio.getByRole('heading', { name: '独立预览', exact: true })).toBeVisible()
    const overflow = await studio.evaluate(element => Math.max(element.scrollWidth - element.clientWidth,
      document.documentElement.scrollWidth - document.documentElement.clientWidth))
    expect(overflow).toBeLessThanOrEqual(0)
    await page.screenshot({ path: evidencePath(`formula-studio-${preset.width}x${preset.height}-${preset.theme}.png`) })
    await closeStudio(page)
  }
})

test('公式指标：内置示例可见且不可删除', async ({ page }) => {
  const studio = await openStudio(page)
  for (const name of ['MA_BULL_MAIN', 'WEEK_MACD_SUB', 'MACD_CROSS_SUB']) {
    const item = studio.getByRole('button', { name: new RegExp(`${name}.*内置`) })
    await expect(item).toBeVisible()
    await item.click()
    await studio.getByRole('tab', { name: '说明与参数' }).click()
    await expect(studio.getByRole('button', { name: '删除公式' })).toBeDisabled()
  }
})
