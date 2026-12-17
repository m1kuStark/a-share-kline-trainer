import { expect, test, type Page } from '@playwright/test'
import { choosePaneIndicator } from './support/formula-studio'
import { startTrainingFromForm } from './training-flow'
import { evidencePath } from './runtime'

test.beforeEach(async ({ page }) => {
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
})

test.describe('首次体验', () => {
  test.use({ storageState: { cookies: [], origins: [] } })
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/trainings/history?limit=1', async route => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...await response.json(), total: 0 } })
    })
  })
  async function adopt(page: Page) {
    const pet = page.getByRole('dialog', { name:'想和谁一起练盘？' })
    await pet.locator('.pet-card').filter({ hasText:'盯盯' }).click()
    await pet.getByRole('button', { name:'和盯盯一起练盘' }).click()
    await expect(page.locator('.tour-card-position')).toContainText('行情已连接')
  }
  test('桌面首次打开先看本版更新，再选猫和引导，重开不重复', async ({page}) => {
    await page.addInitScript(() => {
      Object.assign(window,{ desktopUpdates:{ channel:() => ({kind:'packaged'}), onUpdateEvent:() => () => {} } })
    })
    await page.route('**/api/health', async route => {
      const response = await route.fetch()
      await route.fulfill({response, json:{ ...await response.json(), currentVersion:'1.4.0' }})
    })
    await page.goto('/')
    const news = page.getByRole('dialog',{name:'已更新到 v1.4.0'})
    await expect(news).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await page.screenshot({path:evidencePath('first-update.png')})
    await news.getByRole('button',{name:'知道了'}).click()
    await adopt(page)
    await page.reload()
    await expect(page.locator('.tour-card-position')).toBeVisible()
    await expect(news).toHaveCount(0)
  })
  test('引导选股后先确认个股可用日期，修改范围后走到自然结算', async ({page}) => {
    await page.goto('/')
    await adopt(page)
    const tour = page.locator('.tour-card-position')
    await tour.getByRole('button',{name:'下一步'}).click()
    await page.getByRole('textbox',{name:'股票代码'}).fill('600519')
    const stock = page.locator('.suggestions button').filter({hasText:'600519'})
    await stock.click()
    await expect(tour.getByRole('heading')).toHaveText('选择训练日期')
    const confirm = tour.getByRole('button',{name:'确认日期'})
    const dates = page.locator('[data-guide="dates"] input[type=date]')
    await expect(dates).toHaveCount(2)
    await expect(confirm).toBeEnabled()
    const rows = await (await page.request.get('/api/stocks?q=600519')).json()
    const last = rows.items.find((item: {code:string}) => item.code === '600519').lastDate
    expect(await dates.last().inputValue()).toBe(last)
    await page.screenshot({path:evidencePath('choose-dates.png')})
    await dates.first().fill('2025-01-02')
    await dates.last().fill('2025-01-01')
    await expect(confirm).toBeDisabled()
    await expect(tour).toContainText('结束日不能早于起始日')
    await dates.last().fill('2025-01-03')
    await expect(tour).toContainText('2 根日线')
    await confirm.click()
    await expect(tour.getByRole('heading')).toHaveText('确认设置，开始训练')
    await startTrainingFromForm(page)
    const id = (await (await page.request.get('/api/trainings/active')).json()).training.id
    try {
      await expect(page.locator('.task-spotlight')).toBeVisible()
      for (const settled of [false,true]) {
        const next = page.waitForResponse(/\/next$/)
        await page.keyboard.press('Space')
        const res = await next
        expect(await res.json()).toMatchObject({ settled, snapshot:{ training:{currentDate:'2025-01-03'} } })
        await expect(page.locator('.loading-dot')).toBeHidden()
      }
      await expect(page.getByText(/已到期结算/).first()).toBeVisible()
    } finally { await page.request.post(`/api/trainings/${id}/abandon`) }
  })
})

