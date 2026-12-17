// Run against the candidate trainer build and an isolated Edge profile. Only synthetic data.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { registerFeedback } from '../../../server/dist/feedback.js'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { expect } from '@playwright/test'
import { config, github, paths, issue } from './github-fixture.mjs'
import { sandbox, start } from './lab.mjs'

const root = resolve(import.meta.dirname, '../../..')
const message = '虚构反馈：缩放图表后，希望保留上一次的显示范围。'

function forward(res, upstream, raw) {
  const type = upstream.headers.get('content-type')
  if (type) res.setHeader('Content-Type', type)
  res.writeHead(upstream.status).end(raw)
}

test('透传错误媒体类型或超长原始回执时训练器拒绝确认', async () => {
  const requestId = randomUUID(), payload = { requestId, message }
  const data = JSON.stringify({ requestId, receipt: 'FB-9999999999999999' })
  let type = 'text/plain', body = data
  const bad = createServer((req, res) => {
    req.resume()
    forward(res, new Response(body, { headers: { 'content-type': type } }), Buffer.from(body))
  })
  bad.listen(0, '127.0.0.1')
  await once(bad, 'listening')
  const app = Fastify()
  try {
    registerFeedback(app, { mode: 'local', endpoint: 'http://127.0.0.1:' + bad.address().port + '/feedback' })
    const submit = () => app.inject({ method: 'POST', url: '/api/feedback', payload })
    assert.equal((await submit()).statusCode, 502)
    type = 'application/json'
    body = data.padEnd(2049)
    assert.equal((await submit()).statusCode, 502)
    body = data
    assert.equal((await submit()).statusCode, 200)
  } finally {
    await app.close()
    bad.closeAllConnections()
    await new Promise(resolve => bad.close(resolve))
  }
})

test('真实训练器丢失首次回执，重开面板手动重试只收一份', async t => {
  const api = github()
  const lab = await start(t, { config, outbound: api.outbound })
  await checkRetry(t, { ...lab, api, sendRaw: (body, type) => fetch(lab.endpoint, {
    method: 'POST', body, headers: { 'content-type': type },
  }) })
})

test('双包经训练器真实提交，首次断线后重试只通知一次', async t => {
  const { startPair } = await import('./bundle-fixture.mjs')
  await checkRetry(t, await startPair(t), 'pair')
})

