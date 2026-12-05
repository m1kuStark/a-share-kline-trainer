<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue'
import { theme } from '../theme'
import { useRecording } from '../recording/useRecording'
import type { ChartCapture } from '../recording/types'
import { writeRecordingFile } from '../recording/recordingFile'
import { archiveRecordingFile } from '../recording/archive'
import { buildArchiveFileName, describeRecordingForArchive } from '../recording/archiveNaming'
import KlineChart from '../components/KlineChart.vue'
import ToolGlyph from '../components/ToolGlyph.vue'
import {
  abandonTraining, advanceTraining, formulaDisclosureOf, cancelTrainingOrder, fetchTrainingBars, fetchFormulas, fetchFormulaContext, orderTriggerDirection, placeTrainingOrder, revealRandomTraining, retrainTraining, settleTraining, tradeTraining, fetchDrawings, saveDrawings,
  type Bar, type FormulaPreviewContext, type FormulaObservation, type OrderView, type RandomRevealTraining, type Tier, type Timeframe, type TrainingSnapshot,
} from '../api'
import { DRAW_TOOLS } from '../drawTools'
import { SerialDrawingSaver, type Drawing } from '../drawingState'
import { DrawingOutbox } from '../drawingOutbox'
import type { DrawingPriceBasis } from '../drawingPriceBasis'
import { nextTimeframe, MAX_VISIBLE_BARS } from '../chartNavigation'
import { appMaSettings, maWarmup } from '../maSettings'
import { DEFAULT_FAVORITE_TOOLS, loadFavoriteTools, moveFavoriteTool, saveFavoriteTools } from '../toolFavorites'
import { loadDrawToolbarMode, saveDrawToolbarMode, type DrawToolbarMode } from '../drawToolbarMode'
import {
  KEYBOARD_SHORTCUTS_CHANGED_EVENT, loadKeyboardShortcuts, matchesActionShortcut,
  saveKeyboardShortcuts, shortcutId, type KeyboardShortcutPreferences, type ShortcutAction,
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
import { evaluateFormulaChart, formulaCalendarPolicy, formulaChartStatus, type FormulaChartRender, type FormulaStockContext } from '../formulaIndicators'

const props = defineProps<{ snapshot: TrainingSnapshot; recordingOptions?: { enabled: boolean; params?: Record<string, unknown> } }>()
const emit = defineEmits<{ ended: []; 'open-history': []; retrained: [TrainingSnapshot] }>()

const snapshot = ref<TrainingSnapshot>(props.snapshot)
const bars = ref<Bar[]>([])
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
const message = ref(props.snapshot.training.status === 'running' ? '训练就绪' : '已结束')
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
const marketReason = ref('')
const orderError = ref('')
const chartRef = ref<InstanceType<typeof KlineChart> | null>(null)
// CHART-INVERT-01 多空反转（视图层镜像）：纯视图开关——不影响交易结算/录像/画线持久面；
// 不持久化（每会话从关开始，防混淆优先）
const priceMirror = ref(false)
const settledView = ref<TrainingSnapshot | null>(null)
const endAction = ref<'settle' | 'abandon' | null>(null)
const keepRecording = ref(true)
const finishingSession = ref(false)
const endError = ref('')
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
  toolbarMode.value = mode
  saveDrawToolbarMode(localStorage, mode)
  toolHover.value = null
  if (mode === 'panel') { toolbarVisible.value = true; customizingTools.value = false; nextTick(() => ensureToolbarPosition()) }
  else { customizingTools.value = false; nextTick(() => ensureStripPosition()) }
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
  const width = element?.offsetWidth ?? 44, height = element?.offsetHeight ?? 320
  return {
    x: Math.round(Math.max(8, Math.min(x, window.innerWidth - width - 8))),
    y: Math.round(Math.max(8, Math.min(y, window.innerHeight - height - 8))),
  }
}
const stripStyle = computed(() => stripPosition.value ? { left: `${stripPosition.value.x}px`, top: `${stripPosition.value.y}px` } : {})
let stripDrag: { pointerId: number; startX: number; startY: number; originX: number; originY: number } | null = null
function onStripDragStart(event: PointerEvent): void {
  if (event.button !== 0) return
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
  const element = stripElement()
  const panel = document.querySelector('.chart-panel')?.getBoundingClientRect()
  const height = element?.offsetHeight ?? 320
  // 默认贴图表左侧并让开窗格左上角的指标切换按钮列，垂直居中
  const x = Math.max(8, (panel?.left ?? 8) + 154)
  const y = Math.round((panel?.top ?? 60) + Math.max(0, ((panel?.height ?? window.innerHeight) - height) / 2))
  stripPosition.value = clampStripPoint(stripPosition.value?.x ?? x, stripPosition.value?.y ?? y)
}
// 价格尺：入口从图表顶栏挪到工具栏（KlineChart 内部状态，外部按计数触发）。
const rulerRequest = ref(0)
const rulerActive = ref(false)
function togglePriceRuler(): void { rulerRequest.value += 1 }
// UI-TOOLBAR-03 审查修复：折叠态只横向调宽。折叠前记录展开高度（非持久化），避免用折叠高度(~70px)污染下一次展开高度。
const toolbarExpandedHeight = ref<number | null>(null)
// UI-TOOLBAR-03：列数随面板宽度自适应——默认宽 284px 仍为 UI-TOOLBAR-02 冻结的 6 列，
// 收窄到 240px 为 5 列、拉宽到 560px 为 12 列；每列宽约 40px+，保证按钮命中区仍 ≥32×32。
const toolbarToolColumns = computed(() => Math.max(5, Math.min(12, Math.floor(((toolbarSize.value?.width ?? 320) - 18) / 44))))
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
  const width = size?.width ?? element?.offsetWidth ?? 320, height = size?.height ?? element?.offsetHeight ?? 460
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
  if (!toolbarVisible.value) return
  // UI-TOOLBAR-02：默认停靠主图左下（用户 2026-11-10 反馈笔记本常放左下、不遮挡交易区）——可拖动到任意位置；小屏由 clamp 收进视口。
  // 2026-12-05 UI/UX 重构：M9-IDE-02 给每个窗格左上角加了指标切换按钮（最宽 136px），默认位置右移 142px 让出按钮列，
  // 否则悬浮面板会压住 MACD/KDJ 窗格的切换按钮；仍在左侧、不遮挡右侧交易区。
  const chartPanel = document.querySelector('.chart-panel')?.getBoundingClientRect()
  const element = toolbarElement()
  const panelHeight = element?.offsetHeight ?? 420
  const defaultX = Math.max(8, (chartPanel?.left ?? 8) + 154)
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
watch([toolbarVisible, toolbarCollapsed, otherToolsExpanded, customizingTools], () => { nextTick(() => ensureToolbarPosition()) })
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
watch(favoriteToolNames, () => { nextTick(() => ensureToolbarPosition()) })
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
function canonicalRecordingChart(): ChartCapture | null {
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
    drawingSaveError.value = error instanceof Error ? error.message : '无法读取画线'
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
    drawingSaveError.value = error instanceof Error ? error.message : '无法连接本地服务'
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

// ===== M9-04C 公式图表挂载：浏览器侧对图表当前已加载 bars 求值；主图/副图渲染由 KlineChart 负责 =====
const formulaBars = shallowRef<{ timeframe: Timeframe; bars: Bar[]; date: string | null; phase: string; blindStep?: string } | null>(null)
const formulaLines = ref<FormulaChartRender[]>([])
// Absent = pending/unavailable; a keyed null = the response contradicted the disclosed training identity.
const formulaStockContext = shallowRef<{ key: string; data: FormulaStockContext | null } | null>(null)
const formulaError = ref('')
let formulaLibraryVersion = 0
let formulaContextVersion = 0
const formulaConfigVersion = ref(0)
const formulaCalendar = computed(() => formulaCalendarPolicy(training.value, displayedTimeframe.value))
const formulaStatusText = computed(() => formulaError.value || (hasEnabledFormula.value && formulaCalendar.value.blocked) || formulaChartStatus(formulaLines.value))
const formulaObservation = computed<FormulaObservation | null>(() => {
  const info = training.value
  if (!info || info.random || info.blind || !info.currentDate) return null
  return { trainingId: info.id, currentDate: info.currentDate, currentPhase: info.currentPhase }
})
function observationKey(at: FormulaObservation): string {
  return `${at.trainingId}/${at.currentDate}/${at.currentPhase}`
}
const formulaObservationKey = computed(() => formulaObservation.value ? observationKey(formulaObservation.value) : null)
// 图表只看当前窗格选择：主图一条公式＋副图三个槽位；停用只影响公式库的启停，不阻止手动切换查看。
const activeFormulaIds = computed(() => selectedFormulaIds(chartPaneSelection.value))
const hasEnabledFormula = computed(() => activeFormulaIds.value.length > 0)

function evaluateChartFormulas(): void {
  const loaded = formulaBars.value
  if (formulaCalendar.value.blocked || !loaded) {
    formulaLines.value = []
    return
  }
  const context = formulaStockContext.value?.key === formulaObservationKey.value ? formulaStockContext.value : null
  formulaLines.value = evaluateFormulaChart({
    publishedLabelOnly: formulaCalendar.value.publishedLabelOnly,
    bars: loaded.bars,
    timeframe: loaded.timeframe,
    formulas: formulas.value,
    selectedFormulaIds: activeFormulaIds.value,
    contextMode: training.value?.status === 'running' && (training.value.blind || training.value.random) ? 'masked' : 'training',
    stockContext: context?.data ?? null,
    rejectedStockIdentity: context?.data === null,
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
    if (version !== formulaContextVersion || key !== formulaObservationKey.value || !hasEnabledFormula.value ||
        !payload.observation || observationKey(payload.observation) !== key) return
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
    } }
  } catch {
    // A transient context error degrades only formulas that need it. Never reinstate an earlier observation.
  }
}
async function refreshFormulas(): Promise<void> {
  const version = ++formulaLibraryVersion
  try {
    await fetchFormulas()
    if (version === formulaLibraryVersion) formulaError.value = ''
  } catch (error) {
    if (version === formulaLibraryVersion) formulaError.value = '公式读取失败：' + (error instanceof Error ? error.message : '未知错误')
  }
}
function onFormulaBarsExtended(list: Bar[]): void {
  if (formulaBars.value) formulaBars.value = { ...formulaBars.value, bars: list }
}
onMounted(() => { void refreshFormulas() })
onUnmounted(() => { formulaLibraryVersion += 1; formulaContextVersion += 1 })
watch(formulas, () => { reconcileChartPaneFormulas(formulas.value); formulaConfigVersion.value += 1 })
// The launcher can already have enabled formulas in the page cache at mount.
watch([formulaObservationKey, hasEnabledFormula], () => { void refreshFormulaStockContext() }, { immediate: true })
watch([formulaCalendar, formulaBars, formulas, formulaStockContext, formulaObservationKey, activeFormulaIds], evaluateChartFormulas)

