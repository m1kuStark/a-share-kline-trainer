import { expect, test } from '@playwright/test'

// V14-PREVIEW-MERGE-01（用户 2026-12-08/09 拍板）：独立预览窗是唯一预览。
// 这里只钉「数据路」事实，二者都能从产品源码直接读出，不需要在真实浏览器里标定期望值：
// 1) 打开窗时行情只取一次完整日线，且显式前复权（scope=independent、tf=1D、adjust=forward）；
// 2) 窗内切到周K 不再回行情接口（周/月由完整日线在窗内聚合）。
// 数值（根数、指标值、K 线像素）不在此断言：本机缺冻结行情夹具，写没有依据的期望值不如不写。
test('PREVIEW-MERGE standalone window takes one forward-adjusted daily series and aggregates weekly in-window', async ({ page }) => {
  test.setTimeout(150000)
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page.getByRole('button', { name: '公式工作台', exact: true }).click()
  const studio = page.getByRole('region', { name: '公式工作台' })
  await expect(studio).toBeVisible()
  await studio.getByLabel('预览证券代码或名称', { exact: true }).fill('600519')
  const [quote] = await Promise.all([
    page.waitForRequest(r => new URL(r.url()).pathname === '/api/kline/600519'),
    studio.getByRole('button', { name: '打开预览', exact: true }).click(),
  ])
  const query = new URL(quote.url()).searchParams
  expect(query.get('scope')).toBe('independent')
  expect(query.get('tf')).toBe('1D')
  expect(query.get('adjust')).toBe('forward')
  const win = page.getByRole('dialog', { name: '独立预览窗口' })
  await expect(win).toBeVisible()
  await expect(win.locator('.preview-adjust')).toContainText('前复权')
  await expect(win.locator('.preview-window-status')).toContainText('日K')
  const klineReads: string[] = []
  page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/kline/')) klineReads.push(new URL(r.url()).pathname) })
  await win.getByRole('button', { name: '周K', exact: true }).click()
  await expect(win.getByRole('button', { name: '周K', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(win.locator('.preview-window-status')).toContainText('周K')
  await page.waitForTimeout(800)
  expect(klineReads, '切周期不得再取行情：周/月由窗内聚合').toEqual([])
  await win.getByRole('button', { name: '关闭预览' }).click()
  await expect(win).toHaveCount(0)
  await expect(page.getByRole('region', { name: '公式工作台' })).toBeVisible()
})
