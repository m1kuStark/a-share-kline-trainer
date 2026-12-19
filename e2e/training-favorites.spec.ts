import { evidencePath } from './runtime'
import { expect, test, type Page } from '@playwright/test'

const url = '/api/settings/training-favorites'
const sample = {
  id: 'a', name: '四月', folderId: null, code: '300857', market: 'sz',
  period: { tier: '1M', start: '2026-04-15' }, clock: 'open_close', adjust: 'raw', cash: 800000, ordersEnabled: true,
}
const range = { ...sample, id: 'b', name: '五月', period: { tier: 'RANGE', start: '2026-05-06', end: '2026-05-29' } }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const row = (page: Page, name: string) => page.locator('.favorite-row').filter({ hasText: name })
const active = async (page: Page) => (await (await page.request.get('/api/trainings/active')).json()).training
const book = async (page: Page) => (await page.request.get(url)).json()
async function seed(page: Page, items: object[]) {
  const saved = await page.request.put(url, { data: { ...await book(page), folders: [], items } })
  expect(saved.status()).toBe(200)
}
async function reset(page: Page) {
  const training = await active(page)
  if (training) await page.request.post('/api/trainings/' + training.id + '/abandon')
}
async function open(page: Page, stale = false) {
  await page.route('**/api/data/status**', async route => {
    const res = await route.fetch()
    const status = await res.json()
    await route.fulfill({ json: { ...status, needsUpdate: stale, freshness: { ...status.freshness, state: stale ? 'stale' : 'current' } } })
  })
  await page.goto('/')
  await expect(page.locator('.submit-button')).toBeEnabled({ timeout: 30000 })
}
async function selectStock(page: Page) {
  await page.getByLabel('股票代码', { exact: true }).fill(sample.code)
  await page.locator('.suggestions button').filter({ hasText: sample.code }).click()
}
async function manage(page: Page) {
  await button(page, '收藏').click()
  await button(page, '开局配置').click()
}
async function start(page: Page, name: string) {
  await manage(page)
  await row(page, name).getByText('开始训练').click()
}

test.beforeEach(async ({ page }) => { await reset(page) })
test.afterEach(async ({ page }) => { await reset(page) })

test('经典收藏管理与只回填，随机无入口', async ({ page }) => {
  await open(page)
  await expect(button(page, '收藏')).toBeVisible({ timeout: 3000 })
  await expect(button(page, '我的收藏')).toHaveCount(0)
  await seed(page, [])
  await selectStock(page)
  await button(page, '1个月').click()
  await page.locator('.launcher input[type=date]').fill(sample.period.start)
  await page.locator('.launcher input[type=number]').fill('800000')
  await button(page, '不复权').click()
  await button(page, '开盘 + 收盘').click()
  await page.getByLabel('启用条件单').check()
  await button(page, '收藏当前配置').click()
  await page.getByLabel('收藏名称').fill('练习')
  await button(page, '保存收藏').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await manage(page)
  await expect(row(page, '练习')).toBeVisible()
  const { id, ...saved } = (await book(page)).items[0]
  expect({ id, ...saved }).toEqual({ ...sample, id, name: '练习' })
  expect(id).toBeTruthy()
  await button(page, '新建文件夹').click()
  await page.getByLabel('文件夹名称').fill('回调')
  await button(page, '保存文件夹').click()
  await expect(button(page, '回调')).toBeVisible()
  await button(page, '全部收藏').click()
  await row(page, '练习').getByText('改名').click()
  await page.getByLabel('收藏名称').fill('重练')
  await button(page, '保存收藏').click()
  await row(page, '重练').getByLabel('移动到').selectOption({ label: '回调' })
  await expect.poll(async () => (await book(page)).items[0].folderId).toBeTruthy()
  await page.reload()
  await manage(page)
  await button(page, '回调').click()
  await expect(row(page, '重练')).toBeVisible()
  await page.screenshot({ path: evidencePath('training-favorites-list.png') })
  await button(page, '删除文件夹').click()
  await button(page, '确认删除').click()
  await expect.poll(async () => (await book(page)).items[0].folderId).toBeNull()
  await row(page, '重练').getByText('载入修改').click()
  await expect(page.getByText(/已选：.*300857/)).toBeVisible()
  await expect(page.locator('.launcher input[type=date]')).toHaveValue(sample.period.start)
  await expect(page.locator('.launcher input[type=number]')).toHaveValue('800000')
  await expect(button(page, '开盘 + 收盘')).toHaveClass(/selected/)
  await expect(page.getByLabel('启用条件单')).toBeChecked()
  expect(await active(page)).toBeNull()
  await manage(page)
  await row(page, '重练').getByText('删除').click()
  await button(page, '确认删除').click()
  await expect.poll(async () => (await book(page)).items).toEqual([])
  await button(page, '关闭收藏').click()
  await button(page, '返回创建训练').click()
  await page.getByRole('tab', { name: '随机模式' }).click()
  await expect(button(page, '我的收藏')).toHaveCount(0)
})

