// Standalone Playwright Library process. Never attach its page, raw errors, network responses,
// console, traces or full-window screenshots to a Playwright Test reporter.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, errors, type Browser, type Page, type Response } from 'playwright'
import { evidencePath, runtime } from '../runtime'
import { loadPrivateCorpus, privateCorpusConfigPath } from '../../server/test/support/privateCorpus'

interface StudioSample { title: string; sha256: string | null; missing: string | null }
// 私有原件的标题、指纹与缺项来自本机配置（不入库）；本文件只保留「按内容哈希定位」的机制。
const privateCorpus = loadPrivateCorpus()
const originals: StudioSample[] = privateCorpus?.studioWitness ?? []
const synthetic: StudioSample = { title: '公开试算', sha256: null, missing: null }
// Only the fields needed to verify the UI; neither the full response nor its error is exported.
interface StudioTrial {
  ok: boolean
  dataSource: { kind: string, timeframe: string, calculationBars: number }
  bars?: { date: string }[]
  outputs?: { name: string, data: (number | null)[] }[]
  dependencies?: { firstMissing?: string | null }
  drawings?: unknown[]
}
const datePattern = /^\d{4}-\d{2}-\d{2}$/
let checkpoint = 'configuration'

async function sourceOf(sample: StudioSample): Promise<string> {
  if (sample.sha256 === null) {
    const mark = process.env.M9_STUDIO_CANARY_MARKER
    assert(mark && /^[a-f0-9]{64}$/.test(mark))
    return `{${mark}}\nX:C;`
  }
  const directory = process.env.M9_STUDIO_WITNESS_DIR
  assert(directory)
  // 本机原件按内容哈希定位：私有公式文件名不入库，本机也无需改名。
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    const bytes = await readFile(join(directory, entry.name))
    if (createHash('sha256').update(bytes).digest('hex') === sample.sha256) {
      return new TextDecoder('gb18030', { fatal: true }).decode(bytes)
    }
  }
  throw new Error('见证目录缺少哈希 ' + sample.sha256 + ' 对应的原件')
}