// 周/月观察也使用本轮已截断的日线前收，避免聚合周期改变阶段线涨跌颜色。
const previousClose = computed(() => previousDailyClose(dailyForRecording.value?.bars ?? [], training.value.currentPhase ?? 'close'))
const account = computed(() => snapshot.value.account)
const returnPct = computed(() => ((account.value.equity - training.value.initialCash) / training.value.initialCash) * 100)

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
    revealError.value = error instanceof Error ? error.message : '揭示失败'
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
  if (multiSelectMode.value) return '多选模式'
  if (!drawTool.value) return message.value
  const label = DRAW_TOOLS.find(tool => tool.name === drawTool.value)?.label ?? drawTool.value
  return `画线模式：${label}`
})

let loadVersion = 0
async function load(): Promise<void> {
  const requestVersion = ++loadVersion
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
    if (canonical.training.currentDate !== payload.training.currentDate) throw new Error('训练日期已改变，请刷新图表后继续录制')
    dailyForRecording.value = { date: canonical.training.currentDate, bars: canonical.bars }
    snapshot.value = { training: payload.training, account: payload.account, trades: payload.trades, orders: payload.orders ?? [] }
    drawingPriceBasis.value = payload.drawingPriceBasis ?? null
    if (displayedTimeframe.value !== timeframe) {
      displayedTimeframe.value = timeframe
      if (allDrawings.value) initialDrawings.value = allDrawings.value.filter(item => (item.timeframe ?? '1D') === timeframe)
    }
    bars.value = payload.bars
    formulaBars.value = { timeframe, bars: payload.bars, date: payload.training.currentDate, phase: payload.training.currentPhase, blindStep: payload.training.blindStep }
    chartCostPrice.value = payload.chartCostPrice ?? null
    hasMoreBars.value = payload.hasMore
    await nextTick()
    if (requestVersion !== loadVersion) { recording.finish(recordingOp, 'cancelled'); return }
    loading.value = false
    recording.finish(recordingOp, 'accepted', { timeframe, bars: payload.bars.length })
    await captureRecording()
  } catch (error) {
    recording.rejected(recordingOp, error)
    if (requestVersion !== loadVersion) return
    errorMessage.value = error instanceof Error ? error.message : '加载失败'
  } finally {
    if (requestVersion === loadVersion) loading.value = false
  }
}

