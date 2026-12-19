import { test, expect } from '@playwright/test'
import { evidencePath } from './runtime'
import { readRecordingArtifact } from './recording-file'
import { CompactReader } from '../web/src/recording/compactCodec'

test('week forward keeps a single chart boundary and records each phase', async ({ page }) => {
  test.setTimeout(90000)
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const created = await page.request.post('/api/trainings', { data: {
    code: '300857', tier: '1M', start_date: '2026-04-15', initial_cash: 1000000, clock_mode: 'open_close', orders_enabled: true,
  } })
  expect(created.status()).toBe(201)
  const id = (await created.json()).training.id
  await page.goto('/')
  const button = page.getByRole('button',{name:'推进一周',exact:true})
  await expect(button).toBeEnabled({ timeout: 6000 })
  const current = async () => (await (await page.request.get(`/api/trainings/${id}`)).json()).training
  const week = page.getByRole('tab',{name:'周K',exact:true})
  await week.click()
  await expect(week).toHaveAttribute('aria-selected','true')
  await expect(button).toBeEnabled()
  const calls:string[]=[]
  page.on('request',r=>{ if(r.url().endsWith('/next')) calls.push(r.postData()??'') })
  await page.keyboard.press('f')
  await expect.poll(current).toMatchObject({currentDate:'2026-04-17',currentPhase:'close'})
  await expect(button).toBeEnabled()
  expect(calls).toHaveLength(5)
  await expect(week).toHaveAttribute('aria-selected','true')
  await page.screenshot({path:evidencePath('week-first.png')})
  await button.click()
  await expect.poll(current).toMatchObject({currentDate:'2026-04-24',currentPhase:'close'})
  await expect(button).toBeEnabled()
  expect(calls).toHaveLength(15)
  const file = page.waitForEvent('download')
  await page.getByRole('button',{name:'导出录制',exact:true}).click()
  const path = evidencePath('weekly-session.json.gz')
  await (await file).saveAs(path)
  const saved = await readRecordingArtifact(path)
  if(saved.schemaVersion!==2)throw Error('expected compact recording')
  const reader=new CompactReader(saved)
  const days=new Set<string>()
  const opens=new Set<string>()
  for(let i=0;i<saved.checkpoints.length;i++){
    const point=reader.checkpointAt(i)
    const t=point.training?.training
    if(t?.currentPhase==='open' && t.currentDate && point.chart){
      expect(point.chart.bars.every(b=>b.date<t.currentDate!)).toBe(true)
      opens.add(t.currentDate)
    }
    if(t?.currentPhase==='close'&&t.currentDate&&point.chart?.bars.at(-1)?.date===t.currentDate)days.add(t.currentDate)
  }
  expect([...days]).toEqual(['2026-04-15','2026-04-16','2026-04-17','2026-04-20','2026-04-21','2026-04-22','2026-04-23','2026-04-24'])
  expect([...opens]).toEqual([...days])
  await page.getByRole('tab',{name:'日K',exact:true}).click()
  await expect(button).toBeEnabled()
  await page.locator('.chart-host').focus()
  await page.keyboard.press('Space')
  await expect.poll(current).toMatchObject({currentDate:'2026-04-27',currentPhase:'open'})
  await expect(button).toBeEnabled()
  await page.getByRole('tab', { name: '条件单' }).click()
  await page.getByLabel('挂单理由').fill('F')
  await page.keyboard.press('f')
  await expect(page.getByLabel('挂单理由')).toHaveValue('Ff')
  expect(calls).toHaveLength(16)
})

