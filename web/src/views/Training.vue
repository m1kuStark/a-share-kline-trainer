<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue'
import { theme } from '../theme'
import { confirmAction } from '../confirm'
import { displayError } from '../errorText'
import { useRecording } from '../recording/useRecording'
import type { ChartCapture } from '../recording/types'
import { buildCompanionSample, trackCompanionAccount, type CompanionAccountTracking } from '../companion/sample'
import { writeRecordingFile } from '../recording/recordingFile'
import { archiveRecordingFile } from '../recording/archive'
import { buildArchiveFileName, describeRecordingForArchive } from '../recording/archiveNaming'
import KlineChart from '../components/KlineChart.vue'
import ToolGlyph from '../components/ToolGlyph.vue'
import {
  ApiError, abandonTraining, advanceTraining, advanceWeekPhase, formulaDisclosureOf, cancelTrainingOrder, fetchTrainingBars, fetchTrainingSnapshot, fetchFormulas, fetchFormulaContext, orderTriggerDirection, placeTrainingOrder, revealRandomTraining, retrainTraining, settleTraining, tradeTraining, fetchDrawings, saveDrawings,
  type Bar, type FormulaPreviewContext, type FormulaObservation, type OrderView, type RandomRevealTraining, type Tier, type Timeframe, type TrainingSnapshot,
} from '../api'
import OnboardingTaskHint from '../components/OnboardingTaskHint.vue'
import { weekCheckpoint, orderChanged, matchesWeekTail } from '../advanceWeek'
import { DRAW_TOOLS } from '../drawTools'
import { firstPendingIndex, tourStepByIndex, type TourStepId } from '../onboarding/tourSteps'
import { beginTrainingTour, isTourComplete, markTourSkipped, markTourStepDone, trainingKeyOf, writeTourProgress, writeTrainingHints, type TourProgress } from '../onboarding/onboardingState'
import { tourMotion, tourStorage } from '../onboarding/tourMotion'
import { SerialDrawingSaver, type Drawing } from '../drawingState'
import { DrawingOutbox } from '../drawingOutbox'
import type { DrawingPriceBasis } from '../drawingPriceBasis'
import { nextTimeframe, MAX_VISIBLE_BARS } from '../chartNavigation'
import { appMaSettings, maWarmup } from '../maSettings'
import { DEFAULT_FAVORITE_TOOLS, loadFavoriteTools, moveFavoriteTool, saveFavoriteTools } from '../toolFavorites'
import { loadDrawToolbarMode, saveDrawToolbarMode, type DrawToolbarMode } from '../drawToolbarMode'
import {
  KEYBOARD_SHORTCUTS_CHANGED_EVENT, loadKeyboardShortcuts, matchesActionShortcut,
  formatShortcut, saveKeyboardShortcuts, shortcutId, type KeyboardShortcutPreferences, type ShortcutAction,
} from '../keyboardShortcuts'
import { fetchKeyboardShortcuts, appOdoMotion } from '../appSettings'
import { trainingSettingsOpen } from '../settingsPanel'
import { formulaLibrary as formulas } from '../formulaLibraryChanges'
import { chartPaneSelection, reconcileChartPaneFormulas, selectedFormulaIds } from '../chartIndicators'
import { formulaStudioOpen } from '../formulaStudioPanel'
import { previousDailyClose } from '../phasePrice'
import { createRollCounter, formatEquity, formatReturnPct, rollDisplayEquity } from '../odometer'
import { dataOutcomeSeq, dataRefreshError, dataRefreshMessage, dataRefreshOutcome, dataStatus, dataUpdating, refreshDataNow } from '../dataStatus'
import { Undo2, Redo2, Trash2, ChevronDown, ChevronUp, Settings2, Check, RotateCcw, GripVertical, Plus, Minus, ArrowLeft, ArrowRight, Info, StepForward, RefreshCw, SkipForward, Eye, EyeOff, Pencil, Pin, PinOff, MoveDiagonal2 } from 'lucide-vue-next'
import { withWeekday } from '../dateLabels'
import { chartSourceProviders, evaluateFormulaChart, formulaCalendarPolicy, formulaChartStatus, type FormulaChartRender, type FormulaStockContext } from '../formulaIndicators'
import { fetchFormulaChartSources, type FormulaChartSourcesPayload } from '../api'
import { IMPLEMENTED_FINANCE_IDS } from '../formula-engine/financeIds'
import { formulaPaneBindings, formulaPaneFailures, formulaPaneNotices } from '../formulaStudio'

const props = defineProps<{ snapshot: TrainingSnapshot; recordingOptions?: { enabled: boolean; params?: Record<string, unknown> }; guideAdvance?: boolean }>()
/** ended 携带非阻断的保存提示：保存失败可以离开，但必须如实告知（P0-2） */
const emit = defineEmits<{ 'companion-advance': []; ended: [notice?: string]; 'open-history': []; 'stay-settled': [TrainingSnapshot]; retrained: [TrainingSnapshot] }>()

const snapshot = ref<TrainingSnapshot>(props.snapshot)
// 行情按窗口整体替换，喂图和比对末柱时无需为每根只读 K 线创建深层代理。
const bars = shallowRef<Bar[]>([])
// Recording always uses daily bars observed at this exact advance date. A weekly
// or monthly viewing choice must not make the shared recording lose daily detail.
const dailyForRecording = shallowRef<{ date: string | null; bars: Bar[] } | null>(null)
const hasMoreBars = ref(true)
// The selected tab may lead the data. Chart, drawings and formulas keep using the displayed axis until load commits.
const tf = ref<Timeframe>('1D')
const displayedTimeframe = ref<Timeframe>('1D')
const chartCostPrice = ref<number | null>(null)
const drawingPriceBasis = ref<DrawingPriceBasis | null>(null)
const loading = ref(false)
const weekBusy = ref(false)
const chartOutOfSync = ref(false)
// /next 提交后到响应被接管前，周期请求不得抢先解除交易锁。进入 /bars 后仍允许换周期。
const advancing = ref(false)
type TrainingMessage = string | { full: string; withoutPrice: string }
const message = ref<TrainingMessage>(props.snapshot.training.status === 'running' ? '训练就绪' : '已结束')
const errorMessage = ref('')
const visibleCount = ref(150)
const chartViewport = ref<{ visibleDate: string | null; latestDate: string | null; atLatest: boolean }>({ visibleDate: null, latestDate: null, atLatest: true })
const weight = ref(50)
const customWeight = ref<number | null>(null)
const customShares = ref<number | null>(null)
const orderTab = ref<'normal' | 'conditional'>('normal')
const orderSide = ref<'buy' | 'sell'>('buy')
const orderType = ref<'limit' | 'stop'>('limit')
const orderTrigger = ref<number | null>(null)
const orderReason = ref('')
const orderError = ref('')
const chartRef = ref<InstanceType<typeof KlineChart> | null>(null)
// CHART-INVERT-01 多空反转（视图层镜像）：纯视图开关——不影响交易结算/录像/画线持久面；
// 不持久化（每会话从关开始，防混淆优先）
const priceMirror = ref(false)
// 仅本次训练的显示状态，不修改用户的指标选择和录像配置。
const mainHidden = ref(false)
const hasSubcharts = ref(false)
function onSubchartsChange(available: boolean): void {
  hasSubcharts.value = available
  if (!available) mainHidden.value = false
}
const settledView = ref<TrainingSnapshot | null>(null)
const endAction = ref<'settle' | 'abandon' | null>(null)
const keepRecording = ref(true)
const finishingSession = ref(false)
const retrainConfirming = ref(false)
const endError = ref('')
/**
 * 结束/离开时降级出来的保存提示（P0-2）：服务端已结束是硬事实，画线或录像保存失败
 * 只如实记一条提示，绝不再否决离开——否则一次保存失败就会把整页锁死。
 */
