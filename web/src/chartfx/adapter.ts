import type { BarSpace, CandleStyle, Chart, Coordinate, Point } from 'klinecharts'
import type { Bar } from '../api'
import type { FxAnchor } from '../fx'

export type ChartFxSurface = Pick<Chart, 'getDom' | 'getDataList' | 'getBarSpace' | 'getStyles'> & {
  convertToPixel(point: Partial<Point>, filter: Parameters<Chart['convertToPixel']>[1]): Partial<Coordinate>
}

export type PricePixels = Pick<Bar, 'open' | 'close' | 'high' | 'low'>
export interface CandleBox { left: number; width: number; wickX: number; top: number; height: number; bodyTop: number; bodyHeight: number }

export function candleBox(x: number, { gapBar, halfGapBar }: Pick<BarSpace, 'gapBar' | 'halfGapBar'>, y: PricePixels): CandleBox {
  const left = Math.round(x - halfGapBar), width = gapBar + (gapBar % 2 === 0 ? 1 : 0)
  const top = Math.min(y.high, y.low), bodyTop = Math.min(y.open, y.close) - top, bodyHeight = Math.max(1, Math.abs(y.open - y.close))
  return { left, width, wickX: Math.round(x) - left, top, height: Math.max(Math.abs(y.high - y.low), bodyTop + bodyHeight), bodyTop, bodyHeight }
}

export interface ChartFxProjection extends FxAnchor {
  pane: HTMLElement
  anchor: string
  box: CandleBox
  y: PricePixels
  bar: Bar
  prevClose: number | undefined
}

export function projectCandle(chart: ChartFxSurface, date: string, follow = false): ChartFxProjection | null {
  const paneId = 'candle_pane', pane = chart.getDom(paneId, 'main'), data = chart.getDataList()
  if (!pane?.isConnected) return null
  // 新票只认末柱；旧轨按披露日反查，不能假设滚动窗口长度或前复权前的坐标不变。
  let index = data.length - 1
  for (; index >= 0; index--) {
    const item = data[index] as typeof data[number] & Bar
    if ((item.periodEndDate ?? item.date) === date) break
    if (!follow) return null
  }
  const bar = data[index] as (typeof data[number] & Bar) | undefined
  if (!bar) return null
  const x = chart.convertToPixel({ dataIndex: index }, { paneId }).x
  const py = (value: number) => chart.convertToPixel({ value }, { paneId, absolute: true }).y ?? NaN
  const space = chart.getBarSpace(), y = { open: py(bar.open), close: py(bar.close), high: py(bar.high), low: py(bar.low) }
  if (x == null || ![x, ...Object.values(y), space.gapBar, space.halfGapBar].every(Number.isFinite) || space.gapBar < 1) return null
  const box = candleBox(x, space, y), rect = pane.getBoundingClientRect()
  if (box.left < 0 || box.left + box.width > rect.width || box.top < 0 || box.top + box.height > rect.height) return null
  // 挂在 main，页面位置即 rect 原点 + 投影。窗格移动和轴改标尺都须重新核锚。
  const anchor = [rect.x, rect.y, rect.width, rect.height, x, ...Object.values(y), space.gapBar, space.halfGapBar].join('/')
  return { pane, anchor, box, y, bar, prevClose: data[index - 1]?.close }
}

export function paneBackground(pane: HTMLElement): string | null {
  for (let el: HTMLElement | null = pane; el; el = el.parentElement) {
    const color = getComputedStyle(el).backgroundColor
    if (color && color !== 'transparent' && !/^rgba\(.*?,\s*0\)$/.test(color)) return color
  }
  return null
}

export function candlePaint(chart: ChartFxSurface, pane: HTMLElement): { background: string; colors: CandleStyle['bar']; type: string } | null {
  const background = paneBackground(pane), { bar: colors, type } = chart.getStyles().candle
  if (!background || !type.startsWith('candle_')) return null
  return { background, colors, type }
}
