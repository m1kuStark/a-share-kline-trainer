import { expect, test as base, type Page } from '@playwright/test'
import { burstPlan } from '../web/src/klinePop'
import { evidencePath } from './runtime'
import { settleThroughConfirmation } from './training-flow'
import { readRecordingArtifact } from './recording-file'

const test = base.extend<{ clockMode: 'close_only' | 'open_close' }>({ clockMode: ['close_only', { option: true }] })
test.use({ reducedMotion: 'reduce' }) // 只有应用开关决定是否播放。
const ghost = '.kline-pop-ghost', mask = '.kline-pop-mask', fx = '.kline-pop-fx', scale = [.18, 1.16, .94, 1.06, .98, 1]
const symbol = { code: '600519', name: '贵州茅台' }
const errors = new WeakMap<Page, string[]>()
interface Trace { seen: number; peak: number; gone: number; addedAt: number; removedAt: number; mountTick: number; startTick: number | null; running: boolean; paired: boolean; freeze: number | null; feedFrame: number; mountedFrame: number; keyframes: number[] }
type Quote = { date: string; open: number; high: number; low: number; close: number }
type ProbeWindow = Window & { popTrace: Trace; __trainerChart: {
  bars(): (Quote & { timestamp: number })[]; capture(): { bars: Quote[]; drawings: unknown[] }; pointToPixel(t: number, v: number): { x: number; y: number }
} }
const trace = (page: Page) => page.evaluate(() => (window as ProbeWindow).popTrace)
const holdNext = (page: Page, ms = 240) => page.evaluate(time => { (window as ProbeWindow).popTrace.freeze = time }, ms)
const lastDate = (page: Page) => page.evaluate(() => (window as ProbeWindow).__trainerChart?.bars()?.at(-1)?.date)
async function twoFrames(page: Page) { await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))) }
async function advance(page: Page, date: string) {
  await page.locator('.chart-host').first().press('Space')
  await expect.poll(() => lastDate(page)).toBe(date)
  await expect(page.locator('.loading-dot')).not.toBeVisible()
}
async function noLayers(page: Page) { await expect(page.locator(`${mask}, ${ghost}, ${fx}, .kline-pop-drop, .kline-pop-mist, .kline-pop-head, .kline-pop-wick`)).toHaveCount(0, { timeout: 1200 }) }

test.beforeEach(async ({ page, clockMode }) => {
  const list: string[] = []; errors.set(page, list); page.on('pageerror', e => list.push(e.message))
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) expect((await page.request.post(`/api/trainings/${active.id}/abandon`)).ok()).toBe(true)
  const created = await page.request.post('/api/trainings', { data: { code: '600519', tier: '1Y', clock_mode: clockMode, start_date: '2025-01-02', initial_cash: 100_000_000 } })
  expect(created.status()).toBe(201)
  // 首屏前安装见证，负例检查整个动作而非某一瞬间。暂停只用于定格和可控竞争，不计入自然耗时。
  await page.addInitScript(() => {
    const state: Trace = { seen: 0, peak: 0, gone: 0, addedAt: 0, removedAt: 0, mountTick: 0, startTick: null, running: false, paired: false, freeze: null, feedFrame: 0, mountedFrame: 0, keyframes: [] }
    ;(window as ProbeWindow).popTrace = state
    const mounted = new Set<Element>()
    new MutationObserver(() => {
      const nodes = document.querySelectorAll('.kline-pop-ghost'), el = nodes[nodes.length - 1] ?? null
      state.peak = Math.max(state.peak, nodes.length)
      for (const old of mounted) if (!old.isConnected) {
        state.gone++; state.removedAt = performance.now(); mounted.delete(old)
      }
      if (!el || mounted.has(el)) return
      mounted.add(el)
      state.seen++; state.addedAt = performance.now()
      const animation = el.getAnimations()[0] ?? el.querySelector('.kline-pop-body')?.getAnimations()[0], cover = el.parentElement?.querySelector('.kline-pop-mask')
      state.mountTick = Number(document.timeline.currentTime); state.startTick = null
      if (animation && state.freeze === null) void animation.ready.then(a => { state.startTick = Number(a.startTime) }, () => {})
      state.mountedFrame = state.feedFrame
      state.keyframes = animation?.effect instanceof KeyframeEffect ? animation.effect.getKeyframes().map(k => new DOMMatrixReadOnly(String(k.transform)).a) : []
      state.running = animation?.playState === 'running'
      state.paired = !!cover && [el, cover].every(e => e.getAttribute('aria-hidden') === 'true' && getComputedStyle(e).pointerEvents === 'none')
      if (state.freeze !== null) {
        const fx = el.nextElementSibling?.matches('.kline-pop-fx') ? el.nextElementSibling : null
        for (const a of [...el.getAnimations({ subtree: true }), ...(fx?.getAnimations({ subtree: true }) ?? [])]) {
          a.pause(); a.currentTime = state.freeze
        }
        state.freeze = null
      }
    }).observe(document, { subtree: true, childList: true })
  })
  await page.goto('/')
  await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-02')
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存')
  await expect(page.getByRole('status').filter({ hasText: '正在记录' })).toBeVisible() // 录制准备期间热键尚未启用。
  await expect.poll(() => lastDate(page)).toBe(clockMode === 'open_close' ? '2024-12-31' : '2025-01-02')
  await expect(page.locator('.loading-dot')).not.toBeVisible()
})
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]) })

