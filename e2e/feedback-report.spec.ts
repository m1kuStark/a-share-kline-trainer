import { createServer } from 'node:http'
import Fastify from 'fastify'
import { expect, test, type Page } from '@playwright/test'
import { registerFeedback } from '../server/src/feedback'
import { localInbox } from '../services/feedback/local.mjs'
import { evidencePath } from './runtime'

const open = (page: Page) => page.getByRole('button', { name: '问题反馈与支持作者' }).click()
const dialog = (page: Page) => page.getByRole('dialog', { name: '训练器反馈与赞助' })
const text = (page: Page) => dialog(page).getByLabel('问题描述', { exact: true })
const submit = (page: Page) => dialog(page).getByRole('button', { name: '提交反馈', exact: true })
const close = (page: Page) => dialog(page).getByRole('button', { name: '关闭', exact: true }).click()
const draftKey = 'trainer.feedback.outbox.v1'
const message = '测试反馈：切换到周线后，再回到日线，刚才的缩放比例没有保留。'

test.beforeEach(async ({ page }) => {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post('/api/trainings/' + active.id + '/abandon')).ok()).toBe(true)
})

// 只将本次浏览器的反馈请求转给真实环回 Fastify 和独立收件箱。其他请求仍走 Journey 应用。
async function journey(page: Page, run: (ctx: {
  received: () => { message: string; receipt: string; request_id: string }[]
  sent: { requestId: string; message: string }[]
  loseNextReply: () => void
  holdLookup: (until: Promise<void>) => void
  refuseNext: (status: number) => void
}) => Promise<void>) {
  const box = localInbox(':memory:'), inbox = createServer(box.serve), relay = Fastify()
  const sent: { requestId: string; message: string }[] = [], errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  let lookup: Promise<void> | undefined
  let lose = false, refuse = 0
  try {
    await new Promise<void>(ok => inbox.listen(0, '127.0.0.1', ok))
    const addr = inbox.address()
    if (!addr || typeof addr === 'string') throw Error('未取得本次服务地址')
    registerFeedback(relay, { mode: 'local', endpoint: 'http://127.0.0.1:' + addr.port + '/feedback' })
    const origin = await relay.listen({ host: '127.0.0.1', port: 0 })
    await page.context().route('**/api/feedback', async route => {
      const post = route.request().method() === 'POST'
      if (post) sent.push(route.request().postDataJSON())
      if (post && refuse) {
        const status = refuse
        refuse = 0
        return route.fulfill({ status, json: { code: 'UNCONFIRMED' } })
      }
      const response = await route.fetch({ url: origin + '/api/feedback', maxRedirects: 0 })
      if (!post && lookup) await lookup
      if (post && lose) { lose = false; await route.abort('failed'); return }
      await route.fulfill({ response })
    })
    await page.goto('/')
    await expect(page.locator('.launcher')).toBeVisible()
    await run({ sent, holdLookup: until => { lookup = until }, refuseNext: status => { refuse = status }, loseNextReply: () => { lose = true },
      received: () => box.db.prepare('SELECT message, receipt, request_id FROM feedback_inbox ORDER BY created_at').all() })
    expect(errors).toEqual([])
  } finally {
    await page.context().unrouteAll({ behavior: 'wait' })
    await relay.close()
    await new Promise<void>(ok => { inbox.close(() => ok()); inbox.closeAllConnections() })
    box.close()
  }
}

test('只发手写的问题并核对真实收件编号', async ({ page }) => {
  await journey(page, async ({ sent, received }) => {
    const panel = dialog(page)
    if (await page.locator('body').evaluate(el => el.classList.contains('dark'))) await page.locator('.theme-toggle').click()
    await open(page)
    await expect(text(page)).toBeVisible({ timeout: 3500 })
    await expect(panel).toContainText('仅在本机测试')
    await text(page).fill('   ')
    await expect(submit(page)).toBeDisabled()
    await text(page).fill(message)
    await panel.getByRole('tab', { name: '赞助与打赏' }).click()
    await panel.getByRole('tab', { name: '问题反馈' }).click()
    await expect(text(page)).toHaveValue(message)
    await page.screenshot({ path: evidencePath('report-light.png') })
    await panel.getByRole('button', { name: '改用邮件' }).click()
    await expect(panel.getByLabel('现象', { exact: true })).toHaveValue(message)
    await expect(panel).not.toContainText('在线反馈暂未启用')
    await expect(panel.getByRole('button', { name: '保存并复制' })).toBeVisible()
    await close(page)
    await page.locator('.theme-toggle').click()
    await expect(page.locator('body')).toHaveClass(/dark/)
    await open(page)
    await page.setViewportSize({ width: 375, height: 530 })
    await text(page).fill('测'.repeat(2000))
    await expect(text(page)).toHaveAttribute('maxlength', '2000')
    await expect(panel.getByText('2000 / 2000')).toBeVisible()
    await text(page).fill(message)
    await expect(submit(page)).toBeInViewport()
    expect(await panel.locator('.tip-dialog').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: evidencePath('report-dark.png') })
    expect(sent).toEqual([])
    expect(received()).toEqual([])
    await submit(page).dblclick()
    await expect(panel.getByRole('status')).toContainText('本机测试已收件')
    await expect(panel).toContainText('这次测试没有把内容发送给作者。')
    expect(received()).toHaveLength(1)
    const first = received()[0]
    expect(first.message).toBe(message)
    expect(sent).toEqual([{ requestId: first.request_id, message }])
    await expect(panel.getByRole('status')).toContainText(first.receipt)
    expect(await page.evaluate(key => localStorage.getItem(key), draftKey)).toBeNull()
    await page.screenshot({ path: evidencePath('report-done.png') })
  })
})

