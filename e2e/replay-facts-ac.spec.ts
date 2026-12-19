import { test, expect, type Page } from '@playwright/test'
import { gzipSync } from 'node:zlib'
import { compactRecording } from '../web/src/recording/compactCodec'
import { Recorder } from '../web/src/recording/recorder'
import { MemoryRecordingStorage } from '../web/src/recording/storage'
import type { CheckpointInput } from '../web/src/recording/types'
import type { OrderView, TrainingSnapshot } from '../web/src/api'
import { date, replayFactsFixture } from '../server/test/replay-facts-ac.fixture'
import { evidencePath } from './runtime'

const noteKey = `trainer.trade-note.current.${date}.1`
async function library(page: Page) {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post(`/api/trainings/${active.id}/abandon`)
  await page.addInitScript(([key, text]) => { localStorage.setItem(key!, text!); localStorage.setItem('trainer_theme','light') }, [noteKey, '事后笔记，不是下单理由'])
  await page.goto('/')
  await page.getByRole('button', {name:'训练录像', exact:true}).click()
  await expect(page.getByRole('heading', {name:'训练录像', exact:true})).toBeVisible()
  await expect(page.getByLabel('导入录制', {exact:true})).toBeEnabled()
  const requests: string[] = []
  await page.route('**/api/**', route => {
    if (!/\/api\/(lifecycle\/|diagnostics\/events)/.test(route.request().url())) requests.push(`${route.request().method()} ${route.request().url()}`)
    return route.abort()
  })
  return requests
}
async function open(page: Page, file: ReturnType<typeof replayFactsFixture>, compact = true) {
  await expect(page.getByLabel('导入录制', { exact: true })).toBeEnabled()
  await page.getByLabel('导入录制', { exact: true }).setInputFiles({ name: 'facts.gz', mimeType: 'application/gzip', buffer: gzipSync(JSON.stringify(compact ? compactRecording(file) : file)) })
  await expect(page.getByRole('button',{name:'关闭回放'})).toBeVisible()
}
const order = (id: number, status: OrderView['status']): OrderView => ({ id, trainingId:7, side:'buy', orderType:'limit', triggerDirection:'down', triggerPrice:9, shares:100, status, createdDate:date, createdPhase:'open', expiresDate:null, reason:`订单 ${id} 的用户原话`, statusReason: status === 'pending' ? null : `系统：${status}`, filledDate:status === 'filled' ? date : null, filledPhase:status === 'filled' ? 'close' : null, filledTradeId:status === 'filled' ? 999 : null })