const leaveSaveWarning = ref('')
// 画线模式状态：null＝默认模式；非 null＝画线模式（控制台工具条点击切换，Esc 退出）
const drawTool = ref<string | null>(null)
const toolbarCollapsed = ref(false)
const customizingTools = ref(false)
const otherToolsExpanded = ref(true)
// UI-TOOLBAR-01（Issue #8 工具栏布局，用户 2026-11-07 拍板）：顶栏「划线」开关控制可拖拽悬浮工具面板；
// 面板位置持久化到 localStorage，拖动钳制在视口内；图形化图标 + hover 中文名称/描述。
const TOOLBAR_POSITION_KEY = 'trainer.drawToolbar.position.v1'
// UI-TOOLBAR-03（用户 2026-11-10 Issue #8）：固定态/尺寸各存独立 localStorage 键；位置沿用既有键。
const TOOLBAR_PINNED_KEY = 'trainer.drawToolbar.pinned.v1'
const TOOLBAR_SIZE_KEY = 'trainer.drawToolbar.size.v1'
const TOOLBAR_MIN_WIDTH = 240
const TOOLBAR_MAX_WIDTH = 560
const TOOLBAR_MIN_HEIGHT = 200
const toolbarVisible = ref(true)
const toolHover = ref<{ label: string; description: string; x: number; y: number } | null>(null)
const toolbarPosition = ref<{ x: number; y: number } | null>(loadToolbarPosition())
const toolbarPinned = ref(loadToolbarPinned())
const toolbarSize = ref<{ width: number; height: number } | null>(loadToolbarSize())
// 2026-12-05 用户拍板：默认竖长条（只列常用工具、可拖动），展开按钮打开完整矩形面板。
const toolbarMode = ref<DrawToolbarMode>(loadDrawToolbarMode(localStorage))
function setToolbarMode(mode: DrawToolbarMode): void {
  // 形态切换不是重新打开工具：接住当前拖柄的左上角，仅在新尺寸越界时移动。
  const anchor = (mode === 'panel' ? stripElement() : toolbarElement())?.getBoundingClientRect()
  if (anchor) {
    const position = { x: anchor.left, y: anchor.top }
    if (mode === 'panel') toolbarPosition.value = position
    else stripPosition.value = position
  }
  toolbarMode.value = mode
  saveDrawToolbarMode(localStorage, mode)
  toolbarVisible.value = true
  customizingTools.value = false
  toolHover.value = null
  nextTick(() => {
    if (mode === 'panel') { ensureToolbarPosition(); saveToolbarPosition() }
    else { ensureStripPosition(); saveStripPosition() }
  })
}
const STRIP_POSITION_KEY = 'trainer.drawToolbarStripPosition.v1'
function loadStripPosition(): { x: number; y: number } | null {
  try {
    const raw = localStorage.getItem(STRIP_POSITION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    const { x, y } = parsed as { x?: unknown; y?: unknown }
    return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
  } catch { return null }
}
const stripPosition = ref<{ x: number; y: number } | null>(loadStripPosition())
function saveStripPosition(): void {
  if (!stripPosition.value) return
  try { localStorage.setItem(STRIP_POSITION_KEY, JSON.stringify(stripPosition.value)) } catch { /* 存储不可用时仅本会话生效 */ }
}
function stripElement(): HTMLElement | null { return document.querySelector('.draw-toolbar-strip') }
function clampStripPoint(x: number, y: number): { x: number; y: number } {
  const element = stripElement()
  return clampToolbarPoint(x, y, { width: element?.offsetWidth ?? 44, height: element?.offsetHeight ?? 320 })
}
const stripStyle = computed(() => stripPosition.value ? { left: `${stripPosition.value.x}px`, top: `${stripPosition.value.y}px` } : {})
let stripDrag: { pointerId: number; startX: number; startY: number; originX: number; originY: number } | null = null
function onStripDragStart(event: PointerEvent): void {
  if (event.button !== 0 || toolbarPinned.value) return
  const element = stripElement()
  if (!element) return
  const rect = element.getBoundingClientRect()
  stripDrag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originX: rect.left, originY: rect.top }
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}
function onStripDragMove(event: PointerEvent): void {
  if (!stripDrag || event.pointerId !== stripDrag.pointerId) return
  stripPosition.value = clampStripPoint(stripDrag.originX + event.clientX - stripDrag.startX, stripDrag.originY + event.clientY - stripDrag.startY)
}
function onStripDragEnd(event: PointerEvent): void {
  if (!stripDrag || event.pointerId !== stripDrag.pointerId) return
  ;(event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId)
  stripDrag = null
  saveStripPosition()
}
function ensureStripPosition(): void {
  if (toolbarMode.value !== 'strip') return
  const panel = document.querySelector('.chart-panel')?.getBoundingClientRect()
  // 默认停在左侧预留栏，避免挡住公式文字及副图切换；用户拖动的位置仍优先。
  const x = (panel?.left ?? 0) + 6
  const y = (panel?.top ?? 60) + Math.max(8, ((panel?.height ?? window.innerHeight) - (stripElement()?.offsetHeight ?? 320)) / 2)
  stripPosition.value = clampStripPoint(stripPosition.value?.x ?? x, stripPosition.value?.y ?? y)
}
// 价格尺：入口从图表顶栏挪到工具栏（KlineChart 内部状态，外部按计数触发）。
const rulerRequest = ref(0)
const rulerActive = ref(false)
const chartPanning = ref(false)
function togglePriceRuler(): void { rulerRequest.value += 1 }
// UI-TOOLBAR-03 审查修复：折叠态只横向调宽。折叠前记录展开高度（非持久化），避免用折叠高度(~70px)污染下一次展开高度。
const toolbarExpandedHeight = ref<number | null>(null)
// UI-TOOLBAR-03：列数随面板宽度自适应——默认宽 284px 仍为 UI-TOOLBAR-02 冻结的 6 列，
// 收窄到 240px 为 5 列、拉宽到 560px 为 12 列；每列宽约 40px+，保证按钮命中区仍 ≥32×32。
const toolbarToolColumns = computed(() => Math.max(5, Math.min(12, Math.floor(((toolbarSize.value?.width ?? 284) - 18) / 44))))
const toolbarStyle = computed(() => {
  const style: Record<string, string> = { '--toolbar-tool-columns': String(toolbarToolColumns.value) }
  if (toolbarPosition.value) { style.left = `${toolbarPosition.value.x}px`; style.top = `${toolbarPosition.value.y}px`; style.right = 'auto' }
  if (toolbarSize.value) {
    style.width = `${toolbarSize.value.width}px`
    // 折叠态高度仍由内容决定（只保留宽度），展开时应用用户尺寸
    if (!toolbarCollapsed.value) style.height = `${toolbarSize.value.height}px`
  }
  return style
})
function loadToolbarPosition(): { x: number; y: number } | null {
  try {
    const raw = localStorage.getItem(TOOLBAR_POSITION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    const { x, y } = parsed as { x?: unknown; y?: unknown }
    return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
  } catch { return null }
}
function saveToolbarPosition(): void {
  if (!toolbarPosition.value) return
  try { localStorage.setItem(TOOLBAR_POSITION_KEY, JSON.stringify(toolbarPosition.value)) } catch { /* 存储不可用时仅本会话生效 */ }
}
function toolbarElement(): HTMLElement | null { return document.querySelector('.draw-toolbar') }
function clampToolbarPoint(x: number, y: number, size?: { width: number; height: number }): { x: number; y: number } {
  const element = toolbarElement()
  const width = size?.width ?? element?.offsetWidth ?? 284, height = size?.height ?? element?.offsetHeight ?? 460
  const maxX = Math.max(8, window.innerWidth - width - 8), maxY = Math.max(8, window.innerHeight - height - 8)
  return { x: Math.min(Math.max(8, x), maxX), y: Math.min(Math.max(8, y), maxY) }
}
// UI-TOOLBAR-03：尺寸口径——宽 240–560px，高 200px–min(85vh, innerHeight−24px)；超界一律回钳到视口内。
function toolbarMaxWidth(): number { return Math.max(TOOLBAR_MIN_WIDTH, Math.min(TOOLBAR_MAX_WIDTH, window.innerWidth - 16)) }
function toolbarMaxHeight(): number { return Math.max(TOOLBAR_MIN_HEIGHT, Math.min(window.innerHeight * 0.85, window.innerHeight - 24)) }
function clampToolbarSize(size: { width: number; height: number }): { width: number; height: number } {
  return {
    width: Math.round(Math.min(Math.max(TOOLBAR_MIN_WIDTH, size.width), toolbarMaxWidth())),
    height: Math.round(Math.min(Math.max(TOOLBAR_MIN_HEIGHT, size.height), toolbarMaxHeight())),
  }
}
function loadToolbarPinned(): boolean {
  try { return localStorage.getItem(TOOLBAR_PINNED_KEY) === 'true' } catch { return false }
}
function loadToolbarSize(): { width: number; height: number } | null {
  try {
    const raw = localStorage.getItem(TOOLBAR_SIZE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    const { width, height } = parsed as { width?: unknown; height?: unknown }
    if (typeof width !== 'number' || typeof height !== 'number' || !Number.isFinite(width) || !Number.isFinite(height)) return null
    return clampToolbarSize({ width, height })
  } catch { return null }
}
function saveToolbarPinned(): void {
  try { localStorage.setItem(TOOLBAR_PINNED_KEY, toolbarPinned.value ? 'true' : 'false') } catch { /* 存储不可用时仅本会话生效 */ }
}
function saveToolbarSize(): void {
  try {
    if (toolbarSize.value) localStorage.setItem(TOOLBAR_SIZE_KEY, JSON.stringify(toolbarSize.value))
    else localStorage.removeItem(TOOLBAR_SIZE_KEY)
  } catch { /* 存储不可用时仅本会话生效 */ }
}
function toggleToolbarPin(): void {
  toolbarPinned.value = !toolbarPinned.value
  toolbarDrag = null
  toolHover.value = null
  saveToolbarPinned()
}
function toggleToolbar(): void {
  toolbarVisible.value = !toolbarVisible.value
  toolHover.value = null
  if (!toolbarVisible.value) { drawTool.value = null; customizingTools.value = false }
}
let toolbarDrag: { pointerId: number; startX: number; startY: number; originX: number; originY: number } | null = null
function onToolbarDragStart(event: PointerEvent): void {
  if (event.button !== 0) return
  // UI-TOOLBAR-03：固定态锁定位移——标题栏拖动完全无效（内存与持久化位置都不变）
  if (toolbarPinned.value) return
  if ((event.target as HTMLElement | null)?.closest('button, select, input')) return
  const element = toolbarElement()
  if (!element) return
  const rect = element.getBoundingClientRect()
  toolbarDrag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originX: rect.left, originY: rect.top }
  toolHover.value = null
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  event.preventDefault()
}
function onToolbarDragMove(event: PointerEvent): void {
  if (!toolbarDrag || event.pointerId !== toolbarDrag.pointerId) return
  toolbarPosition.value = clampToolbarPoint(toolbarDrag.originX + event.clientX - toolbarDrag.startX, toolbarDrag.originY + event.clientY - toolbarDrag.startY)
}
function onToolbarDragEnd(event: PointerEvent): void {
  if (!toolbarDrag || event.pointerId !== toolbarDrag.pointerId) return
  ;(event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId)
  toolbarDrag = null
  saveToolbarPosition()
}
// UI-TOOLBAR-03：右下角尺寸手柄——pointer capture 独占该次手势，拖动改宽高；双击恢复默认尺寸。
let toolbarResize: { pointerId: number; startX: number; startY: number; originWidth: number; originHeight: number } | null = null
function onToolbarResizeStart(event: PointerEvent): void {
  if (event.button !== 0) return
  const element = toolbarElement()
  if (!element) return
  const rect = element.getBoundingClientRect()
  toolbarResize = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originWidth: rect.width, originHeight: rect.height }
  toolHover.value = null
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  event.preventDefault()
  event.stopPropagation()
}
function onToolbarResizeMove(event: PointerEvent): void {
  if (!toolbarResize || event.pointerId !== toolbarResize.pointerId) return
  const width = Math.round(Math.min(Math.max(TOOLBAR_MIN_WIDTH, toolbarResize.originWidth + event.clientX - toolbarResize.startX), toolbarMaxWidth()))
  if (toolbarCollapsed.value) {
    // 折叠态：高度由内容决定（只保留宽度）。持久化高度沿用已存尺寸或折叠前展开高度，
    // 绝不把折叠高度(~70px)写入尺寸键；位置钳制也按当前折叠高度计算，避免面板跳动。
    const preservedHeight = toolbarSize.value?.height ?? toolbarExpandedHeight.value ?? TOOLBAR_MIN_HEIGHT
    toolbarSize.value = { width, height: preservedHeight }
    const rect = toolbarElement()?.getBoundingClientRect()
    const current = toolbarPosition.value ?? (rect ? { x: rect.left, y: rect.top } : null)
    if (current) toolbarPosition.value = clampToolbarPoint(current.x, current.y, { width, height: rect?.height ?? TOOLBAR_MIN_HEIGHT })
    return
  }
  const size = clampToolbarSize({ width, height: toolbarResize.originHeight + event.clientY - toolbarResize.startY })
  toolbarSize.value = size
  const rect = toolbarElement()?.getBoundingClientRect()
  const current = toolbarPosition.value ?? (rect ? { x: rect.left, y: rect.top } : null)
  if (current) toolbarPosition.value = clampToolbarPoint(current.x, current.y, size)
}
function onToolbarResizeEnd(event: PointerEvent): void {
  if (!toolbarResize || event.pointerId !== toolbarResize.pointerId) return
  ;(event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId)
  toolbarResize = null
  saveToolbarSize()
  toolHover.value = null
}
function resetToolbarSize(): void {
  toolbarResize = null
  toolbarSize.value = null
  saveToolbarSize()
  nextTick(() => ensureToolbarPosition())
}
function showToolHover(tool: { label: string; description: string }, event: MouseEvent | FocusEvent): void {
  const target = event.currentTarget as HTMLElement | null
  if (!target) return
  const rect = target.getBoundingClientRect()
  const width = 236
  const x = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), Math.max(8, window.innerWidth - width - 8))
  const y = rect.bottom + 10 + 74 > window.innerHeight ? Math.max(8, rect.top - 84) : rect.bottom + 10
  toolHover.value = { label: tool.label, description: tool.description, x, y }
}
function hideToolHover(): void { toolHover.value = null }
function ensureToolbarPosition(): void {
  if (!toolbarVisible.value || toolbarMode.value !== 'panel') return
  // 仅用于历史偏好里保存了面板形态、没有位置的情况。
  const chartPanel = document.querySelector('.chart-panel')?.getBoundingClientRect()
  const element = toolbarElement()
  const panelHeight = element?.offsetHeight ?? 420
  const defaultX = (chartPanel?.left ?? 0) + 6
  const defaultY = window.innerHeight - panelHeight - 12
  toolbarPosition.value = toolbarPosition.value ? clampToolbarPoint(toolbarPosition.value.x, toolbarPosition.value.y) : clampToolbarPoint(defaultX, defaultY)
}
function onViewportResize(): void {
  // UI-TOOLBAR-03：窗口缩小时尺寸先回钳到新视口上限，再按新尺寸重新钳制位置
  if (toolbarSize.value) {
    const clamped = clampToolbarSize(toolbarSize.value)
    if (clamped.width !== toolbarSize.value.width || clamped.height !== toolbarSize.value.height) {
      toolbarSize.value = clamped
      nextTick(() => ensureToolbarPosition())
      return
    }
  }
  ensureToolbarPosition()
  ensureStripPosition()
}
// UI-TOOLBAR-02：面板高度随折叠/展开/自定义内容变化时重新钳制，避免左下停靠在高内容下越出视口
watch([toolbarVisible, toolbarCollapsed, otherToolsExpanded, customizingTools], () => { nextTick(() => { ensureToolbarPosition(); ensureStripPosition() }) })
// UI-TOOLBAR-03 审查修复：折叠瞬间（watch pre-flush、DOM 仍为展开态）记录展开高度，供折叠态横向调宽时保留下一次展开高度
watch(toolbarCollapsed, collapsed => {
  const element = toolbarElement()
  if (collapsed) { if (element) toolbarExpandedHeight.value = element.offsetHeight; return }
  toolbarExpandedHeight.value = null
})
onMounted(() => { nextTick(() => { ensureToolbarPosition(); ensureStripPosition() }); window.addEventListener('resize', onViewportResize) })
onUnmounted(() => { window.removeEventListener('resize', onViewportResize) })
const favoriteToolNames = ref(loadFavoriteTools(localStorage))
// UI-TOOLBAR-03：常用工具数量变化会改变面板内容高度（自动高度时），仍需重新钳制在视口内
watch(favoriteToolNames, () => { nextTick(() => { ensureToolbarPosition(); ensureStripPosition() }) })
const favoriteTools = computed(() => favoriteToolNames.value.flatMap(name => DRAW_TOOLS.find(tool => tool.name === name) ?? []))
const otherTools = computed(() => DRAW_TOOLS.filter(tool => !favoriteToolNames.value.includes(tool.name)))
const favoriteStorageError = ref(false)
const draggedTool = ref<string | null>(null)
const toolDropTarget = ref<{ list: 'favorites' | 'other'; index: number } | null>(null)
const keyboardShortcuts = ref<KeyboardShortcutPreferences>(loadKeyboardShortcuts(localStorage))
const pressedShortcutKeys = new Set<string>()
void fetchKeyboardShortcuts().then(view => {
  keyboardShortcuts.value = view.shortcuts
  saveKeyboardShortcuts(localStorage, view.shortcuts)
}).catch(() => { /* 首屏服务端不可用时继续使用本机缓存 */ })
// 多选模式：框选拖拽变为划线批量选中（与画线取点模式互斥）
const multiSelectMode = ref(false)
const magnet = ref<'normal' | 'weak_magnet' | 'strong_magnet'>('weak_magnet')
const allDrawings = ref<Drawing[] | null>(null)
const initialDrawings = ref<Drawing[] | null>(null)
const historyState = ref({ undo: false, redo: false })
const textPanelOpen = ref(false)
const drawingSaveStatus = ref('载入画线')
const drawingLoadError = ref(false)
const drawingSaveError = ref('')
const legacyDrawingNotice = ref('')
let pendingDrawings: Drawing[] | null = null
let saveTimer: ReturnType<typeof setTimeout> | undefined
let drawingRevision = 0
let closing = false
const drawingTrainingId = props.snapshot.training.id
const recording = useRecording({
  snapshot: () => snapshot.value,
  ui: () => ({ theme: theme.value, tool: drawTool.value, magnet: magnet.value, multiSelect: multiSelectMode.value }),
  enabled: props.recordingOptions?.enabled ?? true,
  createdParams: props.recordingOptions?.params,
  ready: () => !loading.value && initialDrawings.value !== null,
  readChart: () => chartRef.value?.captureState() ?? null,
  canonicalChart: canonicalRecordingChart,
})
let weeklyCapture: ChartCapture | null = null
function canonicalRecordingChart(): ChartCapture | null {
  if (weeklyCapture) return weeklyCapture
  if (loading.value || initialDrawings.value === null) return null
  const capture = chartRef.value?.captureState()
  const daily = dailyForRecording.value
  if (!capture || !daily || daily.date !== snapshot.value.training.currentDate) return null
  const source = capture.timeframe === '1D' ? capture.bars : daily.bars
  if (!source.length) return null
  const timestamp = (date: string) => Date.parse(`${date}T00:00:00Z`)
  return { ...capture, timeframe: '1D', bars: source,
    // Replay owns its viewport, so viewing gestures do not become timeline noise.
    view: { fromTimestamp: timestamp(source[Math.max(0, source.length - 150)].date), toTimestamp: timestamp(source[source.length - 1].date), barSpace: 6, paneHeights: {} } }
}
const preparingRecording = computed(() => !recording.ready.value && !recording.error.value)
async function captureRecording(): Promise<void> {
  await nextTick()
  try {
    const capture = chartRef.value?.captureState()
    if (capture) recording.capture(capture)
  } catch (error) { recording.fail(error) }
}
watch(theme, value => { const op = recording.begin('ui.theme', { theme: value }); recording.finish(op, 'accepted') })
const outbox = new DrawingOutbox(localStorage, `trainer.drawings.${drawingTrainingId}.${props.snapshot.training.createdAt}`)
const saver = new SerialDrawingSaver(items => saveDrawings(drawingTrainingId, items, closing && new TextEncoder().encode(JSON.stringify(items)).length < 60_000))
async function loadDrawings(): Promise<void> {
  drawingLoadError.value = false
  drawingSaveError.value = ''
  try {
    const remote = (await fetchDrawings(drawingTrainingId)).drawings
    const recovered = outbox.read()
    const normalized = (recovered ?? remote).map(item => ({ ...item, timeframe: item.timeframe ?? '1D' as const }))
    allDrawings.value = normalized
    initialDrawings.value = normalized.filter(item => item.timeframe === displayedTimeframe.value)
    legacyDrawingNotice.value = initialDrawings.value.some(item => item.paneId === 'candle_pane' && !item.priceBasis)
      ? '旧画线缺少创建时的复权基准，已保留原价；历史偏移未自动修正。' : ''
    drawingSaveStatus.value = '已保存'
    if (recovered) onDrawingsChange(recovered)
    await captureRecording()
  } catch (error) {
    drawingLoadError.value = true
    drawingSaveStatus.value = '画线加载失败'
    drawingSaveError.value = displayError(error, '无法读取画线')
  }
}
function onDrawingsChange(items: Drawing[]): void {
  const next = items.map(item => ({ ...item, timeframe: item.timeframe ?? displayedTimeframe.value }))
  const existing = allDrawings.value ?? []
  const otherPeriods = existing.filter(item => (item.timeframe ?? '1D') !== displayedTimeframe.value)
  allDrawings.value = [...otherPeriods, ...next]
  initialDrawings.value = next
  pendingDrawings = allDrawings.value
  drawingRevision++
  drawingSaveStatus.value = '待保存'
  try { outbox.write(allDrawings.value) } catch { drawingSaveStatus.value = '本地备份失败' }
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { void flushDrawings() }, 1200)
}
async function flushDrawings(): Promise<boolean> {
  clearTimeout(saveTimer)
  if (!pendingDrawings || initialDrawings.value === null) return true
  const items = pendingDrawings
  const revision = drawingRevision
  drawingSaveStatus.value = '保存中'
  drawingSaveError.value = ''
  const recordingOp = recording.begin('drawings.save', { revision, count: items.length })
  try {
    await saver.save(items)
    outbox.acknowledge(items)
    if (revision === drawingRevision) { pendingDrawings = null; drawingSaveStatus.value = '已保存' }
    recording.finish(recordingOp, 'accepted')
    return true
  } catch (error) {
    recording.rejected(recordingOp, error)
    drawingSaveStatus.value = '保存失败'
    drawingSaveError.value = displayError(error, '无法连接本地服务')
    return false
  }
}
function flushOnPageHide(): void { closing = true; void flushDrawings() }
function flushOnHidden(): void { if (document.visibilityState === 'hidden') void flushDrawings() }
window.addEventListener('pagehide', flushOnPageHide)
document.addEventListener('visibilitychange', flushOnHidden)
onUnmounted(() => {
  clearTimeout(saveTimer)
  void flushDrawings()
  window.removeEventListener('pagehide', flushOnPageHide)
  document.removeEventListener('visibilitychange', flushOnHidden)
})
void loadDrawings()
function toggleMultiSelectMode(): void {
  multiSelectMode.value = !multiSelectMode.value
  if (multiSelectMode.value) drawTool.value = null
}
watch(drawTool, tool => { if (tool) multiSelectMode.value = false })

function updateFavoriteTools(names: string[]): void {
  favoriteToolNames.value = names
  favoriteStorageError.value = !saveFavoriteTools(localStorage, names)
}
function toggleToolCustomization(): void {
  customizingTools.value = !customizingTools.value
  draggedTool.value = null
  toolDropTarget.value = null
  if (customizingTools.value) {
    toolbarCollapsed.value = false
    drawTool.value = null
    multiSelectMode.value = false
    chartRef.value?.clearMultiSelection()
  }
}
function shiftFavoriteTool(name: string, offset: number): void {
  updateFavoriteTools(moveFavoriteTool(favoriteToolNames.value, name, favoriteToolNames.value.indexOf(name) + offset))
}
function startToolDrag(event: DragEvent, name: string): void {
  if (!customizingTools.value || !event.dataTransfer) { event.preventDefault(); return }
  draggedTool.value = name
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', name)
}
function endToolDrag(): void {
  draggedTool.value = null
  toolDropTarget.value = null
}
function dragOverTools(event: DragEvent, list: 'favorites' | 'other', index?: number): void {
  if (!customizingTools.value || !draggedTool.value) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  let position = index ?? favoriteToolNames.value.length
  if (index !== undefined) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    if (event.clientX > rect.left + rect.width / 2) position++
  }
  toolDropTarget.value = { list, index: position }
}
function dropTool(event: DragEvent): void {
  event.preventDefault()
  const name = draggedTool.value
  const target = toolDropTarget.value
  if (customizingTools.value && name && target) {
    const oldIndex = favoriteToolNames.value.indexOf(name)
    const insertionIndex = target.index - (oldIndex >= 0 && oldIndex < target.index ? 1 : 0)
    updateFavoriteTools(moveFavoriteTool(favoriteToolNames.value, name, target.list === 'other' ? null : insertionIndex))
  }
  endToolDrag()
}
function onToolbarKeydown(event: KeyboardEvent): void {
  if (customizingTools.value) {
    if (event.key === 'Escape') { event.preventDefault(); toggleToolCustomization() }
    event.stopPropagation()
  }
}

const training = computed(() => snapshot.value.training)
const tourTrainingKey = trainingKeyOf(props.snapshot.training)
const tourProgress = ref<TourProgress | null>(beginTrainingTour(tourStorage(), tourTrainingKey, props.snapshot.training.status === 'running'))
const onboardingTourActive = ref(!!tourProgress.value)
const onboardingStepIndex = computed(() => onboardingTourActive.value && tourProgress.value && !tourProgress.value.skipped
  ? firstPendingIndex(tourProgress.value.done) : null)
const onboardingStep = computed(() => onboardingStepIndex.value === null ? null : tourStepByIndex(onboardingStepIndex.value))
const onboardingHintVisible = computed(() => onboardingTourActive.value && !!onboardingStep.value && !settledView.value && !endAction.value &&
  training.value.status === 'running')
const onboardingDrawingBlocked = computed(() => drawTool.value !== null || multiSelectMode.value || textPanelOpen.value || rulerActive.value || chartPanning.value)
function saveTourProgress(next: TourProgress): void {
  tourProgress.value = next
  writeTourProgress(tourStorage(), next)
  if (isTourComplete(next)) {
    writeTrainingHints(tourStorage(), 'done')
    onboardingTourActive.value = false
  }
}
function completeOnboardingStep(id: TourStepId, completedWhileRunning = false): void {
  const current = tourProgress.value
  if (!onboardingTourActive.value || !current || current.skipped || (!completedWhileRunning && training.value.status !== 'running')) return
  saveTourProgress(markTourStepDone(current, id))
}
function skipOnboardingTraining(): void {
  const current = tourProgress.value
  if (!current) return
  saveTourProgress(markTourSkipped(current))
  writeTrainingHints(tourStorage(), 'done')
  onboardingTourActive.value = false
}
function onOnboardingSettled(): void {
  if (!onboardingTourActive.value) return
  completeOnboardingStep('training-end', true)
  writeTrainingHints(tourStorage(), 'done')
}
watch(() => snapshot.value.trades.length, count => {
  if (count > 0) completeOnboardingStep('training-trade')
}, { immediate: true })
watch([() => allDrawings.value?.length ?? 0, drawingSaveStatus], ([count, status]) => {
  if (count > 0 && status === '已保存') completeOnboardingStep('training-draw')
}, { immediate: true })

// ===== M9-04C 公式图表挂载：浏览器侧对图表当前已加载 bars 求值；主图/副图渲染由 KlineChart 负责 =====
type FormulaFrame = { timeframe: Timeframe; bars: Bar[]; date: string | null; phase: string; blindStep?: string }
const formulaBars = shallowRef<FormulaFrame | null>(null)
// 暂存只供取数。切换周期或请求失败时可直接丢弃，不污染已提交的公式、录像和预览。
const stagedBars = shallowRef<FormulaFrame | null>(null)
const sourceBars = computed(() => stagedBars.value ?? formulaBars.value)
// 求值结果整体替换，图表只读。不要把数万绘图点逐个包装成深层代理。
const formulaLines = shallowRef<FormulaChartRender[]>([])
// Absent = pending/unavailable; a keyed null = the response contradicted the disclosed training identity.
const formulaStockContext = shallowRef<{ key: string; data: FormulaStockContext | null | undefined } | null>(null)
const formulaError = ref('')
let formulaLibraryVersion = 0
let formulaContextVersion = 0
const formulaConfigVersion = ref(0)
const formulaCalendar = computed(() => formulaCalendarPolicy(training.value, displayedTimeframe.value))
// V14-FORMULA-01：挂载公式求值失败时，状态行必须说清楚哪条公式、哪个缺项（窗格内的常驻提示另由 KlineChart 承担）。
const visibleFormulas = computed(() => mainHidden.value ? formulaLines.value.filter(f => f.placement === 'sub') : formulaLines.value)
const formulaPaneFailureText = computed(() => formulaPaneFailures(formulaPaneBindings(chartPaneSelection.value), visibleFormulas.value).map(failure => failure.text).join('；'))
// V14-FORMULA-10：含「本机取不到」的专有数据调用时公式照常出图，状态行必须说明哪几行不生效、已留空。
const formulaPaneNoticeText = computed(() => formulaPaneNotices(formulaPaneBindings(chartPaneSelection.value), visibleFormulas.value).map(notice => notice.text).join('；'))
const formulaStatusText = computed(() => formulaError.value || (hasEnabledFormula.value && formulaCalendar.value.blocked) || formulaPaneFailureText.value || formulaPaneNoticeText.value || formulaChartStatus(visibleFormulas.value))
const formulaObservation = computed<FormulaObservation | null>(() => {
  const info = training.value
  if (!info || info.random || info.blind || !info.currentDate) return null
  return { trainingId: info.id, currentDate: info.currentDate, currentPhase: info.currentPhase }
})
function observationKey(at: FormulaObservation): string {
  return `${at.trainingId}/${at.currentDate}/${at.currentPhase}`
}
const formulaObservationKey = computed(() => formulaObservation.value ? observationKey(formulaObservation.value) : null)
// 自动启停与手动菜单共用这份选择；证券上下文只按当前真正挂载的公式请求。
const activeFormulaIds = computed(() => selectedFormulaIds(chartPaneSelection.value))
const hasEnabledFormula = computed(() => activeFormulaIds.value.length > 0)

