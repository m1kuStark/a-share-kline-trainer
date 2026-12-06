import { expect, test, type Page } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { evidencePath } from './runtime'
import { loadPrivateCorpus } from '../server/test/support/privateCorpus'

// 本机私有公式文稿按内容哈希定位：文件名不入库，本机也无需改名。
function corpusFileBySha256(dir: string, sha256: string): string {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    const full = join(dir, entry.name)
    if (createHash('sha256').update(readFileSync(full)).digest('hex') === sha256) return full
  }
  throw new Error('语料目录缺少哈希 ' + sha256 + ' 对应的文稿')
}

const main = { name: '主图样本', placement: 'main', enabled: true, source: "长均:MA(CLOSE,144),COLORYELLOW,LINETHICK2; 比率:10000000,NODRAW; STICKLINE(1,LOW,HIGH,1,0),COLORC35D17; DRAWTEXT(ISLASTBAR,HIGH,'末根');" }
const sub = { name: '量柱样本', placement: 'sub', enabled: true, source: "量:VOL,VOLSTICK; 量比:VOL/MAX(MA(VOL,5),1),NODRAW; STICKLINE(CLOSE>=OPEN,VOL*0.25,VOL*0.75,2,0),COLOR5D17C3; DRAWICON(ISLASTBAR,VOL,1);" }
// 私有语料见证的目录、文稿指纹、副图文件名与公式名来自本机配置（不入库）。
const privateCorpus = loadPrivateCorpus()
const figures = privateCorpus?.figuresWitness
const names = [main.name, sub.name, '本机公式B片段', '图例样本', ...(figures ? [figures.subName] : [])]
async function clean(page: Page) {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  for (const f of (await (await page.request.get('/api/formulas')).json()).formulas) if (!f.builtin && names.includes(f.name)) expect((await page.request.delete('/api/formulas/' + f.id)).status()).toBe(204)
}
async function start(page: Page, seed = true) {
  for (const f of seed ? [main, sub] : []) expect((await page.request.post('/api/formulas', { data: f })).status()).toBe(201)
  expect((await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1000000 } })).status()).toBe(201)
  await page.setViewportSize({ width: 1440, height: 980 }); await page.goto('/')
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled({ timeout: 60000 })
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.bars().length ?? 0)).toBeGreaterThan(144)
}
async function colorPixels(page: Page, selector: string, rgb: number[], pane?: 'main' | 'sub') {
  return page.locator(selector).evaluateAll((nodes, {rgb,pane}) => nodes.reduce((sum, node) => {
    if (pane) {
      const h=(window as any).__trainerChart, id=pane==='main'?'candle_pane':h.formulaIndicators().find((i:{paneId:string})=>i.paneId!=='candle_pane')?.paneId
      const wanted=h.panes().find((p:{id:string})=>p.id===id), host=node.closest('.chart-host')?.getBoundingClientRect(), rect=node.getBoundingClientRect()
      if(!wanted || !host || Math.abs(rect.top-host.top-wanted.top)>2 || rect.width<200) return sum
    }
    const c = node as HTMLCanvasElement, ctx = c.getContext('2d'); if (!ctx || c.height < 30 || !c.width) return sum
    const pixels = ctx.getImageData(0, 24, c.width, c.height - 24).data
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] === rgb[0] && pixels[i + 1] === rgb[1] && pixels[i + 2] === rgb[2] && pixels[i + 3] > 200) sum++
    return sum
  }, 0), {rgb,pane})
}
const periodBars = (page: Page) => page.evaluate(() => (window as any).__trainerChart.bars() as { date: string; close: number }[])
test.beforeEach(({ page }) => clean(page)); test.afterEach(({ page }) => clean(page))

