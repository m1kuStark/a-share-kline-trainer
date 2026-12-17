import { computed, ref } from 'vue'
import type { CandleTooltipLegendsCustomCallback, DeepPartial, Styles } from 'klinecharts'
import {
  LEGACY_THEME_KEY, PRESETS, PRESET_ORDER, THEME_STATE_KEY,
  type ChartOverride,
  defaultThemeState, hexToHsl, hslToHex, isHexColor, migrateLegacyTheme, normalizeHex,
  parseThemeState, presetMode, resolveTokens, serializeThemeState,
  type ChartLineKey, type ChartPalette, type ChartScalarKey, type PresetId, type ThemeOverrides, type ThemeState, type ThemeTokens,
} from './themeTokens'
import { applyMaPresetColors, resetMaCustomColors } from './maSettings'

export type UiTheme = 'light' | 'dark'
export type { ChartLineKey, ChartPalette, ChartScalarKey, PresetId, ThemeState, ThemeTokens }
export { PRESETS, PRESET_ORDER }

// THEME-CUSTOM-01：主题状态只存本机浏览器（localStorage），不写服务端、不进录像契约。
// 默认深色：用户反馈浅色下均线与 MACD 不明显、眼睛不适
function loadThemeState(): ThemeState {
  if (typeof localStorage === 'undefined') return defaultThemeState()
  const raw = localStorage.getItem(THEME_STATE_KEY)
  if (raw !== null && raw !== '') return parseThemeState(raw)
  const legacy = localStorage.getItem(LEGACY_THEME_KEY)
  return legacy === 'light' || legacy === 'dark' ? migrateLegacyTheme(legacy) : defaultThemeState()
}

export const themeState = ref<ThemeState>(loadThemeState())
export const tokens = computed<ThemeTokens>(() => resolveTokens(themeState.value))
// 既有 watch(theme, ...) 与顶栏切换按模式工作；模式由当前预设决定
export const theme = ref<UiTheme>(presetMode(themeState.value.presetId))

// 用户画线默认黄色（口径：上轮 M3 拍板沿用）：深浅主题下均可读；
// 引擎标记 bsMark/costLine 逐 figure 显式样式，不受全局 overlay 默认影响
export const DRAW_DEFAULT_COLOR = '#f5c343'
// 锚点常态/选中态样式常量（同源：chartStyles 全局默认与多选选中标识两处必须引用同一值）。
// 多选选中标识＝锚点呈选中态（变大变亮），线体颜色绝不变动（用户 D4 验收拍板：变色会与用户自定义颜色冲突）
// 用户 m00798：画线端点不得盖住 K 线，常态 8px、选中态 11px，接近价格尺的小圆点。
export const DRAW_POINT_DEFAULT = { color: DRAW_DEFAULT_COLOR, borderColor: '#ffffff', borderSize: 1, radius: 3 }
export const DRAW_POINT_ACTIVE = { color: DRAW_DEFAULT_COLOR, borderColor: '#ffffff', borderSize: 1, radius: 4.5 }

// 主图图例（candle tooltip）M6-03 起不再显示开高低收——OHLC 与涨幅并入悬浮信息卡
// （停留 1 秒触发，KlineChart 内实现）；左上角只剩 MA(25,60,144) 数值（库内 indicator
// tooltip legend 渲染，默认 showRule 'always'，不受 candle legend 模板影响）。
const candleLegendTemplate: CandleTooltipLegendsCustomCallback = () => []

// klinecharts uses each indicator figure's line color for its legend as well.
export function builtinLineStyles(name: 'MACD' | 'KDJ', mode: UiTheme) {
  const palette = name === 'MACD' ? tokensFor(mode).chart.macd : tokensFor(mode).chart.kdj
  return { lines: palette.map(color => ({ color })) }
}

const CHART_CSS_VARS = ['--color-up-chart', '--color-down-chart', '--color-flat-chart', '--chart-background'] as const
const ACCENT_CSS_VARS = ['--color-accent', '--color-accent-indicator', '--color-accent-text', '--color-accent-tint', '--color-accent-fill', '--focus-ring-color'] as const

