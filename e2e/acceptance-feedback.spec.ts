import { expect, test, type Page } from '@playwright/test'
import { DatabaseSync } from 'node:sqlite'
import { evidencePath, runtime } from './runtime'
import { confirmRandomRequest, startTrainingFromForm, waitForAbandonHome } from './training-flow'
import { readRecordingArtifact } from './recording-file'
import { CompactReader } from '../web/src/recording/compactCodec'

// ===== V14-ABANDON-FIX-01：放弃/保存失败路径的浏览器回归 =====
// 场景需要「一局正偏移的全随机会话」与「真实存储故障」，都由本 spec 自建台架：
// 偏移量以只读方式从本 run 数据库核对（不 import 服务端平移函数），存储故障用 IndexedDB 注入。
const CURRENT_DATA_STATUS = {
  state: 'unchanged', needsUpdate: false, reason: '本地数据与数据源一致',
  source: { kind: 'tdx', name: '通达信本地数据', available: true },
  tdx: { available: true, root: 'C:/new_tdx' },
  online: { configured: false, provider: null },
  sourceMaxDate: '2026-09-24', lastCheckedAt: '2026-09-25T01:00:00.000Z', lastResult: null, revisionWarning: null,
  freshness: { state: 'current', expectedDate: '2026-09-24', sourceMaxDate: '2026-09-24', checkedAt: '2026-09-25T01:00:00.000Z', reason: '来源最大日期 2026-09-24 已达到应收收盘日 2026-09-24。' },
  calendar: { id: 'sse-2026-annual', from: '2026-01-01', through: '2026-12-31', version: 'e2e' },
}

async function abandonActive(page: Page): Promise<void> {
  const active = await (await page.request.get('/api/trainings/active')).json() as { training?: { id: number } | null }
  if (active.training) await page.request.post(`/api/trainings/${active.training.id}/abandon`)
}

/** 训练页可交互：顶栏挂载且画线初始化完成（结束/离开前置，避免 preparingRecording 竞态） */
async function waitTrainingReady(page: Page): Promise<void> {
  await expect(page.locator('.training-topbar')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存', { timeout: 30_000 })
}

/** 只读打开本 run 数据库：取真实日与随机平移量（不 import 服务端实现，保持 oracle 独立） */
function trainingRow(id: number): { code: string; market: string; current_date: string; random_time_offset_days: number | null } {
  const database = new DatabaseSync(runtime().databasePath, { readOnly: true })
  try {
    return database.prepare('SELECT code, market, current_date, random_time_offset_days FROM trainings WHERE id = ?')
      .get(id) as { code: string; market: string; current_date: string; random_time_offset_days: number | null }
  } finally { database.close() }
}

async function expectEmptyLocalRecordings(page: Page): Promise<void> {
  const library = page.getByRole('region', { name: '训练录像库', exact: true })
  await expect(library.getByLabel('导入录制', { exact: true })).toBeEnabled({ timeout: 15_000 })
  const local = library.locator('[data-recording-source="local"]')
  await expect(local).toBeVisible()
  await expect(local.locator('.recording-history-item')).toHaveCount(0)
  await expect(local.getByText('还没有保存的本机训练录像', { exact: true })).toBeVisible()
}

test('用户能找到录像入口，往返录像库保持训练，顶部显示快捷键且不挤账户', async ({ page }) => {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post(`/api/trainings/${active.id}/abandon`)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 1071, height: 728 })
  await page.goto('/')
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  await expect(page.getByRole('heading', { name: '训练录像', exact: true })).toBeVisible()
  await expect(page.getByLabel('导入录制', { exact: true })).toBeAttached()
  await expectEmptyLocalRecordings(page)
  await page.getByRole('button', { name: '返回训练', exact: true }).click()
  await page.getByPlaceholder('股票代码，如 600519').fill('600519')
await expect(page.locator(".suggestions button").first()).toBeVisible()
await page.locator(".suggestions button").first().click()
  await expect(page.getByText(/已选：/)).toBeVisible()
  await page.locator('input[type="date"]').fill('2026-09-01')
  await startTrainingFromForm(page)
  await expect(page.getByRole('status').filter({ hasText: '正在记录' })).toBeVisible()
  const before = (await (await page.request.get('/api/trainings/active')).json()).training
  await expect(page.locator('.status-strip')).toContainText('空格')
  await expect(page.locator('.status-strip')).toContainText('Home')
  await expect(page.locator('.status-strip')).toContainText('Del')
  await expect(page.locator('.trade-panel .recording-strip')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '导出可读 JSON', exact: true })).toHaveCount(0)
  await expect(page.getByLabel('更多录制导出方式', { exact: true })).toHaveCount(0)
  const chart = await page.locator('.chart-host').boundingBox()
  expect(chart!.y).toBeLessThanOrEqual(95)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1071)
  await page.screenshot({ path: evidencePath('feedback-training-1071.png') })
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  await expect(page.getByRole('heading', { name: '训练录像', exact: true })).toBeVisible()
  await expect(page.locator('.recording-history-item').first()).toBeVisible()
  await page.getByRole('button', { name: '返回训练', exact: true }).click()
  await expect(page.locator('.training-topbar')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '正在记录' })).toBeVisible()
  const after = (await (await page.request.get('/api/trainings/active')).json()).training
  expect(after.id).toBe(before.id)
  expect(after.currentDate).toBe(before.currentDate)
  expect(after.status).toBe('running')
  expect(errors).toEqual([])
})

