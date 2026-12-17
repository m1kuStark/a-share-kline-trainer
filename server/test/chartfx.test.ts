import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFxRegistry, documentFxClock, fxGateAllows, type FxAnchor } from '../../web/src/fx'
import { createChartFxHost, type ChartFxRunContext, type ChartFxSurface } from '../../web/src/chartfx'
import { KLINE_POP_MANIFEST } from '../../web/src/klinePop'

function sources(folder: string): string[] {
  const root = new URL(`../../web/src/${folder}/`, import.meta.url)
  return readdirSync(root, { recursive: true }).filter(name => name.endsWith('.ts'))
    .map(name => readFileSync(new URL(name.replaceAll('\\', '/'), root), 'utf8'))
}

it.each([[true, true, false], [true, false, true], [false, false, false], [false, true, false]])(
  'enabled=%s, panelOpen=%s allows=%s', (enabled, panelOpen, allowed) => {
    expect(fxGateAllows({ enabled, panelOpen })).toBe(allowed)
  })

it('registers the chart effect once, preserving order and rejecting duplicate ids', () => {
  expect(KLINE_POP_MANIFEST).toMatchObject({ id: 'kline-pop', host: 'chart', scope: 'training-advance', switchKey: 'trainer_kline_pop_motion' })
  const second = { ...KLINE_POP_MANIFEST, id: 'another' }
  const registry = createFxRegistry([KLINE_POP_MANIFEST, second])
  expect(createFxRegistry([KLINE_POP_MANIFEST]).get('kline-pop')).toEqual(KLINE_POP_MANIFEST)
  expect(registry.get('missing')).toBeUndefined()
  expect(registry.list()).toEqual([KLINE_POP_MANIFEST, second])
  expect(() => createFxRegistry([KLINE_POP_MANIFEST, second, KLINE_POP_MANIFEST])).toThrow(/kline-pop/)
})

it('uses a single finite document time for every track and leaves invalid clocks alone', () => {
  let time = 0
  const clock = documentFxClock({ timeline: { get currentTime() { return time++ } } } as Document)
  const tracks = [{ startTime: null }, { startTime: null }] as Animation[]
  clock.startAll(tracks)
  expect(tracks.map(track => track.startTime)).toEqual([0, 0])
  expect(time).toBe(1)
  for (const value of [NaN, Infinity, null, '1']) {
    const invalid = documentFxClock({ timeline: { currentTime: value } } as unknown as Document)
    expect(invalid.now()).toBeNull()
    invalid.startAll(tracks)
    expect(tracks.map(track => track.startTime)).toEqual([0, 0])
  }
  expect(documentFxClock(undefined).now()).toBeNull()
})