async function checkRetry(t, lab, variant = '') {
  const dir = await sandbox(t)
  const evidence = join(process.env.RELAY_EVIDENCE || dir, variant)
  await mkdir(evidence, { recursive: true })
  const { api } = lab
  const history = [], errors = []
  // Cut the first response only AFTER the real Worker has finished the D1 transaction.
  const proxy = createServer(async (req, res) => {
    try {
      assert.equal(req.url, '/feedback')
      assert.equal(req.method, 'POST')
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      const result = await lab.sendRaw(body, req.headers['content-type'])
      const raw = Buffer.from(await result.arrayBuffer())
      const reply = JSON.parse(raw)
      history.push({ input: JSON.parse(body), status: result.status, reply })
      if (history.length === 1 && result.status === 200) return res.destroy()
      forward(res, result, raw)
    } catch (err) { errors.push(err.message); res.destroy() }
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  let server, browser, page
  try {
    for (const key of Object.keys(process.env)) if (/^(TRAINER_|TDX_|FEEDBACK_)/i.test(key)) delete process.env[key]
    Object.assign(process.env, {
      HOST: '127.0.0.1', PORT: '0', OPEN_BROWSER: '0', TRAINER_DB: join(dir, 'fixture.sqlite'),
      TRAINER_DATA_DIR: dir, TRAINER_STATIC_DIR: join(root, 'web/dist'), TDX_ROOT: join(dir, 'tdx'),
    })
    const tdx = process.env.TDX_ROOT
    await mkdir(join(tdx, 'T0002/hq_cache'), { recursive: true })
    await writeFile(join(tdx, 'T0002/hq_cache/gbbq'), Buffer.alloc(4))
    await mkdir(join(tdx, 'vipdoc/sh/lday'), { recursive: true })
    const bar = Buffer.alloc(32)
    ;[20260105, 1000, 1001, 999, 1000].forEach((n, i) => bar.writeUInt32LE(n, i * 4))
    await writeFile(join(tdx, 'vipdoc/sh/lday/sh600001.day'), bar)
    process.chdir(root)
    const { startTrainerServer } = await import('../../../server/dist/index.js')
    server = await startTrainerServer({ desktop: true, feedback: { mode: 'local', endpoint: `http://127.0.0.1:${proxy.address().port}/feedback` } })
    assert.equal(server.config.databasePath, process.env.TRAINER_DB)
    assert.equal(server.config.tdxRoot, tdx)
    assert.notEqual(server.port, 8787)
    const origin = new URL(server.url).origin
    assert.deepEqual(await (await fetch(origin + '/api/feedback')).json(), { mode: 'local' })
    browser = await chromium.launch({ channel: 'msedge', headless: true })
    page = await browser.newPage({ viewport: { width: 1400, height: 890 }, locale: 'zh-CN', serviceWorkers: 'block' })
    page.on('pageerror', err => errors.push(err.message))
    page.setDefaultTimeout(12000)
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
    const panel = page.getByRole('dialog', { name: '训练器反馈与赞助' })
    const shot = name => panel.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled' })
    await page.goto(origin)
    await page.addLocatorHandler(page.locator('.whats-new-dialog'), box => button('知道了', box).click())
    await page.addLocatorHandler(page.locator('.tour-card-position'), box => button('跳过引导', box).click())
    const pet = page.getByRole('dialog', { name: '想和谁一起练盘？' })
    await pet.locator('.pet-card').filter({ hasText: '盯盯' }).click()
    await button('和盯盯一起练盘', pet).click()
    const entry = page.getByRole('button', { name: '问题反馈与支持作者' })
    await entry.click()
    await panel.getByText('仅在本机测试，不会发送给作者。').waitFor()
    const field = panel.getByLabel('问题描述', { exact: true })
    await field.fill(message)
    await shot('01-submit')
    await button('提交反馈', panel).click()
    await panel.getByText(/尚未确认收件/).waitFor()
    assert.equal(history.length, 1)
    assert.equal(history[0].status, 200)
    const saved = await lab.rows()
    assert.equal(saved.length, 1)
    const { request_id: requestId, receipt, delivery } = saved[0]
    assert.equal(saved[0].message, message)
    assert.equal(delivery, 'pending')
    assert.match(receipt, /^FB-[A-F0-9]{16}$/)
    assert.deepEqual(history[0], { input: { requestId, message }, status: 200, reply: { requestId, receipt } })
    await shot('02-lost')
    await button('关闭', panel).click()
    await entry.click()
    await expect(field).toHaveValue(message)
    await button('重新提交', panel).click()
    await panel.getByText('本机测试已收件').waitFor()
    await panel.getByText(receipt, { exact: false }).waitFor()
    assert.equal(history.length, 2)
    assert.deepEqual(history[1], history[0])
    assert.deepEqual(await lab.rows(), saved)
    assert.deepEqual(errors, [])
    await shot('03-receipt')
    assert.deepEqual(api.calls, [])
    assert.equal(await lab.tick(), 'ok')
    assert.equal(await lab.tick(), 'ok')
    assert.deepEqual(api.calls.map(c => c.route), paths)
    assert.deepEqual(api.calls[3].body, issue(receipt))
    assert.deepEqual(await lab.rows(), [{ ...saved[0], delivery: 'sent', issue_no: 52 }])
    t.diagnostic('2 local ticks / 1 matching simulated GitHub Issue / 0 Internet calls')
    t.diagnostic(`Edge ${browser.version()} · 2 requests / 1 receipt / 1 D1 record · ${receipt}`)
  } catch (err) {
    if (page) await page.screenshot({ path: join(evidence, 'ui-failure.png') }).catch(() => {})
    throw err
  } finally {
    await browser?.close()
    await server?.shutdown()
    proxy.closeAllConnections()
    await new Promise(resolve => proxy.close(resolve))
  }
}