test('回执丢失时保留同一草稿并允许手动重试', async ({ page }) => {
  await journey(page, async ({ sent, received, loseNextReply }) => {
    await open(page)
    await text(page).fill(message)
    loseNextReply()
    await submit(page).click()
    await expect(dialog(page).getByRole('status')).toContainText('尚未确认')
    expect(received()).toHaveLength(1)
    await page.screenshot({ path: evidencePath('report-retry.png') })
    await close(page)
    await page.reload()
    await open(page)
    await expect(text(page)).toHaveValue(message)
    expect(sent).toHaveLength(1)
    await dialog(page).getByRole('button', { name: '重新提交' }).click()
    await expect(dialog(page).getByRole('status')).toContainText(received()[0].receipt)
    expect(sent).toEqual([sent[0], sent[0]])
    expect(received()).toHaveLength(1)
  })
})

test('修改和删除草稿以及存储不可写都不误报', async ({ page }) => {
  await journey(page, async ({ sent, received, loseNextReply }) => {
    await open(page)
    await text(page).fill(message)
    loseNextReply()
    await submit(page).click()
    await expect(dialog(page).getByRole('status')).toContainText('尚未确认')
    await text(page).fill('第二件测试问题')
    const read = () => page.evaluate(key => localStorage.getItem(key), draftKey)
    expect(JSON.parse((await read())!).requestId).not.toBe(sent[0].requestId)
    await dialog(page).getByRole('button', { name: '清除草稿' }).click()
    expect(await read()).toBeNull()
    await close(page)
    await open(page)
    await expect(text(page)).toHaveValue('')
    await page.evaluate(key => {
      const original = Storage.prototype.setItem
      Storage.prototype.setItem = function (k, v) {
        if (k === key) throw new DOMException('storage disabled', 'QuotaExceededError')
        return original.call(this, k, v)
      }
    }, draftKey)
    await text(page).fill('第二件测试问题')
    await expect(dialog(page)).toContainText('无法保存草稿')
    expect(sent).toHaveLength(1)
    await submit(page).click()
    await expect(dialog(page).getByRole('status')).toContainText('本机测试已收件')
    expect(sent[1].requestId).not.toBe(sent[0].requestId)
    expect(received().map(row => row.message)).toEqual([message, '第二件测试问题'])
  })
})

test('写入中断时清除和收件都不能恢复旧草稿', async ({ page }) => {
  await journey(page, async ({ received }) => {
    await open(page)
    const stored = () => page.evaluate(key => localStorage.getItem(key), draftKey)
    const clear = dialog(page).getByRole('button', { name: '清除草稿' })
    await text(page).fill('初稿')
    expect(await stored()).toContain('初稿')
    await page.evaluate(key => {
      const set = Storage.prototype.setItem, remove = Storage.prototype.removeItem
      let firstRemoval = true
      Storage.prototype.setItem = function (k, v) {
        if (k === key && v.includes('未存')) throw new DOMException('full', 'QuotaExceededError')
        return set.call(this, k, v)
      }
      Storage.prototype.removeItem = function (k) {
        if (k === key && firstRemoval) { firstRemoval = false; throw Error('remove failed') }
        return remove.call(this, k)
      }
    }, draftKey)
    await text(page).fill('未存的修改')
    await expect(dialog(page)).toContainText('无法保存草稿')
    await clear.click()
    await expect(dialog(page)).toContainText('未能清除', { timeout: 2500 })
    await clear.click()
    expect(await stored()).toBeNull()
    await text(page).fill('初稿二')
    await text(page).fill('未存的修改二')
    await submit(page).click()
    await expect(dialog(page).getByRole('status')).toContainText('本机测试已收件')
    expect(received().map(row => row.message)).toEqual(['未存的修改二'])
    expect(await stored()).toBeNull()
    await close(page); await open(page)
    await expect(text(page)).toHaveValue('')
  })
})

