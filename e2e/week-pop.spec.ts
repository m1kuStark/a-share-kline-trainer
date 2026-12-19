import { expect, test, type Page } from '@playwright/test'
import { evidencePath } from './runtime'

const weekButton = (page: Page) => page.getByRole('button', { name: '推进一周', exact: true })
const layers = '.kline-pop-ghost, .kline-pop-mask, .kline-pop-fx'
const errors = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page }) => {
  test.setTimeout(85_000)
  errors.set(page, [])
  page.on('pageerror', e => errors.get(page)!.push(e.message))
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post('/api/trainings/' + active.id + '/abandon')).ok()).toBe(true)
})
test.afterEach(({page}) => { expect(errors.get(page)).toEqual([]) })

async function start(page: Page, clock: 'close_only' | 'open_close', random = false) {
  const created = await page.request.post('/api/trainings' + (random ? '/random' : ''), {data:{
    ...(random ? {dimension:'random_both',window_months:3} : {code:'300857',tier:'1M',start_date:'2026-04-15'}),
    clock_mode:clock,initial_cash:1_000_000,
  }})
  expect(created.status()).toBe(201)
  await page.goto('/')
  await expect(weekButton(page)).toBeEnabled()
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await expect(page.locator(layers)).toHaveCount(0)
}

async function weekly(page: Page) {
  await page.getByRole('tab', { name: '周K', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__trainerChart.bars().at(-1).chartTimeframe)).toBe('1W')
  await expect(weekButton(page)).toBeEnabled()
}

// Watch the live layers (not internal animation helpers). Record the mounting
// frame before optionally freezing its public WAAPI tracks for a screenshot.
async function observe(page: Page, freeze = false) {
  await page.evaluate(freeze => {
    const w = window as any
    w.motionObserver?.disconnect()
    const seen = new Set<Element>(Array.from(document.querySelectorAll('.kline-pop-ghost')))
    const batches: any[] = w.motionBatches = []
    w.motionObserver = new MutationObserver(() => {
      const ghosts = Array.from(document.querySelectorAll<HTMLElement>('.kline-pop-ghost')).filter(g => !seen.has(g))
      if (!ghosts.length) return
      const chart = w.__trainerChart
      const bars = chart.bars().slice(-ghosts.length)
      const batch = ghosts.map((g,i) => {
        seen.add(g)
        const cover = g.previousElementSibling as HTMLElement
        const a = g.getAnimations()[0] ?? g.querySelector('.kline-pop-body')?.getAnimations()[0]
        const x = chart.pointToPixel(bars[i].timestamp, bars[i].close).x
        const box = cover.getBoundingClientRect()
        const anchor = box.x - g.parentElement!.getBoundingClientRect().x + box.width / 2
        const observed = {mode:g.dataset.mode, mask:cover.matches('.kline-pop-mask'), running:a?.playState,
          error:Math.abs(anchor - x), start:a?.startTime, tick:document.timeline.currentTime,
          duration:a?.effect?.getTiming().duration, finished:false, date:bars[i].date, end:bars[i].periodEndDate}
        if (a) a.addEventListener('finish', () => { observed.finished = true }, {once:true})
        return observed
      })
      batches.push(batch)
      if (freeze) for (const a of document.getAnimations()) {
        const target = (a.effect as KeyframeEffect)?.target
        if (target?.closest('.kline-pop-ghost,.kline-pop-fx')) { a.pause(); a.currentTime = 170 }
      }
    })
    w.motionObserver.observe(document,{subtree:true,childList:true})
  }, freeze)
}