export function applyThemeClass(): void {
  const mode = theme.value
  document.body.classList.toggle('dark', mode === 'dark')
  const pristine = isClassicPristine(mode)
  document.body.classList.toggle('theme-custom', !pristine)
  const style = document.body.style
  if (pristine) {
    // 经典预设零漂移：撤掉本层写过的变量，交回样式表既有定义
    for (const key of CHART_CSS_VARS) style.removeProperty(key)
  } else {
    const chart = tokensFor(mode).chart
    style.setProperty('--color-up-chart', chart.up)
    style.setProperty('--color-down-chart', chart.down)
    style.setProperty('--color-flat-chart', chart.flat)
    style.setProperty('--chart-background', chart.background)
  }
  const accent = themeState.value.overrides.accent
  if (accent && isHexColor(accent)) {
    const hex = normalizeHex(accent)
    const hsl = hexToHsl(hex)
    style.setProperty('--color-accent', hex)
    style.setProperty('--color-accent-indicator', hex)
    style.setProperty('--color-accent-text', hslToHex({ h: hsl.h, s: hsl.s, l: Math.max(12, hsl.l - 22) }))
    style.setProperty('--color-accent-tint', hslToHex({ h: hsl.h, s: Math.min(hsl.s, 40), l: 94 }))
    style.setProperty('--color-accent-fill', hslToHex({ h: hsl.h, s: hsl.s, l: Math.max(18, hsl.l - 10) }))
    style.setProperty('--focus-ring-color', hex)
  } else {
    for (const key of ACCENT_CSS_VARS) style.removeProperty(key)
  }
}

/**
 * 均线线色与「MA 设置」共用一份数据：主题只把预设色套到未自定义的线上。
 * 写本机失败（隐私模式/配额）不得阻断主题切换本身。
 */
function syncMaLineColors(state: ThemeState, clearCustom: boolean): void {
  const colors = PRESETS[state.presetId].tokens.chart.ma
  try {
    if (clearCustom) resetMaCustomColors(colors)
    else applyMaPresetColors(colors)
  } catch { /* 均线配色未能落盘时保持原值，主题本身已生效 */ }
}

function commit(next: ThemeState, clearMaCustom = false): void {
  themeState.value = next
  theme.value = presetMode(next.presetId)
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(THEME_STATE_KEY, serializeThemeState(next))
    localStorage.setItem(LEGACY_THEME_KEY, presetMode(next.presetId))
  }
  applyThemeClass()
  syncMaLineColors(next, clearMaCustom)
}

export function setPreset(id: PresetId): void {
  const state = themeState.value
  commit({ ...state, presetId: id, lastByMode: { ...state.lastByMode, [presetMode(id)]: id } })
}

export function setChartColor(key: ChartScalarKey, value: string): void {
  if (!isHexColor(value)) return
  const state = themeState.value
  commit({ ...state, overrides: { ...state.overrides, chart: { ...(state.overrides.chart ?? {}), [key]: normalizeHex(value) } } })
}

/** 去掉一个覆盖键；全空则连 chart 对象一起删掉（空覆盖与无覆盖必须等价） */
function pruneOverrides(chart: ChartOverride): ThemeOverrides {
  const overrides = { ...themeState.value.overrides }
  if (Object.keys(chart).length > 0) overrides.chart = chart
  else delete overrides.chart
  return overrides
}

export function clearChartColor(key: ChartScalarKey): void {
  const chart = { ...(themeState.value.overrides.chart ?? {}) }
  delete chart[key]
  commit({ ...themeState.value, overrides: pruneOverrides(chart) })
}

/** 逐线覆盖（MA/MACD/KDJ）：只钉住被改的那一条，其余线换预设时继续跟随 */
export function setChartLineColor(key: ChartLineKey, index: number, value: string): void {
  if (!isHexColor(value)) return
  const state = themeState.value
  const chart = { ...(state.overrides.chart ?? {}) }
  const base = PRESETS[state.presetId].tokens.chart[key]
  // 越界下标不做任何事：既不改色也不写一次 localStorage
  if (!Number.isInteger(index) || index < 0 || index >= base.length) return
  const current = chart[key] ?? base.map(() => null)
  const next = base.map((_, i) => (i === index ? normalizeHex(value) : current[i] ?? null))
  if (key === 'macd') chart.macd = next
  else chart.kdj = next
  commit({ ...state, overrides: { ...state.overrides, chart } })
}