test('周月观察时仍记录同期日线，界面和开关操作不增加业务计数', async ({ page }) => {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post(`/api/trainings/${active.id}/abandon`)
  const created = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1M', start_date: '2026-09-01' } })
  expect(created.status()).toBe(201)
  await page.goto('/')
  await expect(page.getByRole('status').filter({ hasText: '正在记录' })).toBeVisible()
  await page.getByRole('tab', { name: '月K', exact: true }).click()
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  await page.getByLabel('记录操作', { exact: true }).uncheck()
  await page.getByLabel('记录操作', { exact: true }).check()
  await page.getByRole('button', { name: '买入', exact: true }).click()
  await expect(page.locator('.status-message')).toContainText('成交')
  await expect(page.locator('.recording-strip')).toContainText('1 次操作')
  await page.getByRole('button', { name: '推进下一日', exact: true }).click()
  await expect(page.locator('.training-current-date')).toContainText('2026-09-02')
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出录制', exact: true }).click()
  const download = await downloading
  const path = evidencePath('canonical-daily.json.gz')
  await download.saveAs(path)
  const file = await readRecordingArtifact(path)
  expect(file.events.filter((event: any) => ['chart.load', 'chart.timeframe', 'chart.tool', 'ui.theme', 'drawings.save'].includes(event.action))).toEqual([])
  const reader = new CompactReader(file)
  for (let i = 0; i < file.checkpoints.length; i++) {
    const checkpoint = reader.checkpointAt(i)
    if (!checkpoint.chart) continue
    expect(checkpoint.chart.timeframe).toBe('1D')
    expect(checkpoint.chart.bars.at(-1)!.date <= checkpoint.training!.training.currentDate!).toBe(true)
  }
  expect(reader.checkpointAt(file.checkpoints.length - 1).chart!.bars.at(-1)!.date).toBe('2026-09-02')
})

test('放弃可丢弃录像但保留训练与画线，结算默认保存且可从历史回放', async ({ page }) => {
  test.setTimeout(90_000)
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post(`/api/trainings/${active.id}/abandon`)
  await page.goto('/')
  async function start() {
    await page.getByPlaceholder('股票代码，如 600519').fill('600519')
await expect(page.locator(".suggestions button").first()).toBeVisible()
await page.locator(".suggestions button").first().click()
    await expect(page.getByText(/已选：/)).toBeVisible()
    await page.locator('input[type="date"]').fill('2026-09-01')
    await startTrainingFromForm(page)
    await expect(page.getByRole('status').filter({ hasText: '正在记录' })).toBeVisible()
  }
  await start()
  const id = (await (await page.request.get('/api/trainings/active')).json()).training.id
  const strip = page.getByRole('toolbar', { name: '划线工具条（常用工具）', exact: true })
  await strip.getByRole('button', { name: '价位线', exact: true }).click()
  const chart = await page.locator('.chart-host').boundingBox()
  await page.mouse.click(chart!.x + chart!.width * .5, chart!.y + 140)
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.drawings().length)).toBe(1)
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await page.screenshot({ path: evidencePath('feedback-abandon-price-line.png') })
  await page.getByRole('button', { name: '放弃训练', exact: true }).click()
  const end = page.getByRole('dialog', { name: '结束训练', exact: true })
  await expect(end).toBeVisible()
  await expect(end.getByLabel('保留到本机训练历史', { exact: true })).toBeChecked()
  await end.getByLabel('保留到本机训练历史', { exact: true }).uncheck()
  await end.getByRole('button', { name: '确认放弃', exact: true }).click()
  await waitForAbandonHome(page)
  await expect(page.getByRole('button', { name: '训练录像', exact: true })).toBeVisible()
  expect((await (await page.request.get(`/api/trainings/${id}`)).json()).training.status).toBe('abandoned')
  expect((await (await page.request.get(`/api/trainings/${id}/drawings`)).json()).drawings).toHaveLength(1)
  await page.reload()
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  await expectEmptyLocalRecordings(page)
  await page.getByRole('button', { name: '返回训练', exact: true }).click()
  await start()
  await page.getByRole('button', { name: '买入', exact: true }).click()
  await expect(page.locator('.status-message')).toContainText('成交')
  await page.getByRole('button', { name: '提前结算', exact: true }).click()
  await expect(end).toBeVisible()
  await expect(end.getByLabel('保留到本机训练历史', { exact: true })).toBeChecked()
  await end.getByRole('button', { name: '确认结算', exact: true }).click()
  await page.getByRole('button', { name: '完成，返回首页', exact: true }).click()
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  await expect(page.locator('.recording-history-item')).toHaveCount(1)
  await page.locator('.recording-history-item').click()
  await expect(page.getByRole('button', { name: '关闭回放', exact: true })).toBeVisible()
})