// 动态历史加载：视窗移动到已加载窗口之前时，向服务端分批取更早的 K 线（每批 300 根）
async function fetchEarlier(before: string, count: number, timeframe: Timeframe): Promise<{ bars: Bar[]; hasMore: boolean }> {
  // Both the period and cursor belong to the chart's installed data window.
  const payload = await fetchTrainingBars(training.value.id, timeframe, { before, count })
  return { bars: payload.bars, hasMore: payload.hasMore }
}

async function advance(): Promise<void> {
  if (loading.value || preparingRecording.value || training.value.status !== 'running') return
  loading.value = true
  errorMessage.value = ''
  const recordingOp = recording.begin('training.advance')
  try {
    const result = await advanceTraining(training.value.id)
    snapshot.value = result.snapshot
    chartCostPrice.value = result.snapshot.account.costPrice
    recording.finish(recordingOp, 'accepted', { settled: result.settled })
    await recording.refreshContext()
    if (result.settled) {
      settledView.value = result.snapshot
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
      const priceText = result.bar ? (openPhase ? `开盘 ${result.bar.open.toFixed(2)}` : `收盘 ${result.bar.close.toFixed(2)}`) : '--'
      message.value = `推进至 ${snapshot.value.training.currentDate ?? '今日'}，${priceText}`
    }
    await load()
  } catch (error) {
    recording.rejected(recordingOp, error)
    errorMessage.value = error instanceof Error ? error.message : '推进失败'
  } finally {
    loading.value = false
  }
}