export function clearChartLineColor(key: ChartLineKey, index: number): void {
  const chart = { ...(themeState.value.overrides.chart ?? {}) }
  const existing = chart[key]
  if (!existing || !Number.isInteger(index) || index < 0 || index >= existing.length) return
  const next = existing.map((item, i) => (i === index ? null : item))
  if (next.some(item => item !== null)) {
    if (key === 'macd') chart.macd = next
    else chart.kdj = next
  } else {
    delete chart[key]
  }
  commit({ ...themeState.value, overrides: pruneOverrides(chart) })
}

export function setAccent(value: string): void {
  // 非法值不写状态：否则会被落盘、界面却不生效，刷新后 sanitizeOverrides 再把它丢掉（覆盖静默消失）
  if (!isHexColor(value)) return
  const state = themeState.value
  commit({ ...state, overrides: { ...state.overrides, accent: normalizeHex(value) } })
}

export function clearAccent(): void {
  const state = themeState.value
  const overrides = { ...state.overrides }
  delete overrides.accent
  commit({ ...state, overrides })
}

export function resetOverrides(): void {
  // 「清除全部自定义」含主题页改过的均线线色：清掉自定义标记，回到当前预设色
  commit({ ...themeState.value, overrides: {} }, true)
}

export function resetTheme(): void {
  commit(defaultThemeState(), true)
}

export function toggleTheme(): void {
  const state = themeState.value
  const currentMode = theme.value
  const nextMode: UiTheme = currentMode === 'dark' ? 'light' : 'dark'
  commit({ ...state, presetId: state.lastByMode[nextMode], lastByMode: { ...state.lastByMode, [currentMode]: state.presetId } })
}

/** 指定模式下的最终令牌；非当前模式不带覆盖项，避免把当前自定义带到另一模式 */
function tokensFor(mode: UiTheme): ThemeTokens {
  const state = themeState.value
  const current = presetMode(state.presetId)
  return mode === current
    ? resolveTokens(state)
    : resolveTokens({ ...state, presetId: state.lastByMode[mode], overrides: {} })
}

/** 经典预设且无任何自定义：图表样式输出与 1.4.0 逐值一致 */
function isClassicPristine(mode: UiTheme): boolean {
  const state = themeState.value
  const current = presetMode(state.presetId)
  const presetId = mode === current ? state.presetId : state.lastByMode[mode]
  const overrides = mode === current ? state.overrides : {}
  return presetId === (mode === 'dark' ? 'classic-dark' : 'classic-light') && !hasOverrides(overrides)
}

/** 空 chart 对象与无覆盖等价（clearChartColor 清空最后一项后的状态） */
function hasOverrides(overrides: ThemeOverrides): boolean {
  if (overrides.accent !== undefined) return true
  const chart = overrides.chart
  return chart !== undefined && Object.keys(chart).length > 0
}

export function chartPalette(mode: UiTheme = theme.value): ChartPalette {
  return tokensFor(mode).chart
}

/** phasePriceColor() 等冻结函数返回经典三色哨兵；此处按哨兵映射到当前主题令牌（哨兵集合固定，映射是全函数） */
export function themedDirectionColor(classicColor: string, mode: UiTheme = theme.value): string {
  const palette = chartPalette(mode)
  if (classicColor === '#ef4444') return palette.up
  if (classicColor === '#16a34a') return palette.down
  if (classicColor === '#94a3b8') return palette.flat
  return classicColor
}

// klinecharts v10 Styles：键为 grid/candle/indicator/xAxis/yAxis/separator/crosshair/overlay
export function chartStyles(t: UiTheme): DeepPartial<Styles> {
  const base = classicChartStyles(t)
  return isClassicPristine(t) ? base : applyTokens(base, tokensFor(t), keyActive(t))
}