test('两窗口改写同一草稿产生两个独立编号', async ({ page }) => {
  await journey(page, async ({ sent, received }) => {
    await open(page)
    await text(page).fill('初稿')
    const another = await page.context().newPage()
    try {
      await another.goto(page.url()); await open(another)
      await expect(text(another)).toHaveValue('初稿')
      await text(page).fill('第一窗')
      await text(another).fill('第二窗')
      await submit(page).click()
      await expect(dialog(page).getByRole('status')).toContainText('本机测试已收件')
      const saved = await another.evaluate(key => localStorage.getItem(key), draftKey)
      expect(saved).toContain('第二窗')
      await another.reload(); await open(another)
      await expect(text(another)).toHaveValue('第二窗')
      await submit(another).click()
      await expect.poll(() => sent.length).toBe(2)
      expect(sent[0].requestId).not.toBe(sent[1].requestId)
      await expect(dialog(another).getByRole('status')).toContainText('本机测试已收件')
      expect(received().map(item => item.message)).toEqual(['第一窗', '第二窗'])
    } finally { await another.close() }
  })
})

test('重开面板准确恢复拒收和限频状态', async ({ page }) => {
  await journey(page, async ({ sent, received, refuseNext }) => {
    await open(page)
    for (const code of [400, 409, 429]) {
      await text(page).fill('模拟请求 ' + code)
      refuseNext(code)
      await submit(page).click()
      const error = code === 429 ? '提交过于频繁' : '本次内容未受理'
      await expect(dialog(page).getByRole('status')).toContainText(error)
      await close(page); await open(page)
      await expect(text(page)).toHaveValue('模拟请求 ' + code)
      expect(await dialog(page).getByRole('status').innerText()).toContain(error)
      if (code !== 429) await expect(submit(page)).toBeDisabled()
    }
    expect(received()).toEqual([])
    await dialog(page).getByRole('button', { name: '重新提交' }).click()
    await expect(dialog(page).getByRole('status')).toContainText('本机测试已收件')
    expect(sent[3]).toEqual(sent[2])
  })
})

test('重复转邮件只替换上次自动带入的现象', async ({ page }) => {
  await journey(page, async ({ sent }) => {
    const symptom = dialog(page).getByLabel('现象', { exact: true })
    for (const step of [1, 2, 3]) {
      await open(page)
      const current = '新问题' + step
      await text(page).fill(current)
      await dialog(page).getByRole('button', { name: '改用邮件' }).click()
      await expect(symptom).toBeVisible()
      expect(await symptom.inputValue()).toBe(step === 3 ? '手写现象' : current)
      if (step === 2) await symptom.fill('手写现象')
      await close(page)
    }
    expect(sent).toEqual([])
  })
})

test('初次读取失败可在原面板重查且不会自动发件', async ({page}) => {
  await journey(page, async ({sent,received}) => {
    await page.route('**/api/feedback', route => route.abort('failed'), { times:1 })
    await open(page)
    const panel = dialog(page)
    await expect(panel).toContainText('暂时无法读取反馈方式')
    await expect(panel).not.toContainText('在线反馈暂未启用')
    await panel.getByLabel('现象',{exact:true}).fill('保留我的邮件草稿')
    await panel.getByRole('button',{name:'重新检查反馈方式'}).click()
    await expect(text(page)).toBeVisible()
    await expect(text(page)).toHaveValue('')
    await panel.getByRole('button',{name:'改用邮件'}).click()
    await expect(panel.getByLabel('现象',{exact:true})).toHaveValue('保留我的邮件草稿')
    expect(sent).toHaveLength(0)
    expect(received()).toHaveLength(0)
  })
})

