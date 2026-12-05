import { ref } from 'vue'

export interface MaLine { period: number; color: string }
export interface MaSettings {
  version: 1
  lines: MaLine[]
  /**
   * 与 lines 等长的标记：true＝用户显式改过这条线的颜色，换主题预设时不被预设色覆盖。
   * 缺省时按颜色推断（旧数据兼容）：与出厂默认不同即视为已自定义。
   */
  custom?: boolean[]
}
export const MA_MAX_PERIOD = 1000
/** Preserve the old 200-bar warmup unless an enabled MA needs more history. */
export function maWarmup(settings: MaSettings): number {
  return Math.max(200, ...settings.lines.map(line => Math.max(0, line.period - 1)))
}

export const MA_STORAGE_KEY = 'trainer_ma_settings'
const COLORS = ['#f5a623', '#54b8cc', '#c793e0', '#64c978', '#ed718e', '#7797ef', '#d5bd69', '#9ca3af']
const HEX6 = /^#[\da-f]{6}$/i
const LINE_COUNT = COLORS.length
/** 主题预设只管前三条均线（缺省 25/60/144）的颜色；其余线仍由 MA 设置独占 */
export const MA_THEMED_LINES = 3
export const MA_PRESETS = [
  { label: '默认 25/60/144', periods: [25, 60, 144] },
  { label: '常用 5/10/20/60', periods: [5, 10, 20, 60] },
  { label: '中长 20/60/120/250', periods: [20, 60, 120, 250] },
] as const

export function maPreset(periods: readonly number[] = MA_PRESETS[0].periods): MaSettings {
  return { version: 1, lines: COLORS.map((color, index) => ({ period: periods[index] ?? 0, color })) }
}

/** Same validation for editor drafts and persisted preferences; never coerce blank input to zero. */
export function maValidationError(value: unknown): string | null {
  if (!value || typeof value !== 'object') return '均线配置格式无效'
  const settings = value as Partial<MaSettings>
  if (settings.version !== 1 || !Array.isArray(settings.lines) || settings.lines.length !== LINE_COUNT) return '均线配置需要八条参数'
  const periods = new Set<number>()
  for (let i = 0; i < settings.lines.length; i++) {
    const line = settings.lines[i]
    if (!line || !Number.isInteger(line.period) || line.period < 0 || line.period > MA_MAX_PERIOD) return `第 ${i + 1} 条周期须为 0～${MA_MAX_PERIOD} 的整数`
    if (line.period > 0 && periods.has(line.period)) return `第 ${i + 1} 条周期 ${line.period} 重复`
    if (typeof line.color !== 'string' || !HEX6.test(line.color)) return `第 ${i + 1} 条颜色无效`
    if (line.period > 0) periods.add(line.period)
  }
  if (settings.custom !== undefined) {
    if (!Array.isArray(settings.custom) || settings.custom.length !== LINE_COUNT || !settings.custom.every(flag => typeof flag === 'boolean')) return '均线自定义标记无效'
  }
  return null
}

/**
 * 自定义标记解析顺序：
 * 1. 调用方显式给了标记（单项恢复预设、主题套预设色都显式给）→ 以显式为准；
 * 2. 颜色与已发布值不同 → 视为显式取色（公式管理器等只传 period/color 的调用方也成立），
 *    但回到出厂默认色不算自定义；
 * 3. 颜色未变 → 沿用已发布标记；无已发布值（旧数据首次读取）→ 按出厂默认推断。
 */
function resolveCustomFlags(settings: MaSettings, published?: MaSettings): boolean[] {
  return settings.lines.map((line, index) => {
    const flag = settings.custom?.[index]
    if (typeof flag === 'boolean') return flag
    const color = line.color.toLowerCase()
    const before = published?.lines[index]?.color.toLowerCase()
    if (before !== undefined && before !== color) return color !== COLORS[index]
    const beforeFlag = published?.custom?.[index]
    if (typeof beforeFlag === 'boolean') return beforeFlag
    return color !== COLORS[index]
  })
}

function normalize(settings: MaSettings, published?: MaSettings): MaSettings {
  return {
    version: 1,
    lines: settings.lines.map(line => ({ period: line.period, color: line.color })),
    custom: resolveCustomFlags(settings, published),
  }
}