test('FIG-JOURNEY main and sub figures paint real chart pixels and leave native panes and price scale intact', async ({ page }) => {
  await start(page)
  const toggle = page.locator('.draw-toolbar-toggle'); if (await toggle.getAttribute('aria-pressed') === 'true') await toggle.click()
  await expect.poll(() => colorPixels(page, '.chart-host canvas', [23, 93, 195],'main')).toBeGreaterThan(50)
  await expect.poll(() => colorPixels(page, '.chart-host canvas', [195, 23, 93],'sub')).toBeGreaterThan(50)
  const natives = await page.evaluate(() => ({ panes: (window as any).__trainerChart.indicatorPanes(), range: (window as any).__trainerChart.yRange(), ma: (window as any).__trainerChart.ma()?.periods }))
  expect(natives.panes).toEqual(expect.arrayContaining(['VOL', 'MACD'])); expect(natives.ma).toContain(144); expect(natives.range.to).toBeLessThan(100000)
  await page.screenshot({ path: evidencePath('formula-figures-daily.png'), animations: 'disabled' })
  const daily = await periodBars(page), theme = page.locator('.theme-toggle')
  if (await theme.getAttribute('aria-label') === '切换到浅色主题') await theme.click()
  await page.getByRole('tab', { name: '周K', exact: true }).click()
  await expect.poll(async () => (await periodBars(page))[0].date).not.toBe(daily[0].date)
  await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled()
  await expect.poll(() => colorPixels(page, '.chart-host canvas', [23, 93, 195],'main')).toBeGreaterThan(50)
  await expect.poll(() => colorPixels(page, '.chart-host canvas', [195, 23, 93],'sub')).toBeGreaterThan(50)
  await page.screenshot({ path: evidencePath('formula-figures-weekly.png'), animations: 'disabled' })
})

test('FIG-JOURNEY both editor entries preview installed weekly history and display actual styled figures', async ({ page }) => {
  await start(page)
  const daily = await periodBars(page)
  await page.getByRole('tab', { name: '周K', exact: true }).click()
  await expect.poll(async () => (await periodBars(page))[0].date).not.toBe(daily[0].date)
  const weekly = await periodBars(page), mean = weekly.slice(-144).reduce((s, b) => s + b.close, 0) / 144
  expect(weekly.length).toBeGreaterThanOrEqual(144)
  for (const direct of [true, false]) {
    await page.getByRole('button', { name: direct ? '公式管理' : '训练默认设置', exact: true }).click()
    const dialog = page.getByRole('dialog'); if (!direct) await dialog.getByRole('button', { name: '公式指标', exact: true }).click()
    await dialog.getByRole('button', { name: new RegExp(main.name) }).click()
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas/evaluate')
    await dialog.getByRole('button', { name: '预览', exact: true }).click(); const r = await response
    expect(r.request().postDataJSON().timeframe).toBe('1W'); expect(r.status()).toBe(200)
    const payload = await r.json(); expect(payload.ok).toBe(true); expect(payload.bars.map((b: { date: string }) => b.date)).toEqual(weekly.slice(-120).map(b => b.date))
    expect(payload.outputs[0].data.at(-1)).toBeCloseTo(mean, 8)
    await expect(dialog.getByLabel('公式预览', { exact: true })).toContainText(`计算 ${weekly.length} 根，显示 120 根`)
    await expect(dialog.getByLabel('公式预览', { exact: true })).toContainText('周K预览')
    await expect(dialog.getByLabel('公式预览', { exact: true })).toContainText(`长均（${mean.toFixed(3)}）`)
    await expect.poll(() => colorPixels(page, '.formula-preview canvas', [23, 93, 195])).toBeGreaterThan(50)
    if (direct) { await dialog.getByLabel('公式预览', { exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: evidencePath('formula-figures-editor.png'), animations: 'disabled' }) }
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  }
})

// Optional local corpus witness; never vendor private formulas or contact TDX. CI keeps the portable examples above.
if (figures) test('FIG-CORPUS paste the unchanged wave source and the documented main-chart excerpt', async ({ page }) => {
  const dir = privateCorpus!.tdxFormulaDir
  const block = readFileSync(corpusFileBySha256(dir, figures.docSha256), 'utf8').match(/```c\r?\n([\s\S]+?)\r?\n```/)![1]
  expect(block.indexOf('私列AK:=')).toBeGreaterThan(0)
  const examples = [{ name: '本机公式B片段', placement: 'main', src: block.slice(0, block.indexOf('私列AK:=')).trimEnd(), hidden: 0, line: '私列N' },
  { name: figures.subName, placement: 'sub', src: readFileSync(join(dir, privateCorpus!.singleLineFiles.sub), 'utf8'), hidden: 7, line: 'DIF' }]
  await start(page, false)
  if (await page.locator('.draw-toolbar-toggle').getAttribute('aria-pressed') === 'true') await page.locator('.draw-toolbar-toggle').click()
  for (const sample of examples) {
    await page.getByRole('button', { name: '公式管理', exact: true }).click(); const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '新建', exact: true }).click(); await dialog.getByLabel('公式名称').fill(sample.name)
    await dialog.getByLabel('显示位置').selectOption(sample.placement); await dialog.getByLabel('公式源码').fill(sample.src)
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas/evaluate')
    await dialog.getByRole('button', { name: '预览', exact: true }).click(); const r = await (await response).json(); expect(r.ok).toBe(true)
    expect(r.outputs.filter((o: any) => o.style?.hidden)).toHaveLength(sample.hidden); expect(r.drawings.length).toBeGreaterThan(0)
    const expected = r.outputs.find((o: any) => o.name === sample.line)?.data.at(-1); expect(Number.isFinite(expected)).toBe(true)
    const index = r.outputs.findIndex((o: any) => o.name === sample.line)
    await dialog.getByRole('button', { name: '保存新公式', exact: true }).click(); await expect(dialog.locator('.settings-saved')).toContainText('已保存')
    const id = await dialog.getByRole('button', { name: new RegExp(sample.name) }).getAttribute('data-formula-id')
    await dialog.getByRole('button', { name: '关闭', exact: true }).click(); const key = `FORMULA_${id}_${index}`
    await expect.poll(() => page.evaluate(k => (window as any).__trainerChart.formulaEdges(k)?.last, key)).toBeCloseTo(expected, 8)
    if (sample.placement === 'sub') expect(r.drawings.some((e: any) => e.function === 'DRAWNUMBER')).toBe(true)
  }
  await page.screenshot({ path: evidencePath('formula-figures-corpus.png'), animations: 'disabled' })
})

