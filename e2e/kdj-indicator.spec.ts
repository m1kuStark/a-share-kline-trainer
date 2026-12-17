import { builtinPaneButton, removeBuiltinSubPane, addBuiltinSubPane, commonDrawingToolbar } from './training-flow'
import { gzipSync } from 'node:zlib'
import { replayFactsFixture } from '../server/test/replay-facts-ac.fixture'
import { compactRecording } from '../web/src/recording/compactCodec'
import { validateCompactRecording } from '../web/src/recording/compactValidation'
import { evidencePath } from './runtime'
import { expect, test, type Page } from '@playwright/test'

// M6-01 KDJ 副图（通达信口径）真实浏览器回归：
// ① 默认偏好开启时 KDJ 副图随 VOL/MACD 同等挂载（窗格语义名/几何）；
// ② 窗格菜单立即增删窗格并持久化
//    （localStorage + 刷新后保持；固定第三槽，不改其他窗格）；
// ③ KDJ 副图与既有窗格交互语义同等：框选缩放可从 KDJ 窗格启动、双击最大化/还原、
//    画线可落在 KDJ 窗格并以语义名 'KDJ' 保存/恢复。
// 旧日线口径与月线非平价首窗分别有独立数值回归；真实切周期通过只读图表探针核验。
// M9-NATIVE-PARITY-01：显式月轴 9/3/3 走终端原生口径（平价首段空白、首个有价差月以 RSV 起算、单精度分项平滑），
// 期望值是 IEEE-754 手算常量或终端月表的原印，不从产品输出反推；日周口径不变。

type Pane = { id: string; name: string; top: number; height: number; width: number; left: number }
const errors = new WeakMap<Page, string[]>()

test.beforeEach(({ page }) => {
  const list: string[] = []
  errors.set(page, list)
  page.on('pageerror', error => list.push(error.message))
})
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]) })

async function openChart(page: Page): Promise<void> {
  const active = await (await page.request.get('/api/trainings/active')).json()
  if (active.training) await page.request.post(`/api/trainings/${active.training.id}/abandon`)
  const response = await page.request.post('/api/trainings', {
    data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 100_000_000 },
  })
  expect(response.status()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await expect(page.locator('.loading-dot')).not.toBeVisible()
  // 默认偏好（开）：candle/VOL/MACD/KDJ 四个绘图窗格
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.panes().length)).toBe(4)
}

// 常用条和完整面板都能悬浮；不能用矩形面板是否可见判断整套划线工具的显隐。
// 涉及图表取点/双击窗格的几何用例先隐藏浮层，取工具时再显示（真实用户也可随时隐藏/拖动）。
async function setToolbarVisible(page: Page, visible: boolean): Promise<void> {
  const toggle = page.getByRole('button', { name: '划线', exact: true })
  if (await toggle.getAttribute('aria-pressed') !== String(visible)) await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', String(visible))
}
function kdjButton(page: Page) { return builtinPaneButton(page, 3, 'KDJ') }
function kdjSlot(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('trainer_chart_panes_v1')!).sub[2])
}

async function panes(page: Page): Promise<Pane[]> {
  return page.evaluate(() => (window as any).__trainerChart.panes())
}

async function kdjPane(page: Page): Promise<Pane> {
  const pane = (await panes(page)).find(item => item.name === 'KDJ')
  expect(pane, 'KDJ 副图窗格').toBeTruthy()
  return pane!
}

test('KDJ subchart mounts by default with the VOL/MACD panes intact', async ({ page }) => {
  await openChart(page)
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.indicatorPanes()))
    .toEqual(['candle_pane', 'VOL', 'MACD', 'KDJ'])
  const [candle, vol, macd, kdj] = await panes(page)
  expect(candle.height).toBeGreaterThan(0)
  expect(vol.height).toBeGreaterThan(0)
  expect(macd.height).toBeGreaterThan(0)
  // 副图高度同量级（KDJ 与 VOL/MACD 等高带），主图仍占大头
  expect(kdj.height).toBeGreaterThan(40)
  expect(candle.height).toBeGreaterThan(kdj.height)
  await expect(kdjButton(page)).toBeVisible()
  await expect(kdjButton(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(kdjButton(page)).not.toHaveClass(/off/)
  await page.screenshot({ path: evidencePath('kdj-subchart-default.png') })
})

