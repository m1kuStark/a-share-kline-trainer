import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { popTargets, KLINE_POP_DURATION, KLINE_POP_Q_FRAMES, burstPlan, burstStrength, closedLimitSide, evolveKeyframes, popGeometry, shouldPopKline, type PopContext } from '../../web/src/klinePop'
import { limitPctFor, limitPriceCents } from '../src/train/limit-up.js'

// 同股同日的两份合成源；价格可全量重算，时间键不能变。
const source = (count: number, start = 0, price = 83) => Array.from({ length: count }, (_, i) => ({
  date: new Date(Date.UTC(2020, 0, 1 + start + i)).toISOString().slice(0, 10), close: price,
}))
const feed = { trainingId: 17, timeframe: '1D', priceMirror: false } as const
const a = source(120), b = source(121, 0, 121)
const live: PopContext = { ...feed, advanceDate: b.at(-1)!.date }

describe('一次真实推进，只新增一个时间键', () => {
  it('1040 → 1040：前复权修价并左裁一根', () => {
    const before = source(1040), after = source(1040, 1, 121)
    expect(shouldPopKline(before, after, feed, { ...live, advanceDate: after.at(-1)!.date })).toBe(true)
  })
  it('120 → 121：前缀逐键匹配，不比价格', () => {
    expect(shouldPopKline(a, b, feed, live)).toBe(true)
    expect(shouldPopKline(a, b.map((bar, i) => i === 60 ? { ...bar, date: '错键' } : bar), feed, live)).toBe(false)
  })
  it('不把首屏、同日刷新、补历史前插、跨两根、错误推进日当新增', () => {
    for (const [before, after] of [[[], b], [[], a.slice(0, 1)], [a, source(120, 0, 121)], [a, source(121, -1)], [a, source(122)], [a, source(119, 2)]]) {
      expect(shouldPopKline(before!, after!, feed, { ...live, advanceDate: after!.at(-1)!.date })).toBe(false)
    }
    expect(shouldPopKline(a, b, feed, { ...live, advanceDate: a.at(-1)!.date })).toBe(false)
    expect(shouldPopKline(a, b, null, live)).toBe(false)
  })
  it.each(['1W', '1M'] as const)('%s 用涵盖交易日匹配前缀及票据，同一聚合桶更新不播', timeframe => {
    const old = [{ date: '2025-01-01', periodEndDate: '2025-01-03' }]
    const next = [...old, { date: '2025-02-01', periodEndDate: '2025-02-04' }]
    const identity = { ...feed, timeframe }, context = { ...identity, advanceDate: '2025-02-04' }
    expect(shouldPopKline(old, next, identity, context)).toBe(true)
    expect(shouldPopKline(old, [{ ...old[0]!, periodEndDate: '2025-01-02' }, next[1]!], identity, context)).toBe(false)
    expect(shouldPopKline(old, [old[0]!, { ...next[1]!, date: old[0]!.date }], identity, context)).toBe(false)
    expect(shouldPopKline(old, next, identity, { ...context, advanceDate: '2025-02-01' })).toBe(false)
  })
  it.each(Object.entries({ '无票据': { advanceDate: null }, '换会话': { trainingId: 18 }, '切周期': { timeframe: '1W' },
    '镜像切换': { priceMirror: true }, '独立预览': { standalone: true }, '只读': { readOnly: true },
    '回放视图': { replayView: true }, '恢复中': { restoring: true }, '已卸载': { disposed: true },
  } satisfies Record<string, Partial<PopContext>>))('%s 即使形状完全匹配也不播', (_name, override) => {
    expect(shouldPopKline(a, b, feed, { ...live, ...override })).toBe(false)
  })
  it('同一交易日的 A/B 源修价不播；合法新增不依赖整段历史价格', () => {
    const changeSource = (rows: typeof a, up: boolean) => rows.map(bar => ({ date: bar.date, ...(up ? { open: 94, high: 154, low: 79, close: 121 } : { open: 107, high: 139, low: 71, close: 83 }) }))
    const down = changeSource(a, false), up = changeSource(a, true)
    expect(shouldPopKline(down, up, feed, { ...live, advanceDate: up.at(-1)!.date })).toBe(false)
    expect(shouldPopKline(down, changeSource(b, true), feed, live)).toBe(true)
  })
  it('镜像稳定后可以播放，非训练实例不能接票', () => {
    expect(shouldPopKline(a, b, { ...feed, priceMirror: true }, { ...live, priceMirror: true })).toBe(true)
    expect(shouldPopKline(a, b, { ...feed, trainingId: undefined }, { ...live, trainingId: undefined })).toBe(false)
  })
})