test('FIG-JOURNEY last hidden legend remains readable inside a ten-output pane', async ({ page }) => {
  await page.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.fillText
      ; (window as any).__visibleHiddenLegend = false
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y, ...rest) {
      if (String(text).includes('隐藏十') && y > 0 && y + 5 < this.canvas.clientHeight && this.canvas.closest('.chart-host')) (window as any).__visibleHiddenLegend = true
      return original.call(this, text, x, y, ...rest)
    }
  })
  const source = ['P:CLOSE;', ...Array.from({ length: 8 }, (_, i) => `H${i}:${i},NODRAW;`), '隐藏十:999999,NODRAW;'].join(' ')
  expect((await page.request.post('/api/formulas', { data: { name: '图例样本', placement: 'sub', enabled: true, source } })).status()).toBe(201)
  await start(page, false)
  await expect.poll(() => page.evaluate(() => (window as any).__visibleHiddenLegend)).toBe(true)
})
test('FIG-JOURNEY stale training preview is refused and active-lookup failure never switches to a live symbol', async ({ page }) => {
  await start(page)
  await page.getByRole('button', { name: '公式管理', exact: true }).click(); let dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: new RegExp(main.name) }).click()
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  expect((await page.request.post(`/api/trainings/${active.id}/next`)).ok()).toBe(true)
  const r = page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas/evaluate')
  await dialog.getByRole('button', { name: '预览', exact: true }).click(); expect((await r).status()).toBe(409)
  await expect(dialog.getByRole('alert')).toContainText('刷新图表'); await expect(dialog.getByLabel('公式预览', { exact: true })).toHaveCount(0)
  expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  await page.goto('/'); await page.getByRole('button', { name: '训练默认设置', exact: true }).click(); dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '公式指标', exact: true }).click(); await dialog.getByRole('button', { name: new RegExp(main.name) }).click()
  await page.route('**/api/trainings/active', r => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: '无法确认训练状态' }) }))
  const reads: string[] = []; page.on('request', r => { if (new URL(r.url()).pathname === '/api/formulas/evaluate') reads.push(r.postData() ?? '') })
  await dialog.getByRole('button', { name: '预览', exact: true }).click(); await expect(dialog.getByRole('alert')).toBeVisible()
  expect(reads).toEqual([]); await expect(dialog.getByLabel('公式预览', { exact: true })).toHaveCount(0)
})

test('FIG-JOURNEY a second trial replaces its predecessor drawing warnings',async({page})=>{
  await start(page,false); await page.getByRole('button',{name:'公式管理',exact:true}).click(); const editor=page.getByRole('dialog')
  await editor.getByRole('button',{name:'新建',exact:true}).click()
  await editor.getByLabel('公式源码').fill('L:CLOSE; DRAWNUMBER(1,IF(N>2,DRAWNULL,HIGH),1);')
  await editor.getByRole('button',{name:'添加参数',exact:true}).click(); await editor.getByLabel('参数名称 1').fill('N'); await editor.getByLabel('最小值 1').fill('1');await editor.getByLabel('最大值 1').fill('240');await editor.getByLabel('缺省值 1').fill('240')
  await editor.getByRole('button',{name:'预览',exact:true}).click(); await expect(editor.getByLabel('公式告警')).toContainText('DRAWNUMBER：120')
  await editor.getByLabel('试算值 1').fill('2'); const result=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/formulas/evaluate'); await editor.getByRole('button',{name:'预览',exact:true}).click()
  expect((await(await result).json()).drawings).toHaveLength(120);await expect(editor.getByLabel('公式预览',{exact:true})).toContainText('N=2');await expect(editor.getByText(/DRAWNUMBER：120/)).toHaveCount(0)
})

