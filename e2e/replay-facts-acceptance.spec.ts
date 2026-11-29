// REPLAY-FACTS-02 可复用验收门禁：导入已提交的演示录像（合成数据，非个人训练库），
// 在真实生产构建 + 系统 Edge 下核对 A-D 四类录像事实、只读边界与逐步披露。
// 演示文件由 e2e/fixtures/build-replay-acceptance-demo.ts 生成；本 spec 不启动服务，
// 统一走 npm run journey（独立 run/DB/端口/TDX 快照）。
import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { evidencePath } from './runtime'

const demoPath = fileURLToPath(new URL('./fixtures/replay-facts-acceptance-demo.gz', import.meta.url))
const demoBytes = () => readFile(demoPath)

async function library(page: Page) {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post(`/api/trainings/${active.id}/abandon`)
  await page.addInitScript(() => localStorage.setItem('trainer_theme', 'light'))
  await page.goto('/')
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  await expect(page.getByRole('heading', { name: '训练录像', exact: true })).toBeVisible()
  await expect(page.getByLabel('导入录制', { exact: true })).toBeEnabled()
  const requests: string[] = []
  await page.route('**/api/**', route => {
    if (!/\/api\/(lifecycle\/|diagnostics\/events)/.test(route.request().url())) {
      requests.push(`${route.request().method()} ${route.request().url()}`)
    }
    return route.abort()
  })
  return requests
}

async function importDemo(page: Page) {
  const bytes = await demoBytes()
  await page.getByLabel('导入录制', { exact: true }).setInputFiles({
    name: 'replay-facts-acceptance-demo.gz',
    mimeType: 'application/gzip',
    buffer: bytes,
  })
  await expect(page.getByRole('button', { name: '关闭回放' })).toBeVisible()
  await expect(page.locator('.replay-phase')).toBeVisible()
}

function facts(page: Page) {
  return page.getByRole('region', { name: '录像事实' })
}