test('KDJ pane seeds from the first RSV on the daily and monthly axes, keeps the 50 seeds on weekly, and survives remount', async ({ page }) => {
  await openChart(page)
  async function check(axis: '1D'|'1W'|'1M', label: string) {
    const tab = page.getByRole('tab', {name:label,exact:true})
    await tab.click(); await expect(tab).toHaveAttribute('aria-selected','true')
    await expect.poll(() => page.evaluate(axis => {
      const chart = (window as any).__trainerChart
      const bars = chart?.bars(), rows = chart?.indicatorResult('KDJ'), first = bars?.[0], p = rows?.[0]
      if (!first || first.chartTimeframe !== axis || !p || rows.length !== bars.length || first.high <= first.low) return false
      // 首柱三线同时起算于首 RSV：日轴（V7.71 001246 日表逐格实证，双精度）与月轴（两张月表与归档月表）。
      // 周轴没有原表，仍从 50 平滑。月轴按文档口径逐步取单精度（价格、价差、乘除各取一次），
      // 高价股上两者可差到千分位，所以月轴不能拿双精度 RSV 近似对照。
      const f = Math.fround, low = f(first.low)
      const rsv = axis === '1M'
        ? f(f(100 * f(f(first.close) - low)) / f(f(first.high) - low))
        : 100*(first.close-first.low)/(first.high-first.low)
      if (Math.abs(rsv-50)<0.01) return false // this input must distinguish the two policies
      const seeded = axis !== '1W'
      const k = seeded ? rsv : (rsv+100)/3, d = seeded ? rsv : (k+100)/3
      // J 同样按文档口径：月轴取 f(f(3k)-f(2d))。双精度 3k-2d 与它可差 1 ulp（约 1e-5），超出 1e-8 容差会随数据误红。
      const j = axis === '1M' ? f(f(3*k)-f(2*d)) : 3*k-2*d
      return [p.k-k,p.d-d,p.j-j].every(delta => Math.abs(delta)<1e-8)
    },axis)).toBe(true)
  }
  await check('1D','日K'); await check('1M','月K')
  await removeBuiltinSubPane(page, 3, 'KDJ')
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.indicatorResult('KDJ'))).toBeNull()
  await addBuiltinSubPane(page, 'KDJ'); await check('1M','月K')
  await setToolbarVisible(page,false) // Keep the K/D/J legend and first bars visible in the evidence.
  const theme = page.locator('.theme-toggle')
  if (await theme.getAttribute('aria-label') === '切换到深色主题') await theme.click()
  await expect(theme).toHaveAttribute('aria-label','切换到浅色主题')
  await page.screenshot({ path:evidencePath('kdj-native-month-pane.png'), animations:'disabled' })
  await theme.click(); await expect(theme).toHaveAttribute('aria-label','切换到深色主题')
  await check('1M','月K')
  await page.screenshot({ path:evidencePath('kdj-native-month-light.png'), animations:'disabled' })
  await check('1W','周K'); await check('1D','日K')
})

// Shape is the wire/recording Bar, not the chart adapter's representation. No per-bar timeframe.
const monthlyFixtureBar = (date: string, close: number) => ({date, open:12, high:14, low:10, close, volume:100, amount:1200})
async function checkMonthlyHead(page:Page, size:number, dates:string[], expected:number[][]) {
  // Compare first / second values independently of chart metadata (do not calculate the expected seed from product output).
  // An expected null is the native blank and must be null exactly (0 or NaN would silently pass a numeric comparison).
  const head = () => page.evaluate((n:number) => {
    const chart = (window as any).__trainerChart, bars = chart?.bars(), result = chart?.indicatorResult('KDJ')
    if (!bars || !result || bars.length !== result.length) return null
    return {size:bars.length, dates:bars.slice(0,n).map((b:{date:string})=>b.date),
      points:result.slice(0,n).map((p:{k:number;d:number;j:number})=>[p.k,p.d,p.j])}
  },dates.length)
  await expect.poll(async () => {
    const actual=await head()
    return actual?.size===size && dates.every((d,i)=>actual.dates[i]===d) &&
      expected.every((point,i)=>point.every((v,j)=>v===null ? actual.points[i]?.[j]===null : Math.abs(actual.points[i]?.[j]-v)<1e-8))
  },{message:`registered K/D/J on ${dates.join(', ')}; expected ${JSON.stringify(expected)}`}).toBe(true)
}

