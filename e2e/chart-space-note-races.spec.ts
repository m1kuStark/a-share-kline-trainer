import { test, expect, type Page, type Response } from '@playwright/test'

async function prepare(page: Page) {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const created = await page.request.post('/api/trainings', { data: {
    code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000,
  } })
  expect(created.status()).toBe(201)
  const id: number = (await created.json()).training.id
  for (const shares of [100, 200]) {
    expect((await page.request.post(`/api/trainings/${id}/trade`, { data: { side: 'buy', shares } })).ok()).toBe(true)
  }
  const { trades } = await (await page.request.get(`/api/trainings/${id}`)).json()
  const note = ({ seq, date }: { seq: number; date: string }) => ({
    seq, path: `/api/trainings/${id}/trades/${seq}/note`, key: `trainer.trade-note.${id}.${date}.${seq}`,
  })
  await page.goto('/')
  const panel = page.locator('.trade-marker-details')
  expect(trades).toHaveLength(2)
  expect(trades[0].date).toBe(trades[1].date)
  const badge = page.locator('.trade-marker-badge[data-side="buy"][data-count="2"]')
  await expect(badge).toHaveCount(1)
  await expect(badge).toHaveText('B2')
  const first = note(trades[0]), second = note(trades[1])
  const row = (seq: number) => panel.locator('.details-list button').filter({ hasText: ` · #${seq} · ` })
  async function openGroup() {
    await badge.click()
    await expect(panel).toBeVisible()
    await expect(panel.locator('.details-list li')).toHaveCount(2)
    await expect(row(first.seq)).toHaveAttribute('aria-pressed', 'true')
  }
  return { first, second, row, openGroup, panel, input: panel.getByLabel('本次交易笔记') }
}

