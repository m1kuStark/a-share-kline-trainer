<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { fetchTrainingSettings, putTrainingSettings, saveSetupChoice, applySetupChoice, fetchRestartStatus, selectSetupDirectory, type TrainingSettingsView } from '../api'
import { directoryPickFeedback, tdxSourceLocked } from '../dataSourcePresentation'
import CompanionPicker from './CompanionPicker.vue'
import { notifySettingsSaved } from '../settingsPanel'
import { confirmAction } from '../confirm'
import { displayError } from '../errorText'
import { showToast } from '../toast'
import { checkDataStatus, scanConnectedDirectory } from '../dataStatus'
import {
  RECONNECT_MAX_ATTEMPTS, UPDATE_STATE_TEXT, decidePollStep, detectUpdateChannel, desktopEventToApplyView,
  DESKTOP_APPLY_STATE_TEXT, isBusyUpdatePhase, updateGuardText, versionLabel,
  type DesktopApplyState, type DesktopUpdatesApi, type UpdateFlowState,
} from '../updateFlow'
import {
  supportsOpenLogDir,
  DIAG_COPY_DONE_TEXT, DIAG_COPY_FAILED_PREFIX, detectDesktopDiagnostics,
} from '../diagnosticsFlow'
import {
  fetchAppSettings, putAppSettings, fetchTdxPathSettings, validateTdxPath,
  runTdxApplyFlow,
  fetchKeyboardShortcuts, putKeyboardShortcuts, type TdxPathSettingsView, type TdxCandidateCheckInfo,
  fetchDataDirSettings, putDataDir, type DataDirSettingsView,
  appOdoMotion, setOdoMotion, appKlinePopMotion, setKlinePopMotion, appKittenMotion, setKittenMotion, appKittenGaze, setKittenGaze, appCompanionEnabled, setCompanionEnabled,
} from '../appSettings'
import { tourMotion, setTourMotion } from '../onboarding/tourMotion'
import { DRAW_TOOLS } from '../drawTools'
import { DEFAULT_FAVORITE_TOOLS, DEFAULT_TOOL_STYLE, loadFavoriteTools, loadToolStylePreferences, saveFavoriteTools, saveToolStylePreferences, type ToolStylePreference, type ToolStylePreferences } from '../toolFavorites'
import {
  SHORTCUT_ACTIONS, SHORTCUT_ACTION_LABELS,
  clonePreferences, formatShortcut, loadKeyboardShortcuts, normalizeShortcut,
  notifyKeyboardShortcutsChanged, saveKeyboardShortcuts, shortcutConflict, validateKeyboardShortcuts,
  type KeyboardShortcutPreferences, type ShortcutAction,
} from '../keyboardShortcuts'
import {
  PRESETS, PRESET_ORDER, clearAccent, clearChartColor, clearChartLineColor, resetOverrides, resetTheme,
  setAccent, setChartColor, setChartLineColor, setPreset, themeState, tokens,
  type ChartLineKey, type ChartScalarKey,
} from '../theme'
import { MA_THEMED_LINES, appMaSettings, resetMaLineColor, setMaLineColor } from '../maSettings'

// TRAIN-01/M5-DEFAULTS 训练默认设置面板：局部弹层（不卸载正在录制的训练）。
// 四字段一起原子保存：费用开关、T+1、默认初始资金（0.01..1,000,000,000 元、至多两位小数）、
// 默认复权（forward/raw）。保存成功给明确反馈；取消/失败不假称保存，也不改变任何进行中的训练。
// 默认只影响之后新建的训练；本局规则在创建时冻结。弹层只保留标题栏关闭出口。
// 损坏默认（409 TRAINING_DEFAULTS_UNREADABLE）不是死局：面板即修复入口，完整保存即可修复。
// M5-01 新增两个区块：应用偏好（自动检查日线数据，即时保存即时生效）与
// 数据目录（通达信）（查看/校验/保存；TDX-RECONNECT-01 起保存即走与首配向导相同的
// 连接流程，桌面版无需重启；旧启动器的重启未达 ready 时回滚并说明原因）。

const emit = defineEmits<{ close: []; 'tdx-connected': []; 'open-migration': []; 'open-whats-new': []; 'open-usage-help': []; 'open-onboarding-tour': [] }>()

// UPD-NOTIFY-01：首页更新提示跳转入口——打开即直入指定分栏，并（desktop 通道）以主进程
// boot 自动检查的结果为初值呈现；两个 prop 均缺省时行为与既有打开完全一致（默认分栏＋手动检查）。
const props = defineProps<{
  initialSection?: 'defaults' | 'preferences' | 'animation' | 'data' | 'about' | 'theme'
  seededUpdateNotice?: { latestVersion: string, releaseNotes: string | null } | null
  trainingInProgress?: boolean
}>()

const panelRef = ref<HTMLElement | null>(null)
const settings = ref<TrainingSettingsView | null>(null)
const loadError = ref('')
const saveError = ref('')
const saving = ref(false)
const feesEnabled = ref(false)
const tPlusOne = ref(true)
const initialCashText = ref<string | number>('1000000')
const cooldownText = ref<string | number>(10)
const cooldownInvalid = computed(() => {
  const n = Number(cooldownText.value)
  return cooldownText.value === '' || !Number.isInteger(n) || n < 0 || n > 1000
})
// TRAIN-FEE-01：费率三项按「万分之」编辑，保存时换算为比率；最低佣金 0＝免 5。
const commissionWanText = ref<string | number>('2.5')
const minimumCommissionText = ref<string | number>('5')
const stampWanText = ref<string | number>('5')
function formatWanRate(rate: number): string { return String(Number((rate * 10000).toFixed(4))) }
function parseWanRate(text: string | number): number | null {
  const value = Number(text)
  if (!Number.isFinite(value) || value < 0 || value > 100) return null
  return Number((value / 10000).toFixed(8))
}
function parseMinimumCommission(text: string | number): number | null {
  const value = Number(text)
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) return null
  const raw = String(text).trim()
  const dot = raw.indexOf('.')
  if (dot >= 0 && raw.length - dot - 1 > 2) return null
  return value
}
function applyFeePreset(wan: number, minimum: number): void {
  commissionWanText.value = String(wan)
  minimumCommissionText.value = String(minimum)
  markFormDirty()
}
const adjustMode = ref<'forward' | 'raw'>('forward')
const activeSection = ref<'defaults' | 'preferences' | 'theme' | 'animation' | 'companion' | 'data' | 'about'>(props.initialSection ?? 'defaults')

// ===== THEME-CUSTOM-01 主题配色分栏：预设卡片 + 逐项自定义 + 实时预览 =====
// 硬口径（用户 2026-12-06 拍板）：涨跌方向色锁死红涨绿跌（themeTokens 色相带夹取）、
// K 线锁死阳空阴实（theme.ts chartStyles）、主题只存本机浏览器。
const THEME_SCALAR_FIELDS: Array<{ key: ChartScalarKey; label: string; hint: string }> = [
  { key: 'up', label: '上涨色', hint: '锁定红系，只能调深浅与饱和度' },
  { key: 'down', label: '下跌色', hint: '锁定绿系，只能调深浅与饱和度' },
  { key: 'flat', label: '平盘色', hint: '无方向语义，不受色相限制' },
  { key: 'background', label: '图表背景', hint: '' },
  { key: 'grid', label: '网格线', hint: '' },
  { key: 'axisText', label: '坐标轴文字', hint: '' },
  { key: 'crosshair', label: '十字线', hint: '' },
  { key: 'draw', label: '画线默认色', hint: '' },
]
const THEME_LINE_GROUPS: Array<{ key: ChartLineKey; label: string; lines: string[]; hint: string }> = [
  { key: 'macd', label: 'MACD 线', lines: ['DIF', 'DEA'], hint: 'MACD 柱沿用上面的涨跌方向色' },
  { key: 'kdj', label: 'KDJ 线', lines: ['K', 'D', 'J'], hint: '' },
]
// 均线线色与顶栏「MA 设置」共用一份数据：这里改的就是 MA 设置里的线色，不是第二份主题覆盖
const THEME_MA_INDEXES = Array.from({ length: MA_THEMED_LINES }, (_, index) => index)
const themeChart = computed(() => tokens.value.chart)
const themeAccent = computed(() => tokens.value.accent)
const themeHasOverrides = computed(() => {
  const overrides = themeState.value.overrides
  if (overrides.accent !== undefined) return true
  if (overrides.chart !== undefined && Object.keys(overrides.chart).length > 0) return true
  return appMaSettings.value.custom?.some(flag => flag) === true
})
function themeScalarOverridden(key: ChartScalarKey): boolean {
  return themeState.value.overrides.chart?.[key] !== undefined
}
function themeLineOverridden(key: ChartLineKey, index: number): boolean {
  const line = themeState.value.overrides.chart?.[key]
  return Array.isArray(line) && typeof line[index] === 'string'
}
function themeLineColor(key: ChartLineKey, index: number): string {
  const lines: readonly string[] = themeChart.value[key]
  return lines[index] ?? lines[0] ?? '#ffffff'
}
function themeMaLabel(index: number): string {
  const period = appMaSettings.value.lines[index]?.period ?? 0
  return period > 0 ? `MA${period}` : `第 ${index + 1} 条（未启用）`
}
function themeMaColor(index: number): string {
  return appMaSettings.value.lines[index]?.color ?? '#ffffff'
}
function themeMaOverridden(index: number): boolean {
  return appMaSettings.value.custom?.[index] === true
}
function themeMaPresetColor(index: number): string {
  return PRESETS[themeState.value.presetId].tokens.chart.ma[index] ?? themeMaColor(index)
}
function onThemeMaInput(index: number, event: Event): void {
  setMaLineColor(index, (event.target as HTMLInputElement).value)
}
function onThemeMaRestore(index: number): void {
  resetMaLineColor(index, themeMaPresetColor(index))
}
function onThemeScalarInput(key: ChartScalarKey, event: Event): void {
  setChartColor(key, (event.target as HTMLInputElement).value)
}
function onThemeLineInput(key: ChartLineKey, index: number, event: Event): void {
  setChartLineColor(key, index, (event.target as HTMLInputElement).value)
}
function onThemeAccentInput(event: Event): void {
  setAccent((event.target as HTMLInputElement).value)
}
// 预览用固定夹具（与实现无关的常量序列），只用来呈现配色，不参与任何计算口径
const THEME_PREVIEW_BARS = (() => {
  const deltas = [0.32, -0.21, 0.44, -0.35, 0.12, 0.51, -0.42, 0.28, -0.18, 0.36, -0.29, 0.47, -0.38, 0.22, 0.31, -0.25]
  const bars: Array<{ open: number; high: number; low: number; close: number }> = []
  let price = 10
  for (const delta of deltas) {
    const open = price
    const close = Number((open + delta).toFixed(2))
    bars.push({
      open,
      high: Number((Math.max(open, close) + 0.18).toFixed(2)),
      low: Number((Math.min(open, close) - 0.15).toFixed(2)),
      close,
    })
    price = close
  }
  return bars
})()
const themePreview = computed(() => {
  const chart = themeChart.value
  const width = 360, height = 150, padLeft = 8, padRight = 46, padTop = 10, padBottom = 14
  const plotWidth = width - padLeft - padRight
  const plotHeight = height - padTop - padBottom
  const closes = THEME_PREVIEW_BARS.map(bar => bar.close)
  const highest = Math.max(...THEME_PREVIEW_BARS.map(bar => bar.high))
  const lowest = Math.min(...THEME_PREVIEW_BARS.map(bar => bar.low))
  const step = plotWidth / THEME_PREVIEW_BARS.length
  const xOf = (index: number) => padLeft + (index + 0.5) * step
  const yOf = (value: number) => padTop + ((highest - value) / (highest - lowest || 1)) * plotHeight
  const candles = THEME_PREVIEW_BARS.map((bar, index) => ({
    x: Number(xOf(index).toFixed(1)),
    width: Number(Math.max(4, step * 0.55).toFixed(1)),
    up: bar.close > bar.open,
    bodyTop: Number(yOf(Math.max(bar.open, bar.close)).toFixed(1)),
    bodyHeight: Number(Math.max(1.5, Math.abs(yOf(bar.open) - yOf(bar.close))).toFixed(1)),
    wickTop: Number(yOf(bar.high).toFixed(1)),
    wickBottom: Number(yOf(bar.low).toFixed(1)),
  }))
  const maLines = [3, 5, 8].map((window, lineIndex) => {
    const points: string[] = []
    for (let index = window - 1; index < closes.length; index++) {
      const slice = closes.slice(index - window + 1, index + 1)
      const average = slice.reduce((sum, value) => sum + value, 0) / window
      points.push(`${xOf(index).toFixed(1)},${yOf(average).toFixed(1)}`)
    }
    // 预览显示真实均线线色（MA 设置），不是预设色：改过的线与主图一致
    return { color: appMaSettings.value.lines[lineIndex]?.color ?? chart.ma[lineIndex] ?? chart.ma[0], points: points.join(' ') }
  })
  const gridLines = [0, 0.25, 0.5, 0.75, 1].map(ratio => Number((padTop + ratio * plotHeight).toFixed(1)))
  const axisLabels = [highest, (highest + lowest) / 2, lowest].map(value => ({
    text: value.toFixed(2),
    y: Number((yOf(value) + 3).toFixed(1)),
  }))
  return {
    width, height, padLeft, padRight, candles, maLines, gridLines, axisLabels,
    lastY: Number(yOf(closes[closes.length - 1]!).toFixed(1)),
  }
})
const favoriteToolNames = ref(loadFavoriteTools(localStorage))
const toolPreferences = ref<ToolStylePreferences>(loadToolStylePreferences(localStorage))
const selectedTool = ref(favoriteToolNames.value[0] ?? DEFAULT_FAVORITE_TOOLS[0])
const selectedToolPreference = ref<ToolStylePreference>({ ...DEFAULT_TOOL_STYLE })
const fixedArrowTools = new Set(['bullArrow', 'bearArrow'])
const keyboardShortcuts = ref<KeyboardShortcutPreferences>(loadKeyboardShortcuts(localStorage))
const shortcutRecording = ref<{ action: ShortcutAction; slot: number } | null>(null)
const shortcutCaptureKeys = ref<string[]>([])
const shortcutError = ref('')
const shortcutSaving = ref(false)
const shortcutFormDirty = ref(false)
const shortcutPressedKeys = new Set<string>()
function loadSelectedToolPreference(): void {
  selectedToolPreference.value = { ...DEFAULT_TOOL_STYLE, ...(toolPreferences.value[selectedTool.value] ?? {}) }
}
loadSelectedToolPreference()
function persistToolPreferences(): void {
  toolPreferences.value = { ...toolPreferences.value, [selectedTool.value]: { ...selectedToolPreference.value } }
  saveFavoriteTools(localStorage, favoriteToolNames.value)
  saveToolStylePreferences(localStorage, toolPreferences.value)
}
function selectTool(name: string): void { selectedTool.value = name; loadSelectedToolPreference() }
function toggleFavoriteTool(name: string): void {
  favoriteToolNames.value = favoriteToolNames.value.includes(name)
    ? favoriteToolNames.value.filter(item => item !== name)
    : [...favoriteToolNames.value, name]
  if (!favoriteToolNames.value.length) favoriteToolNames.value = [name]
  if (!favoriteToolNames.value.includes(selectedTool.value)) selectedTool.value = favoriteToolNames.value[0]!
  persistToolPreferences()
}
function resetToolPreference(): void { selectedToolPreference.value = { ...DEFAULT_TOOL_STYLE }; persistToolPreferences() }