async function forward(page: Page, key = false) {
  const response = page.waitForResponse(r => r.url().endsWith('/next') && r.request().method() === 'POST')
  if (key) await page.keyboard.press('f')
  else await weekButton(page).click()
  expect((await response).ok()).toBe(true)
  await expect(weekButton(page)).toBeEnabled()
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}
const batches = (page: Page) => page.evaluate(() => (window as any).motionBatches as Array<Array<{
  mask:boolean; mode:string; error:number; start:number; tick:number; duration:number; date:string; end?:string; finished:boolean
}>>)
async function verify(page: Page, count: number, mode: 'q'|'evolve', shot?: string) {
  const trace = await batches(page)
  expect(trace.map(batch => batch.length), '同一次周推进必须在同一帧挂齐所有目标柱').toEqual([count])
  const group = trace[0]!
  expect(new Set(group.map(g => g.start)).size).toBe(1)
  for (const g of group) {
    expect(g).toMatchObject({mode,mask:true,running:'running',duration:460})
    expect(g.start).not.toBeNull()
    expect(g.start).toBeCloseTo(g.tick, 3)
    expect(g.error).toBeLessThanOrEqual(1)
  }
  if (shot) {
    await expect(page.locator('.kline-pop-ghost')).toHaveCount(count)
    await expect(page.locator('.kline-pop-mask')).toHaveCount(count)
    await page.screenshot({path:evidencePath(shot+'.png')})
    // Capture a reproducible sequence from actual rendered layers, without
    // changing the chart or using a synthetic model of its keyframes.
    if (shot === 'week-daily' || shot === 'week-complete') {
      for (const ms of [0, 15, 40, 82, 138, 188, 239, 280, 322, 358, 396, 440]) {
        await page.evaluate(time => {
          for (const a of document.getAnimations()) {
            if ((a.effect as KeyframeEffect)?.target?.closest('.kline-pop-ghost,.kline-pop-fx')) a.currentTime = time
          }
        }, ms)
        await page.screenshot({path:evidencePath(shot+'-'+ms+'.png'),clip:{x:803,y:86,width:356,height:456}})
      }
    }
    await page.evaluate(() => {
      for (const a of document.getAnimations()) if ((a.effect as KeyframeEffect)?.target?.closest('.kline-pop-ghost,.kline-pop-fx')) a.play()
    })
  }
  await expect(page.locator(layers)).toHaveCount(0,{timeout:2500})
  await expect.poll(async () => (await batches(page))[0]!.every(g => g.finished),{timeout:1500}).toBe(true)
  return group
}

test('weekly daily burst starts the remaining two and the next five candles together', async ({page}) => {
  await start(page,'close_only')
  await observe(page)
  await forward(page,true)
  expect((await verify(page,2,'q')).map(g=>g.date)).toEqual(['2026-04-16','2026-04-17'])
  await observe(page,true)
  await forward(page)
  expect((await verify(page,5,'q','week-daily')).map(g=>g.date)).toEqual(['2026-04-20','2026-04-21','2026-04-22','2026-04-23','2026-04-24'])
  await observe(page)
  await page.getByRole('button',{name:'刷新图表',exact:true}).click()
  await expect(weekButton(page)).toBeEnabled()
  expect(await batches(page)).toEqual([])
})

test('weekly open close plays only three confirmed closes including the initial open day', async ({page}) => {
  await start(page,'open_close')
  await observe(page,true)
  await forward(page)
  expect((await verify(page,3,'evolve','week-open-close')).map(g=>g.date)).toEqual(['2026-04-15','2026-04-16','2026-04-17'])
})

test('weekly chart animates completion in place and only the next aggregate on the second press', async ({page}) => {
  await start(page,'close_only')
  await weekly(page)
  await observe(page,true)
  await forward(page,true)
  expect((await verify(page,1,'q','week-complete'))[0]).toMatchObject({date:'2026-04-13',end:'2026-04-17'})
  await observe(page)
  await forward(page)
  expect((await verify(page,1,'q'))[0]).toMatchObject({date:'2026-04-20',end:'2026-04-24'})
})

test('time masked weekly chart animates one displayed bucket without exposing an end date', async ({page}) => {
  await start(page,'open_close',true)
  await weekly(page)
  await observe(page)
  await forward(page)
  expect((await verify(page,1,'evolve'))[0]!.end).toBeUndefined()
  await expect(page.locator('.training-current-date')).not.toContainText(/\d{4}-\d\d-\d\d/)
})