test('FIG-JOURNEY off-chart settings pin the blind session before the evaluation reaches the server',async({page})=>{
  expect((await page.request.post('/api/formulas',{data:main})).status()).toBe(201)
  const create=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1Y',start_date:'2025-01-02',initial_cash:100000,blind:true}})
  expect(create.status()).toBe(201); await page.goto('/'); await expect(page.getByRole('button',{name:'刷新图表',exact:true})).toBeEnabled({timeout:60000})
  await page.getByRole('button',{name:'历史训练',exact:true}).click();await expect(page.getByRole('region',{name:'历史训练'})).toBeVisible()
  await page.getByRole('button',{name:'训练默认设置',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'公式指标',exact:true}).click(); await dialog.getByRole('button',{name:new RegExp(main.name)}).click()
  await dialog.getByLabel('公式源码').fill('IDFLAG:FINANCE(3);')
  let actual:Record<string,unknown>|undefined
  await page.route('**/api/formulas/evaluate',async route=>{const body=route.request().postDataJSON();actual=body.observation;expect((await page.request.post(`/api/trainings/${body.trainingId}/abandon`)).ok()).toBe(true);await route.continue()})
  const res=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/formulas/evaluate');await dialog.getByRole('button',{name:'预览',exact:true}).click();expect((await res).status()).toBe(409)
  expect(actual).toMatchObject({status:'running',blind:true,currentDate:null,currentPhase:'close',randomMode:null});await expect(dialog.getByRole('alert')).toContainText('披露状态');await expect(dialog.getByLabel('公式预览',{exact:true})).toHaveCount(0)
})

test('FIG-BLIND-STEP both editor entries reject an old blind close and accept a fresh observation', async ({ page }) => {
  expect((await page.request.post('/api/formulas', { data: { ...main, source: '价:CLOSE;' } })).status()).toBe(201)
  const create = await page.request.post('/api/trainings', { data: {
    code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100000, clock_mode: 'close_only', blind: true,
  } })
  expect(create.status()).toBe(201)
  async function openEditor(fromHistory: boolean) {
    await page.goto('/')
    await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled({ timeout: 60000 })
    await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.bars().length ?? 0)).toBeGreaterThan(10)
    if (fromHistory) {
      await page.getByRole('button', { name: '历史训练', exact: true }).click()
      await page.getByRole('button', { name: '训练默认设置', exact: true }).click()
      await page.getByRole('button', { name: '公式指标', exact: true }).click()
    } else await page.getByRole('button', { name: '公式管理', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(main.name) }).click()
  }
  async function preview() {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas/evaluate')
    await page.getByRole('dialog').getByRole('button', { name: '预览', exact: true }).click()
    return response
  }
  for (const fromHistory of [true, false]) {
    await openEditor(fromHistory)
    await page.route('**/api/formulas/evaluate', async route => {
      const { trainingId } = route.request().postDataJSON()
      expect((await page.request.post(`/api/trainings/${trainingId}/next`)).status()).toBe(200)
      await route.continue()
    }, { times: 1 })
    const stale = await preview()
    expect(stale.status()).toBe(409)
    expect((await stale.json()).outputs).toBeUndefined()
    const old = stale.request().postDataJSON().observation
    expect(old).toMatchObject({ currentDate: null, currentPhase: 'close', blind: true }); expect(old.blindStep).toMatch(/^[a-f0-9]{64}$/)
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('刷新图表')
    await expect(page.getByLabel('公式预览', { exact: true })).toHaveCount(0)
    // Off-chart the next click re-reads the active session; on-chart re-load the installed bars first.
    if (!fromHistory) await openEditor(false)
    const fresh = await preview()
    expect(fresh.status()).toBe(200); expect((await fresh.json()).ok).toBe(true)
    expect(fresh.request().postDataJSON().observation.blindStep).not.toBe(old.blindStep)
    await expect(page.getByLabel('公式预览', { exact: true })).toBeVisible()
  }
})