it('实体宽按 gapBar 奇偶取整，影线锚在 x，十字星至少占一像素', () => {
  const prices = { open: 16, close: 24, high: 11, low: 30 }
  expect(popGeometry(40.4, { gapBar: 5, halfGapBar: 2 }, prices)).toEqual({ left: 38, width: 5, wickX: 2, top: 11, height: 19, bodyTop: 5, bodyHeight: 8 })
  expect(popGeometry(40.6, { gapBar: 14, halfGapBar: 7 }, { open: 30, close: 30, high: 30, low: 30 })).toEqual({ left: 34, width: 15, wickX: 7, top: 30, height: 1, bodyTop: 0, bodyHeight: 1 })
})
it('Q 弹用五个起落关键帧，460ms 回到原大', () => {
  expect(KLINE_POP_Q_FRAMES.map(f => f.transform)).toEqual([.18, 1.16, .94, 1.06, .98, 1].map(s => `scale(${s})`))
  expect(KLINE_POP_Q_FRAMES.map(f => f.offset)).toEqual([0, .30, .52, .70, .86, 1])
  expect(KLINE_POP_Q_FRAMES.map(f => f.easing)).toEqual(['cubic-bezier(.12,.82,.24,1)', ...Array(5).fill('ease-in-out')])
  expect(KLINE_POP_DURATION).toBe(460); expect(KLINE_POP_DURATION).toBeLessThanOrEqual(500)
})

