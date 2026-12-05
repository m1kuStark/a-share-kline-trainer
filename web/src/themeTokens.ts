// THEME-CUSTOM-01：主题令牌纯逻辑层（预设、色相带、覆盖解析、存储序列化）。
// 本文件不依赖 vue / klinecharts，可在服务端测试里直接导入。
// 硬口径（用户 2026-12-06 拍板）：
//   1. 涨跌方向色锁死红涨绿跌：涨只能在红系色相带内调整，跌只能在绿系色相带内调整。
//   2. K 线画法锁死阳空阴实（由 theme.ts 的 chartStyles 保证，本层不提供画法开关）。
//   3. 主题只存本机浏览器，不写服务端、不进录像契约。

export type ThemeMode = 'dark' | 'light'
export type PresetId = 'classic-dark' | 'classic-light' | 'comfort-dark' | 'contrast-dark' | 'warm-light'
export type DirectionRole = 'up' | 'down' | 'flat'

export interface ChartPalette {
  /** 涨（红系，色相带锁定） */
  up: string
  /** 跌（绿系，色相带锁定） */
  down: string
  /** 平盘/无变化（中性，不参与方向语义） */
  flat: string
  background: string
  grid: string
  axisText: string
  crosshair: string
  /**
   * 预设给前三条均线（缺省 MA25/60/144）的颜色。
   * 实际线色以「MA 设置」为准：主题页取色直接写 MA 设置，预设色只套到未自定义的线。
   */
  ma: [string, string, string]
  /** MACD DIF / DEA */
  macd: [string, string]
  /** KDJ K / D / J */
  kdj: [string, string, string]
  /** 用户画线默认色 */
  draw: string
}

export interface ThemeTokens {
  mode: ThemeMode
  /** 界面强调色（仅在用户显式覆盖时写入 CSS 变量，见 theme.ts） */
  accent: string
  chart: ChartPalette
}

/** 标量配色项（方向色、背景、网格、坐标轴文字、十字线、画线默认色） */
export const CHART_SCALAR_KEYS = ['up', 'down', 'flat', 'background', 'grid', 'axisText', 'crosshair', 'draw'] as const
export type ChartScalarKey = typeof CHART_SCALAR_KEYS[number]
export type ChartLineKey = 'macd' | 'kdj'
/** 逐线覆盖：null＝该线仍跟随预设（换预设时继续跟随，不会被改过的邻线带跑） */
export type LineOverride = Array<string | null>

export interface ChartOverride {
  up?: string
  down?: string
  flat?: string
  background?: string
  grid?: string
  axisText?: string
  crosshair?: string
  draw?: string
  macd?: LineOverride
  kdj?: LineOverride
}

export interface ThemeOverrides {
  accent?: string
  chart?: ChartOverride
}

export interface ThemeState {
  version: 1
  presetId: PresetId
  overrides: ThemeOverrides
  /** 每个模式最近使用的预设，供顶栏深浅切换在两者间往返 */
  lastByMode: Record<ThemeMode, PresetId>
}

export const THEME_STATE_KEY = 'trainer_theme_state'
/** 1.4.0 及更早只写这个键（'dark' | 'light'），读取时迁移到经典预设 */
export const LEGACY_THEME_KEY = 'trainer_theme'

/** 涨＝红系色相带，跨 0°（[338°, 360°) ∪ [0°, 22°]） */
export const UP_HUE_BAND: readonly [number, number] = [338, 22]
/** 跌＝绿系色相带 */
export const DOWN_HUE_BAND: readonly [number, number] = [96, 164]

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value)
}

export function normalizeHex(value: string): string {
  const raw = value.slice(1)
  const full = raw.length === 3 ? raw.split('').map(ch => ch + ch).join('') : raw
  return '#' + full.toLowerCase()
}

function toRgb(hex: string): [number, number, number] {
  const full = normalizeHex(hex).slice(1)
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)]
}

function fromRgb(r: number, g: number, b: number): string {
  const part = (value: number) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')
  return '#' + part(r) + part(g) + part(b)
}

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const [r8, g8, b8] = toRgb(hex)
  const r = r8 / 255, g = g8 / 255, b = b8 / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l: l * 100 }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  h = (h * 60 + 360) % 360
  return { h, s: s * 100, l: l * 100 }
}

export function hslToHex(value: { h: number; s: number; l: number }): string {
  const h = ((value.h % 360) + 360) % 360
  const s = Math.max(0, Math.min(100, value.s)) / 100
  const l = Math.max(0, Math.min(100, value.l)) / 100
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return fromRgb((r + m) * 255, (g + m) * 255, (b + m) * 255)
}

export function hueInBand(hue: number, band: readonly [number, number]): boolean {
  const [from, to] = band
  return from <= to ? hue >= from && hue <= to : hue >= from || hue <= to
}

// 夹取目标比声明带内缩 2°：8 位 RGB 往返舍入会带来 ±0.5° 漂移，贴边夹取会落回带外。
const BAND_INSET = 2

