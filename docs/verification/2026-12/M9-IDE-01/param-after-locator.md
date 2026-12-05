# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: formula-studio.spec.ts >> 非法参数声明不把可解析的源码报为语法失败
- Location: e2e\formula-studio.spec.ts:192:1

# Error details

```
Error: expect(locator).toHaveText(expected) failed

Locator: getByRole('dialog', { name: '公式管理' }).getByLabel('工作台诊断').locator('div').filter({ has: getByRole('dialog', { name: '公式管理' }).getByText('语法', { exact: true }) }).locator('dd')
Expected: "未判定"
Timeout: 4000ms
Error: element(s) not found

Call log:
  - Expect "toHaveText" getByRole('dialog', { name: '公式管理' }).getByLabel('工作台诊断').locator('div').filter({ has: getByRole('dialog', { name: '公式管理' }).getByText('语法', { exact: true }) }).locator('dd') with timeout 4000ms
  - waiting for getByRole('dialog', { name: '公式管理' }).getByLabel('工作台诊断').locator('div').filter({ has: getByRole('dialog', { name: '公式管理' }).getByText('语法', { exact: true }) }).locator('dd')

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
  - group "图表工具":
    - button "设置均线": MA 设置
    - button "价格尺"
  - checkbox "记录操作" [checked]
  - text: 记录操作
  - status: 正在记录 · 0 次操作
  - button "导出录制"
  - button "切换到浅色主题"
  - text: TDX · 截止 2026-09-16 贵州茅台 · 600519
  - button "公式管理"
  - text: 当前
  - strong: 2025-01-02
  - tablist "K线周期":
    - tab "日K" [selected]
    - tab "周K"
    - tab "月K"
  - group "副图指标开关":
    - button "VOL" [pressed]
    - button "MACD" [pressed]
    - button "KDJ" [pressed]
    - button "多空反转"
  - group
  - button "划线" [pressed]
  - button "日线数据更新：最新交易日待确认，点击重新读取本地日线": 更新
  - button "刷新图表"
  - button "回到最新K线"
  - button "推进下一日"
  - button "提前结算"
  - button "放弃训练"
  - text: 训练就绪
  - group "K线行情": 日K 2025-01-02 周四 开 1524.00 高 1524.49 低 1480.00 收 1488.00 日涨幅 -2.36% 最近已知K线
  - text: 空格 下一日 · [ ] 周期 · Home 最新 · ↑↓ 缩放 · Shift←→ 平移 · Del 删线 可见至 2025-01-02 周四 150 / 840 根
  - group "成交标记"
  - complementary:
    - text: 训练账户 ● 进行中 账户权益
    - strong: ¥1,000,000
    - emphasis: +0.00%
    - text: 可用资金
    - strong: ¥1,000,000
    - text: 持仓市值
    - strong: ¥0
    - text: 持仓（可卖）
    - strong: 0（0）
    - text: 摊薄成本
    - strong: "--"
    - tablist "下单方式":
      - tab "普通下单" [selected]
    - text: 按当日收盘价成交
    - button "10%"
    - button "20%"
    - button "25%"
    - button "30%"
    - button "50%"
    - button "75%"
    - button "100%"
    - spinbutton "自定义%"
    - spinbutton "按股数买卖"
    - text: 留空则按左侧比例
    - textbox "市价成交理由":
      - /placeholder: 成交理由（选填）
    - button "买入"
    - button "卖出"
    - button "折叠画线工具条" [expanded]
    - text: 常用工具
    - button "自定义常用"
    - button "固定工具面板"
    - button "线段"
    - button "射线"
    - button "直线"
    - button "水平直线"
    - button "垂直直线"
    - button "价位线"
    - button "百分比线"
    - button "其他工具 16" [expanded]
    - button "水平线段"
    - button "水平射线"
    - button "垂直线段"
    - button "垂直射线"
    - button "平行直线"
    - button "价格通道线"
    - button "斐波那契线"
    - button "画笔"
    - button "矩形"
    - button "圆圈"
    - button "圆弧"
    - button "箭头线"
    - button "看涨箭头"
    - button "看跌箭头"
    - button "诅咒线"
    - button "文本"
    - button "多选"
    - button "撤销" [disabled]
    - button "重做" [disabled]
    - button "清空"
    - combobox "吸附":
      - option "关闭"
      - option "弱吸附" [selected]
      - option "强吸附"
    - status "已保存"
    - separator "调整工具面板尺寸（拖动调整宽高，双击恢复默认）"
- dialog "公式管理":
  - banner:
    - heading "公式管理" [level=2]
    - button "关闭": ✕
  - region "公式指标":
    - text: 本机公式库
    - heading "训练步工作台" [level=3]
    - paragraph: 在当前行情上试算草稿。只有点保存，才会改变已启用的指标。
    - strong: 公式列表（3）
    - button "新建"
    - list "公式列表":
      - listitem:
        - button "MA_BULL_MAIN 内置 已停用 主图叠加"
      - listitem:
        - button "QINIU_B1_SUB 内置 已停用 副图指标"
      - listitem:
        - button "WEEK_MACD_SUB 内置 已停用 副图指标"
    - text: "01"
    - heading "公式编辑" [level=4]
    - text: 公式名（跨公式引用需纯英文）
    - textbox "公式名称":
      - /placeholder: 如 MY_MA5 或 周线MACD
    - text: 显示位置
    - combobox "显示位置":
      - option "主图叠加"
      - option "副图指标" [selected]
    - text: 公式口径
    - combobox "公式口径":
      - option "训练器原口径（成交量：股）" [selected]
      - option "通达信 A 股 v1（成交量：手）"
    - text: 保留旧公式的成交量、周期码和日期；切换口径后可先预览，再决定是否保存。 说明（可选）
    - textbox "公式说明"
    - text: 公式源码
    - textbox "公式源码":
      - /placeholder: MA5:MA(CLOSE,5);
      - text: 收:CLOSE;
    - group "公式参数 （可选）":
      - text: 公式参数 （可选）
      - paragraph: 缺省值用于挂图；试算值只影响本次预览。
      - button "添加参数"
      - text: 名称
      - textbox "参数名称 1":
        - /placeholder: "N"
        - text: "N"
      - text: 最小值
      - spinbutton "最小值 1": "5"
      - text: 最大值
      - spinbutton "最大值 1": "2"
      - text: 缺省值
      - spinbutton "缺省值 1": "3"
      - text: 试算值
      - spinbutton "试算值 1"
      - button "移除参数 1": 移除
    - button "校验"
    - button "预览"
    - button "保存新公式" [disabled]
    - text: 在图表启用（主图叠加/副图窗格；内置示例默认停用，勾选后渲染）
    - checkbox "在图表启用" [checked]
    - text: 启用 02
    - heading "本步行情" [level=4]
    - text: 日K · 已披露 1040 根
    - paragraph: 基础行情 · 显示最近 120 根
    - img "本步行情图"
    - group "观察柱读数":
      - strong: 第 1040 根 · 2025-01-02
      - slider "观察柱": "119"
      - text: 开 1524.00 高 1524.49 低 1480.00 收 1488.00 量 5002870 股 参考 MACD DIF 0.879 DEA 3.133 MACD -4.509
    - region "工作台诊断":
      - term: 语法
      - definition: 未判定
      - term: 本步数据
      - definition: 待试算
      - term: 图上输出
      - definition: 无草稿层
    - status: ✕ 参数声明：运行错误：参数 N 的最小值不能大于最大值
```

