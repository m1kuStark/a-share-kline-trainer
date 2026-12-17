import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

const main = { name: '主图样本', placement: 'main', enabled: true, source: "长均:MA(CLOSE,144),COLORYELLOW,LINETHICK2; 比率:10000000,NODRAW; STICKLINE(1,LOW,HIGH,1,0),COLORC35D17; DRAWTEXT(ISLASTBAR,HIGH,'末根');" }
const sub = { name: '量柱样本', placement: 'sub', enabled: true, source: "量:VOL,VOLSTICK; 量比:VOL/MAX(MA(VOL,5),1),NODRAW; STICKLINE(CLOSE>=OPEN,VOL*0.25,VOL*0.75,2,0),COLOR5D17C3; DRAWICON(ISLASTBAR,VOL,1);" }
// 清理只碰本套件自己造的非内置公式；名字全部是合成样本。
const names = [main.name, sub.name, '图例样本']
async function clean(page: Page) {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  for (const f of (await (await page.request.get('/api/formulas')).json()).formulas) if (!f.builtin && names.includes(f.name)) expect((await page.request.delete('/api/formulas/' + f.id)).status()).toBe(204)
}
async function start(page: Page, seed = true) {
  for (const f of seed ? [main, sub] : []) expect((await page.request.post('/api/formulas', { data: f })).status()).toBe(201)
  expect((await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1000000 } })).status()).toBe(201)
  await page.setViewportSize({ width: 1440, height: 980 }); await page.goto('/')
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled({ timeout: 60000 })
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.bars().length ?? 0)).toBeGreaterThan(144)
}
async function colorPixels(page: Page, selector: string, rgb: number[], pane?: 'main' | 'sub') {
  return page.locator(selector).evaluateAll((nodes, {rgb,pane}) => nodes.reduce((sum, node) => {
    if (pane) {
      const h=(window as any).__trainerChart, id=pane==='main'?'candle_pane':h.formulaIndicators().find((i:{paneId:string})=>i.paneId!=='candle_pane')?.paneId
      const wanted=h.panes().find((p:{id:string})=>p.id===id), host=node.closest('.chart-host')?.getBoundingClientRect(), rect=node.getBoundingClientRect()
      if(!wanted || !host || Math.abs(rect.top-host.top-wanted.top)>2 || rect.width<200) return sum
    }
    const c = node as HTMLCanvasElement, ctx = c.getContext('2d'); if (!ctx || c.height < 30 || !c.width) return sum
    const pixels = ctx.getImageData(0, 24, c.width, c.height - 24).data
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] === rgb[0] && pixels[i + 1] === rgb[1] && pixels[i + 2] === rgb[2] && pixels[i + 3] > 200) sum++
    return sum
  }, 0), {rgb,pane})
}
const periodBars = (page: Page) => page.evaluate(() => (window as any).__trainerChart.bars() as { date: string; close: number }[])
test.beforeEach(({ page }) => clean(page)); test.afterEach(({ page }) => clean(page))

test('FIG-JOURNEY main and sub figures paint real chart pixels and leave native panes and price scale intact', async ({ page }) => {
  await start(page)
  const toggle = page.locator('.draw-toolbar-toggle'); if (await toggle.getAttribute('aria-pressed') === 'true') await toggle.click()
  await expect.poll(() => colorPixels(page, '.chart-host canvas', [23, 93, 195],'main')).toBeGreaterThan(50)
  await expect.poll(() => colorPixels(page, '.chart-host canvas', [195, 23, 93],'sub')).toBeGreaterThan(50)
  const natives = await page.evaluate(() => ({ panes: (window as any).__trainerChart.indicatorPanes(), range: (window as any).__trainerChart.yRange(), ma: (window as any).__trainerChart.ma()?.periods }))
  expect(natives.panes).toEqual(expect.arrayContaining(['VOL', 'MACD'])); expect(natives.ma).toContain(144); expect(natives.range.to).toBeLessThan(100000)
  await page.screenshot({ path: evidencePath('formula-figures-daily.png'), animations: 'disabled' })
  const daily = await periodBars(page), theme = page.locator('.theme-toggle')
  if (await theme.getAttribute('aria-label') === '切换到浅色主题') await theme.click()
  await page.getByRole('tab', { name: '周K', exact: true }).click()
  await expect.poll(async () => (await periodBars(page))[0].date).not.toBe(daily[0].date)
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  await expect.poll(() => colorPixels(page, '.chart-host canvas', [23, 93, 195],'main')).toBeGreaterThan(50)
  await expect.poll(() => colorPixels(page, '.chart-host canvas', [195, 23, 93],'sub')).toBeGreaterThan(50)
  await page.screenshot({ path: evidencePath('formula-figures-weekly.png'), animations: 'disabled' })
})

test('FIG-JOURNEY last hidden legend remains readable inside a ten-output pane', async ({ page }) => {
  const source = ['P:CLOSE;', ...Array.from({ length: 8 }, (_, i) => `H${i}:${i},NODRAW;`), '隐藏十:999999,NODRAW;'].join(' ')
  expect((await page.request.post('/api/formulas', { data: { name: '图例样本', placement: 'sub', enabled: true, source } })).status()).toBe(201)
  await start(page, false)
  const labels = page.locator('.formula-header').filter({ hasText: '图例样本' }).locator('.formula-readouts span')
  await expect(labels).toHaveCount(10)
  await expect(labels.last()).toHaveText('隐藏十: 999999.000')
  await expect(labels.last()).toBeInViewport({ ratio: 1 })
  const number = labels.last().locator('b')
  await expect(number).toHaveText('999999.000')
  await expect(number).toBeVisible()
  await expect(number).toBeInViewport({ ratio: 1 })
  // NODRAW 不画曲线。标签、数字自身都必须完整落在标题可视区，且没有被其他浮层遮挡。
  for (const item of [labels.last(), number]) {
    await expect.poll(() => item.evaluate(element => {
      const rect = element.getBoundingClientRect(), box = element.closest('.formula-readouts')!.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 && rect.left >= box.left && rect.top >= box.top
        && rect.right <= box.right && rect.bottom <= box.bottom && getComputedStyle(element).opacity !== '0'
        && [0.05, 0.5, 0.95].every(fraction => element.contains(
          document.elementFromPoint(rect.left + fraction * rect.width, rect.top + rect.height / 2)))
    })).toBe(true)
  }
  await page.screenshot({ path: evidencePath('formula-hidden-ten.png') })
})