describe('chart slot and frame ownership', () => {
  afterEach(() => vi.unstubAllGlobals())
  function setup(anchors: (string | null)[]) {
    const queue = new Map<number, () => void>()
    let id = 0
    vi.stubGlobal('requestAnimationFrame', (task: () => void) => { queue.set(++id, task); return id })
    vi.stubGlobal('cancelAnimationFrame', (token: number) => queue.delete(token))
    const tick = () => { const frames = [...queue.values()]; queue.clear(); frames.forEach(task => task()) }
    const pane = { ownerDocument: { timeline: { currentTime: 17 } } } as Element
    const project = vi.fn(() => { const anchor = anchors.shift(); return anchor ? { pane, anchor } : null })
    const remove = vi.fn(), play = vi.fn((_chart: ChartFxSurface, _p: FxAnchor, _payload: string, _ctx: ChartFxRunContext) => remove)
    const host = createChartFxHost({ manifest: KLINE_POP_MANIFEST, project, play })
    const start = () => host.start({} as ChartFxSurface, 'day', 'payload')
    return { host, start, tick, project, play, remove }
  }
  it('keeps a running track through an accepted re-anchor before the second frame, but not a missing candle', async () => {
    const { project, play, tick, remove } = setup(['a', 'b', 'b', null])
    const move = vi.fn(() => true)
    const host = createChartFxHost({ manifest: KLINE_POP_MANIFEST, project, play, playOnFirstProjection: true, reanchor: move })
    host.start({} as ChartFxSurface, 'day', 'payload')
    await Promise.resolve(); tick(); host.reanchor(); await Promise.resolve(); tick()
    expect(host.playing).toBe(true); expect(play).toHaveBeenCalledTimes(1)
    expect(move).toHaveBeenCalledWith(expect.objectContaining({ anchor: 'b' }))
    host.reanchor(); await Promise.resolve()
    expect(host.busy).toBe(false); expect(remove).toHaveBeenCalledTimes(1)
    host.reanchor(); await Promise.resolve(); expect(project).toHaveBeenCalledTimes(4)
  })
  it('samples in a microtask, waits two frames, and ignores a stale finish', async () => {
    const { host, start, tick, project, play, remove } = setup(['a', 'a', 'b', 'b'])
    start(); expect(host.busy).toBe(true); expect(project).not.toHaveBeenCalled()
    await Promise.resolve(); tick(); expect(project).toHaveBeenCalledTimes(1); expect(host.playing).toBe(false)
    tick(); expect(host.playing).toBe(true)
    const ctx = play.mock.calls[0]![3]
    expect(ctx.clock.now()).toBe(17)
    start(); expect(remove).toHaveBeenCalledTimes(1); expect(host.busy).toBe(false)
    start(); await Promise.resolve(); tick(); tick()
    ctx.finish(); expect(host.playing).toBe(true)
    play.mock.calls[1]![3].finish(); host.cancel(); expect(remove).toHaveBeenCalledTimes(2)
  })
  it.each([['b', true], ['c', false], [null, false]] as const)('allows only one re-anchor: third=%s', async (third, plays) => {
    const { host, start, tick, project } = setup(['a', 'b', third])
    start(); await Promise.resolve(); tick(); tick()
    expect(project).toHaveBeenCalledTimes(2); expect(host.playing).toBe(false)
    tick(); tick(); expect(project).toHaveBeenCalledTimes(3)
    expect(host.playing).toBe(plays); expect(host.busy).toBe(plays)
  })
  it('does not queue a replacement or revive a cancelled confirmation frame', async () => {
    const { host, start, tick, project, play } = setup(['a', null])
    start(); start(); await Promise.resolve(); expect(project).not.toHaveBeenCalled()
    start(); await Promise.resolve(); tick(); host.cancel(); tick()
    expect(project).toHaveBeenCalledTimes(1); expect(play).not.toHaveBeenCalled()
  })
})

it('uses only the application motion preference', () => {
  const pop = readFileSync(new URL('../../web/src/klinePop.ts', import.meta.url), 'utf8')
  for (const source of [...sources('fx'), ...sources('chartfx'), ...sources('characterfx'), pop]) {
    expect(source).not.toMatch(/prefers-reduced-motion|matchMedia/)
  }
})
it('implements the character host with the shared slot, clock, gate, and cancellable expression effect', () => {
  const host = readFileSync(new URL('../../web/src/characterfx/host.ts', import.meta.url), 'utf8')
  const kitten = readFileSync(new URL('../../web/src/characterfx/kitten.ts', import.meta.url), 'utf8')
  expect(host).toContain('createFxSlot()'); expect(host).toContain('documentFxClock(mount.ownerDocument)')
  expect(kitten).toContain("host: 'character'"); expect(kitten).toContain("scope: 'session-overlay'")
  expect(kitten).toContain("switchKey: 'trainer_kitten_motion'"); expect(kitten).toContain('context.clock.startAll(animations)')
  expect(kitten).toContain('animation.cancel()'); expect(kitten).not.toMatch(/createOverlay|overrideIndicator|setStyles/)
})