test('首次进入已加载行情，无 ghost 或遮罩', async ({ page }) => {
  await twoFrames(page); await noLayers(page)
  expect((await trace(page)).seen).toBe(0)
})

test('空格只弹一根：五帧起落后归位，独立水滴与真柱对齐', async ({ page }) => {
  // 与首个能读到新末柱的 rAF 同一时钟；不把 HTTP 延迟当布局耗时。
  await page.evaluate(() => {
    const probe = (window as ProbeWindow).popTrace
    const sample = () => {
      const w = window as ProbeWindow
      if (w.__trainerChart.bars().at(-1)?.date === '2025-01-03') probe.feedFrame++
      if (document.querySelector('.kline-pop-ghost')) { performance.mark(`pop-visible-feed-frame-${probe.feedFrame}`); return }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
  await advance(page, '2025-01-03')
  await expect.poll(async () => (await trace(page)).seen, { timeout: 2400 }).toBe(1)
  await noLayers(page)
  const natural = await trace(page), lifetime = natural.removedAt - natural.addedAt
  expect(natural).toMatchObject({ seen: 1, peak: 1, gone: 1, running: true, paired: true })
  expect(natural.keyframes).toHaveLength(scale.length)
  natural.keyframes.forEach((s, i) => expect(s).toBeCloseTo(scale[i]!, 6)) // Edge 的 DOMMatrix 缩放值以 float32 返回。
  console.log('KLINE_POP_CLOCK', JSON.stringify({ mount: natural.addedAt, mountTick: natural.mountTick, startTick: natural.startTick, removal: natural.removedAt, naturalMs: lifetime }))
  expect(natural.startTick, '同一文档帧启动，不把等待提交合成的时间加到 460ms 上').toBeCloseTo(natural.mountTick, 4)
  expect(lifetime).toBeGreaterThan(400); expect(lifetime).toBeLessThanOrEqual(500)
  const firstFrame = await page.evaluate(() => performance.getEntriesByType('mark').find(m => m.name.startsWith('pop-visible-feed-frame-'))?.name)
  expect(firstFrame).toBeTruthy()

  if (await page.locator('body').evaluate(el => el.classList.contains('dark'))) await page.locator('.theme-toggle').click()
  await holdNext(page); await advance(page, '2025-01-06')
  await expect(page.locator(mask)).toBeVisible(); await expect(page.locator(ghost)).toBeVisible()
  const measured = await page.locator(`${ghost}[data-mode="q"]`).evaluate(el => {
    const animation = el.getAnimations()[0]!, duration = Number(animation.effect!.getComputedTiming().duration)
    const scales = [0, .30, .52, .70, .86, 1].map(fraction => { animation.currentTime = duration * fraction; return new DOMMatrixReadOnly(getComputedStyle(el).transform).a })
    const pane = el.parentElement!, origin = pane.getBoundingClientRect(), cover = pane.querySelector('.kline-pop-mask')!.getBoundingClientRect()
    const body = el.querySelector('.kline-pop-body')!, box = body.getBoundingClientRect()
    const chart = (window as ProbeWindow).__trainerChart, bars = chart.bars(), bar = bars.at(-1)!, project = (v: number) => chart.pointToPixel(bar.timestamp, v)
    const { x } = project(bar.open), ys = [bar.open, bar.close, bar.high, bar.low].map(v => project(v).y)
    // 直接扫库的底层 candle canvas（不是 ghost），独立核实格宽；至少一行边界内外像素都匹配。
    const ctx = pane.querySelector('canvas')!.getContext('2d')!, swatch = document.createElement('canvas').getContext('2d')!
    swatch.fillStyle = getComputedStyle(body).borderTopColor; swatch.fillRect(0, 0, 1, 1)
    const rgb = swatch.getImageData(0, 0, 1, 1).data, left = Math.round(cover.x - origin.x), width = Math.round(cover.width)
    const pixel = (px: number, py: number) => ctx.getImageData(px, py, 1, 1).data.slice(0, 3).every((c, i) => c === rgb[i])
    const top = Math.min(ys[0]!, ys[1]!), h = Math.max(1, Math.abs(ys[0]! - ys[1]!))
    const matched = Array.from({ length: h }, (_, i) => top + i).some(y => pixel(left, y) && pixel(left + width - 1, y) && !pixel(left - 1, y) && !pixel(left + width, y))
    const fx = el.nextElementSibling!
    const independent = fx.matches('.kline-pop-fx') && getComputedStyle(fx).pointerEvents === 'none'
      && el.previousElementSibling?.matches('.kline-pop-mask') && fx.getBoundingClientRect().x === cover.x
    const measureRing = (selector: string) => Array.from(fx.querySelectorAll(selector), drop => {
      const a = drop.getAnimations()[0]!, timing = a.effect!.getComputedTiming(), delay = Number(timing.delay)
      a.currentTime = delay - 1; const before = Number(getComputedStyle(drop).opacity)
      a.currentTime = delay; const start = drop.getBoundingClientRect(), opacity = Number(getComputedStyle(drop).opacity)
      const startScale = new DOMMatrixReadOnly(getComputedStyle(drop).transform).a, center = [start.x + start.width / 2 - box.x, start.y + start.height / 2 - box.y]
      animation.currentTime = duration * .30; const atPeak = drop.getBoundingClientRect()
      const stable = atPeak.x === start.x && atPeak.y === start.y && atPeak.width === start.width
      animation.currentTime = duration; a.currentTime = timing.endTime
      const end = new DOMMatrixReadOnly(getComputedStyle(drop).transform)
      const style = getComputedStyle(drop)
      return { delay, duration: timing.duration, before, opacity, startScale, center, stable, after: Number(style.opacity), dx: end.e, dy: end.f, endScale: end.a,
        size: [parseFloat(style.width), parseFloat(style.height)], color: style.backgroundColor, passive: style.pointerEvents === 'none' && drop.parentElement === fx }
    })
    const wicks = Array.from(el.querySelectorAll('.kline-pop-wick'), line => {
      const rect = line.getBoundingClientRect()
      return { color: getComputedStyle(line).backgroundColor, box: [rect.x - origin.x, rect.y - origin.y, rect.width, rect.height] }
    })
    const drops = measureRing('.kline-pop-drop'), mist = measureRing('.kline-pop-mist')
    for (const a of [animation, ...fx.getAnimations({ subtree: true })]) a.currentTime = duration * .4
    return { duration, scales, matched, independent, drops, mist, bar: { open: bar.open, close: bar.close, date: bar.date }, prevClose: bars.at(-2)!.close,
      border: getComputedStyle(body).borderTopColor, wicks, origin: [origin.x, origin.y], body: [box.x - origin.x, box.y - origin.y, box.width, box.height], cover: [left, cover.y - origin.y, width, cover.height], x, ys }
  })
  expect(measured.scales).toEqual(scale); expect(measured.duration).toBe(460); expect(measured.duration).toBeLessThanOrEqual(500)
  expect(measured.independent).toBe(true)
  expect(measured.wicks).toHaveLength(2)
  const plan = burstPlan({ ...symbol, bar: measured.bar, prevClose: measured.prevClose, date: measured.bar.date })
  const halfW = measured.body[2]! / 2, halfH = measured.body[3]! / 2
  for (const [actual, planned, startScale, endScale] of [[measured.drops, plan.drops, .9, .3], [measured.mist, plan.mist, 1, .2]] as const) {
    expect(actual).toHaveLength(planned.length)
    actual.forEach((p, i) => {
      const { angle, distance, size, delay, duration } = planned[i]!, rad = angle * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad)
      expect(p).toMatchObject({ delay, duration, before: 0, opacity: 1, after: 0, stable: true, passive: true })
      if (actual === measured.drops) expect(p.color).toBe(measured.border)
      else expect(measured.wicks.map(wick => wick.color)).toEqual([p.color, p.color])
      for (const side of p.size) expect(Math.abs(side - size)).toBeLessThanOrEqual(1 / 64) // Edge 布局按 1/64 CSS px 量化。
      const edge = Math.min(halfW / Math.abs(cos), halfH / Math.abs(sin))
      expect(p.center[0]! - halfW).toBeCloseTo(edge * cos, 1); expect(p.center[1]! - halfH).toBeCloseTo(edge * sin, 1)
      expect(p.startScale).toBeCloseTo(startScale, 5); expect(p.endScale).toBeCloseTo(endScale, 5)
      expect(p.dx).toBeCloseTo(distance * cos, 3); expect(p.dy).toBeCloseTo(distance * sin, 3)
    })
  }
  const [open, close, high, low] = measured.ys as [number, number, number, number]
  const width = measured.cover[2]!, left = measured.x - Math.floor(width / 2)
  expect(measured.body).toEqual([left, Math.min(open, close), width, Math.max(1, Math.abs(open - close))])
  expect(measured.cover).toEqual([left, high, width, Math.max(low - high, measured.body[1]! + measured.body[3]! - high)])
  const top = measured.body[1]!, bottom = top + measured.body[3]!
  expect(measured.wicks.map(w => w.box)).toEqual([[measured.x, high, 1, top - high], [measured.x, bottom, 1, Math.max(0, low - bottom)]])
  expect(measured.matched, '实体边缘与真 canvas 颜色一致（DPR 1）').toBe(true)
  await page.screenshot({ path: evidencePath('kline-pop-answer.png') })
  await page.locator(ghost).evaluate(el => { for (const a of [el.getAnimations()[0]!, ...el.nextElementSibling!.getAnimations({ subtree: true })]) a.play() }); await noLayers(page)
  console.log('KLINE_POP_MEASURE', JSON.stringify({ mountedFrame: natural.mountedFrame, observedFrame: firstFrame, keyframes: natural.keyframes, naturalMs: lifetime, ...measured }))
})

for (const mirror of [false, true]) test(`一字涨停即使开收相同，${mirror ? '镜像' : '原图'}也从训练标的取到最大颗粒计划`, async ({ page }) => {
  if (mirror) await page.getByRole('button', { name: '多空反转', exact: true }).click()
  const date = '2025-01-03'
  // 只替换本次已截断训练响应的末柱；同股同日前收不变，不依赖行情样本恰好封板。
  await page.route(/\/bars\?tf=1D&warmup=\d+$/, async route => {
    const response = await route.fetch(), payload = await response.json(), bars: Quote[] = payload.bars
    const bar = bars.at(-1)!, cents = Math.round(bars.at(-2)!.close * 100)
    expect(bar.date).toBe(date)
    const close = Math.round(cents * 110 / 100) / 100
    Object.assign(bar, { open: close, high: close, low: close, close })
    await route.fulfill({ response, json: payload })
  }, { times: 1 })
  await holdNext(page, 184); await advance(page, date); await expect(page.locator(ghost)).toBeVisible()
  const quote = await page.evaluate(() => {
    const bars = (window as ProbeWindow).__trainerChart.capture().bars // 真实价；镜像只改显示域。
    return { bar: bars.at(-1)!, prevClose: bars.at(-2)!.close }
  })
  const plan = burstPlan({ ...symbol, ...quote, date })
  expect(plan.strength).toBe(1)
  await expect(page.locator('.kline-pop-drop')).toHaveCount(plan.drops.length)
  await expect(page.locator('.kline-pop-mist')).toHaveCount(plan.mist.length)
  await page.screenshot({ path: evidencePath(mirror ? 'kline-pop-limit-mirror.png' : 'kline-pop-limit.png') })
  await page.locator(ghost).evaluate(el => { for (const a of [el.getAnimations()[0]!, ...el.nextElementSibling!.getAnimations({ subtree: true })]) a.play() }); await noLayers(page)
})

test.describe('开盘＋收盘训练', () => {
  test.use({ clockMode: 'open_close' })
  const evolve = `${ghost}[data-mode="evolve"]`
  async function toOpen(page: Page, date: string) {
    const response = page.waitForResponse(r => r.url().includes('/bars?tf=1D&warmup=') && r.ok())
    await page.locator('.chart-host').first().press('Space'); await response
    await expect(page.locator('.training-current-date strong')).toHaveText(date)
    await expect(page.locator('.phase-tag')).toHaveText('开盘阶段'); await expect(page.locator('.loading-dot')).not.toBeVisible()
    await twoFrames(page)
  }
  test('开 → 收从开盘边长到收盘边；收 → 开不弹', async ({ page }) => {
    await expect(page.locator('.phase-tag')).toHaveText('开盘阶段'); expect((await trace(page)).seen).toBe(0)
    await holdNext(page, 0); await advance(page, '2025-01-02')
    await expect(page.locator('.phase-tag')).toHaveText('收盘阶段'); await expect(page.locator(evolve)).toBeVisible()
    await expect(page.locator('.kline-pop-head')).toBeAttached(); await expect(page.locator(`${fx}, .kline-pop-drop, .kline-pop-mist`)).toHaveCount(0)
    const measured = await page.locator(evolve).evaluate(el => {
      const body = el.querySelector('.kline-pop-body')!, head = el.querySelector('.kline-pop-head')!, wicks = Array.from(el.querySelectorAll('.kline-pop-wick'))
      const paneY = el.parentElement!.getBoundingClientRect().y, animations = el.getAnimations({ subtree: true })
      const duration = Number(body.getAnimations()[0]!.effect!.getComputedTiming().duration)
      const chart = (window as ProbeWindow).__trainerChart, bar = chart.bars().at(-1)!, project = (v: number) => chart.pointToPixel(bar.timestamp, v).y
      const samples = [0, 138, 253, 323, 393, 414, 437, 460].map(ms => {
        for (const a of animations) a.currentTime = ms
        const b = body.getBoundingClientRect(), h = head.getBoundingClientRect(), transform = getComputedStyle(el).transform
        const matrix = new DOMMatrixReadOnly(transform === 'none' ? undefined : transform)
        return { ms, bodyY: b.y - paneY, height: b.height, headY: h.y + h.height / 2 - paneY, opacity: Number(getComputedStyle(head).opacity),
          rootScale: [matrix.a, matrix.d], wicks: wicks.map(w => { const r = w.getBoundingClientRect(); return [r.y - paneY, r.height] }) }
      })
      for (const a of animations) a.currentTime = 323
      return { duration, open: project(bar.open), close: project(bar.close), high: project(bar.high), low: project(bar.low), samples }
    })
    const { duration, open, close, high, low, samples } = measured, start = samples[0]!, end = samples.at(-1)!
    expect(duration).toBe(460); expect(duration).toBeLessThanOrEqual(500)
    expect(start.height).toBe(0); expect(end.height).toBe(Math.abs(close - open)); expect(end.height).toBeGreaterThan(0)
    expect(start.headY).toBe(open); expect(end.headY).toBe(close); expect(end.opacity).toBe(0)
    const wickHeights = [Math.min(open, close) - high, low - Math.max(open, close)]
    samples.forEach((s, i) => {
      expect(s.rootScale).toEqual([1, 1]); expect(s.height).toBeGreaterThanOrEqual(samples[Math.max(i - 1, 0)]!.height)
      const movingEdge = close < open ? s.bodyY : s.bodyY + s.height, fixedEdge = close < open ? s.bodyY + s.height : s.bodyY
      expect(fixedEdge).toBeCloseTo(open, 2); expect(s.headY).toBeCloseTo(movingEdge, 2)
      expect(s.wicks).toHaveLength(2)
      s.wicks.forEach(([top, height], j) => {
        if (s.ms <= 253) expect(height).toBe(0)
        if (s.ms >= 393) expect(height).toBe(wickHeights[j])
        if (s.ms === 323 && wickHeights[j]! > 0) { expect(height).toBeGreaterThan(0); expect(height).toBeLessThan(wickHeights[j]!) }
        if (j === 0) expect(top! + height!).toBeCloseTo(Math.min(open, close), 2)
        else expect(top).toBeCloseTo(Math.max(open, close), 2)
      })
      if (s.ms <= 414) expect(s.opacity).toBe(1)
    })
    expect(samples[1]!.height).toBeGreaterThan(0); expect(samples[1]!.height).toBeLessThan(end.height)
    expect(samples.at(-2)!.opacity).toBeGreaterThan(0); expect(samples.at(-2)!.opacity).toBeLessThan(1)
    await page.screenshot({ path: evidencePath('kline-pop-evolve.png') })
    await page.locator(evolve).evaluate(el => { for (const a of el.getAnimations({ subtree: true })) a.play() }); await noLayers(page)
    await toOpen(page, '2025-01-03'); expect(await lastDate(page)).toBe('2025-01-02'); await noLayers(page)
    expect(await trace(page)).toMatchObject({ seen: 1, gone: 1, peak: 1 })
    await advance(page, '2025-01-03'); await expect.poll(async () => (await trace(page)).seen).toBe(2); await noLayers(page)
    const natural = await trace(page), naturalMs = natural.removedAt - natural.addedAt
    expect(naturalMs).toBeGreaterThan(400); expect(naturalMs).toBeLessThanOrEqual(500)
    console.log('KLINE_EVOLVE_MEASURE', JSON.stringify({ ...measured, naturalMs }))
  })
  test('FB01 连推换日保留收盘演进，新收盘独立播放，关闭设置清空全部', async ({ page }) => {
    await holdNext(page, 300); await advance(page, '2025-01-02'); await expect(page.locator(evolve)).toBeVisible()
    await toOpen(page, '2025-01-03')
    await expect(page.locator(evolve)).toHaveCount(1, { timeout: 700 })
    expect(await trace(page)).toMatchObject({ seen: 1, gone: 0 })
    await holdNext(page, 138); await advance(page, '2025-01-03'); await twoFrames(page)
    await overlapping(page, 'evolve', [300, 138])
    await page.screenshot({ path: evidencePath('rapid-open-close.png') })
    await page.getByRole('button', { name: '训练默认设置', exact: true }).click(); await noLayers(page)
    const dialog = page.getByRole('dialog', { name: '训练默认设置' })
    await dialog.getByRole('button', { name: '动画效果' }).click(); await dialog.getByRole('checkbox', { name: '新 K 线弹出动画', exact: true }).uncheck()
    await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible()
    await toOpen(page, '2025-01-06'); await advance(page, '2025-01-06'); await twoFrames(page); await noLayers(page)
    expect(await trace(page)).toMatchObject({ seen: 2, peak: 2, gone: 2 })
  })
})

test('设置立即撤层，关闭后推进静默，重开又弹；数字动效保持独立', async ({ page }) => {
  await holdNext(page); await advance(page, '2025-01-03'); await expect(page.locator(ghost)).toBeVisible()
  const settings = page.getByRole('button', { name: '训练默认设置', exact: true }), dialog = page.getByRole('dialog', { name: '训练默认设置' })
  const toggle = dialog.getByRole('checkbox', { name: '新 K 线弹出动画', exact: true })
  const close = async () => { await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible(); await settings.evaluate(el => (el as HTMLElement).blur()) }
  await settings.click(); await noLayers(page); await dialog.getByRole('button', { name: '动画效果' }).click()
  await expect(toggle).toBeChecked(); await toggle.uncheck()
  await expect(dialog.getByRole('checkbox', { name: '数字滚动动效' })).toBeChecked()
  expect(await page.evaluate(() => localStorage.getItem('trainer_kline_pop_motion'))).toBe('0')
  await page.screenshot({ path: evidencePath('kline-pop-off.png') }); await close()
  await advance(page, '2025-01-06'); await twoFrames(page); await noLayers(page); expect((await trace(page)).seen).toBe(1)
  await settings.click(); await dialog.getByRole('button', { name: '动画效果' }).click(); await toggle.check(); await close()
  await advance(page, '2025-01-07'); await expect.poll(async () => (await trace(page)).seen).toBe(2); await noLayers(page)
})

// 两根被定格在不同进度；投影跟随真实图表，不能重建第一根并从零重播。
async function overlapping(page: Page, mode: string, times: number[]) {
  await expect(page.locator(ghost)).toHaveCount(2, { timeout: 800 })
  await expect(page.locator(mask)).toHaveCount(2)
  const result = await page.locator(ghost).evaluateAll(nodes => {
    const chart = (window as ProbeWindow).__trainerChart, bars = chart.bars().slice(-2)
    return nodes.map((el, i) => {
      const a = el.getAnimations()[0] ?? el.querySelector('.kline-pop-body')!.getAnimations()[0]!
      const box = el.previousElementSibling!.getBoundingClientRect(), pane = el.parentElement!.getBoundingClientRect()
      const bar = bars[i]!, high = chart.pointToPixel(bar.timestamp, bar.high), low = chart.pointToPixel(bar.timestamp, bar.low)
      return { mode: el.getAttribute('data-mode'), time: a.currentTime, dx: box.x + box.width/2 - pane.x - high.x,
        dy: box.y - pane.y - high.y, bottom: box.bottom - pane.y - low.y }
    })
  })
  expect(result.map(r => r.time)).toEqual(times)
  for (const r of result) {
    expect(r.mode).toBe(mode)
    for (const delta of [r.dx, r.dy, r.bottom]) expect(Math.abs(delta)).toBeLessThanOrEqual(1.1)
  }
}

test('FB01 连续空格两柱并行，旧柱归位不撤新柱', async ({ page }) => {
  await holdNext(page, 120); await advance(page, '2025-01-03'); await expect(page.locator(ghost)).toBeVisible()
  const first = await page.locator(ghost).elementHandle()
  await holdNext(page, 70); await advance(page, '2025-01-06'); await twoFrames(page)
  await overlapping(page, 'q', [120, 70])
  expect(await first!.evaluate(el => el.isConnected)).toBe(true)
  expect(await trace(page)).toMatchObject({ seen: 2, peak: 2, gone: 0 })
  await page.screenshot({ path: evidencePath('kline-pop-rapid.png') })
  await first!.evaluate(el => el.getAnimations()[0]!.play())
  await expect(page.locator(ghost)).toHaveCount(1)
  expect(await first!.evaluate(el => el.isConnected)).toBe(false)
  expect(await page.locator(ghost).evaluate(el => el.getAnimations()[0]!.currentTime)).toBe(70)
  await page.locator(ghost).evaluate(el => el.getAnimations()[0]!.play()); await noLayers(page)
})

test('主题、滚轮、键盘平移、拖拽和切周期会撤层；稳定镜像按显示价绘空心柱', async ({ page }) => {
  const held = async (date: string) => { await holdNext(page); await advance(page, date); await expect(page.locator(ghost)).toBeVisible() }
  await held('2025-01-03')
  await page.locator('.theme-toggle').click(); await noLayers(page)
  // 两种主题、镜像切换本身不播；稳定镜像下真实阴线变成显示域阳线。
  if (!(await page.locator('body').evaluate(el => el.classList.contains('dark')))) await page.locator('.theme-toggle').click()
  await page.getByRole('button', { name: '多空反转', exact: true }).click(); await twoFrames(page)
  expect((await trace(page)).seen).toBe(1)
  await held('2025-01-06')
  const body = page.locator('.kline-pop-body'); await expect(body).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  expect(await page.locator(mask).evaluate(el => getComputedStyle(el).backgroundColor)).toBe(await page.locator('.chart-host').evaluate(el => getComputedStyle(el).backgroundColor))
  await page.screenshot({ path: evidencePath('kline-pop-dark-mirror.png') })
  const bounds = (await page.locator('.chart-host').boundingBox())!, x = bounds.x + 300, y = bounds.y + 140
  await page.mouse.move(x, y); await page.mouse.wheel(0, 120); await noLayers(page)
  await held('2025-01-07'); await page.keyboard.press('Shift+ArrowLeft'); await noLayers(page)
  await held('2025-01-08'); await page.mouse.move(x, y); await page.mouse.down(); await noLayers(page)
  await page.mouse.move(x + 40, y); await page.mouse.up()
  await held('2025-01-09'); await page.getByRole('tab', { name: '周K', exact: true }).click(); await noLayers(page)
  const refresh = page.getByRole('button', { name: '刷新图表', exact: true }); await expect(refresh).toBeEnabled()
  await Promise.all([page.waitForResponse(r => r.url().includes('/bars?tf=1W') && r.ok()), refresh.click()])
  await expect(refresh).toBeEnabled(); await twoFrames(page); expect(await trace(page)).toMatchObject({ seen: 5, peak: 1, gone: 5 })
})

test('失败后重试和被替代的请求不能复用推进票据', async ({ page }) => {
  const daily = /\/bars\?tf=1D&warmup=\d+$/, host = page.locator('.chart-host'), refresh = page.getByRole('button', { name: '刷新图表', exact: true })
  // /next 真实成功、只有本次 bars 失败。手动刷新随后仍会得到合法的单尾，但不应再有票。
  await page.route(daily, r => r.fulfill({ status: 503, json: { message: '测试：本次行情暂不可用' } }), { times: 1 })
  await Promise.all([page.waitForResponse(r => daily.test(r.url()) && r.status() === 503), host.press('Space')])
  await expect(refresh).toBeEnabled(); expect(await lastDate(page)).toBe('2025-01-02')
  await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-03') // /next 已成功，不能回滚到旧快照。
  await refresh.click(); await expect.poll(() => lastDate(page)).toBe('2025-01-03'); await twoFrames(page)
  expect((await trace(page)).seen).toBe(0)
  // 锁住第二次推进的真实响应，不改行情。先切周再切日，使另一个同周期请求先被采用。
  let caught!: () => void, release!: () => void, delivered!: () => void
  const held = new Promise<void>(ok => { caught = ok }), go = new Promise<void>(ok => { release = ok }), done = new Promise<void>(ok => { delivered = ok })
  await page.route(daily, async r => { const response = await r.fetch(); caught(); await go; await r.fulfill({ response }); delivered() }, { times: 1 })
  try {
    await host.press('Space'); await held
    await expect(refresh).toBeDisabled()
    await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-03')
    await expect(page.locator('.status-message')).toHaveText('推进至 2025-01-03，收盘 1475.00')
    await page.getByRole('tab', { name: '周K', exact: true }).click(); await page.getByRole('tab', { name: '日K', exact: true }).click()
    await expect.poll(() => lastDate(page)).toBe('2025-01-06')
  } finally { release() }
  await done; await twoFrames(page); await noLayers(page); expect((await trace(page)).seen).toBe(0)
})

test('保存同一片录像再导入，逐日回放不弹', async ({ page }) => {
  await holdNext(page, 120); await advance(page, '2025-01-03'); await expect(page.locator(ghost)).toBeVisible()
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  const source = (await (await page.request.get(`/api/trainings/${active.id}/bars?tf=1D`)).json()).bars.at(-1)
  const captured = await page.evaluate(() => (window as ProbeWindow).__trainerChart.capture())
  expect(captured.bars.at(-1)).toMatchObject(source); expect(captured.drawings).toEqual([])
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name: '导出录制', exact: true }).click()
  const file = evidencePath('kline-pop-recording.json.gz'); await (await pending).saveAs(file)
  expect(JSON.stringify(await readRecordingArtifact(file))).not.toMatch(/kline-pop-(?:ghost|mask|body|wick|fx|drop|head)/)
  await settleThroughConfirmation(page); await page.getByRole('button', { name: '训练录像', exact: true }).click()
  const before = (await trace(page)).seen
  await page.getByLabel('导入录制', { exact: true }).setInputFiles(file)
  await expect(page.getByRole('button', { name: '关闭回放', exact: true })).toBeVisible()
  const first = page.getByRole('button', { name: '回到第一天' }); if (await first.isEnabled()) await first.click()
  await page.getByRole('button', { name: '下一日', exact: true }).click()
  await expect(page.locator('.replay-day')).toContainText('第 2 /'); await expect.poll(() => lastDate(page)).toBe('2025-01-03')
  await twoFrames(page); await noLayers(page); expect((await trace(page)).seen).toBe(before)
  await page.screenshot({ path: evidencePath('kline-pop-replay.png') })
})