test('重新预览后只创建一局，按新费率且不替换活动局', async ({ page }) => {
  await seed(page, [sample, range])
  const settings = '/api/settings/training'
  const { feesEnabled, tPlusOne, initialCash, adjustMode, commissionRate, minimumCommission, stampDutyRate } = await (await page.request.get(settings)).json()
  const saved = { feesEnabled, tPlusOne, initialCash, adjustMode, commissionRate, minimumCommission, stampDutyRate }
  try {
    expect((await page.request.put(settings, { data: { ...saved, feesEnabled: true, commissionRate: 0.0001 } })).ok()).toBeTruthy()
    await open(page, true)
    const observer = await page.context().newPage()
    await open(observer)
    let creates = 0
    page.on('request', req => { if (req.url().endsWith('/api/trainings') && req.method() === 'POST') creates++ })
    await manage(page)
    const preview = page.waitForResponse('**/api/training-ranges/preview')
    await row(page, '五月').getByText('开始训练').dblclick()
    const token = (await (await preview).json()).preview.previewId
    await expect(button(page, '仍要开始训练')).toBeVisible()
    expect(creates).toBe(0)
    const created = page.waitForResponse('**/api/trainings')
    await button(page, '仍要开始训练').click()
    const res = await created
    expect(res.status()).toBe(201)
    expect(res.request().postDataJSON()).toMatchObject({ previewId: token, range: { startDate: range.period.start, endDate: range.period.end } })
    await expect(page.locator('.training-topbar .workspace-title')).toContainText(sample.code)
    expect(creates).toBe(1)
    const { id } = await active(page)
    const { training } = await (await page.request.get('/api/trainings/' + id + '/bars?tf=1D')).json()
    expect(training).toMatchObject({ code: sample.code, clockMode: sample.clock, ordersEnabled: true, initialCash: 800000, adjustMode: 'raw', rules: { feesEnabled: true, commissionRate: 0.0001 } })
    await button(observer, '收藏').click()
    await expect(observer.getByText('结束当前训练后可查看历史')).toBeVisible()
    await expect(button(observer, '开局配置')).toHaveCount(0)
    await expect(observer.locator('.favorite-row')).toHaveCount(0)
    await button(observer, '训练').click()
    await expect(observer.locator('.training-topbar')).toBeVisible()
    expect((await active(page)).id).toBe(id)
    await observer.close()
  } finally {
    await page.request.put(settings, { data: saved })
  }
})

test('失效股票与日期、偏移区间停在表单', async ({ page }) => {
  await seed(page, [
    { ...sample, code: '000001' },
    { ...sample, id: 'c', name: '越界', period: { tier: '1M', start: '2028-01-01' } },
    { ...range, period: { ...range.period, start: '2026-05-09' } },
  ])
  await open(page)
  const feedback = page.locator('.launcher-submit-feedback')
  await start(page, '四月')
  await expect(feedback).toContainText('未找到')
  await expect(page.getByLabel('股票代码', { exact: true })).toHaveValue('000001')
  await start(page, '越界')
  await expect(feedback).toContainText(/晚于|超出/)
  await expect(page.locator('.launcher input[type=date]')).toHaveValue('2028-01-01')
  await start(page, '五月')
  await expect(feedback).toContainText('核对')
  await expect(page.locator('.launcher input[type=date]').first()).toHaveValue('2026-05-09')
  await expect(page.getByText(/实际 2026-05-11/)).toBeVisible()
  expect(await active(page)).toBeNull()
})