async function trade(side: 'buy' | 'sell'): Promise<void> {
  if (loading.value || preparingRecording.value || training.value.status !== 'running') return
  if (snapshotBlocked.value) {
    errorMessage.value = '创建时的历史行情快照不可用，已阻断交易；可提前结算或放弃训练'
    return
  }
  loading.value = true
  errorMessage.value = ''
  // 按股数买卖为买卖共用：显式股数优先，留空按比例（买入比例按总权益、卖出按可卖持仓）
  const draft = marketReason.value
  const reason = draft.trim()
  const trainingId = training.value.id
  const payload = {
    side,
    ...(customShares.value ? { shares: customShares.value } : { weightPct: customWeight.value ?? weight.value }),
    ...(reason ? { reason } : {}),
  }
  const recordingOp = recording.begin('training.trade', payload)
  try {
    const result = await tradeTraining(trainingId, payload)
    if (training.value.id === trainingId && marketReason.value === draft) marketReason.value = ''
    snapshot.value = result.snapshot
    chartCostPrice.value = result.snapshot.account.costPrice
    recording.finish(recordingOp, 'accepted', { plan: result.plan })
    message.value = `${side === 'buy' ? '买入' : '卖出'}成交：${result.plan.shares} 股 @ ${result.plan.price.toFixed(2)}`
    customShares.value = null
    customWeight.value = null
    await load()
  } catch (error) {
    recording.rejected(recordingOp, error)
    errorMessage.value = error instanceof Error ? error.message : '交易失败'
  } finally {
    loading.value = false
  }
}

async function settle(): Promise<void> {
  if (loading.value || preparingRecording.value || training.value.status !== 'running') return
  loading.value = true
  const recordingOp = recording.begin('training.settle')
  try {
    const result = await settleTraining(training.value.id)
    snapshot.value = result
    recording.finish(recordingOp, 'accepted')
    settledView.value = result
    setTrainingUrl()
    message.value = `已提前结算：结算日 ${result.training.settleDate}`
    await load()
  } catch (error) {
    recording.rejected(recordingOp, error)
    errorMessage.value = error instanceof Error ? error.message : '结算失败'
  } finally {
    loading.value = false
  }
}

async function abandon(): Promise<void> {
  if (loading.value || preparingRecording.value || training.value.status !== 'running') return
  loading.value = true
  const recordingOp = recording.begin('training.abandon')
  try {
    // RF-05：接用服务端放弃响应（结束态＝揭晓真实信息；随机会话录像的终末检查点据此携带真实标的）
    const result = await abandonTraining(training.value.id)
    snapshot.value = { ...snapshot.value, training: result.training }
    recording.finish(recordingOp, 'accepted')
    await recording.flush()
  } catch (error) {
    recording.rejected(recordingOp, error)
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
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
    message.value = `录像归档失败：${error instanceof Error ? error.message : String(error)}（录像已保留，可从结算面板导出）`
  }
}
async function confirmEnd(): Promise<void> {
  if (!endAction.value || finishingSession.value) return
  finishingSession.value = true
  endError.value = ''
  try {
    if (!await flushDrawings()) throw new Error(drawingSaveError.value || '请先重试保存画线')
    const action = endAction.value
    if (training.value.status === 'running') {
      if (action === 'settle') await settle()
      else await abandon()
    }
    if (training.value.status === 'running') throw new Error(errorMessage.value || '训练尚未结束，请重试')
    await recording.finishSession(keepRecording.value)
    if (keepRecording.value) await archiveFinishedRecording()
    endAction.value = null
    if (action === 'abandon') emit('ended')
  } catch (error) { endError.value = error instanceof Error ? error.message : String(error) }
  finally { finishingSession.value = false }
}
async function backToLauncher(): Promise<void> {
  if (finishingSession.value) return
  finishingSession.value = true
  endError.value = ''
  try {
    if (!await flushDrawings()) throw new Error(drawingSaveError.value || '请先重试保存画线')
    // 已定案的会话（查看历史/已结束训练的复用视图）不再重复归档；只有本场真实结束才归档
    const shouldArchive = keepRecording.value && !recording.finalized.value
    await recording.finishSession(keepRecording.value)
    if (shouldArchive) await archiveFinishedRecording()
    emit('ended')
  } catch (error) { endError.value = error instanceof Error ? error.message : String(error) }
  finally { finishingSession.value = false }
}
/** 结算面板「查看历史成绩单」出口：先按同口径定案本场录制并归档，再进入历史视图 */
async function finishSessionAndOpenHistory(): Promise<void> {
  if (finishingSession.value) return
  finishingSession.value = true
  endError.value = ''
  try {
    if (!await flushDrawings()) throw new Error(drawingSaveError.value || '请先重试保存画线')
    const shouldArchive = keepRecording.value && !recording.finalized.value
    await recording.finishSession(keepRecording.value)
    if (shouldArchive) await archiveFinishedRecording()
    emit('open-history')
  } catch (error) { endError.value = error instanceof Error ? error.message : String(error) }
  finally { finishingSession.value = false }
}