test('week animation stays off when disabled or the price pane is hidden',async ({page})=>{
  await page.addInitScript(() => {
    localStorage.setItem('trainer_kline_pop_motion',sessionStorage.getItem('week-motion-on') ?? '0')
  })
  await start(page,'close_only')
  await observe(page)
  await forward(page)
  await expect(page.locator('.training-current-date')).toContainText('2026-04-17')
  expect(await batches(page)).toEqual([])
  await page.evaluate(() => sessionStorage.setItem('week-motion-on','1'))
  await page.reload()
  await expect(weekButton(page)).toBeEnabled()
  expect(await page.evaluate(() => localStorage.getItem('trainer_kline_pop_motion'))).toBe('1')
  await page.getByRole('button',{name:'隐藏主图',exact:true}).click()
  await expect(page.getByRole('button',{name:'恢复主图',exact:true})).toBeVisible()
  await observe(page)
  await forward(page)
  await expect(page.locator('.training-current-date')).toContainText('2026-04-24')
  expect(await batches(page)).toEqual([])
})

test('double random close only plays the disclosed daily batch then a single anonymous weekly candle',async ({page})=>{
  await start(page,'close_only',true)
  await page.getByRole('checkbox',{name:'记录操作',exact:true}).uncheck()
  await page.getByRole('button',{name:'切换到浅色主题',exact:true}).click()
  const dates = () => page.evaluate(() => (window as any).__trainerChart.bars().map((b:any)=>b.date) as string[])
  const old = (await dates()).at(-1)!
  await observe(page)
  await forward(page)
  const added = (await dates()).filter(d => d > old)
  expect(added.length).toBeGreaterThan(0)
  expect((await verify(page,added.length,'q')).map(x=>x.date)).toEqual(added)
  await weekly(page)
  const prior = (await dates()).at(-1)!
  await observe(page,true)
  await forward(page,true)
  const [bar] = await verify(page,1,'q','week-random-light')
  expect(bar!.end).toBeUndefined()
  expect(bar!.date > prior).toBe(true)
  await expect(page.locator('.training-current-date')).toContainText('剩余未推进')
  await expect(page.locator('.training-topbar .workspace-title')).toContainText('******')
})

test('stopping during an opening step does not animate an unrevealed close',async ({page})=>{
  await start(page,'open_close')
  await observe(page,true)
  await page.keyboard.press('Space')
  await expect(page.locator('.training-current-date')).toContainText('收盘阶段')
  await expect(weekButton(page)).toBeEnabled()
  const old = await page.locator('.kline-pop-ghost').elementHandle()
  await observe(page)
  await stopAtNextOpen(page)
  await expect(page.locator('.training-current-date')).toContainText('2026-04-16开盘阶段')
  expect(await page.evaluate(() => (window as any).__trainerChart.bars().at(-1).date)).toBe('2026-04-15')
  expect(await batches(page)).toEqual([])
  expect(await old!.evaluate(el=>el.isConnected)).toBe(true)
  const state = (await (await page.request.get('/api/trainings/active')).json()).training
  expect(await page.evaluate(()=>(window as any).__trainerChart.phasePriceMark().markers[0]?.price)).toBe(state.currentOpen)
  await old!.evaluate(el=>el.querySelector('.kline-pop-body')!.getAnimations()[0]!.play())
  await expect(page.locator(layers)).toHaveCount(0)
})

test('the last candle alone returns the phase price across overlapping weekly batches', async ({page}) => {
  await start(page,'close_only')
  const line = () => page.evaluate(() => (window as any).__trainerChart.phasePriceMark().markers[0]?.price)
  const close = () => page.evaluate(() => (window as any).__trainerChart.bars().at(-1)?.close)
  const ghosts = page.locator('.kline-pop-ghost')
  const initial = await close()
  expect(await line()).toBe(initial)
  await observe(page,true)
  await forward(page)
  await expect(ghosts).toHaveCount(2)
  expect(await line()).toBe(initial)
  const first = await close()
  expect(first).not.toBe(initial)
  const previous = await ghosts.elementHandles()
  await forward(page,true)
  await expect(ghosts).toHaveCount(7)
  expect((await batches(page)).map(g=>g.length)).toEqual([2,5])
  const latest = await close()
  expect(latest).not.toBe(first)
  for (const el of previous) await el.evaluate(e=>e.getAnimations()[0]!.finish())
  await expect(ghosts).toHaveCount(5)
  expect(await line()).toBe(first)
  await ghosts.evaluateAll(nodes=>nodes.slice(0,-1).forEach(n=>n.getAnimations()[0]!.finish()))
  await expect(ghosts).toHaveCount(1)
  expect(await line()).toBe(first)
  await ghosts.evaluate(el=>el.getAnimations()[0]!.play())
  await expect(page.locator(layers)).toHaveCount(0)
  await expect.poll(line).toBe(latest)
})