test('演示录像验收：同日两步还原成交、原订单与理由，只读且无 order.fill', async ({ page }) => {
  test.setTimeout(90_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  // 先验演示产物本身：2 个检查点、无外部交割单/成交写入动作。
  const compact = JSON.parse(gunzipSync(await demoBytes()).toString('utf8'))
  expect(compact.schemaVersion).toBe(2)
  expect(compact.checkpoints).toHaveLength(2)
  expect(compact.events.map((event: { action: string }) => event.action)).not.toContain('order.fill')

  const api = await library(page)
  await importDemo(page)
  const panel = facts(page)
  await expect(page.locator('.replay-phase')).toHaveText('开盘')
  await expect(page.locator('.replay-day')).toContainText('第 1 / 2 步 · 2026-01-05')
  await expect(page.locator('.replay-meta')).toHaveAttribute('title', /版本 1\.3\.8/)
  await expect(page.locator('.replay-meta')).toHaveAttribute('title', /提交 demo-replay-facts-02/)

  // 已见成交：市价、开盘、理由按原话显示为纯文本，不执行录制里的 HTML。
  await expect(panel).toContainText('成交理由：开盘试仓 <b>原话</b>')
  await expect(panel.locator('b')).toHaveCount(0)
  await expect(panel.locator('.terms').first()).toContainText('开盘 · 市价成交')
  await expect(panel.getByLabel('查看成交').locator('option')).toHaveCount(1)
  await expect(page.getByText('收盘触发，仅此步可见', { exact: true })).toHaveCount(0)

  // 原订单：开盘检查点只有两笔待触发；提交理由、系统原因与触发条件按快照还原。
  await expect(panel.getByLabel('查看订单').locator('option')).toHaveCount(2)
  await panel.getByLabel('查看订单').selectOption('19')
  await expect(panel).toContainText('待触发 · 卖出止损 · 200股 @12.34')
  await expect(panel).toContainText('提交理由：严格止损：跌破 12.34')
  await expect(panel).toContainText('系统原因：未记录')
  await panel.locator('details summary').click()
  await expect(panel).toContainText('触发方向：下触')
  await expect(panel).toContainText('有效期至：未记录')
  await panel.getByLabel('查看订单').selectOption('21')
  await expect(panel).toContainText('待触发 · 买入限价 · 100股 @9')
  await expect(panel).toContainText('提交理由：回踩 9 元附近再加一手')

  const bars = () => page.evaluate(() => (window as any).__trainerChart.bars().at(-1).date)
  await expect.poll(bars).toBe('2026-01-03')
  await page.screenshot({ path: evidencePath('acceptance-demo-open.png') })

  // 收盘步：同一订单走到已成交/已撤单，成交与原订单按各自快照更新，不混写。
  await page.locator('.replay-head h2').click()
  await page.keyboard.press('PageDown')
  await expect(page.locator('.replay-phase')).toHaveText('收盘')
  await expect(page.locator('.replay-day')).toContainText('第 2 / 2 步 · 2026-01-05')
  await expect.poll(bars).toBe('2026-01-05')
  await expect(panel.getByLabel('查看订单').locator('option')).toHaveCount(4)
  await panel.getByLabel('查看订单').selectOption('21')
  await expect(panel).toContainText('已成交 · 买入限价 · 100股 @9')
  await expect(panel).toContainText('系统原因：引擎：filled')
  await panel.locator('details summary').click()
  await expect(panel).toContainText('成交：2026-01-05 收盘')
  await panel.getByLabel('查看订单').selectOption('19')
  await expect(panel).toContainText('已撤单 · 卖出止损 · 200股 @12.34')
  await expect(panel).toContainText('系统原因：引擎：cancelled')
  await panel.getByLabel('查看订单').selectOption('23')
  await expect(panel).toContainText('已过期')
  await panel.getByLabel('查看订单').selectOption('24')
  await expect(panel).toContainText('已拒绝')
  await panel.getByLabel('查看订单').selectOption('21')

  await panel.getByLabel('查看成交').selectOption('2')
  await expect(panel).toContainText('成交理由：收盘触发，仅此步可见')
  await expect(panel).toContainText('条件单成交')
  await expect(panel).toContainText('订单 #21')
  await expect(panel.locator('.terms').first()).toContainText('收盘 · 条件单成交 · 订单 #21')
  await panel.getByLabel('查看成交').selectOption('1')
  await expect(panel).toContainText('开盘试仓 <b>原话</b>')
  await expect(panel).not.toContainText('收盘触发，仅此步可见')
  await panel.getByLabel('查看成交').selectOption('2')
  await page.screenshot({ path: evidencePath('acceptance-demo-close.png') })

  // 只读：事实面板没有可编辑控件；整个回放没有发出任何训练写请求。
  await expect(panel.getByRole('textbox')).toHaveCount(0)
  await expect(panel.getByRole('button')).toHaveCount(0)
  await expect(page.locator('.replay-shell')).not.toContainText('保存')
  expect(api).toEqual([])
  expect(errors).toEqual([])
})

test('演示录像验收：回退不泄漏后续步骤事实，重复导入保持同一快照', async ({ page }) => {
  test.setTimeout(90_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const api = await library(page)
  await importDemo(page)
  const panel = facts(page)

  // 开盘步看收盘成交：理由不出现，成交下拉只有已披露的一笔。
  await expect(page.locator('.replay-phase')).toHaveText('开盘')
  await expect(page.getByText('收盘触发，仅此步可见', { exact: true })).toHaveCount(0)
  await expect(panel.getByLabel('查看成交').locator('option')).toHaveCount(1)
  await page.locator('.replay-head h2').click()
  await page.keyboard.press('PageDown')
  await panel.getByLabel('查看成交').selectOption('2')
  await expect(panel).toContainText('收盘触发，仅此步可见')

  // 回退后事实跟着检查点回退，不残留收盘成交/订单状态。
  await page.locator('.replay-head h2').click()
  await page.keyboard.press('PageUp')
  await expect(page.locator('.replay-phase')).toHaveText('开盘')
  await expect(panel).not.toContainText('收盘触发，仅此步可见')
  await expect(panel).toContainText('待触发 · 卖出止损')
  await expect(panel.getByLabel('查看订单').locator('option')).toHaveCount(2)
  await expect(panel.getByLabel('查看成交').locator('option')).toHaveCount(1)
  await page.screenshot({ path: evidencePath('acceptance-demo-stepback.png') })

  // 关闭后再次导入同一演示文件：仍从第一步开始，不写服务端、不串前一局状态。
  await page.getByRole('button', { name: '关闭回放' }).click()
  await importDemo(page)
  await expect(page.locator('.replay-phase')).toHaveText('开盘')
  await expect(page.locator('.replay-day')).toContainText('第 1 / 2 步')
  await expect(facts(page)).toContainText('待触发 · 卖出止损')
  await expect(facts(page)).not.toContainText('收盘触发，仅此步可见')
  expect(api).toEqual([])
  expect(errors).toEqual([])
})
