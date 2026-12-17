import { expect, test, type Page, type Route, type APIResponse } from '@playwright/test'
import { choosePaneIndicator } from './support/formula-studio'

type Frame = { edges: (number | null)[]; deal: string; date: string; phase: string; last: string; legends: string[]; layers: string[]; panes: number[]; height: number }
type Probe = Window & { frames: Frame[]; finish: () => Frame[]; __trainerChart: {
  formulaEdges(name: string): {last: number | null} | null
  bars(): { date: string }[]; formulaIndicators(): {name:string; hasResult:boolean}[]; panes(): {height:number}[]
} }
// 保持真实的行情与观察戳，给不随日 K 改变的外部值加上可判别阶段的合成标记。
function stamp(date: string, open: boolean) { return Number(date.slice(-2)) * 10 + (open ? 1 : 2) }
async function deliverSource(route: Route, response: APIResponse) {
  const json = await response.json()
  const { currentDate, currentPhase } = json.observation
  json.finance = [{ id:1, value:stamp(currentDate, currentPhase === 'open') }]
  await route.fulfill({ response, json })
}
async function sample(page: Page, ids: number[]) {
  await page.evaluate(ids => {
    const w = window as Probe, chart = w.__trainerChart
    w.frames = []
    let id = 0
    const tick = () => {
      const edge = (id: number, line = 0) => chart.formulaEdges(`FORMULA_${id}_${line}`)?.last ?? null
      w.frames.push({
        edges: [edge(ids[0]), edge(ids[0], 1), edge(ids[1]), edge(ids[2])],
        deal: document.querySelector('.order-heading small')!.textContent!,
        date: document.querySelector('.training-current-date strong')!.textContent!,
        phase: document.querySelector('.phase-tag')?.textContent ?? '', last: chart.bars().at(-1)!.date,
        legends: Array.from(document.querySelectorAll('.formula-readouts b'), el => el.textContent!),
        layers: chart.formulaIndicators().filter(i => i.hasResult).map(i => i.name).sort(),
        panes: chart.panes().map(p => p.height), height: document.querySelector('.chart-host')!.clientHeight,
      })
      id = requestAnimationFrame(tick)
    }
    tick()
    w.finish = () => { cancelAnimationFrame(id); return w.frames }
  }, ids)
}
type Day = { date: string; open: number; close: number; volume: number }
function checkValues(frame: Frame, day: Day) {
  const values = [day.close, stamp(frame.date, frame.phase === '开盘阶段'), day.close - day.open, day.volume / 100]
  expect(frame.last).toBe(day.date)
  expect(frame.legends).toEqual(values.map(n => n.toFixed(3)))
  values.forEach((v,i) => expect(frame.edges[i]).toBeCloseTo(v, 6))
}
async function checkAdvance(page: Page, ids: number[], expectedDate: string, expectedPhase: string, last: string, slow: string) {
  let release!: () => void, waiting = false
  const wait = new Promise<void>(r => { release = r })
  await page.route(slow, async route => {
    const response = await route.fetch()
    waiting = true
    await wait
    if (route.request().url().endsWith('/chart-sources')) await deliverSource(route, response)
    else await route.fulfill({ response })
  }, { times: 1 })
  const nextBars = page.waitForResponse(/\/bars\?tf=1D&warmup=/)
  await sample(page, ids)
  try {
    const response = page.waitForResponse(/\/next$/)
    await page.keyboard.press('Space')
    expect((await response).ok()).toBe(true)
    await expect.poll(() => waiting).toBe(true)
    await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  } finally { release() }
  await expect(page.locator('.training-current-date strong')).toHaveText(expectedDate)
  if (expectedPhase) await expect(page.locator('.phase-tag')).toHaveText(expectedPhase)
  await expect(page.locator('.loading-dot')).toBeHidden()
  await expect(page.locator('.formula-readouts b')).toHaveCount(4)
  await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  const frames = await page.evaluate(() => (window as Probe).finish())
  const first = frames[0], final = frames.at(-1)!
  expect(first.layers).toHaveLength(4)
  checkValues(final, (await (await nextBars).json()).bars.at(-1))
  expect(final).toMatchObject({ date: expectedDate, phase: expectedPhase, last })
  expect(final.deal).toBe(expectedPhase === '开盘阶段' ? '按当日开盘价成交' : '按当日收盘价成交')
  expect(final.layers).toEqual(first.layers)
  expect(final.panes).toEqual(first.panes)
  expect.soft(frames.find(f => JSON.stringify(f) !== JSON.stringify(first) && JSON.stringify(f) !== JSON.stringify(final)), '不能出现裸图、混合时点或空图例的中间帧').toBeUndefined()
}
async function exercise(page: Page, clock: 'open_close' | 'close_only') {
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  const fixtures = [['主图','主线探针',"价:C;源:FINANCE(1);DRAWTEXT_FIX(ISLASTBAR,0.1,0.1,0,'常驻');"], ['副图 2','波形探针','差:C-O;'], ['副图 3','量线探针','量:VOL/100;']] as const
  const ids: number[] = []
  const create = await page.request.post('/api/trainings', { data: { code:'600519', tier:'1Y', start_date:'2025-01-02', initial_cash:1000000, clock_mode:clock } })
  expect(create.status()).toBe(201)
  const id = (await create.json()).training.id
  try {
    for (const [pane, name, source] of fixtures) {
      const res = await page.request.post('/api/formulas', { data:{ name, placement:pane === '主图' ? 'main' : 'sub', source } })
      expect(res.status()).toBe(201)
      const data = await res.json()
      ids.push((data.formula ?? data).id)
    }
    await page.route('**/api/formulas/chart-sources', async r => deliverSource(r, await r.fetch()))
    await page.goto('/')
    for (const [pane,name] of fixtures) await choosePaneIndicator(page, pane, name)
    await expect(page.locator('.formula-readouts b')).toHaveCount(4)
    await page.mouse.move(1,1)
    await page.locator('.chart-host').first().focus()
    await expect.poll(() => page.evaluate(() => (window as Probe).__trainerChart.formulaIndicators().filter(i => i.hasResult).length)).toBe(4)
    const sources = '**/api/formulas/chart-sources', context = '**/api/formulas/context?*'
    if (clock === 'open_close') {
      await checkAdvance(page, ids, '2025-01-02', '收盘阶段', '2025-01-02', sources)
      await checkAdvance(page, ids, '2025-01-03', '开盘阶段', '2025-01-02', context)
      await checkAdvance(page, ids, '2025-01-03', '收盘阶段', '2025-01-03', sources)
    } else {
      await checkAdvance(page, ids, '2025-01-03', '', '2025-01-03', sources)
      // 数据源一直没有响应：不能为了整帧切换把纯行情指标和交易一直锁住。
      let release!: () => void
      const wait = new Promise<void>(r => { release = r })
      let delayed = false
      await page.route(sources, async route => {
        const response = await route.fetch()
        delayed = true
        await wait
        await deliverSource(route, response)
      }, {times:1})
      try {
        await page.keyboard.press('Space')
        await expect.poll(() => delayed).toBe(true)
        await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-06', { timeout: 6000 })
        await expect(page.locator('.loading-dot')).toBeHidden()
        const local = (await (await page.request.get(`/api/trainings/${id}/bars?tf=1D`)).json()).bars.at(-1)
        await expect(page.locator('[data-pane-key="main"] .formula-readouts b').first()).toHaveText(local.close.toFixed(3))
        await expect(page.locator('.formula-readouts b').last()).toHaveText((local.volume/100).toFixed(3))
        const current = page.waitForResponse(/\/bars\?tf=1D&warmup=/)
        await page.keyboard.press('Space')
        await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-07')
        const day = (await (await current).json()).bars.at(-1)
        await sample(page, ids)
        const late = page.waitForResponse(/chart-sources/)
        release()
        await late
        await page.evaluate(() => new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))))
        const frames = await page.evaluate(() => (window as Probe).finish())
        expect(frames.length).toBeGreaterThan(1)
        for (const frame of frames) checkValues(frame, day)
        await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-07')
        expect(await page.evaluate(() => (window as Probe).__trainerChart.bars().at(-1)!.date)).toBe('2025-01-07')
      } finally { release() }
    }
  } finally {
    await page.request.post(`/api/trainings/${id}/abandon`)
    for (const fid of ids) await page.request.delete(`/api/formulas/${fid}`)
  }
}
test('三公式收盘推进只展示完整帧', async ({page}) => exercise(page, 'close_only'))
test('三公式开收逐键推进不闪图且开盘只到昨收', async ({page}) => exercise(page, 'open_close'))