test('慢启动不误判为邮件模式，也不抢回主动切换的邮件草稿', async ({page}) => {
  await journey(page, async ({sent,holdLookup}) => {
    for (const switchToMail of [false,true]) {
      let release!: () => void
      const wait = new Promise<void>(resolve => { release = resolve })
      holdLookup(wait)
      const started = page.waitForRequest(/\/api\/feedback$/)
      const finished = page.waitForResponse(/\/api\/feedback$/,{timeout:10000})
      await open(page)
      await started
      const panel = dialog(page)
      try {
        if (switchToMail) {
          await panel.getByRole('button',{name:'改用邮件'}).click({timeout:1500})
          await panel.getByLabel('现象',{exact:true}).fill('保留输入')
        } else {
          // 确定跨过原本的 2s 截止点，再让真实的本机响应通过。
          await page.waitForTimeout(2300)
          await expect.soft(panel).toContainText('正在读取反馈方式',{timeout:300})
        }
      } finally { release() }
      await (await finished).finished()
      await page.evaluate(() => new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))))
      if (switchToMail) {
        await expect(panel.getByLabel('现象',{exact:true})).toHaveValue('保留输入')
        await expect(text(page)).toHaveCount(0)
      } else await expect(text(page)).toBeVisible({timeout:3000})
      await close(page)
    }
    expect(sent).toHaveLength(0)
  })
})

test('隐私提示只占一句话，按需展开说明不发送也不丢草稿', async ({ page }) => {
  let posts = 0
  const notice = '由测试人员接收。正文保存 30 天。可凭反馈编号申请删除。'
  await page.route('**/api/feedback', route => {
    if (route.request().method() === 'POST') { posts++; return route.abort() }
    return route.fulfill({ json: { mode: 'online', notice } })
  })
  await page.goto('/')
  await open(page)
  const panel = dialog(page), field = text(page)
  const warning = '请勿填写个人隐私或账户信息。'
  await expect(field).toHaveAccessibleDescription(warning, { timeout: 4000 })
  await expect(panel.getByText(warning, { exact: true })).toBeVisible()
  await expect(panel.getByText(notice)).toBeHidden()
  await field.fill(message)
  const summary = panel.getByText('反馈说明', { exact: true })
  await field.press('Tab')
  await expect(summary).toBeFocused()
  const anchorX = () => summary.evaluate(el => el.getBoundingClientRect().right)
  const before = await anchorX()
  await summary.press('Enter')
  expect(Math.abs(await anchorX() - before)).toBeLessThanOrEqual(1)
  await expect(panel.getByText(notice)).toBeVisible()
  await expect(panel.getByText(/不附带日志/)).toBeVisible()
  await page.setViewportSize({ width: 375, height: 530 })
  expect(await panel.locator('.tip-dialog').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await summary.press('Tab')
  await expect(panel.getByRole('button', { name: '改用邮件' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(summary).toBeFocused()
  await summary.press('Space')
  await expect(panel.getByText(notice)).toBeHidden()
  await expect(field).toHaveValue(message)
  await expect(submit(page)).toBeEnabled()
  expect(posts).toBe(0)
})

test('普通启动默认提供提交反馈，不要求手工发邮件', async ({ page }) => {
  const posted: string[] = []
  await page.route('**/api/feedback', route => {
    if (route.request().method() === 'GET') return route.continue()
    posted.push(route.request().method())
    return route.abort()
  })
  await page.goto('/')
  await open(page)
  await expect(submit(page)).toBeVisible({ timeout: 4000 })
  await expect(submit(page)).toBeDisabled()
  await expect(dialog(page).getByText(/中国大陆以外/)).toBeHidden()
  await text(page).fill(message)
  await expect(submit(page)).toBeEnabled()
  await dialog(page).getByText('反馈说明', { exact: true }).click()
  await expect(dialog(page).getByText(/中国大陆以外/)).toBeVisible()
  await dialog(page).getByRole('button', { name: '改用邮件' }).click()
  await expect(dialog(page).getByLabel('现象', { exact: true })).toHaveValue(message)
  expect(posted).toEqual([])
})

test('正式模式点击提交只发送一份原文，收到匹配编号后清除草稿', async ({ page }) => {
  const sent: unknown[] = [], receipt = 'FB-1234567890ABCDEF'
  await page.route('**/api/feedback', route => {
    if (route.request().method() === 'GET') return route.continue()
    const body = route.request().postDataJSON()
    sent.push(body)
    return route.fulfill({ json: { requestId: body.requestId, receipt } })
  })
  await page.goto('/')
  await open(page)
  await text(page).fill(message)
  const draft = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), draftKey)
  expect(draft).toMatchObject({ message, mode: 'online', state: 'draft' })
  expect(draft.requestId).toMatch(/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/)
  expect(sent).toEqual([])
  await submit(page).click()
  await expect(dialog(page).getByRole('status')).toContainText('反馈已收到')
  await expect(dialog(page).getByRole('status')).toContainText(receipt)
  expect(sent).toEqual([{ requestId: draft.requestId, message }])
  expect(await page.evaluate(key => localStorage.getItem(key), draftKey)).toBeNull()
})