// Hold only this note/method. Successful responses come from the real isolated server;
// a simulated 503 exercises the same client error path without writing to the database.
async function holdResponse(page: Page, path: string, method: 'GET' | 'PUT', fail: boolean) {
  let arrived!: () => void, release!: () => void
  const pending = new Promise<void>(resolve => { arrived = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route(`**${path}`, async route => {
    if (route.request().method() !== method) return route.continue()
    const response = fail ? undefined : await route.fetch()
    arrived()
    await gate
    if (response) await route.fulfill({ response })
    else await route.fulfill({ status: 503, json: { error: 'note service unavailable' } })
  })
  return { pending, release }
}

async function afterResponse(page: Page, response: Promise<Response>) {
  await (await response).finished()
  // Observe textarea, Teleport pin and cache after the fetch continuation and Vue render.
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
}

async function verifyLateRead(page: Page, fail: boolean) {
  const { first, openGroup, panel, input } = await prepare(page)
  expect((await page.request.put(first.path, { data: { note: '已保存的旧稿' } })).ok()).toBe(true)
  if (fail) await page.evaluate(key => localStorage.setItem(key, '断网时的旧缓存'), first.key)
  const held = await holdResponse(page, first.path, 'GET', fail)
  try {
    await openGroup()
    await held.pending
    await panel.getByRole('tab', { name: '笔记' }).click()
    await input.fill('用户刚输入的新稿')
    const received = page.waitForResponse(r => r.url().endsWith(first.path) && r.request().method() === 'GET')
    held.release()
    await afterResponse(page, received)
    expect(await input.inputValue()).toBe('用户刚输入的新稿')
    expect((await (await page.request.get(first.path)).json()).note).toBe('已保存的旧稿')
  } finally { held.release() }
}

async function verifyLateSave(page: Page, fail: boolean) {
  const { first, second, row, openGroup, panel, input } = await prepare(page)
  const held = await holdResponse(page, first.path, 'PUT', fail)
  try {
    const readFirst = page.waitForResponse(r => r.url().endsWith(first.path))
    await openGroup()
    await afterResponse(page, readFirst)
    await panel.getByRole('tab', { name: '笔记' }).click()
    await input.fill('第一笔已提交')
    await panel.getByRole('button', { name: '保存笔记' }).click()
    await held.pending
    const readSecond = page.waitForResponse(r => r.url().endsWith(second.path))
    const secondRow = row(second.seq)
    await secondRow.click()
    await afterResponse(page, readSecond)
    await input.fill('第二笔未提交草稿')
    const pin = panel.locator('.details-pin')
    await expect(pin).toHaveAttribute('aria-pressed', 'true')
    const received = page.waitForResponse(r => r.url().endsWith(first.path) && r.request().method() === 'PUT')
    held.release()
    await afterResponse(page, received)

    // Keep every independent consequence in the RED receipt, not just the first mismatch.
    expect.soft(await secondRow.getAttribute('aria-pressed')).toBe('true')
    expect.soft(await input.inputValue()).toBe('第二笔未提交草稿')
    expect.soft(await pin.getAttribute('aria-pressed')).toBe('true')
    expect.soft(await panel.getByRole('alert').count()).toBe(0)
    const cache = await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [first.key, second.key])
    expect.soft(cache).toEqual([fail ? null : '第一笔已提交', null])
    expect.soft((await (await page.request.get(first.path)).json()).note).toBe(fail ? '' : '第一笔已提交')
    expect.soft((await (await page.request.get(second.path)).json()).note).toBe('')
  } finally { held.release() }
}

test('keeps edits when the selected note GET arrives late', async ({ page }) => verifyLateRead(page, false))
test('keeps edits when the selected note GET falls back to cache late', async ({ page }) => verifyLateRead(page, true))
test('applies a late successful note PUT only to the submitted trade', async ({ page }) => verifyLateSave(page, false))
test('keeps a late failed note PUT out of the newly selected trade', async ({ page }) => verifyLateSave(page, true))

test('reports a current note save error and releases only its pin after retry', async ({ page }) => {
  const { first, openGroup, panel, input } = await prepare(page)
  const read = page.waitForResponse(r => r.url().endsWith(first.path))
  await openGroup()
  await afterResponse(page, read)
  await panel.getByRole('tab', { name: '笔记' }).click()
  const save = panel.getByRole('button', { name: '保存笔记' })
  const pin = panel.locator('.details-pin')
  const tooLong = '长'.repeat(4001)
  await input.fill(tooLong)
  await save.click()
  await expect(panel.getByRole('alert')).toContainText('笔记保存失败')
  await expect(pin).toHaveAttribute('aria-pressed', 'true')
  expect(await input.inputValue()).toBe(tooLong)
  expect(await page.evaluate(key => localStorage.getItem(key), first.key)).toBeNull()
  expect((await (await page.request.get(first.path)).json()).note).toBe('')

  await input.fill('本笔重试成功')
  await save.click()
  await expect(pin).toHaveAttribute('aria-pressed', 'false')
  await expect(panel.getByRole('alert')).toHaveCount(0)
  expect(await page.evaluate(key => localStorage.getItem(key), first.key)).toBe('本笔重试成功')
  expect((await (await page.request.get(first.path)).json()).note).toBe('本笔重试成功')
})

test('C-NOTE saves to the same trade cannot overtake a pending write', async ({ page }) => {
  test.setTimeout(60000)
  const {first, openGroup, panel, input} = await prepare(page)
  const held = await holdResponse(page, first.path, 'PUT', false)
  const requests: string[] = []
  page.on('request', r => { if (r.method() === 'PUT' && r.url().endsWith(first.path)) requests.push(r.postDataJSON().note) })
  await openGroup()
  await panel.getByRole('tab', { name: '笔记' }).click()
  const save = panel.getByRole('button', {name:'保存笔记'})
  try {
    await input.fill('旧稿')
    await save.click()
    await held.pending
    await input.clear()
    await save.click()
    await page.waitForTimeout(200)
    expect(requests).toEqual(['旧稿'])
  } finally { held.release() }
  await expect.poll(() => requests).toEqual(['旧稿',''])
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), first.key)).toBe('')
  expect((await (await page.request.get(first.path)).json()).note).toBe('')
  await expect(page.locator('.trade-note-bubble')).toHaveCount(0)
})

test('C-NOTE bubble opens the noted trade and the badge returns to trade facts', async ({page}) => {
  const {second, panel, input, openGroup} = await prepare(page)
  expect((await page.request.put(second.path,{data:{note:'看第二笔'}})).ok()).toBe(true)
  await page.reload()
  await page.locator('.trade-note-bubble').click()
  await expect(input).toHaveValue('看第二笔')
  await openGroup()
  await expect(panel.getByRole('tab',{name:'买卖数据'})).toHaveAttribute('aria-selected','true',{timeout:1500})
  await expect(panel.locator('.details-facts')).toBeVisible()
})