// V14-FORMULA-12：训练图公式的数据源（本机财务值、板块名称、跨品种日线）。
// 键＝训练时点＋周期＋已加载窗口＋公式库版本；任一变化就重取，浏览器不得自行取跨品种日线。
const formulaChartSources = shallowRef<{ key: string; data: FormulaChartSourcesPayload | null } | null>(null)
let formulaSourcesVersion = 0
const formulaSourcesKey = computed(() => {
  const info = training.value
  const loaded = sourceBars.value
  // /next 先到，/bars 后到。不能用新观察时点和上一帧收盘价组合取数。
  if (!info || !loaded || info.currentPhase !== loaded.phase || info.currentDate !== loaded.date ||
      info.blindStep !== loaded.blindStep || formulaCalendar.value.blocked) return null
  return [info.id, info.status, info.currentDate ?? '', info.currentPhase, info.blindStep ?? '', loaded.timeframe,
    loaded.bars[0]?.date, loaded.bars.at(-1)?.date, loaded.bars.length,
    loaded.bars.at(-1)?.close ?? '', formulaConfigVersion.value].join('|')
})
async function refreshFormulaChartSources(): Promise<void> {
  const version = ++formulaSourcesVersion
  const key = formulaSourcesKey.value
  const loaded = sourceBars.value
  if (!key || !loaded || !hasEnabledFormula.value) { formulaChartSources.value = null; return }
  const last = loaded.bars.at(-1)
  try {
    const payload = await fetchFormulaChartSources({
      trainingId: training.value.id,
      observation: formulaDisclosureOf(training.value),
      timeframe: loaded.timeframe,
      sources: formulas.value.map(formula => formula.source),
      ...(loaded.timeframe === '1D' && loaded.bars.length ? { chartFrom: loaded.bars[0].date } : {}),
      financeIds: [...IMPLEMENTED_FINANCE_IDS],
      ...(last ? { price: last.close } : {}),
    })
    if (version !== formulaSourcesVersion || key !== formulaSourcesKey.value) return
    const stamp = payload.observation
    const matches = stamp?.currentPhase === loaded.phase && stamp.currentDate === loaded.date &&
      stamp.blindStep === loaded.blindStep
    formulaChartSources.value = { key, data: matches ? payload : null }
  } catch {
    // 已失败和仍在等待必须区分，否则一次断线就会把本地纯价量指标一起卡住。
    if (version === formulaSourcesVersion && key === formulaSourcesKey.value) formulaChartSources.value = { key, data: null }
  }
}

const advanceHold = shallowRef<{ snapshot: TrainingSnapshot; message: TrainingMessage } | null>(null)
const displaySnapshot = computed(() => advanceHold.value?.snapshot ?? snapshot.value)
// /next 已生效，但不能把新轴与旧信号拼成一帧。只在推进已有公式的同周期图时
// 等待该时点两路资料；第一次挂载、切换指标仍保留可点击的空窗格。
let cancelFrameWait: (() => void) | undefined
function waitForFormulaFrame(): Promise<void> {
  return new Promise(resolve => {
    const finish = () => {
      stop()
      window.clearTimeout(timer)
      cancelFrameWait = undefined
      resolve()
    }
    const ready = () => !hasEnabledFormula.value || !formulaSourcesKey.value ||
      (formulaChartSources.value?.key === formulaSourcesKey.value &&
        (!formulaObservationKey.value || formulaStockContext.value?.key === formulaObservationKey.value))
    const stop = watch(ready, ok => { if (ok) finish() })
    // 来源不响应时按已有失败语义降级，不能冻结交易，也不能用上一时点的数据冒充。
    const timer = window.setTimeout(() => {
      const key = formulaSourcesKey.value, observation = formulaObservationKey.value
      if (key && formulaChartSources.value?.key !== key) formulaChartSources.value = { key, data: null }
      if (observation && formulaStockContext.value?.key !== observation) formulaStockContext.value = { key: observation, data: undefined }
      finish()
    }, 3000)
    cancelFrameWait = finish
    if (ready()) finish()
  })
}
function evaluateChartFormulas(): void {
  if (advanceHold.value) return
  const loaded = formulaBars.value
  if (formulaCalendar.value.blocked || !loaded || !hasEnabledFormula.value) {
    if (formulaLines.value.length) formulaLines.value = []
    return
  }
  const key = formulaSourcesKey.value
  if (!key) return // /bars 未提交，保留仍在显示的上一帧
  const sources = formulaChartSources.value
  const context = formulaStockContext.value?.key === formulaObservationKey.value ? formulaStockContext.value : null
  if (sources?.key !== key || (formulaObservationKey.value && !context)) {
    // 新轴上不能短暂显示上一时点的固定文字、信号或错误；保留窗格和手调高度。
    // 首次选择或纯绘图副图也需要一个空层，否则切换按钮会跟着副图消失。
    const current = formulaLines.value
    const waiting = formulas.value.filter(f => (f.placement === 'main' || f.placement === 'sub') && activeFormulaIds.value.includes(f.id))
    if (current.length !== waiting.length || waiting.some((item, i) => {
      const old = current[i]
      return old.id !== item.id || old.name !== item.name || old.placement !== item.placement || old.error || old.drawings.length ||
        old.lines.some(line => line.points.length) || old.warnings.length || old.diagnostics?.length || old.unsupported?.length
    })) {
      formulaLines.value = waiting.map(item => ({
        id: item.id, name: item.name, placement: item.placement === 'sub' ? 'sub' : 'main',
        lines: item.placement === 'sub' ? [{ name: '', points: [] }] : [], drawings: [], error: null,
        warnings: [], futureFunctions: [],
      }))
    }
    return
  }
  formulaLines.value = evaluateFormulaChart({
    publishedLabelOnly: formulaCalendar.value.publishedLabelOnly,
    bars: loaded.bars,
    timeframe: loaded.timeframe,
    formulas: formulas.value,
    selectedFormulaIds: activeFormulaIds.value,
    contextMode: training.value?.status === 'running' && (training.value.blind || training.value.random) ? 'masked' : 'training',
    stockContext: context?.data ?? null,
    rejectedStockIdentity: context?.data === null,
    dataSources: sources.data ? chartSourceProviders(sources.data) : undefined,
  })
}
async function refreshFormulaStockContext(): Promise<void> {
  const version = ++formulaContextVersion
  const key = formulaObservationKey.value
  const at = formulaObservation.value
  formulaStockContext.value = null
  if (!key || !at || !hasEnabledFormula.value) return
  try {
    const payload = await fetchFormulaContext(at.trainingId)
    if (version !== formulaContextVersion || key !== formulaObservationKey.value || !hasEnabledFormula.value) return
    if (!payload.observation || observationKey(payload.observation) !== key) {
      formulaStockContext.value = { key, data: undefined }
      return
    }
    const stock = training.value
    if (!stock.code || !stock.market || payload.code !== stock.code || payload.market !== stock.market) {
      formulaStockContext.value = { key, data: null }
      return
    }
    formulaStockContext.value = { key, data: {
      code: payload.code,
      market: payload.market,
      name: payload.name,
      industry: payload.industry
        ? { name: payload.industry.name, ...(payload.industry.blockCode ? { blockCode: payload.industry.blockCode } : {}), ...(payload.industry.indexCode ? { indexCode: payload.industry.indexCode } : {}) }
        : null,
      industryIndexBars: payload.industryIndexBars ?? undefined,
      // V14-FORMULA-CTX-01：地域/概念/风格名（本机板块成员表的现势归属），口径与 INBLOCK 同闸门：
      // 推进中的训练按方言放行，遮蔽与回放不注入上下文。
      ...(payload.regionName ? { regionName: payload.regionName } : {}),
      ...(payload.conceptName ? { conceptName: payload.conceptName } : {}),
      ...(payload.styleName ? { styleName: payload.styleName } : {}),
    } }
  } catch {
    if (version === formulaContextVersion && key === formulaObservationKey.value) formulaStockContext.value = { key, data: undefined }
  }
}
async function refreshFormulas(): Promise<void> {
  const version = ++formulaLibraryVersion
  try {
    await fetchFormulas()
    if (version === formulaLibraryVersion) {
      // 新训练可能直接命中启动页快照，不会再次发布库变化。
      reconcileChartPaneFormulas(formulas.value)
      formulaError.value = ''
    }
  } catch (error) {
    if (version === formulaLibraryVersion) formulaError.value = '公式读取失败：' + displayError(error, '未知错误')
  }
}
function onFormulaBarsExtended(list: Bar[]): void {
  // setDataLoader 初始化也会回传当前轴；只有真正向左补历史才改变求值窗口。
  const loaded = formulaBars.value
  if (!advanceHold.value && loaded && list.length > loaded.bars.length) formulaBars.value = { ...loaded, bars: list }
}
onMounted(() => { void refreshFormulas() })
onUnmounted(() => { loadVersion++; cancelFrameWait?.(); formulaLibraryVersion += 1; formulaContextVersion += 1; formulaSourcesVersion += 1 })
watch(formulas, () => { formulaConfigVersion.value += 1 }, { flush: 'sync' })
// The launcher can already have enabled formulas in the page cache at mount.
watch([formulaObservationKey, hasEnabledFormula], () => { void refreshFormulaStockContext() }, { immediate: true })
watch([formulaSourcesKey, hasEnabledFormula], () => { void refreshFormulaChartSources() }, { immediate: true })
watch([advanceHold, formulaCalendar, formulaBars, formulas, formulaStockContext, formulaObservationKey, activeFormulaIds, formulaChartSources], evaluateChartFormulas)

// 周/月观察也使用本轮已截断的日线前收，避免聚合周期改变阶段线涨跌颜色。
// /next 已生效，录像和业务逻辑仍读新快照。行情到位前只保留上一帧的展示值。
const headerTraining = computed(() => displaySnapshot.value.training)
const phaseHint = computed(() => headerTraining.value.clockMode !== 'open_close' ? '' : headerTraining.value.currentPhase === 'open'
  ? '开盘只显示开盘价，空格显示当日完整 K 线' : '当日已收盘，空格进入下一交易日开盘')
const previousClose = computed(() => previousDailyClose(dailyForRecording.value?.bars ?? [], headerTraining.value.currentPhase ?? 'close'))
const account = computed(() => displaySnapshot.value.account)
const returnPct = computed(() => ((account.value.equity - training.value.initialCash) / training.value.initialCash) * 100)
// 陪伴样本只暴露当前训练日之前的日线窗口、账户与有限成交尾部。
const companionPeakEquity = ref<number | null>(snapshot.value.account.shares > 0 ? null : snapshot.value.account.equity)
const companionHoldingDays = ref<number | null>(snapshot.value.account.shares > 0 ? null : 0)
let companionTracking: CompanionAccountTracking | null = null
watch(() => [training.value.id, training.value.currentDate, snapshot.value.account.shares, snapshot.value.account.equity] as const,
  () => {
    const next = trackCompanionAccount({
      tracking: companionTracking,
      holdingDays: companionHoldingDays.value,
      peakEquity: companionPeakEquity.value,
    }, {
      snapshot: snapshot.value,
      displayHold: advanceHold.value?.snapshot ?? null,
    })
    companionTracking = next.tracking
    companionHoldingDays.value = next.holdingDays
    companionPeakEquity.value = next.peakEquity
  }, { immediate: true, flush: 'sync' })
const companionSample = computed(() => buildCompanionSample({
  snapshot: snapshot.value,
  displayHold: advanceHold.value?.snapshot ?? null,
  bars: dailyForRecording.value?.bars ?? [],
  peakEquity: companionPeakEquity.value,
  holdingDays: companionHoldingDays.value,
}))

// ===== M6-05 账户权益/收益率 Odometer 数字滚动 =====
// 架构：真实文本节点（.odo-text）始终写终值——任何时刻读取＝精确账面值，既有/未来文本断言
// 不被动画破坏；动画是纯视觉层（.odo-roll，aria-hidden）：rAF 采样纯模块 odometer.ts 的缓动值
// 逐帧渲染，每位数字是 0-9 竖排条带的 translateY（CSS 过渡衔接帧间步进＝竖直滚动观感）。
// 连续快速推进＝中断重定向（counter 只持一条计划，从当前显示值续滚最新目标，不排队不重放）；
// 终帧后延迟 ODO_SETTLE_MS（> 条带过渡 80ms）再卸视觉层，条带滚到位才切回真实文本，无错位闪烁。
// 应用动效偏好关闭（trainer_odo_motion='0'）＝不播动画直显终值。M6-05R：OS prefers-reduced-motion
// 不再一票否决——用户唯一真实环境该信号恒为 true，一票否决＝用户明确要求的核心反馈全程不可见
// （2026-10-05 验收反馈"完整训练从未见过数字滚动"）；a11y 逃生阀改为应用开关（默认开，幅度 ≤600ms）。
interface OdoColumn { char: string; digit: number | null }
const equityRoll = ref<Array<OdoColumn> | null>(null)
const returnRoll = ref<Array<OdoColumn> | null>(null)
const equityCounter = createRollCounter(account.value.equity)
const returnCounter = createRollCounter(returnPct.value)
// 滚动量纲（时长与幅度成比例且封顶）：权益按 1% 相对幅度到封顶；收益率按 5 个百分点到封顶
const EQUITY_ROLL_REFERENCE_RATIO = 0.01
const RETURN_ROLL_REFERENCE_PP = 5
const ODO_SETTLE_MS = 120
function odoColumns(text: string): Array<OdoColumn> {
  return [...text].map(char => ({ char, digit: char >= '0' && char <= '9' ? Number(char) : null }))
}
let rollFrame = 0
let equitySettleTimer = 0
let returnSettleTimer = 0
function settleEquityRoll(now: number): void {
  equityRoll.value = odoColumns(formatEquity(equityCounter.displayed(now)))
  equitySettleTimer = window.setTimeout(() => { equitySettleTimer = 0; equityRoll.value = null }, ODO_SETTLE_MS)
}
function settleReturnRoll(now: number): void {
  returnRoll.value = odoColumns(formatReturnPct(returnCounter.displayed(now)))
  returnSettleTimer = window.setTimeout(() => { returnSettleTimer = 0; returnRoll.value = null }, ODO_SETTLE_MS)
}
function pumpRoll(): void {
  if (rollFrame) return
  const step = (): void => {
    rollFrame = 0
    const now = performance.now()
    let active = false
    // M6-06 权益滚动帧先取整（rollDisplayEquity）：中间浮点直接走终值格式会带幻影小数；
    // 收益率帧保持 formatReturnPct（两位小数，与终值一致）
    if (equityCounter.rolling(now)) { equityRoll.value = odoColumns(rollDisplayEquity(equityCounter.displayed(now))); active = true }
    else if (equityRoll.value && !equitySettleTimer) settleEquityRoll(now)
    if (returnCounter.rolling(now)) { returnRoll.value = odoColumns(formatReturnPct(returnCounter.displayed(now))); active = true }
    else if (returnRoll.value && !returnSettleTimer) settleReturnRoll(now)
    if (active) rollFrame = requestAnimationFrame(step)
  }
  rollFrame = requestAnimationFrame(step)
}
interface RollBinding {
  counter: ReturnType<typeof createRollCounter>
  roll: Ref<Array<OdoColumn> | null>
  format(value: number): string
  reference(value: number, previous: number): number
  cancelSettle(): void
}
const equityBinding: RollBinding = {
  // M6-06：初帧（打断时刻显示值＝中间值）同走取整口径，与逐帧滚动层一致（无幻影小数）
  counter: equityCounter, roll: equityRoll, format: rollDisplayEquity,
  reference: (value, previous) => Math.max(Math.abs(previous), Math.abs(value), 1) * EQUITY_ROLL_REFERENCE_RATIO,
  cancelSettle: () => { clearTimeout(equitySettleTimer); equitySettleTimer = 0 },
}
const returnBinding: RollBinding = {
  counter: returnCounter, roll: returnRoll, format: formatReturnPct,
  reference: () => RETURN_ROLL_REFERENCE_PP,
  cancelSettle: () => { clearTimeout(returnSettleTimer); returnSettleTimer = 0 },
}
function beginRoll(binding: RollBinding, value: number, previous: number): void {
  if (!appOdoMotion.value) { binding.roll.value = null; return }
  binding.cancelSettle()
  binding.counter.setTarget(value, performance.now(), binding.reference(value, previous))
  // 初始视觉层＝打断时刻的显示值（与真实文本同帧切换，不闪终值）
  binding.roll.value = odoColumns(binding.format(binding.counter.displayed(performance.now())))
  pumpRoll()
}
watch(() => account.value.equity, (value, previous) => {
  if (value === previous) return
  beginRoll(equityBinding, value, previous)
})
watch(returnPct, (value, previous) => {
  if (value === previous) return
  beginRoll(returnBinding, value, previous)
})
onUnmounted(() => { cancelAnimationFrame(rollFrame); rollFrame = 0; clearTimeout(equitySettleTimer); clearTimeout(returnSettleTimer) })
// TRAIN-01：legacy raw 训练成绩未经验证，运行中禁止交易/推进/结算（服务端同样 409 兜底）
const legacyRawLocked = computed(() =>
  training.value.rules?.corporateActionPolicy === 'legacy-raw-unverified' && training.value.status === 'running')