test('推进在途不被切周期提前解锁，替代请求失败不污染旧图', async ({ page }) => {
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  const res = await page.request.post('/api/formulas', { data:{ name:'换轴探针', placement:'main', source:'价:C;' } })
  expect(res.status()).toBe(201)
  const data = await res.json(), fid = (data.formula ?? data).id
  const create = await page.request.post('/api/trainings', { data: { code:'600519', tier:'1Y', start_date:'2025-01-02', initial_cash:1000000 } })
  const id = (await create.json()).training.id
  const daily = page.getByRole('tab', { name:'日K', exact:true })
  const weekly = page.getByRole('tab', { name:'周K', exact:true })
  const refresh = page.getByRole('button', { name:'刷新图表', exact:true })
  const readout = page.locator('.formula-readouts b').first()
  const hold = async (url: string) => {
    let release!: () => void, waiting = false
    const wait = new Promise<void>(r => { release = r })
    await page.route(url, async route => {
      const response = await route.fetch()
      waiting = true
      await wait
      await route.fulfill({ response })
    }, { times:1 })
    return { release, held: () => waiting }
  }
  try {
    await page.goto('/')
    await choosePaneIndicator(page,'主图','换轴探针')
    await expect(readout).toHaveText(/\d+\.\d+/)
    await page.mouse.move(1,1)
    const host = page.locator('.chart-host')
    const next = await hold(`**/api/trainings/${id}/next`)
    let advances = 0
    page.on('request', req => { if (req.url().endsWith('/next')) advances++ })
    try {
      await host.press('Space')
      await expect.poll(next.held).toBe(true)
      await host.press('BracketRight')
      await expect.soft(daily).toHaveAttribute('aria-selected','true',{timeout:400})
      await expect.soft(weekly).toBeDisabled({timeout:400})
      await expect.soft(refresh).toBeDisabled({timeout:400})
      await host.press('Space')
    } finally { next.release() }
    await expect(refresh).toBeEnabled()
    expect.soft(advances).toBe(1)
    await daily.click()
    await expect(refresh).toBeEnabled()
    await expect(readout).toHaveText(/\d+\.\d+/)
    const previous = await readout.innerText()
    const before = await page.evaluate(() => (window as Probe).__trainerChart.bars().at(-1)!.date)
    await page.route(/\/bars\?tf=1W/, r => r.fulfill({ status:503, json:{ message:'测试：周线暂不可用' } }), {times:1})
    // 持有一次已经从真实服务返回的响应；切换周期允许发起新的同 URL 请求。
    await page.evaluate(() => {
      const fetch = window.fetch.bind(window)
      const w = window as Window & { deliver?: () => void }
      window.fetch = async (...args) => {
        const response = await fetch(...args)
        if (response.url.endsWith('/api/formulas/chart-sources') && !w.deliver) {
          window.fetch = fetch
          await new Promise<void>(r => { w.deliver = r })
        }
        return response
      }
    })
    await host.press('Space')
    await page.waitForFunction(() => 'deliver' in window)
    await weekly.click()
    await expect(refresh).toBeEnabled()
    expect(await page.evaluate(() => (window as Probe).__trainerChart.bars().at(-1)!.date)).toBe(before)
    expect.soft(await readout.allTextContents()).toEqual([previous])
    await page.evaluate(() => (window as Window & { deliver: () => void }).deliver())
    await page.evaluate(() => new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))))
    expect.soft(await readout.allTextContents()).toEqual([previous])
    await daily.click()
    await expect(refresh).toBeEnabled()
    await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-06')
    await expect(readout).not.toHaveText(previous)
  } finally {
    await page.request.post(`/api/trainings/${id}/abandon`)
    await page.request.delete(`/api/formulas/${fid}`)
  }
})

