import { test, expect } from '@playwright/test'
import { CompactRecorder } from '../web/src/recording/compactRecorder'
import { MemoryCompactStorage } from '../web/src/recording/compactStorage'
import { writeRecordingFile } from '../web/src/recording/recordingFile'
import { replayFactsFixture } from '../server/test/replay-facts-ac.fixture'
import { evidencePath } from './runtime'

test('phase-gap Edge: blind pause-to-close recording can seek back to opening facts without a visible date', async ({ page }) => {
  const fixture = replayFactsFixture(), [opening, closing] = fixture.checkpoints
  for (const cp of [opening!, closing!]) Object.assign(cp.training!.training, { blind: true, currentDate: null, code: null, name: null })
  const recorder = new CompactRecorder(new MemoryCompactStorage(), fixture)
  await recorder.start(null, opening!)
  await recorder.pause(opening!)
  expect(recorder.begin('training.advance')).toBeNull()
  await recorder.resume(closing!)
  const blob = await writeRecordingFile(await recorder.export())

  await page.goto('/')
  await page.getByRole('button', { name: '训练录像', exact: true }).click()
  const importInput = page.getByLabel('导入录制', { exact: true })
  await expect(importInput).toBeEnabled()
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    importInput.click(),
  ])
  await chooser.setFiles({ name: 'phase-gap.gz', mimeType: 'application/gzip', buffer: Buffer.from(await blob.arrayBuffer()) })
  const label = page.locator('.replay-day'), badge = page.locator('.replay-phase')
  const facts = page.getByRole('region', { name: '录像事实' }), fills = facts.getByLabel('查看成交')
  await expect(label).toHaveText('第 1 / 2 步 · 日期已遮蔽'); await expect(badge).toHaveText('开盘')
  await expect(fills.locator('option')).toHaveCount(1)
  await page.getByRole('button', { name: '下一日', exact: true }).click()
  await expect(label).toHaveText('第 2 / 2 步 · 日期已遮蔽'); await expect(badge).toHaveText('收盘')
  await fills.selectOption('2'); await expect(facts).toContainText('收盘触发，仅此步可见')
  await page.screenshot({ path: evidencePath('phase-gap-close.png') })
  await page.getByRole('button', { name: '上一日', exact: true }).click()
  await expect(label).toHaveText('第 1 / 2 步 · 日期已遮蔽'); await expect(badge).toHaveText('开盘')
  await expect(fills.locator('option')).toHaveCount(1); await expect(facts).toContainText('开盘试仓'); await expect(facts).not.toContainText('收盘触发')
  await page.screenshot({ path: evidencePath('phase-gap-back-open.png') })
})