test('KLINE_POP_SYNC: 推进信息和遮罩随新柱到场，撤层时阶段线同步换价', async ({ page }) => {
  // 先真实买入，让两天权益不同；只读账面终值，不把滚动层的中间帧当成账户快照。
  await page.locator('.trade-action.buy').click()
  await expect(page.locator('.trade-marker-badge')).toHaveCount(1)
  await expect(page.locator('.loading-dot')).not.toBeVisible()
  const timeline = await page.evaluateHandle(() => {
    const chart = (window as ProbeWindow & { __trainerChart: { phasePriceMark(): { markers: { price: number }[] } } }).__trainerChart
    const frames: Array<{ frame: number; ms: number; date?: string; price?: number; masked: boolean; title: string; message: string; equity: string }> = []
    let raf = 0
    window.addEventListener('keydown', () => {
      const start = performance.now()
      const sample = () => {
        frames.push({ frame: frames.length, ms: +(performance.now() - start).toFixed(1), date: chart.bars().at(-1)?.date,
          price: chart.phasePriceMark().markers[0]?.price, masked: !!document.querySelector('.kline-pop-mask'),
          title: document.querySelector('.training-current-date strong')!.textContent!, message: document.querySelector('.status-message')!.textContent!,
          equity: document.querySelector('.equity-block strong .odo-text')!.textContent! })
        raf = requestAnimationFrame(sample)
      }
      sample() // 帧 0 记录按键瞬间，后续每个 rAF 采样一次。
    }, { capture: true, once: true })
    return () => { cancelAnimationFrame(raf); return frames }
  })
  await advance(page, '2025-01-03')
  await expect.poll(async () => (await trace(page)).gone).toBe(1)
  await twoFrames(page)
  const frames = await timeline.evaluate(stop => stop())
  const keys = ['date', 'price', 'masked', 'title', 'message', 'equity'] as const
  const changes = frames.filter((f, i) => !i || keys.some(k => f[k] !== frames[i - 1]![k]))
  console.log('KLINE_POP_SYNC', JSON.stringify({ frames: frames.length, changes }))
  const bar = frames.findIndex(f => f.date === '2025-01-03')
  const mounted = frames.findIndex(f => f.masked)
  const removed = frames.findIndex(f => f.frame > mounted && !f.masked)
  const price = frames.findIndex(f => f.price === 1475)
  expect(frames[0]).toMatchObject({ date: '2025-01-02', price: 1488, masked: false })
  expect(mounted).toBeGreaterThan(0)
  expect(frames.find(f => f.masked && f.price !== 1488), '遮罩存在时阶段线必须保持 1488').toBeUndefined()
  expect(mounted, '新柱首帧必须已有遮罩').toBe(bar)
  expect(frames.at(-1)).toMatchObject({ title: '2025-01-03', message: '推进至 2025-01-03，收盘 1475.00' })
  for (const key of ['title', 'message', 'equity'] as const) {
    expect(frames.findIndex(f => f[key] !== frames[0]![key]), `${key} 必须在新柱首帧更新`).toBe(bar)
    expect(frames[bar]![key]).toBe(frames.at(-1)![key])
  }
  expect(removed).toBeGreaterThan(mounted)
  expect(price).toBeGreaterThanOrEqual(removed)
  expect(price - removed).toBeLessThanOrEqual(1)
  expect(frames.at(-1)).toMatchObject({ price: 1475, masked: false })
})

