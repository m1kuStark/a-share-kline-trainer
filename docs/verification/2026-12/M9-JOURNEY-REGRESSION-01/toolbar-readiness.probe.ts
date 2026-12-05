// Isolated diagnostic for the old 424px failure. No production changes, artificial prices or synthetic pointer events.
import { test, expect, type Page } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runtime } from '../../../../e2e/runtime'

const run = runtime(), panel = (p: Page) => p.locator('.draw-toolbar'), save = (p: Page) => p.locator('.drawing-save-status')
const handle = (p: Page) => panel(p).getByRole('separator', { name: /尺寸/ })
async function semanticallyReady(p: Page) { await expect(p.locator('.training-grid')).not.toHaveAttribute('inert', ''); await expect(handle(p)).toBeVisible() }
async function geometry(p: Page) {
  return panel(p).evaluate(el => {
    const h = el.querySelector('.toolbar-resize-handle')!, r = h.getBoundingClientRect(), box = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x,y);
    return { width: box.width, height: box.height, handleX: x, handleY: y, inert: !!el.closest('[inert]'), hitHandle: !!hit && h.contains(hit), save: el.querySelector('.drawing-save-status')?.textContent, stored: localStorage.getItem('trainer.drawToolbar.size.v1') }
  })
}
async function drag(p: Page, x: number, y: number, endX: number, endY: number, steps = 10) {
  await p.mouse.move(x,y); await p.mouse.down(); await p.mouse.move(endX,endY,{steps}); await p.mouse.up()
}
async function originalHandleDrag(p: Page, x: number, y: number) {
  const h = await handle(p).boundingBox(); expect(h).not.toBeNull(); await drag(p,h!.x+h!.width/2,h!.y+h!.height/2,x,y)
}
async function listen(p: Page) {
  await p.addInitScript(() => {
    const events: unknown[] = []; Object.defineProperty(window,'__m9PointerObservations',{value:events});
    for (const name of ['pointerdown','pointerup']) document.addEventListener(name, e => {
      const p = e as PointerEvent, h = document.querySelector('.toolbar-resize-handle'), g = document.querySelector('.training-grid'), r = h?.getBoundingClientRect();
      events.push({name, time:performance.now(), trusted:p.isTrusted, x:p.clientX,y:p.clientY, inert:g?.hasAttribute('inert'), hitHandle:!!h && e.composedPath().includes(h), targetTag:(e.target as Element)?.tagName, targetClass:(e.target as Element)?.getAttribute?.('class'), handleX:r && r.x+r.width/2, handleY:r && r.y+r.height/2 });
    },true)
  })
}
async function observed(p: Page) { return p.evaluate(() => [...(window as unknown as {__m9PointerObservations: object[]}).__m9PointerObservations]) }
async function seed(p: Page) {
  await listen(p); await p.setViewportSize({width:1440,height:900}); const active = (await (await p.request.get('/api/trainings/active')).json()).training;
  if(active) expect((await p.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true);
  const res = await p.request.post('/api/trainings',{data:{code:'600519',tier:'1Y',start_date:'2025-01-02'}}); expect(res.status()).toBe(201);
  await p.goto('/'); await expect(save(p)).toHaveText('已保存'); await semanticallyReady(p);
  const h = (await p.locator('.drawing-toolbar-heading').boundingBox())!; await drag(p,h.x+6,h.y+h.height/2,h.x+126,h.y+h.height/2-420,8);
  const before = await geometry(p); await originalHandleDrag(p,before.handleX+140,before.handleY+100);
  const grown = await geometry(p); expect(Math.abs(grown.width-before.width-140)).toBeLessThanOrEqual(8); expect(JSON.parse(grown.stored!).width).toBeCloseTo(grown.width,0);return grown
}
async function readyControl(p: Page) {
  await semanticallyReady(p); const ready=await geometry(p); expect(ready.hitHandle).toBe(true); await originalHandleDrag(p,2,2); const after=await geometry(p);
  expect(after.width).toBeGreaterThanOrEqual(240);expect(after.width).toBeLessThanOrEqual(242);expect(after.height).toBeGreaterThanOrEqual(200);expect(after.height).toBeLessThanOrEqual(202);expect(JSON.parse(after.stored!).width).toBeCloseTo(after.width,0);
  return {ready,after,events:await observed(p)}
}
function path(name: string) { return join(run.artifactsDir,name) }
test('unaltered reload: observe hit testing at the real drag without assuming an outcome',async({page})=>{
  test.setTimeout(120_000); const grown=await seed(page); await page.reload(); await expect(save(page)).toHaveText('已保存');
  const saved=await geometry(page); expect(Math.abs(saved.width-grown.width)).toBeLessThanOrEqual(2);await originalHandleDrag(page,2,2);const first=await geometry(page);const events=await observed(page);
  const control=await readyControl(page); await writeFile(path('toolbar-natural.json'),JSON.stringify({runId:run.runId,mode:'unaltered',grown,saved,first,events,control},null,2));
})
test('same real reload: hold then release the recording response and inspect the exact handle target',async({page})=>{
  test.setTimeout(120_000); const grown=await seed(page);let resume!:()=>void, started!:()=>void;const release=new Promise<void>(r=>{resume=r}), entered=new Promise<void>(r=>{started=r});
  await page.route('**/api/trainings/*/recording-context',async route=>{started();await release;await route.continue()});
  let saved, first, events, roleCount=0;
  try { await page.reload(); await entered; await expect(save(page)).toHaveText('已保存'); await expect(page.locator('.training-grid')).toHaveAttribute('inert','');
    saved=await geometry(page); roleCount=await handle(page).count(); expect(Math.abs(saved.width-grown.width)).toBeLessThanOrEqual(2); expect(saved.hitHandle).toBe(false);
    // If ARIA excludes the separator from collection during inert, distinguish that coordinate-only experiment from the old locator path.
    if(roleCount===1) await originalHandleDrag(page,2,2); else await drag(page,saved.handleX,saved.handleY,2,2);
    first=await geometry(page); events=await observed(page);expect(first.width).toBe(saved.width);expect(first.stored).toBe(saved.stored);
    await page.screenshot({path:path('toolbar-held.png')});
  }finally{resume()}
  const control=await readyControl(page); await page.screenshot({path:path('toolbar-ready.png')});
  await writeFile(path('toolbar-held.json'),JSON.stringify({runId:run.runId,mode:'held real recording-context, no invented response',grown,saved,roleCount,heldPath:roleCount===1?'original role locator':'coordinate only; not the original locator',first,events,control},null,2));
})