// DATA-HISTORY-BINDING：创建时定格的历史行情快照。旧局标「创建版本不可证」；缺版/损坏/不符/库不可用
// 时服务端已阻断行情派生操作，这里只呈现持久事实与原因，不提供回退到现势行情的入口。
const snapshotBlocked = computed(() => {
  const view = training.value.snapshot
  return !!view && view.state !== 'ok' && view.state !== 'legacy' && training.value.status === 'running'
})
const snapshotNotice = computed(() => {
  const view = training.value.snapshot
  if (!view) return ''
  if (view.state === 'legacy') {
    return '创建版本不可证：本局创建于历史行情快照机制之前，没有可核验的创建时行情。已持久化的成交、权益点与日期保持不变，也不会补绑当前行情。'
  }
  if (view.state === 'ok') return ''
  const label = {
    missing: '创建时的历史行情快照缺失',
    corrupt: '创建时的历史行情快照损坏',
    mismatch: '创建时的历史行情快照与股票不符',
    unavailable: '历史快照库暂不可用',
  }[view.state] ?? '创建时的历史行情快照不可用'
  const facts = `快照 ${view.id ?? '未知'} · 本局创建于 ${training.value.createdAt}`
  return `${label}（${facts}）：${view.reason ?? '无法读取快照'}。为避免用现势行情顶替历史，已阻断 K 线、推进、交易与条件单等行情派生操作；提前结算与放弃仍可用，训练日期与既有成交等持久事实仍可查看。`
})
const rulesSummary = computed(() => {
  const rules = training.value.rules
  if (!rules) return ''
  const wan = (rate: number) => String(Number((rate * 10000).toFixed(4)))
  const feeText = rules.feesEnabled
    ? `费用 开（佣金万 ${wan(rules.commissionRate)}，最低 ${rules.minimumCommission === 0 ? '免 5' : `${rules.minimumCommission} 元`}，卖出印花万 ${wan(rules.stampDutyRate)}）`
    : '费用 关'
  return `${feeText} · T+1 ${rules.tPlusOne ? '开' : '关'}（本局冻结）`
})
const isTyping = (event: KeyboardEvent) => event.isComposing || !!(event.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable="true"]')
const tierLabel = computed(() => {
  if (training.value.tier === 'RANGE') {
    const range = training.value.range
    if (range?.mode === 'random') return `随机窗口 ${range.barCount} 根`
    return range ? `自定义范围 ${range.startDate} ~ ${range.endDate}` : '自定义范围'
  }
  return ({ '1M': '1个月', '3M': '3个月', '6M': '6个月', '1Y': '1年', '2Y': '2年' }[training.value.tier as Tier] ?? training.value.tier)
})
// ===== RF-05 随机模式信息隐藏（用户 2026-10-08 验收口径，取代 M7-02 占位文字方案）：
// 被隐藏字段以 * 号遮蔽（密码输入式）＋小眼睛按钮；点击眼睛弹确认框（明示 spoiler 风险自担），
// 确认后调 POST /reveal 取真实信息显示，再次点击恢复遮蔽。维度联动：random_stock 只遮股票、
// 日期真实；random_time 只遮日期（以剩余未推进根数替代）＋股票真实；random_both 两者皆遮。
// RF2-02（2026-10-09 用户验收修订）：隐藏时间会话的 K 线时间轴日期不再保留偏移假日期——
// 遮蔽期轴/悬浮卡日期隐藏，眼睛揭示后按常量差换算真实日期同步显示；结束态（结算/放弃）
// 服务端不下发 random 字段、bars 取回真实空间，遮蔽与眼睛自然退场、真实信息顶上。 =====
const revealInfo = ref<RandomRevealTraining | null>(null)
const revealDialogOpen = ref(false)
const revealError = ref('')
const revealing = ref(false)
const maskedStock = computed(() => training.value.random?.hideStock === true && revealInfo.value === null)
const maskedTime = computed(() => training.value.random?.hideTime === true && revealInfo.value === null)
const randomDimensionLabel = computed(() => {
  const dimension = training.value.random?.dimension
  return dimension === 'random_stock' ? '随机股票' : dimension === 'random_time' ? '随机时段' : dimension === 'random_both' ? '全随机' : ''
})
const hiddenTitle = '****** · ******'
// 经典标题组合式保持在模板内联（frontend-contract 源码契约）；遮蔽/揭示分支见模板三元
async function confirmReveal(): Promise<void> {
  if (revealing.value) return
  revealing.value = true
  revealError.value = ''
  try {
    const payload = await revealRandomTraining(training.value.id)
    revealInfo.value = payload.training
    revealDialogOpen.value = false
  } catch (error) {
    revealError.value = displayError(error, '揭示失败')
  } finally {
    revealing.value = false
  }
}
function onRevealToggle(): void {
  if (revealInfo.value !== null) {
    revealInfo.value = null // 再次点击恢复遮蔽（无需确认）
    return
  }
  if (maskedStock.value || maskedTime.value) revealDialogOpen.value = true
}
/** 揭示是一次性读取：已揭示的会话推进后静默刷新真实当前日（409＝已结束，忽略） */
async function refreshReveal(): Promise<void> {
  try {
    const payload = await revealRandomTraining(training.value.id)
    revealInfo.value = payload.training
  } catch { /* 已结束/失败时维持现有揭示视图，结束态本就揭晓 */ }
}
// RF2-02 时间轴遮蔽联动（RANDOM-HIDE-TIME-REMAINING 轴子句）：random_time/random_both 运行中
// 遮蔽期 K 线轴/悬浮卡日期隐藏；眼睛确认揭示后按「reveal 真实起始日 ↔ 运行中偏移起始日」的
// 会话常量差换算真实日期同步显示（先例＝SessionReplay.realDateOf）；再点眼睛恢复遮蔽。
// 结束态（结算后 random 字段消失、load 已取回真实 bars）换算关闭、轴自然显示真实日期。
const axisDateHidden = computed(() => maskedTime.value)
const axisDateShiftDays = computed(() => {
  if (revealInfo.value === null || training.value.status !== 'running') return 0
  if (training.value.random?.hideTime !== true) return 0
  const realStart = revealInfo.value.startDate
  const maskedStart = training.value.startDate
  if (!realStart || !maskedStart) return 0
  return Math.round((Date.parse(`${realStart}T00:00:00Z`) - Date.parse(`${maskedStart}T00:00:00Z`)) / 86_400_000)
})
// RF2-02 同类遮蔽面：状态条「可见至/末根」视窗日期也来自（偏移空间的）bar 日期，遮蔽期若原样
// 显示＝轴日期被隐藏后又一处错误日期呈现（用户口径「隐藏这些日期信息」）——与轴同口径过呈现层。
const MASKED_DATE_TEXT = '******'
function viewportDateText(date: string | null): string | null {
  if (date === null) return null
  if (axisDateHidden.value) return MASKED_DATE_TEXT
  const shift = axisDateShiftDays.value
  let presented = date
  if (shift !== 0) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) presented = new Date(Date.parse(`${date}T00:00:00Z`) + shift * 86_400_000).toISOString().slice(0, 10)
    else if (/^\d{4}-\d{2}$/.test(date)) presented = new Date(Date.parse(`${date}-01T00:00:00Z`) + shift * 86_400_000).toISOString().slice(0, 7)
  }
  // CHART-WEEKDAY-01：状态条「可见至/末根」日K日期追加星期（周/月键不加；遮蔽态只呈现星号）
  return displayedTimeframe.value === '1D' ? withWeekday(presented) : presented
}
const statusText = computed(() => {
  if (chartOutOfSync.value) return '行情未同步，请刷新图表后继续'
  if (weekBusy.value) return '正在推进至周收盘 · Esc 停止'
  if (multiSelectMode.value) return '多选模式'
  if (!drawTool.value) {
    const current = advanceHold.value?.message ?? message.value
    return typeof current === 'string' ? current : mainHidden.value ? current.withoutPrice : current.full
  }
  const label = DRAW_TOOLS.find(tool => tool.name === drawTool.value)?.label ?? drawTool.value
  return `画线模式：${label}`
})

let loadVersion = 0
type AdvancePhase = TrainingSnapshot['training']['currentPhase']
let advanceTicket: { trainingId: number; date: string | null; phase: AdvancePhase; blindStep?: string; weekCloses?: (string | null)[] } | null = null
const barAdvanceDate = ref<string | null>(null), barAdvancePhase = ref<AdvancePhase | null>(null)
const barWeekCloses = shallowRef<readonly string[]>()
const showAdvanceTicket = computed(() => tf.value === displayedTimeframe.value && training.value.status === 'running')
async function load(): Promise<void> {
  const ticket = advanceTicket // 归本次请求独占；失败或被替代都不能把票留给下一次刷新。
  advanceTicket = null
  const requestVersion = ++loadVersion
  cancelFrameWait?.()
  stagedBars.value = null
  const timeframe = tf.value
  loading.value = true
  errorMessage.value = ''
  const recordingOp = recording.begin('chart.load', { timeframe })
  try {
    const [payload, daily] = await Promise.all([
      fetchTrainingBars(training.value.id, timeframe, { warmup: maWarmup(appMaSettings.value) }),
      timeframe === '1D' ? Promise.resolve(null) : fetchTrainingBars(training.value.id, '1D'),
    ])
    if (requestVersion !== loadVersion) { recording.finish(recordingOp, 'cancelled', { reason: '已被新请求替代' }); return }
    const canonical = daily ?? payload
    if (ticket?.weekCloses && (payload.training.id !== ticket.trainingId || canonical.training.id !== ticket.trainingId ||
        payload.timeframe !== timeframe || canonical.timeframe !== '1D' ||
        (timeframe === '1W' && canonical.bars.length && !matchesWeekTail(payload.bars.at(-1), canonical.bars)))) {
      throw new Error('周线与日线时点不一致，请刷新图表')
    }
    if (canonical.training.currentDate !== payload.training.currentDate || canonical.training.currentPhase !== payload.training.currentPhase ||
      canonical.training.blindStep !== payload.training.blindStep) throw new Error('训练时点已改变，请刷新图表后继续录制')
    const frame = { timeframe, bars: payload.bars, date: payload.training.currentDate, phase: payload.training.currentPhase, blindStep: payload.training.blindStep }
    if (advanceHold.value && displayedTimeframe.value === timeframe && hasEnabledFormula.value && formulaLines.value.length) {
      stagedBars.value = frame
      await waitForFormulaFrame()
      if (requestVersion !== loadVersion) { recording.finish(recordingOp, 'cancelled'); return }
    }
    formulaBars.value = frame
    stagedBars.value = null
    const previousDaily = dailyForRecording.value?.bars.at(-1)?.date
    dailyForRecording.value = { date: canonical.training.currentDate, bars: canonical.bars }
    snapshot.value = { training: payload.training, account: payload.account, trades: payload.trades, orders: payload.orders ?? [] }
    drawingPriceBasis.value = payload.drawingPriceBasis ?? null
    if (displayedTimeframe.value !== timeframe) {
      displayedTimeframe.value = timeframe
      if (allDrawings.value) initialDrawings.value = allDrawings.value.filter(item => (item.timeframe ?? '1D') === timeframe)
    }
    const accepted = ticket && ticket.date !== null && ticket.trainingId === payload.training.id && ticket.date === payload.training.currentDate
      && ticket.phase === payload.training.currentPhase ? ticket : null
    const blindAdvance = ticket?.blindStep && ticket.trainingId === payload.training.id && ticket.phase === payload.training.currentPhase
      && ticket.blindStep === payload.training.blindStep
    // A week is one visual update. Check its committed closes against the
    // daily feed even on the weekly tab. Blind steps use only published keys.
    const closes = ticket?.weekCloses
    const verified = (accepted || blindAdvance) && closes?.length && ticket?.phase === 'close'
      && canonical.bars.at(-1 - closes.length)?.date === previousDaily
      && closes.every((date, i) => date === null ? blindAdvance : date === canonical.bars.at(i - closes.length)?.date)
    barWeekCloses.value = verified ? canonical.bars.slice(-closes.length).map(bar => bar.date) : undefined
    // Stopping just after an open may move the phase line, never start a
    // candle. Preserve the preceding close's animation on the unchanged feed.
    const openAnchor = blindAdvance && ticket?.phase === 'open' && previousDaily === canonical.bars.at(-1)?.date
      ? previousDaily : null
    barAdvanceDate.value = closes && ticket?.phase === 'close'
      ? barWeekCloses.value?.at(-1) ?? null : accepted?.date ?? openAnchor ?? null
    barAdvancePhase.value = barAdvanceDate.value ? ticket?.phase ?? null : null
    bars.value = payload.bars
    chartOutOfSync.value = false
    advanceHold.value = null
    chartCostPrice.value = payload.chartCostPrice ?? null
    hasMoreBars.value = payload.hasMore
    await nextTick()
    // nextTick 仍在喂图的微任务内。推进时让浏览器先有机会绘制，再同步序列化录像检查点。
    // 期间仍锁住交易，且必须重新核对请求版本；后台页不依赖 rAF 唤醒。
    if (accepted && payload.training.status === 'running') await new Promise<void>(resolve => window.setTimeout(resolve, 0))
    if (requestVersion !== loadVersion) { recording.finish(recordingOp, 'cancelled'); return }
    // 只发无载荷的推进事件；不推断被隐藏的日期。
    if ((accepted || blindAdvance) && payload.training.status === 'running') emit('companion-advance')
    loading.value = false
    recording.finish(recordingOp, 'accepted', { timeframe, bars: payload.bars.length })
    await captureRecording()
  } catch (error) {
    recording.rejected(recordingOp, error)
    if (requestVersion !== loadVersion) return
    stagedBars.value = null
    // /bars 失败也不能回滚已成功的推进；过期请求不能释放新请求的展示状态。
    if (weekBusy.value || chartOutOfSync.value) {
      chartOutOfSync.value = true
      errorMessage.value = '行情未同步，请刷新图表后继续'
    } else {
      advanceHold.value = null
      errorMessage.value = displayError(error, '加载失败')
    }
  } finally {
    if (requestVersion === loadVersion) loading.value = false
  }
}

/**
 * 训练快照整体替换（V14-ABANDON-FIX-01）：训练/账户/成交/条件单必须同源落地。
 * 逐字段合并（例如只换 training）会在随机训练里拼出「真实日 meta + 平移日成交」两套日历，
 * 录制的检查点随即自相矛盾——校验没错，错的是这样拼出来的数据。
 */
function applySnapshot(next: TrainingSnapshot): void {
  snapshot.value = { training: next.training, account: next.account, trades: next.trades, orders: next.orders ?? [] }
  chartCostPrice.value = next.account.costPrice
}

// 动态历史加载：视窗移动到已加载窗口之前时，向服务端分批取更早的 K 线（每批 300 根）
async function fetchEarlier(before: string, count: number, timeframe: Timeframe): Promise<{ bars: Bar[]; hasMore: boolean }> {
  // Both the period and cursor belong to the chart's installed data window.
  const payload = await fetchTrainingBars(training.value.id, timeframe, { before, count })
  return { bars: payload.bars, hasMore: payload.hasMore }
}

let stopWeek = false
const weekDisabled = computed(() => chartOutOfSync.value || loading.value || preparingRecording.value || legacyRawLocked.value ||
  snapshotBlocked.value || training.value.status !== 'running' || onboardingDrawingBlocked.value ||
  customizingTools.value || onboardingHintVisible.value || endAction.value !== null || revealing.value ||
  revealDialogOpen.value || trainingSettingsOpen.value || formulaStudioOpen.value || finishingSession.value)
const weekTitle = computed(() => {
  const keys = keyboardShortcuts.value.advanceWeek.map(formatShortcut).join(' / ')
  return '收完本周，已收完则走完下一交易周' + (keys ? `（${keys}）` : '')
})
function cancelWeek(): void {
  if (weekBusy.value) stopWeek = true
}

async function advanceWeek(): Promise<void> {
  if (weekBusy.value) { cancelWeek(); return }
  if (weekDisabled.value || closing) return
  const id = training.value.id
  const version = loadVersion
  const stale = () => version !== loadVersion || id !== training.value.id || closing
  const held = { snapshot: snapshot.value, message: message.value }
  let capture: ChartCapture | undefined
  try { capture = chartRef.value?.captureState() }
  catch (error) { errorMessage.value = displayError(error, '请先刷新图表'); return }
  if (!capture) return
  weekBusy.value = true
  stopWeek = false
  advancing.value = loading.value = true
  errorMessage.value = ''
  let notice = ''
  let failure = ''
  let steps = 0
  const weekCloses: (string | null)[] = []
  try {
    // Never cross another weekly boundary merely to discover this one.
    // At most seven calendar days, each with at most two phases.
    while (steps < 14 && !stopWeek && !stale()) {
      const before = snapshot.value
      const op = recording.begin('training.advance')
      let committed = false
      try {
        const result = await advanceWeekPhase(before.training)
        if (stale()) { recording.finish(op, 'cancelled'); return }
        const next = result.snapshot.training
        if (next.status !== 'running' || next.id !== id || !result.weekStop ||
            (before.training.currentPhase === next.currentPhase && before.training.currentDate === next.currentDate &&
             next.blindStep === before.training.blindStep)) throw new Error('推进时点不一致，请刷新后继续')
        committed = true
        steps++
        if (next.currentPhase === 'close') weekCloses.push(next.currentDate)
        if (!advanceHold.value) advanceHold.value = held
        snapshot.value = result.snapshot
        if (recording.enabled.value) {
          const [daily] = await Promise.all([
            fetchTrainingBars(id, '1D', { warmup: maWarmup(appMaSettings.value) }),
            recording.refreshContext(),
          ])
          if (stale()) { recording.finish(op, 'cancelled'); return }
          if (daily.training.currentDate !== next.currentDate || daily.training.currentPhase !== next.currentPhase ||
              daily.training.blindStep !== next.blindStep) throw new Error('录像时点已改变，请刷新后继续')
          weeklyCapture = weekCheckpoint(capture, daily)
        }
        recording.finish(op, 'accepted', { settled: false })
        weeklyCapture = null
        if (orderChanged(before, result.snapshot)) { notice = '条件单状态已变化，已暂停推进'; break }
        if (stopWeek || trainingSettingsOpen.value || formulaStudioOpen.value || revealDialogOpen.value) break
        if (recording.error.value || recording.status.value.error) { notice = '录像异常，已暂停推进'; break }
        if (result.weekStop !== 'more') {
          notice = result.weekStop === 'complete' ? '已推进至周收盘' :
            result.weekStop === 'end' ? '已到训练区间末日，未自动结算' : '已到可用日线末尾，无法确认本周完整'
          break
        }
      } catch (error) {
        if (committed) {
          recording.finish(op, 'accepted', { settled: false })
          recording.fail(error)
        } else if (error instanceof ApiError && error.code === 'WEEK_END') {
          recording.finish(op, 'cancelled')
          notice = error.message
          break
        } else if (error instanceof ApiError && error.status < 500) {
          recording.rejected(op, error)
        } else {
          recording.finish(op, 'unknown', { message: '未收到推进确认' })
          if (recording.enabled.value) recording.fail(new Error('推进结果未确认，本段录像可能不完整。请核对进度。'))
        }
        throw error
      } finally { weeklyCapture = null }
    }
  } catch (error) {
    failure = displayError(error, '周推进中断，请核对当前进度')
  } finally {
    try {
      if (!stale()) {
        if (steps || failure) {
          // Never blindly retry an ambiguous POST. Re-read the authoritative frame once.
          if (failure) {
            if (!advanceHold.value) advanceHold.value = held
            try {
              const recovered = await fetchTrainingSnapshot(id)
              if (!stale()) applySnapshot(recovered)
            } catch { /* load() separately verifies both the chart and account. */ }
          }
          if (!stale()) {
            const t = training.value
            if (steps && !failure) advanceTicket = { trainingId: id, date: t.currentDate, phase: t.currentPhase, blindStep: t.blindStep, weekCloses }
            await load()
            if (revealInfo.value !== null) void refreshReveal()
          }
        }
        message.value = notice || '已停止周推进'
        if (failure && !errorMessage.value) errorMessage.value = failure
      }
    } finally {
      advancing.value = weekBusy.value = false
      if (version === loadVersion) loading.value = false
    }
  }
}

