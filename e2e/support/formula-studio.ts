import { expect, type Locator, type Page } from '@playwright/test'

// 训练页唯一的公式入口在左侧侧边栏（训练页顶栏的旧公式对话框已移除）。
// 打开后是覆盖整页的 <section class="formula-studio" aria-label="公式工作台">，不是对话框：
// section + aria-label 映射为 region；关闭用再次点击侧边栏入口，关闭后焦点回到侧边栏入口。
export function studioEntry(page: Page): Locator {
  return page.getByRole('button', { name: '公式工作台', exact: true })
}

export function studioRegion(page: Page): Locator {
  return page.getByRole('region', { name: '公式工作台', exact: true })
}

/** 打开工作台并等公式库读完。训练进行中入口是锁定的，本函数只用于无活动训练时。 */
export async function openStudio(page: Page): Promise<Locator> {
  const read = page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas' && r.request().method() === 'GET')
  await studioEntry(page).click()
  const studio = studioRegion(page)
  await expect(studio).toBeVisible()
  expect((await read).ok()).toBe(true)
  await expect(studio.getByRole('status').filter({ hasText: '读取公式库…' })).toBeHidden()
  return studio
}

/** 关闭工作台：再次点击侧边栏入口；关闭后焦点回到侧边栏入口。 */
export async function closeStudio(page: Page): Promise<void> {
  const studio = studioRegion(page)
  await studioEntry(page).click()
  await expect(studio).toHaveCount(0)
  await expect(studioEntry(page)).toBeFocused()
}

/** 训练进行中入口是 aria-disabled（Playwright 的 click 会把它当禁用而等待）：用真实鼠标点它。 */
export async function clickLockedStudioEntry(page: Page): Promise<void> {
  const entry = studioEntry(page)
  await expect(entry).toHaveAttribute('aria-disabled', 'true')
  const box = await entry.boundingBox()
  expect(box).not.toBeNull()
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
}

/** 公式库的启停不等于窗格选择；只从训练图自己的菜单挂载或换回内置指标。 */
export async function choosePaneIndicator(page: Page, pane: '主图' | '副图 1' | '副图 2' | '副图 3', name: string): Promise<void> {
  const entry = page.getByRole('button', { name: new RegExp(`^切换${pane}指标，当前 `) })
  await entry.click()
  const menu = page.getByRole('menu', { name: `${pane}指标`, exact: true })
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(menu).toBeHidden()
  await expect(entry).toHaveAccessibleName(`切换${pane}指标，当前 ${name}`)
}

/** 点检索出的真实候选，而不是仅凭六位代码绕过检索。 */
export async function openIndependentPreview(page: Page, studio: Locator, code: string): Promise<Locator> {
  await studio.getByRole('searchbox', { name: '预览证券代码或名称' }).fill(code)
  const candidate = studio.getByRole('list', { name: '证券候选' }).getByRole('button', { name: new RegExp(`^${code}`) })
  await candidate.click()
  await studio.getByRole('button', { name: '打开预览', exact: true }).click()
  const win = page.getByRole('dialog', { name: '独立预览窗口', exact: true })
  await expect(win).toBeVisible()
  await expect(win.locator('.preview-security')).toContainText(code)
  return win
}