describe('开 → 收演进以屏幕坐标为准', () => {
  it.each([
    { open: 24, close: 16, origin: 'center bottom' },
    { open: 16, close: 24, origin: 'center top' },
    { open: 20, close: 20, origin: 'center top' },
  ])('实体固定开盘边，头部从 $open 到 $close，不折返', ({ open, close, origin }) => {
    const y = { open, close, high: 11, low: 30 }, box = popGeometry(40, { gapBar: 5, halfGapBar: 2 }, y)
    const p = evolveKeyframes(box, y)
    expect(p.bodyOrigin).toBe(origin)
    expect(box.top + box.bodyTop + (origin === 'center bottom' ? box.bodyHeight : 0)).toBe(open)
    expect(p.grow.map(f => f.transform)).toEqual(['scaleY(0)', 'scaleY(1)'])
    expect(p.headY + box.top).toBe(open)
    expect(p.travel.map(f => f.transform)).toEqual(['translateY(0px)', `translateY(${close - open}px)`])
    expect(p.fade).toEqual([{ offset: 0, opacity: 1 }, { offset: .9, opacity: 1 }, { offset: 1, opacity: 0 }])
    expect(p.timing.duration).toBe(460); expect(p.timing.duration).toBeLessThanOrEqual(500)
    expect(p.timing.easing).toBe('cubic-bezier(.16,.84,.24,1)')
    // x/y 控制点都从 0 向 1 单调排列，实体和头部共享此进度，不越过收盘边。
    const [x1, y1, x2, y2] = p.timing.easing.slice(13, -1).split(',').map(Number)
    for (const controls of [[0, x1!, x2!, 1], [0, y1!, y2!, 1]]) expect(controls).toEqual([...controls].sort((a, b) => a - b))
    expect(p.wicks).toEqual([
      { top: 0, height: box.bodyTop, origin: 'center bottom' },
      { top: box.bodyTop + box.bodyHeight, height: y.low - box.top - box.bodyTop - box.bodyHeight, origin: 'center top' },
    ])
    expect(p.wickTiming).toMatchObject({ delay: 253, duration: 140, fill: 'both' })
    expect(p.wickTiming.delay + p.wickTiming.duration).toBeLessThanOrEqual(p.timing.duration)
  })
  it('四价合一：真实体仍占一像素，头部不挪，不能捏造影线', () => {
    const y = { open: 30, close: 30, high: 30, low: 30 }, box = popGeometry(40, { gapBar: 5, halfGapBar: 2 }, y)
    const p = evolveKeyframes(box, y)
    expect(box.bodyHeight).toBe(1); expect(p.headY).toBe(0)
    expect(p.travel[1]!.transform).toBe('translateY(0px)')
    expect(p.wicks.map(w => [w.top, w.height])).toEqual([[0, 0], [0, 0]])
  })
})
describe('Q 弹颗粒：只用行情价格，不用投影像素', () => {
  const meta = { code: '600519', name: '贵州茅台', date: '2025-01-06' }
  const input = (open: number, close: number, prevClose = 100) => ({ ...meta, bar: { open, close }, prevClose })

  it.each([
    ['600519', '主板', '2025-01-06', 10], ['003001', '深主板', '2025-01-06', 10],
    ['300001', '创业板', '2020-08-23', 10], ['300001', '*ST创业', '2020-08-24', 20], ['301001', '创业板', '2020-08-25', 20],
    ['688001', '科创板', '2025-01-06', 20], ['689009', 'sT科创', '2025-01-06', 20],
    ['430047', '北交所', '2025-01-06', 30], ['830799', 'ST北交', '2025-01-06', 30], ['920001', '北交所', '2025-01-06', 30],
    ['603001', '*sT主板', '2025-01-06', 5], ['002001', 'ST主板', '2025-01-06', 5],
  ] as const)('%s %s %s：上下限 %i%%，差一分都不封板', (code, name, date, pct) => {
    // 前收 10.0451 先取 1005 分；主板上下限分别为 1106 / 905 分，不能直接乘浮点价格。
    const prev = 10.0451, symbol = { code, name, date }
    if (pct !== 5) expect(limitPctFor(code, date)).toBe(pct) // 服务端筛选排除 ST；只有主板 ST 覆盖为 5%。
    for (const [signedPct, side] of [[pct, 'up'], [-pct, 'down']] as const) {
      const cents = limitPriceCents(prev, signedPct)
      expect(closedLimitSide(prev, cents / 100, symbol)).toBe(side)
      for (const off of [-1, 1]) expect(closedLimitSide(prev, (cents + off) / 100, symbol)).toBeNull()
    }
  })
  it('缺少标的资料、未知板块、无效日期或价格都不能封板', () => {
    for (const override of [{ code: undefined }, { code: '510300' }, { name: null }, { name: ' ' }, { date: undefined }, { date: '2025-02-30' }]) {
      expect(closedLimitSide(100, 110, { ...meta, ...override })).toBeNull()
    }
    for (const prev of [undefined, null, 0, -1, NaN, Infinity]) expect(closedLimitSide(prev, 110, meta)).toBeNull()
    for (const close of [NaN, Infinity]) expect(closedLimitSide(100, close, meta)).toBeNull()
  })
  it('按 |收－开| / 前收单调增强；零实体守下限，达到 6% 后封顶', () => {
    for (const [body, expected] of [[0, .35], [.6, .415], [3, .675], [6, 1], [8, 1]]) {
      for (const sign of [-1, 1]) expect(burstStrength(input(80, 80 + sign * body))).toBeCloseTo(expected, 10)
    }
    expect(burstStrength({ ...input(107, 110), code: undefined, name: undefined })).toBeCloseTo(.675)
    expect(burstStrength({ ...input(100, 103), prevClose: undefined })).toBe(.35)
    expect(burstStrength(input(NaN, 103))).toBe(.35)
  })
  it.each([
    [100, 100.6, .415, 7, 12, 2.83, 1.532, 16.98, 7.905],
    [100, 103, .675, 9, 15, 3.35, 1.74, 20.1, 9.725],
    [110, 110, 1, 11, 20, 4, 2, 24, 12], // 一字涨停：实体为零也拉满。
    [90, 90, 1, 11, 20, 4, 2, 24, 12],   // 一字跌停同样拉满。
  ])('开 %f 收 %f：两圈粒子按强度缩放，错峰收在 356ms 内', (open, close, strength, n, m, size, mistSize, flight, mistFlight) => {
    const plan = burstPlan(input(open, close))
    expect(plan.strength).toBeCloseTo(strength, 10)
    for (const [particles, count, start, expectedSize, distance, cycle, stagger, duration] of [
      [plan.drops, n, 200, size, flight, 3, 14, 190], [plan.mist, m, 20, mistSize, mistFlight, 2, 10, 120],
    ] as const) {
      expect(particles).toHaveLength(count)
      particles.forEach((p, i) => {
        const angleError = Math.abs(((p.angle - (start + i * 360 / count) + 540) % 360) - 180)
        expect(angleError).toBeLessThanOrEqual(particles === plan.mist ? 1e-8 : 6)
        expect(p.size).toBeCloseTo(expectedSize, 10); expect(p.distance).toBeCloseTo(distance, 10)
        expect(p.delay).toBe(138 + i % cycle * stagger); expect(p.duration).toBe(duration)
        expect(p.delay + p.duration).toBeLessThanOrEqual(356)
      })
    }
    expect(KLINE_POP_DURATION).toBe(460)
  })
})