test('窄屏默认副图十个输出：第二行末项完整可见且不挤高窗格', async ({ page }) => {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const source = ['P:CLOSE;', ...Array.from({ length: 8 }, (_, i) => `H${i}:${i},NODRAW;`), '隐藏十:999999,NODRAW;'].join(' ')
  const saved = await page.request.post('/api/formulas', { data: { name: '窄屏读数', placement: 'sub', enabled: true, source } })
  expect(saved.status()).toBe(201)
  const data = await saved.json(), formula = data.formula ?? data
  let trainingId: number | undefined
  try {
    const created = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', start_date: '2025-01-02', initial_cash: 1_000_000 } })
    expect(created.status()).toBe(201)
    trainingId = (await created.json()).training.id
    await page.setViewportSize({ width: 1024, height: 680 })
    await page.goto('/')
    const labels = page.locator('.formula-header').filter({ hasText: '窄屏读数' }).locator('.formula-readouts span')
    await expect(labels).toHaveCount(10)
    await expect(labels.last()).toHaveText('隐藏十: 999999.000')
    await expect(labels.first()).toBeInViewport({ ratio: 1 })
    await expect(labels.last()).toBeInViewport({ ratio: 1 })
    const panes = await page.evaluate(() => (window as Probe).__trainerChart.panes().map(p => p.height))
    expect(panes[0]).toBeGreaterThanOrEqual(230)
    expect(panes.slice(1)).toEqual([108, 108, 108])
  } finally {
    if (trainingId) await page.request.post(`/api/trainings/${trainingId}/abandon`)
    await page.request.delete(`/api/formulas/${formula.id}`)
  }
})