test('KDJ monthly history prepends reseed the pane and refresh uses the new first bar', async ({page}) => {
  await openChart(page)
  const initial = Array.from({length:200},(_,i)=>monthlyFixtureBar(new Date(Date.UTC(2008,i,1)).toISOString().slice(0,7),i===0?11:12))
  const earlier = monthlyFixtureBar('2007-12',14)
  let extended = false, cursor: string|null = null, release!:()=>void
  const held = new Promise<void>(resolve => {release=resolve})
  await page.route('**/api/trainings/*/bars?*',async route => {
    const query = new URL(route.request().url()).searchParams
    if (query.get('tf') !== '1M') return route.continue()
    const before = query.get('before')
    if (before) {
      cursor = before
      await held
      const bars = before === initial[0].date ? [earlier] : []
      if (bars.length) extended = true
      return route.fulfill({json:{bars,hasMore:false}})
    }
    const response=await route.fetch()
    return route.fulfill({response,json:{...await response.json(),bars:extended?[earlier,...initial]:initial,hasMore:!extended}})
  })
  const tab = page.getByRole('tab',{name:'月K',exact:true})
  try {
    await tab.click()
    await checkMonthlyHead(page,200,[initial[0].date],[[25,25,25]])
    const box=await page.locator('.chart-host').boundingBox(); expect(box).not.toBeNull()
    await page.mouse.move(box!.x+box!.width*.55,box!.y+box!.height*.18)
    await page.mouse.wheel(0,12000)
    await expect.poll(()=>cursor).toBe(initial[0].date)
    release()
    // New first RSV=100; formerly first RSV=25 now follows it. Monthly 9/3/3 is single precision with split smoothing
    // (K=f(f(200/3)+f(25/3)), D=f(f(200/3)+f(K/3)), J=f(f(3K)-f(2D)); the double values would be 75, 275/3, 125/3).
    const dates = [earlier.date,initial[0].date], points = [[100,100,100],[75,91.66666412353516,41.66667175292969]]
    await checkMonthlyHead(page,201,dates,points)
    await page.reload(); await expect(page.locator('.training-current-date')).toBeVisible(); await tab.click()
    await checkMonthlyHead(page,201,dates,points)
  } finally { release() }
})

test('KDJ monthly pane leaves a flat opening month blank and seeds at the first month with a range', async ({page}) => {
  // 605180 不复权月表的前三个月（终端 V7.71 原印，M9-NATIVE-PARITY-01；只取公开 OHLC 与三线打印值）：
  // 2021/04 开高低收同为 32.23 → 三格空白（不是 0 或 100）；2021/05 起以该月 RSV 起算，打印 14.62/14.62/14.62；
  // 2021/06 打印 24.65/17.96/38.02。期望值是单精度分项平滑的 IEEE-754 手算常量。
  await openChart(page)
  const head = [
    {date:'2021-04',open:32.23,high:32.23,low:32.23,close:32.23},
    {date:'2021-05',open:35.45,high:42.90,low:32.38,close:33.79},
    {date:'2021-06',open:33.58,high:39.54,low:33.00,close:37.00},
  ]
  const bars = [...head, ...Array.from({length:42},(_,i)=>({date:new Date(Date.UTC(2021,6+i,1)).toISOString().slice(0,7),open:37,high:38.46,low:29.01,close:30.97}))]
    .map(b=>({...b,volume:100,amount:1200}))
  await page.route('**/api/trainings/*/bars?*',async route=>{
    const query=new URL(route.request().url()).searchParams
    if (query.get('tf')!=='1M') return route.continue()
    if (query.get('before')) return route.fulfill({json:{bars:[],hasMore:false}})
    const response=await route.fetch()
    return route.fulfill({response,json:{...await response.json(),bars,hasMore:false}})
  })
  await page.getByRole('tab',{name:'月K',exact:true}).click()
  await checkMonthlyHead(page,bars.length,head.map(b=>b.date),[[null,null,null],
    [14.620441436767578,14.620441436767578,14.620441436767578],[24.64855194091797,17.963144302368164,38.01936721801758]])
  await setToolbarVisible(page,false)
  await page.screenshot({path:evidencePath('kdj-native-month-flat-lead.png'),animations:'disabled'})
})