/**
 * 哪些令牌组允许改写基线样式：非经典预设全部写入；经典预设只写被用户覆盖的那几组。
 * 否则「只改指定项」会被未暴露的键连带改掉（经典深色下改一个网格色，会把网格竖线
 * #202020、candle/indicator tooltip 文字与最新价标记文字一起换掉）。
 */
function keyActive(mode: UiTheme): (key: ChartScalarKey | ChartLineKey) => boolean {
  const state = themeState.value
  const current = presetMode(state.presetId)
  const presetId = mode === current ? state.presetId : state.lastByMode[mode]
  const overrides = mode === current ? state.overrides : {}
  if (presetId !== (mode === 'dark' ? 'classic-dark' : 'classic-light')) return () => true
  return key => {
    const value = (overrides.chart as Record<string, unknown> | undefined)?.[key]
    if (Array.isArray(value)) return value.some(item => item !== null && item !== undefined)
    return value !== undefined
  }
}

function applyTokens(base: DeepPartial<Styles>, themeTokens: ThemeTokens, active: (key: ChartScalarKey | ChartLineKey) => boolean): DeepPartial<Styles> {
  const c = themeTokens.chart
  const styles: DeepPartial<Styles> = { ...base }
  if (active('grid')) {
    styles.grid = { show: true, horizontal: { color: c.grid }, vertical: { color: c.grid } }
    styles.separator = { color: c.grid }
  }
  // 硬口径（用户 2026-12-06 拍板）：任何预设与自定义下都是阳线空心、阴线实心
  const candle = { ...base.candle, type: 'candle_up_stroke' as const }
  const priceMark = { ...base.candle?.priceMark }
  if (active('up') || active('down') || active('flat')) {
    candle.bar = {
      ...base.candle?.bar,
      upColor: c.up, downColor: c.down, noChangeColor: c.flat,
      upBorderColor: c.up, downBorderColor: c.down, noChangeBorderColor: c.flat,
      upWickColor: c.up, downWickColor: c.down, noChangeWickColor: c.flat,
    }
    priceMark.last = { ...base.candle?.priceMark?.last, upColor: c.up, downColor: c.down, noChangeColor: c.flat }
  }
  if (active('axisText')) {
    priceMark.high = { color: c.axisText }
    priceMark.low = { color: c.axisText }
  }
  candle.priceMark = priceMark
  // tooltip 文字与最新价标记文字不是主题可改项：沿用基线，避免「只改一项」时被连带换色
  styles.candle = candle
  // 均线线色由「MA 设置」经 applyMaSettings 逐实例覆盖；这里的全局默认只作兜底，
  // 经典预设下取值与基线逐值相同（零漂移）。
  const indicator = { ...base.indicator, lines: c.ma.map(color => ({ color })) }
  styles.indicator = indicator
  const xAxis = { ...base.xAxis }
  if (active('grid')) { xAxis.axisLine = { color: c.grid }; xAxis.tickLine = { color: c.grid } }
  if (active('axisText')) xAxis.tickText = { color: c.axisText }
  styles.xAxis = xAxis
  const yAxis = { ...base.yAxis }
  if (active('grid')) { yAxis.axisLine = { color: c.grid }; yAxis.tickLine = { ...base.yAxis?.tickLine, color: c.grid } }
  if (active('axisText')) yAxis.tickText = { ...base.yAxis?.tickText, color: c.axisText }
  styles.yAxis = yAxis
  if (active('crosshair')) {
    styles.crosshair = {
      horizontal: { line: { color: c.crosshair }, text: { ...base.crosshair?.horizontal?.text, backgroundColor: c.crosshair } },
      vertical: { line: { color: c.crosshair }, text: { ...base.crosshair?.vertical?.text, backgroundColor: c.crosshair } },
    }
  }
  if (active('draw')) {
    styles.overlay = {
      line: { ...base.overlay?.line, color: c.draw },
      point: { ...base.overlay?.point, color: c.draw, activeColor: c.draw },
    }
  }
  return styles
}