async function advance(): Promise<void> {
  if (weekBusy.value || chartOutOfSync.value || snapshotBlocked.value || legacyRawLocked.value) return
  const previousDate = training.value.currentDate
  const previousPhase = training.value.currentPhase
  const previousStep = training.value.blindStep
  if (loading.value || preparingRecording.value || training.value.status !== 'running') return
  loading.value = true
  errorMessage.value = ''
  const recordingOp = recording.begin('training.advance')
  advancing.value = true
  const version = loadVersion
  try {
    const result = await advanceTraining(training.value.id)
    if (version !== loadVersion) return
    if (!result.settled) advanceHold.value = { snapshot: snapshot.value, message: message.value }
    snapshot.value = result.snapshot
    const advanced = result.snapshot.training
    if (advanced.currentDate !== previousDate || advanced.currentPhase !== previousPhase ||
        (advanced.blindStep && advanced.blindStep !== previousStep)) completeOnboardingStep('training-advance', true)
    recording.finish(recordingOp, 'accepted', { settled: result.settled })
    await recording.refreshContext()
    if (result.settled) {
      settledView.value = result.snapshot
      onOnboardingSettled()
      setTrainingUrl()
      message.value = `已到期结算：结算日 ${snapshot.value.training.settleDate}`
    } else if (maskedTime.value) {
      // RF-05：隐藏日期的会话消息不出现（偏移）日期，以剩余根数替代
      message.value = `已推进 · 剩余 ${snapshot.value.training.random?.remainingBars ?? '--'} 根 K 线`
      // 已揭示时刷新揭示视图的真实当前日（揭示是一次性读取，不随推进自动更新）
      if (revealInfo.value !== null) void refreshReveal()
    } else {
      // 消息只报当前阶段的成交价：开盘阶段报开盘价——当日收盘价尚未发生，报出来是未来数据泄露
      const openPhase = snapshot.value.training.clockMode === 'open_close' && snapshot.value.training.currentPhase === 'open'
      const priceText = result.bar ? (openPhase ? `开盘 ${result.bar.open.toFixed(2)}` : 'close' in result.bar ? `收盘 ${result.bar.close.toFixed(2)}` : '--') : '--'
      message.value = {
        full: `推进至 ${snapshot.value.training.currentDate ?? '今日'}，${priceText}`,
        withoutPrice: `推进至 ${snapshot.value.training.currentDate ?? '今日'}`,
      }
    }
    const { id, currentDate, currentPhase, blindStep } = result.snapshot.training
    if (version !== loadVersion) return
    advancing.value = false
    advanceTicket = { trainingId: id, date: currentDate, phase: currentPhase, blindStep }
    await load()
  } catch (error) {
    if (version !== loadVersion) return
    recording.rejected(recordingOp, error)
    advanceHold.value = null
    errorMessage.value = displayError(error, '推进失败')
    advancing.value = false
    loading.value = false
  }
}

async function trade(side: 'buy' | 'sell'): Promise<void> {
  if (weekBusy.value || chartOutOfSync.value) return
  if (loading.value || preparingRecording.value || training.value.status !== 'running') return
  if (snapshotBlocked.value) {
    errorMessage.value = '创建时的历史行情快照不可用，已阻断交易；可提前结算或放弃训练'
    return
  }
  loading.value = true
  errorMessage.value = ''
  // 按股数买卖为买卖共用：显式股数优先，留空按比例（买入比例按总权益、卖出按可卖持仓）
  const trainingId = training.value.id
  const payload = {
    side,
    ...(customShares.value ? { shares: customShares.value } : { weightPct: customWeight.value ?? weight.value }),
  }
  const recordingOp = recording.begin('training.trade', payload)
  try {
    const result = await tradeTraining(trainingId, payload)
    snapshot.value = result.snapshot
    chartCostPrice.value = result.snapshot.account.costPrice
    recording.finish(recordingOp, 'accepted', { plan: result.plan })
    message.value = `${side === 'buy' ? '买入' : '卖出'}成交：${result.plan.shares} 股 @ ${result.plan.price.toFixed(2)}`
    customShares.value = null
    customWeight.value = null
    await load()
  } catch (error) {
    recording.rejected(recordingOp, error)
    errorMessage.value = displayError(error, '交易失败')
  } finally {
    loading.value = false
  }
}

async function settle(): Promise<void> {
  loading.value = true
  const recordingOp = recording.begin('training.settle')
  try {
    const result = await settleTraining(training.value.id)
    applySnapshot(result)
    settledView.value = result
    onOnboardingSettled()
    setTrainingUrl()
    message.value = `已提前结算：结算日 ${result.training.settleDate}`
    // 结束后随机平移停用：先重取真实空间行情再落这条检查点。若先落检查点，图表仍是平移日、
    // 截止日是真实日，导出时会被判「行情版本asOf晚于检查点截止」。
    await load()
    recording.finish(recordingOp, 'accepted')
  } catch (error) {
    recording.rejected(recordingOp, error)
    errorMessage.value = displayError(error, '结算失败')
  } finally {
    loading.value = false
  }
}

async function abandon(): Promise<void> {
  loading.value = true
  const recordingOp = recording.begin('training.abandon')
  try {
    // RF-05：接用服务端放弃响应（结束态＝揭晓真实信息；随机会话录像的终末检查点据此携带真实标的）
    const result = await abandonTraining(training.value.id)
    // P0：响应是完整快照，必须整体替换——旧写法只取 training 合并进仍在平移空间的旧快照，
    // 终末检查点因此带上「真实日 + 平移日成交」，导出才报「成交事实晚于当前检查点」。
    applySnapshot(result)
    // 结束后随机平移停用：重取真实空间 bars，同时修掉「已结束后图表还停在平移日期」的残留。
    // 检查点必须落在重载之后，否则成交/行情两套日历的混合快照仍会被写进录像。
    await load()
    recording.finish(recordingOp, 'accepted')
    await recording.flush()
  } catch (error) {
    recording.rejected(recordingOp, error)
    errorMessage.value = displayError(error, '操作失败')
  } finally {
    loading.value = false
  }
}

function requestEnd(action: 'settle' | 'abandon'): void {
  if (loading.value || preparingRecording.value || training.value.status !== 'running') return
  keepRecording.value = true
  endError.value = ''
  endAction.value = action
}
/**
 * DATA-ARCH-01：训练结束且保留录像时自动归档到数据目录 recordings/。
 * 命名＝<股票名>-<训练模式>-<训练周期>-<起始日>-收益段.trainer-session.json.gz（真实标的与
 * 终态取自结算/放弃响应快照；随机维度取自录像内运行中元信息——结束态不再下发）。
 * Electron 经桌面 IPC 写文件；纯浏览器环境降级为控制台提示。任何失败只提示不抛出，
 * 绝不阻塞结算/退出流程（录像本体仍在 IndexedDB，可手动导出）。
 */
async function archiveFinishedRecording(): Promise<void> {
  const file = recording.retainedRecording()
  if (!file) return
  try {
    const training = snapshot.value.training
    const settled = training.status === 'settled'
    const returnPct = settled && training.initialCash > 0
      ? (snapshot.value.account.equity - training.initialCash) / training.initialCash * 100
      : null
    const fileName = buildArchiveFileName(describeRecordingForArchive(file, { training, settled, returnPct }))
    const blob = await writeRecordingFile(file, true)
    const result = await archiveRecordingFile(fileName, new Uint8Array(await blob.arrayBuffer()))
    if (result.ok) {
      message.value = `录像已自动归档：${result.path}`
      console.info(`[录像归档] ${result.path}`)
    } else if (!result.degraded) {
      message.value = `录像未归档：${result.error}（录像已保留，可从结算面板导出）`
    }
  } catch (error) {
    console.warn('[录像归档] 归档失败，不影响已保存的录像：', error)
    message.value = `录像归档失败：${displayError(error, '未知错误')}（录像已保留，可从结算面板导出）`
  }
}
/**
 * 结束时定案录像（P0-2）：失败只记非阻断提示。
 * 结束流程的硬条件只有「服务端已结束」；录像保存/归档失败不得把整页锁死——那正是用户
 * 遇到「训练已结束却点不动任何东西」的成因。归档保持 best-effort，任何异常都不挡离开。
 */
async function finalizeRecordingQuietly(archive: boolean): Promise<void> {
  try {
    await recording.finishSession(keepRecording.value)
  } catch (error) {
    const reason = displayError(error, '未知错误')
    leaveSaveWarning.value = [leaveSaveWarning.value, `录像未保存：${reason}`].filter(Boolean).join('；')
    return
  }
  if (!archive) return
  try { await archiveFinishedRecording() }
  catch (error) { console.warn('[录像归档] 归档失败，不影响已保存的录像：', error) }
}
/**
 * 服务端可能已经结束而响应丢失（例如上次放弃已落库、这次重试收到 409「训练已结束」）：
 * 以服务端真实状态收尾，不把用户永远留在「训练进行中」的旧快照上。
 */
async function adoptServerEndedTraining(): Promise<boolean> {
  try {
    const fresh = await fetchTrainingSnapshot(training.value.id)
    if (fresh.training.status === 'running') return false
    applySnapshot(fresh)
    if (fresh.training.status === 'settled') {
      settledView.value = fresh
      setTrainingUrl()
    }
    await load()
    return true
  } catch { return false }
}
// 结束框打开后，视窗捕获可能再次启动录像初始化。一次确认只提交一次；
// 等待有上限，超时只交代本地阻塞原因，不去查询服务端冒充已提交的结束请求。
const endWaitReason = computed(() => preparingRecording.value ? '录像仍在准备' : loading.value ? '训练数据正在加载' : '')
const waitingToEnd = ref(false)
const END_READY_WAIT_MS = 5_000
let cancelEndWait: (() => void) | null = null
onUnmounted(() => cancelEndWait?.())
function waitForEndReady(): Promise<boolean> {
  waitingToEnd.value = true
  return new Promise(resolve => {
    const finish = (ready: boolean) => {
      stop()
      clearTimeout(timer)
      cancelEndWait = null
      waitingToEnd.value = false
      resolve(ready)
    }
    const stop = watch(endWaitReason, reason => { if (!reason) finish(true) })
    const timer = setTimeout(() => finish(false), END_READY_WAIT_MS)
    cancelEndWait = () => finish(false)
  })
}
async function confirmEnd(): Promise<void> {
  if (!endAction.value || finishingSession.value) return
  finishingSession.value = true
  endError.value = ''
  leaveSaveWarning.value = ''
  const action = endAction.value
  try {
    // 画线保存失败不再阻断结束：状态行保留「保存失败／重试保存」，提示随离开带回首页。
    if (!await flushDrawings()) leaveSaveWarning.value = drawingSaveError.value || '画线尚未保存成功'
    if (training.value.status === 'running' && endWaitReason.value) {
      const ready = await waitForEndReady()
      if (!ready || endWaitReason.value) {
        endError.value = `${endWaitReason.value || '结束请求未提交'}，请稍后重试`
        return
      }
    }
    if (training.value.status === 'running') {
      if (action === 'settle') await settle()
      else await abandon()
    }
    if (training.value.status === 'running' && !await adoptServerEndedTraining()) {
      // 只有「服务端仍说训练进行中」才必须留在对话框里；这时重试才有意义。
      endError.value = errorMessage.value || '训练尚未结束，请重试'
      return
    }
    await finalizeRecordingQuietly(keepRecording.value)
    endAction.value = null
    if (action === 'abandon' && training.value.status === 'abandoned') emit('ended', leaveSaveWarning.value)
  } finally { finishingSession.value = false }
}
function stayAfterSettlement(): void {
  if (!settledView.value) return
  emit('stay-settled', settledView.value)
  settledView.value = null
}
async function backToLauncher(): Promise<void> {
  if (finishingSession.value) return
  finishingSession.value = true
  endError.value = ''
  leaveSaveWarning.value = ''
  try {
    if (!await flushDrawings()) leaveSaveWarning.value = drawingSaveError.value || '画线尚未保存成功'
    // 已定案的会话（查看历史/已结束训练的复用视图）不再重复归档；只有本场真实结束才归档
    await finalizeRecordingQuietly(keepRecording.value && !recording.finalized.value)
    emit('ended', leaveSaveWarning.value)
  } finally { finishingSession.value = false }
}
/** 结算面板「查看历史成绩单」出口：先按同口径定案本场录制并归档，再进入历史视图 */
async function finishSessionAndOpenHistory(): Promise<void> {
  if (finishingSession.value) return
  finishingSession.value = true
  endError.value = ''
  leaveSaveWarning.value = ''
  try {
    if (!await flushDrawings()) leaveSaveWarning.value = drawingSaveError.value || '画线尚未保存成功'
    await finalizeRecordingQuietly(keepRecording.value && !recording.finalized.value)
    emit('open-history')
  } finally { finishingSession.value = false }
}

async function placeOrder(): Promise<void> {
  if (weekBusy.value || chartOutOfSync.value) return
  if (!training.value.ordersEnabled || loading.value || orderTrigger.value === null) return
  if (snapshotBlocked.value) {
    orderError.value = '创建时的历史行情快照不可用，已阻断条件单；可提前结算或放弃训练'
    return
  }
  loading.value = true; orderError.value = ''
  // 仓位控件与普通下单共享：显式股数优先；否则按比例折算——买入按触发价折算总权益，
  // 卖出按可卖持仓折算（折算不足一手时按一手下限提交，由服务端校验兜底拒绝）
  const weightPct = Math.min(100, Math.max(1, customWeight.value ?? weight.value))
  const shares = customShares.value ?? (orderSide.value === 'buy'
    ? Math.max(100, Math.floor((account.value.equity * weightPct / 100) / orderTrigger.value / 100) * 100)
    : Math.max(100, Math.floor((account.value.availableShares * weightPct / 100) / 100) * 100))
  // RF-02：挂单是用户业务动作，params 记录提交关键信息（方向/类型/触发价/数量/理由），口径同 training.trade
  const recordingOp = recording.begin('training.order.create', {
    side: orderSide.value, orderType: orderType.value, triggerPrice: orderTrigger.value, shares,
    ...(orderReason.value ? { reason: orderReason.value } : {}),
  })
  try {
    const result = await placeTrainingOrder(training.value.id, { side: orderSide.value, order_type: orderType.value, trigger_price: orderTrigger.value, shares, reason: orderReason.value || undefined })
    snapshot.value = result.snapshot
    recording.finish(recordingOp, 'accepted', { order: orderRecordingView(result.order) })
    orderTrigger.value = null
    orderReason.value = ''
    customShares.value = null
    customWeight.value = null
  } catch (error) {
    recording.rejected(recordingOp, error)
    orderError.value = displayError(error, '挂单失败')
  }
  finally { loading.value = false }
}

async function cancelOrder(orderId: number): Promise<void> {
  if (weekBusy.value || chartOutOfSync.value) return
  if (loading.value) return
  loading.value = true; orderError.value = ''
  const recordingOp = recording.begin('training.order.cancel', { orderId })
  try {
    const result = await cancelTrainingOrder(training.value.id, orderId)
    snapshot.value = result.snapshot
    recording.finish(recordingOp, 'accepted', { order: orderRecordingView(result.order) })
  } catch (error) {
    recording.rejected(recordingOp, error)
    orderError.value = displayError(error, '撤单失败')
  }
  finally { loading.value = false }
}

/** 条件单事件 result.order 摘要：回放标签与核对所需的最小 OrderView 子集（含有效期） */
function orderRecordingView(order: OrderView): Pick<OrderView, 'id' | 'side' | 'orderType' | 'triggerPrice' | 'shares' | 'expiresDate'> {
  return { id: order.id, side: order.side, orderType: order.orderType, triggerPrice: order.triggerPrice, shares: order.shares, expiresDate: order.expiresDate }
}
async function retrain(): Promise<void> {
  if (finishingSession.value || retrainConfirming.value || !settledView.value) return
  retrainConfirming.value = true
  try {
    if (!await confirmAction({ title: '重新训练', message: '重新训练将删除本轮成绩、交易和画线记录，是否继续？', confirmLabel: '重新训练', tone: 'danger' })) return
    if (!settledView.value) return
    finishingSession.value = true
    endError.value = ''
    try {
      if (!await flushDrawings()) throw new Error(drawingSaveError.value || '请先重试保存画线')
      await recording.finishSession(false)
      const result = await retrainTraining(settledView.value.training.id)
      const url = new URL(location.href)
      url.searchParams.set('training', String(result.training.id))
      history.replaceState(null, '', url)
      emit('retrained', result)
    } catch (error) { endError.value = displayError(error, '重新训练失败，原记录仍保留') }
    finally { finishingSession.value = false }
  } finally {
    retrainConfirming.value = false
  }
}
/**
 * 离开训练页前的保存契约（P0-2）：只拦「正在写」的瞬时状态——加载中、录像准备中、
 * 画线取点中、文字面板打开。画线/录像的历史保存失败不再一票否决离开：那会把返回首页、
 * 侧栏排行/历史/录像一起锁死（保存一次失败就再也走不掉）。失败只记入 leaveSaveWarning，
 * 由调用方决定是否提示；页面本身的重试入口照旧保留。
 */
