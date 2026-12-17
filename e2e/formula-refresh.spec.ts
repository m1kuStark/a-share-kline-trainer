import { expect, test } from '@playwright/test'
import { choosePaneIndicator } from './support/formula-studio'

// Split the two real load phases, rather than assuming that the second response wins.
test('推进只请求一次对应新轴的数据源，不让慢开盘覆盖收盘', async ({ page }) => {
  const active = await (await page.request.get('/api/trainings/active')).json()
  if (active.training) expect((await page.request.post(`/api/trainings/${active.training.id}/abandon`)).ok()).toBe(true)
  const name = '刷新探针'
  const f = await page.request.post('/api/formulas', { data: { name, placement: 'main', source: '收价:C;源值:FINANCE(1);' } })
  expect(f.status()).toBe(201)
  const formula = await f.json()
  const create = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1000000, clock_mode: 'open_close' } })
  expect(create.status()).toBe(201)
  const id = (await create.json()).training.id
  let deliver!: () => void
  const wait = new Promise<void>(resolve => { deliver = resolve })
  const stamps: string[] = []
  let delayed = false, delivered = false
  await page.route('**/api/formulas/chart-sources', async route => {
    const data = route.request().postDataJSON()
    const response = await route.fetch()
    const phase = (await response.json()).observation.currentPhase
    stamps.push(phase + ':' + data.chartFrom)
    if (phase === 'open') { delayed = true; await wait }
    // Distinguish stale external data from fresh chart bars, even if both have the same close.
    const json = await response.json()
    json.finance = [{ id: 1, value: phase === 'open' ? 111 : 222 }]
    await route.fulfill({ response, json })
    if (phase === 'open') delivered = true
  })
  try {
    await page.goto('/')
    await choosePaneIndicator(page, '主图', name)
    await expect.poll(() => delayed).toBe(true)
    const response = page.waitForResponse(/\/bars\?/)
    await page.getByRole('button', { name: '推进下一日', exact: true }).click()
    const { bars } = await (await response).json()
    const readout = page.locator('[data-pane-key="main"] .formula-readouts b').first()
    await expect(readout).toHaveText(bars.at(-1).close.toFixed(3))
    await expect(page.locator('[data-pane-key="main"] .formula-readouts b').nth(1)).toHaveText('222.000')
    deliver()
    await expect.poll(() => delivered).toBe(true)
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await expect(readout).toHaveText(bars.at(-1).close.toFixed(3))
    await expect(page.locator('[data-pane-key="main"] .formula-readouts b').nth(1)).toHaveText('222.000')
    expect(stamps.filter(s => s.startsWith('open:'))).toHaveLength(1)
    expect(stamps.filter(s => s.startsWith('close:'))).toEqual(['close:' + bars[0].date])
  } finally {
    deliver()
    await page.request.post(`/api/trainings/${id}/abandon`)
    await page.request.delete('/api/formulas/' + (formula.formula ?? formula).id)
  }
})

test('副图等资料时保留可点击的选择器，切回内置不被响应抢回', async ({ page }) => {
  const active = await (await page.request.get('/api/trainings/active')).json()
  if (active.training) expect((await page.request.post(`/api/trainings/${active.training.id}/abandon`)).ok()).toBe(true)
  const name = '等待资料'
  const f = await page.request.post('/api/formulas', { data: { name, placement: 'sub', source: '值:C;' } })
  expect(f.status()).toBe(201)
  const formula = await f.json()
  const create = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1000000 } })
  expect(create.status()).toBe(201)
  const id = (await create.json()).training.id
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/formulas/context?*', async route => {
    const response = await route.fetch()
    await wait
    await route.fulfill({ response })
  })
  try {
    await page.goto('/')
    const entry = page.getByRole('button', { name: /^切换副图 3指标，当前 / })
    await entry.click({ timeout: 6000 })
    await page.getByRole('menuitemradio', { name, exact: true }).click()
    await expect(entry).toHaveAccessibleName('切换副图 3指标，当前 ' + name, { timeout: 3000 })
    const response = page.waitForResponse(/formulas\/context/)
    await choosePaneIndicator(page, '副图 3', 'KDJ')
    release()
    await response
    await expect(entry).toHaveAccessibleName('切换副图 3指标，当前 KDJ')
  } finally {
    release()
    await page.request.post(`/api/trainings/${id}/abandon`)
    await page.request.delete('/api/formulas/' + (formula.formula ?? formula).id)
  }
})
