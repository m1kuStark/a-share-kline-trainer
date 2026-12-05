# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: formula-dialect.spec.ts >> DIA-PROVENANCE incomplete random disclosure refuses the month while random stock still plots it
- Location: e2e\formula-dialect.spec.ts:139:1

# Error details

```
Test timeout of 30000ms exceeded.
```

```
Error: expect(locator).toBeVisible() failed

Locator: getByRole('button', { name: '关闭回放' })
Expected: visible
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByRole('button', { name: '关闭回放' }) with timeout 15000ms
  - waiting for getByRole('button', { name: '关闭回放' })
  - Test timeout of 30000ms exceeded.

```

```yaml
- complementary "主导航":
  - text: K
  - navigation:
    - button "训练"
    - button "历史排行": 排行
    - button "历史训练": 历史
    - button "训练录像": 录像
  - button "保存并退出训练器": 退出
  - button "训练默认设置": 设置
- main:
  - text: A股 K线训练器
  - button "切换到浅色主题"
  - text: TDX · 截止 2026-09-16
  - region "训练录像库":
    - heading "训练录像" [level=1]
    - paragraph: 本机训练录像与导入的分享录像分开保存，互不覆盖。
    - button "返回训练"
    - text: 导入分享的录像
    - button "导入录制" [disabled]
    - button "全部导出" [disabled]
    - status: 正在处理录像…
    - navigation "收藏目录":
      - text: 目录
      - button "全部 (1)" [pressed]
      - button "收藏 (0)"
      - button "新建目录"
    - region "本机训练录像 (0)":
      - heading "本机训练录像 (0)" [level=2]
      - button "批量选择" [disabled]
      - button "清空本机录像" [disabled]
      - status:
        - strong: 还没有保存的本机训练录像
        - text: 训练时开启「记录操作」，结束后选择保留，即可在这里回放。
    - region "导入的分享录像 (1)":
      - heading "导入的分享录像 (1)" [level=2]
      - button "批量选择"
      - button "清空导入录像" [disabled]
      - list:
        - listitem:
          - button "加入收藏" [disabled]
          - button "disclosure.gz 10 个事件 · 1/5/2026, 9:00:00 AM · 查看回放 →":
            - strong: disclosure.gz
            - text: 10 个事件 · 1/5/2026, 9:00:00 AM · 查看回放 →
          - button "加入目录" [disabled]
          - button "删除录像" [disabled]
```

# Test source