async function prepareForLibrary(): Promise<boolean> {
  if (loading.value || preparingRecording.value || drawTool.value || textPanelOpen.value) return false
  leaveSaveWarning.value = ''
  const failures: string[] = []
  if (!await flushDrawings()) failures.push(drawingSaveError.value || '画线尚未保存成功')
  await recording.flush()
  for (const reason of [recording.error.value, recording.status.value.error]) {
    if (reason) failures.push(`录像保存失败：${reason}`)
  }
  leaveSaveWarning.value = failures.join('；')
  return true
}
// Bind the workbench to the installed (not merely selected) period and disclosed prefix.
const formulaPreviewContext = computed<FormulaPreviewContext | null>(() => {
  const loaded = formulaBars.value, info = training.value
  if (loading.value || !loaded?.bars.length || loaded.date !== info.currentDate || loaded.phase !== info.currentPhase ||
      loaded.blindStep !== info.blindStep || (info.currentDate === null && !(info.blind && info.status === 'running' && info.blindStep))) return null
  const meta=info.snapshot
  const hasFrozenHistory=meta?.creationVerification==='snapshot' && meta.state==='ok' && !!meta.id && !!meta.contentSha256
  return { trainingId: info.id, timeframe: loaded.timeframe, bars: loaded.bars, hasFrozenHistory, hideDates: info.random?.hideTime === true || (info.blind && info.currentDate === null),
    observation: { ...formulaDisclosureOf(info), count: loaded.bars.length,
      firstDate: loaded.bars[0].date, lastDate: loaded.bars[loaded.bars.length - 1].date } }
})
/** 供 App 退出流程读取最近一次离开保存的降级提示（P0-2/P0-3） */
function saveWarning(): string { return leaveSaveWarning.value }
defineExpose({ prepareForLibrary, formulaPreviewContext, saveWarning, companionSample })
function setTrainingUrl(): void {
  const url = new URL(location.href)
  url.searchParams.set('training', String(drawingTrainingId))
  history.replaceState(null, '', url)
}

function isShortcut(action: ShortcutAction, event: KeyboardEvent, allowRepeat = false): boolean {
  const repeatable = allowRepeat || action === 'advance' || action === 'zoomIn' || action === 'zoomOut' || action === 'crosshairLeft' || action === 'crosshairRight' || action === 'panLeft' || action === 'panRight'
  if (matchesActionShortcut(action, event, keyboardShortcuts.value, pressedShortcutKeys, repeatable)) return true
  // 保留旧版本的 Ctrl+Shift+Z 重做入口；用户替换默认 Ctrl+Y 后即由自定义映射完全接管。
  return action === 'redo' && keyboardShortcuts.value.redo.some(binding => shortcutId(binding) === 'Control+KeyY') &&
    event.code === 'KeyZ' && event.ctrlKey && event.shiftKey && !event.isComposing
}

function onTrainingControlSpace(event: KeyboardEvent): void {
  // A focused button must not run its native click as well as a user mapping.
  onKeydown(event)
  event.stopPropagation()
  event.preventDefault()
}

function onKeydown(event: KeyboardEvent): void {
  if (weekBusy.value) {
    if (event.key === 'Escape') { event.preventDefault(); cancelWeek() }
    return
  }
  // 弹层打开或已处理本次按键时，不能触发训练买卖、推进或画线。
  if ((event.target as HTMLElement)?.closest?.('[data-onboarding-card]')) return
  if (event.defaultPrevented || trainingSettingsOpen.value || formulaStudioOpen.value) return
  if (event.code) pressedShortcutKeys.add(event.code)
  if (preparingRecording.value || endAction.value || settledView.value || finishingSession.value || revealDialogOpen.value) return
  if (customizingTools.value) {
    if (event.key === 'Escape') { event.preventDefault(); toggleToolCustomization() }
    if (['advance', 'buy', 'sell', 'zoomIn', 'zoomOut', 'crosshairLeft', 'crosshairRight', 'panLeft', 'panRight', 'deleteDrawing', 'resetView'].some(action => isShortcut(action as ShortcutAction, event))) event.preventDefault()
    return
  }
  if (isTyping(event) || textPanelOpen.value) return
  const direction = isShortcut('timeframeNext', event) ? 1 : isShortcut('timeframePrev', event) ? -1 : 0
  if (direction && !drawTool.value) {
    event.preventDefault()
    if (!advancing.value) tf.value = nextTimeframe(tf.value, direction)
    return
  }
  if (isShortcut('undo', event) || isShortcut('redo', event)) {
    if (drawTool.value) { event.preventDefault(); return }
    event.preventDefault(); if (isShortcut('redo', event)) chartRef.value?.redoDrawing(); else chartRef.value?.undoDrawing(); return
  }
  if (multiSelectMode.value && event.key === 'Escape') { event.preventDefault(); multiSelectMode.value = false; chartRef.value?.clearMultiSelection(); return }
  if (drawTool.value) {
    if (event.key === 'Escape') { event.preventDefault(); drawTool.value = null; return }
    if (isShortcut('advance', event) || isShortcut('buy', event) || isShortcut('sell', event)) { event.preventDefault(); return }
  }
  if (isShortcut('advanceWeek', event)) { event.preventDefault(); void advanceWeek(); return }
  if (isShortcut('advance', event)) { event.preventDefault(); void advance(); return }
  if (isShortcut('deleteDrawing', event)) { event.preventDefault(); chartRef.value?.deleteSelected(); return }
  if (isShortcut('buy', event)) { event.preventDefault(); void trade('buy'); return }
  if (isShortcut('sell', event)) { event.preventDefault(); void trade('sell'); return }
  if (isShortcut('zoomIn', event)) { event.preventDefault(); chartRef.value?.zoomBy(1 / 1.3); return }
  if (isShortcut('zoomOut', event)) { event.preventDefault(); chartRef.value?.zoomBy(1.3); return }
  if (isShortcut('panLeft', event)) { event.preventDefault(); chartRef.value?.panBy(-1); return }
  if (isShortcut('panRight', event)) { event.preventDefault(); chartRef.value?.panBy(1); return }
  if (isShortcut('crosshairLeft', event)) { event.preventDefault(); chartRef.value?.moveCrosshair(-1); return }
  if (isShortcut('crosshairRight', event)) { event.preventDefault(); chartRef.value?.moveCrosshair(1); return }
  if (isShortcut('resetView', event)) { event.preventDefault(); chartRef.value?.resetView() }
}

window.addEventListener('keydown', onKeydown)
function onKeyup(event: KeyboardEvent): void { if (event.code) pressedShortcutKeys.delete(event.code) }
function onWindowBlur(): void { pressedShortcutKeys.clear(); cancelWeek() }
function onShortcutPreferencesChanged(): void { keyboardShortcuts.value = loadKeyboardShortcuts(localStorage) }
window.addEventListener('keyup', onKeyup)
window.addEventListener('blur', onWindowBlur)
window.addEventListener(KEYBOARD_SHORTCUTS_CHANGED_EVENT, onShortcutPreferencesChanged)
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('keyup', onKeyup)
  window.removeEventListener('blur', onWindowBlur)
  window.removeEventListener(KEYBOARD_SHORTCUTS_CHANGED_EVENT, onShortcutPreferencesChanged)
})
const executionPriceLabel = computed(() => headerTraining.value.clockMode === 'open_close' && headerTraining.value.currentPhase === 'open' ? '按当日开盘价成交' : '按当日收盘价成交')
// 统一下单面板的条件单列表：挂单全部列出（多挂单支持），已终结单只保留最近 6 条供回看
const pendingOrders = computed(() => displaySnapshot.value.orders.filter(order => order.status === 'pending'))
const recentFinishedOrders = computed(() => displaySnapshot.value.orders.filter(order => order.status !== 'pending').slice(-6).reverse())
const orderStatusLabel: Record<OrderView['status'], string> = { pending: '待触发', filled: '已成交', cancelled: '已撤单', expired: '已过期', rejected: '已拒绝' }
function orderTitle(order: OrderView): string {
  return `${order.side === 'buy' ? '买入' : '卖出'} ${order.orderType === 'limit' ? '限价' : '止损'}`
}
function orderDirectionLabel(order: OrderView): string {
  return orderTriggerDirection(order) === 'up' ? '上触' : '下触'
}
// 触发方向实时提示（V1.2.5 语义：到价才触发，方向按触发价与当前阶段价的相对位置推断）——
// 挂单前就告诉用户这笔单在等哪个方向，避免"还没到价就成交"的意外
const phasePriceNow = computed<number | null>(() => headerTraining.value.currentPhase === 'open' ? headerTraining.value.currentOpen : headerTraining.value.currentClose)
const orderTriggerHint = computed(() => {
  if (orderTrigger.value === null || !Number.isFinite(orderTrigger.value) || phasePriceNow.value === null || phasePriceNow.value === undefined) return ''
  const up = orderTrigger.value > phasePriceNow.value
  const fillStyle = orderType.value === 'limit' ? '限价按触发价成交' : '止损按当日收盘价成交'
  return `到价触发：等待价格${up ? '上触' : '下触'} ${orderTrigger.value.toFixed(2)}（当前 ${phasePriceNow.value.toFixed(2)}），${fillStyle}`
})

// ===== 日线数据小更新按钮（紧凑操作栏，固定尺寸不挤图表） =====
// 更新结果通过全局状态轻提示：终态到达后按钮短暂变绿"✓"（或红"!"），不弹模态
const miniFlash = ref<'ok' | 'fail' | null>(null)
const miniFeedbackVisible = ref(true)
let miniFlashTimer: ReturnType<typeof setTimeout> | undefined
watch(dataOutcomeSeq, () => {
  const outcome = dataRefreshOutcome.value
  miniFlash.value = outcome === 'updated' || outcome === 'unchanged' ? 'ok' : outcome === 'failed' ? 'fail' : null
  clearTimeout(miniFlashTimer)
  if (miniFlash.value) miniFlashTimer = setTimeout(() => { miniFlash.value = null }, 2600)
})
onUnmounted(() => clearTimeout(miniFlashTimer))
const miniLabel = computed(() => {
  if (dataUpdating.value) return '更新中'
  if (dataRefreshError.value) return '!'
  if (miniFlash.value === 'ok') return '✓'
  if (miniFlash.value === 'fail') return '!'
  return '更新'
})
const miniTitle = computed(() => {
  if (dataUpdating.value) return '日线数据更新中'
  if (dataRefreshError.value) return `${dataRefreshError.value}，点击重试`
  if (dataRefreshMessage.value) return dataRefreshMessage.value
  if (dataStatus.value?.freshness?.state === 'stale') return `日线数据待更新（截止 ${dataStatus.value.sourceMaxDate ?? '未知'}），请先在通达信完成盘后数据下载，再重新读取`
  if (dataStatus.value?.freshness?.state === 'unknown') return '最新交易日待确认，点击重新读取本地日线'
  return '重新读取本地日线（不联网）'
})
const miniFeedback = computed(() => !miniFeedbackVisible.value ? '' : dataUpdating.value ? '正在重新读取本地日线…' : dataRefreshError.value || dataRefreshMessage.value)
// 扫描结果保留在按钮提示里；推进、成交或工具动作产生新状态时，状态栏归还给训练。
watch(statusText, () => { miniFeedbackVisible.value = false })
watch([dataUpdating, dataOutcomeSeq, dataRefreshError], () => { miniFeedbackVisible.value = true })
function onMiniRefresh(): void {
  miniFeedbackVisible.value = true
  void refreshDataNow()
}

watch(tf, (value, previous) => {
  const op = recording.begin('chart.timeframe', { from: previous, to: value })
  // Chart data will be captured only after the matching load finishes.
  loading.value = true
  recording.finish(op, 'accepted')
  void load()
})

void load()
</script>