async function abandonActive(page: Page) {
  const active = await page.request.get('/api/trainings/active')
  assert(active.ok()); const { training } = await active.json()
  if (training) assert((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok())
}

// Only thrown after a verified locator timeout *and* successful cleanup.
class ExpectedTimeout extends Error {}

async function run() {
  const mode = process.argv[2]
  assert(mode === 'original' || mode === 'synthetic')
  // 缺本机配置时 original 模式直接失败，不静默产出空收据。
  if (mode === 'original') assert(originals.length > 0, '缺少本机私有语料配置：' + privateCorpusConfigPath())
  const manifest = runtime()
  assert.equal(manifest.databasePath, join(manifest.runDir, 'trainer.sqlite'))
  assert.equal(manifest.tdxRoot, join(manifest.runDir, 'tdx-snapshot'))
  let browser: Browser | undefined, page: Page | undefined, finished = false, expectedTimeout = false
  try {
    checkpoint = 'session'
    browser = await chromium.launch({ channel: 'msedge' })
    page = await browser.newPage({ baseURL: manifest.baseURL!, viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(15_000)
    await abandonActive(page)
    const made = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1_000_000 } })
    assert.equal(made.status(), 201)
    await page.goto('/')
    await page.waitForFunction(() => (window as any).__trainerChart?.bars()?.length > 0)
    const bars: { date: string, close: number }[] = await page.evaluate(() => (window as any).__trainerChart.bars().map((b: any) => ({ date: b.date, close: b.close })))
    assert(bars.every(b => datePattern.test(b.date) && Number.isFinite(b.close)))
    const windowBars = bars.slice(-120)
    const theme = page.locator('.theme-toggle')
    if (await theme.getAttribute('aria-label') === '切换到浅色主题') await theme.click()
    await page.getByRole('button', { name: '公式管理', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '公式管理' })
    await dialog.locator('.formula-list-pane').waitFor()
    await dialog.locator('.formula-list-pane').getByText('读取中…').waitFor({ state: 'hidden' })
    await dialog.getByLabel('公式口径', { exact: true }).selectOption('tdx-a-share-v1')
    const receipt = []
    for (const sample of mode === 'original' ? originals : [synthetic]) {
      checkpoint = 'input'
      const source = await sourceOf(sample)
      await dialog.getByLabel('公式名称', { exact: true }).fill(sample.title)
      await dialog.getByLabel('公式源码', { exact: true }).fill(source)
      const preview = dialog.getByLabel('公式预览', { exact: true })
      await preview.waitFor({ state: 'detached' })
      checkpoint = 'validate'
      await dialog.getByRole('button', { name: '校验', exact: true }).click()
      await dialog.locator('.formula-status.ok').filter({ hasText: '校验通过' }).waitFor({ state: 'visible' })
      checkpoint = 'evaluate'
      const [response]: [Response, void] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas/evaluate' && r.request().method() === 'POST'),
        dialog.getByRole('button', { name: '预览', exact: true }).click(),
      ])
      assert(response.ok()); const result: StudioTrial = await response.json()
      assert.equal(result.dataSource.kind, 'training'); assert.equal(result.dataSource.timeframe, '1D'); assert.equal(result.dataSource.calculationBars, bars.length)
      await dialog.getByRole('img', { name: '本步行情图' }).waitFor({ state: 'visible' })
      const lines = sample.missing ? [] : sample.sha256 ? ['DIFF', 'DEA', 'MACD'] : ['X']
      if (sample.missing) {
        checkpoint = 'missing'
        assert.equal(result.ok, false); assert.equal(result.dependencies?.firstMissing, sample.missing)
        const reason = dialog.getByLabel('公式数据依赖').locator('p').filter({ hasText: '实际首个缺项：' + sample.missing })
        await reason.waitFor({ state: 'visible' })
        await reason.getByText(sample.missing, { exact: true }).waitFor({ state: 'visible' })
        await preview.waitFor({ state: 'detached' })
      } else {
        checkpoint = 'values'
        assert.equal(result.ok, true); assert(Array.isArray(result.outputs) && Array.isArray(result.bars))
        assert.deepEqual(result.outputs.map(o => o.name), lines)
        assert.deepEqual(result.bars.map(b => b.date), windowBars.map(b => b.date))
        const hiddenControl = mode === 'synthetic' && process.env.M9_STUDIO_REPORT_GUARD === 'hidden'
        if (hiddenControl) {
          await preview.locator('.legend > span').waitFor({ state: 'visible' })
          await page.addStyleTag({ content: '.legend > span { display: none !important }' })
          assert(await preview.isVisible()); const row = preview.locator('.legend > span'); assert.equal(await row.count(), 1); assert(!await row.isVisible())
        }
        for (const [i, name] of lines.entries()) {
          const values: (number | null)[] = result.outputs[i].data, last: number | null | undefined = values.at(-1)
          assert.equal(values.length, windowBars.length); assert(typeof last === 'number' && Number.isFinite(last))
          if (!sample.sha256) assert.deepEqual(values, windowBars.map(b => b.close))
          // Wait for the actual legend entry, not the containing panel (which includes hidden children).
          const readout = preview.getByText(`${name}（${last.toFixed(3)}）`, { exact: true })
          try { await readout.waitFor({ state: 'visible', ...(hiddenControl ? { timeout: 1200 } : {}) }) }
          catch (err) {
            if (hiddenControl && err instanceof errors.TimeoutError && await preview.isVisible() && await readout.count() === 1 && !await readout.isVisible()) checkpoint = 'hidden-line'
            throw err
          }
        }
        if (sample.sha256) await preview.screenshot({ path: evidencePath('studio-private-chart.png'), animations: 'disabled' })
        if (mode === 'synthetic' && process.env.M9_STUDIO_CANARY_FAIL === '1') {
          checkpoint = 'probe'
          if (process.env.M9_STUDIO_REPORT_GUARD === 'closed') { await page.close(); assert(page.isClosed()) }
          // A missing public string should time out in a live preview. Closure or another error is not this control.
          try { await preview.getByText(process.env.M9_STUDIO_CANARY_MARKER!, { exact: true }).waitFor({ timeout: 1000 }) }
          catch (err) {
            if (page.isClosed()) { checkpoint = 'page-closed'; throw err }
            if (!(err instanceof errors.TimeoutError) || !browser.isConnected() || !await preview.isVisible()
                || !await preview.getByText(`X（${windowBars.at(-1)!.close.toFixed(3)}）`, { exact: true }).isVisible()) throw err
            expectedTimeout = true
          }
          assert(expectedTimeout)
        }
      }
      receipt.push({ title: sample.title, sha256: sample.sha256, syntax: '通过', ok: !sample.missing, calculate: bars.length, displayBase: windowBars.length,
        from: windowBars[0].date, to: windowBars.at(-1)!.date, lines, drawings: Array.isArray(result.drawings) ? result.drawings.length : 0, firstMissing: sample.missing })
    }
    if (mode === 'original') {
      checkpoint = 'receipt'
      await writeFile(evidencePath('studio-witness.json'), JSON.stringify({ code: '600519', dialect: 'tdx-a-share-v1', nativeComparison: false, receipt }, null, 2) + '\n')
    }
    finished = true
  } finally {
    // A secondary cleanup error must not replace the checkpoint for the primary failure.
    let cleanupFailed = false
    try { if (page) await abandonActive(page) } catch { cleanupFailed = true }
    try { await browser?.close() } catch { cleanupFailed = true }
    if (finished && cleanupFailed) { checkpoint = 'cleanup'; throw Error('cleanup') }
  }
  if (expectedTimeout) throw new ExpectedTimeout()
}

// Never forward a Playwright exception, stack, response body or source to the parent.
run().then(() => process.stdout.write('studio-ok\n'), err => {
  const controlled = err instanceof ExpectedTimeout
  process.stderr.write(`studio-checkpoint:${controlled ? 'failure-control' : checkpoint}\n`)
  process.exitCode = controlled ? 3 : 1
})