test('结算确认时丢弃立即生效，刷新已结束训练不重新创建录像', async ({ page }) => {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post(`/api/trainings/${active.id}/abandon`)
  await page.request.post('/api/trainings', { data: { code: '600519', tier: '1M', start_date: '2026-09-01' } })
  await page.goto('/')
  await expect(page.getByRole('status').filter({ hasText: '正在记录' })).toBeVisible()
  await page.getByRole('button', { name: '提前结算', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结束训练', exact: true })
  await dialog.getByLabel('保留到本机训练历史', { exact: true }).uncheck()
  await dialog.getByRole('button', { name: '确认结算', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '训练结算', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.locator('.training-topbar')).toBeVisible()
  await page.getByRole('button', { name: '返回首页', exact: true }).click()
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  await expectEmptyLocalRecordings(page)
})

// V14-ABANDON-FIX-01（P0-1）：用户现场＝全随机 + 正偏移 + 有成交 + 勾选保留放弃。
// 旧实现只把真实日 training 合并进仍在平移空间的旧快照，终末检查点成交/行情差 offset 天，
// 导出报「录制文件校验失败：checkpoints[n].training.tradeRefs[m] 成交事实晚于当前检查点」，
// 随后整页被锁死。此处断言对话框关闭、无红字、录像库可打开、回放为真实日。
test('全随机放弃并保留录像：对话框关闭无红字，录像可回放且为真实日', async ({ page }) => {
  test.setTimeout(180_000)
  // 正偏移才复现「真实日 < 平移日」；全随机的偏移符号随机，取一局正偏移（最多 12 次）
  let id = 0
  let row = { code: '', market: '', current_date: '', random_time_offset_days: 0 as number | null }
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await abandonActive(page)
    const response = await page.request.post('/api/trainings/random', { data: { dimension: 'random_both', window_bars: 20 } })
    expect(response.status()).toBe(201)
    id = (await confirmRandomRequest(page, response)).id
    row = trainingRow(id)
    if ((row.random_time_offset_days ?? 0) > 0) break
  }
  expect(row.random_time_offset_days, '需要一局正偏移的全随机会话（最多尝试 12 次）').toBeGreaterThan(0)

  await page.route('**/api/data/status**', route => route.fulfill({ json: CURRENT_DATA_STATUS }))
  await page.goto('/')
  await waitTrainingReady(page)
  // 有成交：终末检查点必须带着这笔成交（混合坐标系正是在这里露馅）
  await page.getByRole('button', { name: '买入', exact: true }).click()
  await expect(page.locator('.status-message')).toContainText('成交')

  await page.getByRole('button', { name: '放弃训练', exact: true }).click()
  const end = page.getByRole('dialog', { name: '结束训练', exact: true })
  await expect(end.getByLabel('保留到本机训练历史', { exact: true })).toBeChecked()
  await end.getByRole('button', { name: '确认放弃', exact: true }).click()

  // 旧实现：对话框停在「录制文件校验失败…」，训练显示已结束却无法推进、侧栏也点不动
  await expect(end).not.toBeVisible()
  await expect(page.getByRole('button', { name: '训练录像', exact: true })).toBeVisible()
  await expect(page.locator('.error-text')).toHaveCount(0)
  await expect(page.locator('.training-end-notice')).toHaveCount(0)

  // 录像库可打开并回放（旧实现「重启后可见但打不开」）；回放头部披露真实标的
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  const localItem = page.locator('[data-recording-source="local"] .recording-history-item').first()
  await expect(localItem).toBeVisible({ timeout: 15_000 })
  await localItem.click()
  await expect(page.getByRole('button', { name: '关闭回放', exact: true })).toBeVisible()
  await expect(page.locator('.replay-title .random-mode-badge')).toBeVisible()
  await expect(page.locator('.replay-meta')).toContainText(row.code)
  await page.screenshot({ path: evidencePath('abandon-random-keep-replay.png') })
  await page.getByRole('button', { name: '关闭回放', exact: true }).click()
})

// V14-ABANDON-FIX-01（P0-2）：录像保存失败不再把整页锁死。
// 台架＝真实存储故障（IndexedDB 写入被拒），不是内部开关：服务端已结束是硬事实，
// 客户端必须关闭对话框、回到首页、侧栏可跳转，并如实提示一次「录像未保存」。
test('录像保存失败时放弃仍能回首页：对话框关闭、侧栏可跳转、降级提示可见', async ({ page }) => {
  test.setTimeout(120_000)
  await rejectRecordingWrites(page)
  await abandonActive(page)
  const created = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1M', start_date: '2026-09-01' } })
  expect(created.status()).toBe(201)
  await page.route('**/api/data/status**', route => route.fulfill({ json: CURRENT_DATA_STATUS }))
  await page.goto('/')
  await expect(page.locator('.training-topbar')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.recording-feedback')).toBeVisible({ timeout: 15_000 })

  await page.getByRole('button', { name: '放弃训练', exact: true }).click()
  const end = page.getByRole('dialog', { name: '结束训练', exact: true })
  await expect(end.getByLabel('保留到本机训练历史', { exact: true })).toBeChecked()
  await end.getByRole('button', { name: '确认放弃', exact: true }).click()

  // 结束对话框必须关闭（旧实现把保存失败当成「不许离开」），并回到首页
  await expect(end).not.toBeVisible()
  await expect(page.getByRole('button', { name: '训练录像', exact: true })).toBeVisible()
  // 降级提示如实交代录像没存下来，而不是假装成功
  await expect(page.locator('.training-end-notice')).toContainText('录像未保存')
  // 侧栏可跳转：排行不再被训练页的保存失败否决
  await page.getByRole('button', { name: '历史排行', exact: true }).click()
  await expect(page.getByRole('button', { name: '历史排行', exact: true })).toHaveAttribute('aria-current', 'page', { timeout: 15_000 })
  // 提示不阻塞操作，可手动关掉
  await page.locator('.training-end-notice').getByRole('button', { name: '知道了', exact: true }).click()
  await expect(page.locator('.training-end-notice')).toHaveCount(0)
})

async function rejectRecordingWrites(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function patched(value: unknown, key?: IDBValidKey) {
      // 录制会话的落盘行一律失败：模拟磁盘/配额故障（与产品同一条保存路径）
      if (this.name === 'compactRecords' || this.name === 'compactSessions') {
        throw new DOMException('模拟磁盘写入失败', 'UnknownError')
      }
      return key === undefined ? original.call(this, value) : original.call(this, value, key)
    } as typeof IDBObjectStore.prototype.put
  })
}

// 用同一训练、同一种落盘故障做 A/B：结束框打开后，扣住下一次录像初始化；
// 调整窗口宽度触发真实视窗捕获，不触碰 Vue 状态，也不调用图表内部方法。
test('录像准备重试与确认放弃重叠时，一次确认等到准备结束再提交', async ({ page }) => {
  await rejectRecordingWrites(page)
  await abandonActive(page)
  const created = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1M', start_date: '2026-09-01' } })
  expect(created.status()).toBe(201)
  const { training: { id } } = await created.json()
  await page.route('**/api/data/status**', route => route.fulfill({ json: CURRENT_DATA_STATUS }))
  await page.goto('/')
  await expect(page.locator('.recording-feedback')).toContainText('保存录制会话失败')
  await page.getByRole('button', { name: '放弃训练', exact: true }).click()
  const end = page.getByRole('dialog', { name: '结束训练', exact: true })
  await expect(end).toBeVisible()

  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  const bootstrap = `/api/trainings/${id}/recording-context`
  await page.route('**' + bootstrap, async route => { await hold; await route.continue() })
  let posts = 0
  page.on('request', req => { if (req.method() === 'POST' && new URL(req.url()).pathname === `/api/trainings/${id}/abandon`) posts++ })
  try {
    await Promise.all([page.waitForRequest(req => new URL(req.url()).pathname === bootstrap),
      page.setViewportSize({ width: 1280, height: 900 })])
    await expect(page.locator('.training-topbar')).toHaveAttribute('inert', '')
    await end.getByRole('button', { name: '确认放弃', exact: true }).click()
    await expect(end).toContainText('录像仍在准备')
    await expect(end.getByRole('button', { name: '确认放弃', exact: true })).toBeDisabled()
    expect(posts).toBe(0)
    await page.screenshot({ path: evidencePath('abandon-bootstrap-wait.png') })
  } finally { release() }
  await expect(end).not.toBeVisible()
  expect(posts).toBe(1)
  expect((await (await page.request.get(`/api/trainings/${id}`)).json()).training.status).toBe('abandoned')
  await expect(page.locator('.training-end-notice')).toContainText('录像未保存')
  await page.screenshot({ path: evidencePath('abandon-bootstrap-home.png') })
})