<template>
  <div class="training-shell">
    <header class="training-topbar" :inert="preparingRecording" @keydown.space.stop>
      <div class="training-context">
        <div class="title-row">
          <div
            class="workspace-title" :class="{ 'masked-title': maskedStock }"
            :title="training.blind ? `盲训 · ${tierLabel}` : maskedStock ? hiddenTitle : revealInfo ? `${revealInfo.name ?? ''} · ${revealInfo.code ?? ''}` : `${training.name ?? ''} · ${training.code ?? ''}`"
          >{{ training.blind ? `盲训 · ${tierLabel}` : maskedStock ? '****** · ******' : revealInfo ? `${revealInfo.name ?? ''} · ${revealInfo.code ?? ''}` : `${training.name ?? ''} · ${training.code ?? ''}` }}</div>
          <span v-if="training.random" class="random-mode-badge" :title="`随机模式 · ${randomDimensionLabel}`">随机模式</span>
          <span v-if="training.limitUpStart" class="random-mode-badge" title="涨停起点：涨停日收盘开始，训练周期按创建时选择">涨停起点</span>
          <button
            v-if="training.random"
            class="ghost-button compact-icon-button reveal-toggle"
            :title="revealInfo !== null ? '恢复 * 遮蔽' : '显示被隐藏的信息（需确认）'"
            :aria-label="revealInfo !== null ? '恢复星号遮蔽' : '显示被隐藏的信息'"
            @click="onRevealToggle"
          ><EyeOff v-if="revealInfo === null" :size="14" /><Eye v-else :size="14" /></button>
        </div>
        <div class="training-current-date">
          <template v-if="revealInfo !== null">当前 <strong>{{ revealInfo.currentDate ?? revealInfo.startDate }}</strong></template>
          <template v-else-if="maskedTime">剩余未推进 <strong>{{ headerTraining.random?.remainingBars ?? '--' }}</strong> 根 K 线</template>
          <template v-else>当前 <strong>{{ headerTraining.currentDate }}</strong></template>
          <span v-if="headerTraining.clockMode === 'open_close'" class="phase-tag" :class="{ opening: headerTraining.currentPhase === 'open' }">{{ headerTraining.currentPhase === 'open' ? '开盘阶段' : '收盘阶段' }}</span>
        </div>
        <div class="timeframe-tabs" role="tablist" aria-label="K线周期" @keydown.space="mainHidden && onTrainingControlSpace($event)">
          <button v-for="item in (['1D', '1W', '1M'] as Timeframe[])" :key="item" role="tab" :disabled="advancing || weekBusy" :aria-selected="tf === item" :class="{ selected: tf === item }" @click="tf = item">{{ item === '1D' ? '日K' : item === '1W' ? '周K' : '月K' }}</button>
        </div>
        <!-- CHART-INVERT-01 多空反转：纯视图开关，默认关不持久化；副图窗格由主图/副图左上角切换器管理。 -->
        <div class="indicator-toggles" role="group" aria-label="图表视图开关">
          <button type="button" class="indicator-toggle main-toggle" :class="{ off: mainHidden }"
            :disabled="!!drawTool || !hasSubcharts"
            :title="drawTool ? '请先结束画线' : !hasSubcharts ? '先添加副图，再隐藏主图' : mainHidden ? '恢复主图 K 线和标记' : '隐藏主图，只看副图'"
            @click="mainHidden = !mainHidden">{{ mainHidden ? '恢复主图' : '隐藏主图' }}</button>
          <button
            class="indicator-toggle"
            :class="{ off: !priceMirror }"
            :aria-pressed="priceMirror ? 'true' : 'false'"
            :title="priceMirror ? '多空反转视角：K 线以首根收盘价为轴上下翻转（坐标为镜像值）。多头分析之镜，不是做空信号。点击恢复真实价格' : '多空反转：以首根收盘价为轴镜像翻转全部 K 线（空头视角检验，指标按镜像序列重算）。纯视图，不影响交易与录像'"
            @click="priceMirror = !priceMirror"
          >多空反转</button>
        </div>
        <!-- M6-07：数字滚动动效入口已移入设置面板「动画效果」分栏（顶栏胶囊按钮移除，用户 2026-10-05 拍板） -->
        <details class="training-details" @keydown.esc.prevent.stop="($event.currentTarget as HTMLDetailsElement).open = false">
          <summary title="训练详情" aria-label="训练详情"><Info :size="15" /></summary>
          <div class="training-meta">
            <span>{{ training.adjustMode === 'forward' ? '前复权' : '不复权' }}（已锁定）</span>
            <span v-if="rulesSummary">{{ rulesSummary }}</span>
            <span v-if="training.rules?.origin === 'legacy-migration'">旧训练按升级时设置继续，历史设置未记录</span>
            <span>起始 {{ revealInfo !== null ? revealInfo.startDate : maskedTime ? '******' : training.startDate }}</span>
            <span>当前 <strong>{{ revealInfo !== null ? (revealInfo.currentDate ?? revealInfo.startDate) : maskedTime ? '******' : headerTraining.currentDate }}</strong></span>
            <span>计划结束 {{ revealInfo !== null ? revealInfo.plannedEnd : maskedTime ? '******' : training.plannedEnd }}</span>
            <span>时长 {{ tierLabel }}</span>
            <span v-if="legacyDrawingNotice" class="legacy-drawing-notice">{{ legacyDrawingNotice }}</span>
          </div>
        </details>
      </div>
      <div class="training-actions">
        <button class="ghost-button draw-toolbar-toggle" data-tour="training-draw" :class="{ active: toolbarVisible }" :aria-pressed="toolbarVisible" title="显示/隐藏划线工具（可拖拽悬浮面板）" @click="toggleToolbar"><Pencil :size="14" />划线</button>
        <button class="ghost-button data-refresh-btn" :class="{ 'is-updating': dataUpdating, attention: dataStatus?.freshness?.state === 'stale' && !dataUpdating, 'flash-ok': miniFlash === 'ok', 'flash-fail': miniFlash === 'fail' || !!dataRefreshError }" :disabled="dataUpdating" :title="miniTitle" :aria-label="`日线数据更新：${miniTitle}`" @click="onMiniRefresh">{{ miniLabel }}</button>
        <button class="ghost-button compact-icon-button" title="刷新图表" aria-label="刷新图表" :disabled="loading" @click="load"><RefreshCw :size="14" /></button>
        <button class="ghost-button compact-icon-button" title="回到最新K线" aria-label="回到最新K线" :disabled="loading" @click="chartRef?.resetView()"><SkipForward :size="14" /></button>
        <button class="advance-button" data-tour="training-advance" :disabled="loading || legacyRawLocked || snapshotBlocked || chartOutOfSync || training.status !== 'running'" :title="phaseHint || '推进下一日（空格）'" @click="advance"><StepForward :size="14" />推进下一日</button>
        <button class="ghost-button week-forward" :disabled="!weekBusy && weekDisabled"
          :title="weekBusy ? '停止后续推进（Esc）' : weekTitle" @click="advanceWeek"
          @keydown.space="onTrainingControlSpace">{{ weekBusy ? '停止推进' : '推进一周' }}</button>
        <template v-if="training.status === 'running'">
          <button class="ghost-button" data-tour="training-end" :disabled="loading || preparingRecording || legacyRawLocked" @click="requestEnd('settle')">提前结算</button>
          <button class="ghost-button danger" :disabled="loading || preparingRecording" @click="requestEnd('abandon')">放弃训练</button>
        </template>
        <button v-else class="ghost-button" @click="backToLauncher">返回首页</button>
      </div>
    </header>


    <div v-if="legacyRawLocked" class="legacy-raw-banner" role="alert">
      旧版不复权训练缺少完整权息记录，请保留记录后新建训练。本训练已只读：不能交易、推进或结算，可查看、导出录像或放弃。
    </div>
    <div v-if="snapshotNotice" class="legacy-raw-banner snapshot-banner" :class="{ 'snapshot-blocked': snapshotBlocked }" role="alert">
      {{ snapshotNotice }}
    </div>

    <section class="status-strip" aria-live="polite">
      <span v-if="miniFeedback && !errorMessage" class="status-message mini-update-feedback" :class="{ 'error-text': !!dataRefreshError }" :title="miniFeedback" :role="dataRefreshError ? 'alert' : 'status'">{{ miniFeedback }}</span>
      <span v-else class="status-message" :title="errorMessage || statusText" :class="{ 'error-text': errorMessage }">{{ errorMessage || statusText }}</span>
      <span id="chart-quote-slot" class="status-quote-slot"></span>
      <template v-if="!miniFeedback">
        <OnboardingTaskHint v-if="onboardingHintVisible && onboardingStep" :step="onboardingStep" :motion="tourMotion" :blocked="onboardingDrawingBlocked" :auto-open="guideAdvance && !loading && !preparingRecording && !snapshotBlocked && !legacyRawLocked && bars.length > 0" @skip="skipOnboardingTraining" />
        <span v-else-if="phaseHint" class="shortcut-hint phase-guide">{{ phaseHint }}</span>
        <span v-else class="shortcut-hint" title="空格：推进下一日；[ / ]：日周月周期；Home：回到最新；↑ / ↓：缩放；Shift+← / →：平移视图；Del：删除选中画线；B / S：买入卖出；Ctrl+Z / Ctrl+Y：撤销重做。输入、弹窗和画线取点期间部分快捷键暂停。">空格 下一日 · [ ] 周期 · Home 最新 · ↑↓ 缩放 · Shift←→ 平移 · Del 删线</span>
      </template>
      <span v-if="loading || preparingRecording" class="loading-dot">处理中</span>
      <span v-if="chartViewport.visibleDate" class="viewport-date chart-date-status">{{ displayedTimeframe === '1D' ? '可见至' : displayedTimeframe === '1W' ? '右端周K' : '右端月K' }} {{ viewportDateText(chartViewport.visibleDate) }}</span>
      <span v-if="chartViewport.latestDate && chartViewport.latestDate !== chartViewport.visibleDate" class="viewport-date latest-date">{{ displayedTimeframe === '1D' ? '末根' : displayedTimeframe === '1W' ? '最新周K' : '最新月K' }} {{ viewportDateText(chartViewport.latestDate) }}</span>
      <span class="view-count" title="当前同屏K线根数 / 同屏上限">{{ visibleCount }} / {{ MAX_VISIBLE_BARS }} 根</span>
    </section>



    <section class="training-grid" :inert="preparingRecording || weekBusy || chartOutOfSync">
      <div class="chart-panel" :class="{ 'with-tool-rail': toolbarVisible }">
        <p v-if="formulaStatusText" class="formula-chart-status" role="status">{{ formulaStatusText }}</p>
        <KlineChart
          ref="chartRef" :bars="bars" :trades="displaySnapshot.trades" :orders="displaySnapshot.orders"
          :symbol-code="training.code" :symbol-name="training.name"
          :week-closes="showAdvanceTicket ? barWeekCloses : undefined" :label-only="training.blind || !!training.random?.hideTime"
          :advance-date="showAdvanceTicket ? barAdvanceDate : null" :advance-phase="showAdvanceTicket ? barAdvancePhase : null" :clock-mode="training.clockMode"
          :cost-price="account.costPrice" :chart-cost-price="chartCostPrice"
          :opening-phase="headerTraining.currentPhase === 'open'"
          :current-price="phasePriceNow"
          :previous-close="previousClose"
          :drawing-price-basis="drawingPriceBasis"
          :timeframe="displayedTimeframe" :has-more-bars="hasMoreBars" :fetch-earlier="fetchEarlier"
          :draw-tool="drawTool" :multi-select="multiSelectMode"
          :magnet="magnet" :saved-drawings="initialDrawings" :all-drawings="allDrawings" :training-id="training.id"
          :hide-dates="axisDateHidden" :date-shift-days="axisDateShiftDays"
          :price-mirror="priceMirror"
          :main-hidden="mainHidden" @subcharts-change="onSubchartsChange"
          :formula-lines="formulaLines" :pane-selection="chartPaneSelection"
          :ruler-request="rulerRequest"
          @bars-extended="onFormulaBarsExtended"
          @chart-capture="recording.capture" @operation="recording.operation" @capture-error="recording.fail"
          @visible-count="visibleCount = $event"
          @viewport-dates="chartViewport = $event"
          @tool-change="drawTool = $event"
          @drawings-change="onDrawingsChange" @history-change="historyState = $event" @panel-change="textPanelOpen = $event"
          @ruler-change="rulerActive = $event"
          @pan-change="chartPanning = $event"
        />
      </div>

      <aside class="trade-panel">
        <Teleport to="#training-recording-controls">
        <div class="recording-strip" @keydown.space.stop>
          <label><input type="checkbox" aria-label="记录操作" :checked="recording.enabled.value" :disabled="loading || !recording.ready.value || recording.finalized.value" @change="recording.toggle" />记录操作</label>
          <span role="status" :class="{ 'error-text': recording.label.value === '记录失败' }">{{ recording.label.value }} · {{ recording.businessEventCount.value }} 次操作</span>
          <button class="ghost-button" :disabled="loading || !recording.ready.value || (recording.finalized.value && !recording.hasRetainedFile.value)" @click="recording.exportFile">导出录制</button>
          <span v-if="recording.notice.value || recording.error.value || recording.status.value.error" class="recording-feedback" :class="{ 'error-text': recording.error.value || recording.status.value.error }" role="alert">{{ recording.error.value || recording.status.value.error || recording.notice.value }}</span>
          <button v-if="recording.label.value === '记录失败'" class="ghost-button" @click="recording.retry">重试录制保存</button>
        </div>
        </Teleport>
        <div class="console-scroll">
        <div class="panel-heading"><span>训练账户</span><span class="live-mark">● {{ training.status === 'running' ? '进行中' : '已结束' }}</span></div>
        <div class="equity-block">
          <span>账户权益</span>
          <!-- M6-05 Odometer：.odo-text 恒为账面终值（断言读取口径）；.odo-roll 是动画视觉层 -->
          <strong class="odo-host" :class="{ rolling: equityRoll !== null }"><span class="odo-wrap"><span class="odo-text">{{ formatEquity(account.equity) }}</span><span v-if="equityRoll" class="odo-roll" aria-hidden="true"><template v-for="(col, i) in equityRoll" :key="i"><span v-if="col.digit === null" class="odo-char">{{ col.char }}</span><span v-else class="odo-digit"><span class="odo-strip" :style="{ transform: `translateY(${-col.digit}lh)` }"><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span></span></template></span></span></strong>
          <em class="odo-host" :class="[returnPct >= 0 ? 'up' : 'down', { rolling: returnRoll !== null }]"><span class="odo-wrap"><span class="odo-text">{{ formatReturnPct(returnPct) }}</span><span v-if="returnRoll" class="odo-roll" aria-hidden="true"><template v-for="(col, i) in returnRoll" :key="i"><span v-if="col.digit === null" class="odo-char">{{ col.char }}</span><span v-else class="odo-digit"><span class="odo-strip" :style="{ transform: `translateY(${-col.digit}lh)` }"><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span></span></template></span></span></em>
        </div>
        <div class="account-stats">
          <div><span>可用资金</span><strong>¥{{ account.cash.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) }}</strong></div>
          <div><span>持仓市值</span><strong>¥{{ account.marketValue.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) }}</strong></div>
          <div><span>持仓（可卖）</span><strong>{{ account.shares }}（{{ account.availableShares }}）</strong></div>
          <div><span>摊薄成本</span><strong>{{ account.costPrice ? account.costPrice.toFixed(2) : '--' }}</strong></div>
        </div>

        <div class="panel-divider"></div>
        <!-- 统一下单面板：普通下单/条件单标签页共享仓位控件（百分比＋按股数买卖） -->
        <div class="order-heading">
          <div class="order-tabs" role="tablist" aria-label="下单方式">
            <button role="tab" :aria-selected="orderTab === 'normal'" :class="{ selected: orderTab === 'normal' }" @click="orderTab = 'normal'">普通下单</button>
            <button v-if="training.ordersEnabled" role="tab" :aria-selected="orderTab === 'conditional'" :class="{ selected: orderTab === 'conditional' }" @click="orderTab = 'conditional'">条件单</button>
          </div>
          <small>{{ executionPriceLabel }}</small>
        </div>
        <div class="weight-grid">
          <button v-for="w in [10, 20, 25, 30, 50, 75, 100]" :key="w" :class="{ selected: weight === w && customWeight === null }" @click="weight = w; customWeight = null">{{ w }}%</button>
          <input v-model.number="customWeight" type="number" min="1" max="100" placeholder="自定义%" />
        </div>
        <div class="shares-row">
          <input v-model.number="customShares" type="number" min="1" step="100" placeholder="按股数买卖（选填）" aria-label="按股数买卖" />
          <small>留空则按左侧比例</small>
        </div>
        <template v-if="orderTab !== 'conditional' || !training.ordersEnabled">
          <div class="trade-actions" data-tour="training-trade">
            <button class="trade-action buy" :disabled="loading || preparingRecording || legacyRawLocked || snapshotBlocked || chartOutOfSync || training.status !== 'running'" @click="trade('buy')">买入</button>
            <button class="trade-action sell" :disabled="loading || preparingRecording || legacyRawLocked || snapshotBlocked || chartOutOfSync || training.status !== 'running'" @click="trade('sell')">卖出</button>
          </div>
        </template>
        <div v-else class="order-form">
          <div class="order-form-row">
            <select v-model="orderSide" aria-label="条件单方向"><option value="buy">买入</option><option value="sell">卖出</option></select>
            <select v-model="orderType" aria-label="条件单类型"><option value="limit">限价</option><option value="stop">止损</option></select>
          </div>
          <div class="order-form-row">
            <input v-model.number="orderTrigger" type="number" min="0.01" step="0.01" placeholder="触发价" aria-label="条件单触发价" />
          </div>
          <p v-if="orderTriggerHint" class="order-hint" role="status">{{ orderTriggerHint }}</p>
          <input v-model="orderReason" maxlength="500" placeholder="挂单理由（可选）" aria-label="挂单理由" />
          <button class="ghost-button order-submit" :disabled="loading || orderTrigger === null || legacyRawLocked || snapshotBlocked || chartOutOfSync || training.status !== 'running'" @click="placeOrder">提交条件单</button>
        </div>

        <div v-if="training.ordersEnabled" class="order-list">
          <div v-for="order in pendingOrders" :key="order.id" class="order-item">
            <span class="order-item-side" :class="order.side">{{ orderTitle(order) }}</span>
            <span class="order-item-detail">{{ orderDirectionLabel(order) }}触发 {{ order.triggerPrice.toFixed(2) }} · {{ order.shares }} 股</span>
            <button class="ghost-button order-cancel" :disabled="loading || chartOutOfSync" @click="cancelOrder(order.id)">撤单</button>
            <span v-if="order.reason" class="order-item-note" :title="order.reason">理由：{{ order.reason }}</span>
          </div>
          <p v-if="!pendingOrders.length && orderTab === 'conditional'" class="order-list-empty">暂无待触发条件单</p>
          <details v-if="recentFinishedOrders.length" class="order-history">
            <summary>最近条件单记录（{{ recentFinishedOrders.length }}）</summary>
            <div v-for="order in recentFinishedOrders" :key="order.id" class="order-item finished">
              <span class="order-item-status" :class="order.status">{{ orderStatusLabel[order.status] }}</span>
              <span class="order-item-detail">{{ orderTitle(order) }} · {{ orderDirectionLabel(order) }}触发 {{ order.triggerPrice.toFixed(2) }} · {{ order.shares }} 股</span>
              <span v-if="order.statusReason" class="order-item-note" :title="order.statusReason">{{ order.statusReason }}</span>
            </div>
          </details>
        </div>
        <p v-if="orderError" class="error-text" role="alert">{{ orderError }}</p>

        </div>
        <div v-if="toolbarMode === 'strip' && toolbarVisible" class="draw-toolbar-strip" :style="stripStyle" role="toolbar" aria-label="划线工具条（常用工具）">
          <span class="strip-drag-handle" :title="toolbarPinned ? '已固定，展开后可取消固定' : '拖动移动工具条'" aria-hidden="true" @pointerdown="onStripDragStart" @pointermove="onStripDragMove" @pointerup="onStripDragEnd" @pointercancel="onStripDragEnd"><GripVertical :size="13" /></span>
          <button v-for="tool in favoriteTools" :key="tool.name" class="strip-tool" :class="{ active: drawTool === tool.name }" :title="tool.label" :aria-label="tool.label" :disabled="initialDrawings === null || textPanelOpen" @mousedown.prevent @click="drawTool = drawTool === tool.name ? null : tool.name"><ToolGlyph :tool="tool" /></button>
          <button class="strip-tool" :class="{ active: rulerActive }" :aria-pressed="rulerActive" title="价格尺：左击主图任意两点；区间统计请按住右键拖动" aria-label="价格尺" :disabled="mainHidden || !!drawTool || multiSelectMode" @click="togglePriceRuler">尺</button>
          <button class="strip-expand" title="展开全部划线工具与常用工具自定义" aria-label="展开全部划线工具" @click="setToolbarMode('panel')"><ChevronDown :size="14" /></button>
        </div>
        <div v-show="toolbarVisible && toolbarMode === 'panel'" class="draw-toolbar is-floating" :class="{ 'is-collapsed': toolbarCollapsed, 'has-other-tools': otherToolsExpanded || customizingTools, 'is-customizing': customizingTools, 'is-pinned': toolbarPinned, 'has-custom-size': !!toolbarSize && !toolbarCollapsed }" :style="toolbarStyle" @keydown="onToolbarKeydown">
          <div class="drawing-toolbar-heading" @pointerdown="onToolbarDragStart" @pointermove="onToolbarDragMove" @pointerup="onToolbarDragEnd" @pointercancel="onToolbarDragEnd">
            <span class="toolbar-drag-handle" :title="toolbarPinned ? '固定中，拖动已锁定' : '拖动移动工具面板'" aria-hidden="true"><GripVertical :size="13" /></span>
            <button class="tool-collapse" :disabled="customizingTools" :title="toolbarCollapsed ? '展开画线工具条' : '折叠画线工具条'" :aria-label="toolbarCollapsed ? '展开画线工具条' : '折叠画线工具条'" :aria-expanded="!toolbarCollapsed" @click="toolbarCollapsed = !toolbarCollapsed"><ChevronDown v-if="toolbarCollapsed" :size="14"/><ChevronUp v-else :size="14"/></button>
            <span>常用工具</span>
            <button v-if="customizingTools" class="tool-reset" title="恢复默认常用工具" aria-label="恢复默认常用工具" @click="updateFavoriteTools([...DEFAULT_FAVORITE_TOOLS])"><RotateCcw :size="13"/></button>
            <button class="tool-customize-toggle" :aria-label="customizingTools ? '完成自定义' : '自定义常用'" :class="{ active: customizingTools }" :aria-pressed="customizingTools" :disabled="textPanelOpen" @click="toggleToolCustomization"><Check v-if="customizingTools" :size="13"/><Settings2 v-else :size="13"/>{{ customizingTools ? '完成' : '自定义' }}</button>
            <button class="tool-pin" :class="{ active: toolbarPinned }" :aria-pressed="toolbarPinned" :title="toolbarPinned ? '取消固定工具面板（恢复拖动）' : '固定工具面板（锁定位置，禁止拖动）'" :aria-label="toolbarPinned ? '取消固定工具面板' : '固定工具面板'" @click="toggleToolbarPin"><PinOff v-if="toolbarPinned" :size="13"/><Pin v-else :size="13"/></button>
            <button class="tool-strip-toggle" title="收起为竖长条（只留常用工具）" aria-label="收起为竖长条" @click="setToolbarMode('strip')"><ChevronDown :size="13"/></button>
          </div>
          <template v-if="!toolbarCollapsed">
            <div class="toolbar-tool-lists">
              <div class="favorite-tools tool-list" :class="{ 'accepting-drop': customizingTools && draggedTool }" @dragover="dragOverTools($event, 'favorites')" @drop.stop="dropTool">
                <template v-for="(tool, index) in favoriteTools" :key="tool.name">
                  <div class="tool-item" @mouseenter="showToolHover(tool, $event)" @mouseleave="hideToolHover" @focusin="showToolHover(tool, $event)" @focusout="hideToolHover" :class="{ 'is-dragged': draggedTool === tool.name }" @dragover.stop="dragOverTools($event, 'favorites', index)">
                    <span v-if="toolDropTarget?.list === 'favorites' && toolDropTarget.index === index" class="toolbar-drop-indicator" aria-hidden="true"></span>
                    <span v-if="toolDropTarget?.list === 'favorites' && toolDropTarget.index === favoriteTools.length && index === favoriteTools.length - 1" class="toolbar-drop-indicator at-end" aria-hidden="true"></span>
                    <button
                      :data-tool-name="tool.name" :draggable="customizingTools"
                      :disabled="!customizingTools && (initialDrawings === null || textPanelOpen)"
                      :class="{ active: drawTool === tool.name }" :title="customizingTools ? `拖动排序：${tool.label}` : tool.label"
                      @dragstart="startToolDrag($event, tool.name)" @dragend="endToolDrag"
                      @mousedown="!customizingTools && $event.preventDefault()"
                      @click="!customizingTools && (drawTool = drawTool === tool.name ? null : tool.name)"
                    ><GripVertical v-if="customizingTools" :size="12"/><ToolGlyph :tool="tool" /><span class="tool-label">{{ tool.label }}</span></button>
                    <div v-if="customizingTools" class="tool-item-actions">
                      <button :disabled="index === 0" :title="`${tool.label}前移`" :aria-label="`${tool.label}前移`" @click="shiftFavoriteTool(tool.name, -1)"><ArrowLeft :size="12"/></button>
                      <button :disabled="index === favoriteTools.length - 1" :title="`${tool.label}后移`" :aria-label="`${tool.label}后移`" @click="shiftFavoriteTool(tool.name, 1)"><ArrowRight :size="12"/></button>
                      <button :title="`移出常用：${tool.label}`" :aria-label="`移出常用：${tool.label}`" @click="updateFavoriteTools(moveFavoriteTool(favoriteToolNames, tool.name, null))"><Minus :size="12"/></button>
                    </div>
                  </div>
                </template>
                <span v-if="toolDropTarget?.list === 'favorites' && !favoriteTools.length" class="toolbar-drop-indicator" aria-hidden="true"></span>
                <span v-if="!favoriteTools.length" class="tool-list-empty">暂无常用工具</span>
              </div>
              <button class="other-tools-toggle" :aria-expanded="otherToolsExpanded || customizingTools" :disabled="customizingTools" @click="otherToolsExpanded = !otherToolsExpanded"><ChevronUp v-if="otherToolsExpanded || customizingTools" :size="13"/><ChevronDown v-else :size="13"/>其他工具 <span>{{ otherTools.length }}</span></button>
              <div v-if="otherToolsExpanded || customizingTools" class="other-tools tool-list" :class="{ 'accepting-drop': customizingTools && draggedTool }" @dragover="dragOverTools($event, 'other')" @drop.stop="dropTool">
                <span v-if="toolDropTarget?.list === 'other'" class="toolbar-drop-indicator" aria-hidden="true"></span>
                <div v-for="tool in otherTools" @mouseenter="showToolHover(tool, $event)" @mouseleave="hideToolHover" @focusin="showToolHover(tool, $event)" @focusout="hideToolHover" :key="tool.name" class="tool-item" :class="{ 'is-dragged': draggedTool === tool.name }">
                  <button
                    :data-tool-name="tool.name" :draggable="customizingTools"
                    :disabled="!customizingTools && (initialDrawings === null || textPanelOpen)"
                    :class="{ active: drawTool === tool.name }" :title="customizingTools ? `拖入常用：${tool.label}` : tool.label"
                    @dragstart="startToolDrag($event, tool.name)" @dragend="endToolDrag"
                    @mousedown="!customizingTools && $event.preventDefault()"
                    @click="!customizingTools && (drawTool = drawTool === tool.name ? null : tool.name)"
                    ><GripVertical v-if="customizingTools" :size="12"/><ToolGlyph :tool="tool" /><span class="tool-label">{{ tool.label }}</span></button>
                  <div v-if="customizingTools" class="tool-item-actions"><button :title="`加入常用：${tool.label}`" :aria-label="`加入常用：${tool.label}`" @click="updateFavoriteTools(moveFavoriteTool(favoriteToolNames, tool.name, favoriteToolNames.length))"><Plus :size="12"/></button></div>
                </div>
                <span v-if="!otherTools.length" class="tool-list-empty">全部工具已加入常用</span>
              </div>
            </div>
            <div class="drawing-toolbar-actions">
              <button :class="{ active: multiSelectMode }" :disabled="customizingTools" title="多选模式：框选批量选中划线后批量编辑/删除" @mousedown.prevent @click="toggleMultiSelectMode">多选</button>
              <button title="撤销" aria-label="撤销" :disabled="customizingTools || !historyState.undo || !!drawTool || textPanelOpen" @click="chartRef?.undoDrawing()"><Undo2 :size="14"/></button>
              <button title="重做" aria-label="重做" :disabled="customizingTools || !historyState.redo || !!drawTool || textPanelOpen" @click="chartRef?.redoDrawing()"><Redo2 :size="14"/></button>
              <button title="清空" aria-label="清空" :disabled="customizingTools || initialDrawings === null || !!drawTool || textPanelOpen" @click="chartRef?.clearDrawings()"><Trash2 :size="14"/></button>
              <select v-model="magnet" :disabled="customizingTools" aria-label="吸附"><option value="normal">关闭</option><option value="weak_magnet">弱吸附</option><option value="strong_magnet">强吸附</option></select>
            </div>
          </template>
          <div class="drawing-save-footer">
            <span class="drawing-save-status" :class="{ 'save-error': drawingSaveError }" :title="drawingSaveError || drawingSaveStatus" role="status">{{ drawingSaveStatus }}</span>
            <button v-if="drawingLoadError" @click="loadDrawings">重新加载</button>
            <button v-if="drawingSaveStatus === '保存失败'" @click="flushDrawings">重试保存</button>
            <span v-if="favoriteStorageError" class="favorite-storage-error" title="常用工具未能写入浏览器存储，刷新后会恢复之前的设置">常用未保存</span>
          </div>
          <div class="toolbar-resize-handle" role="separator" aria-label="调整工具面板尺寸（拖动调整宽高，双击恢复默认）" title="拖动调整面板大小，双击恢复默认尺寸" @pointerdown="onToolbarResizeStart" @pointermove="onToolbarResizeMove" @pointerup="onToolbarResizeEnd" @pointercancel="onToolbarResizeEnd" @dblclick="resetToolbarSize"><MoveDiagonal2 :size="12" /></div>
        </div>
        <div v-if="toolHover" class="draw-tool-hover" role="tooltip" :style="{ left: `${toolHover.x}px`, top: `${toolHover.y}px` }">
          <strong>{{ toolHover.label }}</strong>
          <span>{{ toolHover.description }}</span>
        </div>
      </aside>
    </section>

    <div v-if="endAction" class="settle-mask" role="dialog" aria-modal="true" aria-label="结束训练" @keydown.stop>
      <div class="settle-panel">
        <h2>{{ endAction === 'abandon' ? '放弃本轮训练' : '提前结算本轮训练' }}</h2>
        <p>{{ endAction === 'abandon' ? '放弃后成绩不进入排行榜，已有交易和画线仍保留。' : '结算后结束本轮交易，仍可查看图表和回放。' }}</p>
        <label class="keep-recording"><input v-model="keepRecording" type="checkbox" :disabled="finishingSession || recording.finalized.value" />保留到本机训练历史</label>
        <p class="form-hint">不勾选仅丢弃本轮录像，不删除交易成绩和画线。</p>
        <p v-if="endError" class="error-text" role="alert">{{ endError }}</p>
        <p v-if="waitingToEnd" class="form-hint" role="status">{{ endWaitReason }}，稍后将继续{{ endAction === 'abandon' ? '放弃' : '结算' }}。</p>
        <button class="primary-action" :disabled="finishingSession" @click="confirmEnd">{{ endAction === 'abandon' ? '确认放弃' : '确认结算' }}</button>
        <button class="ghost-button" :disabled="finishingSession" @click="recording.exportFile">导出录像</button>
        <button class="ghost-button" :disabled="finishingSession" @click="endAction = null">继续训练</button>
      </div>
    </div>
    <div v-else-if="settledView" class="settle-mask" role="dialog" aria-modal="true" aria-label="训练结算" @keydown.stop>
      <div class="settle-panel" data-tour="settle-report">
        <h2>{{ settledView.training.earlySettle ? '提前结算' : '到期结算' }}</h2>
        <div class="settle-grid">
          <!-- RF2-03：随机模式结束后及时披露真实标的（与训练区间、成绩并列；经典/盲训结束态本就揭晓） -->
          <div><span>训练标的</span><strong :title="`${settledView.training.name ?? ''} · ${settledView.training.code ?? ''}`">{{ settledView.training.name ?? '--' }} · {{ settledView.training.code ?? '--' }}</strong></div>
          <div><span>结算日</span><strong>{{ settledView.training.settleDate }}</strong></div>
          <div><span>初始资金</span><strong>¥{{ settledView.training.initialCash.toLocaleString('zh-CN') }}</strong></div>
          <div><span>最终权益</span><strong>¥{{ settledView.account.equity.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) }}</strong></div>
          <div>
            <span>总收益率</span>
            <strong :class="returnPct >= 0 ? 'up' : 'down'">
              {{ returnPct >= 0 ? '+' : '' }}{{ returnPct.toFixed(2) }}%
            </strong>
          </div>
          <div><span>交易笔数</span><strong>{{ settledView.trades.length }}</strong></div>
          <div><span>训练区间</span><strong>{{ settledView.training.startDate }} ~ {{ settledView.training.settleDate }}</strong></div>
        </div>
        <label class="keep-recording"><input v-model="keepRecording" type="checkbox" :disabled="finishingSession || recording.finalized.value" />保留到本机训练历史</label>
        <p v-if="endError" class="error-text" role="alert">{{ endError }}</p>
        <div class="settle-actions">
          <button class="primary-action" :disabled="finishingSession" @click="backToLauncher">完成，返回首页</button>
          <button class="ghost-button" :disabled="finishingSession" @click="finishSessionAndOpenHistory">查看历史成绩单</button>
          <button class="ghost-button" :disabled="finishingSession || retrainConfirming" @click="retrain">重新训练</button>
          <button class="ghost-button" :disabled="loading || !recording.ready.value || (recording.finalized.value && !recording.hasRetainedFile.value)" @click="recording.exportFile">导出本场录制</button>
          <button class="ghost-button" @click="stayAfterSettlement">留在当前界面</button>
        </div>
      </div>
    </div>

    <!-- RF-05 随机模式揭示确认：明示 spoiler 风险自担；取消维持遮蔽 -->
    <div v-if="revealDialogOpen" class="settle-mask" role="dialog" aria-modal="true" aria-label="显示随机训练隐藏信息" @keydown.stop>
      <div class="settle-panel">
        <h2>显示被隐藏的信息？</h2>
        <p>本局为随机训练，股票与时间信息已被隐藏。确认显示将揭晓真实标的与训练时间段，剧透风险由你自己承担。</p>
        <p v-if="revealError" class="error-text" role="alert">{{ revealError }}</p>
        <div class="settle-actions">
          <button class="primary-action" :disabled="revealing" @click="confirmReveal">确认显示</button>
          <button class="ghost-button" :disabled="revealing" @click="revealDialogOpen = false">取消</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 图表的原生焦点轮廓首次绘制会卡住推进帧；改用不占布局、不拦截指针的主题色边框。 */