// 真实重复 keydown；不暂停动画，逐个观察 WAAPI 到达终点还是被取消。
async function holdSpace(page: Page, steps: number, expected: number, mode: string) {
  await page.locator('.chart-host').first().focus()
  const witness = await page.evaluateHandle(() => {
    const events: Array<{ mode?: string; ms: number; done: boolean }> = []
    const observer = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement) || !node.matches('.kline-pop-ghost')) continue
        const track = node.getAnimations()[0] ?? node.querySelector('.kline-pop-body')!.getAnimations()[0]!
        const event = { mode: node.dataset.mode, ms: 0, done: false }
        events.push(event)
        void track.finished.then(a => { event.ms = Number(a.currentTime); event.done = true }, () => { event.ms = -1 })
      }
    })
    observer.observe(document.body, { subtree: true, childList: true })
    return { events, observer }
  })
  try {
    for (let i = 0; i < steps; i++) {
      const loaded = page.waitForResponse(r => r.url().includes('/bars?tf=1D&warmup=') && r.ok())
      await page.keyboard.down('Space'); await loaded
      await expect(page.locator('.loading-dot')).not.toBeVisible()
    }
  } finally { await page.keyboard.up('Space') }
  await noLayers(page)
  const events = await witness.evaluate(({ events, observer }) => { observer.disconnect(); return events })
  console.log('POP_HELD', mode, JSON.stringify({ events, peak: (await trace(page)).peak }))
  expect(events).toHaveLength(expected)
  for (const event of events) {
    expect(event.mode).toBe(mode); expect(event.done).toBe(true); expect(event.ms).toBeGreaterThanOrEqual(459)
  }
}

