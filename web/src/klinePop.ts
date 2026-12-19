import { fxLayers, type FxManifestEntry } from './fx'
import { candleBox, candlePaint, createChartFxHost, projectCandle, type ChartFxHost, type ChartFxProjection, type ChartFxRunContext, type ChartFxSurface, type PricePixels } from './chartfx'
export { candleBox as popGeometry } from './chartfx/adapter'
import type { Bar, Timeframe } from './api'
import { unmirrorPrice } from './priceMirror'

type BarKey = Pick<Bar, 'date' | 'periodEndDate'>
export interface PopFeed { timeframe: Timeframe; priceMirror: boolean; trainingId?: number }
export interface PopContext extends PopFeed {
  /** Only present on the final chart request belonging to one week advance. */
  weekCloses?: readonly string[]
  labelOnly?: boolean
  advanceDate?: string | null; standalone?: boolean; readOnly?: boolean; replayView?: boolean; restoring?: boolean; disposed?: boolean
}

function sameLiveView(previous: PopFeed | null, now: PopContext) {
  return !!previous && now.trainingId != null && previous.trainingId === now.trainingId &&
    previous.timeframe === now.timeframe && previous.priceMirror === now.priceMirror &&
    !now.standalone && !now.readOnly && !now.replayView && !now.restoring && !now.disposed
}

/** The newly accepted suffix may have pushed at most that many bars off the left. */
function sameHistory(a: readonly BarKey[], b: readonly BarKey[], added: number, updatingTail = false) {
  const overlap = b.length - added
  const skipped = a.length - overlap
  if (overlap < 1 || skipped < 0 || skipped > added) return false
  for (let i = 0; i < overlap; i++) {
    const old = a[skipped + i]!, next = b[i]!
    if (old.date !== next.date) return false
    if (updatingTail && i === overlap - 1) break
    if (old.periodEndDate !== next.periodEndDate) return false
  }
  return true
}

/** Single-step, refresh and history loads must never infer a multi-candle advance. */
export function shouldPopKline(a: readonly BarKey[], b: readonly BarKey[], previous: PopFeed | null, now: PopContext): boolean {
  const tail = b.at(-1), last = a.at(-1)
  return !!now.advanceDate && !!last && !!tail && sameLiveView(previous, now) &&
    tail.date > last.date && (tail.periodEndDate ?? tail.date) === now.advanceDate && sameHistory(a, b, 1)
}

/** Projection keys in chronological order. Never infer a week from the shifted calendar. */
export function popTargets(a: readonly BarKey[], b: readonly BarKey[], previous: PopFeed | null, now: PopContext): readonly string[] {
  const closes = now.weekCloses
  if (!closes || now.timeframe === '1M') {
    return shouldPopKline(a, b, previous, now) ? [now.advanceDate!] : []
  }
  const old = a.at(-1), tail = b.at(-1)
  if (!old || !tail || !sameLiveView(previous, now) || !now.advanceDate || closes.at(-1) !== now.advanceDate ||
      closes.length > 7 || closes.some((day, i) => !day || (i > 0 && day <= closes[i - 1]!))) return []

  if (now.timeframe === '1D') {
    if (closes[0]! <= old.date || !sameHistory(a, b, closes.length)) return []
    return closes.every((day, i) => b[b.length - closes.length + i]!.date === day) ? closes : []
  }

  // Weekly timestamp is the bucket label, not its last disclosed trading day.
  const filling = old.date === tail.date
  if (tail.date < old.date || !sameHistory(a, b, filling ? 0 : 1, filling)) return []
  // Time-masked feeds translate both labels and days by the same offset.
  // Their relative distance is reliable; the weekday of the label is not.
  const elapsed = Date.parse(now.advanceDate) - Date.parse(tail.date)
  if (!(elapsed >= 0 && elapsed < 7 * 86_400_000) || closes[0]! < tail.date) return []
  if (now.labelOnly) return tail.periodEndDate === undefined ? [tail.date] : []
  if (tail.periodEndDate !== now.advanceDate || closes[0]! <= (old.periodEndDate ?? old.date)) return []
  return [tail.periodEndDate]
}