.training-grid :deep(.chart-host:focus-visible) { outline: none; }
.training-grid :deep(.chart-host:focus-visible::after) {
  content: ''; position: absolute; inset: 0; z-index: 4; pointer-events: none;
  border: var(--focus-ring-width) solid var(--focus-ring-color);
}
/* CHART-INVERT-01 多空反转开关已并入副图开关组复用全局 .indicator-toggle（用户 2026-10-28
   验收整改：与 KDJ 同色同间距）；本页不再持有独立开关样式 */
/* Keep the account, trade controls and drawing tools visible together at short desktop heights. */
.trade-panel { padding: 12px; }
.main-toggle:disabled { opacity: .55; cursor: not-allowed; }
/* 双行顶栏有独立空间；紧凑单行优先收按钮留白，保留标的名称。 */
@media (min-width: 961px) and (max-width: 1180px) {
  .training-context { gap: 6px; }
  .training-actions { gap: 4px; }
  .training-context .timeframe-tabs button, .indicator-toggle { padding-inline: 6px; }
  .training-actions .ghost-button:not(.compact-icon-button), .training-actions .advance-button { padding-inline: 6px; }
}
.equity-block { padding: 10px 0; }
.account-stats { gap: 8px 10px; padding: 10px 0; }
.panel-divider { margin-bottom: 8px; }
.weight-grid { margin-top: 8px; }
@media (max-height: 780px) {
  .trade-panel { padding: 10px 12px; }
  .equity-block { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; column-gap: 8px; padding: 8px 0; }
  .equity-block > span { grid-column: 1 / -1; }
  .equity-block strong { margin: 3px 0; font-size: 23px; }
  .account-stats { gap: 6px 10px; padding: 8px 0; }
  .account-stats strong { margin-top: 2px; }
  .panel-divider { margin: 0 0 8px; }
  .weight-grid { margin: 7px 0 6px; gap: 4px; }
  .weight-grid button { padding: 4px 0; }
  .shares-row { margin-bottom: 5px; }
  .draw-toolbar:not(.is-collapsed):not(.has-other-tools) { height: 192px; }
}
@media (max-height: 680px) {
  .trade-panel { padding-top: 8px; padding-bottom: 8px; }
  .equity-block { padding-top: 4px; padding-bottom: 4px; }
  .account-stats { row-gap: 4px; padding-top: 4px; padding-bottom: 4px; }
  .panel-divider { margin-bottom: 4px; }
  .weight-grid { margin-top: 4px; margin-bottom: 4px; }
  .shares-row { margin-bottom: 3px; }
}
/* M7-02 随机模式：标题行（标题＋徽标）与徽标样式（双主题，沿 phase-tag 胶囊风格） */
.title-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
/* RF-05 密码输入式遮蔽标题：等宽星号弱化长度侧信道 */
.masked-title { font-variant-numeric: tabular-nums; letter-spacing: 1px; }
/* 2026-12-05：竖长条划线工具（默认形态）——只列常用工具，可拖动；展开按钮打开完整矩形面板 */
/* 公式图例为 65，报告/确认框从 70 起。两种工具形态在同一层。 */
/* 竖条和面板共用边栏。开合只切换工具形态，不重排 K 线，关闭划线后释放宽度。 */
.chart-panel.with-tool-rail { padding-left: 54px; }
.draw-toolbar-strip { z-index: 66; }
.draw-toolbar-strip > * { flex-shrink: 0; }
.draw-toolbar-strip { position: fixed; max-width: 48px; max-height: min(42vh, calc(100vh - 16px)); overflow-y: auto; scrollbar-width: thin; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px 5px; border-radius: 10px; background: var(--material-float-bg, #fff); border: 1px solid var(--hairline, rgba(15, 23, 42, .08)); box-shadow: var(--shadow-float, 0 12px 32px rgba(15, 23, 42, .18)); -webkit-backdrop-filter: blur(var(--material-blur, 0px)) saturate(var(--material-saturate, 100%)); backdrop-filter: blur(var(--material-blur, 0px)) saturate(var(--material-saturate, 100%)); }
.draw-toolbar-strip .strip-drag-handle { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 16px; color: var(--text-muted, #7b8794); cursor: grab; touch-action: none; }
.draw-toolbar-strip .strip-tool { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 26px; padding: 0; border: 1px solid #d7dfe7; border-radius: 6px; background: #fafcfd; color: #5c7187; font-size: var(--font-size-xs); }
.draw-toolbar-strip .strip-tool.active { border-color: var(--color-accent, #2b8b99); color: var(--color-accent, #2b8b99); }
.draw-toolbar-strip .strip-tool:disabled { opacity: .45; }
.draw-toolbar-strip .strip-expand { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 26px; padding: 0; border: 1px dashed #c3cedb; border-radius: 6px; background: transparent; color: #5c7187; }
:global(body.dark .draw-toolbar-strip .strip-tool) { background: var(--control-background); border-color: var(--surface-border); color: var(--text-secondary); }
/* UIUX-B2：random-mode-badge 样式并入全局单一定义（styles.css） */
.recording-strip { position: relative; display: flex; align-items: center; gap: 8px; font-size: var(--font-size-xs); white-space: nowrap; }
.recording-strip label { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.recording-strip .ghost-button { padding: 2px 7px; font-size: var(--font-size-xs); }
.recording-feedback { position: absolute; right: 0; top: 92px; pointer-events: none; z-index: 30; max-width: min(360px, 70vw); padding: 8px; white-space: normal; overflow-wrap: anywhere; background: var(--surface-background, #fff); border: 1px solid var(--surface-border, #dfe5eb); border-radius: 4px; }
/* 窄桌面先收短有完整 title 的快捷键提示，保留推进结果和行情。 */
.status-message { min-width: min(16em, 25%); }
.shortcut-hint { flex: 2 1 0; max-width: max-content; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: var(--font-size-xs); }
.keep-recording { display: flex; align-items: center; gap: 8px; margin: 12px 0; font-size: var(--font-size-lg); }
.legacy-raw-banner { margin: 8px 16px 0; padding: 8px 12px; border: 1px solid #e0b44c; border-radius: 6px; background: #fdf6e3; color: #7a5b12; font-size: var(--font-size-sm); line-height: 1.5; }
.snapshot-banner { border-color: #b58a2b; }
.snapshot-banner.snapshot-blocked { border-color: #c05b4d; background: #fdf0ed; color: #8a3528; }
:global(body.dark .snapshot-banner.snapshot-blocked){ border-color: #a3483a; background: #2d1a16; color: #e69b8d; }
:global(body.dark .legacy-raw-banner){ border-color: #8a6d1d; background: #2e2612; color: #d9b45c; }
.legacy-drawing-notice { white-space: normal; line-height: 1.5; }
.phase-tag.opening { color: var(--color-accent-text); border-color: currentColor; font-weight: 600; }
.phase-tag { display: inline-flex; margin-left: 8px; padding: 2px 7px; border-radius: 999px; border: 1px solid var(--surface-border, #dfe5eb); color: var(--text-secondary, #51637a); font-size: var(--font-size-2xs); }
/* 统一下单面板：普通下单/条件单标签页（样式对齐 time-frame 标签）。
   UIUX-B2：选中/暗色颜色并入全局下划线 tab 规则（styles.css 分组选择器），此处仅保留尺寸 */
.order-tabs button { padding: 3px 9px; font-size: var(--font-size-md); }
.order-form { display: grid; gap: 7px; margin-top: 2px; }
.order-form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.order-form input, .order-form select { min-width: 0; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 4px; padding: 6px; background: var(--control-background, #fff); color: var(--text-primary, #25364b); font-size: var(--font-size-xs); }
.order-hint { margin: 0; font-size: var(--font-size-2xs); line-height: 1.5; color: var(--text-secondary, #51637a); }
.order-submit { justify-content: center; }
/* 条件单列表：挂单全部列出，已终结单折叠在"最近记录"里；颜色沿用红买绿卖口径 */
.order-list { display: grid; gap: 6px; margin-top: 12px; }
.order-item { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 2px 8px; font-size: var(--font-size-xs); color: var(--text-secondary, #51637a); }
.order-item-side { font-weight: 650; }
.order-item-side.buy { color: var(--color-up-panel); }
.order-item-side.sell { color: var(--color-down-panel); }
:global(body.dark .order-item-side.buy){ color: var(--color-up-panel); }
:global(body.dark .order-item-side.sell){ color: var(--color-down-panel); }
.order-item-detail { font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.order-item-note { grid-column: 1 / -1; color: var(--text-muted, #a1adba); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.order-item .order-cancel { padding: 2px 8px; font-size: var(--font-size-xs); }
.order-list-empty { margin: 0; font-size: var(--font-size-xs); color: var(--text-muted, #a1adba); }
.order-history summary { cursor: pointer; font-size: var(--font-size-xs); color: var(--text-muted, #a1adba); user-select: none; }
.order-history .order-item { padding: 3px 0; }
.order-item-status { font-weight: 600; }
.order-item-status.filled { color: #2e9e78; }
.order-item-status.rejected { color: #b3413a; }
:global(body.dark .order-item-status.filled){ color: var(--color-down-panel); }
:global(body.dark .order-item-status.rejected){ color: var(--color-up-panel); }
/* 行数封顶：失败说明再长也只占三行，不把整屏往下推（全文仍在 DOM 里）。 */
.formula-chart-status { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; margin: 2px 10px 4px; font-size: var(--font-size-xs); color: var(--text-secondary, #51637a); overflow-wrap: anywhere; }
</style>