```ts
  5   | import { validateCompactRecording } from '../web/src/recording/compactValidation'
  6   | import { evidencePath } from './runtime'
  7   | 
  8   | const name = '周柱方言对照'
  9   | const legacy = 'trainer-legacy', tdx = 'tdx-a-share-v1'
  10  | const src = '量:VOL,VOLSTICK; 周期码:PERIOD,NODRAW; 日期码:DATE,NODRAW;'
  11  | 
  12  | async function clean(page: Page) {
  13  |   const active = (await (await page.request.get('/api/trainings/active')).json()).training
  14  |   if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  15  |   for (const f of (await (await page.request.get('/api/formulas')).json()).formulas) {
  16  |     if (f.name === name) expect((await page.request.delete('/api/formulas/'+f.id)).status()).toBe(204)
  17  |   }
  18  | }
  19  | test.beforeEach(({ page }) => clean(page))
  20  | test.afterEach(({ page }) => clean(page))
  21  | 
  22  | test('DIA-EDGE editor previews saves reopens and plots the selected units', async ({ page }) => {
  23  |   test.setTimeout(90000)
  24  |   const started = await page.request.post('/api/trainings', { data: {
  25  |     code: '600519', tier: '1M', start_date: '2026-09-02', initial_cash: 1000000, clock_mode: 'close_only',
  26  |   } })
  27  |   expect(started.status(), await started.text()).toBe(201)
  28  |   await page.setViewportSize({ width: 1440, height: 940 }); await page.goto('/')
  29  |   await expect(page.getByRole('button', { name: '刷新图表', exact: true })).toBeEnabled({ timeout: 60000 })
  30  |   const toolbox = page.locator('.draw-toolbar-toggle'), theme = page.locator('.theme-toggle')
  31  |   if (await toolbox.getAttribute('aria-pressed') === 'true') await toolbox.click()
  32  |   if (await theme.getAttribute('aria-label') === '切换到浅色主题') await theme.click()
  33  |   await expect(theme).toHaveAttribute('aria-label', '切换到深色主题')
  34  |   const weekly = page.getByRole('tab', { name: '周K', exact: true })
  35  |   await weekly.click()
  36  |   const visibleVolume = () => page.evaluate(() => (window as any).__trainerChart?.bars().at(-1)?.volume)
  37  |   await expect.poll(visibleVolume).toBe(7622006)
  38  | 
  39  |   const manage = page.getByRole('button', { name: '公式管理', exact: true }), editor = page.getByRole('dialog')
  40  |   const button = (label: string) => editor.getByRole('button', { name: label, exact: true })
  41  |   const dialect = editor.getByLabel('公式口径', { exact: true }), resultPanel = editor.getByLabel('公式预览', { exact: true })
  42  |   await manage.click(); await button('新建').click()
  43  |   await editor.getByLabel('公式名称').fill(name); await editor.getByLabel('公式源码').fill(src)
  44  |   await expect(dialect).toHaveValue(legacy)
  45  |   async function preview(volume: number, period: number, date: number) {
  46  |     const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas/evaluate')
  47  |     await button('预览').click(); const result = await (await response).json()
  48  |     expect(result.ok).toBe(true)
  49  |     expect(result.outputs.map((o: { data:number[] }) => o.data.at(-1))).toEqual([volume,period,date])
  50  |     await expect(resultPanel).toContainText(`量（${volume.toFixed(3)}）`)
  51  |   }
  52  |   await preview(7622006,102,20260831); await dialect.selectOption(tdx)
  53  |   await expect(resultPanel).toHaveCount(0); await preview(76220.06,6,1260902)
  54  |   await dialect.scrollIntoViewIfNeeded(); await page.screenshot({ path:evidencePath('dialect-editor-light.png'), animations:'disabled' })
  55  |   await resultPanel.scrollIntoViewIfNeeded(); await page.screenshot({ path:evidencePath('dialect-week-preview.png'), animations:'disabled' })
  56  |   await button('保存新公式').click(); await expect(editor.locator('.settings-saved')).toContainText('已保存')
  57  |   const item = editor.getByRole('button', { name:new RegExp(name) }), id = await item.getAttribute('data-formula-id'); expect(id).toBeTruthy()
  58  |   await button('关闭').click()
  59  |   const edge = (index:number) => page.evaluate(key => (window as any).__trainerChart?.formulaEdges(key)?.last,`FORMULA_${id}_${index}`)
  60  |   await expect.poll(() => edge(0)).toBe(76220.06); await expect.poll(() => edge(1)).toBe(6); await expect.poll(() => edge(2)).toBe(1260902)
  61  |   expect(await page.evaluate(() => (window as any).__trainerChart.indicatorPanes())).toEqual(expect.arrayContaining(['VOL','MACD']))
  62  |   await theme.click(); await expect(theme).toHaveAttribute('aria-label','切换到浅色主题')
  63  |   await page.screenshot({ path:evidencePath('dialect-week-chart.png'), animations:'disabled' })
  64  | 
  65  |   await page.reload(); await manage.click(); await item.click(); await expect(dialect).toHaveValue(tdx)
  66  |   await page.setViewportSize({ width:1024,height:768 }); await dialect.scrollIntoViewIfNeeded(); await expect(dialect).toBeInViewport()
  67  |   await page.screenshot({ path:evidencePath('dialect-editor-compact.png'), animations:'disabled' })
  68  |   // Saving only the dialect must also invalidate the live chart computation.
  69  |   await dialect.selectOption(legacy); await button('保存修改').click(); await expect(editor.locator('.settings-saved')).toContainText('已保存修改'); await button('关闭').click()
  70  |   await weekly.click(); await expect.poll(visibleVolume).toBe(7622006); await expect.poll(() => edge(0)).toBe(7622006)
  71  | })
  72  | 
  73  | // Import through the production decoder and warm the page-local library through Settings.
  74  | async function openDialectRecording(page:Page, hiddenTime:boolean, variant?: "chart-only" | "empty" | "stock") {
  75  |   const result=await page.request.post('/api/formulas',{data:{name,dialect:tdx,source:'日:DATE; 量:VOL;',placement:'sub',enabled:true}})
  76  |   expect(result.status()).toBe(201); const { id }=await result.json()
  77  |   await page.goto('/'); await page.getByRole('button',{name:'训练默认设置'}).click()
  78  |   const settings=page.getByRole('dialog',{name:'训练默认设置'}); await settings.getByRole('button',{name:'公式指标'}).click()
  79  |   await expect(settings.getByLabel('公式列表')).toContainText(name); await settings.getByRole('button',{name:'关闭',exact:true}).click()
  80  |   await page.getByRole('button',{name:'训练录像',exact:true}).click()
  81  |   const file=replayFactsFixture(), first=file.checkpoints[0]!.training!.training, last=file.checkpoints[1]!.training!.training
  82  |   if(hiddenTime) first.random={dimension:'random_time',hideTime:true,hideStock:false,remainingBars:10}
  83  |   else {first.blind=true;first.currentDate=null;first.code=null;first.name=null}
  84  |   last.status='abandoned';last.settleDate=last.currentDate
  85  |   if (variant==='chart-only') {
  86  |     Object.assign(first,{blind:false, code:'600000', name:'回放样本', clockMode:'close_only', currentPhase:'close', currentDate:'2026-01-02',startDate:'2026-01-02',currentClose:10})
  87  |     file.checkpoints[0]!.training!.trades=[]
  88  |     file.checkpoints[0]!.chart!.bars=file.checkpoints[0]!.chart!.bars.filter(bar=>bar.date<='2026-01-02')
  89  |     file.checkpoints[1]!.training=null // Jan 5 chart is new; Jan 2 metadata is only carried over
  90  |   }
  91  |   if (variant==='stock') first.random={dimension:'random_stock',hideTime:false,hideStock:true,remainingBars:10}
  92  |   const compact=compactRecording(file)
  93  |   if(hiddenTime) {
  94  |     compact.schemaVersion=3
  95  |     for (const entry of compact.resources.trainingMeta) {
  96  |       const meta=entry.value
  97  |       if(variant==='empty' && meta.status==='running') Reflect.set(meta,'random',{}) // valid old file, incomplete optional field
  98  |       meta.tier='RANGE';meta.range={version:1,mode:'random',requestedStart:meta.startDate,requestedEnd:null,
  99  |         startDate:meta.startDate,endDate:meta.plannedEnd,barCount:22,sourceFingerprint:'synthetic-disclosure-fixture',notes:[]}
  100 |     }
  101 |   }
  102 |   validateCompactRecording(compact)
  103 |   const api:string[]=[]; page.on('request', r=>{if(new URL(r.url()).pathname.startsWith('/api/formulas')) api.push(r.url())})
  104 |   await page.getByLabel('导入录制',{exact:true}).setInputFiles({name:'disclosure.gz',mimeType:'application/gzip',buffer:gzipSync(JSON.stringify(compact))})
> 105 |   await expect(page.getByRole('button',{name:'关闭回放'})).toBeVisible()
      |                                                        ^ Error: expect(locator).toBeVisible() failed
  106 |   return {api, edge:(i:number)=>page.evaluate(key=>(window as any).__trainerChart?.formulaEdges(key)?.last ?? null,`FORMULA_${id}_${i}`),
  107 |     badge:page.getByText('辅助公式（非录像）',{exact:true}), period:(tab:string)=>page.getByRole('tab',{name:tab,exact:true}).click()}
  108 | }
  109 | 
  110 | test('DIA-REPLAY running blind recordings use only their labels, even after visiting a revealed step', async ({page}) => {
  111 |   const p=await openDialectRecording(page,false)
  112 |   await p.period('周K'); await expect.poll(()=>p.edge(0)).toBe(1251229); await expect(p.badge).toHaveAttribute('title',/已披露的周标签/)
  113 |   await p.period('月K'); await expect.poll(()=>p.edge(0)).toBe(1260101); await expect(p.badge).toHaveAttribute('title',/已披露的月标签/)
  114 |   await page.locator('.replay-head h2').click(); await page.keyboard.press('PageDown')
  115 |   await expect.poll(()=>p.edge(0)).toBe(1260105); await expect(p.badge).not.toHaveAttribute('title',/标签/)
  116 |   await page.keyboard.press('PageUp'); await expect.poll(()=>p.edge(0)).toBe(1260101)
  117 |   expect(p.api).toEqual([])
  118 | })
  119 | 
  120 | test('DIA-REPLAY hidden-time v3 recordings refuse monthly formulas but retain native bars', async ({page}) => {
  121 |   const p=await openDialectRecording(page,true)
  122 |   await p.period('月K'); await expect.poll(()=>p.edge(0)).toBeNull(); await expect.poll(()=>p.edge(1)).toBeNull()
  123 |   await expect(page.getByText(/隐藏时间的训练中月线公式暂不可用/)).toBeVisible(); await expect(page.locator('.replay-chart .chart-host')).toBeVisible()
  124 |   await p.period('周K'); await expect.poll(()=>p.edge(0)).toBe(1251229); await expect(p.badge).toHaveAttribute('title',/已披露的周标签/)
  125 |   expect(p.api).toEqual([])
  126 | })
  127 | 
  128 | 
  129 | test('DIA-PROVENANCE a chart-only checkpoint cannot borrow a formerly public monthly calendar', async ({page}) => {
  130 |   const p=await openDialectRecording(page,false,'chart-only'); await p.period('月K'); await expect.poll(()=>p.edge(0)).toBe(1260102)
  131 |   await page.locator('.replay-head h2').click(); await page.keyboard.press('PageDown')
  132 |   await expect.poll(()=>p.edge(0)).toBeNull(); await expect.poll(()=>p.edge(1)).toBeNull()
  133 |   await expect(page.getByText(/未记录该步的时间披露状态/)).toBeVisible()
  134 |   await p.period('周K'); await expect.poll(()=>p.edge(0)).toBeNull()
  135 |   // Formula failure is atomic, but the recorded candles remain available.
  136 |   await expect(page.locator('.replay-chart .chart-host')).toBeVisible(); expect(p.api).toEqual([])
  137 | })
  138 | 
  139 | test('DIA-PROVENANCE incomplete random disclosure refuses the month while random stock still plots it', async ({page}) => {
  140 |   const exposed=await openDialectRecording(page,true,'stock');await exposed.period('月K'); await expect.poll(()=>exposed.edge(0)).toBe(1260103)
  141 |   expect(exposed.api).toEqual([]); await page.getByRole('button',{name:'关闭回放'}).click(); await clean(page)
  142 |   const unknown=await openDialectRecording(page,true,'empty');await unknown.period('月K')
  143 |   await expect.poll(()=>unknown.edge(0)).toBeNull(); await expect.poll(()=>unknown.edge(1)).toBeNull()
  144 |   await expect(page.getByText(/未记录该步的时间披露状态/)).toBeVisible(); await unknown.period('周K'); await expect.poll(()=>unknown.edge(0)).toBeNull(); expect(unknown.api).toEqual([])
  145 | })
  146 | 
```