type PopMode = 'q' | 'evolve'
export const KLINE_POP_MANIFEST: FxManifestEntry = {
  id: 'kline-pop', host: 'chart', scope: 'training-advance', switchKey: 'trainer_kline_pop_motion', summary: '单步与按周推进的 K 线 Q 弹与开盘→收盘演进',
}
const layer = fxLayers('kline-pop')
export const KLINE_POP_DURATION = 460
export const KLINE_POP_SCALES = [.18, 1.16, .94, 1.06, .98, 1] as const
const Q_OFFSETS = [0, .30, .52, .70, .86, 1] as const
export const KLINE_POP_Q_FRAMES = KLINE_POP_SCALES.map((scale, i) => ({
  transform: `scale(${scale})`, offset: Q_OFFSETS[i]!, easing: i === 0 ? 'cubic-bezier(.12,.82,.24,1)' : 'ease-in-out',
}))

type BurstMeta = { code?: string | null; name?: string | null; date?: string | null }
type PopMeta = BurstMeta & { mirrorBasis?: number | null }
type BurstInput = BurstMeta & { bar: Pick<Bar, 'open' | 'close'>; prevClose?: number | null }

// 对齐 server/src/train/limit-up.ts 的板块、改革日和两次按分取整；主板 ST 单独按 5%。
function limitPctFor({ code, name, date }: BurstMeta): number | null {
  if (typeof code !== 'string' || typeof name !== 'string' || !name.trim() || typeof date !== 'string') return null
  const day = new Date(date)
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null
  if (/^(600|601|603|605|000|001|002|003)\d{3}$/.test(code)) return /ST/i.test(name) ? 5 : 10
  if (/^(300|301)\d{3}$/.test(code)) return date < '2020-08-24' ? 10 : 20
  if (/^(688|689)\d{3}$/.test(code)) return 20
  if (/^(?:[48]\d{5}|92\d{4})$/.test(code)) return 30
  return null
}
export function closedLimitSide(prevClose: BurstInput['prevClose'], close: number, meta: BurstMeta): 'up' | 'down' | null {
  if (prevClose == null || prevClose <= 0 || !Number.isFinite(prevClose) || !Number.isFinite(close)) return null
  const pct = limitPctFor(meta)
  if (pct === null) return null
  const prev = Math.round(prevClose * 100), cents = Math.round(close * 100)
  if (!Number.isFinite(cents)) return null
  const limit = (signedPct: number) => Math.round(prev * (100 + signedPct) / 100)
  return cents === limit(pct) ? 'up' : cents === limit(-pct) ? 'down' : null
}
export function burstStrength({ bar, prevClose, ...meta }: BurstInput): number {
  if (prevClose == null || prevClose <= 0 || ![prevClose, bar.open, bar.close].every(Number.isFinite)) return .35
  if (closedLimitSide(prevClose, bar.close, meta)) return 1
  const bodyPct = Math.abs(bar.close - bar.open) / prevClose * 100
  return Math.min(1, .35 + bodyPct / 6 * .65)
}
export function burstPlan(input: BurstInput) {
  const strength = burstStrength(input), peak = KLINE_POP_DURATION * Q_OFFSETS[1]
  const ring = (count: number, start: number, stagger: (i: number) => number, particle: { size: number; distance: number; duration: number }) =>
    Array.from({ length: count }, (_, i) => ({ ...particle, angle: (start + i * 360 / count) % 360, delay: peak + stagger(i) }))
  return {
    strength,
    drops: ring(Math.round(4 + 7 * strength), 200, i => (i % 3) * 14, { size: 2 + 2 * strength, distance: 12 + 12 * strength, duration: 190 }),
    mist: ring(Math.round(6 + 14 * strength), 20, i => (i % 2) * 10, { size: 1.2 + .8 * strength, distance: 5 + 7 * strength, duration: 120 }),
  }
}

type PopBox = ReturnType<typeof candleBox>
/** 全用显示域像素：上影固定下端、下影固定上端，头部只走实际开收差（十字星仍是一像素实体）。 */
export function evolveKeyframes(box: PopBox, y: PricePixels) {
  const range = Math.abs(y.high - y.low), lowerTop = Math.min(box.bodyTop + box.bodyHeight, range)
  const timing = { duration: KLINE_POP_DURATION, easing: 'cubic-bezier(.16,.84,.24,1)', fill: 'both' } as const
  return {
    timing, bodyOrigin: y.close < y.open ? 'center bottom' : 'center top', grow: [{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }],
    wicks: [{ top: 0, height: box.bodyTop, origin: 'center bottom' }, { top: lowerTop, height: range - lowerTop, origin: 'center top' }],
    wickTiming: { ...timing, delay: Math.round(timing.duration * .55), duration: 140 },
    headY: y.open - box.top, travel: [{ transform: 'translateY(0px)' }, { transform: `translateY(${y.close - y.open}px)` }],
    fade: [{ offset: 0, opacity: 1 }, { offset: .9, opacity: 1 }, { offset: 1, opacity: 0 }],
  }
}