function clampHue(hue: number, band: readonly [number, number]): number {
  const [from, to] = band
  if (hueInBand(hue, band)) return hue
  const lo = from + BAND_INSET
  const hi = to - BAND_INSET
  if (from <= to) return hue < from ? lo : hi
  // 跨 0° 的带：允许区间是 [from, 360) ∪ [0, to]，取更近的一端
  return hue - to <= from - hue ? hi : lo
}

/**
 * 方向色锁死：把越界色相夹回声明带内，饱和度与明度保持不变。
 * 无色相（灰）无法承载方向语义，原样返回——由 resolveTokens 回退到预设色。
 */
export function clampDirectionColor(value: string, role: 'up' | 'down'): string {
  if (!isHexColor(value)) return value
  const hex = normalizeHex(value)
  const band = role === 'up' ? UP_HUE_BAND : DOWN_HUE_BAND
  const hsl = hexToHsl(hex)
  if (hsl.s === 0 || hueInBand(hsl.h, band)) return hex
  return hslToHex({ h: clampHue(hsl.h, band), s: hsl.s, l: hsl.l })
}

const CLASSIC_CHART_DARK: ChartPalette = {
  up: '#ef4444', down: '#16a34a', flat: '#94a3b8',
  background: '#000000', grid: '#292929', axisText: '#adadad', crosshair: '#727272',
  ma: ['#f5a623', '#54b8cc', '#c793e0'],
  macd: ['#f2f2f2', '#f5c343'],
  kdj: ['#f2f2f2', '#f5c343', '#d446d6'],
  draw: '#f5c343',
}

const CLASSIC_CHART_LIGHT: ChartPalette = {
  up: '#ef4444', down: '#16a34a', flat: '#94a3b8',
  background: '#f7f9f8', grid: '#e6ebf2', axisText: '#7c8ba0', crosshair: '#7a8ba0',
  ma: ['#f5a623', '#54b8cc', '#c793e0'],
  macd: ['#000000', '#f5c343'],
  kdj: ['#000000', '#f5c343', '#d446d6'],
  draw: '#f5c343',
}

export interface PresetDefinition {
  id: PresetId
  name: string
  description: string
  tokens: ThemeTokens
}

export const PRESETS: Record<PresetId, PresetDefinition> = {
  'classic-dark': {
    id: 'classic-dark', name: '经典深色', description: '纯黑图表，红涨绿跌，1.4.0 默认观感。',
    tokens: { mode: 'dark', accent: '#b8b8b8', chart: CLASSIC_CHART_DARK },
  },
  'classic-light': {
    id: 'classic-light', name: '经典浅色', description: '低对比灰绿底，红涨绿跌，1.4.0 浅色观感。',
    tokens: { mode: 'light', accent: '#2b8b99', chart: CLASSIC_CHART_LIGHT },
  },
  'comfort-dark': {
    // 源自 PR #71（ac-xy）。原方案用柔蓝表示下跌，违反红涨绿跌硬口径，此处改为绿系柔和色。
    id: 'comfort-dark', name: '柔和深色', description: '灰蓝背景，柔红上涨、柔绿下跌，降低图表对比度。',
    tokens: {
      mode: 'dark', accent: '#b8b8b8',
      chart: {
        up: '#d87570', down: '#6fa58f', flat: '#94a3b8',
        background: '#191f24', grid: '#30373e', axisText: '#9da7b0', crosshair: '#788894',
        ma: ['#d9a441', '#6aa9b8', '#b08fc4'],
        macd: ['#c8ced4', '#c9ae70'],
        kdj: ['#c8ced4', '#c9ae70', '#af91bb'],
        draw: '#c9ae70',
      },
    },
  },
  'contrast-dark': {
    id: 'contrast-dark', name: '高对比深色', description: '纯黑底配高饱和红绿与亮色均线，适合投影与弱视。',
    tokens: {
      mode: 'dark', accent: '#b8b8b8',
      chart: {
        up: '#ff4d4d', down: '#22c55e', flat: '#a1a1aa',
        background: '#000000', grid: '#3a3a3a', axisText: '#e5e5e5', crosshair: '#9a9a9a',
        ma: ['#fbbf24', '#38bdf8', '#e879f9'],
        macd: ['#ffffff', '#fbbf24'],
        kdj: ['#ffffff', '#fbbf24', '#e879f9'],
        draw: '#fbbf24',
      },
    },
  },
  'warm-light': {
    id: 'warm-light', name: '暖调浅色', description: '米白底配低饱和红绿，长时间看盘更护眼。',
    tokens: {
      mode: 'light', accent: '#2b8b99',
      chart: {
        up: '#d9534f', down: '#4a9d7c', flat: '#9aa39c',
        background: '#fdf8ef', grid: '#e9e2d3', axisText: '#6f6a5c', crosshair: '#8c8676',
        ma: ['#d9822b', '#4f9bb0', '#b07cc6'],
        macd: ['#3a3a3a', '#d9822b'],
        kdj: ['#3a3a3a', '#d9822b', '#b07cc6'],
        draw: '#d9822b',
      },
    },
  },
}