test('week pauses at an order fill instead of overwriting the decision point',async({page})=>{
  const active=(await (await page.request.get('/api/trainings/active')).json()).training
  if(active)expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const creation=await page.request.post('/api/trainings',{data:{code:'300857',tier:'1M',start_date:'2026-04-15',initial_cash:1000000,clock_mode:'open_close',orders_enabled:true}})
  expect(creation.status()).toBe(201)
  const {training}=await creation.json()
  const url=`/api/trainings/${training.id}`
  const order=await page.request.post(url+'/orders',{data:{side:'buy',order_type:'stop',shares:100,trigger_price:training.currentOpen}})
  expect(order.status()).toBe(201)
  await page.goto('/')
  const button=page.getByRole('button',{name:'推进一周',exact:true})
  await expect(button).toBeEnabled()
  await button.click()
  await expect(page.locator('.status-message')).toContainText('条件单状态已变化')
  const state=await (await page.request.get(url)).json()
  expect(state.training).toMatchObject({currentDate:'2026-04-15',currentPhase:'close'})
  expect(state.trades).toHaveLength(1)
  expect(state.orders[0].status).toBe('filled')
  await expect(button).toBeEnabled()
})

test('weekly Escape drains only the in-flight step and ignores repeats',async({page})=>{
  const active=(await (await page.request.get('/api/trainings/active')).json()).training
  if(active)expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const creation=await page.request.post('/api/trainings',{data:{code:'300857',tier:'1M',start_date:'2026-04-15',initial_cash:1000000}})
  expect(creation.status()).toBe(201)
  const url=`/api/trainings/${(await creation.json()).training.id}`
  await page.goto('/')
  const button=page.getByRole('button',{name:'推进一周',exact:true})
  await expect(button).toBeEnabled()
  let resume!:()=>void
  const pending=new Promise<void>(ok=>{resume=ok})
  let calls=0
  await page.route('**/next',async route=>{
    calls++
    const response=await route.fetch()
    await pending
    await route.fulfill({response})
  })
  try{
    await page.keyboard.down('f')
    await expect.poll(()=>calls).toBe(1)
    await page.keyboard.down('f')
    await page.keyboard.up('f')
    await page.keyboard.press('Escape')
  }finally{resume()}
  await expect(button).toBeEnabled()
  expect(calls).toBe(1)
  expect((await (await page.request.get(url)).json()).training.currentDate).toBe('2026-04-16')
})

test('random both never drops formula panes during a slow source change or week forward',async({page})=>{
  test.setTimeout(90000)
  const active=(await (await page.request.get('/api/trainings/active')).json()).training
  if(active)expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const ids:number[]=[]
  try{
    for(const [i,src] of ['中线:MA(C,5);','成交量:VOL/100,VOLSTICK;','快线:EMA(C,12)-EMA(C,26);'].entries()){
      const r=await page.request.post('/api/formulas',{data:{name:'连续性'+i,source:src,placement:i?'sub':'main',enabled:true}})
      expect(r.status()).toBe(201);ids.push((await r.json()).id)
    }
    const creation=await page.request.post('/api/trainings/random',{data:{dimension:'random_both',window_months:3,initial_cash:1000000,clock_mode:'open_close'}})
    expect(creation.status()).toBe(201)
    const url=`/api/trainings/${(await creation.json()).training.id}`
    await page.goto('/')
    const btn=page.getByRole('button',{name:'推进一周',exact:true})
    const headers=page.locator('.formula-header').filter({hasText:'连续性'})
    await expect(btn).toBeEnabled()
    await expect(headers).toHaveCount(3)
    await expect.poll(()=>headers.locator('.formula-readouts b').count()).toBeGreaterThanOrEqual(3)
    let calls=0
    await page.route('**/api/formulas/chart-sources',async route=>{
      calls++;const response=await route.fetch();await new Promise(r=>setTimeout(r,145));await route.fulfill({response})
    })
    await page.evaluate(()=>{
      const get=()=>Array.from(document.querySelectorAll('.formula-header')).filter(e=>e.textContent?.includes('连续性')).map(e=>[Math.round(e.getBoundingClientRect().top),e.querySelectorAll('.formula-readouts b').length])
      const initial=JSON.stringify(get())
      const trace={count:0,miss:0,stop:false}
      ;(window as any).__weekTrace=trace
      function frame(){if(trace.stop)return;trace.count++;if(JSON.stringify(get())!==initial)trace.miss++;requestAnimationFrame(frame)}
      frame()
    })
    for(const phase of ['close','open']){
      const response=page.waitForResponse(r=>r.url().endsWith('/next'))
      await page.keyboard.press('Space')
      const body=await (await response).json()
      expect(body.snapshot.training.currentPhase).toBe(phase)
      if(phase==='open')expect(Object.keys(body.bar).sort()).toEqual(['date','open'])
      await expect(btn).toBeEnabled()
    }
    const before=calls
    await btn.click();await expect(btn).toBeEnabled({timeout:15000})
    await expect(page.locator('.status-message')).toContainText('周收盘')
    expect(calls-before).toBe(1)
    const s=await (await page.request.get(url)).json()
    expect(s.training).toMatchObject({code:null,name:null,currentPhase:'close',random:{hideTime:true,hideStock:true}})
    const trace=await page.evaluate(()=>{const t=(window as any).__weekTrace;t.stop=true;return t})
    expect(trace.count).toBeGreaterThan(4);expect(trace.miss).toBe(0)
    await page.screenshot({path:evidencePath('week-masked.png')})
  }finally{
    const now=(await (await page.request.get('/api/trainings/active')).json()).training
    if(now)await page.request.post(`/api/trainings/${now.id}/abandon`)
    for(const id of ids)await page.request.delete(`/api/formulas/${id}`)
  }
})