type Play = (el: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions) => Animation
function burst(fx: HTMLElement, g: PopBox, plan: ReturnType<typeof burstPlan>, border: string, wick: string, play: Play) {
  const halfW = g.width / 2, halfH = g.bodyHeight / 2, centerY = g.bodyTop + halfH
  const spray = (kind: 'drop' | 'mist', particles: typeof plan.drops, color: string, from: number, to: number) => {
    for (const { angle, size, distance, delay, duration } of particles) {
      const rad = angle * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad)
      const edge = Math.min(halfW / Math.abs(cos), halfH / Math.abs(sin))
      const dot = layer(kind, halfW + cos * edge - size / 2, centerY + sin * edge - size / 2, size, size)
      Object.assign(dot.style, { borderRadius: '50%', backgroundColor: color, opacity: '0' })
      fx.append(dot)
      play(dot, [{ transform: `translate(0px, 0px) scale(${from})`, opacity: 1 },
        { transform: `translate(${distance * cos}px, ${distance * sin}px) scale(${to})`, opacity: 0 }],
        { delay, duration, easing: 'ease-out', fill: 'forwards' }) // 延迟期间保持隐藏。
    }
  }
  spray('drop', plan.drops, border, .9, .3)
  spray('mist', plan.mist, wick, 1, .2)
}
function evolve(ghost: HTMLElement, body: HTMLElement, g: PopBox, y: PricePixels, wick: string, ink: string, play: Play) {
  const p = evolveKeyframes(g, y)
  body.style.transformOrigin = p.bodyOrigin
  for (const segment of p.wicks) {
    const el = layer('wick', g.wickX, segment.top, 1, segment.height)
    el.style.backgroundColor = wick; el.style.transformOrigin = segment.origin
    ghost.append(el); play(el, p.grow, p.wickTiming)
  }
  const width = Math.min(g.width + 4, 9), head = layer('head', (g.width - width) / 2, p.headY - 1, width, 2)
  head.style.backgroundColor = ink; ghost.append(head)
  play(head, p.travel, p.timing)
  play(head, p.fade, { duration: p.timing.duration, fill: 'both' }) // 只让透明度按墙钟的最后 10% 消失。
  return play(body, p.grow, p.timing)
}
function paint(chart: ChartFxSurface, projection: ChartFxProjection, payload: { mode: PopMode; meta: PopMeta }, context: ChartFxRunContext) {
  const { pane, box: g, y, bar, prevClose } = projection, { mode, meta } = payload
  const style = candlePaint(chart, pane)
  if (!style) return null
  const { background, colors, type } = style
  const compare = colors.compareRule === 'current_open' ? bar.open : prevClose ?? bar.close
  const dir = bar.close > compare ? 'up' : bar.close < compare ? 'down' : 'noChange'
  const hollow = type === 'candle_stroke' || (type === 'candle_up_stroke' && bar.close > bar.open) || (type === 'candle_down_stroke' && bar.close < bar.open)
  const mask = layer('mask', g.left, g.top, g.width, g.height), ghost = layer('ghost', g.left, g.top, g.width, g.height)
  mask.style.backgroundColor = background; mask.style.zIndex = ghost.style.zIndex = '3'
  ghost.dataset.mode = mode
  const wick = colors[`${dir}WickColor`]
  const body = layer('body', 0, g.bodyTop, g.width, g.bodyHeight), border = colors[`${dir}BorderColor`]
  // 10.0.3 drawRect：尺寸不足双边框时，空心退化为边框色实块，实心仅绘 fill。
  const outlined = g.width > 2 && g.bodyHeight > 2
  body.style.borderColor = border
  if (outlined) body.style.border = `1px solid ${border}`
  body.style.backgroundColor = hollow ? (outlined ? 'transparent' : border) : colors[`${dir}Color`]
  ghost.append(body)
  const animations: Animation[] = []
  const play: Play = (el, frames, timing) => { const a = el.animate(frames, timing); animations.push(a); return a }
  let main: Animation, fx: HTMLElement | undefined
  if (mode === 'q') {
    // 同色渐变在首次缩放时仍需栅格化渐变。两段实色影线随整柱缩放，空心实体内不连线。
    const bottom = g.bodyTop + g.bodyHeight
    const upper = layer('wick', g.wickX, 0, 1, g.bodyTop), lower = layer('wick', g.wickX, bottom, 1, g.height - bottom)
    upper.style.backgroundColor = lower.style.backgroundColor = wick
    ghost.append(upper, lower)
    ghost.style.transformOrigin = `50% ${g.bodyTop + g.bodyHeight / 2}px`
    main = play(ghost, KLINE_POP_Q_FRAMES, { duration: KLINE_POP_DURATION, fill: 'both' })
    fx = layer('fx', g.left, g.top, g.width, g.height); fx.style.zIndex = ghost.style.zIndex
    // 镜像只改变位置和颜色；封板与实体百分比仍用同一图表序列还原的行情价。
    const price = (p: number) => meta.mirrorBasis == null ? p : unmirrorPrice(p, meta.mirrorBasis)
    const plan = burstPlan({ ...meta, bar: { open: price(bar.open), close: price(bar.close) }, prevClose: prevClose == null ? prevClose : price(prevClose) })
    burst(fx, g, plan, border, wick, play)
  } else {
    main = evolve(ghost, body, g, y, wick, border, play)
  }
  pane.append(mask, ghost); if (fx) pane.append(fx)
  // Edge 默认要到下一合成帧才开始播放。所有轨道用挂层这一帧的文档时钟起跑，避免延后峰值与交还真柱。
  context.clock.startAll(animations)
  main.onfinish = main.oncancel = context.finish
  function remove() {
    main.onfinish = main.oncancel = null
    for (const a of animations) a.cancel()
    fx?.remove(); ghost.remove(); mask.remove()
  }
  function move({ box }: ChartFxProjection): boolean {
    // CSS 独立 scale 只调整坐标系，不改正在运行的 WAAPI transform 或起始时间。
    const sx = box.width / g.width, sy = box.height / g.height
    Object.assign(mask.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })
    for (const el of [ghost, fx]) {
      if (!el) continue
      const originY = el === ghost && mode === 'q' ? g.bodyTop + g.bodyHeight / 2 : g.height / 2
      el.style.left = `${box.left + (box.width - g.width) / 2}px`
      el.style.top = `${box.top + originY * (sy - 1)}px`
      el.style.scale = `${sx} ${sy}`
    }
    return true
  }
  return { remove, move }
}