# Test source

```ts
  95  | })
  96  | 
  97  | test('拒绝中间一根错轴的试算，行情不变',async({page})=>{
  98  |   await start(page); const d=await open(page); await d.getByLabel('公式源码').fill('价:CLOSE;')
  99  |   await page.route('**/api/formulas/evaluate',async route=>{const res=await route.fetch(), json=await res.json(); expect(json.ok).toBe(true); json.bars[6].plotTimestamp=json.bars[5].plotTimestamp; await route.fulfill({response:res,json})})
  100 |   await d.getByRole('button',{name:'预览',exact:true}).click(); await expect(d.getByRole('alert')).toContainText('不同轴',{timeout:3500})
  101 |   await expect(d.getByLabel('公式预览',{exact:true})).toHaveCount(0); await expect(d.getByRole('img',{name:'本步行情图'})).toBeVisible()
  102 | })
  103 | 
  104 | test('隐藏时间的工作台只显示观察柱序',async({page})=>{
  105 |   await start(page,true); const bars=await readBars(page), reads:string[]=[], bodies:any[]=[]
  106 |   page.on('request',r=>{const path=new URL(r.url()).pathname; if(/\/(bars|klines|stocks|select-directory)(\/|$)/.test(path)) reads.push(path); if(path==='/api/formulas/evaluate') bodies.push(r.postDataJSON())})
  107 |   const d=await open(page); await expect(d.getByLabel('预览证券代码')).toHaveCount(0,{timeout:3500})
  108 |   await d.getByLabel('公式源码').fill('价:CLOSE;'); await d.getByRole('button',{name:'预览',exact:true}).click(); await expect(d.getByLabel('公式预览',{exact:true})).toContainText('日期已隐藏')
  109 |   const slider=d.getByRole('slider',{name:'观察柱'}); await slider.focus(); await slider.press('Home'); const obs=d.getByLabel('观察柱读数',{exact:true}); await expect(obs).toContainText(`第 ${Math.max(1,bars.length-119)} 根`)
  110 |   expect(await d.innerText()).not.toMatch(/\d{4}-\d{2}-\d{2}|600519|贵州茅台/); expect(await obs.innerText()).not.toContain(bars.at(-1)!.date)
  111 |   await page.screenshot({path:evidencePath('studio-hidden.png'),animations:'disabled'}); expect(reads).toEqual([]); expect(bodies).toHaveLength(1); expect(bodies[0]).toHaveProperty('trainingId'); expect(bodies[0]).not.toHaveProperty('code'); expect(bodies[0]).not.toHaveProperty('bars'); expect(JSON.stringify(bodies[0])).not.toContain('"open":')
  112 | })
  113 | 
  114 | test('深浅主题源码都有可读对比，滚动多行原式不丢行列',async({page})=>{
  115 |   await start(page)
  116 |   for(const dark of [true,false]){
  117 |     await setTheme(page,dark);const d=await open(page),src=d.getByLabel('公式源码',{exact:true})
  118 |     const raw=['{多行中文}',...Array.from({length:80},(_,i)=>`均线${i}:MA(CLOSE,5);`),'末线:CLOSE @;'].join('\n');await src.fill(raw)
  119 |     const contrast=await d.locator('.source-shell').evaluate(el=>{
  120 |       const lum=(rgb:string)=>{const [r,g,b]=rgb.match(/[\d.]+/g)!.slice(0,3).map(n=>Number(n)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b}
  121 |       const bg=lum(getComputedStyle(el).backgroundColor)
  122 |       return ['function','field','number','comment'].map(k=>{const fg=lum(getComputedStyle(el.querySelector('.tok-'+k)!).color);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)})
  123 |     });expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5)
  124 |     await d.getByRole('button',{name:'校验',exact:true}).click();await d.getByRole('button',{name:'定位到第 82 行第 10 列'}).click()
  125 |     await expect(src).toBeFocused();expect(await src.evaluate((e:HTMLTextAreaElement)=>[e.scrollTop>0,e.value.slice(e.selectionStart,e.selectionEnd)])).toEqual([true,'@']);await expect(src).toHaveValue(raw)
  126 |     await d.getByRole('button',{name:'关闭',exact:true}).click()
  127 |   }
  128 | })
  129 | 
  130 | test('存量盲训公开时点为空时不把行情日期印回工作台',async({page})=>{
  131 |   const made=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1Y',start_date:'2025-01-02',initial_cash:100000,blind:true}});expect(made.status()).toBe(201)
  132 |   await page.goto('/');await expect.poll(()=>page.evaluate(()=>(window as any).__trainerChart?.bars()?.length??0)).toBeGreaterThan(0)
  133 |   const d=await open(page);await d.getByLabel('公式源码').fill('收:CLOSE;');await d.getByRole('button',{name:'预览',exact:true}).click()
  134 |   await expect(d.getByLabel('公式预览',{exact:true})).toBeVisible();expect(await d.innerText()).not.toMatch(/\d{4}-\d{2}-\d{2}|600519|贵州茅台/)
  135 | })
  136 | 
  137 | // Opt-in local witness. Do not vendor or log private source; crop evidence to chart/diagnostics only.
  138 | const witnessDir=process.env.M9_STUDIO_WITNESS_DIR
  139 | if(witnessDir) test('本机三份未改原式在工作台给出本步结果或确切缺项',async({page})=>{
  140 |   await start(page);await setTheme(page,false);const d=await open(page),bars=await readBars(page),receipt:Record<string,unknown>[]=[]
  141 |   await d.getByLabel('公式口径',{exact:true}).selectOption('tdx-a-share-v1')
  142 |   for(const [title,hash,missing] of [
  143 |     ['本机公式A','ce148938a683c5299ed92f626f98daf2698c78e32aaad9005d74e3d8494fcc09',null],
  144 |     ['本机公式B','750bd635498cddca105490d398bc2f9ea0895507ab66b535467e2a24289fa139','HYBLOCK'],
  145 |     ['本机公式C','ab744e1dc171e5f388365d2a34aef24f44906a9deb1b06234e42c22f3d239075','FROMOPEN'],
  146 |   ] as const){
  147 |     const bytes=readFileSync(join(witnessDir,title+'.txt'));expect(createHash('sha256').update(bytes).digest('hex')).toBe(hash)
  148 |     await d.getByLabel('公式名称',{exact:true}).fill(title);await d.getByLabel('公式源码',{exact:true}).fill(new TextDecoder('gb18030',{fatal:true}).decode(bytes))
  149 |     await expect(d.getByLabel('公式预览',{exact:true})).toHaveCount(0);await d.getByRole('button',{name:'校验',exact:true}).click();await expect(d.locator('.formula-status')).toContainText('校验通过')
  150 |     const ready=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/formulas/evaluate');await d.getByRole('button',{name:'预览',exact:true}).click();const result=await (await ready).json()
  151 |     expect(result.dataSource).toMatchObject({kind:'training',timeframe:'1D',calculationBars:bars.length});await expect(d.getByRole('img',{name:'本步行情图'})).toBeVisible()
  152 |     const preview=d.getByLabel('公式预览',{exact:true})
  153 |     if(!missing){
  154 |       expect(result.ok).toBe(true);expect(result.outputs.map((o:{name:string})=>o.name)).toEqual(['DIFF','DEA','MACD']);expect(result.bars.map((b:{date:string})=>b.date)).toEqual(bars.slice(-120).map(b=>b.date));await expect(preview).toBeVisible()
  155 |       for(const line of result.outputs) await expect(preview).toContainText(`${line.name}（${line.data.at(-1).toFixed(3)}）`)
  156 |       await preview.screenshot({path:evidencePath('studio-zhixing-chart.png'),animations:'disabled'})
  157 |     }else{
  158 |       expect(result.ok).toBe(false);expect(result.dependencies.firstMissing).toBe(missing);const report=d.getByLabel('公式数据依赖');await expect(report).toContainText('实际首个缺项：'+missing);await expect(preview).toHaveCount(0)
  159 |     }
  160 |     receipt.push({title,sha256:hash,syntax:'通过',ok:result.ok,calculate:bars.length,displayBase:Math.min(bars.length,120),from:bars.at(-120)?.date,to:bars.at(-1)?.date,lines:result.outputs?.map((o:{name:string})=>o.name)??[],drawings:result.drawings?.length??0,firstMissing:result.dependencies?.firstMissing??null})
  161 |   }
  162 |   writeFileSync(evidencePath('studio-witness.json'),JSON.stringify({code:'600519',dialect:'tdx-a-share-v1',nativeComparison:false,receipt},null,2)+'\n')
  163 | })
  164 | 
  165 | test('无快照的存量训练可看已加载量价但不向求值器试算',async({page})=>{
  166 |   const made=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1Y',start_date:'2025-01-02',initial_cash:1_000_000}});expect(made.status()).toBe(201)
  167 |   const {training}=await made.json(), db=new DatabaseSync(runtime().databasePath)
  168 |   try{expect(db.prepare('UPDATE trainings SET snapshot_id=NULL WHERE id=?').run(training.id).changes).toBe(1)}finally{db.close()}
  169 |   const loaded=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/trainings/${training.id}/bars`);await page.goto('/');expect((await(await loaded).json()).training.snapshot).toMatchObject({state:'legacy',creationVerification:'unverifiable'})
  170 |   await expect.poll(()=>page.evaluate(()=>(window as any).__trainerChart?.bars()?.length??0)).toBeGreaterThan(0);const bars=await readBars(page),d=await open(page),bodies:string[]=[]
  171 |   page.on('request',r=>{if(new URL(r.url()).pathname==='/api/formulas/evaluate') bodies.push(r.method())})
  172 |   await d.getByLabel('公式源码').fill('收:CLOSE;'); await d.getByRole('button',{name:'预览',exact:true}).click()
  173 |   await expect(d.getByRole('alert')).toContainText('不可变行情快照',{timeout:4000});await expect(d.getByLabel('公式预览',{exact:true})).toHaveCount(0); await expect(d.getByLabel('观察柱读数')).toContainText(bars.at(-1)!.close.toFixed(2));expect(bodies).toEqual([])
  174 | })
  175 | 
  176 | test('存量盲训没有遮蔽日历时不求值包括辅助式的草稿',async({page})=>{
  177 |   const helper=await page.request.post('/api/formulas',{data:{name:'STUDIO_DATE_HELPER',source:'D:DATE,NODRAW;',placement:'sub',enabled:false}});expect(helper.status()).toBe(201);const id=(await helper.json()).id
  178 |   try{
  179 |     const made=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1Y',start_date:'2025-01-02',initial_cash:100000,blind:true}});expect(made.status()).toBe(201)
  180 |     await page.goto('/');await expect.poll(()=>page.evaluate(()=>(window as any).__trainerChart?.bars()?.length??0)).toBeGreaterThan(0);const d=await open(page),posts:string[]=[]
  181 |     page.on('request',r=>{if(new URL(r.url()).pathname==='/api/formulas/evaluate') posts.push(r.method())})
  182 |     for(const dialect of ['trainer-legacy','tdx-a-share-v1']){
  183 |       await d.getByLabel('公式口径',{exact:true}).selectOption(dialect)
  184 |       for(const source of ['日历:DATE,NODRAW;','中:=TIMESTAMP; 日历:中;','日历:"STUDIO_DATE_HELPER.D";']){
  185 |         await d.getByLabel('公式源码').fill(source);await d.getByRole('button',{name:'校验',exact:true}).click();await expect(d.locator('.formula-status')).toContainText('校验通过');await d.getByRole('button',{name:'预览',exact:true}).click()
  186 |         await expect(d.getByRole('alert')).toContainText('遮蔽日历',{timeout:4000});await expect(d.getByLabel('公式预览',{exact:true})).toHaveCount(0);expect(await d.innerText()).not.toMatch(/20250102\.000|1250102\.000|2025-01-02/)
  187 |       }
  188 |     }expect(posts).toEqual([]);await expect(d.getByRole('img',{name:'本步行情图'})).toBeVisible()
  189 |   }finally{expect((await page.request.delete('/api/formulas/'+id)).status()).toBe(204)}
  190 | })
  191 | 
  192 | test('非法参数声明不把可解析的源码报为语法失败',async({page})=>{
  193 |   await start(page);const d=await open(page), diag=d.getByLabel('工作台诊断'),source=d.getByLabel('公式源码');await source.fill('收:CLOSE;');await d.getByRole('button',{name:'校验',exact:true}).click();await expect(d.locator('.formula-status')).toContainText('校验通过')
  194 |   await d.getByRole('button',{name:'添加参数',exact:true}).click();await d.getByLabel('参数名称 1').fill('N');await d.getByLabel('最小值 1').fill('5');await d.getByLabel('最大值 1').fill('2');await d.getByLabel('缺省值 1').fill('3'); await d.getByRole('button',{name:'校验',exact:true}).click()
> 195 |   await expect(d.locator('.formula-status')).toContainText('最小值不能大于最大值');await expect(diag.locator('div').filter({has:d.getByText('语法',{exact:true})}).locator('dd')).toHaveText('未判定',{timeout:4000});await expect(d.locator('.formula-status')).toContainText('参数声明');await expect(d.getByRole('button',{name:/定位到第/})).toHaveCount(0)
      |                                                                                                                                                                       ^ Error: expect(locator).toHaveText(expected) failed
  196 |   await d.getByLabel('最大值 1').fill('8');await d.getByLabel('缺省值 1').fill('6');await d.getByRole('button',{name:'预览',exact:true}).click();await expect(diag).toContainText('已通过');await expect(d.getByLabel('公式预览',{exact:true})).toBeVisible()
  197 | })
  198 | 
```