export function readMaSettings(storage: Pick<Storage, 'getItem'>): MaSettings {
  try {
    const raw = storage.getItem(MA_STORAGE_KEY)
    const value: unknown = raw ? JSON.parse(raw) : null
    if (maValidationError(value) === null) return normalize(value as MaSettings)
  } catch { /* Unavailable storage or corrupt preferences retain the existing defaults. */ }
  return maPreset()
}

export const appMaSettings = ref(readMaSettings({ getItem: key => localStorage.getItem(key) }))

/** Publish only after persistence succeeds, so the dialog can report an actionable failure. */
export function saveMaSettings(settings: MaSettings): void {
  const error = maValidationError(settings)
  if (error) throw new Error(error)
  const copy = normalize(settings, appMaSettings.value)
  localStorage.setItem(MA_STORAGE_KEY, JSON.stringify(copy))
  appMaSettings.value = copy
}

function inRange(index: number, lines: readonly MaLine[]): boolean {
  return Number.isInteger(index) && index >= 0 && index < lines.length
}

function currentFlags(): boolean[] {
  const current = appMaSettings.value
  // 必须返回副本：直接返回已发布数组会让调用方在保存失败时把已发布标记改脏
  return current.custom ? [...current.custom] : current.lines.map((line, index) => line.color.toLowerCase() !== COLORS[index])
}

/** 主题页取色：写 MA 设置并标记为已自定义——此后换预设不再覆盖这条线。非法值不做任何事。 */
export function setMaLineColor(index: number, color: string): void {
  const current = appMaSettings.value
  if (!inRange(index, current.lines) || typeof color !== 'string' || !HEX6.test(color)) return
  const hex = color.toLowerCase()
  if (current.lines[index]!.color.toLowerCase() === hex && current.custom?.[index] === true) return
  const custom = currentFlags()
  custom[index] = true
  saveMaSettings({ version: 1, lines: current.lines.map((line, i) => (i === index ? { ...line, color: hex } : line)), custom })
}

/** 单项恢复预设：颜色回到给定预设色并清掉自定义标记（周期不动）。 */
export function resetMaLineColor(index: number, presetColor: string): void {
  const current = appMaSettings.value
  if (!inRange(index, current.lines) || typeof presetColor !== 'string' || !HEX6.test(presetColor)) return
  const hex = presetColor.toLowerCase()
  if (current.lines[index]!.color.toLowerCase() === hex && current.custom?.[index] !== true) return
  const custom = currentFlags()
  custom[index] = false
  saveMaSettings({ version: 1, lines: current.lines.map((line, i) => (i === index ? { ...line, color: hex } : line)), custom })
}

/** 换主题预设：只把未自定义的前 N 条线套成预设色，已自定义的线保持原样。 */
export function applyMaPresetColors(colors: readonly string[]): void {
  const current = appMaSettings.value
  let changed = false
  const lines = current.lines.map((line, index) => {
    const preset = colors[index]
    if (current.custom?.[index] === true || preset === undefined || !HEX6.test(preset)) return line
    const hex = preset.toLowerCase()
    if (line.color.toLowerCase() === hex) return line
    changed = true
    return { ...line, color: hex }
  })
  if (changed) saveMaSettings({ version: 1, lines, custom: currentFlags() })
}

/**
 * 清除全部自定义 / 恢复默认主题：只管主题接管的均线——清掉这些线的自定义标记并回到给定预设色；
 * 主题不接管的线（第四到第八条）颜色与标记一律不动，周期一律不动。
 */
export function resetMaCustomColors(colors: readonly string[]): void {
  const current = appMaSettings.value
  const custom = currentFlags()
  let changed = false
  const lines = current.lines.map((line, index) => {
    const preset = colors[index]
    if (preset === undefined || !HEX6.test(preset)) return line
    const color = preset.toLowerCase()
    if (custom[index] !== true && line.color.toLowerCase() === color) return line
    custom[index] = false
    changed = true
    return { ...line, color }
  })
  if (changed) saveMaSettings({ version: 1, lines, custom })
}