type PopPayload = { mode: PopMode; meta: PopMeta }

/** 各日期各占一个短时槽，不排队、不延迟喂数；只让最新一根交还价位线。 */
export function createKlinePop(options?: { onEnd?: () => void }) {
  const tracks = new Map<string, ChartFxHost<PopPayload>>()
  let latest: ChartFxHost<PopPayload> | null = null
  function start(chart: ChartFxSurface, date: string, mode: PopMode, meta: PopMeta = {}, earlierClose = false) {
    let visual: ReturnType<typeof paint> = null
    const host = createChartFxHost<ChartFxProjection, PopPayload>({
      manifest: KLINE_POP_MANIFEST, playOnFirstProjection: true,
      project: (surface, day) => projectCandle(surface, day, earlierClose || visual !== null),
      play(surface, projection, payload, context) {
        visual = paint(surface, projection, payload, context)
        return visual?.remove ?? null
      },
      reanchor: projection => visual?.move(projection) ?? false,
      onEnd() {
        if (tracks.get(date) === host) tracks.delete(date)
        if (latest !== host) return
        latest = null
        options?.onEnd?.()
      },
    })
    latest = host
    tracks.get(date)?.cancel()
    tracks.set(date, host)
    return host.start(chart, date, { mode, meta })
  }
  return {
    start,
    cancel() { for (const track of tracks.values()) track.cancel() },
    reanchor() { for (const track of tracks.values()) track.reanchor() },
    onResize() { for (const track of tracks.values()) track.onResize() },
    get busy() { return tracks.size > 0 },
    get playing() { return [...tracks.values()].some(track => track.playing) },
  }
}