function classicChartStyles(t: UiTheme): DeepPartial<Styles> {
  const dark = t === 'dark'
  const lineColor = dark ? '#292929' : '#e6ebf2'
  const axisText = dark ? '#adadad' : '#7c8ba0'
  const crossColor = dark ? '#727272' : '#7a8ba0'
  const tooltipText = dark ? '#dedede' : '#2c3c50'
  return {
    grid: {
      show: true,
      horizontal: { color: lineColor },
      vertical: { color: dark ? '#202020' : '#eef2f6' },
    },
    separator: { color: lineColor },
    candle: {
      // 通达信经典画法：阳线空心（红框）、阴线实心（绿柱）
      type: 'candle_up_stroke' as const,
      bar: {
        compareRule: 'current_open' as const,
        upColor: '#ef4444', downColor: '#16a34a', noChangeColor: '#94a3b8',
        // 边框与影线必须与填充同色——klinecharts 默认预设是绿涨红跌的边框/影线，
        // 部分覆盖时不会同步，导致阴线包红边、阳线带绿影线
        upBorderColor: '#ef4444', downBorderColor: '#16a34a', noChangeBorderColor: '#94a3b8',
        upWickColor: '#ef4444', downWickColor: '#16a34a', noChangeWickColor: '#94a3b8',
      },
      priceMark: {
        high: { color: axisText },
        low: { color: axisText },
        // 最新价线方向色（国内口径红涨绿跌平灰）：klinecharts v10 线体与轴标签的
        // 颜色按 compareRule（默认相对前收）从 upColor/downColor/noChangeColor 取值，
        // line.color/text.backgroundColor 不参与方向色；默认值是国际惯例绿涨红跌，必须显式覆盖。
        last: { upColor: '#ef4444', downColor: '#16a34a', noChangeColor: '#94a3b8', text: { paddingLeft: 2, paddingRight: 2, color: '#ffffff' } },
      },
      tooltip: {
        // 标题行 "{ticker} · {period}"（training · 1天）无意义，隐藏；
        // M6-03：candle legend 模板返回空（OHLC 并入悬浮信息卡），左上角只留 MA 数值
        title: { show: false, color: tooltipText },
        legend: { template: candleLegendTemplate, color: tooltipText },
      },
    },
    indicator: {
      tooltip: { title: { color: tooltipText }, legend: { color: tooltipText } },
      lastValueMark: { text: { color: tooltipText } },
      lines: [
        { color: '#f5a623' },
        { color: '#54b8cc' },
        { color: '#c793e0' },
      ],
    },
    xAxis: {
      axisLine: { color: lineColor },
      tickLine: { color: lineColor },
      tickText: { color: axisText },
    },
    yAxis: {
      size: 'auto',
      axisLine: { color: lineColor },
      tickLine: { length: 2, color: lineColor },
      tickText: { marginStart: 1, marginEnd: 1, color: axisText },
    },
    crosshair: {
      horizontal: { line: { color: crossColor }, text: { paddingLeft: 2, paddingRight: 2, backgroundColor: crossColor, color: '#ffffff' } },
      vertical: { line: { color: crossColor }, text: { backgroundColor: crossColor, color: '#ffffff' } },
    },
    // 用户画线全局默认样式（用户 D2 验收反馈）：1px 虚线、统一黄色；锚点常态/选中态引用同源常量。
    // dashedValue 显式固定为库默认 [4,4]，与编辑应用时的值保持同一常量（避免编辑前后虚线段长不一致）
    overlay: {
      line: { color: DRAW_DEFAULT_COLOR, size: 1, style: 'dashed', dashedValue: [4, 4] },
      point: { ...DRAW_POINT_DEFAULT, activeColor: DRAW_POINT_ACTIVE.color, activeBorderColor: DRAW_POINT_ACTIVE.borderColor, activeBorderSize: DRAW_POINT_ACTIVE.borderSize, activeRadius: DRAW_POINT_ACTIVE.radius },
    },
  }
}