test('竖条靠左，展开和收回锚点一致，工具面板盖住自编图例', async ({ page }) => {
  const res = await page.request.post('/api/formulas', {data:{ name:'层级探针', placement:'sub', source:'单价:C;均值:MA(C,5);差额:C-O;' }})
  expect(res.status()).toBe(201)
  const f = await res.json()
  const create = await page.request.post('/api/trainings',{data:{code:'600519', tier:'1Y',start_date:'2025-01-02',initial_cash:1000000}})
  const id = (await create.json()).training.id
  try {
    await page.goto('/')
    await choosePaneIndicator(page,'副图 2','层级探针')
    const strip = page.locator('.draw-toolbar-strip'), panel = page.locator('.draw-toolbar.is-floating')
    const box = (await strip.boundingBox())!, chart = (await page.locator('.chart-panel').boundingBox())!
    expect.soft(box.x - chart.x).toBeLessThanOrEqual(16)
    const plot = page.locator('.chart-host')
    const before = (await plot.boundingBox())!
    expect.soft(box.x + box.width).toBeLessThanOrEqual(before.x)
    await strip.locator('.strip-expand').click()
    await expect(panel).toBeVisible()
    const start = (await panel.boundingBox())!
    expect.soft([start.x, start.y]).toEqual([box.x, box.y])
    expect.soft(start.width).toBe(284)
    expect.soft(await plot.boundingBox()).toEqual(before)
    const legend = page.locator('.formula-readouts b').first()
    const point = (await legend.boundingBox())!
    const handle = (await panel.locator('.toolbar-drag-handle').boundingBox())!
    await page.mouse.move(handle.x + 4,handle.y + 4)
    await page.mouse.down()
    await page.mouse.move(point.x - 36, point.y - 80, {steps:12})
    await page.mouse.up()
    await page.mouse.move(2,2)
    const moved = (await panel.boundingBox())!
    expect(moved.x).toBeLessThan(point.x)
    expect(moved.x + moved.width).toBeGreaterThan(point.x + 2)
    expect(moved.y + moved.height).toBeGreaterThan(point.y + 2)
    await page.screenshot({path:evidencePath('toolbar-over-formula.png')})
    expect.soft(await page.evaluate(({x,y})=>!!document.elementFromPoint(x+2,y+2)?.closest('.draw-toolbar'), point)).toBe(true)
    await panel.locator('.tool-strip-toggle').click()
    const end = (await strip.boundingBox())!
    expect([end.x,end.y]).toEqual([moved.x,moved.y])
  } finally {
    await page.request.post(`/api/trainings/${id}/abandon`)
    await page.request.delete('/api/formulas/'+(f.formula ?? f).id)
  }
})

test('未开通收件时明确说明，赞助星在阅读反馈时仍间歇跳动', async ({page}) => {
  await page.emulateMedia({reducedMotion:'no-preference'})
  // 保留未配置收件端的回归场景，正式启动由 feedback-report.spec.ts 单独验证。
  await page.route('**/api/feedback', route => route.fulfill({ json: { mode: 'off' } }))
  await page.goto('/')
  await page.getByRole('button',{name:'问题反馈与支持作者'}).click()
  const tab = page.getByRole('tab',{name:'赞助与打赏'})
  const star = tab.locator('.sponsor-spark')
  await expect(star).toBeVisible()
  const motion = await star.evaluate(async el => {
    const started = performance.now(), positions:number[] = []
    return new Promise<number>(resolve => {
      function frame() {
        const elapsed = performance.now() - started
        if (elapsed > 2500) positions.push(el.getBoundingClientRect().y)
        if (elapsed < 7300) requestAnimationFrame(frame)
        else resolve(Math.max(...positions) - Math.min(...positions))
      }
      frame()
    })
  })
  expect.soft(motion).toBeGreaterThan(3)
  await expect.soft(page.locator('.tip-notice')).toContainText('在线反馈暂未启用')
  await tab.click()
  expect(await star.evaluate(el=>el.getAnimations().length)).toBe(0)
})