test('week requires a synchronized chart after transport loss and never retries the write',async({page})=>{
  test.setTimeout(70000)
  const previous=(await (await page.request.get('/api/trainings/active')).json()).training
  if(previous)await page.request.post(`/api/trainings/${previous.id}/abandon`)
  const create=await page.request.post('/api/trainings',{data:{code:'300857',tier:'1M',start_date:'2026-04-15',initial_cash:1000000}})
  expect(create.status()).toBe(201)
  const id=(await create.json()).training.id
  const url=`/api/trainings/${id}`
  await page.goto('/')
  const button=page.getByRole('button',{name:'推进一周',exact:true})
  await expect(button).toBeEnabled()
  let writes=0
  await page.route('**/next',async route=>{
    writes++
    const result=await route.fetch()
    expect(result.ok()).toBe(true)
    await route.abort('failed')
  })
  await page.route('**/bars?**',route=>route.abort('failed'))
  await button.click()
  await expect(page.locator('.status-message')).toContainText('刷新图表')
  await expect(page.locator('.recording-feedback')).toContainText('录像可能不完整')
  await expect(page.locator('.advance-button')).toBeDisabled()
  await expect(page.locator('.trade-action.buy')).toBeDisabled()
  await page.keyboard.press('Space')
  expect(writes).toBe(1)
  expect((await (await page.request.get(url)).json()).training.currentDate).toBe('2026-04-16')
  await page.unroute('**/bars?**')
  await page.getByRole('button',{name:'刷新图表',exact:true}).click()
  await expect(button).toBeEnabled()
  await expect(page.locator('.trade-action.buy')).toBeEnabled()
  expect(writes).toBe(1)
})

test('focused weekly control honors a remapped Space and never triggers ordinary next',async({page})=>{
  const previous=(await (await page.request.get('/api/trainings/active')).json()).training
  if(previous)await page.request.post(`/api/trainings/${previous.id}/abandon`)
  const original=await (await page.request.get('/api/settings/shortcuts')).json()
  const update=await page.request.put('/api/settings/shortcuts',{data:{shortcuts:{...original.shortcuts,advance:[['KeyQ']],advanceWeek:[['Space']]}}})
  expect(update.ok()).toBe(true)
  try{
    const create=await page.request.post('/api/trainings',{data:{code:'300857',tier:'1M',start_date:'2026-04-15',initial_cash:1000000}})
    expect(create.status()).toBe(201)
    await page.goto('/')
    const button=page.getByRole('button',{name:'推进一周',exact:true})
    await expect(button).toBeEnabled()
    await button.focus()
    const posts=page.waitForRequest(r=>r.url().endsWith('/next'))
    await page.keyboard.press('Space')
    expect((await posts).postDataJSON()).toMatchObject({week:{phase:'close'}})
    await expect(button).toBeEnabled()
  }finally{
    expect((await page.request.put('/api/settings/shortcuts',{data:{shortcuts:original.shortcuts}})).ok()).toBe(true)
  }
})