test('FB01 长按空格六次推进不跳过任一弹出', async ({ page }) => {
  await holdSpace(page, 6, 6, 'q')
  expect(await lastDate(page)).toBe('2025-01-10')
})
test.describe('开收连推', () => {
  test.use({ clockMode: 'open_close' })
  test('FB01 长按空格跨三个开收周期只演进三次且逐次完成', async ({ page }) => {
    await holdSpace(page, 6, 3, 'evolve')
    expect(await lastDate(page)).toBe('2025-01-06')
    await expect(page.locator('.phase-tag')).toHaveText('开盘阶段')
  })
})

test('FB02 后一次行情延迟时前一根自然归位不抢报未来价', async ({ page }) => {
  await holdNext(page, 120); await advance(page, '2025-01-03')
  const read = () => page.evaluate(() => {
    const chart = (window as ProbeWindow & { __trainerChart: { phasePriceMark(): { markers: { price: number }[] } } }).__trainerChart
    return { line: chart.phasePriceMark().markers[0]?.price, last: chart.bars().at(-1)?.close }
  })
  const accepted = (await read()).last
  expect(accepted).toBeGreaterThan(0)
  let release!: () => void
  const pending = new Promise<void>(done => { release = done })
  const daily = /\/bars\?tf=1D&warmup=\d+$/
  await page.route(daily, async route => { await pending; await route.continue() }, { times: 1 })
  try {
    await Promise.all([page.waitForRequest(daily), page.locator('.chart-host').first().press('Space')])
    await page.locator(ghost).evaluate(el => el.getAnimations()[0]!.play())
    await noLayers(page)
    expect(await read()).toEqual({ line: accepted, last: accepted })
    await expect(page.locator('.training-current-date strong')).toHaveText('2025-01-03')
  } finally { release() }
  await expect.poll(() => lastDate(page)).toBe('2025-01-06'); await noLayers(page)
  const after = await read(); expect(after.last).not.toBe(accepted); expect(after.line).toBe(after.last)
})