it('独立偏好默认开，只有 0 关闭，读写真正的存储键', () => {
  const text = readFileSync(new URL('../../web/src/appSettings.ts', import.meta.url), 'utf8')
  const start = text.indexOf('const KLINE_POP_MOTION_STORAGE_KEY'), end = text.indexOf('export const appKlinePopMotion')
  expect(start).toBeGreaterThanOrEqual(0); expect(end).toBeGreaterThan(start)
  const prefs = {} as Pick<typeof import('../../web/src/appSettings'), 'readKlinePopMotionPref' | 'writeKlinePopMotionPref'>
  new Function('exports', ts.transpile(text.slice(start, end), { module: ts.ModuleKind.CommonJS }))(prefs)
  const values = new Map<string, string>(), storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v) } }
  expect(prefs.readKlinePopMotionPref(storage)).toBe(true)
  values.set('trainer_kline_pop_motion', 'invalid'); expect(prefs.readKlinePopMotionPref(storage)).toBe(true)
  for (const on of [false, true]) {
    prefs.writeKlinePopMotionPref(storage, on)
    expect(values.get('trainer_kline_pop_motion')).toBe(on ? '1' : '0'); expect(prefs.readKlinePopMotionPref(storage)).toBe(on)
  }
})

describe('周推进的已确认收盘批次', () => {
  const daily = (...days: string[]) => days.map(date => ({date}))
  const closes = ['2026-04-16','2026-04-17']
  const before = daily('2026-04-13','2026-04-14','2026-04-15')
  const context = { ...feed, advanceDate: closes[1], weekCloses: closes }
  it('周推进只取已收盘增量，短周、左裁和跨空周不补齐五根', () => {
    for (const trim of [0,1,2]) {
      const next = [...before.slice(trim), ...daily(...closes)]
      expect(popTargets(before,next,feed,context)).toEqual(closes)
    }
    const short = ['2026-04-27','2026-04-28','2026-04-29']
    expect(popTargets(before,[...before,...daily(...short)],feed,{...context,advanceDate:short[2],weekCloses:short})).toEqual(short)
  })
  it('周线收完原柱与进入下一周都只动目标柱，普通刷新不复用', () => {
    const week = { ...feed, timeframe:'1W' as const }
    const start = [{date:'2026-04-06',periodEndDate:'2026-04-10'},{date:'2026-04-13',periodEndDate:'2026-04-15'}]
    const finish = [start[0]!,{date:'2026-04-13',periodEndDate:'2026-04-17'}]
    const ctx = {...context,...week}
    expect(popTargets(start,finish,week,ctx)).toEqual(['2026-04-17'])
    expect(popTargets(start,finish,week,{...ctx,weekCloses:undefined})).toEqual([])
    expect(popTargets(finish,finish,week,ctx)).toEqual([])
    const end = {date:'2026-04-20',periodEndDate:'2026-04-21'}
    expect(popTargets(finish,[finish[1]!,end],week,{...ctx,weekCloses:['2026-04-20','2026-04-21'],advanceDate:'2026-04-21'})).toEqual(['2026-04-21'])
    expect(popTargets(start,[{...start[0]!,periodEndDate:'2026-04-09'},finish[1]!],week,ctx)).toEqual([])
  })
  it('时间遮蔽的周线只用披露桶键投影，不把平移日当周界', () => {
    const week = { ...feed, timeframe:'1W' as const }
    const ctx = {...week,weekCloses:['2026-07-05','2026-07-06'],advanceDate:'2026-07-06', labelOnly:true}
    const old = daily('2026-06-27','2026-07-04')
    expect(popTargets(old,old,week,ctx)).toEqual(['2026-07-04'])
    expect(popTargets(old,old,week,{...ctx,labelOnly:false})).toEqual([])
    // Correct console cursor, but a stale displayed weekly tail. Never paint
    // the last visible week merely because the daily feed advanced.
    expect(popTargets(old,old,week,{...ctx,weekCloses:['2026-07-13'],advanceDate:'2026-07-13'})).toEqual([])
    expect(popTargets(old,[...old,...daily('2026-07-11')],week,{...ctx,weekCloses:['2026-07-12'],advanceDate:'2026-07-12'})).toEqual(['2026-07-11'])
  })
  it('没有周推进凭据、前缀错位、越界、回放或过期日期时不补播', () => {
    const next = [...before,...daily(...closes)]
    for (const row of [{weekCloses:undefined},{weekCloses:[]},{weekCloses:closes.slice(-1)},{advanceDate:closes[0]},
      {trainingId:44},{readOnly:true},{standalone:true},{priceMirror:true},{replayView:true},{disposed:true},{restoring:true}]) {
      expect(popTargets(before,next,feed,{...context,...row})).toEqual([])
    }
    expect(popTargets(before,[...daily('2026-04-12'),...next.slice(1)],feed,context)).toEqual([])
    expect(popTargets(before,[...before,...daily(closes[1]!,closes[1]!)],feed,context)).toEqual([])
    const extra = source(8,2500)
    expect(popTargets(before,[...before,...extra],feed,{...context,weekCloses:extra.map(x=>x.date),advanceDate:extra.at(-1)!.date})).toEqual([])
  })
})