function isFixedArrowTool(name: string): boolean { return fixedArrowTools.has(name) }

function shortcutDisplay(action: ShortcutAction, slot: number): string {
  return formatShortcut(keyboardShortcuts.value[action]?.[slot] ?? []) || '未设置'
}
function hasShortcut(action: ShortcutAction, slot: number): boolean {
  return Boolean(keyboardShortcuts.value[action]?.[slot])
}
function isRecordingShortcut(action: ShortcutAction, slot: number): boolean {
  return shortcutRecording.value?.action === action && shortcutRecording.value.slot === slot
}
function recordingLabel(action: ShortcutAction, slot: number): string {
  return isRecordingShortcut(action, slot)
    ? (shortcutCaptureKeys.value.length ? formatShortcut(shortcutCaptureKeys.value) : '请按键')
    : shortcutDisplay(action, slot)
}

function stopShortcutCapture(): void {
  document.removeEventListener('keydown', onShortcutCaptureKeydown, true)
  document.removeEventListener('keyup', onShortcutCaptureKeyup, true)
  shortcutRecording.value = null
  shortcutCaptureKeys.value = []
  shortcutPressedKeys.clear()
}

function beginShortcutCapture(action: ShortcutAction, slot: number): void {
  stopShortcutCapture()
  shortcutError.value = ''
  shortcutRecording.value = { action, slot }
  shortcutFormDirty.value = true
  document.addEventListener('keydown', onShortcutCaptureKeydown, true)
  document.addEventListener('keyup', onShortcutCaptureKeyup, true)
}