test('masked weekly mismatch cannot animate a stale same-week aggregate',async ({page})=>{
  await start(page,'close_only',true)
  await weekly(page)
  const original = await page.evaluate(() => (window as any).__trainerChart.bars().at(-1).date)
  let held = false
  await page.route('**/bars?tf=1W*',async route=>{
    const res=await route.fetch()
    const value=await res.json()
    const tail=value.bars.at(-1)
    expect(tail.periodEndDate).toBeUndefined()
    // Simulate an earlier partial close without changing the bucket or the cursor.
    tail.close = tail.close === tail.low ? tail.high + 1 : tail.low
    tail.volume = Math.max(0,tail.volume-1)
    held = true
    await route.fulfill({response:res,json:value})
  })
  await observe(page)
  await weekButton(page).click()
  await expect(page.locator('.status-message')).toContainText('行情未同步')
  expect(held).toBe(true)
  expect(await page.evaluate(() => (window as any).__trainerChart.bars().at(-1).date)).toBe(original)
  expect(await batches(page)).toEqual([])
})

test('mismatched daily training or timeframe cannot authorize a weekly chart change',async ({page})=>{
  for (const key of ['id','timeframe']) {
    await start(page,'close_only')
    await weekly(page)
    await page.getByRole('checkbox',{name:'记录操作',exact:true}).uncheck()
    let reached = false
    await page.route('**/bars?tf=1D',async route=>{
      const res=await route.fetch()
      const value=await res.json()
      if(key==='id') value.training.id++
      else value.timeframe='1W'
      reached=true
      await route.fulfill({response:res,json:value})
    },{times:1})
    await observe(page)
    await weekButton(page).click()
    await expect(page.locator('.status-message')).toContainText('行情未同步',{timeout:4000})
    expect(reached).toBe(true)
    expect(await batches(page)).toEqual([])
    const active = (await (await page.request.get('/api/trainings/active')).json()).training
    expect((await page.request.post('/api/trainings/'+active.id+'/abandon')).ok()).toBe(true)
  }
})

async function stopAtNextOpen(page: Page) {
  let arrived!:()=>void, resume!:()=>void
  const held = new Promise<void>(resolve=>{arrived=resolve})
  const release = new Promise<void>(resolve=>{resume=resolve})
  await page.route('**/next',async route=>{
    const res=await route.fetch()
    expect((await res.json()).snapshot.training.currentPhase).toBe('open')
    arrived()
    await release
    await route.fulfill({response:res})
  })
  try {
    await weekButton(page).click()
    await held
    await page.keyboard.press('Escape')
  } finally { resume() }
  await expect(weekButton(page)).toBeEnabled()
}

test('a legacy blind week interrupted at the next open keeps the prior close tracks without disclosing dates', async ({page})=>{
  const created = await page.request.post('/api/trainings',{data:{
    code:'300857',tier:'1M',start_date:'2026-04-15',clock_mode:'open_close',blind:true,initial_cash:1_000_000,
  }})
  expect(created.status()).toBe(201)
  await page.goto('/')
  await expect(weekButton(page)).toBeEnabled()
  await observe(page,true)
  await forward(page)
  const ghosts = page.locator('.kline-pop-ghost')
  await expect(ghosts).toHaveCount(3,{timeout:2500})
  const prior = await ghosts.elementHandles()
  await observe(page)
  await stopAtNextOpen(page)
  const state = (await (await page.request.get('/api/trainings/active')).json()).training
  expect(state).toMatchObject({blind:true,currentDate:null,currentOpen:null,currentPhase:'open'})
  expect(await batches(page)).toEqual([])
  for (const g of prior) expect(await g.evaluate(el=>el.isConnected)).toBe(true)
  await expect(page.locator('.training-current-date')).not.toContainText(/\d{4}-\d\d-\d\d/)
  await ghosts.evaluateAll(nodes=>nodes.forEach(el=>el.querySelector('.kline-pop-body')!.getAnimations()[0]!.play()))
  await expect(page.locator(layers)).toHaveCount(0)
})