test('AC journey: 同日两步、成交按 seq、提交按 opId，离线看订单前后状态', async ({page}) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  const api = await library(page), file = replayFactsFixture()
  file.checkpoints[0]!.training!.orders = [order(19,'pending'), order(21,'pending')]
  file.checkpoints[1]!.training!.orders = [order(21,'filled'), order(19,'cancelled'), order(23,'expired'), order(24,'rejected')]
  await open(page,file)
  const facts = page.getByRole('region',{name:'录像事实'}), phase = page.locator('.replay-phase')
  await expect(phase).toHaveText('开盘'); await expect(page.locator('.replay-day')).toContainText(`第 1 / 2 步 · ${date}`)
  await expect(facts).toContainText('开盘试仓 <b>原话</b>'); await expect(facts.locator('b')).toHaveCount(0)
  await expect(page.getByText('收盘触发，仅此步可见', {exact:true})).toHaveCount(0)
  await expect(page.getByText(/@12\.34/)).toHaveCount(0)
  const list = page.locator('.replay-event-list'); await expect(list.locator('li')).toHaveCount(4)
  await expect(list).toContainText('撤条件单 #88（拒单）')
  await list.getByRole('button',{name:/挂条件单.*买入限价/}).click(); await expect(list).toContainText('提交理由：乙：等待回踩')
  await list.getByRole('button',{name:/挂条件单.*卖出止损/}).click(); await expect(list).toContainText('提交理由：甲：保护仓位'); await expect(list).not.toContainText('乙：等待回踩')
  await facts.getByLabel('查看订单').selectOption('19'); await expect(facts).toContainText('待触发'); await expect(facts).not.toContainText('系统：cancelled')
  const bars = () => page.evaluate(() => (window as any).__trainerChart.bars().at(-1).date)
  await expect.poll(bars).toBe('2026-01-03')
  await page.screenshot({path:evidencePath('ac-open-light.png')})
  await page.locator('.replay-head h2').click(); await page.keyboard.press('PageDown')
  await expect(phase).toHaveText('收盘'); await expect(list.getByRole('button',{name:/撤条件单 #19/})).toContainText('（已撤单）'); await expect(page.locator('.replay-day')).toContainText(`第 2 / 2 步 · ${date}`); await expect.poll(bars).toBe(date)
  await facts.getByLabel('查看成交').selectOption('2'); await expect(facts).toContainText('收盘触发，仅此步可见'); await expect(facts).toContainText('条件单成交'); await expect(facts).toContainText('订单 #21')
  await facts.getByLabel('查看成交').selectOption('1'); await expect(facts).toContainText('开盘试仓 <b>原话</b>'); await expect(facts).not.toContainText('收盘触发，仅此步可见')
  await facts.getByLabel('查看成交').selectOption('2'); await facts.getByLabel('查看订单').selectOption('19'); await expect(facts).toContainText('已撤单'); await expect(facts).toContainText('订单 19 的用户原话'); await expect(facts).toContainText('系统：cancelled')
  await facts.getByLabel('查看订单').selectOption('21'); await expect(facts).toContainText('已成交'); await expect(facts).toContainText('订单 21 的用户原话'); await expect(facts).toContainText('系统：filled')
  await facts.getByLabel('查看订单').selectOption('23'); await expect(facts.locator('.terms').last()).toContainText('已过期'); await facts.getByLabel('查看订单').selectOption('24'); await expect(facts.locator('.terms').last()).toContainText('已拒绝'); await facts.getByLabel('查看订单').selectOption('21')
  await page.getByRole('button',{name:'切换到深色主题'}).click(); await page.setViewportSize({width:1280,height:800}); await expect(page.locator('body')).toHaveClass(/dark/)
  await page.screenshot({path:evidencePath('ac-close-dark.png')}); await page.locator('.replay-head h2').click(); await page.keyboard.press('PageUp')
  await expect(phase).toHaveText('开盘'); await expect(facts).not.toContainText('收盘触发'); await expect(facts).toContainText('待触发')
  await expect(facts.getByRole('textbox')).toHaveCount(0); await expect(page.locator('.replay-shell')).not.toContainText('事后笔记')
  expect(await page.evaluate(key => localStorage.getItem(key),noteKey)).toBe('事后笔记，不是下单理由'); expect(api).toEqual([]); expect(errors).toEqual([])
})

test('AC journey: 旧 v1 缺字段与暂停缺口不推断，订单缺失不同于实录零条', async ({page}) => {
  await library(page); const file = replayFactsFixture()
  const t = file.checkpoints[0]!.training!; Reflect.deleteProperty(t,'orders'); Reflect.deleteProperty(t.training,'currentPhase'); Reflect.deleteProperty(t.training,'clockMode')
  t.training.blind = true; t.training.currentDate = null; t.training.code = t.training.name = null
  Object.assign(t.trades[0]!,{ reason:{ bad:'非法原始理由' }, executionType:'surprise', tradePhase:0 }); file.events[0]!.params = { reason: [] }
  file.checkpoints.pop(); file.gaps = [{afterSeq:6,resumedAtSeq:8}]
  await open(page,file,false)
  const facts = page.getByRole('region',{name:'录像事实'})
  await expect(page.locator('.replay-phase')).toHaveText('阶段未记录'); await expect(facts).toContainText('成交理由：未记录'); await expect(facts).toContainText('类型未记录'); await expect(facts).toContainText('原订单未记录')
  await expect(page.locator('.replay-day')).toContainText('日期已遮蔽'); await expect(facts).not.toContainText('非法原始理由'); await expect(facts).not.toContainText(date)
  await page.locator('.replay-event-list button').nth(1).click(); await expect(page.locator('.replay-event-list')).toContainText('提交理由：未记录')
  await page.locator('.replay-head h2').click(); await page.keyboard.press('PageDown'); await expect(facts).toContainText('此前检查点'); await expect(page.locator('.replay-phase')).toHaveText('阶段未记录'); await expect(page.getByRole('alert').first()).toBeVisible(); await page.screenshot({path:evidencePath('ac-legacy-gap.png')})
  await page.getByRole('button',{name:'关闭回放'}).click(); const empty = replayFactsFixture(); empty.sessionId = 'facts-empty'; await open(page,empty); await expect(facts).toContainText('已记录：0 笔订单'); await expect(facts).not.toContainText('原订单未记录')
  await page.getByRole('button',{name:'关闭回放'}).click(); empty.sessionId = 'facts-no-cp'; empty.checkpoints = []; await open(page,empty); await expect(page.locator('.replay-empty')).toContainText('阶段、成交与原订单未记录'); await expect(facts).toHaveCount(0)
})

test('AC producer journey: 隔离训练 API 的真实开收成交与挂撤快照导入后离线读取', async ({page}) => {
  const api = await library(page)
  const post = async (path: string, data?: object) => {
    const res = await page.request.post(path, { data }); expect(res.ok(), `${res.status()} ${path}`).toBe(true); return res.json()
  }
  const created = await post('/api/trainings', { code:'300857', tier:'1M', start_date:'2026-04-15', initial_cash:1_000_000, blind:false, clock_mode:'open_close', orders_enabled:true })
  const base = `/api/trainings/${created.training.id}`
  const recorder = new Recorder(new MemoryRecordingStorage(), { app: { version:'test', gitCommit:'f242a48', dirty:false, chartLibrary:'klinecharts@10.0.3' }, environment:{ timezone:'Asia/Shanghai', viewport:{width:1440,height:900}, dpr:1 } })
  const capture = async (training: TrainingSnapshot): Promise<CheckpointInput> => {
    const res = await page.request.get(`${base}/bars?tf=1D`); expect(res.ok()).toBe(true)
    return { training, chart: { timeframe:'1D', bars:(await res.json()).bars, costPrice:training.account.costPrice, drawings:[], view:{ fromTimestamp:null,toTimestamp:null,barSpace:8,paneHeights:{} } }, context:null, ui:{theme:'light',tool:null,magnet:'strong',multiSelect:false} }
  }
  const initial = await page.request.get(base); expect(initial.ok()).toBe(true)
  await recorder.start('AC 真实接口', await capture(await initial.json()))
  const market = async (legacyReason: string) => {
    const params = {side:'buy', shares:100}, op = recorder.begin('training.trade',params)!
    const trade = await post(`${base}/trade`, { ...params, reason: legacyReason })
    expect(trade.snapshot.trades.at(-1).reason).toBeNull()
    recorder.finish(op,'accepted',{plan:trade.plan},await capture(trade.snapshot)); return trade.snapshot as TrainingSnapshot
  }
  const opening = await market('真实开盘市价理由'); expect(opening.training.currentPhase).toBe('open')
  const params = {side:'buy',orderType:'limit',triggerPrice:0.01,shares:100,reason:'远离市价，观察撤单'}
  const place = recorder.begin('training.order.create',params)!
  const placed = await post(`${base}/orders`, {side:'buy',order_type:'limit',trigger_price:params.triggerPrice,shares:100,reason:params.reason})
  const {id, side, orderType, shares, triggerPrice, expiresDate} = placed.order
  recorder.finish(place,'accepted',{order:{id, side, orderType, shares, triggerPrice, expiresDate}},await capture(placed.snapshot))
  const next = recorder.begin('training.advance')!, advanced = await post(`${base}/next`); recorder.finish(next,'accepted',{settled:advanced.settled},await capture(advanced.snapshot))
  const closing = await market('真实收盘市价理由'); expect(closing.training.currentPhase).toBe('close'); expect(closing.training.currentDate).toBe(opening.training.currentDate)
  const cancel = recorder.begin('training.order.cancel',{orderId:id})!, cancelled = await post(`${base}/orders/${id}/cancel`)
  recorder.finish(cancel,'accepted',{order:{id,side,orderType,shares,triggerPrice,expiresDate}},await capture(cancelled.snapshot))
  const file = recorder.getFile(); await post(`${base}/abandon`); await open(page,file)
  const facts = page.getByRole('region',{name:'录像事实'}); await expect(facts).toContainText('成交理由：未记录'); await expect(facts).not.toContainText('真实开盘市价理由'); await expect(facts).toContainText('待触发'); await expect(facts).not.toContainText('真实收盘市价理由')
  await page.locator('.replay-event-list').getByRole('button',{name:/挂条件单/}).click(); await expect(page.locator('.submission-reason')).toHaveText('提交理由：远离市价，观察撤单')
  await page.locator('.replay-head h2').click(); await page.keyboard.press('PageDown'); await facts.getByLabel('查看成交').selectOption(String(closing.trades.at(-1)!.seq)); await expect(facts).toContainText('成交理由：未记录'); await expect(facts).not.toContainText('真实收盘市价理由'); await expect(facts).toContainText('已撤单')
  await page.screenshot({path:evidencePath('ac-api-close.png')}); expect(api).toEqual([])
})