test('冲突重新载入，读取失败仍可普通开局', async ({ page }) => {
  await seed(page, [sample])
  await open(page)
  await manage(page)
  await row(page, '四月').getByText('删除').click()
  await seed(page, [range])
  await button(page, '确认删除').click()
  await expect(page.getByRole('dialog')).toContainText('重新载入')
  await button(page, '重新载入').click()
  await expect(row(page, '五月')).toBeVisible()
  await button(page, '关闭收藏').click()
  await page.route('**' + url, route => route.fulfill({ status: 500, json: { error: '收藏读取失败' } }))
  await manage(page)
  await expect(page.getByRole('dialog')).toContainText('收藏读取失败')
  await button(page, '关闭收藏').click()
  await button(page, '返回创建训练').click()
  await selectStock(page)
  await page.locator('.launcher input[type=date]').fill('2026-04-15')
  await page.locator('.submit-button').click()
  await expect(page.locator('.training-topbar .workspace-title')).toContainText(sample.code)
})

test('收藏的过期行情确认隔离背景，同一收藏能另开新局并保留旧局', async ({page})=>{
  await seed(page,[sample,range])
  await open(page,true)
  await start(page,'四月')
  await expect(button(page,'仍要开始训练')).toBeVisible()
  const blocked=page.locator('.launcher-form')
  expect(await blocked.evaluate(el=>el.inert)).toBe(true)
  await page.locator('.favorites button').first().evaluate(el=>(el as HTMLElement).focus())
  expect(await blocked.evaluate(el=>el.contains(document.activeElement))).toBe(false)
  const created=page.waitForResponse('**/api/trainings')
  await button(page,'仍要开始训练').click()
  expect((await created).status()).toBe(201)
  const old=(await active(page))
  expect(old).toMatchObject({code:sample.code,startDate:sample.period.start,tier:'1M'})
  expect((await page.request.post(`/api/trainings/${old.id}/settle`)).ok()).toBe(true)
  await page.goto('/')
  await expect(button(page,'收藏')).toBeEnabled()
  await start(page,'四月')
  const again=page.waitForResponse('**/api/trainings')
  await button(page,'仍要开始训练').click()
  expect((await again).status()).toBe(201)
  const current=await active(page)
  expect(current.id).not.toBe(old.id)
  expect(current).toMatchObject({code:old.code,tier:old.tier,startDate:old.startDate})
  expect((await (await page.request.get(`/api/trainings/${old.id}`)).json()).training).toMatchObject({id:old.id,status:'settled'})
})

test('结算直达收藏后新开局不回读旧网址', async ({ page }) => {
  test.setTimeout(80_000)
  await seed(page, [sample, range])
  await open(page)
  await start(page, '四月')
  await expect(page.locator('.training-topbar')).toBeVisible()
  const old = await active(page)
  await button(page, '提前结算').click()
  await button(page, '确认结算').click()
  await button(page, '查看历史成绩单').click()
  await expect(page.locator('.history-row[data-training-id="' + old.id + '"]')).toBeVisible()
  await button(page, '开局配置').click()
  const pending = page.waitForResponse(r => r.url().endsWith('/api/trainings') && r.request().method() === 'POST')
  await row(page, '五月').getByText('开始训练').click()
  expect((await pending).status()).toBe(201)
  const current = await active(page)
  expect(current.id).not.toBe(old.id)
  expect(current.startDate).toBe(range.period.start)
  await expect(page.locator('.training-current-date')).toContainText(current.currentDate, { timeout: 5500 })
  expect(new URL(page.url()).searchParams.get('training')).not.toBe(String(old.id))
  await expect(page.locator('.advance-button')).toBeEnabled()
})

test('收藏开局等默认设置时不能覆盖新输入', async ({ page }) => {
  await seed(page, [sample])
  await open(page)
  await manage(page)
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  const defaults = page.waitForRequest('**/api/settings/training')
  await page.route('**/api/settings/training', async route => { await wait; await route.continue() }, { times: 1 })
  await row(page, '四月').getByText('载入修改').click()
  await defaults
  const form = page.locator('.launcher-workbench')
  try {
    await expect(form).toBeVisible()
    expect(await form.evaluate(el => el.inert)).toBe(true)
  } finally { release() }
  await expect(page.getByText(/已选：.*300857/)).toBeVisible()
  await expect.poll(() => form.evaluate(el => el.inert)).toBe(false)
  expect(await active(page)).toBeNull()
})