export const PRESET_ORDER: PresetId[] = ['classic-dark', 'classic-light', 'comfort-dark', 'contrast-dark', 'warm-light']

export function isPresetId(value: unknown): value is PresetId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, value)
}

export function presetMode(id: PresetId): ThemeMode {
  return PRESETS[id].tokens.mode
}

export function defaultThemeState(): ThemeState {
  return {
    version: 1,
    presetId: 'classic-dark',
    overrides: {},
    lastByMode: { dark: 'classic-dark', light: 'classic-light' },
  }
}

export function migrateLegacyTheme(mode: ThemeMode): ThemeState {
  const state = defaultThemeState()
  return { ...state, presetId: mode === 'light' ? 'classic-light' : 'classic-dark' }
}

const TUPLE_LENGTHS: Record<ChartLineKey, number> = { macd: 2, kdj: 3 }

function sanitizeChartOverrides(raw: unknown): ChartOverride {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const source = raw as Record<string, unknown>
  const result: ChartOverride = {}
  for (const key of CHART_SCALAR_KEYS) {
    if (isHexColor(source[key])) result[key] = normalizeHex(source[key] as string)
  }
  for (const key of ['macd', 'kdj'] as const) {
    const value = source[key]
    // 逐线覆盖：允许 null（跟随预设）；整组全空则不落盘
    if (!Array.isArray(value) || value.length !== TUPLE_LENGTHS[key] || !value.some(isHexColor)) continue
    result[key] = value.map(item => (isHexColor(item) ? normalizeHex(item as string) : null))
  }
  return result
}

function sanitizeOverrides(raw: unknown): ThemeOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const source = raw as Record<string, unknown>
  const result: ThemeOverrides = {}
  if (isHexColor(source.accent)) result.accent = normalizeHex(source.accent)
  const chart = sanitizeChartOverrides(source.chart)
  if (Object.keys(chart).length > 0) result.chart = chart
  return result
}

function sanitizeLastByMode(raw: unknown, fallback: Record<ThemeMode, PresetId>): Record<ThemeMode, PresetId> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback
  const source = raw as Record<string, unknown>
  const result = { ...fallback }
  for (const mode of ['dark', 'light'] as const) {
    const id = source[mode]
    if (isPresetId(id) && presetMode(id) === mode) result[mode] = id
  }
  return result
}

/** 读取本机主题状态：损坏、未知版本、未知预设一律回退默认，绝不抛错。 */
export function parseThemeState(raw: string | null | undefined): ThemeState {
  const fallback = defaultThemeState()
  if (typeof raw !== 'string' || raw.trim() === '') return fallback
  let data: unknown
  try { data = JSON.parse(raw) } catch { return fallback }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return fallback
  const source = data as Record<string, unknown>
  if (source.version !== 1) return fallback
  if (!isPresetId(source.presetId)) return fallback
  return {
    version: 1,
    presetId: source.presetId,
    overrides: sanitizeOverrides(source.overrides),
    lastByMode: sanitizeLastByMode(source.lastByMode, { dark: 'classic-dark', light: 'classic-light' }),
  }
}

export function serializeThemeState(state: ThemeState): string {
  return JSON.stringify(state)
}

function resolveDirection(value: string, role: 'up' | 'down', fallback: string): string {
  if (!isHexColor(value)) return fallback
  const hex = normalizeHex(value)
  // 灰（无色相）承载不了方向语义，回退预设色，避免涨跌同色
  if (hexToHsl(hex).s === 0) return fallback
  return clampDirectionColor(hex, role)
}

function mergeLine<T extends readonly string[]>(base: T, override: LineOverride | undefined): T {
  if (!override) return base
  return base.map((color, index) => {
    const item = override[index]
    return isHexColor(item) ? normalizeHex(item) : color
  }) as unknown as T
}

/** 预设 + 覆盖 → 最终令牌；方向色在此处被夹回色相带。 */
export function resolveTokens(state: ThemeState): ThemeTokens {
  const preset = PRESETS[state.presetId] ?? PRESETS['classic-dark']
  const base = preset.tokens
  const overrides: ChartOverride = state.overrides.chart ?? {}
  const merged: ChartPalette = {
    up: overrides.up ?? base.chart.up,
    down: overrides.down ?? base.chart.down,
    flat: overrides.flat ?? base.chart.flat,
    background: overrides.background ?? base.chart.background,
    grid: overrides.grid ?? base.chart.grid,
    axisText: overrides.axisText ?? base.chart.axisText,
    crosshair: overrides.crosshair ?? base.chart.crosshair,
    draw: overrides.draw ?? base.chart.draw,
    ma: base.chart.ma,
    macd: mergeLine(base.chart.macd, overrides.macd),
    kdj: mergeLine(base.chart.kdj, overrides.kdj),
  }
  return {
    mode: base.mode,
    accent: state.overrides.accent ?? base.accent,
    chart: {
      ...merged,
      up: resolveDirection(merged.up, 'up', base.chart.up),
      down: resolveDirection(merged.down, 'down', base.chart.down),
    },
  }
}