test('KDJ cold replay derives the monthly seed from a snapshot without per-bar axis tags', async ({page}) => {
  const active=(await (await page.request.get('/api/trainings/active')).json()).training
  if(active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const bars=[monthlyFixtureBar('2025-11',14),monthlyFixtureBar('2025-12',11)]
  const recording=replayFactsFixture(); recording.sessionId='monthly-snapshot-only'
  for(const cp of recording.checkpoints){
    const chart=cp.chart!;chart.timeframe='1M';chart.bars=bars.map(b=>({...b}));
    chart.view={...chart.view,fromTimestamp:Date.UTC(2025,10,1),toTimestamp:Date.UTC(2025,11,1)}
  }
  const compact=compactRecording(recording); validateCompactRecording(compact)
  const encoded=JSON.stringify(compact); expect(encoded).not.toContain('chartTimeframe')
  const fileName='kdj-monthly-only.gz', library=page.getByRole('button',{name:'训练录像',exact:true})
  await page.goto('/'); await library.click()
  await page.getByLabel('导入录制',{exact:true}).setInputFiles({name:fileName,mimeType:'application/gzip',buffer:gzipSync(encoded)})
  const close=page.getByRole('button',{name:'关闭回放',exact:true}); await expect(close).toBeVisible()
  const verify = async () => {
    await expect(page.getByRole('tab',{name:'月K',exact:true})).toHaveAttribute('aria-selected','true')
    await expect(page.getByRole('tab',{name:'日K',exact:true})).toBeDisabled()
    await checkMonthlyHead(page,2,bars.map(b=>b.date),[[100,100,100],[75,91.66666412353516,41.66667175292969]])
  }
  await verify(); await close.click(); await page.reload(); await library.click()
  await page.locator('.recording-history-open').filter({hasText:fileName}).click(); await expect(close).toBeVisible(); await verify()
})

test('toggling KDJ off/on takes effect immediately and persists across reload', async ({ page }) => {
  await openChart(page)
  const expectedWithoutKdj = ['candle_pane', 'VOL', 'MACD']
  // 关闭：立即生效（窗格移除）＋持久化
  await removeBuiltinSubPane(page, 3, 'KDJ')
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.indicatorPanes())).toEqual(expectedWithoutKdj)
  await expect(kdjButton(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: '添加副图', exact: true })).toBeVisible()
  expect(await kdjSlot(page)).toEqual({ kind: 'none' })
  // 刷新：偏好保持关闭（不属于录像布局，按当前开关渲染）
  await page.reload()
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.indicatorPanes?.() ?? null)).toEqual(expectedWithoutKdj)
  expect(await kdjSlot(page)).toEqual({ kind: 'none' })
  // 重新开启：窗格回来，第三槽写回 KDJ
  await addBuiltinSubPane(page, 'KDJ')
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.indicatorPanes()))
    .toEqual(['candle_pane', 'VOL', 'MACD', 'KDJ'])
  await expect(kdjButton(page)).toBeVisible()
  expect(await kdjSlot(page)).toEqual({ kind: 'builtin', name: 'KDJ' })
  await page.screenshot({ path: evidencePath('kdj-subchart-toggled-back-on.png') })
})

test('KDJ pane participates in box select, dbl-click maximize and drawing like other panes', async ({ page }) => {
  await openChart(page)
  await setToolbarVisible(page, false)
  const host = await page.locator('.chart-host').boundingBox()
  expect(host).not.toBeNull()

  // ① 框选缩放从 KDJ 窗格启动（绘图 pane 同权）：选中框 DOM 可见，松手后可见根数变少
  const before = await page.evaluate(() => (window as any).__trainerChart.visibleRange())
  const kdj = await kdjPane(page)
  const y = host!.y + kdj.top + kdj.height / 2
  await page.mouse.move(host!.x + kdj.width * .62, y)
  await page.mouse.down()
  await page.mouse.move(host!.x + kdj.width * .92, y, { steps: 12 })
  await expect(page.locator('.select-rect')).toBeVisible()
  await page.mouse.up()
  await expect(page.locator('.select-rect')).not.toBeVisible()
  await expect.poll(() => {
    const range = page.evaluate(() => (window as any).__trainerChart.visibleRange())
    return range
  }).not.toEqual(before)
  const after = await page.evaluate(() => (window as any).__trainerChart.visibleRange())
  expect(after.to - after.from).toBeLessThan(before.to - before.from)

  // ② 双击 KDJ 窗格：最大化（其余窗格高度归零），再双击还原
  await page.mouse.dblclick(host!.x + kdj.width * .72, host!.y + kdj.top + kdj.height * .5)
  await expect.poll(async () => (await panes(page))[0].height).toBe(0)
  await page.mouse.dblclick(host!.x + kdj.width * .72, host!.y + 100)
  await expect.poll(async () => (await panes(page))[0].height).toBeGreaterThan(0)

  // ③ 画线落在 KDJ 窗格：语义 paneId='KDJ'，保存刷新后按语义名恢复回 KDJ 窗格
  await setToolbarVisible(page, true)
  await commonDrawingToolbar(page).getByRole('button', { name: '线段', exact: true }).click()
  const pane = await kdjPane(page)
  // 取点留在图表右侧。隐藏划线工具会取消当前绘图，故选线段后不再切显隐。
  await page.mouse.click(host!.x + pane.width * .62, host!.y + pane.top + pane.height * .3)
  await page.waitForTimeout(560)
  await page.mouse.click(host!.x + pane.width * .85, host!.y + pane.top + pane.height * .7)
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.drawings().length)).toBe(1)
  const saved = await page.evaluate(() => (window as any).__trainerChart.drawings())
  expect(saved[0].paneId).toBe('KDJ')
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await page.reload()
  await expect(page.locator('.training-current-date')).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.drawings?.().length)).toBe(1)
  const restored = await page.evaluate(() => (window as any).__trainerChart.drawings())
  expect(restored[0].paneId).toBe('KDJ')
  await page.screenshot({ path: evidencePath('kdj-subchart-drawing-restored.png') })
})
