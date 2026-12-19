import { expect, test } from '@playwright/test'
import { evidencePath } from './runtime'
import { readRecordingArtifact } from './recording-file'
import { CompactReader } from '../web/src/recording/compactCodec'

test('市价不再采集理由，按钮和快捷键录像不含笔记，条件单独立', async ({ page }) => {
  test.setTimeout(180_000)
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const create = await page.request.post('/api/trainings', { data: { code: '300857', tier: '1M', start_date: '2026-04-15', initial_cash: 1_000_000, blind: false, clock_mode: 'open_close', orders_enabled: true } })
  expect(create.status()).toBe(201)
  const id = (await create.json()).training.id
  const url = `/api/trainings/${id}/trade`
  await page.goto('/')
  await expect(page.getByRole('status').filter({ hasText: '正在记录' })).toBeVisible()
  const panel = page.locator('.trade-panel'), reason = panel.getByLabel('市价成交理由'), shares = panel.getByLabel('按股数买卖')
  const buy = panel.getByRole('button', { name: '买入', exact: true }), sell = panel.getByRole('button', { name: '卖出', exact: true })
  const submit = async (act: () => Promise<void>) => {
    const [res] = await Promise.all([page.waitForResponse(r => r.url().endsWith(url) && r.request().method() === 'POST'), act()]); return res
  }
  await expect(buy).toBeEnabled()
  await expect(reason).toHaveCount(0)
  await expect(panel.getByPlaceholder(/成交理由/)).toHaveCount(0)
  await panel.getByRole('tab', { name: '条件单' }).click(); await expect(panel.getByLabel('挂单理由')).toHaveValue('')
  await panel.getByLabel('挂单理由').fill('条件单独立草稿'); await panel.getByRole('tab', { name: '普通下单' }).click()
  await shares.fill('100')
  const first = await submit(() => buy.click()); expect(first.ok()).toBe(true)
  const t1 = (await first.json()).snapshot.trades.at(-1)
  expect(t1).toMatchObject({ side: 'buy', reason: null, executionType: 'market' })
  const noteUrl = `/api/trainings/${id}/trades/${t1.seq}/note`
  expect((await page.request.put(noteUrl, { data: { note: '事后复盘笔记' } })).ok()).toBe(true)
  await shares.fill('100')
  const rejected = await submit(() => sell.click()); expect(rejected.status()).toBe(400)
  await page.locator('.advance-button').click(); await expect(page.locator('.advance-button')).toBeEnabled()
  await shares.fill('100'); await buy.focus()
  const keyed = await submit(() => page.keyboard.press('b')); expect(keyed.ok()).toBe(true)
  const t2 = (await keyed.json()).snapshot.trades.at(-1)
  expect(t2.reason).toBeNull(); expect(t2.tradePhase).not.toBe(t1.tradePhase)
  await shares.fill('100'); const empty = await submit(() => buy.click()); expect(empty.ok()).toBe(true)
  for (const res of [first, rejected, keyed, empty]) expect(res.request().postDataJSON()).not.toHaveProperty('reason')
  await panel.getByRole('tab', { name: '条件单' }).click()
  await expect(panel.getByLabel('挂单理由')).toHaveValue('条件单独立草稿')
  expect((await (await page.request.get(noteUrl)).json()).note).toBe('事后复盘笔记')
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: '导出录制', exact: true }).click()
  const filePath = evidencePath('market-trade-reason.json.gz'); await (await download).saveAs(filePath)
  const file = await readRecordingArtifact(filePath); if (file.schemaVersion !== 2) throw Error('expected compact v2')
  const events = file.events.filter(e => e.action === 'training.trade')
  expect(events.filter(e => e.phase === 'started').map(e => e.params && typeof e.params === 'object' && !Array.isArray(e.params) ? e.params.reason : undefined)).toEqual([undefined, undefined, undefined, undefined]); expect(events.filter(e => e.phase === 'finished').map(e => e.outcome)).toEqual(['accepted', 'rejected', 'accepted', 'accepted'])
  expect(JSON.stringify(file)).not.toContain('事后复盘笔记')
  expect(JSON.stringify(file)).not.toContain('条件单独立草稿')
  const reader = new CompactReader(file)
  const fills = reader.checkpointAt(file.checkpoints.length - 1).training?.trades ?? []
  expect(fills.map(t => [t.seq, t.tradePhase, t.reason ?? null])).toEqual([[t1.seq, t1.tradePhase, null], [t2.seq, t2.tradePhase, null], [t2.seq + 1, t2.tradePhase, null]])
})