async function placeOrder(): Promise<void> {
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
    orderError.value = error instanceof Error ? error.message : '挂单失败'
  }
  finally { loading.value = false }
}

async function cancelOrder(orderId: number): Promise<void> {
  if (loading.value) return
  loading.value = true; orderError.value = ''
  const recordingOp = recording.begin('training.order.cancel', { orderId })
  try {
    const result = await cancelTrainingOrder(training.value.id, orderId)
    snapshot.value = result.snapshot
    recording.finish(recordingOp, 'accepted', { order: orderRecordingView(result.order) })
  } catch (error) {
    recording.rejected(recordingOp, error)
    orderError.value = error instanceof Error ? error.message : '撤单失败'
  }
  finally { loading.value = false }
}

/** 条件单事件 result.order 摘要：回放标签与核对所需的最小 OrderView 子集（含有效期） */
function orderRecordingView(order: OrderView): Pick<OrderView, 'id' | 'side' | 'orderType' | 'triggerPrice' | 'shares' | 'expiresDate'> {
  return { id: order.id, side: order.side, orderType: order.orderType, triggerPrice: order.triggerPrice, shares: order.shares, expiresDate: order.expiresDate }
}
async function retrain(): Promise<void> {
  if (finishingSession.value || !settledView.value) return
  if (!window.confirm('重新训练将删除本轮成绩、交易和画线记录，是否继续？')) return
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
  } catch (error) { endError.value = error instanceof Error ? error.message : '重新训练失败，原记录仍保留' }
  finally { finishingSession.value = false }
}
async function prepareForLibrary(): Promise<boolean> {
  if (loading.value || preparingRecording.value || drawTool.value || textPanelOpen.value) return false
  if (!await flushDrawings()) return false
  await recording.flush()
  return !recording.error.value && !recording.status.value.error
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
defineExpose({ prepareForLibrary, formulaPreviewContext })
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

function onKeydown(event: KeyboardEvent): void {
  // 弹层打开或已处理本次按键时，不能触发训练买卖、推进或画线。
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
  if (direction && !drawTool.value) { event.preventDefault(); tf.value = nextTimeframe(tf.value, direction); return }
  if (isShortcut('undo', event) || isShortcut('redo', event)) {
    if (drawTool.value) { event.preventDefault(); return }
    event.preventDefault(); if (isShortcut('redo', event)) chartRef.value?.redoDrawing(); else chartRef.value?.undoDrawing(); return
  }
  if (multiSelectMode.value && event.key === 'Escape') { event.preventDefault(); multiSelectMode.value = false; chartRef.value?.clearMultiSelection(); return }
  if (drawTool.value) {
    if (event.key === 'Escape') { event.preventDefault(); drawTool.value = null; return }
    if (isShortcut('advance', event) || isShortcut('buy', event) || isShortcut('sell', event)) { event.preventDefault(); return }
  }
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
function onWindowBlur(): void { pressedShortcutKeys.clear() }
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
const executionPriceLabel = computed(() => training.value.clockMode === 'open_close' && training.value.currentPhase === 'open' ? '按当日开盘价成交' : '按当日收盘价成交')
// 统一下单面板的条件单列表：挂单全部列出（多挂单支持），已终结单只保留最近 6 条供回看
const pendingOrders = computed(() => snapshot.value.orders.filter(order => order.status === 'pending'))
const recentFinishedOrders = computed(() => snapshot.value.orders.filter(order => order.status !== 'pending').slice(-6).reverse())
const orderStatusLabel: Record<OrderView['status'], string> = { pending: '待触发', filled: '已成交', cancelled: '已撤单', expired: '已过期', rejected: '已拒绝' }
function orderTitle(order: OrderView): string {
  return `${order.side === 'buy' ? '买入' : '卖出'} ${order.orderType === 'limit' ? '限价' : '止损'}`
}
function orderDirectionLabel(order: OrderView): string {
  return orderTriggerDirection(order) === 'up' ? '上触' : '下触'
}
// 触发方向实时提示（V1.2.5 语义：到价才触发，方向按触发价与当前阶段价的相对位置推断）——
// 挂单前就告诉用户这笔单在等哪个方向，避免"还没到价就成交"的意外
const phasePriceNow = computed<number | null>(() => training.value.currentPhase === 'open' ? training.value.currentOpen : training.value.currentClose)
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
          <template v-else-if="maskedTime">剩余未推进 <strong>{{ training.random?.remainingBars ?? '--' }}</strong> 根 K 线</template>
          <template v-else>当前 <strong>{{ training.currentDate }}</strong></template>
          <span v-if="training.clockMode === 'open_close'" class="phase-tag">{{ training.currentPhase === 'open' ? '开盘阶段' : '收盘阶段' }}</span>
        </div>
        <div class="timeframe-tabs" role="tablist" aria-label="K线周期">
          <button v-for="item in (['1D', '1W', '1M'] as Timeframe[])" :key="item" role="tab" :aria-selected="tf === item" :class="{ selected: tf === item }" @click="tf = item">{{ item === '1D' ? '日K' : item === '1W' ? '周K' : '月K' }}</button>
        </div>
        <!-- CHART-INVERT-01 多空反转：纯视图开关，默认关不持久化；副图窗格由主图/副图左上角切换器管理。 -->
        <div class="indicator-toggles" role="group" aria-label="图表视图开关">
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
            <span>当前 <strong>{{ revealInfo !== null ? (revealInfo.currentDate ?? revealInfo.startDate) : maskedTime ? '******' : training.currentDate }}</strong></span>
            <span>计划结束 {{ revealInfo !== null ? revealInfo.plannedEnd : maskedTime ? '******' : training.plannedEnd }}</span>
            <span>时长 {{ tierLabel }}</span>
            <span v-if="legacyDrawingNotice" class="legacy-drawing-notice">{{ legacyDrawingNotice }}</span>
          </div>
        </details>
      </div>
      <div class="training-actions">
        <button class="ghost-button draw-toolbar-toggle" :class="{ active: toolbarVisible }" :aria-pressed="toolbarVisible" title="显示/隐藏划线工具（可拖拽悬浮面板）" @click="toggleToolbar"><Pencil :size="14" />划线</button>
        <button class="ghost-button data-refresh-btn" :class="{ 'is-updating': dataUpdating, attention: dataStatus?.freshness?.state === 'stale' && !dataUpdating, 'flash-ok': miniFlash === 'ok', 'flash-fail': miniFlash === 'fail' || !!dataRefreshError }" :disabled="dataUpdating" :title="miniTitle" :aria-label="`日线数据更新：${miniTitle}`" @click="onMiniRefresh">{{ miniLabel }}</button>
        <button class="ghost-button compact-icon-button" title="刷新图表" aria-label="刷新图表" :disabled="loading" @click="load"><RefreshCw :size="14" /></button>
        <button class="ghost-button compact-icon-button" title="回到最新K线" aria-label="回到最新K线" :disabled="loading" @click="chartRef?.resetView()"><SkipForward :size="14" /></button>
        <button class="advance-button" :disabled="loading || legacyRawLocked || snapshotBlocked || training.status !== 'running'" title="推进下一日（空格）" @click="advance"><StepForward :size="14" />推进下一日</button>
        <template v-if="training.status === 'running'">
          <button class="ghost-button" :disabled="loading || preparingRecording || legacyRawLocked" @click="requestEnd('settle')">提前结算</button>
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
      <span v-if="!miniFeedback" class="shortcut-hint" title="空格：推进下一日；[ / ]：日周月周期；Home：回到最新；↑ / ↓：缩放；Shift+← / →：平移视图；Del：删除选中画线；B / S：买入卖出；Ctrl+Z / Ctrl+Y：撤销重做。输入、弹窗和画线取点期间部分快捷键暂停。">空格 下一日 · [ ] 周期 · Home 最新 · ↑↓ 缩放 · Shift←→ 平移 · Del 删线</span>
      <span v-if="loading" class="loading-dot">处理中</span>
      <span v-if="chartViewport.visibleDate" class="viewport-date chart-date-status">{{ displayedTimeframe === '1D' ? '可见至' : displayedTimeframe === '1W' ? '右端周K' : '右端月K' }} {{ viewportDateText(chartViewport.visibleDate) }}</span>
      <span v-if="chartViewport.latestDate && chartViewport.latestDate !== chartViewport.visibleDate" class="viewport-date latest-date">{{ displayedTimeframe === '1D' ? '末根' : displayedTimeframe === '1W' ? '最新周K' : '最新月K' }} {{ viewportDateText(chartViewport.latestDate) }}</span>
      <span class="view-count" title="当前同屏K线根数 / 同屏上限">{{ visibleCount }} / {{ MAX_VISIBLE_BARS }} 根</span>
    </section>



    <section class="training-grid" :inert="preparingRecording">
      <div class="chart-panel">
        <p v-if="formulaStatusText" class="formula-chart-status" role="status">{{ formulaStatusText }}</p>
        <KlineChart
          ref="chartRef" :bars="bars" :trades="snapshot.trades" :orders="snapshot.orders"
          :cost-price="account.costPrice" :chart-cost-price="chartCostPrice"
          :current-price="training.currentPhase === 'open' ? training.currentOpen : training.currentClose"
          :previous-close="previousClose"
          :drawing-price-basis="drawingPriceBasis"
          :timeframe="displayedTimeframe" :has-more-bars="hasMoreBars" :fetch-earlier="fetchEarlier"
          :draw-tool="drawTool" :multi-select="multiSelectMode"
          :magnet="magnet" :saved-drawings="initialDrawings" :all-drawings="allDrawings" :training-id="training.id"
          :hide-dates="axisDateHidden" :date-shift-days="axisDateShiftDays"
          :price-mirror="priceMirror"
          :formula-lines="formulaLines" :formula-config-version="formulaConfigVersion" :pane-selection="chartPaneSelection"
          :ruler-request="rulerRequest"
          @bars-extended="onFormulaBarsExtended"
          @chart-capture="recording.capture" @operation="recording.operation" @capture-error="recording.fail"
          @visible-count="visibleCount = $event"
          @viewport-dates="chartViewport = $event"
          @tool-change="drawTool = $event"
          @drawings-change="onDrawingsChange" @history-change="historyState = $event" @panel-change="textPanelOpen = $event"
          @ruler-change="rulerActive = $event"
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
          <input v-model="marketReason" type="text" maxlength="500" aria-label="市价成交理由" placeholder="成交理由（选填）" :disabled="loading || legacyRawLocked || training.status !== 'running'" />
          <div class="trade-actions">
            <button class="trade-action buy" :disabled="loading || preparingRecording || legacyRawLocked || snapshotBlocked || training.status !== 'running'" @click="trade('buy')">买入</button>
            <button class="trade-action sell" :disabled="loading || preparingRecording || legacyRawLocked || snapshotBlocked || training.status !== 'running'" @click="trade('sell')">卖出</button>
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
          <button class="ghost-button order-submit" :disabled="loading || orderTrigger === null || legacyRawLocked || snapshotBlocked || training.status !== 'running'" @click="placeOrder">提交条件单</button>
        </div>

        <div v-if="training.ordersEnabled" class="order-list">
          <div v-for="order in pendingOrders" :key="order.id" class="order-item">
            <span class="order-item-side" :class="order.side">{{ orderTitle(order) }}</span>
            <span class="order-item-detail">{{ orderDirectionLabel(order) }}触发 {{ order.triggerPrice.toFixed(2) }} · {{ order.shares }} 股</span>
            <button class="ghost-button order-cancel" :disabled="loading" @click="cancelOrder(order.id)">撤单</button>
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
          <span class="strip-drag-handle" title="拖动移动工具条" aria-hidden="true" @pointerdown="onStripDragStart" @pointermove="onStripDragMove" @pointerup="onStripDragEnd" @pointercancel="onStripDragEnd"><GripVertical :size="13" /></span>
          <button v-for="tool in favoriteTools" :key="tool.name" class="strip-tool" :class="{ active: drawTool === tool.name }" :title="tool.label" :aria-label="tool.label" :disabled="initialDrawings === null || textPanelOpen" @mousedown.prevent @click="drawTool = drawTool === tool.name ? null : tool.name"><ToolGlyph :tool="tool" /></button>
          <button class="strip-tool" :class="{ active: rulerActive }" :aria-pressed="rulerActive" title="价格尺：左击主图任意两点；区间统计请按住右键拖动" aria-label="价格尺" :disabled="!!drawTool || multiSelectMode" @click="togglePriceRuler">尺</button>
          <button class="strip-expand" title="展开全部划线工具与常用工具自定义" aria-label="展开全部划线工具" @click="setToolbarMode('panel')"><ChevronDown :size="14" /></button>
        </div>
        <div v-show="toolbarVisible && toolbarMode === 'panel'" class="draw-toolbar is-floating" :class="{ 'is-collapsed': toolbarCollapsed, 'has-other-tools': otherToolsExpanded || customizingTools, 'is-customizing': customizingTools, 'is-pinned': toolbarPinned, 'has-custom-size': !!toolbarSize && !toolbarCollapsed }" :style="toolbarStyle" @keydown="onToolbarKeydown">
          <div class="drawing-toolbar-heading" @pointerdown="onToolbarDragStart" @pointermove="onToolbarDragMove" @pointerup="onToolbarDragEnd" @pointercancel="onToolbarDragEnd">
            <span class="toolbar-drag-handle" :title="toolbarPinned ? '固定中，拖动已锁定' : '拖动移动工具面板'" aria-hidden="true"><GripVertical :size="13" /></span>
            <button class="tool-collapse" :disabled="customizingTools" :title="toolbarCollapsed ? '展开画线工具条' : '折叠画线工具条'" :aria-label="toolbarCollapsed ? '展开画线工具条' : '折叠画线工具条'" :aria-expanded="!toolbarCollapsed" @click="toolbarCollapsed = !toolbarCollapsed"><ChevronDown v-if="toolbarCollapsed" :size="14"/><ChevronUp v-else :size="14"/></button>
            <span>常用工具</span>
            <button v-if="customizingTools" class="tool-reset" title="恢复默认常用工具" aria-label="恢复默认常用工具" @click="updateFavoriteTools([...DEFAULT_FAVORITE_TOOLS])"><RotateCcw :size="13"/></button>
            <button class="tool-customize-toggle" :class="{ active: customizingTools }" :aria-pressed="customizingTools" :disabled="textPanelOpen" @click="toggleToolCustomization"><Check v-if="customizingTools" :size="13"/><Settings2 v-else :size="13"/>{{ customizingTools ? '完成自定义' : '自定义常用' }}</button>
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
        <button class="trade-action buy" :disabled="finishingSession" @click="confirmEnd">{{ endAction === 'abandon' ? '确认放弃' : '确认结算' }}</button>
        <button class="ghost-button" :disabled="finishingSession" @click="recording.exportFile">导出录像</button>
        <button class="ghost-button" :disabled="finishingSession" @click="endAction = null">继续训练</button>
      </div>
    </div>
    <div v-else-if="settledView" class="settle-mask" role="dialog" aria-modal="true" aria-label="训练结算" @keydown.stop>
      <div class="settle-panel">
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
          <button class="trade-action buy" :disabled="finishingSession" @click="backToLauncher">完成，返回首页</button>
          <button class="ghost-button" :disabled="finishingSession" @click="finishSessionAndOpenHistory">查看历史成绩单</button>
          <button class="ghost-button" :disabled="finishingSession" @click="retrain">重新训练</button>
          <button class="ghost-button" :disabled="loading || !recording.ready.value || (recording.finalized.value && !recording.hasRetainedFile.value)" @click="recording.exportFile">导出本场录制</button>
          <button class="ghost-button" @click="settledView = null">留在当前界面</button>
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
          <button class="trade-action buy" :disabled="revealing" @click="confirmReveal">确认显示</button>
          <button class="ghost-button" :disabled="revealing" @click="revealDialogOpen = false">取消</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* CHART-INVERT-01 多空反转开关已并入副图开关组复用全局 .indicator-toggle（用户 2026-10-28
   验收整改：与 KDJ 同色同间距）；本页不再持有独立开关样式 */
/* Keep the account, trade controls and drawing tools visible together at short desktop heights. */
.trade-panel { padding: 12px; }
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
  .draw-toolbar { margin-top: 8px; }
}
@media (max-height: 680px) {
  .trade-panel { padding-top: 8px; padding-bottom: 8px; }
  .equity-block { padding-top: 4px; padding-bottom: 4px; }
  .account-stats { row-gap: 4px; padding-top: 4px; padding-bottom: 4px; }
  .panel-divider { margin-bottom: 4px; }
  .weight-grid { margin-top: 4px; margin-bottom: 4px; }
  .shares-row { margin-bottom: 3px; }
  .draw-toolbar { margin-top: 4px; }
}
/* M7-02 随机模式：标题行（标题＋徽标）与徽标样式（双主题，沿 phase-tag 胶囊风格） */
.title-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
/* RF-05 密码输入式遮蔽标题：等宽星号弱化长度侧信道 */
.masked-title { font-variant-numeric: tabular-nums; letter-spacing: 1px; }
/* 2026-12-05：竖长条划线工具（默认形态）——只列常用工具，可拖动；展开按钮打开完整矩形面板 */
.draw-toolbar-strip { position: fixed; z-index: 60; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px 5px; border-radius: 10px; background: var(--material-float-bg, #fff); border: 1px solid var(--hairline, rgba(15, 23, 42, .08)); box-shadow: var(--shadow-float, 0 12px 32px rgba(15, 23, 42, .18)); -webkit-backdrop-filter: blur(var(--material-blur, 0px)) saturate(var(--material-saturate, 100%)); backdrop-filter: blur(var(--material-blur, 0px)) saturate(var(--material-saturate, 100%)); }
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
.recording-feedback { position: absolute; right: 0; top: 28px; z-index: 30; max-width: min(360px, 70vw); padding: 8px; white-space: normal; overflow-wrap: anywhere; background: var(--surface-background, #fff); border: 1px solid var(--surface-border, #dfe5eb); border-radius: 4px; }
.shortcut-hint { flex: 0 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: var(--font-size-xs); }
.keep-recording { display: flex; align-items: center; gap: 8px; margin: 12px 0; font-size: var(--font-size-lg); }
.legacy-raw-banner { margin: 8px 16px 0; padding: 8px 12px; border: 1px solid #e0b44c; border-radius: 6px; background: #fdf6e3; color: #7a5b12; font-size: var(--font-size-sm); line-height: 1.5; }
.snapshot-banner { border-color: #b58a2b; }
.snapshot-banner.snapshot-blocked { border-color: #c05b4d; background: #fdf0ed; color: #8a3528; }
:global(body.dark .snapshot-banner.snapshot-blocked){ border-color: #a3483a; background: #2d1a16; color: #e69b8d; }
:global(body.dark .legacy-raw-banner){ border-color: #8a6d1d; background: #2e2612; color: #d9b45c; }
.legacy-drawing-notice { white-space: normal; line-height: 1.5; }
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
.formula-chart-status { margin: 2px 10px 4px; font-size: var(--font-size-xs); color: var(--text-secondary, #51637a); overflow-wrap: anywhere; }
</style>