function isModifierCode(code: string): boolean { return ['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(code) }

function onShortcutCaptureKeydown(event: KeyboardEvent): void {
  if (!shortcutRecording.value) return
  event.preventDefault()
  event.stopPropagation()
  const code = event.code || event.key
  if (!code || event.isComposing) return
  if (!shortcutPressedKeys.has(code)) shortcutPressedKeys.add(code)
  shortcutCaptureKeys.value = normalizeShortcut([...shortcutPressedKeys])
  if (shortcutCaptureKeys.value.length > 2) {
    shortcutError.value = '一个快捷键最多包含两个同时按下的按键'
    return
  }
  if (isModifierCode(code)) return
  const candidate = shortcutCaptureKeys.value
  const { action, slot } = shortcutRecording.value
  const conflict = shortcutConflict(keyboardShortcuts.value, action, candidate, slot)
  if (conflict) {
    shortcutError.value = `与“${SHORTCUT_ACTION_LABELS[conflict]}”重复，请换一个组合`
    return
  }
  const next = clonePreferences(keyboardShortcuts.value)
  const bindings = next[action].filter((_, index) => index !== slot)
  bindings.splice(Math.min(slot, bindings.length), 0, candidate)
  next[action] = bindings.slice(0, 2)
  void persistKeyboardShortcuts(next, keyboardShortcuts.value)
  stopShortcutCapture()
}

function onShortcutCaptureKeyup(event: KeyboardEvent): void {
  shortcutPressedKeys.delete(event.code || event.key)
}

function clearShortcut(action: ShortcutAction, slot: number): void {
  const next = clonePreferences(keyboardShortcuts.value)
  next[action] = next[action].filter((_, index) => index !== slot)
  shortcutFormDirty.value = true
  void persistKeyboardShortcuts(next, keyboardShortcuts.value)
}

async function persistKeyboardShortcuts(next: KeyboardShortcutPreferences, previous: KeyboardShortcutPreferences): Promise<void> {
  if (!validateKeyboardShortcuts(next)) {
    shortcutError.value = '快捷键保存失败：存在重复或非法组合'
    return
  }
  shortcutSaving.value = true
  shortcutError.value = ''
  try {
    const saved = await putKeyboardShortcuts(next)
    keyboardShortcuts.value = saved.shortcuts
    shortcutFormDirty.value = false
    saveKeyboardShortcuts(localStorage, saved.shortcuts)
    notifyKeyboardShortcutsChanged()
    showToast('快捷键已保存')
  } catch (error) {
    keyboardShortcuts.value = previous
    shortcutError.value = displayError(error, '快捷键保存失败，服务端未更新')
  } finally {
    shortcutSaving.value = false
  }
}
// 返修 F4：读取/编辑/保存的时序与归属——成功保存递增 readVersion 使挂起中的初次 GET 作废；
// 用户手改过任一字段（formDirty）后迟到的 GET 一律不覆盖表单。
let readVersion = 0
let formDirty = false

/** 用户手改任一字段时标记：迟到的 GET 不覆盖表单（返修 F4）。 */
function markFormDirty(): void {
  formDirty = true
}

const INITIAL_CASH_MAX = 1_000_000_000

/** 至多两位十进制小数：基于 Number 最短字符串表示（科学记数法一律拒绝），
 * 与服务端同一语义（返修 F3：固定浮点容差会误拒 10000000.03、放过 0.010000000001）。 */
function hasAtMostTwoDecimalPlaces(value: number): boolean {
  const text = String(value)
  if (text.includes('e') || text.includes('E')) return false
  const dot = text.indexOf('.')
  return dot === -1 || text.length - dot - 1 <= 2
}

function parseInitialCash(input: string | number): number | null {
  // v-model 在 type="number" 输入上会把 ref 自动转成数字（y.trim is not a function 的教训）：
  // 先统一字符串化再做域与两位小数校验，不取整不截断。
  const text = (typeof input === 'number' ? String(input) : input).trim()
  if (text === '') return null
  const value = Number(text)
  if (!Number.isFinite(value)) return null
  if (value < 0.01 || value > INITIAL_CASH_MAX) return null
  if (!hasAtMostTwoDecimalPlaces(value)) return null
  return value
}

const initialCashInvalid = (): boolean => parseInitialCash(initialCashText.value) === null

onMounted(async () => {
  // 返修 F3：文档级 Esc 兜底——焦点因任何原因离开弹层（如保存期间按钮 disabled 回落 body）
  // 时仍能关闭；Tab 隔离由面板 trapFocus + 背景 inert 共同保证。
  document.addEventListener('keydown', onDocumentKeydown)
  panelRef.value?.focus()
  void loadAppSections()
  const version = ++readVersion
  try {
    const current = await fetchTrainingSettings()
    if (version !== readVersion || formDirty) return
    applyView(current)
    settings.value = current
  } catch (error) {
    if (version !== readVersion || formDirty) return
    // 读取失败（含损坏默认 409）：表单以内建缺省呈现，核对后保存完整设置即可修复
    loadError.value = displayError(error, '无法读取训练默认设置')
    initialCashText.value = '1000000'
    adjustMode.value = 'forward'
  }
})
onUnmounted(() => {
  document.removeEventListener('keydown', onDocumentKeydown)
  stopShortcutCapture()
  stopUpdatePolling()
})
function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  close()
}
function applyView(view: TrainingSettingsView): void {
  feesEnabled.value = view.feesEnabled
  tPlusOne.value = view.tPlusOne
  initialCashText.value = String(view.initialCash)
  adjustMode.value = view.adjustMode
  cooldownText.value = view.randomCooldownSessions ?? 10
  commissionWanText.value = formatWanRate(view.commissionRate)
  minimumCommissionText.value = String(view.minimumCommission)
  stampWanText.value = formatWanRate(view.stampDutyRate)
}

async function save(): Promise<void> {
  if (saving.value || cooldownInvalid.value) return
  const initialCash = parseInitialCash(initialCashText.value)
  if (initialCash === null) {
    saveError.value = '初始资金需在 0.01 至 1,000,000,000 元之间，且至多两位小数'
    return
  }
  const commissionRate = parseWanRate(commissionWanText.value)
  if (commissionRate === null) {
    saveError.value = '佣金率需在万分之 0 至 100 之间'
    return
  }
  const minimumCommission = parseMinimumCommission(minimumCommissionText.value)
  if (minimumCommission === null) {
    saveError.value = '最低佣金需在 0 至 1,000,000 元之间，且至多两位小数（0＝免 5）'
    return
  }
  const stampDutyRate = parseWanRate(stampWanText.value)
  if (stampDutyRate === null) {
    saveError.value = '卖出印花税率需在万分之 0 至 100 之间'
    return
  }
  saving.value = true
  saveError.value = ''
  try {
    const saved = await putTrainingSettings({
      feesEnabled: feesEnabled.value,
      tPlusOne: tPlusOne.value,
      initialCash,
      adjustMode: adjustMode.value,
      commissionRate,
      minimumCommission,
      stampDutyRate,
      randomCooldownSessions: Number(cooldownText.value),
    })
    // 返修 F4：成功保存递增 readVersion——挂起中的旧 GET 迟到到达后不得回退已保存的新默认
    // 或复写“已保存”状态
    readVersion += 1
    settings.value = saved
    applyView(saved)
    showToast('已保存：新默认将应用于之后新建的训练，当前训练不受影响')
    notifySettingsSaved(saved)
  } catch (error) {
    saveError.value = displayError(error, '保存失败，设置未更改')
  } finally {
    saving.value = false
    // 保存按钮 disabled 期间浏览器会把焦点回落到 body：完成后把焦点收回弹层
    panelRef.value?.focus()
  }
}

// ===== M5-01 应用偏好：自动检查日线数据（即时保存，失败还原开关） =====
const autoDataCheckForm = ref(true)
const appPrefLoadError = ref('')
const appPrefSaving = ref(false)
const appPrefError = ref('')

async function loadAppSections(): Promise<void> {
  appPrefLoadError.value = ''
  try {
    const view = await fetchAppSettings()
    autoDataCheckForm.value = view.autoDataCheck
  } catch (error) {
    // 含损坏偏好 409：表单按缺省呈现，重新切换并保存即修复（服务端 message 已含指引）
    appPrefLoadError.value = displayError(error, '无法读取应用偏好')
    autoDataCheckForm.value = true
  }
  try {
    const view = await fetchKeyboardShortcuts()
    if (!shortcutFormDirty.value) {
      keyboardShortcuts.value = view.shortcuts
      saveKeyboardShortcuts(localStorage, view.shortcuts)
    }
  } catch (error) {
    shortcutError.value = displayError(error, '无法读取快捷键设置，将使用本机缓存')
  }
  tdxLoadError.value = ''
  try {
    const view = await fetchTdxPathSettings()
    tdxView.value = view
    if (view.savedChoice !== null && !tdxPathTouched.value) tdxPathInput.value = view.savedChoice.root
  } catch (error) {
    tdxLoadError.value = displayError(error, '无法读取数据目录设置')
  }
  dataDirLoadError.value = ''
  try {
    const view = await fetchDataDirSettings()
    dataDirView.value = view
    if (!dataDirTouched.value) dataDirInput.value = view.configuredDir ?? view.effectiveDir
  } catch (error) {
    dataDirLoadError.value = displayError(error, '无法读取训练数据目录设置')
  }
}

async function onAutoDataCheckChange(): Promise<void> {
  if (appPrefSaving.value) return
  const previous = !autoDataCheckForm.value
  appPrefSaving.value = true
  appPrefError.value = ''
  try {
    const saved = await putAppSettings(autoDataCheckForm.value)
    autoDataCheckForm.value = saved.autoDataCheck
    showToast(saved.autoDataCheck
      ? '已保存：自动检查保持开启'
      : '已保存：将只在点击「更新日线 / 重新读取」时检查日线数据')
  } catch (error) {
    autoDataCheckForm.value = previous
    appPrefError.value = displayError(error, '保存失败，偏好未更改')
  } finally {
    appPrefSaving.value = false
  }
}

// ===== M6-07 动画效果分栏：数字滚动动效开关 =====
// 用户 2026-10-05 验收拍板：动画开关进设置（训练中可调），单独"动画效果"分栏，未来其它动画
// 统一在此平铺追加。首项开关即改即生效（无需保存按钮）：写 appOdoMotion 响应式引用＋
// localStorage 持久化（键沿用 trainer_odo_motion，不换键；Training.vue 的 beginRoll 据此放行/跳过）。
function onOdoMotionChange(event: Event): void {
  setOdoMotion((event.target as HTMLInputElement).checked)
}
function onKlinePopChange(event: Event): void {
  setKlinePopMotion((event.target as HTMLInputElement).checked)
}

// ===== M5-01 数据目录（通达信）：查看 / 校验 / 保存并连接 =====
// 与顶栏共用 runTdxApplyFlow。桌面版先在本进程应用，再重扫行情并通知父级重读连接；
// 旧启动器等待服务重新就绪后执行相同的扫描。训练数据目录不走这条链路。
const tdxView = ref<TdxPathSettingsView | null>(null)
const tdxLoadError = ref('')
const tdxPathInput = ref('')
const tdxPathTouched = ref(false)
const tdxChecking = ref(false)
const tdxCheck = ref<TdxCandidateCheckInfo | null>(null)
const tdxCheckError = ref('')
const tdxSaving = ref(false)
const tdxApplying = ref(false)
// 目录选择器打开期间（原生框可能被主窗遮挡，必须给可见的等待与反馈，不再静默）
const tdxPicking = ref(false)
const tdxBusy = computed(() => tdxPicking.value || tdxChecking.value || tdxSaving.value || tdxApplying.value)
const tdxError = ref('')
// MIG-INLINE-01：桌面迁移桥存在时呈现「从 v1.2.7 迁移」常驻入口（纯浏览器形态隐藏）
const desktopMigrationInlineAvailable = computed(() => Boolean((window as unknown as { desktopMigration?: unknown }).desktopMigration))

// ===== V1.2.6 训练数据目录：查看 / 选择 / 保存（写回启动器配置，重启生效） =====
const dataDirView = ref<DataDirSettingsView | null>(null)
const dataDirLoadError = ref('')
const dataDirInput = ref('')
const dataDirTouched = ref(false)
const dataDirSaving = ref(false)
const dataDirError = ref('')

// MIG-ONECLICK-01（2026-10-13 用户拍板）：旧版本数据迁移分栏整体退役——迁移入口
// 收敛到一键工具（migrate-v127/一键迁移.cmd：v1.2.7 目录运行产包 → 移到 v1.3.x 安装目录
// 再运行同一文件自动归位），历史经启动合并管线、录像经应用内自动导入，全程零路径选择。

// ===== UPD-02 关于与更新分栏：在线版本更新（契约=docs/verification/2026-10/UPD-01/design.md §2） =====
// 检查三态＋apply 守卫人话＋状态机轮询；决策核心在 ../updateFlow.ts（纯函数，单测锁定），
// 本组件只做薄执行：fetch→decidePollStep→渲染/排程。真实换装全流程留用户真机验收。
// PACK-04 双通道：packaged 桌面形态探测到 window.desktopUpdates（kind=packaged）时 check/apply
// 走 IPC（electron-updater 通道），进度/状态经事件映射到既有呈现；http 通道（浏览器/dev）分支零改动。
const desktopUpdatesApi = ((): DesktopUpdatesApi | undefined => {
  const holder = window as unknown as { desktopUpdates?: DesktopUpdatesApi }
  return holder.desktopUpdates
})()
/** 更新通道：desktop＝packaged 桌面 IPC；http＝既有 UPD HTTP 端点（零变化） */
const updateChannel = detectUpdateChannel(desktopUpdatesApi)
let desktopUnsubscribe: (() => void) | null = null
const updateVersion = ref<string | null>(null)
const checkPhase = ref<'idle' | 'checking' | 'available' | 'latest' | 'error'>('idle')
const checkErrorText = ref('')
const updateAvailableInfo = ref<{ latestVersion: string, releaseNotes: string | null } | null>(null)
// UPD-NOTIFY-01：经首页更新提示直入本分栏时，以主进程 boot 检查结果为初值——「发现新版本＋
// 更新内容＋下载并更新」即刻呈现（boot 检查已把主进程侧 checked 置位，可直接下载安装）；
// 仅 desktop 通道消费种子（http 通道的服务端不知道 boot 检查，预置可用态会造成假呈现）。
if (props.initialSection === 'about' && updateChannel === 'desktop' && props.seededUpdateNotice) {
  updateAvailableInfo.value = { ...props.seededUpdateNotice }
  checkPhase.value = 'available'
}
const applyStarting = ref(false)
/** 当前呈现的状态机态（''＝未在呈现）；'reconnecting' 仅为呈现哨兵，非契约态 */
const applyPollState = ref('')
const applyPollProgress = ref<number | null>(null)
/** 断线重连尝试次数（1 起；0＝未在重连窗口） */
const applyReconnectAttempt = ref(0)
const applyGuardMessage = ref('')
const applyFailedReason = ref('')
const applyCompletedVersion = ref<string | null>(null)

// CN-FEED-01（UPD-FEED-SETTING）：更新源三态设置（自动＝镜像优先回退官方／官方 GitHub／
// 自定义 URL）。持久化经 server 端点 GET/PUT /api/update/source 落 <dataDir>/update-source.json
// （desktop 与 zip HTTP 链共用；优先级 env 注入 > 用户设置 > 内置默认 auto）。呈现文案为
// proposed_default（含镜像未上线附注——GET mirrorConfigured 如实驱动）。
const updateSourceDraft = ref<{ source: 'auto' | 'official' | 'custom', customUrl: string }>({ source: 'auto', customUrl: '' })
const updateSourceOrigin = ref<'env' | 'config' | 'setting' | 'default'>('default')
const updateSourceMirrorConfigured = ref(false)
const updateSourceSaving = ref(false)
const updateSourceError = ref('')

// ===== GAP1-DIAG 关于与更新分栏：复制诊断信息（2026-10-19 拍板 G1） =====
// 主进程组装纯文本（版本/平台/数据目录/更新通道与最近检查/最近错误/日志尾部，不含训练
// 与交易数据）并写系统剪贴板；纯浏览器/e2e 形态无桥→区块不渲染（fail-closed 探测）。
// 操作成功使用统一 toast；失败原因留在对应按钮下方，可重试。
const desktopDiagnosticsApi = detectDesktopDiagnostics((window as unknown as { desktopDiagnostics?: unknown }).desktopDiagnostics)
const desktopDiagnosticsCanOpenLogs = supportsOpenLogDir(desktopDiagnosticsApi)
const diagCopying = ref(false)
const diagCopyError = ref('')
const diagOpeningLogs = ref(false)
const diagOpenLogsError = ref('')

async function copyDiagnostics(): Promise<void> {
  if (diagCopying.value || !desktopDiagnosticsApi) return
  diagCopying.value = true
  diagCopyError.value = ''
  try {
    const result = await desktopDiagnosticsApi.copyDiagnostics()
    if (result.ok) {
      showToast(DIAG_COPY_DONE_TEXT)
    } else {
      diagCopyError.value = `${DIAG_COPY_FAILED_PREFIX}${result.error}`
    }
  } catch (error) {
    diagCopyError.value = `${DIAG_COPY_FAILED_PREFIX}${displayError(error, '请重试')}`
  } finally {
    diagCopying.value = false
  }
}
async function openOperationLogs(): Promise<void> {
  if (diagOpeningLogs.value || !desktopDiagnosticsApi?.openLogDir) return
  diagOpeningLogs.value = true
  diagOpenLogsError.value = ''
  try {
    const result = await desktopDiagnosticsApi.openLogDir()
    if (result.ok) {
      showToast('已打开操作日志目录')
    } else {
      diagOpenLogsError.value = '打开日志目录失败：' + result.error
    }
  } catch (error) {
    diagOpenLogsError.value = '打开日志目录失败：' + displayError(error, '请重试')
  } finally {
    diagOpeningLogs.value = false
  }
}

interface UpdateSourceView {
  source: 'auto' | 'official' | 'custom'
  customUrl: string | null
  origin: 'env' | 'config' | 'setting' | 'default'
  mirrorConfigured: boolean
}

async function loadUpdateSource(): Promise<void> {
  try {
    const response = await fetch('/api/update/source')
    if (!response.ok) return
    const view = await response.json() as UpdateSourceView
    updateSourceDraft.value = { source: view.source, customUrl: view.customUrl ?? '' }
    updateSourceOrigin.value = view.origin
    updateSourceMirrorConfigured.value = view.mirrorConfigured
  } catch {
    // 服务不可达＝无设置可加载（保持默认呈现），静默
  }
}

async function saveUpdateSource(): Promise<void> {
  if (updateSourceSaving.value) return
  updateSourceSaving.value = true
  updateSourceError.value = ''
  try {
    const payload = updateSourceDraft.value.source === 'custom'
      ? { source: 'custom', customUrl: updateSourceDraft.value.customUrl.trim() }
      : { source: updateSourceDraft.value.source }
    const response = await fetch('/api/update/source', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!response.ok) {
      const detail = await response.json().catch(() => ({})) as { message?: string }
      updateSourceError.value = detail.message ?? `保存失败（HTTP ${response.status}）`
      return
    }
    showToast('更新源已保存，下次检查更新生效')
    await loadUpdateSource()
  } catch (error) {
    updateSourceError.value = displayError(error, '更新源保存失败，请重试')
  } finally {
    updateSourceSaving.value = false
  }
}
let updatePollTimer: ReturnType<typeof setTimeout> | undefined
let updateFailedReconnects = 0
/** 更新流程占线（POST 受理中或状态机轮询中）：禁用「下载并更新」防重复提交 */
const updateInProgress = computed(() =>
  applyStarting.value || (applyPollState.value !== '' && !applyFailedReason.value && applyCompletedVersion.value === null))

/** 状态行文案：desktop 通道新增态（downloaded/installing）用 PACK-04 文案表；http 通道沿用 UPD-02 八态表（值不变） */
const applyStateText = computed(() => {
  const state = applyPollState.value
  if (state === '') return ''
  if (updateChannel === 'desktop') {
    const desktopText = DESKTOP_APPLY_STATE_TEXT[state as DesktopApplyState]
    if (desktopText !== undefined) return desktopText
  }
  return UPDATE_STATE_TEXT[state as UpdateFlowState] ?? ''
})

interface UpdateCheckView {
  currentVersion: string | null
  latestVersion: string | null
  updateAvailable: boolean
  releaseNotes: string | null
  error: string | null
}

interface UpdateStatusView {
  state: string
  progress: number | null
  error: string | null
}

function stopUpdatePolling(): void {
  if (updatePollTimer !== undefined) {
    clearTimeout(updatePollTimer)
    updatePollTimer = undefined
  }
  // PACK-04：desktop 通道事件订阅同步退订（面板关闭/重开不残留监听）
  desktopUnsubscribe?.()
  desktopUnsubscribe = null
}

function resetUpdatePresentation(): void {
  stopUpdatePolling()
  updateFailedReconnects = 0
  applyPollState.value = ''
  applyPollProgress.value = null
  applyReconnectAttempt.value = 0
  applyGuardMessage.value = ''
  applyFailedReason.value = ''
  applyCompletedVersion.value = null
}

async function loadUpdateVersion(): Promise<void> {
  try {
    const response = await fetch('/api/health')
    const health = await response.json() as { currentVersion?: string | null }
    updateVersion.value = typeof health.currentVersion === 'string' && health.currentVersion !== '' ? health.currentVersion : null
  } catch {
    updateVersion.value = null
  }
}

async function runCheckUpdate(): Promise<void> {
  if (checkPhase.value === 'checking') return
  resetUpdatePresentation()
  checkPhase.value = 'checking'
  checkErrorText.value = ''
  try {
    // PACK-04 双通道：packaged 桌面走 IPC（同形视图，三态呈现复用）；否则既有 http 端点
    const view = updateChannel === 'desktop' && desktopUpdatesApi
      ? await desktopUpdatesApi.checkForUpdates()
      : await (async () => {
          const response = await fetch('/api/update/check')
          return await response.json() as UpdateCheckView
        })()
    updateVersion.value = typeof view.currentVersion === 'string' && view.currentVersion !== '' ? view.currentVersion : updateVersion.value
    if (view.updateAvailable && view.latestVersion) {
      updateAvailableInfo.value = { latestVersion: view.latestVersion, releaseNotes: view.releaseNotes }
      checkPhase.value = 'available'
    } else if (view.error) {
      checkErrorText.value = view.error
      checkPhase.value = 'error'
    } else {
      updateAvailableInfo.value = null
      checkPhase.value = 'latest'
    }
  } catch (error) {
    checkErrorText.value = displayError(error, '无法连接更新服务，请稍后重试')
    checkPhase.value = 'error'
  }
}

/** completed 终态：以 /api/health 的 currentVersion 为准呈现（非 targetVersion 回显） */
async function onApplyCompleted(): Promise<void> {
  await loadUpdateVersion()
  applyCompletedVersion.value = updateVersion.value
}

async function pollUpdateStatus(): Promise<void> {
  let fetched: { ok: true, view: UpdateStatusView } | { ok: false }
  try {
    const response = await fetch('/api/update/status')
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    fetched = { ok: true, view: await response.json() as UpdateStatusView }
  } catch {
    fetched = { ok: false }
  }
  const decision = decidePollStep(updateFailedReconnects, fetched)
  if (decision.kind === 'render-state') {
    updateFailedReconnects = 0
    applyReconnectAttempt.value = 0
    applyPollState.value = decision.state
    applyPollProgress.value = decision.progressPercent
    if (decision.state === 'completed') {
      await onApplyCompleted()
      return
    }
    if (decision.state === 'failed') {
      applyFailedReason.value = fetched.ok ? (fetched.view.error ?? '未知原因') : '未知原因'
      return
    }
    if (decision.continueDelayMs !== null) {
      updatePollTimer = setTimeout(() => { void pollUpdateStatus() }, decision.continueDelayMs)
    } else {
      // idle：无更新在途（防御呈现；正常流程不会走到）
      applyPollState.value = ''
    }
    return
  }
  if (decision.kind === 'reconnect') {
    updateFailedReconnects = decision.attempt
    applyReconnectAttempt.value = decision.attempt
    updatePollTimer = setTimeout(() => { void pollUpdateStatus() }, decision.delayMs)
    return
  }
  // give-up：15 次重连用尽（约 30s），包已换新但服务未恢复——指引手动启动
  applyFailedReason.value = '等待训练器恢复超时：若页面长期无响应，请手动运行 Start.cmd 启动'
}

async function startUpdateApply(): Promise<void> {
  if (updateInProgress.value) return
  if (!await confirmAction({
    title: '下载并更新',
    message: '将下载新版本并自动重启训练器，更新过程中请勿关闭窗口。确定继续？',
    confirmLabel: '继续更新',
  })) return
  applyStarting.value = true
  applyGuardMessage.value = ''
  applyFailedReason.value = ''
  applyCompletedVersion.value = null
  try {
    // PACK-04 双通道：packaged 桌面走 IPC downloadAndInstall（下载→事件进度→排空→安装重启）
    if (updateChannel === 'desktop' && desktopUpdatesApi) {
      desktopUnsubscribe?.()
      desktopUnsubscribe = desktopUpdatesApi.onUpdateEvent(event => {
        const view = desktopEventToApplyView(event)
        applyPollState.value = view.state
        applyPollProgress.value = 'progressPercent' in view ? view.progressPercent : null
        if (view.state === 'failed') applyFailedReason.value = view.message
      })
      applyPollState.value = 'downloading'
      applyPollProgress.value = 0
      const outcome = await desktopUpdatesApi.downloadAndInstall()
      if (!outcome.ok) {
        applyGuardMessage.value = outcome.error
      }
      return
    }
    const response = await fetch('/api/update/apply', { method: 'POST' })
    if (response.status !== 202) {
      // 守卫拒绝（503/409/502）：人话呈现，不进入轮询，留在可重试态
      const payload = await response.json().catch(() => ({})) as { error?: string, message?: string }
      applyGuardMessage.value = updateGuardText(payload.error ?? null, payload.message ?? null)
      return
    }
    updateFailedReconnects = 0
    applyPollState.value = 'downloading'
    applyPollProgress.value = 0
    await pollUpdateStatus()
  } catch (error) {
    applyGuardMessage.value = displayError(error, '更新失败，请稍后重试')
  } finally {
    applyStarting.value = false
  }
}

/** 分栏激活：拉当前版本＋若服务端有进行中/终态更新则恢复呈现（更新跨重启窗口，用户可能关开面板） */
async function enterAboutSection(): Promise<void> {
  await loadUpdateVersion()
  void loadUpdateSource()
  try {
    const response = await fetch('/api/update/status')
    if (!response.ok) return
    const view = await response.json() as UpdateStatusView
    if (isBusyUpdatePhase(view.state)) {
      applyPollState.value = view.state
      updateFailedReconnects = 0
      void pollUpdateStatus()
    } else if (view.state === 'completed') {
      applyPollState.value = 'completed'
      await onApplyCompleted()
    } else if (view.state === 'failed') {
      applyPollState.value = 'failed'
      applyFailedReason.value = view.error ?? '未知原因'
    }
  } catch {
    // 服务不可达＝无进行中的更新可恢复（正常启动态），静默
  }
}

// UPD-NOTIFY-01：immediate——经首页更新提示直入 about 分栏（初始值即 about，无变化事件）
// 时同样执行分栏激活逻辑（版本号加载＋进行中/终态更新恢复）。
watch(activeSection, section => {
  if (section === 'about') void enterAboutSection()
}, { immediate: true })

async function chooseDataDirDirectory(): Promise<void> {
  if (dataDirSaving.value) return
  dataDirError.value = ''
  try {
    const picked = await selectSetupDirectory()
    if (picked.status !== 'selected' || !picked.path) return
    dataDirInput.value = picked.path
    dataDirTouched.value = true
  } catch (error) {
    dataDirError.value = displayError(error, '目录选择失败，可重试')
  }
}

async function saveDataDir(): Promise<void> {
  const candidate = dataDirInput.value.trim()
  if (dataDirSaving.value || candidate === '') return
  dataDirSaving.value = true
  dataDirError.value = ''
  try {
    await putDataDir(candidate)
    showToast('已保存，重启训练器后生效')
    dataDirTouched.value = false
  } catch (error) {
    dataDirError.value = displayError(error, '保存失败，未更改已保存目录')
  } finally {
    dataDirSaving.value = false
  }
}

async function checkTdxPath(): Promise<void> {
  if (tdxChecking.value || tdxSaving.value || tdxApplying.value) return
  const root = tdxPathInput.value.trim()
  if (root === '') {
    tdxCheckError.value = '请先填写通达信安装根目录'
    return
  }
  tdxChecking.value = true
  tdxCheckError.value = ''
  try {
    const result = await validateTdxPath(root)
    tdxCheck.value = result.check
  } catch (error) {
    tdxCheck.value = null
    tdxCheckError.value = displayError(error, '检查失败，可重试')
  } finally {
    tdxChecking.value = false
  }
}

async function saveTdxPath(): Promise<void> {
  if (tdxBusy.value) return
  const root = tdxPathInput.value.trim()
  if (root === '') {
    tdxError.value = '请先填写通达信安装根目录'
    return
  }
  tdxSaving.value = true
  tdxError.value = ''
  tdxCheck.value = null
  try {
    // TDX-RECONNECT-01：桌面即时连接；旧启动器回退到受控重启链。
    // 保存失败（复验 400 等）由 error 分支呈现可行动 message，已保存选择原样保留；
    // 重启未达 ready 由监管进程回滚保存的选择，restart-failed 分支如实呈现原因。
    tdxApplying.value = true
    const outcome = await runTdxApplyFlow(root, {
      saveChoice: saveSetupChoice,
      applyChoice: applySetupChoice,
      fetchStatus: fetchRestartStatus,
      wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
      newAttemptId: () => crypto.randomUUID(),
    })
    if (outcome.kind === 'ready') {
      await scanConnectedDirectory()
      showToast('已切换到新的通达信目录')
      await refreshTdxView()
      // manual：用户显式保存动作链路，不受「自动检查日线数据」偏好门闩（M5-01 手动路径口径）
      await checkDataStatus({ force: true, manual: true })
      emit('tdx-connected')
      return
    }
    if (outcome.kind === 'saved-only') {
      showToast(`已保存：${outcome.reason ?? '将在下次启动服务时生效'}`)
      await refreshTdxView()
      return
    }
    if (outcome.kind === 'restart-failed') {
      tdxError.value = outcome.reason ?? `重启未完成（${outcome.phase}），保存的选择已回滚`
      await refreshTdxView()
      return
    }
    if (outcome.kind === 'timeout') {
      tdxError.value = '重启确认超时：服务可能仍在切换，请稍后刷新页面查看连接状态'
      await refreshTdxView()
      return
    }
    tdxError.value = outcome.message
    await refreshTdxView()
  } finally {
    tdxApplying.value = false
    tdxSaving.value = false
  }
}

async function refreshTdxView(): Promise<void> {
  try {
    tdxView.value = await fetchTdxPathSettings()
  } catch { /* 服务可能仍在切换窗口；下次打开分栏会重新读取 */ }
}

async function chooseTdxDirectory(): Promise<void> {
  if (tdxBusy.value) return
  tdxCheckError.value = ''
  tdxError.value = ''
  tdxPicking.value = true
  try {
    const picked = await selectSetupDirectory()
    // 2026-10-24 bug-loop：非 selected 的失败态此前静默返回（用户报「点选择没反应」）；
    // 与首配向导同口径给结构化原因，cancelled 仍不打扰
    const feedback = directoryPickFeedback(picked)
    if (feedback !== null) {
      tdxCheckError.value = feedback
      return
    }
    if (picked.status !== 'selected' || !picked.path) return
    tdxPathInput.value = picked.path
    tdxPathTouched.value = true
    await checkTdxPath()
  } catch (error) {
    tdxCheckError.value = displayError(error, '目录选择失败，可重试')
  } finally {
    tdxPicking.value = false
  }
}

// 返修 F3：Tab 焦点陷阱——焦点在首/末可聚焦元素时回绕到另一端，
// 配合背景 inert，保证 Tab/Shift+Tab 永远不出弹层；Esc 关闭。
function trapFocus(event: KeyboardEvent): void {
  if (event.key === 'Escape') { event.preventDefault(); close(); return }
  if (event.key !== 'Tab') return
  const focusable = panelRef.value?.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
  )
  if (!focusable || focusable.length === 0) return
  const list = Array.from(focusable)
  const first = list[0]
  const last = list[list.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey && (active === first || !panelRef.value?.contains(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || !panelRef.value?.contains(active))) {
    event.preventDefault()
    first.focus()
  }
}

function close(): void {
  // 取消不保存：本局与默认都不因关闭而改变
  emit('close')
}
</script>

<template>
  <div class="settings-mask" @click.self="close">
    <div ref="panelRef" class="settings-panel training-settings-panel" role="dialog" aria-modal="true" aria-label="训练默认设置" tabindex="-1" @keydown="trapFocus" @keydown.stop>
      <header class="settings-head">
        <h2>训练默认设置</h2>
        <button class="ghost-button" aria-label="关闭" title="关闭" @click="close">✕</button>
      </header>
      <p class="settings-note">这里的默认只影响新训练；进行中的训练按创建时冻结的规则继续。</p>
      <p v-if="loadError" class="settings-repair" role="alert">{{ loadError }}：核对以下表单并重新保存即可修复。</p>
      <div class="settings-layout" :class="{ 'has-save-footer': activeSection === 'defaults' }">
        <nav class="settings-nav" aria-label="设置类别">
          <button type="button" :class="{ selected: activeSection === 'defaults' }" @click="activeSection = 'defaults'">默认设置</button>
          <button type="button" :class="{ selected: activeSection === 'preferences' }" @click="activeSection = 'preferences'">偏好设置</button>
          <button type="button" :class="{ selected: activeSection === 'theme' }" @click="activeSection = 'theme'">主题配色</button>
          <button type="button" :class="{ selected: activeSection === 'animation' }" @click="activeSection = 'animation'">动画效果</button>
          <button type="button" :class="{ selected: activeSection === 'companion' }" @click="activeSection = 'companion'">陪伴</button>
          <button type="button" :class="{ selected: activeSection === 'data' }" @click="activeSection = 'data'">数据目录</button>
          <button type="button" :class="{ selected: activeSection === 'about' }" @click="activeSection = 'about'">关于与更新</button>
        </nav>
        <div class="settings-content">
        <section v-if="activeSection === 'defaults'" class="settings-section settings-default-section" aria-label="默认设置">
        <label class="settings-row">
        <input v-model="feesEnabled" type="checkbox" aria-label="新训练收取手续费（佣金/印花税）" @change="markFormDirty()" />
        <span class="settings-row-text">
          <strong>收取手续费</strong>
          <small>佣金率、最低佣金、卖出印花税率可配置；费用四舍五入到分。默认关闭，开启后按本栏费率扣费。</small>
        </span>
      </label>
      <div class="settings-fee-box" role="group" aria-label="费率设置">
        <div class="settings-row settings-column">
          <label class="settings-field-label" for="training-default-commission">佣金率（万分之，仅影响新训练）</label>
          <input id="training-default-commission" v-model="commissionWanText" type="number" step="0.1" min="0" max="100" aria-label="佣金率（万分之）" @input="markFormDirty()" />
        </div>
        <div class="settings-row settings-column">
          <label class="settings-field-label" for="training-default-minimum-commission">最低佣金（元；0＝免 5）</label>
          <input id="training-default-minimum-commission" v-model="minimumCommissionText" type="number" step="0.01" min="0" max="1000000" aria-label="最低佣金（元）" @input="markFormDirty()" />
        </div>
        <div class="settings-row settings-column">
          <label class="settings-field-label" for="training-default-stamp">卖出印花税率（万分之）</label>
          <input id="training-default-stamp" v-model="stampWanText" type="number" step="0.1" min="0" max="100" aria-label="卖出印花税率（万分之）" @input="markFormDirty()" />
        </div>
        <div class="settings-fee-presets" role="group" aria-label="费率预设">
          <button type="button" class="ghost-button" @click="applyFeePreset(2.5, 5)">万 2.5 · 最低 5</button>
          <button type="button" class="ghost-button" @click="applyFeePreset(3, 5)">万 3 · 最低 5</button>
          <button type="button" class="ghost-button" @click="applyFeePreset(1, 0)">万 1 免 5</button>
          <button type="button" class="ghost-button" @click="applyFeePreset(0.8, 0)">万 0.8 免 5</button>
          <button type="button" class="ghost-button" @click="applyFeePreset(0.6, 0)">万 0.6 免 5</button>
        </div>
        <small>费率随新训练冻结进本局规则快照；已结算训练与录像回放不受影响。</small>
      </div>
      <label class="settings-row">
        <input v-model="tPlusOne" type="checkbox" aria-label="新训练启用 T+1（当日买入次日可卖）" @change="markFormDirty()" />
        <span class="settings-row-text">
          <strong>T+1 限制</strong>
          <small>当日买入的股票次一交易日才能卖出。默认开启。</small>
        </span>
      </label>
      <div class="settings-row settings-column">
        <label class="settings-field-label" for="training-default-initial-cash">默认初始资金（元，仅影响新训练）</label>
        <input
          id="training-default-initial-cash" v-model="initialCashText" type="number" step="0.01" min="0.01"
          :max="1000000000" aria-label="默认初始资金（元）" @input="markFormDirty()"
        />
        <small>0.01 至 1,000,000,000 元，至多两位小数；默认 1,000,000。</small>
      </div>
      <div class="settings-row settings-column">
        <span class="settings-field-label" id="training-default-adjust-label">默认复权方式（仅影响新训练，创建后锁定）</span>
        <div class="settings-adjust-grid" role="radiogroup" aria-labelledby="training-default-adjust-label">
          <button
            type="button" :class="{ selected: adjustMode === 'forward' }" role="radio"
            :aria-checked="adjustMode === 'forward'" @click="adjustMode = 'forward'; markFormDirty()"
          >前复权</button>
          <button
            type="button" :class="{ selected: adjustMode === 'raw' }" role="radio"
            :aria-checked="adjustMode === 'raw'" @click="adjustMode = 'raw'; markFormDirty()"
          >不复权</button>
        </div>
        <small>默认复权用于之后新建的训练；创建时仍可显式选择覆盖。</small>
      </div>
      <div class="settings-row settings-column">
        <label class="settings-field-label" for="training-random-cooldown">随机冷却场数</label>
        <input id="training-random-cooldown" v-model="cooldownText" type="number" min="0" max="1000" step="1"
          :aria-invalid="cooldownInvalid" aria-describedby="cooldown-hint" @input="markFormDirty()" />
        <small id="cooldown-hint">默认 10 场，填 0 关闭冷却。只计算有成交的随机选股训练，候选不足时先放回最早冷却的股票。</small>
      </div>
      <div class="settings-fixed">
        <span>固定规则（不可修改）：一手 {{ settings?.lotSize ?? 100 }} 股 · 买入仓位按总权益 · 按当日原始收盘价成交</span>
      </div>
        </section>
      <section v-if="activeSection === 'preferences'" class="settings-section" aria-label="应用偏好">
        <h3>应用偏好</h3>
        <label class="settings-row">
          <input
            v-model="autoDataCheckForm" type="checkbox" :disabled="appPrefSaving"
            aria-label="自动检查日线数据" @change="onAutoDataCheckChange"
          />
          <span class="settings-row-text">
            <strong>自动检查日线数据</strong>
            <small>开启时：应用启动、回到前台与页面停留期间自动检查本地日线状态（约 60 秒一次，只读状态，不下载数据）。关闭后仅在点击「更新日线 / 重新读取」时检查。默认开启，切换后立即保存生效。</small>
          </span>
        </label>
        <p v-if="appPrefLoadError" class="error-text" role="alert">{{ appPrefLoadError }}</p>
        <p v-if="appPrefError" class="error-text" role="alert">{{ appPrefError }}</p>
        <div class="tool-preferences">
          <h4>常用画线工具</h4>
          <p class="settings-section-note">勾选会显示在训练工具条；选中工具后可设置默认颜色、线宽、线型和文本字号，下一局训练生效。</p>
          <div class="tool-preference-list">
            <label v-for="tool in DRAW_TOOLS" :key="tool.name" class="tool-preference-item">
              <input type="checkbox" :checked="favoriteToolNames.includes(tool.name)" @change="toggleFavoriteTool(tool.name)" />
              <button type="button" :class="{ selected: selectedTool === tool.name }" @click="selectTool(tool.name)">{{ tool.label }}</button>
            </label>
          </div>
          <div v-if="isFixedArrowTool(selectedTool)" class="tool-style-editor fixed-tool-style">
            <strong>{{ DRAW_TOOLS.find(tool => tool.name === selectedTool)?.label }}固定样式</strong>
            <p class="settings-section-note">看涨箭头固定为红色向上箭头，看跌箭头固定为绿色向下箭头，样式不可修改。</p>
          </div>
          <div v-else class="tool-style-editor">
            <strong>{{ DRAW_TOOLS.find(tool => tool.name === selectedTool)?.label ?? '线条' }}默认样式</strong>
            <label>线条颜色<input v-model="selectedToolPreference.color" type="color" @change="persistToolPreferences" /></label>
            <label>线条粗细<input v-model.number="selectedToolPreference.size" type="number" min="1" max="5" step="1" @change="persistToolPreferences" /></label>
            <label>线型<select v-model="selectedToolPreference.style" @change="persistToolPreferences"><option value="solid">实线</option><option value="dashed">虚线</option><option value="dotted">点线</option></select></label>
            <label>文本颜色<input v-model="selectedToolPreference.textColor" type="color" @change="persistToolPreferences" /></label>
            <label>文本字号<input v-model.number="selectedToolPreference.textSize" type="number" min="10" max="36" step="1" @change="persistToolPreferences" /></label>
            <button type="button" class="ghost-button" @click="resetToolPreference">恢复当前工具默认</button>
          </div>
        </div>
        <div class="shortcut-preferences">
          <h4>训练快捷键</h4>
          <p class="settings-section-note">每个操作最多设置两个快捷键；组合键表示同时按下，重复组合会被拒绝。点击“设置”后按下一个或两个按键即可保存。</p>
          <div class="shortcut-list">
            <div v-for="action in SHORTCUT_ACTIONS" :key="action" class="shortcut-row">
              <span class="shortcut-label">{{ SHORTCUT_ACTION_LABELS[action] }}</span>
              <div class="shortcut-bindings">
                <template v-for="slotIndex in [0, 1]" :key="slotIndex">
                  <button type="button" class="shortcut-binding" :disabled="shortcutSaving" :class="{ recording: isRecordingShortcut(action, slotIndex) }" :aria-label="`${SHORTCUT_ACTION_LABELS[action]}快捷键${slotIndex + 1}`" @click="beginShortcutCapture(action, slotIndex)">{{ recordingLabel(action, slotIndex) }}</button>
                  <button v-if="hasShortcut(action, slotIndex)" type="button" class="shortcut-clear" :disabled="shortcutSaving" :aria-label="`清除${SHORTCUT_ACTION_LABELS[action]}快捷键${slotIndex + 1}`" @click="clearShortcut(action, slotIndex)">清除</button>
                </template>
              </div>
            </div>
          </div>
          <p v-if="shortcutError" class="error-text" role="alert">{{ shortcutError }}</p>
        </div>
      </section>
      <section v-if="activeSection === 'theme'" class="settings-section" aria-label="主题配色">
        <h3>主题配色</h3>
        <p class="settings-section-note">先选一套预设，再按需微调。改动即时生效并保存在本机浏览器，不上传服务器、不写入录像。涨跌方向色锁定红涨绿跌，K 线锁定阳线空心、阴线实心，这两项不可关闭。</p>
        <div class="theme-presets" role="radiogroup" aria-label="预设主题">
          <button
            v-for="id in PRESET_ORDER" :key="id" type="button" role="radio"
            :aria-checked="themeState.presetId === id ? 'true' : 'false'" :class="{ selected: themeState.presetId === id }"
            @click="setPreset(id)"
          >
            <span class="theme-preset-swatches" aria-hidden="true">
              <i :style="{ background: PRESETS[id].tokens.chart.background }"></i>
              <i :style="{ background: PRESETS[id].tokens.chart.up }"></i>
              <i :style="{ background: PRESETS[id].tokens.chart.down }"></i>
              <i :style="{ background: PRESETS[id].tokens.chart.ma[0] }"></i>
              <i :style="{ background: PRESETS[id].tokens.accent }"></i>
            </span>
            <strong>{{ PRESETS[id].name }}</strong>
            <small>{{ PRESETS[id].description }}</small>
          </button>
        </div>
        <div class="theme-preview-box">
          <svg class="theme-preview" :viewBox="`0 0 ${themePreview.width} ${themePreview.height}`" role="img" aria-label="当前主题的图表配色预览">
            <rect :width="themePreview.width" :height="themePreview.height" :fill="themeChart.background" />
            <line
              v-for="(y, index) in themePreview.gridLines" :key="`grid-${index}`"
              :x1="themePreview.padLeft" :x2="themePreview.width - themePreview.padRight" :y1="y" :y2="y"
              :stroke="themeChart.grid" stroke-width="1"
            />
            <g v-for="(candle, index) in themePreview.candles" :key="`candle-${index}`">
              <line :x1="candle.x" :x2="candle.x" :y1="candle.wickTop" :y2="candle.wickBottom" :stroke="candle.up ? themeChart.up : themeChart.down" stroke-width="1" />
              <rect
                :x="candle.x - candle.width / 2" :y="candle.bodyTop" :width="candle.width" :height="candle.bodyHeight"
                :fill="candle.up ? 'none' : themeChart.down" :stroke="candle.up ? themeChart.up : themeChart.down" stroke-width="1"
              />
            </g>
            <polyline
              v-for="(line, index) in themePreview.maLines" :key="`ma-${index}`"
              :points="line.points" fill="none" :stroke="line.color" stroke-width="1.2"
            />
            <line
              :x1="themePreview.padLeft" :x2="themePreview.width - themePreview.padRight" :y1="themePreview.lastY" :y2="themePreview.lastY"
              :stroke="themeChart.crosshair" stroke-width="1" stroke-dasharray="4 4"
            />
            <text
              v-for="label in themePreview.axisLabels" :key="`axis-${label.text}`"
              :x="themePreview.width - themePreview.padRight + 4" :y="label.y" :fill="themeChart.axisText" font-size="9"
            >{{ label.text }}</text>
          </svg>
          <div class="theme-preview-legend">
            <span><i :style="{ background: themeChart.up }"></i>涨</span>
            <span><i :style="{ background: themeChart.down }"></i>跌</span>
            <span><i :style="{ background: themeChart.flat }"></i>平</span>
            <span><i :style="{ background: themeAccent }"></i>界面主题色</span>
          </div>
        </div>
        <div class="theme-group">
          <h4>界面主题色</h4>
          <p class="settings-section-note">影响按钮、选中态与焦点环等界面强调色，不改变图表涨跌配色。</p>
          <div class="theme-color-row">
            <label for="theme-accent">主题色</label>
            <input id="theme-accent" type="color" :value="themeAccent" @input="onThemeAccentInput" />
            <button v-if="themeState.overrides.accent" type="button" class="ghost-button" @click="clearAccent()">恢复预设</button>
          </div>
        </div>
        <div class="theme-group">
          <h4>图表配色</h4>
          <p class="settings-section-note">上涨色只能在红系、下跌色只能在绿系色相范围内调整；选了范围外的颜色会自动拉回，方向不会反转。</p>
          <div v-for="field in THEME_SCALAR_FIELDS" :key="field.key" class="theme-color-row">
            <label :for="`theme-${field.key}`">
              {{ field.label }}
              <small v-if="field.hint">{{ field.hint }}</small>
            </label>
            <input :id="`theme-${field.key}`" type="color" :value="themeChart[field.key]" @input="onThemeScalarInput(field.key, $event)" />
            <button v-if="themeScalarOverridden(field.key)" type="button" class="ghost-button" @click="clearChartColor(field.key)">恢复预设</button>
          </div>
        </div>
        <div class="theme-group">
          <h4>均线</h4>
          <p class="settings-section-note">与公式工作台「均线设置」共用同一份线色：这里改的就是那里的颜色。预设色只套到没改过的线；训练进行中不能改周期，需训练结束后或退出模拟训练模式后到公式工作台里改。</p>
          <div v-for="index in THEME_MA_INDEXES" :key="`ma-${index}`" class="theme-color-row">
            <label :for="`theme-ma-${index}`">{{ themeMaLabel(index) }}</label>
            <input :id="`theme-ma-${index}`" type="color" :value="themeMaColor(index)" @input="onThemeMaInput(index, $event)" />
            <button v-if="themeMaOverridden(index)" type="button" class="ghost-button" @click="onThemeMaRestore(index)">恢复预设</button>
          </div>
        </div>
        <div v-for="group in THEME_LINE_GROUPS" :key="group.key" class="theme-group">
          <h4>{{ group.label }}</h4>
          <p v-if="group.hint" class="settings-section-note">{{ group.hint }}</p>
          <div v-for="(lineLabel, index) in group.lines" :key="`${group.key}-${index}`" class="theme-color-row">
            <label :for="`theme-${group.key}-${index}`">{{ lineLabel }}</label>
            <input :id="`theme-${group.key}-${index}`" type="color" :value="themeLineColor(group.key, index)" @input="onThemeLineInput(group.key, index, $event)" />
            <button v-if="themeLineOverridden(group.key, index)" type="button" class="ghost-button" @click="clearChartLineColor(group.key, index)">恢复预设</button>
          </div>
        </div>
        <div class="theme-actions">
          <button type="button" class="ghost-button" :disabled="!themeHasOverrides" @click="resetOverrides()">清除全部自定义</button>
          <button type="button" class="ghost-button" @click="resetTheme()">恢复默认主题</button>
        </div>
      </section>
      <section v-if="activeSection === 'animation'" class="settings-section settings-default-section" aria-label="动画效果">
        <h3>动画效果</h3>
        <p class="settings-section-note">控制训练界面中的动画呈现，切换后立即生效并自动记住；未来其它动画设置也将收纳在此分栏。</p>
        <label class="settings-row">
          <input type="checkbox" :checked="appOdoMotion" aria-label="数字滚动动效" @change="onOdoMotionChange" />
          <span class="settings-row-text">
            <strong>数字滚动动效</strong>
            <small>开启时，训练中账户权益与收益率数值变化会以约 0.3–0.6 秒的滚动动画过渡；关闭后数值直接跳变。默认开启。</small>
          </span>
        </label>
        <label class="settings-row">
          <input type="checkbox" :checked="tourMotion" aria-label="引导过渡动效" @change="setTourMotion(($event.target as HTMLInputElement).checked)" />
          <span class="settings-row-text">
            <strong>引导过渡动效</strong>
            <small>开启时，新手引导卡片与高亮环有约 160–200 毫秒淡入；关闭后即时显示。默认开启。</small>
          </span>
        </label>
        <label class="settings-row">
          <input type="checkbox" :checked="appKlinePopMotion" aria-label="新 K 线弹出动画" @change="onKlinePopChange" />
          <span class="settings-row-text">
            <strong>新 K 线弹出动画</strong>
            <small>训练推进新增一根 K 线时轻弹约半秒；关闭后直接显示，录像回放不播放。默认开启。</small>
          </span>
        </label>
        <label class="settings-row">
          <input type="checkbox" :checked="appKittenMotion" aria-label="小花猫动画" @change="setKittenMotion(($event.target as HTMLInputElement).checked)" />
          <span class="settings-row-text">
            <strong>小花猫动画</strong>
            <small>只控制小花猫的动作（悬停、表情、尾巴等），不控制语录文案；关闭后立即停止。</small>
          </span>
        </label>
      </section>
      <section v-if="activeSection === 'companion'" class="settings-section settings-default-section" aria-label="陪伴">
        <h3>陪伴</h3>
        <CompanionPicker />
        <label class="settings-row">
          <input type="checkbox" :checked="appKittenGaze" aria-label="眼神跟随鼠标" @change="setKittenGaze(($event.target as HTMLInputElement).checked)" />
          <span class="settings-row-text"><strong>眼神跟随鼠标</strong>
            <small>{{ appKittenMotion ? '只在训练器窗口内跟随，移出窗口时回正。' : '小花猫动画已关闭，重新开启动画后才会跟随。' }}</small>
          </span>
        </label>
        <label class="settings-row">
          <input type="checkbox" :checked="appCompanionEnabled" aria-label="训练中的陪伴语录" @change="setCompanionEnabled(($event.target as HTMLInputElement).checked)" />
          <span class="settings-row-text"><strong>训练中的陪伴语录</strong>
            <small>控制问候、摸猫回应和训练中的气泡。关闭后，小猫仍会陪在旁边。</small>
          </span>
        </label>
      </section>
      <section v-if="activeSection === 'data'" class="settings-section" aria-label="数据目录">
        <h4 class="settings-subsection">训练数据目录</h4>
        <p class="settings-section-note">
          <span>当前生效：<code>{{ dataDirView ? `${dataDirView.effectiveDir}（${dataDirView.databaseFile}）` : '读取中…' }}</code></span>
          <span v-if="dataDirView?.configuredDir === null && dataDirView?.defaultDir">；未自定义（默认 {{ dataDirView.defaultDir }}，各版本安装目录相互独立）</span>
          <span v-else-if="dataDirView?.configuredDir">；已自定义：{{ dataDirView.configuredDir }}</span>
        </p>
        <div class="settings-row settings-column">
          <label class="settings-field-label" for="data-dir-input">历史训练数据保存目录</label>
          <input
            id="data-dir-input" v-model="dataDirInput" type="text" spellcheck="false"
            aria-label="历史训练数据保存目录" placeholder="可点击下方按钮选择目录"
            @input="dataDirTouched = true"
          />
          <small>历史模拟训练数据（含排行与成绩单复盘用的数据库文件）保存在此目录；保存后需重启训练器生效。切换目录后仅能看到新目录中的历史训练与排行。旧版本曾默认保存于用户主目录 {{ dataDirView?.legacyDefaultDir ?? '' }}，需要沿用旧数据可填入该路径。</small>
        </div>
        <div class="settings-actions">
          <button class="ghost-button" :disabled="dataDirSaving" @click="chooseDataDirDirectory">选择文件夹…</button>
          <button class="primary-action" :disabled="dataDirSaving || dataDirInput.trim() === ''" @click="saveDataDir">{{ dataDirSaving ? '保存中…' : '保存训练数据目录' }}</button>
        </div>
        <p v-if="dataDirLoadError" class="error-text" role="alert">{{ dataDirLoadError }}</p>
        <p v-if="dataDirError" class="error-text" role="alert">{{ dataDirError }}</p>

        <h4 class="settings-subsection">数据目录（通达信）</h4>
        <!-- 2026-10-24 bug-loop：来源为 env/explicit-config（启动方式显式钉死，如验收包冻结样本）时
             事前明示，而不是等用户保存后才在 reason 里告知「不会覆盖它」 -->
        <p v-if="tdxView && tdxSourceLocked(tdxView.effectiveSource ?? null)" class="settings-tdx-locked" role="note">
          当前行情目录由启动方式显式指定（例如验收包随包冻结样本）；在此保存的选择不会覆盖它，应用内的「更新日线」也不会改变该目录的数据。如需使用自身通达信行情，请使用完整安装版训练器。
        </p>
        <p class="settings-section-note">
          <span>当前生效：<code>{{ tdxView?.effectiveRoot ?? '未找到（离线导入回放仍可用）' }}</code><template v-if="tdxView?.effectiveSource">（来源：{{ tdxView.effectiveSource === 'env' ? '环境变量/启动方式指定' : tdxView.effectiveSource === 'explicit-config' ? '配置文件显式指定' : tdxView.effectiveSource === 'saved-choice' ? '已保存的选择' : '自动发现' }}）</template></span>
          <span v-if="tdxView?.savedChoice">；已保存：<code>{{ tdxView.savedChoice.root }}</code><template v-if="tdxView.savedChoice.root !== tdxView.effectiveRoot">（尚未切换，当前仍使用原目录）</template></span>
          <span v-else>；尚未保存过选择</span>
        </p>
        <div class="settings-row settings-column">
          <label class="settings-field-label" for="tdx-path-input">通达信安装根目录</label>
          <input
            id="tdx-path-input" v-model="tdxPathInput" type="text" spellcheck="false"
            aria-label="通达信安装根目录" placeholder="可点击下方按钮选择目录"
            :disabled="tdxBusy" @input="tdxPathTouched = true; tdxCheck = null; tdxCheckError = tdxError = ''"
          />
          <small>选择包含 vipdoc 与 T0002 的通达信根目录。连接后自动读取本地日线，保存失败不会改动之前的选择。进行中的训练不会换源。</small>
        </div>
        <div class="settings-actions">
          <button class="ghost-button" :disabled="tdxBusy" @click="chooseTdxDirectory">{{ tdxPicking ? '已打开选择器…' : '选择文件夹…' }}</button>
          <button class="ghost-button" :disabled="tdxBusy" @click="checkTdxPath">{{ tdxChecking ? '检查中…' : '检查此路径' }}</button>
          <button class="primary-action" :disabled="tdxBusy || tdxPathInput.trim() === ''" @click="saveTdxPath">{{ tdxApplying ? '生效中…' : tdxSaving ? '保存中…' : '保存数据目录' }}</button>
        </div>
        <p v-if="tdxPicking" class="settings-section-note" role="status">已打开 Windows 目录选择器，请在前置窗口中选择通达信根目录（包含 vipdoc 与 T0002）；点击取消可返回。</p>
        <div v-if="tdxCheck" class="settings-tdx-check" role="status">
          <span>
            {{ tdxCheck.recognized && tdxCheck.readable ? '✓ 该目录可用' : '✕ 该目录暂不可用' }}：
            日线文件 {{ tdxCheck.dailyFileCount }} 个<template v-if="tdxCheck.latestDate">，最新 {{ tdxCheck.latestDate }}</template>；
            权息{{ tdxCheck.hasAdjustment ? '有' : '缺' }}、股票名称{{ tdxCheck.hasNames ? '有' : '缺' }}、基准指数{{ tdxCheck.hasBenchmark ? '有' : '缺' }}
          </span>
          <ul v-if="tdxCheck.problems.length > 0">
            <li v-for="problem in tdxCheck.problems" :key="problem">{{ problem }}</li>
          </ul>
        </div>
        <p v-if="tdxCheckError" class="error-text" role="alert">{{ tdxCheckError }}</p>
        <p v-if="tdxLoadError" class="error-text" role="alert">{{ tdxLoadError }}</p>
        <p v-if="tdxError" class="error-text" role="alert">{{ tdxError }}</p>

        <!-- MIG-INLINE-01 常驻入口（用户拍板：首启弹一次可跳过，设置页保留入口） -->
        <div v-if="desktopMigrationInlineAvailable" class="settings-actions">
          <button class="ghost-button" @click="emit('open-migration')">从 v1.2.7 迁移老数据…</button>
        </div>
      </section>
      <section v-if="activeSection === 'about'" class="settings-section" aria-label="关于与更新">
        <h3>关于与更新</h3>
        <p class="settings-section-note">检查并安装训练器新版本；更新前会自动备份，历史训练数据保留在本地，更新完成后自动重启。</p>
        <p class="update-current-version">当前版本：{{ versionLabel(updateVersion) }}</p>
        <div class="settings-actions about-entry-actions">
          <button type="button" class="ghost-button" :disabled="trainingInProgress" @click="emit('open-whats-new')">更新日志</button>
          <button type="button" class="ghost-button" :disabled="trainingInProgress" @click="emit('open-usage-help')">使用说明</button>
          <button type="button" class="ghost-button" :disabled="trainingInProgress" data-tour="about-tour-replay" @click="emit('open-onboarding-tour')">新手引导</button>
          <a class="ghost-button about-github-link" href="https://github.com/m1kuStark/a-share-kline-trainer" target="_blank" rel="noopener noreferrer" title="在浏览器打开 https://github.com/m1kuStark/a-share-kline-trainer" aria-label="在浏览器打开 K 线训练器 GitHub 仓库">GitHub 仓库</a>
        </div>
        <p v-if="trainingInProgress" class="about-training-lock" role="note">训练进行中不能查看更新日志、使用说明与新手引导；训练结束后或退出模拟训练模式后才能查看。</p>
        <div class="update-source-setting" role="group" aria-label="更新源">
          <p class="update-source-label">更新源</p>
          <label class="update-source-option"><input type="radio" value="auto" v-model="updateSourceDraft.source">自动（推荐）</label>
          <p class="update-source-hint">{{ updateSourceMirrorConfigured ? '国内镜像优先，失败自动回退官方 GitHub' : '当前走官方 GitHub 源；国内镜像上线后自动启用镜像优先回退' }}</p>
          <label class="update-source-option"><input type="radio" value="official" v-model="updateSourceDraft.source">官方 GitHub</label>
          <label class="update-source-option"><input type="radio" value="custom" v-model="updateSourceDraft.source">自定义 URL</label>
          <input
            v-if="updateSourceDraft.source === 'custom'"
            v-model="updateSourceDraft.customUrl"
            class="update-source-url" type="text" placeholder="https://…/（latest.yml 所在目录）"
            :disabled="updateSourceOrigin === 'env'"
          >
          <div class="settings-actions">
            <button class="ghost-button" :disabled="updateSourceSaving || updateSourceOrigin === 'env'" @click="saveUpdateSource">
              {{ updateSourceSaving ? '保存中…' : '保存更新源' }}
            </button>
          </div>
          <p v-if="updateSourceOrigin === 'env'" class="update-source-origin" role="note">更新源已由环境变量注入，以上设置暂不生效（环境变量优先）</p>
          <p v-if="updateSourceError" class="error-text update-source-error" role="alert">{{ updateSourceError }}</p>
        </div>
        <div class="settings-actions">
          <button class="ghost-button" :disabled="checkPhase === 'checking'" @click="runCheckUpdate">
            {{ checkPhase === 'checking' ? '检查中…' : '检查更新' }}
          </button>
          <button
            v-if="checkPhase === 'available'" class="primary-action" :disabled="updateInProgress"
            @click="startUpdateApply"
          >{{ applyStarting ? '正在准备更新…' : '下载并更新' }}</button>
          <button v-if="checkPhase === 'error'" class="ghost-button" @click="runCheckUpdate">重试</button>
        </div>
        <div v-if="checkPhase === 'available' && updateAvailableInfo" class="update-check-result" role="status">
          <p>发现新版本 {{ versionLabel(updateAvailableInfo.latestVersion) }}</p>
          <details v-if="updateAvailableInfo.releaseNotes" class="update-release-notes" open>
            <summary>更新内容</summary>
            <pre>{{ updateAvailableInfo.releaseNotes }}</pre>
          </details>
        </div>
        <p v-else-if="checkPhase === 'latest'" class="update-check-result" role="status">已是最新版本</p>
        <p v-if="checkPhase === 'error'" class="error-text update-check-error" role="alert">检查失败：{{ checkErrorText }}</p>
        <p v-if="applyGuardMessage" class="error-text update-apply-error" role="alert">{{ applyGuardMessage }}</p>
        <div
          v-if="applyPollState && applyPollState !== 'idle' && !applyFailedReason && applyCompletedVersion === null"
          class="update-progress" role="status"
        >
          <template v-if="applyReconnectAttempt > 0">正在重启，等待服务回来…（重连尝试 {{ applyReconnectAttempt }}/{{ RECONNECT_MAX_ATTEMPTS }}）</template>
          <template v-else>{{ applyStateText }}<template v-if="applyPollProgress !== null">（{{ applyPollProgress }}%）</template></template>
        </div>
        <p v-if="applyCompletedVersion !== null" class="settings-saved" role="status">已更新到 {{ versionLabel(applyCompletedVersion) }}</p>
        <p v-if="applyFailedReason" class="error-text" role="alert">更新失败：{{ applyFailedReason }}</p>

        <!-- GAP1-DIAG 复制诊断信息：主进程组装（版本/平台/数据目录/更新状态/最近错误/日志尾部，
             不含训练与交易数据）经 desktopDiagnostics 窄接口写系统剪贴板；无桥形态不渲染 -->
        <div v-if="desktopDiagnosticsApi" class="diag-copy">
          <p class="settings-section-note">遇到问题？复制诊断信息（版本、环境、更新状态与最近日志，不含训练数据），粘贴到问题反馈中便于定位。</p>
          <div class="settings-actions">
            <button class="ghost-button" :disabled="diagCopying" @click="copyDiagnostics">
              {{ diagCopying ? '复制中…' : '复制诊断信息' }}
            </button>
            <button v-if="desktopDiagnosticsCanOpenLogs" class="ghost-button" :disabled="diagOpeningLogs" @click="openOperationLogs">
              {{ diagOpeningLogs ? '打开中…' : '打开操作日志目录' }}
            </button>
          </div>
          <p v-if="diagCopyError" class="error-text diag-copy-error" role="alert">{{ diagCopyError }}</p>
          <p class="settings-section-note">操作日志（本机，仅用于问题定位，不联网）：记录页面操作与最近错误；验收或反馈问题时可直接提供该目录内的文件。</p>
          <p v-if="diagOpenLogsError" class="error-text diag-copy-error" role="alert">{{ diagOpenLogsError }}</p>
        </div>
      </section>
        </div>
      <footer v-if="activeSection === 'defaults'" class="settings-save-footer">
        <div class="settings-save-feedback" aria-live="polite">
        <p v-if="cooldownInvalid" class="error-text" role="alert">随机冷却场数需为 0 至 1000 的整数</p>
        <p v-if="initialCashInvalid()" class="error-text" role="alert">初始资金需在 0.01 至 1,000,000,000 元之间，且至多两位小数</p>
        <p v-if="saveError" class="error-text" role="alert">{{ saveError }}</p>
        </div>
        <div class="settings-actions">
          <!-- UIUX-B2：主操作脱离 trade-action.buy（下单买入按钮的涨色语义不再用于"保存"这类中性主操作，改 accent 填充） -->
          <button class="settings-save" :disabled="saving || initialCashInvalid() || cooldownInvalid" @click="save">{{ saving ? '保存中…' : '保存设置' }}</button>
        </div>
      </footer>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* UIUX-B2：保存主按钮（原复用 .trade-action.buy——视觉上与危险操作同红系且跨主题语义错位）。
   几何对齐原 trade-action（高 37/全宽/白字/600），颜色走 accent 填充 token（暗色自动翻转）。 */
.settings-save { width: 100%; border: 0; height: 37px; border-radius: var(--radius-sm); color: #fff; margin-top: var(--space-2); font-size: var(--font-size-md); font-weight: var(--font-weight-semibold); background: var(--color-accent-fill); }
.settings-save:hover { filter: brightness(1.06); }
.settings-save:disabled { opacity: .5; cursor: not-allowed; }
.settings-mask { position: fixed; inset: 0; z-index: 90; display: flex; align-items: center; justify-content: center; background: rgba(15, 23, 32, 0.45); }
.settings-panel { width: min(760px, calc(100vw - 40px)); height: min(680px, calc(100dvh - 44px)); min-height: min(560px, calc(100dvh - 44px)); overflow: hidden; display: flex; flex-direction: column; padding: 18px 20px; border-radius: 10px; background: var(--surface-background, #fff); border: 1px solid var(--surface-border, #dfe5eb); color: var(--text-primary, #1c2733); box-shadow: 0 18px 48px rgba(15, 23, 32, 0.25); outline: none; }
/* Only an open offline comparison expands the settings dialog; other tabs keep their existing size. */
.settings-panel:has(:deep(.export-body)) { box-sizing:border-box; width:min(1150px,calc(100vw - 32px)); height:min(900px,calc(100dvh - 32px)); }
.settings-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 6px; }
.settings-head h2 { margin: 0; font-size: 17px; }
.settings-note { margin: 0 0 14px; font-size: var(--font-size-sm); color: var(--text-secondary, #51637a); }
.settings-layout { min-height: 0; flex: 1; display: grid; grid-template-columns: 142px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); gap: 0 18px; align-items: stretch; }
.settings-layout.has-save-footer { grid-template-rows: minmax(0, 1fr) auto; }
.settings-nav { display: flex; flex-direction: column; gap: 4px; grid-column: 1; grid-row: 1 / -1; min-height: 0; overflow-y: auto; align-self: stretch; padding-right: 4px; }
.settings-nav button { border: 1px solid transparent; border-radius: 5px; padding: 10px 12px; text-align: left; background: transparent; color: var(--text-secondary, #51637a); cursor: pointer; font-size: var(--font-size-md); }
.settings-nav button:hover { background: var(--surface-hover, #f2f5f7); color: var(--text-primary, #1c2733); }
.settings-nav button.selected { border-color: var(--surface-border, #cdd7df); background: var(--surface-selected, #eaf5f6); color: #1f6978; font-weight: 650; }
:global(body.dark .settings-nav button.selected){ color: #8fd9e3; background: rgba(73, 164, 178, .18); border-color: #3e8894; }
.settings-content { grid-column: 2; grid-row: 1; min-width: 0; min-height: 0; overflow-y: auto; padding-right: 4px; scrollbar-gutter: stable; }
.settings-save-footer { grid-column: 2; grid-row: 2; border-top: 1px solid var(--surface-border); padding-top: 10px; display: grid; grid-template-columns: minmax(0, 1fr) 172px; align-items: center; gap: 14px; }
.settings-save-feedback { height: 48px; min-width: 0; overflow-y: auto; display: flex; flex-direction: column; justify-content: safe center; }
.settings-save-feedback p { margin: 0; line-height: 1.6; overflow-wrap: anywhere; }
.settings-save-footer .settings-actions { margin: 0; }
.settings-save-footer .settings-save { margin: 0; height: 38px; }
.settings-nav button, .settings-adjust-grid button { transition: color var(--motion-ui-fast, 120ms) var(--motion-ui-ease, ease), background-color var(--motion-ui-fast, 120ms) var(--motion-ui-ease, ease), border-color var(--motion-ui-fast, 120ms) var(--motion-ui-ease, ease); }
.settings-default-section { margin-top: 0; padding-top: 0; border-top: 0; }
.settings-cancel-link { margin-top: 18px; border: 0; background: transparent; color: var(--text-secondary, #51637a); cursor: pointer; padding: 4px 0; }
.settings-repair { margin: 0 0 14px; padding: 8px 10px; border: 1px solid #e0b44c; border-radius: 6px; background: #fdf6e3; color: #7a5b12; font-size: var(--font-size-sm); line-height: 1.5; overflow-wrap: anywhere; }
:global(body.dark .settings-repair){ border-color: #8a6d1d; background: #2e2612; color: #d9b45c; }
.settings-row { display: flex; align-items: flex-start; gap: 10px; padding: 10px 0; border-top: 1px solid var(--surface-border, #eef2f6); cursor: pointer; }
.settings-row.settings-column { flex-direction: column; gap: 4px; cursor: default; }
.settings-field-label { font-size: var(--font-size-md); font-weight: 600; }
.settings-row-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.settings-row-text small { display: block; font-size: var(--font-size-xs); color: var(--text-secondary, #51637a); line-height: 1.5; }
.settings-column small { font-size: var(--font-size-xs); color: var(--text-secondary, #51637a); }
.settings-column input[type="number"] { width: 100%; padding: 6px 8px; border: 1px solid var(--surface-border, #d8e0e8); border-radius: 4px; background: transparent; color: inherit; font-variant-numeric: tabular-nums; }
.settings-adjust-grid { display: flex; gap: 8px; }
.settings-adjust-grid button { flex: 0 0 auto; padding: 5px 14px; border: 1px solid var(--surface-border, #d8e0e8); border-radius: 4px; background: transparent; color: inherit; cursor: pointer; }
.settings-adjust-grid button.selected { border-color: #2b8b99; color: #1c6076; background: rgba(43, 139, 153, 0.08); }
:global(body.dark .settings-adjust-grid button.selected){ color: #7fd0dc; border-color: #2b8b99; }
.settings-fixed { margin-top: 10px; font-size: var(--font-size-xs); color: var(--text-secondary, #51637a); }
.settings-section { margin-top: 16px; padding-top: 10px; border-top: 1px solid var(--surface-border, #eef2f6); }
.settings-section h3 { margin: 0 0 4px; font-size: var(--font-size-lg); }
.settings-subsection { margin: 10px 0 6px; font-size: var(--font-size-md); color: var(--text-primary, #25364b); }
.settings-subsection + .settings-section-note { margin-top: 0; }
.settings-section-note { margin: 0 0 8px; font-size: var(--font-size-xs); color: var(--text-secondary, #51637a); line-height: 1.6; overflow-wrap: anywhere; }
.settings-section-note code { font-size: var(--font-size-xs); overflow-wrap: anywhere; }
.settings-section .settings-actions { margin-top: 10px; }
.tool-preferences { margin-top: 18px; padding-top: 12px; border-top: 1px solid var(--surface-border, #eef2f6); }
.tool-preferences h4 { margin: 0 0 4px; font-size: var(--font-size-md); }
.tool-preference-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 8px; max-height: 180px; overflow-y: auto; padding: 5px 0; }
.tool-preference-item { display: flex; align-items: center; gap: 6px; min-width: 0; }
.tool-preference-item button { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: 1px solid transparent; border-radius: 4px; padding: 5px 7px; text-align: left; background: transparent; color: var(--text-secondary, #51637a); cursor: pointer; font-size: var(--font-size-sm); }
.tool-preference-item button.selected { border-color: var(--surface-border, #cdd7df); background: var(--surface-selected, #eaf5f6); color: var(--text-primary, #1c6076); font-weight: 650; }
.tool-style-editor { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 8px; padding: 10px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 6px; background: var(--control-background, #f7faf9); }
.tool-style-editor strong, .tool-style-editor button { grid-column: 1 / -1; }
.tool-style-editor label { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--text-secondary, #51637a); font-size: var(--font-size-xs); }
.tool-style-editor input[type="number"], .tool-style-editor select { width: 88px; min-height: 26px; border: 1px solid var(--surface-border, #d8e0e8); border-radius: 4px; background: var(--surface-background, #fff); color: var(--text-primary, #1c2733); padding: 3px 5px; }
.tool-style-editor input[type="color"] { width: 44px; height: 26px; padding: 1px; border: 1px solid var(--surface-border, #d8e0e8); border-radius: 4px; background: var(--surface-background, #fff); }
.fixed-tool-style { display: block; }
.fixed-tool-style .settings-section-note { margin: 7px 0 0; }
.shortcut-preferences { margin-top: 18px; padding-top: 12px; border-top: 1px solid var(--surface-border, #eef2f6); }
.shortcut-preferences h4 { margin: 0 0 4px; font-size: var(--font-size-md); }
.shortcut-list { display: grid; gap: 5px; }
.shortcut-row { display: grid; grid-template-columns: minmax(132px, 1fr) minmax(230px, 1.5fr); align-items: center; gap: 10px; min-height: 34px; }
.shortcut-label { color: var(--text-secondary, #51637a); font-size: var(--font-size-sm); }
.shortcut-bindings { display: flex; align-items: center; gap: 5px; min-width: 0; }
.shortcut-binding { min-width: 82px; padding: 5px 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: 1px solid var(--surface-border, #d8e0e8); border-radius: 4px; background: var(--control-background, #f7faf9); color: var(--text-primary, #1c2733); font-size: var(--font-size-xs); }
.shortcut-binding.recording { border-color: #2b8b99; background: rgba(43, 139, 153, 0.15); color: #1f6978; }
.shortcut-clear { border: 0; padding: 3px 4px; background: transparent; color: var(--text-secondary, #51637a); font-size: var(--font-size-2xs); }
.shortcut-clear:hover { color: #b3413a; }
:global(body.dark .shortcut-binding.recording){ color: #9bdce3; }
.settings-tdx-check { margin-top: 10px; padding: 8px 10px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 6px; font-size: var(--font-size-sm); line-height: 1.6; }
.settings-tdx-check ul { margin: 6px 0 0; padding-left: 18px; color: var(--text-secondary, #51637a); }
/* 2026-10-24 显式钉死来源（env/explicit-config）的事前明示框 */
.settings-tdx-locked { margin: 6px 0 0; padding: 8px 10px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 6px; font-size: var(--font-size-sm); line-height: 1.6; color: var(--text-secondary, #51637a); }
/* UPD-02 关于与更新分栏 */
.about-entry-actions { margin-top: 8px; }
.about-training-lock { margin: 6px 0 0; color: var(--text-secondary, #51637a); font-size: var(--font-size-xs); line-height: 1.5; }
.update-current-version { margin: 0 0 4px; font-size: var(--font-size-md); font-weight: 600; font-variant-numeric: tabular-nums; }
/* GAP1-DIAG 复制诊断信息区块间距 */
.diag-copy { margin-top: 18px; }
/* CN-FEED-01 更新源三态设置 */
.update-source-setting { margin: 8px 0 10px; padding: 8px 10px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 6px; }
.update-source-label { margin: 0 0 6px; font-size: var(--font-size-md); font-weight: 600; }
.update-source-option { display: flex; align-items: center; gap: 6px; margin: 4px 0; font-size: var(--font-size-md); }
.update-source-hint { margin: 0 0 4px 22px; font-size: var(--font-size-sm); color: var(--text-secondary, #51637a); }
.update-source-url { width: 100%; box-sizing: border-box; margin: 4px 0; padding: 6px 8px; font-size: var(--font-size-md); }
.update-source-origin { margin: 6px 0 0; font-size: var(--font-size-sm); color: var(--text-secondary, #51637a); }
.update-source-saved, .update-source-error { margin: 6px 0 0; font-size: var(--font-size-sm); }
.update-check-result p { margin: 0 0 6px; font-size: var(--font-size-md); }
.update-release-notes { margin: 6px 0 0; padding: 8px 10px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 6px; font-size: var(--font-size-sm); }
.update-release-notes summary { cursor: pointer; color: var(--text-secondary, #51637a); }
.update-release-notes pre { margin: 6px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; font-family: inherit; line-height: 1.6; }
.update-progress { margin-top: 10px; font-size: var(--font-size-md); color: #1f6978; }
:global(body.dark .update-progress){ color: #8fd9e3; }
.settings-saved { margin: 10px 0 0; font-size: var(--font-size-sm); color: #1d7a3d; }
:global(body.dark .settings-saved){ color: #57bd7c; }
.settings-actions { display: flex; gap: 10px; margin-top: 14px; }
/* THEME-CUSTOM-01 主题配色分栏 */
.theme-presets { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; margin: 10px 0 12px; }
.theme-presets button { display: grid; gap: 4px; padding: 8px 10px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 6px; background: var(--control-background, #f7faf9); color: var(--text-primary, #1c2733); text-align: left; cursor: pointer; }
.theme-presets button.selected { border-color: var(--color-accent, #2b8b99); box-shadow: inset 0 0 0 1px var(--color-accent, #2b8b99); }
.theme-presets strong { font-size: var(--font-size-md); }
.theme-presets small { font-size: var(--font-size-xs); color: var(--text-secondary, #51637a); line-height: 1.5; }
.theme-preset-swatches { display: flex; gap: 3px; }
.theme-preset-swatches i { width: 18px; height: 18px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 3px; }
.theme-preview-box { margin: 0 0 12px; padding: 8px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 6px; background: var(--control-background, #f7faf9); }
.theme-preview { display: block; width: 100%; height: auto; border-radius: 4px; }
.theme-preview-legend { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 6px; font-size: var(--font-size-xs); color: var(--text-secondary, #51637a); }
.theme-preview-legend span { display: inline-flex; align-items: center; gap: 4px; }
.theme-preview-legend i { width: 12px; height: 12px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 2px; }
.theme-group { margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--surface-border, #eef2f6); }
.theme-group h4 { margin: 0 0 4px; font-size: var(--font-size-md); }
.theme-color-row { display: grid; grid-template-columns: minmax(0, 1fr) 44px auto; align-items: center; gap: 8px; min-height: 32px; }
.theme-color-row label { display: flex; flex-direction: column; gap: 1px; font-size: var(--font-size-sm); color: var(--text-secondary, #51637a); }
.theme-color-row label small { font-size: var(--font-size-2xs); color: var(--text-muted, #7b8794); }
.theme-color-row input[type="color"] { width: 44px; height: 26px; padding: 1px; border: 1px solid var(--surface-border, #d8e0e8); border-radius: 4px; background: var(--surface-background, #fff); }
.theme-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
@media (max-width: 640px) {
  .settings-panel { width: calc(100vw - 24px); height: min(680px, calc(100dvh - 24px)); min-height: min(520px, calc(100dvh - 24px)); padding: 14px; }
  .settings-layout { grid-template-columns: 1fr; grid-template-rows: auto minmax(0, 1fr); gap: 10px; }
  .settings-layout.has-save-footer { grid-template-rows: auto minmax(0, 1fr) auto; }
  .settings-nav { grid-column: 1; grid-row: 1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); position: static; }
  .settings-content { grid-column: 1; grid-row: 2; }
  .settings-save-footer { grid-column: 1; grid-row: 3; grid-template-columns: minmax(0, 1fr) 140px; }
  .settings-nav button { text-align: center; padding: 8px 5px; }
  .tool-preference-list, .tool-style-editor { grid-template-columns: 1fr; }
  .tool-style-editor strong, .tool-style-editor button { grid-column: auto; }
  .shortcut-row { grid-template-columns: 1fr; gap: 4px; }
}
@media (prefers-reduced-motion: reduce) {
  .settings-nav button, .settings-adjust-grid button { transition: none; }
}
.about-github-link { display: inline-flex; align-items: center; text-decoration: none; }

</style>
