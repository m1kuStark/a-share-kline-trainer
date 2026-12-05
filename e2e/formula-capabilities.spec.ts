import { test, expect } from '@playwright/test'
import { evidencePath } from './runtime'
test('DATA-EDGE editor shows helper dependencies and clears stale observations',async({page})=>{
  test.setTimeout(140000)
  const active=(await (await page.request.get('/api/trainings/active')).json()).training
  if(active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).status()).toBe(200)
  const name='M9_DEP_CLOCK';const made=await page.request.post('/api/formulas',{data:{name,source:'X:FROMOPEN;',placement:'sub',enabled:false,dialect:'tdx-a-share-v1'}});expect(made.status(),await made.text()).toBe(201)
  const start=await page.request.post('/api/trainings',{data:{code:'600519',tier:'1M',start_date:'2025-01-02',initial_cash:1000000,clock_mode:'close_only'}});expect(start.status(),await start.text()).toBe(201)
  const started=(await start.json()).training;page.setDefaultTimeout(15000)
  try {
    await page.setViewportSize({width:1440,height:900}); await page.goto('/'); await expect(page.getByRole('button',{name:'刷新图表',exact:true})).toBeEnabled({timeout:60000});
    const theme=page.locator('.theme-toggle');if(await theme.getAttribute('aria-label')==='切换到浅色主题')await theme.click()
    await page.getByRole('button',{name:'公式管理',exact:true}).click();const d=page.getByRole('dialog'), btn=(name:string)=>d.getByRole('button',{name,exact:true}), src=d.getByLabel('公式源码',{exact:true}), report=d.getByRole('region',{name:'公式数据依赖'});
    await btn('新建').click();await d.getByLabel('公式口径').selectOption('tdx-a-share-v1'); await src.fill(`T:"${name}.X#DAY"; F:FINANCE(41);`);await btn('校验').click();await expect(d.locator('.formula-status')).toContainText('校验通过');await expect(report).toHaveCount(0)
    await btn('预览').click();await expect(report).toBeVisible();await expect(report).toContainText('实际首个缺项：FROMOPEN');await expect(report).toContainText('FINANCE(41)');await expect(report).toContainText('盘中');await report.scrollIntoViewIfNeeded();await page.screenshot({path:evidencePath('dep-light.png')});
    await src.fill('P:EMA(C,3);');await expect(report).toHaveCount(0);await btn('预览').click();await expect(d.getByLabel('公式预览',{exact:true})).toBeVisible();await expect(d.getByRole('alert')).toHaveCount(0)
    await btn('关闭').click();await theme.click();await expect(theme).toHaveAttribute('aria-label','切换到浅色主题');await page.getByRole('button',{name:'公式管理',exact:true}).click();await btn('新建').click();await page.setViewportSize({width:1024,height:768});await src.fill(`T:"${name}.X#DAY"; F:FINANCE(41);`); await btn('预览').click();await expect(report).toContainText('实际首个缺项：FROMOPEN');await report.scrollIntoViewIfNeeded();await expect(report).toBeInViewport();expect(await report.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);await page.screenshot({path:evidencePath('dep-dark-compact.png')})
  } finally {await page.request.post(`/api/trainings/${started.id}/abandon`);const item=(await(await page.request.get('/api/formulas')).json()).formulas.find((f:{name:string})=>f.name===name);if(item)await page.request.delete(`/api/formulas/${item.id}`)}
})
