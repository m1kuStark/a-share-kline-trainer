import { expect, test, type Page } from '@playwright/test'

const prefix = 'E2E_IDE_'
const names = ['E2E_IDE_A', 'E2E_IDE_B', 'E2E_IDE_COMPAT']
const formulaPath = '/api/formulas'

async function cleanup(page: Page): Promise<void> {
  const active = await page.request.get('/api/trainings/active')
  const { training } = await active.json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  const library = await page.request.get(formulaPath)
  for (const item of (await library.json()).formulas) {
    if (!item.builtin && (item.name as string).startsWith(prefix)) {
      expect((await page.request.delete(`${formulaPath}/${item.id}`)).status()).toBe(204)
    }
  }
}

async function createFormula(page: Page, name: string, source: string, dialect = 'tdx-a-share-v1'): Promise<void> {
  const created = await page.request.post(formulaPath, {
    data: { name, source, parameters: [], dialect, placement: 'sub', enabled: false },
  })
  expect(created.status(), await created.text()).toBe(201)
}

test.beforeEach(({ page }) => cleanup(page))
test.afterEach(({ page }) => cleanup(page))

test('独立工作台保留单一预览入口、分组修复、文件边界撤销与中文查找', async ({ page }) => {
  await cleanup(page)
  await createFormula(page, 'E2E_IDE_A', 'ATRACE:CLOSE;')
  await createFormula(page, 'E2E_IDE_B', 'BTRACE:OPEN;')
  await createFormula(page, 'E2E_IDE_COMPAT', "Z:STRCAT(DYBLOCK,''); A:CLOSE; B:MA(CLOSE,2);")
  await page.goto('/')
  await page.locator('button[aria-label="公式工作台"]').click()
  const studio = page.locator('.formula-studio')
  await expect(studio).toBeVisible()
  await expect(studio.locator('.studio-head-actions button')).toHaveText(['校验', '保存'])
  await expect(studio.getByRole('button', { name: /运行预览|重新预览/ })).toHaveCount(1)
  await expect(studio.locator('.studio-back')).toHaveCount(0)
  await expect.poll(async () => studio.locator('.library-row').count()).toBeGreaterThanOrEqual(6)
  await expect(studio.locator('.formula-name')).not.toHaveValue('')

  await studio.locator('.library-new button[title="新建副图公式"]').click()
  await expect(studio.locator('.formula-name')).toHaveValue('')
  await studio.locator('.formula-name').fill('E2E_IDE_DRAFT')
  await studio.locator('.cm-content').click()
  await page.keyboard.press('Control+A')
  await page.keyboard.insertText('A:＝1＋［2］\nB:=MA（C，5）')
  await expect(studio.locator('.quick-fix-row')).toHaveCount(6, { timeout: 5000 })
  await page.waitForTimeout(1000)
  const firstFix = studio.locator('.quick-fix-row').first()
  await firstFix.scrollIntoViewIfNeeded()
  await firstFix.hover()
  await expect(studio.locator('.quick-fix-preview')).toContainText('改前')
  await expect(studio.locator('.quick-fix-preview')).toContainText('改后')
  await expect(studio.locator('.cm-quickfix-highlight')).toHaveCount(1)
  await studio.getByRole('button', { name: '全部应用' }).click()
  await expect(studio.locator('.cm-content')).toContainText('A:=1+[2];')
  await expect(studio.locator('.cm-content')).toContainText('B:=MA(C,5);')
  await studio.locator('.cm-content').click()
  await page.keyboard.press('Control+Z')
  await expect(studio.locator('.cm-content')).toContainText('A:＝1＋［2］')

  const longLine = 'LONG:' + Array.from({ length: 32 }, (_, i) => `MA(C,${i + 5})`).join('+') + ';'
  await page.keyboard.press('Control+A')
  await page.keyboard.insertText(longLine)
  const metrics = await studio.locator('.cm-scroller').evaluate(el => ({ client: el.clientWidth, scroll: el.scrollWidth }))
  expect(metrics.scroll).toBeGreaterThan(metrics.client * 1.5)
  const editorWidth = await studio.locator('.editor-code').evaluate(el => el.getBoundingClientRect().width)
  expect(editorWidth).toBeLessThan(1200)

  await studio.locator('.cm-content').click()
  await page.keyboard.press('Control+F')
  const search = studio.locator('.cm-panel.cm-search')
  await expect(search).toBeVisible()
  await expect(search).toContainText('全部替换')
  await expect(search).toContainText('区分大小写')
  await expect(search).toContainText('整词')
  await page.keyboard.press('Escape')

  await studio.locator('.library-row', { hasText: 'E2E_IDE_A' }).click()
  await expect(studio.locator('.cm-content')).toContainText('ATRACE:CLOSE;')
  await studio.locator('.cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\nX:1;')
  await studio.locator('.library-row', { hasText: 'E2E_IDE_B' }).click()
  await expect(studio.locator('.cm-content')).toContainText('BTRACE:OPEN;')
  await studio.locator('.cm-content').click()
  await page.keyboard.press('Control+Z')
  await expect(studio.locator('.cm-content')).toContainText('BTRACE:OPEN;')
  await expect(studio.locator('.cm-content')).not.toContainText('ATRACE')

  await studio.locator('.library-row', { hasText: 'E2E_IDE_COMPAT' }).click()
  await studio.getByRole('button', { name: '运行预览' }).click()
  const compatProblem = studio.locator('.problem-row', { hasText: '兼容预览' })
  await expect(compatProblem).toContainText('兼容预览')
  await expect(compatProblem).toContainText('DYBLOCK')
  await expect(studio.locator('.inspector-error')).toHaveCount(0)
  await expect(studio.locator('.preview-canvas canvas')).toBeVisible()
})
