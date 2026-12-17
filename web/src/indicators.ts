import { registerIndicator } from 'klinecharts'

// THEME-CUSTOM-01：MACD 柱的涨跌配色由 KlineChart 注入。本模块保持零外部依赖
// （server/test/kdj-indicator.test.ts 的隔离加载器只放行 klinecharts），未注入时用 1.4.0 经典三色。
export interface IndicatorBarPalette { up: string; down: string; flat: string }
let barPalette: IndicatorBarPalette = { up: '#ef4444', down: '#16a34a', flat: '#94a3b8' }
export function setIndicatorBarPalette(palette: IndicatorBarPalette): void { barPalette = palette }

/** Shared by the built-in indicator and the workspace reference pane. Seed on the first disclosed bar. */
export interface MacdPoint { dif:number; dea:number; macd:number }
export function chartMacd(bars:readonly {close?:number}[], [fast, slow, signal]:readonly number[] = [12,26,9]): MacdPoint[] {
  let emaFast = Number.NaN, emaSlow = Number.NaN, dea = Number.NaN
  return bars.map(bar => {
    const close = bar.close ?? 0
    emaFast = Number.isNaN(emaFast) ? close : (2 * close + (fast - 1) * emaFast) / (fast + 1)
    emaSlow = Number.isNaN(emaSlow) ? close : (2 * close + (slow - 1) * emaSlow) / (slow + 1)
    const dif = emaFast - emaSlow
    dea = Number.isNaN(dea) ? dif : (2 * dif + (signal - 1) * dea) / (signal + 1)
    return { dif, dea, macd: (dif - dea) * 2 }
  })
}
/** 月轴 9/3/3 原生口径下自首柱起的平价柱没有读数，三线为 null（图表库不画线、图例显示「--」）。 */
export interface KdjPoint { k: number | null; d: number | null; j: number | null }

// 通达信 APP 标准 MACD：柱体一律实心、红正绿负（不用内置的"增空减实"描边画法），
// DIF / DEA 的线与图例共享窗格的主题色。
registerIndicator({
  name: 'MACD',
  shortName: 'MACD',
  calcParams: [12, 26, 9],
  figures: [
    { key: 'dif', title: 'DIF: ', type: 'line' },
    { key: 'dea', title: 'DEA: ', type: 'line' },
    {
      key: 'macd',
      title: 'MACD: ',
      type: 'bar',
      baseValue: 0,
      // 柱体宽度＝库默认（halfGapBar*2）的 2/5（用户口径 2026-09-06：红绿柱太粗）
      attrs: ({ barSpace }) => ({ width: Math.max(1, barSpace.halfGapBar * 2 * 0.4) }),
      styles: ({ data }) => {
        const macd = (data.current as unknown as MacdPoint | undefined)?.macd ?? 0
        const color = macd > 0 ? barPalette.up : macd < 0 ? barPalette.down : barPalette.flat
        return { style: 'fill', color, borderColor: color }
      },
    },
  ],
  calc: (dataList, indicator) => chartMacd(dataList, indicator.calcParams as number[]),
})

// KDJ 窗口不足取已有柱，平价 RSV 回退为 100。
// 显式月轴 9/3/3 按通达信原生口径（V7.71 两张月表与一张归档月表逐行实证，M9-NATIVE-PARITY-01）：
// 自首柱起的平价柱三线为空，首个有价差的柱以该柱 RSV 同时起算 K/D，之后逐步按单精度求值，
// 平滑写成「前值×2 取单精度后除以 3」与「新值除以 3 取单精度」两项相加再取单精度；
// 显式日轴 9/3/3 首根有价差时同样以该根 RSV 同时起算 K/D，其余保持双精度
// （V7.71 001246 日表 42 根逐格实证；单精度与双精度在该表上区分不出，精度不改）；
// 周线、其他参数、未标周期的行情与平价首柱保留原先从 50 平滑的双精度规则（首柱平价的日线之后也不重新起算），
// 不从稀疏日期推测周期。
export function computeKdj(bars: Array<{ high?: number; low?: number; close?: number; chartTimeframe?: unknown }>, params: number[]): KdjPoint[] {
  const [window, kPeriod, dPeriod] = params
  const nativeParams = window === 9 && kPeriod === 3 && dPeriod === 3
  const nativeMonthly = bars[0]?.chartTimeframe === '1M' && nativeParams
  const seedDailyFromRsv = bars[0]?.chartTimeframe === '1D' && nativeParams
  const f = Math.fround
  let k = 50
  let d = 50
  let seeded = false
  return bars.map((bar, index) => {
    const from = Math.max(0, index - window + 1)
    let highest = -Number.MAX_VALUE
    let lowest = Number.MAX_VALUE
    for (let i = from; i <= index; i++) {
      highest = Math.max(highest, bars[i].high ?? 0)
      lowest = Math.min(lowest, bars[i].low ?? 0)
    }
    const close = bar.close ?? 0
    if (nativeMonthly) {
      const low = f(lowest), span = f(f(highest) - low)
      if (!seeded && span === 0) return { k: null, d: null, j: null }
      const rsv = span === 0 ? 100 : f(f(100 * f(f(close) - low)) / span)
      if (!seeded) {
        k = rsv
        d = rsv
        seeded = true
      } else {
        k = f(f(f((kPeriod - 1) * k) / kPeriod) + f(rsv / kPeriod))
        d = f(f(f((dPeriod - 1) * d) / dPeriod) + f(k / dPeriod))
      }
      return { k, d, j: f(f(3 * k) - f(2 * d)) }
    }
    const range = highest - lowest
    const rsv = range === 0 ? 100 : ((close - lowest) / range) * 100
    if (seedDailyFromRsv && index === 0 && range !== 0) {
      k = rsv
      d = rsv
    } else {
      k = (rsv + (kPeriod - 1) * k) / kPeriod
      d = (k + (dPeriod - 1) * d) / dPeriod
    }
    return { k, d, j: 3 * k - 2 * d }
  })
}

// K/D/J 共用窗格主题色；不改变 RSV/SMA 的计算。
registerIndicator({
  name: 'KDJ',
  shortName: 'KDJ',
  calcParams: [9, 3, 3],
  figures: [
    { key: 'k', title: 'K: ', type: 'line' },
    { key: 'd', title: 'D: ', type: 'line' },
    { key: 'j', title: 'J: ', type: 'line' },
  ],
  calc: (dataList, indicator) => computeKdj(dataList, indicator.calcParams as number[]),
})
