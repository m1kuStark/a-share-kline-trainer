<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch, type CSSProperties } from 'vue'
import { init, dispose, utils, registerIndicator, getSupportedIndicators, type Chart, type IndicatorCreate, type DataLoadMore, type KLineData, type OverlayCreate, type OverlayCreateFiguresCallbackParams, type OverlayEvent, type Overlay, type Coordinate, type Point } from 'klinecharts'
import '../overlays'
import '../indicators'
import { setIndicatorBarPalette } from '../indicators'
import { builtinLineStyles, chartPalette, chartStyles, themedDirectionColor, theme, themeState } from '../theme'
import { appKdjSubchart, appVolSubchart, appMacdSubchart, appKlinePopMotion } from '../appSettings'
import { createKlinePop, popTargets, type PopFeed } from '../klinePop'
import { fxGateAllows } from '../fx'
import { trainingSettingsOpen } from '../settingsPanel'
import { formulaStudioOpen } from '../formulaStudioPanel'
import { BUILTIN_SUB_INDICATORS, selectMainIndicator, selectSubIndicator, type ChartPaneSelection, type MainIndicatorSelection, type SubIndicatorSelection } from '../chartIndicators'
import { formulaLibrary } from '../formulaLibraryChanges'
import { fitSubcharts } from '../chartVisibility'
import { clampPaneMenuToViewport, paneResizeGeometryMatches, paneSelectorLegendOffset, PANE_MENU_ANCHOR_GAP, PANE_MENU_MAX_HEIGHT, PANE_MENU_WIDTH, type PaneMenuPlacement, type PaneResizeGeometry } from '../chartPaneLayout'
import type { Bar, OrderView, Timeframe, TradeView } from '../api'
import { orderTriggerDirection } from '../api'
import { DrawingHistory, serializeDrawings, applyDrawingPrices, type Drawing } from '../drawingState'
import { adoptDrawings, advanceRenderedBasis, isDrawingPriceBasis, projectDrawings, sameDrawingPriceBasis, type DrawingPriceBasis } from '../drawingPriceBasis'
import { mirrorBar, mirrorBars, mirrorDrawings, mirrorPrice, unmirrorDrawings, unmirrorPrice } from '../priceMirror'
import { VIEWPORT_CAPTURE_THROTTLE_MS, buildChartCapture, captureView, mergePeriodDrawings, toCaptureBars, type CaptureSourceBar } from '../recording/chartCapture'
import { MASKED_DATE_TEXT, presentableDateString, revealedTickTimestamp } from '../randomDatePresentation'
import type { ChartCapture } from '../recording/types'
import type { Action, JsonValue } from '../recording/types'
import { drawingOperationParams, hasUnreportedMove, markDrawingReported, syncReportedDrawings, type ReportedDrawings } from '../recording/drawingOperations'
import { DRAW_TOOLS } from '../drawTools'
import { loadToolStylePreferences } from '../toolFavorites'
import { MAX_VISIBLE_BARS, CHART_RIGHT_MARGIN_PX, initialSubchartHeight } from '../chartNavigation'
import { nearestIndexByTimestamp, replayRestoreScrollDistance, replayRightOffsetBars, type ReplayViewport } from '../recording/replayViewport'
import TradeMarkers from '../TradeMarkers.vue'
import { exactBar, tradePeriodTimestamp } from '../tradeMarkerLayout'
import ChartQuote from './ChartQuote.vue'
import PriceRuler from './PriceRuler.vue'
import { resolveRulerSnap, type RulerPoint } from '../priceRuler'
import RangeMeasurement from './RangeMeasurement.vue'
import { calculateTwoPointMeasurement, type StatisticsBar } from '../chartStatistics'
import { appMaSettings, maWarmup } from '../maSettings'
import { registerDrawingOverlays } from '../drawingOverlays'
import { drawingFigureGeometry } from '../drawingGeometry'
import { builtInGeometry, pointInPolygon, segmentInRect } from '../builtInGeometry'
import { decorateAxisLabel, withWeekday } from '../dateLabels'
import { formatHoverCard, hasPhasePrice, includePhasePriceRange, phasePriceColor, HOVER_CARD_DWELL_MS, type HoverCardModel } from '../phasePrice'
import { formulaHeaderBottom, formulaReadout, formulaReadoutHeight, formulaSubRange } from '../formulaHeader'
import { paintPriceGaps, remainingPriceGaps } from '../priceGaps'
import { buildPlotRows, paintFormulaRows, plotColor, plotLayers, type PlotRow, type PaintPoint } from '../formulaPlot'
import { formulaIndicatorName, formulaPaneIdsOf, isFormulaIndicatorName, paneHeightsForCapture, type FormulaChartRender } from '../formulaIndicators'
import { protectAutomaticPriceRange } from '../chartYAxisFit'
import { formulaPaneBindings, formulaPaneFailures, formulaPaneNotices } from '../formulaStudio'
import { confirmAction } from '../confirm'

registerDrawingOverlays()

// THEME-CUSTOM-01：MACD 柱配色由本组件注入（indicators.ts 保持零外部依赖，供隔离加载器执行）
setIndicatorBarPalette(chartPalette())

const props = withDefaults(defineProps<{
  bars: Bar[]
  /** 仅本次被接受的运行中训练推进可携带日期。 */
  advanceDate?: string | null
  weekCloses?: readonly string[]
  labelOnly?: boolean
  symbolCode?: string | null
  symbolName?: string | null
  advancePhase?: 'open' | 'close' | null
  clockMode?: 'close_only' | 'open_close'
  trades: TradeView[]
  costPrice: number | null
  chartCostPrice?: number | null
  /** 当前训练阶段的成交价。开盘阶段只显示价位线，不把当日完整 OHLC 注入图表。 */
  currentPrice?: number | null
  openingPhase?: boolean
  /** 阶段成交价相对的实际前收；由训练页使用独立日线序列计算。 */
  previousClose?: number | null
  /** 当前训练中的条件单，仅在价格轴绘制触发点。 */
  orders?: OrderView[]
  timeframe?: Timeframe
  defaultCount?: number
  /** 是否还有更早历史可动态加载（初始窗口） */
  hasMoreBars?: boolean
  /** 视窗移到已加载窗口之前时取更早历史（每批独立请求） */
  fetchEarlier?: (before: string, count: number, timeframe: Timeframe) => Promise<{ bars: Bar[]; hasMore: boolean }>
  /** 当前画线工具（null＝默认模式）：画线模式下框选手势与 Space/B/S 热键被隔离 */
  drawTool?: string | null
  /** 多选模式：主图空白处框选拖拽变为划线批量选中（不缩放 K 线），平移与键盘缩放不受影响 */
  multiSelect?: boolean
  savedDrawings?: Drawing[] | null
  /** 全周期画线持久面（周期隔离口径＝显示层过滤，用户 2026-10-19 拍板）：显示与撤销史仍按本周期
   *  过滤；仅录像 captureState 取他周期子集并入持久面（回放按录像时周期与样式还原显示） */
  allDrawings?: Drawing[] | null
  magnet?: 'normal' | 'weak_magnet' | 'strong_magnet'
  /** 只读展示（录制回放）：保存画线照常显示，但禁全部编辑写入口、右键菜单与图形拖动；平移/缩放/十字线不受影响 */
  readOnly?: boolean
  /** 独立预览实例（V14-PREVIEW-03）：不注册 window/document 级监听、不 Teleport 到宿主槽位、
   *  不外发 chartCapture 与 operation、不写画线历史；训练页不传该开关，行为一字不变 */
  standalone?: boolean
  /** 回放视窗（录制检查点）：feed 完成布局后按时间戳恢复右侧锚点、barSpace 与语义窗格高度；
   *  ReplayViewport 额外携带瞬态右侧空隔（rightOffsetBars）——重挂恢复不得丢掉重挂前的
   *  右侧空白预留（REPLAY-VIEWPORT-01：scrollToTimestamp 只钉锚点到右缘会吃掉 80px 空白，
   *  与普通跨日 init 重锚的实时位不一致，跨界即画面大平移＋空白突变） */
  replayView?: ReplayViewport
  /** 画线前复权基准（已发生权息累计仿射变换，随 bars 同源到达）：缺省＝不启用基准投影（旧行为） */
  drawingPriceBasis?: DrawingPriceBasis | null
  /** 交易标记笔记的本轮训练隔离键 */
  trainingId?: number
  /** RF2-02 随机时间遮蔽：true＝隐藏日期呈现（X 轴刻度空文本；十字线/悬浮卡日期星号遮蔽），训练页随眼睛按钮联动 */
  hideDates?: boolean
  /** RF2-02 揭示态常量差换算：真实日期＝呈现时间戳＋N 天（0＝原样呈现；与 SessionReplay 的 realDateOf 同法） */
  dateShiftDays?: number
  /** CHART-INVERT-01 多空反转（视图层镜像）：true＝全部 K 线按 p′=2P₀−p 镜像显示（P₀＝本会话
   *  首次启用时已加载序列首根收盘价，冻结不重算）。纯视图：capture/emit/画线持久面/标记数据
   *  全部走真实价，镜像只发生在 chart feed 前最后一跳与渲染锚定（displayValue）。 */
  priceMirror?: boolean
  /** M9-04C 公式图表线（父级对当前 bars 求值，按 timestamp 对齐）：主图挂 candle_pane，副图每公式一个 pane */
  formulaLines?: FormulaChartRender[]
  /** 公式库/配置版本：变化时重建公式指标（数据推进走 override 路径，不重建 pane） */
  formulaConfigVersion?: number
  /** M9-IDE-02 主图/副图指标选择：null＝回放/旧口径（应用偏好＋全部已启用公式） */
  paneSelection?: ChartPaneSelection | null
  mainHidden?: boolean
  /** 价格尺外部触发计数（工具栏入口）：每次自增切换一次 */
  rulerRequest?: number
}>(), { chartCostPrice: null, currentPrice: null, orders: () => [], timeframe: '1D' as Timeframe, defaultCount: 150, hasMoreBars: false, drawTool: null, multiSelect: false, readOnly: false, standalone: false, hideDates: false, dateShiftDays: 0, priceMirror: false, formulaLines: () => [], formulaConfigVersion: 0, paneSelection: null, rulerRequest: 0 })

const emit = defineEmits<{ subchartsChange: [boolean]; visibleCount: [number]; toolChange: [string | null]; drawingsChange: [Drawing[]]; historyChange: [{ undo: boolean; redo: boolean }]; panelChange: [boolean]; rulerChange: [boolean]; panChange: [boolean]; viewportDates: [{ visibleDate: string | null; latestDate: string | null; atLatest: boolean }]; chartCapture: [ChartCapture]; captureError: [string]; operation: [{ action: Action; params?: JsonValue }]; barsExtended: [Bar[]] }>()
const host = ref<HTMLElement | null>(null)
type RuntimeOverlay = Overlay & { isDrawing(): boolean; forceComplete(): void }
type ConvertFilter = Parameters<Chart['convertToPixel']>[1]
type RuntimeChart = Omit<Chart, 'getOverlays' | 'convertToPixel' | 'convertFromPixel'> & {
  getOverlays(filter?: Parameters<Chart['getOverlays']>[0]): RuntimeOverlay[]
  convertToPixel(point: Partial<Point>, filter?: ConvertFilter): Partial<Coordinate>
  convertToPixel(points: Partial<Point>[], filter?: ConvertFilter): Partial<Coordinate>[]
  convertFromPixel(point: Partial<Coordinate>, filter?: ConvertFilter): Partial<Point>
  convertFromPixel(points: Partial<Coordinate>[], filter?: ConvertFilter): Partial<Point>[]
}
let chart: RuntimeChart | null = null
const maHistoryError = ref('')
function applyMaSettings(): void {
  const active = appMaSettings.value.lines.filter(line => line.period > 0)
  chart?.overrideIndicator({ name: 'MA', paneId: 'candle_pane', shortName: props.paneSelection?.main.kind === 'formula' ? '' : 'MA', visible: active.length > 0 && (!props.paneSelection || props.paneSelection.main.kind === 'ma'),
    calcParams: active.map(line => line.period), styles: { lines: active.map(line => ({ color: line.color })) } })
  maHistoryError.value = ''
  queueMicrotask(ensureMaHistory)
}
// 同屏最多840根，更早历史按需加载；窄窗口允许亚像素柱宽。
const MIN_COUNT = 1
const MAX_COUNT = MAX_VISIBLE_BARS
// 独立预览实例（V14-PREVIEW-03）：指针手势挂图表宿主而不是 window——独立实例不注册 window/document 级监听。
// 非独立实例（训练页）仍挂 window：录像的 pointerup 兜底依赖全局监听，行为一字不变。
let pointerHost: HTMLElement | null = null
const RIGHT_MARGIN = CHART_RIGHT_MARGIN_PX
// klinecharts 默认单根柱宽上限 50px（barSpaceLimit.max），框选少于约 18 根时请求的柱宽超限被静默忽略成平移；
// 提高到 300 以支持"选中几根就放大到铺满"（依赖钉定的 klinecharts 10.0.3 内部结构，升级需复查）
const BAR_SPACE_MAX = 300
const LOAD_CHUNK_BARS = 300
let crossIndex = -1
let selecting = false
let paneResizePointerId: number | null = null
let selectStartX = 0
let hostRect: DOMRect | null = null
// 框选绘图区边界（每次框选启动时计算）：水平止于价格轴左缘、垂直止于时间轴上缘——
// 价格轴/时间轴是 K 线图外部的坐标轴，选中框与选点坐标不得侵入（用户 D1 验收反馈）
let plotBounds: { right: number; top: number; bottom: number } | null = null
// 组件内持有累进后的全量数据（初始窗口 + 动态加载的更早历史）
let loadedData: KLineData[] = []
let hasMoreForward = false
let loadingForward = false
let journeyEarlierPending = 0
let dataVersion = 0
// CHART-INVERT-01 多空反转：真实序列 loadedData 是唯一事实源（capture/emit/画线持久面/标记数据
// 全走真实价）；镜像基准 P₀ 首次启用时惰性解析，之后冻结至组件卸载（补历史不重算，防整体跳变）。
let mirrorBasisP0: number | null = null
/** 镜像态的 P₀；未启用或数据未就绪返回 null（一切保持真实价路径） */
function activeMirrorBasis(): number | null {
  if (!props.priceMirror || !loadedData.length) return null
  if (mirrorBasisP0 === null) mirrorBasisP0 = loadedData[0]!.close
  return mirrorBasisP0
}
/** chart feed 前的最后一跳：镜像态喂显示序列（镜像 K 线），否则喂真实序列本体 */
function chartFeedData(): KLineData[] {
  const basis = activeMirrorBasis()
  return basis === null ? loadedData : mirrorBars(loadedData, basis)
}
/** 渲染锚定：真实价 → 镜像显示域（B/S 标记/成本线/阶段价线/挂单标记像素锚定共用） */
function displayValue(price: number): number {
  const basis = activeMirrorBasis()
  return basis === null ? price : mirrorPrice(price, basis)
}
const drawingHistory = new DrawingHistory()
// 画线数值所属的前复权基准（DRAW-02）：恢复时按各画线存储基准投影/采用当前基准；
// 喂新K线基准变化时，先按旧基准捕获画线，喂完统一投影到新基准。null＝基准未知（prop 未
// 接线或只读回放），一切保持旧行为，绝不二次复权。
let renderedBasis: DrawingPriceBasis | null = null
// 周期面重建判定（M2-DRAWING-01 缺陷①）：上一喂入周期与当前不同（含挂载首喂 null）
// 才重建图表面；普通推进（同周期新K线）不清撤销历史（drawing-persistence.md 成文契约）
let fedTimeframe: Timeframe | null = null
type PhaseMark = { price: number; color: string }
let phaseShown: PhaseMark | null = null
let phaseHold: PhaseMark | null = null
let phaseTarget: PhaseMark | null = null
const pop = createKlinePop({ onEnd: releasePhaseHold })
function popFeed(): PopFeed { return { trainingId: props.trainingId, timeframe: props.timeframe, priceMirror: props.priceMirror } }
let previousPopFeed: PopFeed | null = null
function currentDrawingPriceBasis(): DrawingPriceBasis | null {
  return props.readOnly || !isDrawingPriceBasis(props.drawingPriceBasis) ? null : { ...props.drawingPriceBasis }
}
function configuredOverlayStyle(name: string): OverlayCreate['styles'] | undefined {
  if (typeof localStorage === 'undefined') return undefined
  const preference = loadToolStylePreferences(localStorage)[name]
  if (!preference) return undefined
  return { line: { color: preference.color, size: preference.size, style: preference.style === 'solid' ? 'solid' : 'dashed', dashedValue: preference.style === 'dotted' ? [2, 4] : [4, 4] } }
}
function configuredOverlayText(name: string): Record<string, unknown> | undefined {
  if (typeof localStorage === 'undefined' || name !== 'textAnnotation') return undefined
  const preference = loadToolStylePreferences(localStorage)[name]
  return preference ? { color: preference.textColor, size: preference.textSize } : undefined
}
let restoringDrawings = false
let restoredDrawings = false
let disposed = false
const markerRevision = ref(0)
const markerWidth = ref(0)
const orderTooltip = ref<{ x: number; y: number; text: string } | null>(null)
// M6-03 悬浮信息卡（candle-percent-hover 矩阵 v2，用户 2026-10-05 验收拍板）：
// 指针停留同一根 K 线 ≥1000ms 显示（通达信参照）；移到另一根＝隐藏并重计时；离开图表
// 立即隐藏；键盘十字线＝明确意图，立即显示无延时。纯展示层：hoverCard 只进 DOM，
// 不 emit、不写 localStorage/录像/布局/画线等任何持久层；pointer-events:none
// 不拦截框选/拖拽/画线/键盘十字线。内容与涨幅口径＝phasePrice.formatHoverCard（冻结 oracle）。
interface HoverCardState { x: number; y: number; model: HoverCardModel }
const hoverCard = ref<HoverCardState | null>(null)
const quoteIndex = ref<number | null>(null)
// Scrolling and history prepends reproject the crosshair without a pointer event.
let quotePointer: { x: number; y: number } | null = null
const quote = computed(() => {
  markerRevision.value
  props.hideDates; props.dateShiftDays
  const last = loadedData.length - 1
  return buildHoverModel(quoteIndex.value ?? last)
})
const periodLabel = computed(() => props.timeframe === '1W' ? '周K' : props.timeframe === '1M' ? '月K' : '日K')
// 训练页状态行提供 #chart-quote-slot：行情条 teleport 进去，避免额外占一行压缩主图高度
// （compact-chart 既有验收口径：主图起始 y 不因新功能变高）。回放页无槽位时内联渲染。
const quoteSlot = ref(false)
onMounted(() => {
  quoteSlot.value = document.getElementById('chart-quote-slot') !== null
})
function chartDateLabel(date: string): string {
  return props.hideDates ? MASKED_DATE_TEXT : presentableDateString(date, props.dateShiftDays)
}
type MeasurementRange = { from: number; to: number }
const measurementRange = ref<MeasurementRange | null>(null)
const measurementTick = ref(0)
function dateFromTimestamp(timestamp: number): string {
  const date = new Date(timestamp)
  const y = date.getFullYear(), m = String(date.getMonth() + 1).padStart(2, '0'), d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
// CHART-MEASURE-03：统计必须跟随**当前周期**的库内数据（周/月K 已由服务端聚合，库 setPeriod 可能再分组），
// 不能用日线 loadedData 的索引去套周/月K；多空反转时逐项反镜像回真实价。
function statisticsBarsSource(): Array<StatisticsBar> {
  if (!chart) return []
  const basis = activeMirrorBasis()
  const list = chart.getDataList() as Array<{ timestamp?: number; open: number; high: number; low: number; close: number; volume?: number; amount?: number }>
  return list.map(bar => {
    const date = typeof bar.timestamp === 'number' ? (barDateByTimestamp.get(bar.timestamp) ?? dateFromTimestamp(bar.timestamp)) : ''
    return {
      ...(basis === null ? bar : mirrorBar(bar, basis)),
      date: datePresentation.hidden ? MASKED_DATE_TEXT : presentableDateString(date, datePresentation.shiftDays),
      volume: bar.volume, amount: bar.amount,
    }
  })
}
const measurementSource = computed(() => { measurementTick.value; return statisticsBarsSource() })
const measurementModel = computed(() => measurementRange.value
  ? calculateTwoPointMeasurement(measurementSource.value, measurementRange.value.from, measurementRange.value.to)
  : null)
const measurementBox = computed(() => {
  measurementTick.value
  const range = measurementRange.value, plot = chart?.getSize('candle_pane', 'main')
  if (!range || !plot || !chart) return null
  // CHART-MEASURE-03：边界对齐到 K 线中心（与十字线竖线同一设计），而不是相邻 K 线的间隙
  const a = chart.convertToPixel({ dataIndex: range.from }, { paneId: 'candle_pane' }).x ?? 0
  const b = chart.convertToPixel({ dataIndex: range.to }, { paneId: 'candle_pane' }).x ?? 0
  const left = Math.max(plot.left, Math.min(a, b)), right = Math.min(plot.left + plot.width, Math.max(a, b))
  const width = Math.max(1, right - left)
  const preferRight = left + width + 12 + 300 <= plot.left + plot.width
  return {
    box: { left, top: plot.top, width, height: plot.height },
    panel: {
      x: preferRight ? Math.max(plot.left, left + width + 12) : Math.max(plot.left, left - 312),
      y: Math.max(plot.top, Math.min(plot.top + 8, plot.top + plot.height - 340)),
    },
  }
})
function closeMeasurement(): void {
  if (measurementRange.value || rulerOn.value) emit('panelChange', false)
  measurementRange.value = null; rulerOn.value = false; rulerPoints.value = []; rulerDrag = null
}
function moveMeasurementEdge(payload: { edge: 'start' | 'end'; clientX: number }): void {
  const range = measurementRange.value, index = statisticsIndex(payload.clientX)
  if (!range || index === null) return
  if (payload.edge === 'start') range.from = Math.max(0, Math.min(index, range.to))
  else range.to = Math.max(range.from, Math.min(index, chart?.getDataList().length ? chart.getDataList().length - 1 : index))
  measurementTick.value += 1
}


type StatisticsGesture = { pointerId: number; index: number }
const statisticsRect = ref<{ left: number; top: number; width: number; height: number } | null>(null)
let statisticsGesture: StatisticsGesture | null = null
let suppressStatisticsContext = false
function closeStatistics(): void {
  if (statisticsGesture) emit('panelChange', false)
  statisticsGesture = null; statisticsRect.value = null
}
function cancelStatisticsGesture(): void { closeMeasurement(); closeStatistics() }
// 统计/测量手势的失焦收尾：训练页沿用 window 失焦（行为一字不变）；
// 独立实例不注册 window 级监听，改挂图表宿主——宿主失焦＝图表的交互上下文丢失（V14-PREVIEW-03）。
let statisticsBlurOnHost = false
onMounted(() => {
  statisticsBlurOnHost = props.standalone
  if (!props.standalone) window.addEventListener('blur', cancelStatisticsGesture)
  else host.value?.addEventListener('blur', cancelStatisticsGesture)
})
onUnmounted(() => {
  if (statisticsBlurOnHost) host.value?.removeEventListener('blur', cancelStatisticsGesture)
  else window.removeEventListener('blur', cancelStatisticsGesture)
})
function statisticsIndex(clientX: number, clamp = true): number | null {
  if (!chart || !host.value) return null
  const plot = chart.getSize('candle_pane', 'main')
  if (!plot) return null
  const x = Math.max(plot.left, Math.min(clientX - host.value.getBoundingClientRect().left, plot.left + plot.width))
  const index = chart.convertFromPixel([{ x }], { paneId: 'candle_pane' })[0]?.dataIndex
  const count = chart.getDataList().length
  if (!clamp && (index === undefined || index < 0 || index >= count)) return null
  return index === undefined || !Number.isFinite(index) || !count ? null : Math.max(0, Math.min(Math.round(index), count - 1))
}

function statisticsHit(event: MouseEvent | PointerEvent): boolean {
  if (props.mainHidden) return false
  if (!chart || !host.value || isOverPaneSeparator(event) || isOverPriceAxis(event.clientX, event.clientY)) return false
  const bounds = host.value.getBoundingClientRect(), plot = chart.getSize('candle_pane', 'main')
  const x = event.clientX - bounds.left, y = event.clientY - bounds.top
  return !!plot && x >= plot.left && x <= plot.left + plot.width && y >= plot.top && y <= plot.top + plot.height
}
function updateStatisticsRect(end: number): void {
  if (!chart || !statisticsGesture) return
  const plot = chart.getSize('candle_pane', 'main')
  if (!plot) return
  const a = chart.convertToPixel({ dataIndex: statisticsGesture.index }, { paneId: 'candle_pane' }).x ?? 0
  const b = chart.convertToPixel({ dataIndex: end }, { paneId: 'candle_pane' }).x ?? 0
  const half = chart.getBarSpace().bar / 2
  const left = Math.max(plot.left, Math.min(a, b) - half), right = Math.min(plot.left + plot.width, Math.max(a, b) + half)
  statisticsRect.value = { left, top: plot.top, width: Math.max(1, right - left), height: plot.height }
}
// Temporary segment: use the same pane, bar series and mirror transform as drawing overlays.
const rulerOn = ref(false), rulerSnap = ref(false), rulerPoints = ref<RulerPoint[]>([])
// 工具栏入口：外部自增 rulerRequest 即切换价格尺；开关状态回抛给工具栏做按下态。
watch(() => props.rulerRequest ?? 0, value => { if (value > 0) toggleRuler() })
watch(rulerOn, value => { emit('rulerChange', value) })
let rulerDrag: { index: number; pointerId: number } | null = null
const rulerPane = { paneId: 'candle_pane', absolute: true } as const
const rulerPlot = computed(() => rulerOn.value ? chart?.getSize('candle_pane', 'main') : null)
const projectedRuler = computed(() => rulerPoints.value.map(p => {
  const pixel = chart!.convertToPixel({ dataIndex: p.position, value: displayValue(p.price) }, rulerPane)
  return { ...p, x: pixel.x!, y: pixel.y! }
}))
function toggleRuler(): void {
  if (props.mainHidden) return
  const activate = !rulerOn.value
  closePanels()
  if (activate) { rulerOn.value = true; hideHoverCard(); emit('panelChange', true); host.value?.focus({ preventScroll: true }) }
}
function rulerPointAt(event: PointerEvent): RulerPoint | null {
  const plot = rulerPlot.value, rect = host.value?.getBoundingClientRect()
  if (!chart || !plot || !rect) return null
  const x = Math.max(plot.left, Math.min(plot.left + plot.width - 1, event.clientX - rect.left))
  const y = Math.max(plot.top, Math.min(plot.top + plot.height - 1, event.clientY - rect.top))
  const point = chart.convertFromPixel([{ x, y }], rulerPane)[0]
  if (point?.dataIndex === undefined || point.value === undefined || !Number.isFinite(point.value)) return null
  const i = point.dataIndex, centre = chart.convertToPixel({ dataIndex: i }, rulerPane).x!, width = chart.getBarSpace().bar
  const basis = activeMirrorBasis(), bar = chart.getDataList()[i]
  if (rulerSnap.value && bar) {
    const real = basis === null ? bar : mirrorBar(bar, basis)
    const candidates = ([['开',real.open],['高',real.high],['低',real.low],['收',real.close]] as const)
      .map(([field,price]) => ({ field, price, y: chart!.convertToPixel({ value: displayValue(price) }, rulerPane).y! }))
    const snap = resolveRulerSnap(candidates, y, x - centre, width, point.value)
    if (snap) return { position: i, price: Number(snap.price.toFixed(2)), field: snap.field }
  }
  const price = basis === null ? point.value : unmirrorPrice(point.value, basis)
  return { position: Number((i + (x - centre) / width).toFixed(2)), price: Number(price.toFixed(2)) }
}
// Hit-test only the left button in the host arbiter. The visual dots never own right-click or pan.
function grabRulerPoint(event: PointerEvent): boolean {
  if (rulerPoints.value.length !== 2 || !host.value) return false
  const rect = host.value.getBoundingClientRect()
  const hits = projectedRuler.value.map((p,index) => ({ index, distance: Math.hypot(p.x + rect.left - event.clientX, p.y + rect.top - event.clientY) }))
    .filter(p => p.distance <= 12).sort((a,b) => a.distance - b.distance)
  if (!hits[0]) return false
  rulerDrag = { index: hits[0].index, pointerId: event.pointerId }
  host.value.setPointerCapture(event.pointerId)
  return true
}
function resnapRulerPoints(): void {
  const basis = activeMirrorBasis(), list = chart?.getDataList()
  if (!list) return
  rulerPoints.value = rulerPoints.value.map(p => {
    const i = Math.max(0, Math.min(list.length - 1, Math.round(p.position))), bar = list[i]
    if (!bar) return { ...p, field: undefined }
    const real = basis === null ? bar : mirrorBar(bar, basis)
    const candidates = ([['开',real.open],['高',real.high],['低',real.low],['收',real.close]] as const)
      .map(([field,price]) => ({ field, price }))
    // Toggling snap is an explicit conversion: keep the point's price identity and
    // choose the OHLC value closest to what the user already placed.
    const best = candidates.reduce((a,b) => Math.abs(b.price - p.price) < Math.abs(a.price - p.price) ? b : a)
    return { position: i, price: Number(best.price.toFixed(2)), field: best.field }
  })
}
function toggleRulerSnap(): void {
  rulerSnap.value = !rulerSnap.value
  // Turning snap on converts the points that are already placed. Turning it off keeps
  // their snapped OHLC labels (and prices) until the user moves or edits an endpoint.
  if (rulerSnap.value) resnapRulerPoints()
}
function editRuler(index: number, key: 'price' | 'position', value: number): void {
  const p = rulerPoints.value[index]
  if (p && Number.isFinite(value)) rulerPoints.value[index] = { position: p.position, price: p.price, [key]: Number(value.toFixed(2)) }
}
// 位置钳制用的保守尺寸（≥实际 DOM 尺寸；只影响翻侧/钳制的提前量，不影响正确性）
const HOVER_CARD_W = 150
const HOVER_CARD_H = 132
// 十字线交点右下方偏移：紧贴吸附竖线右侧/指针横线下方，且保证与指针热点区（±12px）垂直分离
const HOVER_CARD_OFFSET = 14
let hoverTimer: ReturnType<typeof setTimeout> | null = null
let hoverPendingIndex: number | null = null
let hoverPendingAnchor: { x: number; y: number } | null = null
function cancelHoverTimer(): void {
  if (hoverTimer !== null) { clearTimeout(hoverTimer); hoverTimer = null }
  hoverPendingIndex = null
  hoverPendingAnchor = null
}
// ===== RF2-02 随机时间遮蔽的日期呈现层（训练页随眼睛按钮联动；回放侧不接线＝原样呈现） =====
// hidden：X 轴刻度文本为空串（轴保留、日期隐藏），十字线/画线端点轴标签与悬浮卡日期用星号
// 遮蔽符（与 RF-05 星号遮蔽同语言）；shiftDays≠0：时间戳/日期串按会话常量差换算成真实日期
// 再呈现（先例＝SessionReplay.realDateOf 的「偏移起始日↔真实起始日」常量差）。经 klinecharts
// setFormatter 注入（Chart 侧 setFormatter 走 _setOptions 全量 layout，含 X 轴刻度重建）。
// 纯函数自 ../randomDatePresentation 引入（M2-RANDOM-AXIS-01 抽出以便单元层锁定语义）。
const datePresentation = { hidden: false, shiftDays: 0 }
// M2-RANDOM-AXIS-01 真实数据锚：已加载 K 线（呈现空间）时间戳集合——揭示态轴刻度只有命中
// 真实 bar 才换算呈现（该 bar 的真实交易日）；klinecharts 对右侧空白越界 dataIndex 的日历日
// 外推刻度无 bar 可锚，不呈现日期（null → 空文本），杜绝揭示出周末/节假日假日期。
let barTimestamps: ReadonlySet<number> = new Set()
// CHART-WEEKDAY-01：轴刻度追加星期需要「时间戳→该位置真实 bar 日期」；只对命中真实 bar 的刻度装饰。
let barDateByTimestamp: ReadonlyMap<number, string> = new Map()
function rebuildBarTimestamps(): void {
  barTimestamps = new Set(loadedData.map(bar => bar.timestamp))
  barDateByTimestamp = new Map(loadedData.filter(bar => typeof (bar as { date?: string }).date === 'string').map(bar => [bar.timestamp, (bar as { date?: string }).date as string]))
}
function applyDateFormatter(): void {
  // 遮蔽只作用于轴/十字线/悬浮的日期文本；其余格式化（价格/量额）不经此路径。
  // 揭示态换算入口 revealedTickTimestamp：非 bar 锚刻度返回 null → 空文本（不造日期）；
  // 遮蔽态（hidden）与经典态（shiftDays=0）行为与本修复前完全一致。
  chart?.setFormatter({
    formatDate: ({ dateTimeFormat, timestamp, template, type }) => {
      if (datePresentation.hidden) return type === 'xAxis' ? '' : MASKED_DATE_TEXT
      const revealed = revealedTickTimestamp(timestamp, barTimestamps, datePresentation.shiftDays)
      if (revealed === null) return ''
      const text = utils.formatDate(dateTimeFormat, revealed, template)
      if (type !== 'xAxis') return text
      const barDate = barDateByTimestamp.get(timestamp)
      const presentedDate = barDate === undefined ? null : datePresentation.shiftDays === 0 ? barDate : presentableDateString(barDate, datePresentation.shiftDays)
      return decorateAxisLabel(text, presentedDate, props.timeframe)
    },
  })
}
watch(() => [props.hideDates, props.dateShiftDays] as const, ([hidden, shiftDays]) => {
  if (datePresentation.hidden === hidden && datePresentation.shiftDays === shiftDays) return
  datePresentation.hidden = hidden
  datePresentation.shiftDays = shiftDays
  // 重设同一闭包即可：Chart 侧 setFormatter 触发全量重绘（X 轴刻度重建、canvas 重画）
  applyDateFormatter()
})
function hideHoverCard(): void { cancelHoverTimer(); hoverCard.value = null; quoteIndex.value = null; quotePointer = null }
// 卡数据源＝组件真实序列 loadedData（训练与只读回放同一路径：回放按回放数据序列计算），
// 计算不受只读门控（只读回放十字线照常可用，卡与十字线同一可用性）。
// INVERT-MARKS-REAL-INFO：镜像态库内是镜像显示序列，卡必须从真实序列取数——交易决策信息
// （开高低收/涨幅）不撒谎；loadedData 与库内 dataList 按索引一一对应（时间戳域镜像不变）。
// RF2-02：日期行先过呈现层（遮蔽期星号、揭示期常量差换算）再进卡，与轴同口径联动。
function buildHoverModel(dataIndex: number): HoverCardModel | null {
  if (!chart) return null
  const list = loadedData as Array<KLineData & { date?: string }>
  const bar = (loadedData as Array<KLineData & { date?: string }>)[dataIndex]
  if (!bar) return null
  const presentedDate = typeof bar.date === 'string' ? chartDateLabel(bar.date) : bar.date
  // CHART-WEEKDAY-01：日K悬浮卡日期追加星期（遮蔽态只呈现星号；周/月K不加）
  const dateText = !datePresentation.hidden && props.timeframe === '1D' && typeof presentedDate === 'string' ? withWeekday(presentedDate) : presentedDate
  return formatHoverCard(
    { ...bar, date: dateText },
    dataIndex > 0 ? list[dataIndex - 1]?.close ?? null : null,
  )
}
// 位置＝十字线交点（吸附 K 线中心的竖线 × 指针横线）右下方（TDX 参照）；右侧空间不足
// 翻左侧；整体钳制在主图绘图区内（不遮价格轴/时间轴），并与指针热点区垂直分离。
function placeHoverCard(anchorX: number, anchorY: number, model: HoverCardModel): HoverCardState {
  const fallback: HoverCardState = { x: anchorX + HOVER_CARD_OFFSET, y: anchorY + HOVER_CARD_OFFSET, model }
  if (!chart) return fallback
  const pane = chart.getSize('candle_pane')
  const xAxis = chart.getSize('x_axis_pane')
  if (!pane || !xAxis) return fallback
  const plotRight = chart.getSize('candle_pane', 'yAxis')?.left ?? pane.width
  const plotTop = pane.top
  const plotBottom = xAxis.top
  let x = anchorX + HOVER_CARD_OFFSET
  if (x + HOVER_CARD_W > plotRight - 4) x = anchorX - HOVER_CARD_OFFSET - HOVER_CARD_W
  x = Math.max(4, Math.min(x, Math.max(4, plotRight - HOVER_CARD_W - 4)))
  let y = anchorY + HOVER_CARD_OFFSET
  y = Math.max(plotTop + 2, Math.min(y, Math.max(plotTop + 2, plotBottom - HOVER_CARD_H - 4)))
  return { x, y, model }
}
// 停留计时以 dataIndex 为键：同一根 K 线内的指针微动只更新锚点（不重置计时），
// 已可见时随十字线实时重摆；移到另一根＝取消计时＋隐藏＋重新计时。
function scheduleHoverCard(dataIndex: number, anchorX: number, anchorY: number): void {
  if (measurementRange.value || rulerOn.value) return
  if (hoverPendingIndex === dataIndex) {
    hoverPendingAnchor = { x: anchorX, y: anchorY }
    if (hoverCard.value) hoverCard.value = placeHoverCard(anchorX, anchorY, hoverCard.value.model)
    return
  }
  cancelHoverTimer()
  if (hoverCard.value !== null) hoverCard.value = null
  hoverPendingIndex = dataIndex
  hoverPendingAnchor = { x: anchorX, y: anchorY }
  hoverTimer = setTimeout(() => {
    hoverTimer = null
    const anchor = hoverPendingAnchor
    if (hoverPendingIndex === null || !anchor) return
    const model = buildHoverModel(hoverPendingIndex)
    if (!model) { hoverPendingIndex = null; hoverPendingAnchor = null; return }
    hoverCard.value = placeHoverCard(anchor.x, anchor.y, model)
  }, HOVER_CARD_DWELL_MS)
}
// 键盘十字线＝明确意图：立即显示（无延时），并取消任何挂起的停留计时
function showHoverCardNow(dataIndex: number, anchorX: number, anchorY: number): void {
  quotePointer = null
  quoteIndex.value = dataIndex
  cancelHoverTimer()
  const model = buildHoverModel(dataIndex)
  hoverCard.value = model ? placeHoverCard(anchorX, anchorY, model) : null
}
// klinecharts v10 onCrosshairChange 订阅：payload＝{ x, y, paneId }（宿主坐标系，仅真实
// 指针十字线更新时派发；键盘路径 executeAction notExecuteAction 不回派，由 moveCrosshair
// 显式调用 showHoverCardNow）。库在指针离开图表/移到坐标轴与分隔条时清除十字线但不派发
// 本事件，隐藏由 mouseleave＋onPointerMove 兜底（不变式：卡可见 ⇔ 十字线存在于同一根）。
function onCrosshairAction(data: unknown): void {
  const crosshair = data as { x?: unknown; y?: unknown } | null | undefined
  if (!crosshair || typeof crosshair.x !== 'number' || typeof crosshair.y !== 'number') { hideHoverCard(); return }
  if (!chart) { hideHoverCard(); return }
  const pane = chart.getSize('candle_pane')
  const xAxis = chart.getSize('x_axis_pane')
  if (!pane || !xAxis) { hideHoverCard(); return }
  const rawIndex = chart.convertFromPixel([{ x: crosshair.x }], { paneId: 'candle_pane' })[0]?.dataIndex
  const list = chart.getDataList()
  if (rawIndex === undefined || !Number.isFinite(rawIndex)) { hideHoverCard(); return }
  // 与库内十字线同口径钳制（setCrosshair 对越界锚点取首/末根）：卡与十字线永不指向不同的 K 线
  const dataIndex = Math.max(0, Math.min(Math.floor(rawIndex), list.length - 1))
  if (dataIndex >= list.length) { hideHoverCard(); return }
  // 锚点 x＝吸附后的 K 线中心（十字线竖线位置），y＝指针横线位置
  const snapped = chart.convertToPixel({ dataIndex }, { paneId: 'candle_pane' })
  const anchorX = Number.isFinite(snapped?.x) ? snapped.x! : crosshair.x
  quotePointer = { x: crosshair.x, y: crosshair.y }
  quoteIndex.value = dataIndex
  if (!props.mainHidden) scheduleHoverCard(dataIndex, anchorX, crosshair.y)
}
let markerFrame = 0
function scheduleMarkerLayout() {
  if (!markerFrame) markerFrame = requestAnimationFrame(() => { markerFrame = 0; updateMarkerLayout() })
}
let markerResizeObserver: ResizeObserver | null = null
function updateMarkerLayout(): void {
  queueMicrotask(() => {
    if (!chart || disposed) return
    enforceVisibleLimit()
    markerWidth.value = chart.getSize('candle_pane', 'yAxis')?.left ?? host.value?.clientWidth ?? 0
    if (quotePointer) onCrosshairAction(quotePointer)
    markerRevision.value++
    emit('visibleCount', visibleCount())
    const all = chart.getDataList() as Array<KLineData & { date?: string }>
    const range = chart.getVisibleRange()
    const lastIndex = Math.min(all.length - 1, range.to - 1)
    const latestDate = all.at(-1)?.date ?? null
    const visibleDate = all[lastIndex]?.date ?? null
    emit('viewportDates', { visibleDate, latestDate, atLatest: lastIndex === all.length - 1 })
  })
}
function hasTradeBar(timestamp: number) { return !!chart && !!exactBar(chart.getDataList(), timestamp) }
// Snapshot only the visible, already mirrored chart feed. Convert in one batch by
// dataIndex, not by reverse-mapping x (multiple candles can occupy the same pixel).
function projectTradeCandles() {
  if (!chart) return []
  const { from, to } = chart.getVisibleRange()
  const bars = chart.getDataList()
  const points: Partial<Point>[] = []
  for (let i = Math.max(from - 1, 0); i < Math.min(to + 1, bars.length); i++) {
    points.push({ dataIndex: i, value: bars[i].high }, { dataIndex: i, value: bars[i].low })
  }
  const pixels = chart.convertToPixel(points, { paneId: 'candle_pane', absolute: true })
  // The pinned renderer paints an odd-width body, including its outside stroke.
  const width = 2 * chart.getBarSpace().halfGapBar + 1
  const candles = []
  for (let i = 0; i < pixels.length; i += 2) {
    const { x, y } = pixels[i], low = pixels[i + 1]?.y
    if (x === undefined || y === undefined || low === undefined) continue
    candles.push({ x, y: Math.min(y, low), width, height: Math.max(1, Math.abs(low - y)) })
  }
  return candles
}

function projectTradeWick(timestamp: number, side: TradeView['side']) {
  if (!chart) return null
  const bar = exactBar(chart.getDataList(), timestamp)
  const pane = chart.getSize('candle_pane', 'main')
  if (!bar || !pane || !pane.height) return null
  const p = chart.convertToPixel({ timestamp, value: side === 'buy' ? bar.low : bar.high }, { paneId: 'candle_pane', absolute: true })
  if (p.x === undefined || p.y === undefined) return null
  return { x: p.x, y: p.y, top: pane.top, height: pane.height }
}

// 副图语义名映射（M6-01 起含 KDJ）：画线持久化/录像 paneHeights 用语义名（'VOL'/'MACD'/'KDJ'），
// 其余 pane 一律归入 'candle_pane'；KDJ 属应用偏好可关，关时其窗格不存在，映射自然回落主图。
function paneName(id: string): string {
  return chart?.getIndicators({ paneId: id }).find(indicator => ['VOL', 'MACD', 'KDJ'].includes(indicator.name))?.name ?? 'candle_pane'
}
function actualPaneId(name: string): string {
  return ['VOL', 'MACD', 'KDJ'].includes(name) ? chart?.getIndicators({ name })[0]?.paneId ?? 'candle_pane' : 'candle_pane'
}
// M6-01/M6-04 副图开关（VOL/MACD/KDJ）：应用偏好（appSettings 层 localStorage 持久化，
// 默认全开＝M6-04 前现状；不属于录像布局，旧录像回放按当前开关渲染）。开＝创建副图窗格
// （与主图同等的绘图 pane），关＝移除窗格；三个偏好独立；框选/右键/锚点/yRange/
// 回放 paneHeights 守卫按 pane 存在与否自动适用（目标窗格不存在即跳过，不写回主图）。
type ToggleableIndicator = 'VOL' | 'MACD' | 'KDJ'
const SUBCHART_PREFS: Record<ToggleableIndicator, { enabled: () => boolean; mount: () => void }> = {
  VOL: { enabled: () => appVolSubchart.value, mount: () => { const palette = chartPalette(); chart!.createIndicator({ name: 'VOL', styles: { bars: [{ upColor: palette.up, downColor: palette.down, noChangeColor: palette.flat }] } }, false) } },
  MACD: { enabled: () => appMacdSubchart.value, mount: () => { chart!.createIndicator({ name: 'MACD', styles: builtinLineStyles('MACD', theme.value) }, false) } },
  KDJ: { enabled: () => appKdjSubchart.value, mount: () => { chart!.createIndicator({ name: 'KDJ', styles: builtinLineStyles('KDJ', theme.value) }, false) } },
}
// M9-IDE-02：训练页每个窗格左上角的指标切换器。窗口内保留 klinecharts 自带的图例，
// 选择器右移它；回放/旧口径不启用选择器时恢复默认，避免无谓留白。
// 主图图例由 CandleTooltipView 绘制（读 candle.tooltip.offsetLeft），副图图例由 IndicatorTooltipView
// 绘制（读 indicator.tooltip.offsetLeft）——两个键都要设；只设 indicator 那个主图图例不会动。
// klinecharts 10.0.3 默认 candle.tooltip.offsetLeft；回放/旧口径复位用，保持与本轮改动前一致。
const KLINECHARTS_DEFAULT_CANDLE_TOOLTIP_OFFSET = 4
// 偏移按实际按钮宽度取：CSS 上限 136px 是最坏情况，实际标签通常短得多；固定按上限右移会把
// 1024 宽窗口下的 VOL 图例最后一项挤到第二行（实测末端 638.6 > 换行阈值 638）。
let appliedLegendOffset: number | null = null
function applyLegendOffset(offset: number): void {
  if (!chart) return
  appliedLegendOffset = offset
  chart.setStyles({ indicator: { tooltip: { offsetLeft: offset } }, candle: { tooltip: { offsetLeft: offset } } })
}
// V14-PREVIEW-MERGE-01（用户 2026-12-08 拍板）：独立预览实例关掉 klinecharts 内置图例块
// （窗格左上角的指标名与参数图例），图例改由窗体页脚的固定高度条带承载，绘图区不再被压住；
// 训练页照常显示内置图例。光标悬停读数（hover-card）与坐标轴刻度不受影响。
// setStyles 之后主题切换会重涂样式，所以每次重涂后都要再调一次。
function applyLegendVisibility(): void {
  if (!chart) return
  const showRule = props.standalone ? 'none' : 'always'
  chart.setStyles({ indicator: { tooltip: { showRule } } })
}
/** 渲染后量一次实际按钮宽度，把图例收到刚好让开的位置；无按钮（回放/旧口径）时不动。 */
function syncLegendOffsetWithButtons(): void {
  if (!chart || !props.paneSelection || !paneSelectorsRoot.value) return
  const widths = Array.from(paneSelectorsRoot.value.querySelectorAll<HTMLElement>('.pane-selector-button:not(.pane-add-button)'))
    .map(el => el.getBoundingClientRect().width)
  if (!widths.length) return
  const offset = paneSelectorLegendOffset(Math.max(...widths))
  if (offset !== appliedLegendOffset) applyLegendOffset(offset)
}
// 10.0.3：minimize 使用 minHeight，首个 normal 副图承接余高。保留原窗格和同一时间轴。
type PaneSize = { height: number; minHeight: number }
const normalSizes = new Map<string, PaneSize>()
const MAIN_PANE_RESERVE = 100
let restoredMainReserve = 0
let subchartLayoutKey = ''
function layoutSubchartsOnly(panes: ReturnType<typeof contentPanes>): void {
  if (!chart || !host.value || panes.some(p => p.state === 'maximize')) return
  const subs = panes.filter(p => p.id !== 'candle_pane')
  const available = host.value.clientHeight - (chart.getSize('x_axis_pane')?.height ?? 0)
    - subs.length * chart.getStyles().separator.size
  const key = [available, ...subs.map(p => p.id)].join('|')
  // 普通刷新、推进和拖动分隔条都不重新分配高度。
  if (key === subchartLayoutKey || available <= 0) return
  subchartLayoutKey = key
  for (const id of normalSizes.keys()) if (!panes.some(p => p.id === id)) normalSizes.delete(id)
  const requested = subs.map(({ id, height, minHeight }) => {
    if (!normalSizes.has(id)) normalSizes.set(id, { height, minHeight })
    return { id, ...normalSizes.get(id)! }
  })
  for (const size of fitSubcharts(available, requested)) chart.setPaneOptions(size)
  settlePaneSelectors()
}

watch(() => props.mainHidden, hidden => {
  if (!chart) return
  pop.cancel()
  closePanels()
  closeNotice(false)
  paneMenu.value = null
  clearPaneBudgetGesture()
  clearMultiSelection()
  deselectLibrarySelected()
  selectedOverlayId.value = null
  crossIndex = -1
  chart.executeAction('onCrosshairChange', {})
  hideHoverCard()
  const panes = contentPanes()
  subchartLayoutKey = ''
  if (hidden) {
    locatedSeq.value = null
    for (const { id, height, minHeight, state } of panes) {
      if (state === 'maximize') chart.setPaneOptions({ id, state: 'normal' })
      normalSizes.set(id, { height: chart.getSize(id)?.height || height, minHeight })
    }
    chart.setPaneOptions({ id: 'candle_pane', state: 'minimize', minHeight: 0 })
    layoutSubchartsOnly(panes)
  } else {
    // Preserve deliberate small splits, but don't let a smaller host consume the whole candle pane.
    restoredMainReserve = Math.min(MAIN_PANE_RESERVE, normalSizes.get('candle_pane')?.height ?? MAIN_PANE_RESERVE)
    for (const { id } of panes) {
      chart.setPaneOptions({ id, state: 'normal', ...normalSizes.get(id) })
    }
    normalSizes.clear()
    schedulePaneBudget()
  }
  for (const overlay of chart.getOverlays({ paneId: 'candle_pane' })) {
    if (!engineMarkNames.has(overlay.name)) chart.overrideOverlay({ id: overlay.id, visible: !hidden && savedDrawingVisibility.get(overlay.id) !== false })
  }
  refreshMarks()
  settlePaneSelectors()
  // 顶栏拦截空格，切换后把快捷键交还训练区。
  host.value?.focus({ preventScroll: true })
})
let slotSizingReady = false
// Separate preferred requests from effective budget heights; growing the host restores them.
const paneHeightRequests = new Map<string, PaneSize>()
let paneBudgetFrame: number | null = null
let originalMainMinHeight: number | null = null
let lastPaneBudgetFraction = 1
// Only a native separator gesture may rewrite preferred requests. Resize/replay/maximize may not.
let paneBudgetDragPending = false
let paneBudgetGesture: (PaneResizeGeometry & { heights: Map<string, number>; fraction: number }) | null = null
function paneBudgetGeometry(): PaneResizeGeometry | null {
  if (!chart || !host.value) return null
  const panes = contentPanes()
  if (panes.some(pane => pane.state !== 'normal')) return null
  return { width: host.value.clientWidth, height: host.value.clientHeight, paneIds: panes.map(pane => pane.id) }
}
function clearPaneBudgetGesture(): void {
  paneBudgetGesture = null
  paneBudgetDragPending = false
}
function schedulePaneBudget(): void {
  // Invalidate synchronously too: a resize/topology change and return during one gesture must not be mistaken for drag.
  if (paneBudgetGesture && !paneResizeGeometryMatches(paneBudgetGesture, paneBudgetGeometry())) clearPaneBudgetGesture()
  if (paneBudgetFrame !== null || disposed) return
  paneBudgetFrame = requestAnimationFrame(() => {
    paneBudgetFrame = null
    if (!chart || !host.value || disposed || paneResizePointerId !== null) return
    const panes = contentPanes()
    if (props.mainHidden) { layoutSubchartsOnly(panes); return }
    if (panes.some(pane => pane.state !== 'normal')) { clearPaneBudgetGesture(); return }
    const candle = panes.find(pane => pane.id === 'candle_pane')
    if (!candle) return
    const subs = panes.filter(pane => pane.id !== 'candle_pane')
    const live = new Set(subs.map(pane => pane.id))
    for (const id of paneHeightRequests.keys()) if (!live.has(id)) { paneHeightRequests.delete(id) }
    const formulaPanes = formulaPaneIdsOf(chart.getIndicators())
    const axisHeight = chart.getSize('x_axis_pane')?.height ?? 0
    const available = host.value.clientHeight - axisHeight - subs.length * chart.getStyles().separator.size
    let mainFloor = MAIN_PANE_RESERVE
    if (!subs.some(pane => formulaPanes.has(pane.id))) {
      // Borrow the dense-layout budget only until the pre-hide preferences fit again.
      const preferred = subs.reduce((sum, pane) => sum + (paneHeightRequests.get(pane.id)?.height ?? pane.height), 0)
      if (!restoredMainReserve || preferred + restoredMainReserve <= available) {
        restoredMainReserve = 0
        for (const pane of subs) {
          const request = paneHeightRequests.get(pane.id)
          if (request) chart.setPaneOptions({ id: pane.id, ...request })
        }
        if (originalMainMinHeight !== null) {
          chart.setPaneOptions({ id: candle.id, minHeight: originalMainMinHeight })
          originalMainMinHeight = null
        }
        paneHeightRequests.clear()
        clearPaneBudgetGesture()
        lastPaneBudgetFraction = 1
        bumpPaneSelectors()
        return
      }
      mainFloor = restoredMainReserve
    } else restoredMainReserve = 0
    originalMainMinHeight ??= candle.minHeight
    const gesture = paneBudgetGesture
    const reconcileDrag = paneBudgetDragPending && gesture !== null && paneResizeGeometryMatches(gesture, paneBudgetGeometry())
    clearPaneBudgetGesture()
    const changes = subs.map(pane => {
      const previous = reconcileDrag ? gesture!.heights.get(pane.id) : undefined
      const wanted = paneHeightRequests.get(pane.id) ?? { height: pane.height, minHeight: pane.minHeight }
      const delta = reconcileDrag && previous !== undefined ? pane.height - previous : 0
      return { pane, wanted, delta }
    })
    // A sub/sub drag conserves total sub height. A main/sub drag changes that total.
    const mainBoundaryDrag = reconcileDrag && Math.abs(changes.reduce((sum, item) => sum + item.delta, 0)) > 0.01
    const requested = changes.map(({ pane, wanted, delta }) => {
      // Main-boundary gesture explicitly commits the visible sub layout as the new preference.
      // This keeps main flexible above the presentation floor and avoids a ratcheting main minimum.
      const height = mainBoundaryDrag ? pane.height
        : wanted.height + (gesture && gesture.fraction > 0 ? delta / gesture.fraction : 0)
      const request = { height: Math.max(wanted.minHeight, height), minHeight: wanted.minHeight }
      paneHeightRequests.set(pane.id, request)
      return { id: pane.id, ...request }
    })
    const minimum = requested.reduce((sum, pane) => sum + pane.minHeight, 0)
    const minimumScale = Math.min(1, Math.max(0, available) / Math.max(1, mainFloor + minimum))
    const budget = Math.max(0, available - mainFloor * minimumScale)
    const total = requested.reduce((sum, pane) => sum + pane.height, 0)
    lastPaneBudgetFraction = minimumScale < 1 ? 0 : total <= budget ? 1 : (budget - minimum) / (total - minimum)
    const effectiveMainMinimum = mainFloor * minimumScale
    if (Math.abs(candle.minHeight - effectiveMainMinimum) > 0.01) chart.setPaneOptions({ id: candle.id, minHeight: effectiveMainMinimum })
    const allocation = fitSubcharts(available, requested, mainFloor)
    for (const pane of allocation) {
      const current = subs.find(item => item.id === pane.id)!
      if (Math.abs(current.height - pane.height) > 0.01 || Math.abs(current.minHeight - pane.minHeight) > 0.01) chart.setPaneOptions(pane)
    }
    bumpPaneSelectors()
  })
}
function applyLegacySubchartPanes(): void {
  if (!chart) return
  for (const name of ['VOL', 'MACD', 'KDJ'] as ToggleableIndicator[]) {
    const existing = chart.getIndicators({ name })
    if (SUBCHART_PREFS[name].enabled() && !existing.length) SUBCHART_PREFS[name].mount()
    else if (!SUBCHART_PREFS[name].enabled() && existing.length) chart.removeIndicator({ name })
  }
}
/** 训练页按显式选择装配副图；null＝回放/旧口径，继续按应用偏好与全部已启用公式渲染。 */
function applySubchartPanes(): void {
  if (!chart) return
  const selection = props.paneSelection
  if (!selection) {
    applyLegacySubchartPanes()
    applyMaSettings()
    appliedLegendOffset = null
    chart.setStyles({ indicator: { tooltip: { offsetLeft: 0 } }, candle: { tooltip: { offsetLeft: KLINECHARTS_DEFAULT_CANDLE_TOOLTIP_OFFSET } } })
    applyLegendVisibility()
    schedulePaneBudget()
    return
  }
  captureSlotHeights()
  const desired = new Set(selection.sub.flatMap(item => item.kind === 'builtin' ? [item.name] : []))
  for (const name of ['VOL', 'MACD', 'KDJ'] as ToggleableIndicator[]) {
    const existing = chart.getIndicators({ name })
    if (desired.has(name) && !existing.length) SUBCHART_PREFS[name].mount()
    else if (!desired.has(name) && existing.length) chart.removeIndicator({ name })
  }
  // klinecharts still prints a hidden indicator's shortName. Do not leave a phantom MA row.
  chart.overrideIndicator({ name: 'MA', paneId: 'candle_pane', shortName: selection.main.kind === 'ma' ? 'MA' : '', visible: selection.main.kind === 'ma' })
  applyLegendOffset(appliedLegendOffset ?? paneSelectorLegendOffset())
  schedulePaneBudget()
  applySlotLayout()
}

// ===== M9-04C 公式指标：主图挂 candle_pane，副图每个公式一个 pane（与 VOL/MACD/KDJ 同 pane 机制） =====
type NativeFormulaRow = PlotRow & { up: boolean }

// A main-pane background layer, independent of the user's choice of indicator.
// The chart already contains the displayed (possibly mirrored) OHLC. Do not
// fetch the current daily bar in the open phase or synthesize one in the feed.
function mountPriceGaps(instance: RuntimeChart): void {
  const name = 'TRAINER_PRICE_GAPS'
  if (!getSupportedIndicators().includes(name)) registerIndicator({ name, figures: [], calc: () => [] })
  let cached: ReturnType<typeof remainingPriceGaps> | undefined
  let lastOpen: number | undefined
  instance.createIndicator({ name, paneId: 'candle_pane', zLevel: -1,
    calc: () => { cached = undefined; return [] },
    createTooltipDataSource: () => ({ name: '', calcParamsText: '', features: [], legends: [] }),
    draw: ({ ctx, chart: source, xAxis, yAxis, bounding }) => {
      const bars = source.getDataList()
      const opening = props.timeframe === '1D' && props.openingPhase && hasPhasePrice(props.currentPrice)
        ? displayValue(props.currentPrice) : undefined
      if (!cached || lastOpen !== opening) {
        cached = remainingPriceGaps(bars, opening)
        lastOpen = opening
      }
      paintPriceGaps(ctx, cached, i => xAxis.convertToPixel(i), value => yAxis.convertToPixel(value),
        bars.length + Number(opening !== undefined), source.getBarSpace().bar, bounding.width)
      return true
    },
  }, true)
}

function ensureFormulaTemplate(name: string): void {
  if (!getSupportedIndicators().includes(name)) {
    registerIndicator({ name, calc: () => [], figures: [{ key: 'lo', type: 'line' }, { key: 'hi', type: 'line' }] })
  }
}

function formulaConfig(name: string, formula: FormulaChartRender, layer: ReturnType<typeof plotLayers>[number], basis: number | null): IndicatorCreate {
  const { line, index, drawings } = layer
  const rows = buildPlotRows(line, drawings, formula.placement === 'main' ? basis : null)
  const shortName = line.name ? `${formula.name}.${line.name}` : formula.name
  return {
    name, shortName,
    // v10 recalculates when calc changes. Replacing only extendData would repaint stale values.
    calc: data => data.map(bar => ({
      ...(rows.get(bar.timestamp) ?? { line: null, lo: null, hi: null, events: [], base: 0 }),
      up: basis === null ? bar.close >= bar.open : bar.close <= bar.open,
    })),
    draw: ({ ctx, chart: instance, indicator, xAxis, yAxis }) => {
      const data = indicator.result as NativeFormulaRow[]
      const range = instance.getVisibleRange()
      const points: PaintPoint[] = []
      for (let i = Math.max(0, range.from - 1); i < Math.min(range.to + 1, data.length); i++) {
        if (data[i]) points.push({ row: data[i], x: xAxis.convertToPixel(i), up: data[i].up })
      }
      const pane = instance.getSize(indicator.paneId, 'main')
      // Only the training selector occupies chart space. Preview legends live in the footer.
      const labelBounds = props.standalone && pane ? { top: 0, bottom: pane.height, left: 0, right: pane.width }
        : props.paneSelection && pane ? { top: formulaHeaderBottom(pane.height, formula.lines.length), bottom: pane.height, left: 0, right: pane.width } : undefined
      paintFormulaRows(ctx, points, v => yAxis.convertToPixel(v), instance.getBarSpace().bar, line.style, index, labelBounds)
      return true
    },
    createTooltipDataSource: ({ chart: instance, indicator, crosshair }) => {
      // One wrapping legend per formula, not ten clipped rows in a 120px pane. Output IDs remain stable.
      if (props.paneSelection || index !== 0) return { name: '', calcParamsText: '', features: [], legends: [] }
      const siblings = new Map(instance.getIndicators({ paneId: indicator.paneId }).map(i => [i.name, i]))
      const legends = formula.lines.map((output, n) => {
        const result = siblings.get(formulaIndicatorName(formula.id, n))?.result as NativeFormulaRow[] | undefined
        const value = result?.[crosshair.dataIndex ?? result.length - 1]?.line
        return { title: output.name + ': ', value: { color: plotColor(output.style, n), text: value == null ? '—' : value.toFixed(3) } }
      })
      return { name: formula.name, calcParamsText: '', features: [], legends }
    },
  }
}
function removeFormulaIndicators(): void {
  if (!chart) return
  for (const indicator of chart.getIndicators()) {
    if (isFormulaIndicatorName(indicator.name)) chart.removeIndicator({ id: indicator.id })
  }
}
/** 独立预览的版本切换可整组重建；训练图只增量同步，不重建未换位置的公式副图。 */
function rebuildFormulaIndicators(): void {
  captureSlotHeights()
  removeFormulaIndicators()
  applyFormulaIndicators()
}
/** 同步公式指标：删除过期项→按主/副图创建或更新；结果按 timestamp 对齐（bars 补历史/周期切换后由父级重发） */
function applyFormulaIndicators(): void {
  if (!chart || disposed) return
  captureSlotHeights()
  const desired = (props.formulaLines ?? []).map(formula => {
    const layers = plotLayers(formula.lines,formula.drawings)
    // V14-FORMULA-01：求值失败的公式没有线。副图仍要留住窗格，否则失败原因无处可放（静默无显示）。
    if (!layers.length && formula.error && formula.placement==='sub') layers.push({ line:{name:'',points:[]}, index:0, drawings:[] })
    return {formula, layers}
  })
  const placements = new Map(desired.flatMap(({ formula, layers }) =>
    layers.map(layer => [formulaIndicatorName(formula.id, layer.index), formula.placement] as const)))
  for (const indicator of chart.getIndicators()) {
    if (!isFormulaIndicatorName(indicator.name)) continue
    const placement = placements.get(indicator.name)
    if (!placement || (placement === 'main') !== (indicator.paneId === 'candle_pane')) chart.removeIndicator({ id: indicator.id })
  }
  const basis = activeMirrorBasis()
  for (const {formula,layers} of desired) {
    let paneId: string | undefined = formula.placement === 'main' ? 'candle_pane' : undefined
    for(const layer of layers) {
      const name=formulaIndicatorName(formula.id,layer.index)
      ensureFormulaTemplate(name)
      const config=formulaConfig(name,formula,layer,basis)
      const existing=chart.getIndicators({name})[0]
      if(existing) { chart.overrideIndicator({...config,id:existing.id}); paneId=existing.paneId; continue }
      chart.createIndicator({...config,paneId},paneId!==undefined)
      paneId=chart.getIndicators({name})[0]?.paneId
      if (props.paneSelection && layer.index === 0 && formula.placement === 'sub' && paneId) {
        // Register once, not on each quote: overriding an axis resets manual zoom.
        const formulaId = formula.id
        chart.overrideYAxis({ paneId, gap: { top: 0, bottom: 0 }, createRange: ({ chart: c, paneId: id, defaultRange }) => {
          const outputs = props.formulaLines.find(f => f.id === formulaId)?.lines.length ?? 0
          return formulaSubRange(defaultRange, c.getSize(id, 'main')?.height ?? 0, outputs)
        } })
      }
      if(!props.paneSelection && layer.index===0 && formula.placement==='sub' && paneId) chart.setPaneOptions({id:paneId,height:120,minHeight:90})
    }
  }
  if (props.paneSelection) emit('subchartsChange', contentPanes().some(p => p.id !== 'candle_pane'))
  schedulePaneBudget()
  applySlotLayout()
}
// Size only newly mounted training panes, after the quote has moved out of the frame.
// Later toggles, manual resizing and recorded replay heights retain their own geometry.
function sizeInitialTrainingPanes() {
  if (disposed || props.readOnly || !chart || !host.value) return
  if (props.paneSelection) {
    slotSizingReady = true
    applySlotLayout()
    return
  }
  const ids = (['VOL','MACD','KDJ'] as const).flatMap(name => chart!.getIndicators({name}).map(i => i.paneId))
  const height = initialSubchartHeight(host.value.clientHeight, ids.length)
  if (height !== 100) for (const id of ids) chart.setPaneOptions({id, height})
}

// ===== M9-IDE-02 主图/副图窗格选择：槽位顺序 = 窗格从上到下，主图与副图共用时间轴 =====
const wrap = ref<HTMLElement | null>(null)
const paneSelectorsRoot = ref<HTMLElement | null>(null)
const paneMenu = ref<string | null>(null)
// V14-PANE-01：展开菜单的钳制结果（未量测前为 null → 菜单先隐藏，避免闪出越界位置）。
const paneMenuPlacement = ref<PaneMenuPlacement | null>(null)
const paneSelectorTick = ref(0)
let paneSelectorFrame: number | null = null
let paneSelectorObserver: ResizeObserver | null = null
const slotPaneHeights = new Map<number, number>()
const slotPaneIds = new Map<number, string>()
let slotLayoutSignature = ''

function bumpPaneSelectors(): void {
  if (typeof requestAnimationFrame !== 'function' || paneSelectorFrame !== null) return
  paneSelectorFrame = requestAnimationFrame(() => {
    paneSelectorFrame = null
    // 窗格增删/换指标会换 DOM：每次重算前把观察目标对齐到当前窗格。
    observePaneSelectorPanes()
    paneSelectorTick.value += 1
  })
}
const observedPaneSelectorDoms = new Set<Element>()
/**
 * 观察各窗格主画布容器（getDom(paneId,'main')）与其画布。
 * .chart-wrap 的 ResizeObserver 回调早于 klinecharts 的窗格重排，只看它会读到旧 rect；
 * 窗格容器尺寸变化才是「库已重排完」的信号。
 */
function observePaneSelectorPanes(): void {
  const instance = chart
  if (!instance || !paneSelectorObserver || disposed) return
  const panes = contentPanes()
  const live = new Set<Element>()
  for (const pane of panes) {
    const dom = instance.getDom(pane.id, 'main')
    if (!dom) continue
    live.add(dom)
    if (!observedPaneSelectorDoms.has(dom)) { paneSelectorObserver.observe(dom); observedPaneSelectorDoms.add(dom) }
    const canvas = dom.querySelector('canvas')
    if (!canvas) continue
    live.add(canvas)
    if (!observedPaneSelectorDoms.has(canvas)) { paneSelectorObserver.observe(canvas); observedPaneSelectorDoms.add(canvas) }
  }
  for (const dom of [...observedPaneSelectorDoms]) {
    if (live.has(dom)) continue
    paneSelectorObserver.unobserve(dom)
    observedPaneSelectorDoms.delete(dom)
  }
}
let paneSelectorSettleFrame: number | null = null
/** 宿主尺寸变化后：下一帧量一次，再复核一帧以覆盖库的延迟重排；量完即停，不自激。 */
function settlePaneSelectors(): void {
  bumpPaneSelectors()
  if (typeof requestAnimationFrame !== 'function' || paneSelectorSettleFrame !== null || disposed) return
  paneSelectorSettleFrame = requestAnimationFrame(() => {
    paneSelectorSettleFrame = null
    bumpPaneSelectors()
  })
}
function formulaTitle(id: number): string {
  return formulaLibrary.value.find(item => item.id === id)?.name ?? ('公式 #' + id)
}
function builtinSubLabel(name: ToggleableIndicator): string {
  return name === 'VOL' ? '成交量 VOL' : name
}
function paneIdForSlot(slot: number): string | null {
  const selection = props.paneSelection
  if (!chart || !selection) return null
  const item = selection.sub[slot]
  if (!item) return null
  if (item.kind === 'builtin') return chart.getIndicators({ name: item.name })[0]?.paneId ?? null
  if (item.kind === 'formula') return chart.getIndicators({ name: formulaIndicatorName(item.formulaId, 0) })[0]?.paneId ?? null
  return null
}
/** 切换指标前记住原窗格高度；同一槽位换指标时保留用户拖出来的高度。 */
function captureSlotHeights(): void {
  if (!chart) return
  for (const [slot, paneId] of slotPaneIds) {
    const options = chart.getPaneOptions(paneId)
    const value = Array.isArray(options) ? options[0] : options
    const height = normalSizes.get(paneId)?.height ?? value?.height
    if (height && height > 0) slotPaneHeights.set(slot, height)
  }
}
function applySlotLayout(): void {
  const selection = props.paneSelection
  if (!chart || !selection) {
    slotLayoutSignature = ''
    slotPaneIds.clear()
    return
  }
  if (!slotSizingReady || !host.value) return
  // 用所选槽位数预算，包括尚在加载的公式；已分配的槽位不随 resize 或切换重算。
  const initialHeight = initialSubchartHeight(host.value.clientHeight, selection.sub.filter(item => item.kind !== 'none').length)
  const ids = selection.sub.map((_, slot) => paneIdForSlot(slot))
  const signature = ids.map(id => id ?? '').join('|')
  if (signature === slotLayoutSignature) {
    bumpPaneSelectors()
    return
  }
  slotLayoutSignature = signature
  const used = new Set<string>()
  ids.forEach((paneId, slot) => {
    if (!paneId || used.has(paneId)) return
    used.add(paneId)
    const previous = slotPaneIds.get(slot)
    if (previous !== paneId) {
      const height = slotPaneHeights.get(slot) ?? initialHeight
      chart!.setPaneOptions({ id: paneId, order: slot + 1, height, minHeight: Math.min(90, height) })
    } else {
      chart!.setPaneOptions({ id: paneId, order: slot + 1 })
    }
    slotPaneIds.set(slot, paneId)
  })
  for (const slot of [...slotPaneIds.keys()]) if (!ids[slot]) slotPaneIds.delete(slot)
  bumpPaneSelectors()
}

interface PaneSelectorView { key: string; slot: number | null; paneId: string; label: string; left: number; top: number; width: number; height: number; formulaId?: number }
const paneSelectors = computed<PaneSelectorView[]>(() => {
  void paneSelectorTick.value
  const selection = props.paneSelection
  const instance = chart
  const wrapEl = wrap.value
  if (!selection || !instance || !wrapEl) return []
  const place = (paneId: string, slot: number | null, label: string): PaneSelectorView | null => {
    const dom = instance.getDom(paneId, 'main')
    if (!dom) return null
    const rect = dom.getBoundingClientRect()
    const selected = slot === null ? selection.main : selection.sub[slot]
    return { key: slot === null ? 'main' : 'sub:' + slot, slot, paneId, label,
      width: Math.max(0, rect.width - 12), height: rect.height,
      formulaId: selected?.kind === 'formula' ? selected.formulaId : undefined,
      left: Math.max(4, rect.left + 6), top: Math.max(2, rect.top + 4) }
  }
  const list: PaneSelectorView[] = []
  const mainLabel = selection.main.kind === 'ma' ? 'MA 均线' : selection.main.kind === 'bare' ? '仅 K 线' : formulaTitle(selection.main.formulaId)
  const main = props.mainHidden ? null : place('candle_pane', null, mainLabel)
  if (main) list.push(main)
  selection.sub.forEach((item, slot) => {
    const paneId = paneIdForSlot(slot)
    if (!paneId) return
    const label = item.kind === 'none' ? '空' : item.kind === 'builtin' ? builtinSubLabel(item.name) : formulaTitle(item.formulaId)
    const view = place(paneId, slot, label)
    if (view) list.push(view)
  })
  return list
})

// 窗格和公式共同标识角标；仅隐藏此绑定，不能吞掉换回公式后的新提示。
const bindings = computed(() => formulaPaneBindings(props.paneSelection))
const hiddenNotices = ref(new Set<string>())
const activeNoticeId = ref<string | null>(null)
const noticePanel = ref<HTMLElement | null>(null)
const noticeAnchor = ref<HTMLButtonElement | null>(null)
const noticePlacement = ref<PaneMenuPlacement | null>(null)
const noticeId = (key: string, id: number) => key + '/' + id
watch(bindings, current => {
  const kept = new Set(current.map(b => noticeId(b.pane === 'main' ? 'main' : 'sub:' + b.slot, b.formulaId)))
  hiddenNotices.value = new Set([...hiddenNotices.value].filter(id => kept.has(id)))
})
const formulaHeaders = computed(() => {
  void markerRevision.value
  const bar = loadedData[quoteIndex.value ?? loadedData.length - 1]
  return new Map((props.formulaLines ?? []).map(formula => {
    const basis = formula.placement === 'main' ? activeMirrorBasis() : null
    return [formula.id, formula.lines.map((line, i) => formulaReadout(line, i, bar, basis))]
  }))
})
const paneDiagnostics = computed(() => {
  const renders = props.formulaLines ?? []
  return [...formulaPaneFailures(bindings.value, renders), ...formulaPaneNotices(bindings.value, renders)].flatMap(notice => {
    const pane = paneSelectors.value.find(p => p.key === notice.key)
    const id = noticeId(notice.key, notice.formulaId)
    if (!pane || hiddenNotices.value.has(id)) return []
    return [{ ...notice, id, partial: 'items' in notice }]
  })
})
const noticesFor = (key: string) => paneDiagnostics.value.filter(n => n.key === key)
const activeNotice = computed(() => paneDiagnostics.value.find(n => n.id === activeNoticeId.value))
function positionNotice(): void {
  const anchor = noticeAnchor.value, panel = noticePanel.value
  if (!anchor || !panel) return
  noticePlacement.value = clampPaneMenuToViewport({ width: window.innerWidth, height: window.innerHeight },
    anchor.getBoundingClientRect(), { width: 380, height: panel.scrollHeight + 2, maxHeight: 360 }, { margin: 8 })
}
function closeNotice(restoreFocus = true): void {
  if (restoreFocus) noticeAnchor.value?.focus({ preventScroll: true })
  activeNoticeId.value = null
  noticeAnchor.value = null
  noticePlacement.value = null
}
function toggleNotice(id: string, event: MouseEvent): void {
  if (activeNoticeId.value === id) { closeNotice(); return }
  paneMenu.value = null
  noticeAnchor.value = event.currentTarget as HTMLButtonElement
  activeNoticeId.value = id
  void nextTick(() => {
    positionNotice()
    noticePanel.value?.focus({ preventScroll: true })
  })
}
function hideNotice(): void {
  if (!activeNotice.value) return
  const { id, key } = activeNotice.value
  hiddenNotices.value.add(id)
  closeNotice(false)
  paneSelectorsRoot.value?.querySelector<HTMLButtonElement>(`[data-pane-key="${key}"] .pane-selector-button`)?.focus({ preventScroll: true })
}
watch(activeNotice, notice => { if (notice) positionNotice(); else closeNotice(false) }, { flush: 'post' })

const paneAddStyle = computed(() => {
  void paneSelectorTick.value
  const wrapEl = wrap.value
  if (!wrapEl) return {}
  const rect = wrapEl.getBoundingClientRect()
  return { left: Math.max(4, rect.right - 180) + 'px', top: Math.max(2, rect.bottom - 56) + 'px' }
})
const emptySubSlot = computed(() => {
  const selection = props.paneSelection
  if (!selection) return -1
  return selection.sub.findIndex(item => item.kind === 'none')
})
interface PaneMenuOption {
  key: string
  label: string
  note: string
  current: boolean
  selection: MainIndicatorSelection | SubIndicatorSelection
  usedIn?: number
}
function maNote(): string {
  const periods = appMaSettings.value.lines.filter(line => line.period > 0).map(line => line.period)
  return periods.length > 0 ? periods.join(' / ') : '未启用'
}
function paneMenuOptions(slot: number | null): PaneMenuOption[] {
  const selection = props.paneSelection
  if (!selection) return []
  if (slot === null) {
    const options: PaneMenuOption[] = [
      { key: 'ma', label: 'MA 均线', note: maNote(), current: selection.main.kind === 'ma', selection: { kind: 'ma' } },
      { key: 'bare', label: '仅 K 线', note: '不叠加指标', current: selection.main.kind === 'bare', selection: { kind: 'bare' } },
    ]
    for (const formula of formulaLibrary.value.filter(item => item.placement === 'main')) {
      options.push({ key: 'formula:' + formula.id, label: formula.name,
        note: formula.enabled ? '主图公式' : '主图公式 · 未启用',
        current: selection.main.kind === 'formula' && selection.main.formulaId === formula.id,
        selection: { kind: 'formula', formulaId: formula.id } })
    }
    return options
  }
  const current = selection.sub[slot]
  const options: PaneMenuOption[] = [
    { key: 'none', label: '留空', note: '移除本副图', current: current?.kind === 'none', selection: { kind: 'none' } },
  ]
  for (const name of BUILTIN_SUB_INDICATORS) {
    const usedIn = selection.sub.findIndex((item, index) => index !== slot && item.kind === 'builtin' && item.name === name)
    options.push({ key: 'builtin:' + name, label: builtinSubLabel(name),
      note: usedIn >= 0 ? '已在副图 ' + (usedIn + 1) + ' · 选择后交换' : '内置副图',
      current: current?.kind === 'builtin' && current.name === name,
      selection: { kind: 'builtin', name }, ...(usedIn >= 0 ? { usedIn } : {}) })
  }
  for (const formula of formulaLibrary.value.filter(item => item.placement === 'sub')) {
    const usedIn = selection.sub.findIndex((item, index) => index !== slot && item.kind === 'formula' && item.formulaId === formula.id)
    options.push({ key: 'formula:' + formula.id, label: formula.name,
      note: usedIn >= 0 ? '已在副图 ' + (usedIn + 1) + ' · 选择后交换' : formula.enabled ? '副图公式' : '副图公式 · 未启用',
      current: current?.kind === 'formula' && current.formulaId === formula.id,
      selection: { kind: 'formula', formulaId: formula.id }, ...(usedIn >= 0 ? { usedIn } : {}) })
  }
  return options
}
function togglePaneMenu(key: string): void {
  paneMenu.value = paneMenu.value === key ? null : key
}

/**
 * V14-PANE-02：量出所有窗格切换按钮的实测最大右缘（与 syncLegendOffsetWithButtons 同一选择器口径，排除「＋副图」按钮）。
 * 按钮宽度可变（最宽 136px），窄按钮的右缘小于宽兄弟按钮：只按锚点自身右缘算仍会压盖兄弟窗格的切换按钮。
 */
function measuredPaneSelectorMaxRight(): number | null {
  const root = paneSelectorsRoot.value
  if (!root) return null
  const rights = Array.from(root.querySelectorAll<HTMLElement>('.pane-selector-button:not(.pane-add-button)'))
    .map(el => el.getBoundingClientRect().right)
  if (!rights.length) return null
  return Math.max(...rights)
}

/** V14-PANE-01：量出锚点按钮与菜单自身尺寸，交给纯函数钳制到视口内（越界段不再滚不到）。 */
function updatePaneMenuPlacement(): void {
  const root = paneSelectorsRoot.value
  const menuEl = root?.querySelector<HTMLElement>('.pane-selector-menu') ?? null
  if (!menuEl) { paneMenuPlacement.value = null; return }
  const anchorEl = menuEl.parentElement?.querySelector<HTMLElement>('.pane-selector-button') ?? null
  if (!anchorEl) { paneMenuPlacement.value = null; return }
  const anchorRect = anchorEl.getBoundingClientRect()
  // 量自然宽度：先摘掉上一轮写进 style 的钳制宽度再量，否则「裁到多窄就再也回不去」
  // （窗口拉宽后菜单仍保持被裁过的窄宽，与样式表的固定宽度不一致）。
  const inlineWidth = menuEl.style.width
  menuEl.style.width = ''
  const naturalWidth = menuEl.offsetWidth || PANE_MENU_WIDTH
  menuEl.style.width = inlineWidth
  const isAddMenu = menuEl.classList.contains('pane-add-menu')
  // V14-PANE-02：普通窗格菜单横向避开所有窗格切换按钮（实测最大右缘 + 锚点间隙）；
  // 「＋副图」菜单在图表右下角、右对齐，不套净空。
  const measuredMaxRight = isAddMenu ? null : measuredPaneSelectorMaxRight()
  const clearLeft = measuredMaxRight === null ? undefined : measuredMaxRight + PANE_MENU_ANCHOR_GAP
  const placement = clampPaneMenuToViewport(
    { width: window.innerWidth, height: window.innerHeight },
    { left: anchorRect.left, top: anchorRect.top, right: anchorRect.right, bottom: anchorRect.bottom },
    { width: naturalWidth, height: menuEl.scrollHeight, maxHeight: PANE_MENU_MAX_HEIGHT },
    { align: isAddMenu ? 'right' : 'left', clearLeft },
  )
  paneMenuPlacement.value = placement
}
const paneMenuStyle = computed<CSSProperties>(() => {
  const placement = activeNoticeId.value ? noticePlacement.value : paneMenuPlacement.value
  if (!placement) return { visibility: 'hidden' }
  return {
    left: placement.left + 'px',
    top: placement.top + 'px',
    // 钳制后的盒宽必须落地：否则盒子仍按样式表的固定宽度渲染，窄视口下右缘越界。
    width: placement.width + 'px',
    maxHeight: placement.maxHeight + 'px',
    visibility: 'visible',
  }
})
function choosePaneOption(slot: number | null, option: PaneMenuOption): void {
  paneMenu.value = null
  if (slot === null) selectMainIndicator(option.selection as MainIndicatorSelection)
  else selectSubIndicator(slot, option.selection as SubIndicatorSelection)
}
function paneAddOptions(): PaneMenuOption[] {
  const slot = emptySubSlot.value
  if (slot < 0) return []
  // 添加只列尚未显示的指标；已在其它副图的项属于交换，留给各窗格自己的菜单。
  return paneMenuOptions(slot).filter(option => option.key !== 'none' && option.usedIn === undefined)
}
function addSubPane(option: PaneMenuOption): void {
  paneMenu.value = null
  if (emptySubSlot.value >= 0) selectSubIndicator(emptySubSlot.value, option.selection as SubIndicatorSelection)
}
function onPaneMenuPointerDown(event: PointerEvent): void {
  const hit = event.target as Node | null
  if (activeNoticeId.value && !noticePanel.value?.contains(hit) && !noticeAnchor.value?.contains(hit)) closeNotice(false)
  if (!paneMenu.value) return
  const target = event.target as Element | null
  if (target?.closest?.('.pane-selector, .pane-add-sub')) return
  paneMenu.value = null
}
function onPaneMenuKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !paneMenu.value) return
  event.preventDefault()
  event.stopPropagation()
  paneMenu.value = null
}
onMounted(() => {
  if (!props.standalone) document.addEventListener('pointerdown', onPaneMenuPointerDown, true)
  if (!props.standalone) document.addEventListener('keydown', onPaneMenuKeydown, true)
  if (!props.standalone) window.addEventListener('resize', updatePaneMenuPlacement)
  if (wrap.value && typeof ResizeObserver !== 'undefined') {
    paneSelectorObserver = new ResizeObserver(() => settlePaneSelectors())
    paneSelectorObserver.observe(wrap.value)
  }
  observePaneSelectorPanes()
  bumpPaneSelectors()
})
onUnmounted(() => {
  if (!props.standalone) document.removeEventListener('pointerdown', onPaneMenuPointerDown, true)
  if (!props.standalone) document.removeEventListener('keydown', onPaneMenuKeydown, true)
  if (!props.standalone) window.removeEventListener('resize', updatePaneMenuPlacement)
  paneSelectorObserver?.disconnect()
  paneSelectorObserver = null
  observedPaneSelectorDoms.clear()
  if (paneSelectorFrame !== null) cancelAnimationFrame(paneSelectorFrame)
  paneSelectorFrame = null
  if (paneSelectorSettleFrame !== null) cancelAnimationFrame(paneSelectorSettleFrame)
  paneSelectorSettleFrame = null
})
function drawings(): Drawing[] {
  return drawingsAt(activeMirrorBasis())
}
// Legacy saves can carry an explicit visibility flag. The library's visible also includes
// the temporary pane mask, so only round-trip flags read from the original drawings.
const savedDrawingVisibility = new Map<string, boolean>()
/** 按给定显示域序列化读回（真实价）：basis=null＝图上即真实域（镜像关闭态） */
function drawingsAt(basis: number | null): Drawing[] {
  if (!chart) return []
  const serialized = serializeDrawings(chart.getOverlays().filter(overlay => !(textPanel.value?.isNew && textPanel.value.id === overlay.id)), paneName, renderedBasis ?? undefined, props.timeframe)
  for (const drawing of serialized) {
    const visible = savedDrawingVisibility.get(drawing.id)
    if (visible !== undefined) Object.assign(drawing, { visible })
  }
  // INVERT-DRAWING-FOLLOW：镜像态图上锚点是镜像显示值，序列化读回（存储/持久面/撤销史/上报）
  // 一律反镜像回真实价——显示层变换不改写持久面（与 restoreDrawings 的 mirrorDrawings 对称）
  return basis === null ? serialized : unmirrorDrawings(serialized, basis)
}
function notifyHistory(): void { emit('historyChange', { undo: drawingHistory.canUndo, redo: drawingHistory.canRedo }) }
function recordDrawings(): void {
  if (props.readOnly || restoringDrawings || disposed || !restoredDrawings) return
  const snapshot = drawings()
  if (drawingHistory.record(snapshot)) { notifyHistory(); emit('drawingsChange', snapshot) }
}
// REC-CHART-C 语义操作上报（docs/engineering/recording-contract.md）：每次真实且成功的用户操作恰好
// 一条 operation；只读、恢复图形（restoringDrawings）与卸载后绝不外发。params 只带有限 JSON 的
// 语义图形（id/name/paneId/points），不透出库实例。
function emitOperation(action: Action, params?: JsonValue): void {
  if (props.standalone) return
  if (props.readOnly || restoringDrawings || disposed) return
  emit('operation', params === undefined ? { action } : { action, params })
}
function findDrawing(id: string): Drawing | null { return drawings().find(drawing => drawing.id === id) ?? null }
// move 去重：window pointerup 兜底（completePointerAction）会抢在 onPressedMoveEnd 之前把同一快照
// 写进历史，history.record 的布尔已被竞争消费，不能作为动作依据；改为按"overlayID＋最近一次已上报
// 快照"比较（纯助手见 recording/drawingOperations.ts），只有终态快照真的变化才发 move。
// 基线表由 restoreDrawings 整体重播种、删除路径逐 id 清除，保证与当前图形集合精确同步。
const lastReportedDrawing: ReportedDrawings = new Map()
function emitMoveIfChanged(id: string): void {
  const drawing = findDrawing(id)
  if (!drawing) return
  if (!hasUnreportedMove(lastReportedDrawing, drawing)) return
  markDrawingReported(lastReportedDrawing, drawing)
  emitOperation('chart.drawing.move', drawingOperationParams(drawing))
}
function emitDrawingAction(action: Action, id: string): void {
  const drawing = findDrawing(id)
  if (!drawing) return
  markDrawingReported(lastReportedDrawing, drawing)
  emitOperation(action, drawingOperationParams(drawing))
}
function restoreDrawings(items: Drawing[], resetHistory = false): void {
  if (!chart) return
  restoringDrawings = true
  // 首个可靠载入基准：旧无基准画线保留原值并采用之，带基准画线投影到当前基准（不猜创建日期）；
  // 撤销/重做恢复的历史快照各带自身基准，同路径投影回当前基准。
  if (!renderedBasis) renderedBasis = currentDrawingPriceBasis()
  if (renderedBasis) items = adoptDrawings(items, renderedBasis)
  // INVERT-DRAWING-FOLLOW：入参恒真实价（存储/撤销史/切换快照），镜像态喂库前整体镜像到显示域
  const mirrorTo = activeMirrorBasis()
  if (mirrorTo !== null) items = mirrorDrawings(items, mirrorTo)
  deselectLibrarySelected()
  closePanels()
  cancelDrawing()
  for (const overlay of chart.getOverlays()) if (!engineMarkNames.has(overlay.name)) chart.removeOverlay({ id: overlay.id })
  savedDrawingVisibility.clear()
  for (const item of items) {
    // 只读＝纯展示：lock+ignoreEvent 让保存画线只渲染，不进库的选中/拖动/右键交互链
    // 样式逐条保留保存时值（M2-DRAWING-01 缺陷②）：编辑/撤销重做/刷新回读不得被会话默认
    // 覆盖；工具偏好与箭头语义色只兜底无样式旧数据，默认样式仅用于新建（watch drawTool）。
    const fallbackStyle = item.name === 'bullArrow' || item.name === 'bearArrow'
      ? { line: { color: item.name === 'bullArrow' ? chartPalette().up : chartPalette().down } }
      : configuredOverlayStyle(item.name)
    const paneId = actualPaneId(item.paneId)
    if ('visible' in item && typeof item.visible === 'boolean') savedDrawingVisibility.set(item.id, item.visible)
    const visible = savedDrawingVisibility.get(item.id) !== false && (!props.mainHidden || paneId !== 'candle_pane')
    const id = chart.createOverlay({ ...item, styles: item.styles ?? fallbackStyle, paneId, visible, ...drawingEvents(), mode: props.magnet ?? 'weak_magnet', lock: props.readOnly, ignoreEvent: props.readOnly } as OverlayCreate)
    if (item.name === 'polyline' && id) {
      const overlay = chart.getOverlays({ id: id as string })[0] as unknown as { forceComplete: () => void }
      overlay?.forceComplete()
      ;(chart as any).getChartStore().progressOverlayComplete()
    }
  }
  clearMultiSelection()
  selectedOverlayId.value = null
  restoringDrawings = false
  if (resetHistory) { restoredDrawings = true; drawingHistory.reset(items); notifyHistory() }
  // 基线表精确同步到当前序列化图形：加载/撤销/重做/清空后旧快照与陈旧 id 一律作废——
  // 否则已加载/已撤销图形的首次按压被误报 move，移回旧端点的真实 move 被旧指纹吞掉
  syncReportedDrawings(lastReportedDrawing, drawings())
  updateAnchorDots()
}
function undoDrawing(): void { if (props.readOnly) return; const state = drawingHistory.undo(); if (state) { restoreDrawings(state); notifyHistory(); emit('drawingsChange', state); emitOperation('chart.drawing.undo') } }
function redoDrawing(): void { if (props.readOnly) return; const state = drawingHistory.redo(); if (state) { restoreDrawings(state); notifyHistory(); emit('drawingsChange', state); emitOperation('chart.drawing.redo') } }
let clearingDrawings = false
async function clearDrawings(): Promise<void> {
  if (clearingDrawings || props.readOnly || !chart || !drawings().length) return
  clearingDrawings = true
  try {
    if (!await confirmAction({ title: '清空画线', message: '清空当前训练的全部画线？', confirmLabel: '清空', tone: 'danger' })) return
    if (props.readOnly || disposed || !chart || !drawings().length) return
    const cleared = drawings().length
    restoreDrawings([])
    recordDrawings()
    emitOperation('chart.drawing.clear', { count: cleared })
  } finally {
    clearingDrawings = false
  }
}

function clampCount(value: number): number { return Math.min(MAX_COUNT, Math.max(MIN_COUNT, value)) }
function minimumBarSpace(): number { return Math.max(0.1, (chart?.getSize('candle_pane', 'main')?.width ?? 0) / (MAX_COUNT - 1)) }
function clampBarSpace(space: number): number { return Math.min(BAR_SPACE_MAX, Math.max(minimumBarSpace(), space)) }
function enforceVisibleLimit(): void {
  if (!chart) return
  const min = minimumBarSpace()
  if (chart.getBarSpace().bar < min) chart.setBarSpace(min)
}
function dateTimestamp(date: string): number { return Date.parse(`${date.length === 7 ? `${date}-01` : date}T00:00:00Z`) }
// date 必须随对象保留：动态加载的 before 参数取自 loadedData[0].date（KLineData 本身只有 timestamp）；
// amount 同理：捕获还原 Bar 需要原始成交额，toK 丢弃会让捕获假造/缺额。
// 字段顺序保持 volume→date 收尾（M2 frontend-contract 断言依赖该字面量结尾）
function toK(bar: Bar, timeframe: Timeframe): KLineData & Bar { return { chartTimeframe: timeframe, timestamp: dateTimestamp(bar.date), open: bar.open, high: bar.high, low: bar.low, close: bar.close, amount: bar.amount, ...(bar.periodEndDate ? { periodEndDate: bar.periodEndDate } : {}), volume: bar.volume, date: bar.date } }

function maHistoryMissing(): number {
  const warmup = maWarmup(appMaSettings.value)
  return warmup > 200 ? Math.max(0, MAX_VISIBLE_BARS + warmup - loadedData.length) : 0
}
function ensureMaHistory(): void {
  if (disposed || props.readOnly || !chart || !props.fetchEarlier || !hasMoreForward || loadingForward || !maHistoryMissing()) return
  // 10.0.3 has no public prepend method. Use its existing loader so the forward
  // callback preserves timestamps, viewport offset, overlays and indicator calculation.
  ;(chart as unknown as { getChartStore(): { _processDataLoad(type: 'forward'): void } }).getChartStore()._processDataLoad('forward')
}
async function loadEarlierBars(callback: (data: KLineData[], more?: DataLoadMore) => void, timeframe: Timeframe, version: number): Promise<void> {
  const first = loadedData[0] as (KLineData & { date?: string }) | undefined
  if (!first?.date || loadingForward || !props.fetchEarlier) { callback([], { forward: hasMoreForward }); return }
  loadingForward = true
  if (import.meta.env.MODE === 'journey') journeyEarlierPending++
  const forMa = maHistoryMissing() > 0
  let succeeded = false
  try {
    // 库的 forward 前插是自锚定的（可见范围按 diff+total 推算，diff 不变 → 同名日期不动），
    // 不要再做任何锚定/补偿滚动——额外滚动会把滚动差值打到负极限，引发视图塌缩与加载风暴
    const result = await props.fetchEarlier(first.date, forMa ? Math.min(1000, maHistoryMissing()) : LOAD_CHUNK_BARS, timeframe)
    if (disposed || version !== dataVersion) return
    const older = result.bars.map(bar => toK(bar, timeframe))
    if (older.length) {
      pop.cancel()
      cancelStatisticsGesture() // Prepending changes the meaning of every existing column index.
      loadedData = [...older, ...loadedData]; rebuildBarTimestamps()
    }
    result.hasMore = result.hasMore && older.length > 0
    hasMoreForward = result.hasMore
    // 前插喂库同样走镜像最后一跳（loadedData 事实源保持真实价）
    const basis = activeMirrorBasis()
    callback(basis === null ? older : mirrorBars(older, basis), { forward: result.hasMore })
    scheduleChartCapture()
    if (older.length) emit('barsExtended', toCaptureBars(loadedData, true))
    succeeded = true
    maHistoryError.value = ''
  } catch {
    if (!disposed && version === dataVersion) callback([], { forward: hasMoreForward })
    if (!disposed && version === dataVersion && forMa) maHistoryError.value = '均线历史加载失败'
  } finally {
    if (import.meta.env.MODE === 'journey') journeyEarlierPending--
    if (version === dataVersion) {
      loadingForward = false
      if (succeeded) queueMicrotask(ensureMaHistory)
    }
  }
}

function feedData(continueAdvance = false): void {
  closeTextReader()
  if (!continueAdvance) pop.cancel()
  if (!chart) return
  // 数据替换即作废信息卡锚点（旧内容对应旧序列，等待下一次十字线更新重建）
  hideHoverCard()
  // A timeframe change rebuilds the chart surface. Restore only drawings that
  // belong to the new period; the parent supplies the filtered snapshot.
  // 推进不清撤销历史：overlay 按时间戳锚定，库重载数据不改画线集合；除权推进的旧撤销步
  // 由 rebasePriceBasis/adoptDrawings 统一再投影（历史快照各带自身基准）。
  const timeframe = props.timeframe
  const surfaceRebuild = fedTimeframe !== timeframe
  fedTimeframe = timeframe
  previousPopFeed = popFeed()
  if (surfaceRebuild) {
    restoredDrawings = false
    drawingHistory.reset([])
  }
  clearMultiSelection()
  closePanels()
  maHistoryError.value = ''
  dataVersion++
  // 新数据版本＝视窗布局重建：同 view 也必须重放（appliedReplayView 去重只作用于同一数据版本内）
  appliedReplayView = null
  // 数据替换即作废挂起的视窗上报：旧数据上的用户手势不得在新 timeframe 数据上落账
  cancelViewportOperation()
  loadingForward = false
  const version = dataVersion
  chart.setPeriod({ type: timeframe === '1W' ? 'week' : timeframe === '1M' ? 'month' : 'day', span: 1 })
  loadedData = props.bars.map(bar => toK(bar, timeframe))
  rebuildBarTimestamps()
  hasMoreForward = props.hasMoreBars
  chart.setDataLoader({
    getBars: ({ type, callback }) => {
      // setPeriod synchronously re-enters the previous loader before setDataLoader replaces it.
      if (disposed || version !== dataVersion) return
      if (type === 'forward') { void loadEarlierBars(callback, timeframe, version); return }
      if (type === 'update') return
      // 10.0.3 在 callback 内同步应用初始数据：回放恢复排到一帧之后（等本次 feed 的默认视窗与
      // 布局落定，挂载时不被 resetView 覆盖），恢复完成后再调度首次捕获
      callback(chartFeedData(), { forward: hasMoreForward, backward: false })
      scheduleReplayRestore()
      scheduleChartCapture()
      queueMicrotask(ensureMaHistory)
      queueMicrotask(applyFormulaIndicators)
      emit('barsExtended', toCaptureBars(loadedData, true))
    },
  })
  // 只在本次行情已喂给图表后推进目标价。旧轨结束时不得提前读取下一份快照。
  phaseTarget = hasPhasePrice(props.currentPrice) ? { price: props.currentPrice, color: currentPriceColor() } : null
  applyLastPriceStyle()
  refreshMarks(true)
}

// REC-CHART 图表捕获（docs/engineering/recording-contract.md）：captureState 只读库内已加载数据
// （含补载历史，绝不限 props.bars）；feed 完成/补历史/视窗变化后 150ms 尾沿外发不可变 chartCapture；
// 只读回放与 replayView 程序恢复期间静默，避免捕获-恢复反馈循环。
function semanticPaneHeights(): Record<string, number> {
  if (!chart) return {}
  // M9-04C：公式 pane 不进入录像 paneHeights（不得把公式窗格高度写回 candle_pane）
  const formulaPaneIds = formulaPaneIdsOf(chart.getIndicators())
  const measured = contentPanes()
    .map(pane => ({ id: pane.id, height: normalSizes.get(pane.id)?.height ?? chart!.getSize(pane.id)?.height ?? 0 }))
  return paneHeightsForCapture(measured, formulaPaneIds, paneName)
}
function contentPanes() {
  const options = chart?.getPaneOptions()
  return (Array.isArray(options) ? options : options ? [options] : []).filter(pane => pane.id !== 'x_axis_pane')
}
// 录像持久面＝全周期画线（M2-DRAWING-01 缺陷③）：周期隔离是显示层口径（用户 2026-10-19
// 拍板），captureState 不得继承视图过滤——当前周期以图上序列化为权威（含最新编辑），
// 他周期从 props.allDrawings 全集原样并入（各带自身周期盖印与前复权基准），
// 回放按录像时周期与样式还原显示。
function allPeriodDrawings(): Drawing[] {
  return mergePeriodDrawings(drawings(), props.allDrawings, props.timeframe)
}
function captureState(): ChartCapture {
  if (!chart) throw new Error('K线图未初始化，无法生成图表捕获')
  // INVERT-CAPTURE-ISOLATION：捕获唯一源＝组件内真实序列 loadedData（含补历史，不限可见窗口）。
  // 镜像开启时库内喂入的是镜像显示序列，这里绝不能改读库内数据列表（M2-DRAWING-01
  // 「周期过滤渗入 capture」同构事故：显示层变换不得渗入持久面）。时间戳域镜像不变，视窗锚点等价。
  const range = chart.getVisibleRange()
  const view = captureView({ fromIndex: range.from, toIndex: range.to, data: loadedData, barSpace: chart.getBarSpace().bar, paneHeights: semanticPaneHeights() })
  return buildChartCapture({ timeframe: props.timeframe, bars: toCaptureBars(loadedData), drawings: allPeriodDrawings(), view, costPrice: props.chartCostPrice ?? props.costPrice })
}
/** 重挂前视窗捕获（REPLAY-VIEWPORT-01）：内容锚点与 captureState().view 同构，另带瞬态
 *  右侧空隔（diff≥0 走 getOffsetRightDistance 精确值，历史位回落 realTo 反解）。
 *  仅供只读回放重挂恢复传递，绝不进入录像/检查点（ChartCapture 记录格式不变）；失败返回 null */
function captureReplayView(): ReplayViewport | null {
  try {
    const view = captureState().view
    return {
      ...view,
      rightOffsetBars: replayRightOffsetBars({
        offsetRightDistancePx: chart?.getOffsetRightDistance() ?? 0,
        barSpace: chart?.getBarSpace().bar ?? 0,
        realTo: chart?.getVisibleRange().realTo ?? 0,
        dataCount: chart?.getDataList().length ?? 0,
      }),
    }
  } catch {
    return null
  }
}
let captureTimer: ReturnType<typeof setTimeout> | null = null
function cancelChartCapture(): void {
  if (captureTimer !== null) { clearTimeout(captureTimer); captureTimer = null }
}
function scheduleChartCapture(): void {
  if (props.standalone) return
  if (props.readOnly || restoringView || disposed || !chart) return
  cancelChartCapture()
  captureTimer = setTimeout(() => {
    captureTimer = null
    if (disposed || props.readOnly || restoringView || !chart) return
    try {
      emit('chartCapture', captureState())
    } catch (error) {
      // 定时器里的抛错父层接不到（emit 未执行、无处 try/catch）：转成 captureError 供录制层展示；
      // 只读回放静默；直接调用 captureState（expose）依旧原样抛出
      if (!disposed && !props.readOnly) emit('captureError', error instanceof Error ? error.message : String(error))
    }
  }, VIEWPORT_CAPTURE_THROTTLE_MS)
}
// chart.viewport 只认真实用户导航：wheel 平移、框选/轴缩放/窗格分隔拖动结束、中键平移结束、
// zoomBy/resetView 的用户调用。初始化 feed、默认 reset、补历史、replayView 恢复与布局 resize
// 不经这些入口，绝不冒充用户；恢复视窗前撤销挂起的上报，避免把恢复结果当作用户操作。
let viewportOpTimer: ReturnType<typeof setTimeout> | null = null
function cancelViewportOperation(): void {
  if (viewportOpTimer !== null) { clearTimeout(viewportOpTimer); viewportOpTimer = null }
}
function scheduleViewportOperation(): void {
  pop.cancel()
  if (props.standalone) return
  if (props.readOnly || disposed) return
  cancelViewportOperation()
  viewportOpTimer = setTimeout(() => {
    viewportOpTimer = null
    if (disposed || props.readOnly || restoringView || !chart) return
    const barSpace = chart.getBarSpace().bar
    if (!Number.isFinite(barSpace) || barSpace <= 0) return
    const range = chart.getVisibleRange()
    const view = captureView({ fromIndex: range.from, toIndex: range.to, data: loadedData, barSpace, paneHeights: semanticPaneHeights() })
    emitOperation('chart.viewport', { fromTimestamp: view.fromTimestamp, toTimestamp: view.toTimestamp, barSpace: view.barSpace, paneHeights: view.paneHeights })
  }, VIEWPORT_CAPTURE_THROTTLE_MS)
}
// replayView 恢复：feed 完成布局后按时间戳重定位右侧锚点（不套旧 dataIndex）、恢复 barSpace
// 与语义窗格高度；相同 view 不重复恢复，恢复期间静默捕获（库的视窗 action 为同步派发）。
// REPLAY-VIEWPORT-01：scrollToTimestamp 终态把锚点根钉在绘图区右缘（diff=锚点-(N-1)≤0），
// 重挂前的右侧空白预留（实时位 80px）会被整体左移吃掉——与普通跨日 init 重锚（实时位带
// 空白）不一致，跨画线变化边界来回翻转即用户所见「画面大平移＋右侧空白突然出现/消失」。
// 因此按捕获的 rightOffsetBars 在锚定后补一次修正滚动，把末根右侧空隔还原到重挂前值。
let appliedReplayView: string | null = null
let restoringView = false
function applyReplayView(view: ReplayViewport | undefined): void {
  if (!view || !chart || disposed || !loadedData.length) return
  const key = JSON.stringify(view)
  if (appliedReplayView === key) return
  appliedReplayView = key
  restoringView = true
  cancelChartCapture()
  cancelViewportOperation()
  try {
    for (const [name, height] of Object.entries(view.paneHeights)) {
      if (!Number.isFinite(height) || height <= 0) continue
      // 语义副图当前不存在（如录像带 KDJ 高度但 KDJ 偏好已关）：跳过该项，
      // 不得把副图高度写回 fallback 的 candle_pane（回放按当前开关渲染，M6-01 边界）
      if (name !== 'candle_pane' && actualPaneId(name) === 'candle_pane') continue
      clearPaneBudgetGesture()
      const replayPaneId = actualPaneId(name)
      const previous = paneHeightRequests.get(replayPaneId)
      if (previous) paneHeightRequests.set(replayPaneId, { ...previous, height })
      chart.setPaneOptions({ id: actualPaneId(name), height })
    }
    schedulePaneBudget()
    if (Number.isFinite(view.barSpace) && view.barSpace > 0) chart.setBarSpace(view.barSpace)
    const anchor = view.toTimestamp ?? view.fromTimestamp
    if (anchor !== null && Number.isFinite(anchor)) {
      chart.scrollToTimestamp(anchor)
      const anchorIndex = nearestIndexByTimestamp(loadedData, anchor)
      const correction = replayRestoreScrollDistance(anchorIndex, loadedData.length, chart.getBarSpace().bar, view.rightOffsetBars)
      if (correction !== 0) chart.scrollByDistance(correction, 0)
    }
  } finally {
    queueMicrotask(() => { restoringView = false })
  }
}
// 回放恢复的排程：挂载序是 feedData→resetView 同步完成，loader 回调内若同步恢复会被默认视窗覆盖，
// 因此借 rAF 排到本次 feed 的同步收尾与布局之后；恢复完成再补调度捕获（applyReplayView 会先取消恢复前的旧定时器）。
let replayRestoreFrame: number | null = null
function cancelReplayRestore(): void {
  if (replayRestoreFrame !== null) { cancelAnimationFrame(replayRestoreFrame); replayRestoreFrame = null }
}
function scheduleReplayRestore(): void {
  if (!props.replayView) return
  cancelReplayRestore()
  replayRestoreFrame = requestAnimationFrame(() => {
    replayRestoreFrame = null
    if (disposed || !chart || !props.replayView) return
    applyReplayView(props.replayView)
    scheduleChartCapture()
  })
}
watch(() => props.replayView, view => { if (view) applyReplayView(view) })
// 国内口径：最新价线线体/轴标签的方向色由 klinecharts 按 priceMark.last.upColor 系
// （相对前收，见 theme.ts）自动计算；这里按同一口径（涨跌相对前收）重涂标签底色，
// 保证标签与线体一致。跳空日阴阳与涨跌可能相反，不能按当日阴阳取色。
function applyLastPriceStyle(): void {
  if (!chart) return
  const last = props.bars.at(-1)
  const prev = props.bars.at(-2)
  const color = hasPhasePrice(props.currentPrice) ? currentPriceColor() : themedDirectionColor(phasePriceColor(last?.close, prev?.close))
  // 有阶段执行价时，阶段线负责唯一的线体和轴标签；内置最新价只在没有阶段价时使用。
  const showLastMark = !hasPhasePrice(props.currentPrice) && !props.mainHidden
  chart.setStyles({ candle: { priceMark: { last: { show: showLastMark, upColor: color, downColor: color, noChangeColor: color, text: { color: '#ffffff' } } } } })
}

function configurePhasePriceRange(): void {
  if (!chart) return
  // 正常纵轴在最新视窗纳入阶段执行价；浏览历史、手动纵轴缩放及副图保持原有范围规则。
  // overrideYAxis 会重设自动范围标志，故只在挂载时注册一次，不随主题/订单刷新调用。
  // CHART-INVERT-01：defaultRange 来自镜像显示序列时，纳入范围的价格须同经 displayValue
  // 变换到显示域，否则真实阶段价会把镜像纵轴拉到完全错位的范围。
  chart.overrideYAxis({ paneId: 'candle_pane', createRange: ({ defaultRange, chart: source }) => {
    const data = source.getDataList(), visible = source.getVisibleRange()
    const phase = visible.to >= data.length && hasPhasePrice(props.currentPrice) ? displayValue(props.currentPrice) : null
    const base = includePhasePriceRange(defaultRange, phase)
    return protectAutomaticPriceRange(base, data, visible, phase)
  } })
}

function currentPriceColor(): string {
  return themedDirectionColor(phasePriceColor(props.currentPrice, props.previousClose))
}

const markerLayer = ref<InstanceType<typeof TradeMarkers> | null>(null)
const locatedSeq = ref<number | null>(null)
function renderLocatedTrade(): void {
  if (!chart) return
  chart.removeOverlay({ name: 'bsMark' })
  if (props.mainHidden) return
  const trade = props.trades.find(t => t.seq === locatedSeq.value)
  if (!trade) return
  const timestamp = tradePeriodTimestamp(trade.date, props.timeframe)
  if (!exactBar(chart.getDataList(), timestamp)) return
  chart.createOverlay({ name: 'bsMark', lock:true, points: [{ timestamp, value: displayValue(trade.chartPrice ?? trade.price) }], extendData: { side: trade.side } })
}
function locateTrade(trade: TradeView | null) {
  locatedSeq.value = trade?.seq ?? null
  if (trade && chart) {
    const ts = tradePeriodTimestamp(trade.date, props.timeframe)
    if (exactBar(chart.getDataList(), ts)) {
      const x = chart.convertToPixel({timestamp:ts},{paneId:'candle_pane'}).x
      if (x !== undefined && (x < 0 || x > markerWidth.value)) chart.scrollToTimestamp(ts, 0)
    }
  }
  renderLocatedTrade()
}

function releasePhaseHold(): void {
  if (disposed) return
  phaseHold = null
  refreshMarks(true)
}

function refreshMarks(): void
function refreshMarks(fromData: boolean): void
function refreshMarks(fromData = false): void {
  if (!chart) return
  renderLocatedTrade(); chart.removeOverlay({ name: 'costLine' }); chart.removeOverlay({ name: 'phasePriceLine' }); chart.removeOverlay({ name: 'orderTriggerMark' })
  orderTooltip.value = null
  const cost = props.chartCostPrice ?? props.costPrice
  if (!props.mainHidden && cost !== null && cost > 0) chart.createOverlay({ name: 'costLine', points: [{ value: displayValue(cost) }], extendData: cost })
  // /next 快照先到时沿用已上屏的价和颜色，动画期间再等遮罩撤下。
  const shown = phaseHold ?? (fromData ? phaseTarget : phaseShown)
  const price = shown?.price ?? props.currentPrice
  const color = shown?.color ?? currentPriceColor()
  if (!props.mainHidden && hasPhasePrice(price)) {
    chart.createOverlay({ name: 'phasePriceLine', points: [{ value: displayValue(price) }], extendData: { price, color }, lock: true })
  }
  phaseShown = hasPhasePrice(price) ? { price, color } : null
  for (const order of props.orders.filter(order => !props.mainHidden && order.status === 'pending')) {
    chart.createOverlay({ name: 'orderTriggerMark', points: [{ value: displayValue(order.triggerPrice) }], extendData: { side: order.side, orderType: order.orderType, triggerPrice: order.triggerPrice, shares: order.shares, status: order.status } })
  }
  applyLastPriceStyle()
  updateMarkerLayout()
}

// 挂单触发点命中检测：指针落在任一挂单标记（价格轴圆点，横向触达区 98px、纵向 ±12px）上时
// 返回命中的挂单，按纵向距离就近排序；多笔挂单标记重叠时全部返回，悬浮层合并展示。
function hitPendingOrders(clientX: number, clientY: number): OrderView[] {
  if (props.mainHidden || !chart || !host.value) return []
  const pending = props.orders.filter(order => order.status === 'pending')
  if (!pending.length) return []
  const rect = host.value.getBoundingClientRect()
  const axis = chart.getSize('candle_pane', 'yAxis')
  const markerX = rect.left + (axis?.left ?? 0) - 7
  if (clientX < markerX - 86 || clientX > markerX + 12) return []
  const hits: Array<{ order: OrderView; distance: number }> = []
  for (const order of pending) {
    const point = chart.convertToPixel({ value: displayValue(order.triggerPrice) }, { paneId: 'candle_pane', absolute: true })
    const y = rect.top + (point.y ?? Number.NaN)
    if (!Number.isFinite(y)) continue
    const distance = Math.abs(clientY - y)
    if (distance <= 12) hits.push({ order, distance })
  }
  return hits.sort((a, b) => a.distance - b.distance).map(hit => hit.order)
}

// 挂单悬浮信息（用户 1.2.3 拍板：悬停显示、移开消失，取代 1.2.2 的点击显示）：
// 定位锚定触发点标记左上并钳制在图表宿主内（不随指针漂移）；命中多笔时合并展示。
function showOrderTooltip(orders: OrderView[]): void {
  if (!chart || !host.value || !orders.length) return
  const rect = host.value.getBoundingClientRect()
  const axis = chart.getSize('candle_pane', 'yAxis')
  const anchor = chart.convertToPixel({ value: displayValue(orders[0].triggerPrice) }, { paneId: 'candle_pane', absolute: true })
  const x = clampToHost((axis?.left ?? 0) - 190, 234, rect.width)
  const y = clampToHost((anchor.y ?? 0) - 28, 120, rect.height)
  const text = orders.map(orderTooltipText).join('\n')
  if (orderTooltip.value?.text === text && orderTooltip.value.x === x && orderTooltip.value.y === y) return
  orderTooltip.value = { x, y, text }
}

function orderTooltipText(order: OrderView): string {
  const direction = orderTriggerDirection(order) === 'up' ? '上触' : '下触'
  return `${order.side === 'buy' ? '买入' : '卖出'} · ${order.orderType === 'limit' ? '限价' : '止损'} · ${direction}触发价 ${order.triggerPrice.toFixed(2)} · ${order.shares} 股${order.reason ? `\n理由：${order.reason}` : ''}`
}

// 价格轴手动缩放（拖动/滚轮）会把 klinecharts 纵轴置为手动模式（范围冻结，双击价格轴是库内解除方式）。
// 我们的框选/键盘/复位缩放会改变可见 K 线，若纵轴仍冻结就不再自动适配，图表会整体漂移乃至移出视图；
// 因此这类缩放前必须恢复纵轴自动适配（buildTicks 在 flag=true 时按可见数据重建范围）。
function restoreYAxisAutoFit(): void {
  if (!chart) return
  const axes = chart.getYAxes({}) as unknown as Array<{ setAutoCalcTickFlag?: (flag: boolean) => void }>
  for (const axis of axes) axis.setAutoCalcTickFlag?.(true)
}
function visibleCount(): number { if (!chart) return 0; const range = chart.getVisibleRange(); return clampCount(Math.round(Math.max(1, range.to - range.from))) }
function restoreZoomEdge(lastIndex: number): void {
  if (!chart) return
  // At the live edge, leave room for the open-only column; historical zoom
  // still anchors to the exact last visible bar.
  if (props.timeframe === '1D' && props.openingPhase && hasPhasePrice(props.currentPrice) && lastIndex === chart.getDataList().length - 1) {
    chart.scrollToRealTime()
  } else chart.scrollToDataIndex(lastIndex)
}
function zoomBy(factor: number): void {
  if (!chart || !Number.isFinite(factor) || factor <= 0 || factor === 1) return
  const range = chart.getVisibleRange()
  const count = Math.max(1, range.to - range.from)
  const next = clampCount(Math.round(count * factor))
  const width = chart.getSize('candle_pane', 'main')?.width ?? 800
  // Few recorded bars can round to the same count; zoom their spacing instead
  // of swallowing the key. clampBarSpace still owns the 1..840 viewport limits.
  const space = next === count ? chart.getBarSpace().bar / factor : (width - RIGHT_MARGIN) / next
  restoreYAxisAutoFit()
  chart.setBarSpace(clampBarSpace(space))
  restoreZoomEdge(range.to - 1)
  emit('visibleCount', visibleCount())
  scheduleViewportOperation()
}
function moveCrosshair(delta: number): void {
  if (!chart) return
  const range = chart.getVisibleRange()
  if (crossIndex < range.from || crossIndex >= range.to) crossIndex = range.to - 1
  crossIndex = Math.min(range.to - 1, Math.max(range.from, crossIndex + delta))
  const bar = chart.getDataList()[crossIndex]
  if (!bar) return
  const pixel = chart.convertToPixel({ dataIndex: crossIndex, value: bar.close }, { paneId: 'candle_pane' })
  if (props.mainHidden) {
    const sub = contentPanes().find(p => p.id !== 'candle_pane' && (chart?.getSize(p.id)?.height ?? 0) > 0)
    if (!sub) return
    chart.executeAction('onCrosshairChange', { x: pixel.x, y: chart.getSize(sub.id)!.height / 2, paneId: sub.id })
    quotePointer = null
    quoteIndex.value = crossIndex
    return
  }
  const pane = chart.getSize('candle_pane')
  const anchorY = pane ? pane.top + pane.height / 2 : 100
  chart.executeAction('onCrosshairChange', { x: pixel?.x ?? 0, y: anchorY, paneId: 'candle_pane' }); showHoverCardNow(crossIndex, pixel?.x ?? 0, anchorY)
}

// CHART-ZOOM-01：键盘平移（Shift+←/→）。按当前柱宽平移整数根 K 线；边界由库的左右留白/最小根数钳制，
// 平移只移动视窗不改缩放；录像 viewport 上报走 scheduleViewportOperation 的既有用户导航路径。
function panBy(bars: number): void {
  if (!chart || !Number.isInteger(bars) || bars === 0) return
  const space = chart.getBarSpace().bar
  if (!(space > 0)) return
  restoreYAxisAutoFit()
  // 库的 scrollByDistance 正距离＝视窗左移（看更早）；panBy 以 +1＝向右/更新 为语义
  chart.scrollByDistance(-bars * space, 0)
  scheduleViewportOperation()
}
// 复位视窗：只有 userInitiated 复位（回到最新按钮、Home 键）算用户导航并上报 chart.viewport。
// 挂载初始化与父层的程序化复位（timeframe/数据加载）必须传 resetView(false)，绝不冒充用户操作
function resetView(userInitiated = true): void { if (!chart) return; crossIndex = -1; chart.executeAction('onCrosshairChange', {}); hideHoverCard(); restoreYAxisAutoFit(); const width = chart.getSize('candle_pane', 'main')?.width ?? 800; chart.setBarSpace(Math.max(2, (width - RIGHT_MARGIN) / props.defaultCount)); chart.scrollToRealTime(0); emit('visibleCount', props.defaultCount); if (userInitiated) scheduleViewportOperation() }
function selectionRect(): HTMLElement | null { return host.value?.parentElement?.querySelector('.select-rect') ?? null }
// 计算框选绘图区边界：右缘＝主图价格轴 bounding.left（getSize 的 right/bottom 恒 0，只能用 left+width），
// 底缘＝时间轴 pane（x_axis_pane）的 top，顶缘＝主图 pane 的 top。
function computePlotBounds(): void {
  plotBounds = null
  if (!chart || !hostRect) return
  const yAxis = chart.getSize('candle_pane', 'yAxis')
  const xAxis = chart.getSize('x_axis_pane')
  const pane = chart.getSize('candle_pane')
  if (!yAxis || !xAxis || !pane) return
  plotBounds = { right: yAxis.left, top: pane.top, bottom: xAxis.top }
}
// 框选坐标钳制在绘图区内：指针拖进价格轴/训练控制台时，选中框与缩放范围都止步于绘图区边界。
function hostX(clientX: number): number {
  if (!hostRect) hostRect = host.value?.getBoundingClientRect() ?? null
  const x = clientX - (hostRect?.left ?? 0)
  return Math.max(0, Math.min(plotBounds?.right ?? hostRect?.width ?? x, x))
}
function paneIdAt(clientY: number): string | null {
  if (!chart) return null
  hostRect = host.value?.getBoundingClientRect() ?? null
  const y = clientY - (hostRect?.top ?? 0)
  const panes = chart.getPaneOptions()
  const list = (Array.isArray(panes) ? panes : [panes]) as Array<{ id: string }>
  for (const pane of list) {
    const size = chart.getSize(pane.id)
    if (size && y >= size.top && y < size.top + size.height) return pane.id
  }
  return null
}
// 图层约定：框选缩放只属于主图背景层，仅在 candle_pane 区域按下左键时启动；
// VOL/MACD/KDJ 副图与坐标轴区域不触发框选。B/S 标记与成本线是 ignoreEvent 的纯渲染层，
// 不拦截指针事件，因此不会与框选互相干扰。
// 价格轴（主图 y 轴）区域判定：klinecharts 原生在轴上滚轮缩放纵轴比例。
// 平移、框选都必须避开该区域，避免与纵轴缩放互相干扰（用户口径：两种滚轮逻辑分离）。
// 注意：getSize 的 bounding 只可靠提供 left/top/width/height（right/bottom 恒 0）
function isOverPriceAxis(clientX: number, clientY: number): boolean {
  if (!chart) return false
  if (!hostRect) hostRect = host.value?.getBoundingClientRect() ?? null
  if (!hostRect) return false
  const x = clientX - hostRect.left
  const y = clientY - hostRect.top
  // 主图与副图地位相同（用户 D4 验收拍板）：任一绘图 pane 的 y 轴区域都按"轴"处理
  const panes = chart.getPaneOptions()
  const list = (Array.isArray(panes) ? panes : [panes]) as Array<{ id: string }>
  for (const pane of list) {
    if (pane.id === 'x_axis_pane') continue
    const zone = chart.getSize(pane.id, 'yAxis')
    if (!zone) continue
    if (x >= zone.left && x <= zone.left + zone.width && y >= zone.top && y <= zone.top + zone.height) return true
  }
  return false
}
// 绘图 pane 判定：主图与副图同权（x 轴除外）——框选/多选/Ctrl 点选/按线补齐在各绘图 pane 同规则
function isDrawPane(paneId: string | null): boolean {
  return !!paneId && paneId !== 'x_axis_pane'
}
function isOverPaneSeparator(event: MouseEvent | PointerEvent): boolean {
  if (!chart || !host.value) return false
  const separators = (chart as unknown as {
    getSeparatorPanes: () => Map<unknown, {
      getBounding: () => { left: number; top: number; width: number; height: number }
      getWidget: () => { getContainer: () => HTMLElement }
    }>
  }).getSeparatorPanes()
  const hostBounds = host.value.getBoundingClientRect()
  const x = event.clientX - hostBounds.left, y = event.clientY - hostBounds.top
  for (const separator of separators.values()) {
    const bounds = separator.getBounding()
    if (bounds.height <= 0) continue
    const container = separator.getWidget().getContainer()
    // Match v10's full separator hit band, including its margins and fill/y-axis width.
    const height = container.offsetHeight
    const top = bounds.top - Math.round((height - chart.getStyles().separator.size) / 2)
    const targetInside = event.target instanceof Node && container.contains(event.target)
    if (targetInside || (x >= bounds.left && x <= bounds.left + bounds.width && y >= top && y <= top + height)) return true
  }
  return false
}
function beginPaneResize(event: PointerEvent): void {
  clearPaneBudgetGesture()
  const geometry = paneBudgetGeometry()
  if (geometry && chart) {
    const options = chart.getPaneOptions()
    const panes = Array.isArray(options) ? options : options ? [options] : []
    paneBudgetGesture = { ...geometry, heights: new Map(panes.map(pane => [pane.id, pane.height])), fraction: lastPaneBudgetFraction }
    paneBudgetDragPending = true
  }
  paneResizePointerId = event.pointerId
  selecting = false
  multiDragStart = null
  multiBounds = null
  multiRect.value = null
  axisScaleDrag = false
  plotBounds = null
  chart?.setScrollEnabled(!props.drawTool)
  const rect = selectionRect(); if (rect) rect.style.display = 'none'
}
function onPaneResizeCancel(event: PointerEvent): void {
  if (statisticsGesture?.pointerId === event.pointerId) closeStatistics()
  if (rulerDrag?.pointerId === event.pointerId) rulerDrag = null
  if (event.pointerId === paneResizePointerId) {
    paneResizePointerId = null
    // Cancellation restores the last accepted preference; only a completed gesture may commit a delta.
    clearPaneBudgetGesture()
    schedulePaneBudget()
  }
}
function onPointerDown(event: PointerEvent): void {
  armStandalonePointerFallback()
  pressedNote = null
  pop.cancel()
  const eventTarget = event.target as Element | null
  // 两点测量面板/边界拖动拥有自己的指针手势（在组件内处理），宿主捕获阶段直接放行
  if (eventTarget?.closest?.('.range-measure-panel, .range-measure-handle')) return
  if (event.button === 1 && chart) {
    middlePan = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, phase: 'pressed' }
  }
  // CHART-PAN-01：时间轴拖动平移。必须最先裁决：x_axis_pane 不属于绘图 pane，
  // 此分支让时间轴独占本次手势（框选/测量/多选/分隔条都不会在时间轴启动）。
  if (event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
    && !props.drawTool && !props.multiSelect && paneResizePointerId === null && !axisScaleDrag
    && paneIdAt(event.clientY) === 'x_axis_pane') {
    timeAxisPan = { pointerId: event.pointerId, lastX: event.clientX }
    reportPanChange()
    hideHoverCard()
    if (host.value) host.value.style.cursor = 'grabbing'
    event.preventDefault(); event.stopPropagation()
    return
  }
  if (rulerOn.value && event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && statisticsHit(event)) {
    if (grabRulerPoint(event)) { event.preventDefault(); event.stopPropagation(); return }
    const point = rulerPointAt(event)
    if (point) rulerPoints.value = rulerPoints.value.length === 1 ? [...rulerPoints.value, point] : [point]
    event.preventDefault(); event.stopPropagation(); return
  }
  if (event.button === 2) suppressStatisticsContext = !!props.drawTool
  if (event.button === 2 && !props.drawTool && !props.multiSelect && paneResizePointerId === null && !axisScaleDrag && statisticsHit(event)) {
    hostRect = host.value?.getBoundingClientRect() ?? null
    if (hitTestUserOverlay(event.clientX, event.clientY)) return
    const index = statisticsIndex(event.clientX, false)
    if (index !== null) {
      closePanels(); hideHoverCard()
      statisticsGesture = { pointerId: event.pointerId, index }; suppressStatisticsContext = true
      emit('panelChange', true); event.preventDefault(); event.stopPropagation(); return
    }
  }
  if (event.button !== 0 || !chart) return
  // Native separator drag owns the whole gesture; its widget applies dragEnabled/min-height rules.
  if (isOverPaneSeparator(event)) { beginPaneResize(event); return }
  // 画线模式下不启动框选：事件放行给 klinecharts overlay 取点交互（三态模式机隔离）
  if (props.drawTool) return
  // 主图与副图同权：框选缩放/多选框选在任一绘图 pane 启动（用户 D4 验收拍板：操作逻辑主副图一致）
  if (!isDrawPane(paneIdAt(event.clientY))) return
  hostRect = host.value?.getBoundingClientRect() ?? null
  // 指针命中用户画线：放行给库内选择/拖拽，不启动框选——否则拖动已画线段会触发框选缩放（用户 D1 验收反馈）
  const hit = hitTestUserOverlay(event.clientX, event.clientY)
  if (hit) {
    if (hit.name === 'textAnnotation' && (hit.extendData as Partial<TextForm> | null)?.collapsed === true
      && !props.multiSelect && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey
      && !measurementRange.value && !rulerOn.value && !hitPendingOrders(event.clientX, event.clientY).length) {
      pressedNote = { id: hit.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY }
    }
    return
  }
  if (isOverPriceAxis(event.clientX, event.clientY)) return
  // 空白按下＝点击了画线以外区域：立即解除库内持久选中态（用户 D4 验收拍板，
  // 框选拦截会吞掉库的空白 click 解除链路，必须主动解除——否则端点常显假选中）
  deselectLibrarySelected()
  // 多选模式：绘图 pane 空白的框选拖拽变为划线批量选中（不缩放 K 线；平移走中键、缩放走键盘）
  if (props.multiSelect) {
    const sx = event.clientX - (hostRect?.left ?? 0)
    const sy = event.clientY - (hostRect?.top ?? 0)
    multiDragStart = { x: sx, y: sy }
    computePlotBounds()
    multiBounds = plotBounds
    multiRect.value = { left: sx, top: sy, width: 0, height: 0 }
    return
  }
  selecting = true
  computePlotBounds()
  selectStartX = hostX(event.clientX)
  chart.setScrollEnabled(false)
  const rect = selectionRect(); if (rect) { rect.style.left = `${selectStartX}px`; rect.style.width = '0px'; rect.style.display = 'block'; if (plotBounds) { rect.style.top = `${plotBounds.top}px`; rect.style.height = `${Math.max(0, plotBounds.bottom - plotBounds.top)}px` } }
}
function onPointerMove(event: PointerEvent): void {
  if (pressedNote?.pointerId === event.pointerId && Math.hypot(event.clientX - pressedNote.x, event.clientY - pressedNote.y) > 3) pressedNote = null
  // 宿主监听与 window 兜底可能收到同一个事件对象：只处理一次（与 lastPointerUpEvent 同一手法）。
  if (lastPointerMoveEvent === event) return
  lastPointerMoveEvent = event
  if (middlePan?.pointerId === event.pointerId && middlePan.phase === 'armed' && (event.buttons & 4)
    && Math.hypot(event.clientX - middlePan.x, event.clientY - middlePan.y) > 3) {
    middlePan.phase = 'panning'
    reportPanChange()
  }
  if (rulerDrag?.pointerId === event.pointerId) {
    const point = rulerPointAt(event)
    if (point) rulerPoints.value[rulerDrag.index] = point
    return
  }
  if (statisticsGesture) {
    if (event.pointerId !== statisticsGesture.pointerId) return
    const end = statisticsIndex(event.clientX)
    if (end !== null) {
      if (statisticsGesture.index !== end) updateStatisticsRect(end)
      else statisticsRect.value = null
    }
    return
  }
  if (timeAxisPan) {
    if (event.pointerId !== timeAxisPan.pointerId) return
    const dx = event.clientX - timeAxisPan.lastX
    if (dx !== 0 && chart) {
      timeAxisPan.lastX = event.clientX
      chart.scrollByDistance(dx, 0)
      scheduleViewportOperation()
    }
    return
  }
  if (paneResizePointerId !== null) return
  // M6-03 信息卡可见性跟随十字线：库在指针移到价格轴/时间轴/分隔条时不派发 onCrosshairChange
  // 但已清除十字线，这里兜底隐藏（指针在图表外或轴区都不该有卡；挂起中的停留计时一并取消）
  if ((hoverCard.value !== null || hoverTimer !== null || quoteIndex.value !== null) && host.value) {
    hostRect = host.value.getBoundingClientRect()
    const outside = event.clientX < hostRect.left || event.clientX > hostRect.right || event.clientY < hostRect.top || event.clientY > hostRect.bottom
    if (outside || isOverPriceAxis(event.clientX, event.clientY) || !isDrawPane(paneIdAt(event.clientY))) hideHoverCard()
  }
  // 挂单标记悬停信息：无按键移动时命中即显示、离开标记区即隐藏（拖拽与框选期间不打扰）
  if (event.buttons === 0 && !selecting && !multiDragStart && !props.drawTool) {
    const hits = hitPendingOrders(event.clientX, event.clientY)
    if (hits.length) showOrderTooltip(hits)
    else if (orderTooltip.value) orderTooltip.value = null
  }
  if (host.value && !props.drawTool && event.buttons === 0) {
    hostRect = host.value.getBoundingClientRect()
    // CHART-PAN-01：悬停时间轴显示抓手，提示可拖动平移；其余保持既有指针语义
    host.value.style.cursor = paneIdAt(event.clientY) === 'x_axis_pane' ? 'grab' : hitTestUserOverlay(event.clientX, event.clientY) ? 'pointer' : ''
  }
  // 纵轴缩放拖拽中：把指针位置重路由回轴区域，库原生缩放持续生效（与框选互斥）
  if (axisScaleDrag) { dispatchSyntheticAxisMove(event); scheduleMarkerLayout(); return }
  // 有多选成员时实时跟随（拖拽画线/端点时库移动 points，dots 须同步）
  if (multiSelectedIds.value.length) updateAnchorDots()
  // 多选模式橡皮筋矩形更新（钳制在绘图区内，口径修订七）
  if (multiDragStart) {
    const cur = {
      x: Math.min(Math.max(event.clientX - (hostRect?.left ?? 0), 0), multiBounds?.right ?? Number.MAX_SAFE_INTEGER),
      y: Math.min(Math.max(event.clientY - (hostRect?.top ?? 0), multiBounds?.top ?? 0), multiBounds?.bottom ?? Number.MAX_SAFE_INTEGER),
    }
    multiRect.value = {
      left: Math.min(multiDragStart.x, cur.x),
      top: Math.min(multiDragStart.y, cur.y),
      width: Math.abs(cur.x - multiDragStart.x),
      height: Math.abs(cur.y - multiDragStart.y),
    }
    return
  }
  if (!selecting) return
  const current = hostX(event.clientX); const rect = selectionRect()
  if (rect) { rect.style.left = `${Math.min(selectStartX, current)}px`; rect.style.width = `${Math.abs(current - selectStartX)}px` }
}
function reportPanChange(): void {
  const panning = timeAxisPan !== null || middlePan?.phase === 'panning'
  if (panning === reportedPanning) return
  reportedPanning = panning
  emit('panChange', panning)
}
function finishPointerPan(event: Pick<PointerEvent, 'pointerId'>): boolean {
  const wasTimeAxisPan = timeAxisPan && event.pointerId === timeAxisPan.pointerId
  if (wasTimeAxisPan) {
    timeAxisPan = null
    if (host.value) host.value.style.cursor = ''
    scheduleViewportOperation()
  }
  if (middlePan?.pointerId === event.pointerId) middlePan = null
  reportPanChange()
  return !!wasTimeAxisPan
}
function cancelTimeAxisPan(): void {
  pressedNote = null
  if (timeAxisPan) finishPointerPan(timeAxisPan)
  if (middlePan) finishPointerPan(middlePan)
}
function onTimeAxisPanCancel(event: PointerEvent): void {
  pressedNote = null
  finishPointerPan(event)
  disarmStandalonePointerFallback()
}

let standalonePointerFallback = false
let lastPointerUpEvent: PointerEvent | null = null
let lastPointerMoveEvent: PointerEvent | null = null
/** 独立实例（V14-PREVIEW-03）的手势收尾兜底：只在手势进行期间临时挂 window 的 pointerup/pointercancel/pointermove/blur，
 *  收尾后立即摘掉；宿主级常驻监听仍然不注册。没有这层兜底时，在时间轴上拖动、把指针移出图表再松手，
 *  timeAxisPan 收不到 pointerup，平移会卡住、光标停在 grabbing（训练页靠常驻 window 监听收尾）；
 *  指针移出图表后 pointermove 也收不到，滚动量会停在原地。
 *  处理函数按 pointerId 判定，不匹配时是空操作，不会响应训练页的手势。 */
function armStandalonePointerFallback(): void {
  if (!props.standalone || standalonePointerFallback) return
  standalonePointerFallback = true
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onTimeAxisPanCancel)
  window.addEventListener('pointermove', onPointerMove)
  // 失焦时连统计/测量手势一起取消（独立实例没有常驻的 window 失焦监听）
  window.addEventListener('blur', cancelStatisticsGesture)
  window.addEventListener('blur', onStandaloneBlur)
}
function disarmStandalonePointerFallback(): void {
  if (!standalonePointerFallback) return
  standalonePointerFallback = false
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onTimeAxisPanCancel)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('blur', cancelStatisticsGesture)
  window.removeEventListener('blur', onStandaloneBlur)
}
function onStandaloneBlur(): void { cancelTimeAxisPan(); disarmStandalonePointerFallback() }
function onPointerUp(event: PointerEvent): void {
  // 宿主监听与 window 兜底可能收到同一个事件对象：只处理一次。
  if (lastPointerUpEvent === event) return
  lastPointerUpEvent = event
  try { handlePointerUp(event) } finally { disarmStandalonePointerFallback() }
}
function handlePointerUp(event: PointerEvent): void {
  if (finishPointerPan(event)) return
  if (pressedNote?.pointerId === event.pointerId) {
    const note = pressedNote
    pressedNote = null
    if (event.button === 0 && Math.hypot(event.clientX - note.x, event.clientY - note.y) <= 3) openTextReader(note.id)
  }
  if (rulerDrag?.pointerId === event.pointerId) { rulerDrag = null; return }
  if (statisticsGesture && event.pointerId === statisticsGesture.pointerId && event.button === 2) {
    const from = statisticsGesture.index, to = statisticsHit(event) ? statisticsIndex(event.clientX, false) : null
    closeStatistics()
    if (to !== null && from !== to) {
      measurementRange.value = { from: Math.min(from,to), to: Math.max(from,to) }
      measurementTick.value++; emit('panelChange', true)
      void nextTick(() => host.value?.parentElement?.querySelector<HTMLElement>('.range-measure-panel')?.focus({ preventScroll: true }))
    }
    return
  }
  if (event.pointerId === paneResizePointerId) { paneResizePointerId = null; scheduleViewportOperation(); return }
  // 中键释放：库的 mouseUp 处理只认左键（button=1 直接 return），补发合成左键 mouseup
  // 让库完成滚动状态清理——否则残留的 _startScrollCoordinate 会让松键后的自由移动鼠标持续平移
  if (event.button === 1 && chart) {
    const container = host.value?.firstElementChild as HTMLElement | null
    container?.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: event.clientX, clientY: event.clientY }))
    scheduleViewportOperation()
  }
  // 纵轴缩放拖拽结束（松手才算完成一次交互）
  if (axisScaleDrag) { axisScaleDrag = false; scheduleViewportOperation(); return }
  // 多选模式框选结束：矩形相交的画线加入多选集合；极小框选＝点空白，清空多选
  if (multiDragStart) {
    const cur = {
      x: Math.min(Math.max(event.clientX - (hostRect?.left ?? 0), 0), multiBounds?.right ?? Number.MAX_SAFE_INTEGER),
      y: Math.min(Math.max(event.clientY - (hostRect?.top ?? 0), multiBounds?.top ?? 0), multiBounds?.bottom ?? Number.MAX_SAFE_INTEGER),
    }
    const rect = {
      left: Math.min(multiDragStart.x, cur.x),
      top: Math.min(multiDragStart.y, cur.y),
      width: Math.abs(cur.x - multiDragStart.x),
      height: Math.abs(cur.y - multiDragStart.y),
    }
    if (rect.width > 4 && rect.height > 4) selectDrawingsInRect(rect)
    else clearMultiSelection()
    multiDragStart = null
    multiRect.value = null
    return
  }
  if (!selecting || !chart) return
  selecting = false; chart.setScrollEnabled(true)
  const rect = selectionRect(); if (rect) rect.style.display = 'none'
  const end = hostX(event.clientX)
  const width = chart.getSize('candle_pane', 'main')?.width ?? 800
  const drawable = Math.max(1, width - RIGHT_MARGIN)
  if (end >= selectStartX) {
    // 右滑：选中的 K 线范围放大到铺满主图（选中几根就放大到几根，柱宽上限见 BAR_SPACE_MAX）
    if (end - selectStartX < 12) return
    restoreYAxisAutoFit()
    const from = chart.convertFromPixel([{ x: selectStartX }], { paneId: 'candle_pane' })[0]?.dataIndex
    const to = chart.convertFromPixel([{ x: end }], { paneId: 'candle_pane' })[0]?.dataIndex
    if (from === undefined || to === undefined) return
    const count = clampCount(Math.abs(to - from) + 1)
    chart.setBarSpace(clampBarSpace(drawable / count)); restoreZoomEdge(Math.max(from, to)); emit('visibleCount', count); scheduleViewportOperation()
  } else {
    // 左滑：按滑动距离占主图宽度的比例缩小，容纳更多 K 线；右端锚定不动。
    const dragWidth = selectStartX - end
    if (dragWidth < 12) return
    restoreYAxisAutoFit()
    const range = chart.getVisibleRange()
    const current = Math.max(1, range.to - range.from)
    const count = clampCount(Math.round(current * drawable / dragWidth))
    chart.setBarSpace(clampBarSpace(drawable / count)); restoreZoomEdge(range.to - 1); emit('visibleCount', count); scheduleViewportOperation()
  }
}
function onPaneDblClick(event: MouseEvent): void {
  if (!chart || props.drawTool) return
  if (isOverPaneSeparator(event)) return
  const paneId = paneIdAt(event.clientY)
  if (!paneId || paneId === 'candle_pane' || paneId === 'x_axis_pane') return
  const panes = chart.getPaneOptions(); const list = (Array.isArray(panes) ? panes : [panes]) as Array<{ id: string; state?: string }>
  const maximized = list.find(pane => pane.id === paneId)?.state === 'maximize'
  for (const pane of list) if (pane.state === 'maximize' && pane.id !== paneId) chart.setPaneOptions({ id: pane.id, state: 'normal' })
  chart.setPaneOptions({ id: paneId, state: maximized ? 'normal' : 'maximize' })
  schedulePaneBudget()
}
// 用户画线命中判定：指针落在画线锚点（±8px）或线体（点到线段距离≤7px）上时，放行给库内选择/拖拽，
// 不启动框选——否则拖动已画线段会与框选缩放重叠（用户 D1 验收反馈）。阈值与计划 D25 hover 加粗一致。
// 返回命中的 overlay 实例（库内同一实例，供按下状态补齐），未命中返回 null。
function hitTestUserOverlay(clientX: number, clientY: number): OverlayLike | null {
  if (!chart || !hostRect) return null
  const x = clientX - hostRect.left
  const y = clientY - hostRect.top
  const overlays = visibleUserOverlays()
  const currentPane = paneIdAt(clientY)
  if (isOverPriceAxis(clientX, clientY)) return null
  for (const overlay of overlays.reverse()) {
    if (overlay.paneId !== currentPane) continue
    const { anchors, segs, polygon } = overlayHitGeometry(overlay)
    // A collapsed note is a button-sized rectangle, not a line with a grab margin.
    if (overlay.name === 'textAnnotation' && (overlay.extendData as Partial<TextForm> | null)?.collapsed === true) {
      const start = polygon?.[0], end = polygon?.[2]
      if (start && end && x >= start.x && x <= end.x && y >= start.y && y <= end.y) return overlay
      continue
    }
    if (polygon && pointInPolygon({ x, y }, polygon)) return overlay
    // 锚点命中（±8px，始终用真实端点）
    for (const c of anchors) if (Math.hypot(c.x - x, c.y - y) <= 8) return overlay
    // 线体命中（≤7px）：射线/直线的线段已按图元覆盖范围延伸——延伸段同样可选中（用户 D3 验收反馈）
    for (const seg of segs) {
      const [a, b] = seg
      if (distanceToSegment(x, y, a, b) <= 7) return overlay
    }
  }
  return null
}
function distanceToSegment(px: number, py: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x; const dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  if (lengthSq === 0) return Math.hypot(px - a.x, py - a.y)
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lengthSq))
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy))
}
function onGlobalWheelCancel(event: WheelEvent): void {
  if (!statisticsGesture && !measurementRange.value && !rulerOn.value) return
  // 面板内滚动查看统计不禁用测量；图表/边界上的滚轮等同平移手势，取消测量
  if ((event.target as Element | null)?.closest?.('.range-measure-panel,.ruler-panel')) return
  cancelStatisticsGesture()
}

function onWheel(event: WheelEvent): void {  event.preventDefault()
  closeTextReader()
  pop.cancel()
  cancelStatisticsGesture()
  // 价格轴上滚轮＝klinecharts 原生纵轴比例缩放（不平移）；其余区域滚轮＝K 线平移
  scheduleMarkerLayout()
  if (isOverPriceAxis(event.clientX, event.clientY)) return
  // CHART-ZOOM-01：Ctrl+滚轮缩放（以视图右端为锚，与键盘 ↑/↓ 同一 zoomBy 口径）；普通滚轮保持平移。
  if (event.ctrlKey) {
    if (event.deltaY === 0) return
    zoomBy(event.deltaY > 0 ? 1.3 : 1 / 1.3)
    return
  }
  chart?.scrollByDistance(event.deltaY !== 0 ? event.deltaY : event.deltaX, 0)
  scheduleViewportOperation()
}

// CHART-ZOOM-01：关闭 klinecharts 内置键盘热键（其 Shift+←/→ 会与应用平移快捷键重复执行）——应用快捷键系统唯一权威
onMounted(() => { if (!host.value) return;
  chart = init(host.value, { locale: 'zh-CN', timezone: 'Asia/Shanghai', styles: chartStyles(theme.value), hotkey: { enabled: false } }) as RuntimeChart | null; if (!chart) return; const layout = (chart as unknown as { _chartStore?: { getLayoutOptions?: () => { barSpaceLimit?: { min?: number; max?: number } } } })._chartStore?.getLayoutOptions?.(); if (layout?.barSpaceLimit) { layout.barSpaceLimit.min = 0.1; layout.barSpaceLimit.max = BAR_SPACE_MAX; } chart.setSymbol({ ticker: props.standalone ? 'preview' : 'training', pricePrecision: 2, volumePrecision: 0 }); chart.setPeriod({ type: 'day', span: 1 }); chart.setOffsetRightDistance(RIGHT_MARGIN); chart.setZoomEnabled(false); chart.setLeftMinVisibleBarCount(MIN_COUNT); chart.setRightMinVisibleBarCount(1); // MA 的周期与线色一律由 applyMaSettings() 从「MA 设置」写入（主题页改的也是那份数据），
// 建实例时不再写死颜色，避免出现第二份无处生效的均线配色。
if (!props.standalone) mountPriceGaps(chart)
chart.createIndicator({ name: 'MA', calcParams: [25, 60, 144], paneId: 'candle_pane' }, true); applySubchartPanes(); applyFormulaIndicators(); applyLegendVisibility(); void nextTick(sizeInitialTrainingPanes); chart.subscribeAction('onVisibleRangeChange', () => { cancelStatisticsGesture(); emit('visibleCount', visibleCount()); updateAnchorDots(); scheduleChartCapture() }); chart.subscribeAction('onCrosshairChange', onCrosshairAction); pointerHost = props.standalone ? host.value : null; host.value.addEventListener('mouseleave', hideHoverCard); host.value.addEventListener('wheel', onWheel, { passive: false }); host.value.addEventListener('pointerdown', onPointerDown, true); host.value.addEventListener('mousedown', onHostMouseDown, true); host.value.addEventListener('mousedown', onHostMouseDownBubble, false); host.value.addEventListener('dblclick', onPaneDblClick); host.value.addEventListener('contextmenu', suppressNativeContextMenu); if (pointerHost) { pointerHost.addEventListener('pointermove', onPointerMove); pointerHost.addEventListener('pointerup', onPointerUp) }
if (!props.standalone) window.addEventListener('pointermove', onPointerMove)
if (!props.standalone) window.addEventListener('pointerup', onPointerUp); if (!props.standalone) window.addEventListener('wheel', onGlobalWheelCancel, true); if (!props.standalone) window.addEventListener('pointercancel', onTimeAxisPanCancel); if (!props.standalone) window.addEventListener('blur', cancelTimeAxisPan); if (!props.standalone) window.addEventListener('keydown', onPanelKeydown, true); if (!props.standalone) window.addEventListener('pointerdown', onGlobalPointerDown, true); feedData(); resetView(false); if (import.meta.env.MODE === 'journey') { (window as unknown as { __trainerChart?: unknown }).__trainerChart = { measurement: () => measurementRange.value ? { from: measurementRange.value.from, to: measurementRange.value.to, count: measurementRange.value.to - measurementRange.value.from + 1 } : null, overlayCount: (name?: string) => chart!.getOverlays(name ? { name } : {}).filter(overlay => !overlay.isDrawing()).length, selectedCount: () => multiSelectedIds.value.length, mode: () => ({ draw: props.drawTool ?? null, multiSelect: props.multiSelect ?? false, axisScaleDrag }), yRange: () => (chart!.getYAxes({ paneId: 'candle_pane' })[0] as unknown as { getRange: () => unknown } | undefined)?.getRange?.() ?? null, hitTest: (clientX: number, clientY: number) => { hostRect = host.value?.getBoundingClientRect() ?? null; return hitTestUserOverlay(clientX, clientY)?.id ?? null }, overlayInfo: (index: number) => { const o = (chart!.getOverlays() as unknown as Array<{ id: string; paneId: string; styles?: { line?: { color?: string } } }>)[index]; return o ? { id: o.id, paneId: o.paneId, lineColor: o.styles?.line?.color ?? null } : null }, singleSelected: () => selectedOverlayId.value, clickSelectedId: () => ((chart as unknown as { getChartStore: () => { getClickOverlayInfo: () => { overlay: { id: string } | null } } }).getChartStore().getClickOverlayInfo()?.overlay?.id ?? null) } } })
onUnmounted(() => { disposed = true; pop.cancel(); disarmStandalonePointerFallback(); cancelChartCapture(); cancelReplayRestore(); cancelViewportOperation(); cancelHoverTimer(); host.value?.removeEventListener('wheel', onWheel); host.value?.removeEventListener('mouseleave', hideHoverCard); host.value?.removeEventListener('pointerdown', onPointerDown, true); host.value?.removeEventListener('mousedown', onHostMouseDown, true); host.value?.removeEventListener('mousedown', onHostMouseDownBubble, false); host.value?.removeEventListener('dblclick', onPaneDblClick); host.value?.removeEventListener('contextmenu', suppressNativeContextMenu); if (pointerHost) { pointerHost.removeEventListener('pointermove', onPointerMove); pointerHost.removeEventListener('pointerup', onPointerUp) }
if (!props.standalone) window.removeEventListener('pointermove', onPointerMove)
if (!props.standalone) window.removeEventListener('pointerup', onPointerUp); if (!props.standalone) window.removeEventListener('wheel', onGlobalWheelCancel, true); if (!props.standalone) window.removeEventListener('pointercancel', onTimeAxisPanCancel); if (!props.standalone) window.removeEventListener('blur', cancelTimeAxisPan); if (!props.standalone) window.removeEventListener('keydown', onPanelKeydown, true); if (!props.standalone) window.removeEventListener('pointerdown', onGlobalPointerDown, true); if (host.value) dispose(host.value); chart = null })
// 画线模式机：工具激活＝创建无 points 的 overlay 进入库内交互取点（step 模式，逐点点击）；
// 取点期间锁定拖拽平移，避免取点与视图平移互相干扰；退出/切换工具前取消未完成的取点。
// 一次性语义：取点完成（onDrawEnd）即自动退回默认模式。库不处理 Esc，取消由 cancelDrawing 完成。
// D2：所有用户画线挂 onSelected/onDeselected（Delete 删除依据）与 onRightClick（接管库默认"右键即删除"）。
// 取消未完成的取点：只有确实存在半成品 overlay 时才发 chart.drawing.cancel；
// restoreDrawings 的清理调用发生在 restoringDrawings 期间，由 emitOperation 总闸静默。
function cancelDrawing(): void {
  if (!chart) return
  const drawing = (chart.getOverlays() as Array<{ id: string; name: string; points?: Array<{ timestamp?: number; value?: number }>; isDrawing?: () => boolean }>).find(o => o.isDrawing?.())
  if (!drawing) return
  chart.removeOverlay({ id: drawing.id })
  const points = (drawing.points ?? []).filter(point => Number.isFinite(point.timestamp) && Number.isFinite(point.value)) as Array<{ timestamp: number; value: number }>
  emitOperation('chart.drawing.cancel', { id: drawing.id, name: drawing.name, points })
}
function drawingEvents(): Partial<OverlayCreate> {
  return {
    onDrawEnd: event => {
      emit('toolChange', null)
      queueMicrotask(() => {
        if (disposed || !chart) return
        deselectLibrarySelected()
        // 文本标注只开面板不记 create：确认/取消在 confirmTextPanel/cancelTextPanel 落账
        if (event.overlay.name === 'textAnnotation') openTextPanel(event.overlay.id, true)
        else { recordDrawings(); emitDrawingAction('chart.drawing.create', event.overlay.id) }
      })
    },
    onPressedMoveEnd: event => { updateAnchorDots(); recordDrawings(); emitMoveIfChanged(event.overlay.id) },
    onSelected: event => { selectedOverlayId.value = event.overlay.id },
    onDeselected: event => { if (selectedOverlayId.value === event.overlay.id) selectedOverlayId.value = null },
    onRightClick: event => {
      event.preventDefault?.()
      if ((event.overlay as RuntimeOverlay).isDrawing()) {
        if (event.overlay.name === 'polyline') { finishPolyline(event); return }
        cancelDrawing(); emit('toolChange', null); return
      }
      openCtxMenu(event.overlay.id, event.x ?? 0, event.y ?? 0)
    },
  }
}
function finishPolyline(event: OverlayEvent<unknown>): void {
  const overlay = event.overlay as typeof event.overlay & { forceComplete: () => void }
  const fixed = overlay.points.slice(0, overlay.currentStep - 1)
  if (fixed.length < 2) { cancelDrawing(); emit('toolChange', null); return }
  overlay.points = fixed
  overlay.forceComplete()
  ;(chart as any).getChartStore().progressOverlayComplete()
  chart?.overrideOverlay({ id: overlay.id, points: fixed })
  emit('toolChange', null)
  recordDrawings()
  emitDrawingAction('chart.drawing.create', overlay.id)
  queueMicrotask(() => { deselectLibrarySelected(); selectedOverlayId.value = null })
}
// 工具真正激活（drawTool 变为具体工具）＝chart.tool；取点完成自动退回 null 是组件内收尾，
// 不冒充一次选择。切换工具时旧半成品由 cancelDrawing 落 cancel。
watch(() => props.drawTool, tool => {
  if (!chart || props.readOnly) return
  cancelDrawing()
  if (tool) {
    emitOperation('chart.tool', { name: tool })
    resetLibraryClick()
    chart.setScrollEnabled(false)
    chart.createOverlay({
      name: tool,
      mode: props.magnet ?? 'weak_magnet',
      styles: configuredOverlayStyle(tool),
      extendData: configuredOverlayText(tool),
      ...(tool === 'bullArrow' || tool === 'bearArrow' ? { styles: { line: { color: tool === 'bullArrow' ? chartPalette().up : chartPalette().down } } } : {}),
      ...drawingEvents(),
    })
  } else {
    chart.setScrollEnabled(true)
  }
})
// 多选模式关闭：清空多选集合与选中标识
watch(() => props.multiSelect, on => { if (!on) clearMultiSelection() })
watch(() => props.magnet, mode => { for (const overlay of chart?.getOverlays() ?? []) if (!engineMarkNames.has(overlay.name)) chart?.overrideOverlay({ id: overlay.id, mode }) })
watch(() => [props.savedDrawings, props.bars] as const, () => {
  if (chart && props.savedDrawings && props.bars.length && !restoredDrawings) restoreDrawings(props.savedDrawings.filter(item => (item.timeframe ?? '1D') === props.timeframe), true)
}, { flush: 'post' })

// D2 右键菜单与编辑划线面板：锚定图表宿主层内并钳制边界（口径修订七）。
// 库默认行为是"右键命中画线即删除"，已在 createOverlay 的 onRightClick 里 preventDefault 接管。
const ctxMenu = ref<{ x: number; y: number; overlayId: string; batch: boolean } | null>(null)
const editPanel = ref<{ x: number; y: number } | null>(null)
const selectedOverlayId = ref<string | null>(null)
type EditForm = { id: string; label: string; color: string; size: number; style: 'solid' | 'dashed' | 'dotted'; values: number[] } & { text?: Pick<TextForm, 'text' | 'size' | 'bold' | 'italic' | 'collapsed'> }
const editForms = ref<EditForm[]>([])
const activeEditIndex = ref(0)
function clampToHost(value: number, size: number, limit: number): number { return Math.max(4, Math.min(value, Math.max(4, limit - size - 4))) }
function closePanels(): void { closeMeasurement(); closeStatistics(); closeTextReader(); ctxMenu.value = null; editPanel.value = null; cancelTextPanel() }
function openCtxMenu(overlayId: string, x: number, y: number): void {
  if (props.readOnly || !host.value) return
  const rect = host.value.getBoundingClientRect()
  ctxMenu.value = { overlayId, batch: isMultiSelected(overlayId), x: clampToHost(x, 150, rect.width), y: clampToHost(y, 92, rect.height) }
  editPanel.value = null
}
function removeViaMenu(): void {
  if (props.readOnly || !chart || !ctxMenu.value) return
  const ids = ctxMenu.value.batch ? [...multiSelectedIds.value] : [ctxMenu.value.overlayId]
  // params 只带真实存在的语义图形：右键菜单弹出后图形可能已被其他入口删除
  const removed = ids.map(id => findDrawing(id)).filter((drawing): drawing is Drawing => !!drawing)
  if (!removed.length) { closePanels(); return }
  ids.forEach(id => chart!.removeOverlay({ id }))
  removed.forEach(drawing => lastReportedDrawing.delete(drawing.id))
  multiSelectedIds.value = multiSelectedIds.value.filter(id => !ids.includes(id))
  if (selectedOverlayId.value && ids.includes(selectedOverlayId.value)) selectedOverlayId.value = null
  updateAnchorDots()
  closePanels()
  recordDrawings()
  emitOperation('chart.drawing.delete', { ids: removed.map(drawing => drawing.id), drawings: removed.map(drawingOperationParams) })
}
// 选项卡式编辑面板：单个选中＝单表单（无标签行）；多选＝每个选中对象一个标签
// （标签＝类型+中文序号，如“线段一”），确定时批量应用全部表单（用户 D3 追加需求）
function openEditPanel(targetIds: string[], x: number, y: number): void {
  if (!chart || !host.value) return
  const first = chart.getOverlays({ id: targetIds[0] })[0]
  if (targetIds.length === 1 && first?.name === 'textAnnotation') { openTextPanel(first.id); return }
  const forms: EditForm[] = []
  const typeCount = new Map<string, number>()
  for (const id of targetIds) {
    const overlay = (chart.getOverlays({ id }) as unknown as Array<OverlayLike & { styles?: { line?: { color?: string; size?: number; style?: string; dashedValue?: number[] } } }>)[0]
    if (!overlay) continue
    const line = overlay.styles?.line ?? {}
    const annotation = overlay.name === 'textAnnotation' ? overlay.extendData as Partial<TextForm> : undefined
    const labelBase = typeLabel(overlay.name)
    const n = (typeCount.get(labelBase) ?? 0) + 1
    typeCount.set(labelBase, n)
    forms.push({
      id,
      label: labelBase + (cnNums[n - 1] ?? String(n)),
      color: annotation?.color ?? line.color ?? chartPalette().draw,
      size: line.size ?? 1,
      style: (line.style ?? 'dashed') === 'dashed' ? ((line.dashedValue?.[0] ?? 4) <= 3 ? 'dotted' : 'dashed') : 'solid',
      values: overlay.points.map(point => Number((point.value ?? 0).toFixed(2))).slice(0, overlay.name.startsWith('horizontal') ? 1 : undefined),
      ...(annotation ? { text: { text: annotation.text ?? '', size: annotation.size ?? 14, bold: annotation.bold ?? false, italic: annotation.italic ?? false, collapsed: annotation.collapsed === true } } : {}),
    })
  }
  if (!forms.length) { closePanels(); return }
  editForms.value = forms
  activeEditIndex.value = 0
  const rect = host.value.getBoundingClientRect()
  editPanel.value = { x: clampToHost(x, 214, rect.width), y: clampToHost(y, 360, rect.height) }
  ctxMenu.value = null
}
function applyEdit(): void {
  if (props.readOnly || !chart) return
  if (editForms.value.some(form => form.values.some(value => typeof value !== 'number' || !Number.isFinite(value)))) return
  if (editForms.value.some(form => form.text && (!form.text.text.trim() || !Number.isFinite(form.text.size)))) return
  let applied = 0
  for (const form of editForms.value) {
    const overlay = (chart.getOverlays({ id: form.id }) as unknown as Array<OverlayLike & { styles?: { line?: { color?: string; size?: number; style?: string; dashedValue?: number[] } } }>)[0]
    if (!overlay) continue
    const line = { color: form.color, size: form.size, style: (form.style === 'solid' ? 'solid' : 'dashed') as 'solid' | 'dashed', dashedValue: form.style === 'dotted' ? [2, 4] : [4, 4] }
    const points = applyDrawingPrices(overlay.points, form.values, overlay.name)
    chart.overrideOverlay({ id: form.id, styles: { line }, points })
    if (form.text) {
      // Batch changes belong to each drawing, never to the default for new notes.
      chart.overrideOverlay({ id: form.id, extendData: { ...form.text, color: form.color, size: Math.min(36, Math.max(10, form.text.size)) } })
    }
    applied++
  }
  if (!applied) { closePanels(); return }
  // 批量应用完成：清除多选（锚点层随集合清空而消失）
  multiSelectedIds.value = []
  updateAnchorDots()
  closePanels()
  recordDrawings()
  // 一次确定＝一条 edit，params 汇总本次实际应用的全部语义图形
  const edited = editForms.value.map(form => findDrawing(form.id)).filter((drawing): drawing is Drawing => !!drawing)
  edited.forEach(drawing => markDrawingReported(lastReportedDrawing, drawing))
  emitOperation('chart.drawing.edit', { drawings: edited.map(drawingOperationParams) })
}
// Delete 删除选中画线：多选集合非空＝只删集合（画线完成/点击时库会把 overlay 置为选中态，
// selectedOverlayId 可能指向不在多选集合里的画线，多选场景下追加它会误删第三条——用户 journey 抓出）；
// 空集合＝删单击选中的单个。引擎标记不可选中、不受影响。
function deleteSelected(): boolean {
  if (props.readOnly || !chart) return false
  const ids = multiSelectedIds.value.length ? [...multiSelectedIds.value] : (selectedOverlayId.value ? [selectedOverlayId.value] : [])
  if (!ids.length) { closePanels(); return false }
  const removed = ids.map(id => findDrawing(id)).filter((drawing): drawing is Drawing => !!drawing)
  ids.forEach(id => chart!.removeOverlay({ id }))
  removed.forEach(drawing => lastReportedDrawing.delete(drawing.id))
  multiSelectedIds.value = []
  selectedOverlayId.value = null
  updateAnchorDots()
  closePanels()
  if (!removed.length) return false
  recordDrawings()
  emitOperation('chart.drawing.delete', { ids: removed.map(drawing => drawing.id), drawings: removed.map(drawingOperationParams) })
  return true
}

// Only the default for future notes is local. A saved drawing (including a replay)
// always uses its own flag; missing flags on older drawings mean expanded.
const textModeKey = 'trainer.textAnnotation.collapsed.v1'
function preferredTextMode(): boolean {
  try { return localStorage.getItem(textModeKey) === 'true' } catch { return false }
}
function rememberTextMode(collapsed: boolean): void {
  try { localStorage.setItem(textModeKey, String(collapsed)) } catch { /* drawing still retains its mode */ }
}

let pressedNote: { id: string; pointerId: number; x: number; y: number } | null = null
const textReader = ref<{ text: string; x: number; y: number } | null>(null)
const readerBody = ref<HTMLElement | null>(null)
function closeTextReader(): void {
  pressedNote = null
  if (!textReader.value) return
  textReader.value = null
  emit('panelChange', false)
}
function openTextReader(id: string): void {
  const overlay = chart?.getOverlays({ id })[0] as unknown as OverlayLike | undefined
  const data = overlay?.extendData as Partial<TextForm> | undefined
  if (!overlay || !host.value || !data?.collapsed || typeof data.text !== 'string') return
  const icon = overlayHitGeometry(overlay).polygon
  if (!icon?.length) return
  const { clientWidth, clientHeight } = host.value
  const left = icon[0]!.x, right = icon[2]!.x
  const x = right + 10 + 300 <= clientWidth - 4 ? right + 10 : left - 310
  hideHoverCard()
  textReader.value = { text: data.text, x: clampToHost(x, 300, clientWidth), y: clampToHost(icon[0]!.y, 260, clientHeight) }
  emit('panelChange', true)
  void nextTick(() => readerBody.value?.focus({ preventScroll: true }))
}

type TextForm = { id: string; isNew: boolean; x: number; y: number; text: string; color: string; size: number; bold: boolean; italic: boolean; collapsed: boolean }
const textPanel = ref<TextForm | null>(null)
const textInput = ref<HTMLTextAreaElement | null>(null)
function openTextPanel(id: string, isNew = false): void {
  const overlay = chart?.getOverlays({ id })[0]
  if (!overlay || !host.value) return
  const data = overlay.extendData as Partial<TextForm> | undefined
  const point = overlayHitGeometry(overlay as unknown as OverlayLike).anchors[0] ?? { x: 40, y: 40 }
  const rect = host.value.getBoundingClientRect()
  textPanel.value = {
    id, isNew, x: clampToHost(point.x + 16, 280, rect.width), y: clampToHost(point.y, 300, rect.height),
    text: data?.text ?? '', color: data?.color ?? chartPalette().draw, size: data?.size ?? 14,
    bold: data?.bold ?? false, italic: data?.italic ?? false, collapsed: isNew ? preferredTextMode() : data?.collapsed === true,
  }
  ctxMenu.value = null
  editPanel.value = null
  emit('panelChange', true)
  // Native autofocus is not repeated reliably for editors mounted after a chart click.
  void nextTick(() => {
    const input = textInput.value
    if (!input || textPanel.value?.id !== id) return
    input.focus({ preventScroll: true })
    input.setSelectionRange(input.value.length, input.value.length)
  })
}
function cancelTextPanel(): void {
  const form = textPanel.value
  if (form?.isNew) {
    // 新建标注被放弃＝移除半成品 overlay 并落 cancel；已存在标注的取消不改任何数据，不上报
    const drawing = findDrawing(form.id)
    chart?.removeOverlay({ id: form.id })
    if (drawing) emitOperation('chart.drawing.cancel', drawingOperationParams(drawing))
  }
  textPanel.value = null
  emit('panelChange', false)
}
function confirmTextPanel(): void {
  const form = textPanel.value
  if (props.readOnly || !chart || !form || !form.text.trim() || !Number.isFinite(form.size)) return
  chart.overrideOverlay({ id: form.id, extendData: {
    text: form.text, color: form.color, size: Math.max(10, Math.min(36, form.size)),
    bold: form.bold, italic: form.italic, collapsed: form.collapsed,
  } })
  rememberTextMode(form.collapsed)
  textPanel.value = null
  emit('panelChange', false)
  recordDrawings()
  emitDrawingAction(form.isNew ? 'chart.drawing.create' : 'chart.drawing.edit', form.id)
}
// 菜单/面板打开期间：Esc 关闭；训练热键拦截防误操作（capture 先于 Training 的 window 冒泡监听）
function onPanelKeydown(event: KeyboardEvent): void {
  if (trainingSettingsOpen.value || formulaStudioOpen.value) return // Settings/formula workbench owns the keyboard even in window capture.
  if (textReader.value) {
    if (event.key === 'Escape') { event.preventDefault(); closeTextReader(); host.value?.focus({ preventScroll: true }) }
    event.stopPropagation()
    return
  }
  if (activeNoticeId.value) {
    if (event.key === 'Escape') { event.preventDefault(); closeNotice() }
    event.stopPropagation()
    return
  }
  if (measurementRange.value || rulerOn.value || statisticsGesture) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelStatisticsGesture(); host.value?.focus({ preventScroll: true }); return }
    if ((event.target as Element | null)?.closest?.('.ruler-panel,.range-measure-panel')) return
    event.stopPropagation(); if (event.key !== 'Tab') event.preventDefault(); return
  }

  if (!ctxMenu.value && !editPanel.value && !textPanel.value) return
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePanels(); return }
  event.stopPropagation()
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes((event.target as HTMLElement)?.tagName)) return
  if (event.code === 'Space' || ['b', 'B', 's', 'S'].includes(event.key) || event.key === 'Delete') event.preventDefault()
}
// D2 补丁：编辑划线面板可拖拽（按住标题栏移动，避免遮挡 K 线；全程钳制在图表宿主内，口径修订七）。
// 标题栏 setPointerCapture 后拖动中 pointermove 持续派发到标题元素，指针移出面板也不丢。
const panelDragging = ref(false)
const panelDragOffset = { x: 0, y: 0 }
function onPanelTitlePointerDown(event: PointerEvent): void {
  if (!editPanel.value || !host.value) return
  const rect = host.value.getBoundingClientRect()
  panelDragOffset.x = event.clientX - rect.left - editPanel.value.x
  panelDragOffset.y = event.clientY - rect.top - editPanel.value.y
  panelDragging.value = true
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}
function onPanelTitlePointerMove(event: PointerEvent): void {
  if (!panelDragging.value || !editPanel.value || !host.value) return
  const rect = host.value.getBoundingClientRect()
  editPanel.value = {
    ...editPanel.value,
    x: clampToHost(event.clientX - rect.left - panelDragOffset.x, 214, rect.width),
    y: clampToHost(event.clientY - rect.top - panelDragOffset.y, 300, rect.height),
  }
}
function onPanelTitlePointerUp(): void { panelDragging.value = false }
// 点击菜单/面板以外区域时关闭（capture 阶段，先于其他处理）
function onGlobalPointerDown(event: PointerEvent): void {
  const overlayTarget = event.target as HTMLElement | null
  if (overlayTarget?.closest('.annotation-reader')) return
  closeTextReader()
  if (overlayTarget?.closest('.pane-diagnostic-panel,.pane-failure')) return
  // Opening the workbench and clicking inside its dialog are not clicks outside a chart draft.
  if (trainingSettingsOpen.value || formulaStudioOpen.value || overlayTarget?.closest('.rail-item[aria-label="公式工作台"]')) return
  if (overlayTarget?.closest('.range-measure-panel,.range-measure-handle,.ruler-panel,.ruler-handle,.ruler-trigger')) return
  if (!(rulerOn.value && event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && statisticsHit(event))) closeMeasurement()
  if (!ctxMenu.value && !editPanel.value && !textPanel.value) return
  const target = event.target as HTMLElement | null
  if (target?.closest('.ctx-menu, .overlay-edit-panel, .text-edit-panel')) return
  closePanels()
}
// D3 追加：划线多选支持。multiSelectedIds＝多选集合；multiRect＝多选模式下的橡皮筋矩形。
// 选中标识（用户 D4 验收拍板）：锚点呈选中态（变大变亮，与单选选中态同一设计），线体颜色绝不变动——
// 此前天蓝变色方案与用户自定义线色冲突，已废弃。multiRect 必须是 ref：普通变量赋值不触发模板重渲染
// （multiRect 不可见缺陷的最终根因——const→let 只修了报错，丢掉响应性；教训：视觉元素必须配可见性断言）。
const multiSelectedIds = ref<string[]>([])
const multiRect = ref<{ left: number; top: number; width: number; height: number } | null>(null)
let multiDragStart: { x: number; y: number } | null = null
// 框选/橡皮筋的纵向边界随起点 pane 变化前先取全绘图区（主图顶～时间轴顶），横向钳制在价格轴左缘内
let multiBounds: { right: number; top: number; bottom: number } | null = null
type OverlayLike = {
  id: string
  name: string
  paneId: string
  lock: boolean
  isDrawing: () => boolean
  startPressedMove: (point: { dataIndex?: number; value?: number }) => void
  points: Array<{ timestamp?: number; value?: number }>
  extendData?: unknown
}
const engineMarkNames = new Set(['bsMark', 'costLine', 'phasePriceLine', 'orderTriggerMark'])
function visibleUserOverlays(): OverlayLike[] {
  return (chart?.getOverlays() ?? []).filter(overlay => overlay.visible && !engineMarkNames.has(overlay.name) && !overlay.isDrawing()) as unknown as OverlayLike[]
}
const cnNums = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
function typeLabel(name: string): string {
  return DRAW_TOOLS.find(tool => tool.name === name)?.label ?? name
}
function isMultiSelected(id: string): boolean { return multiSelectedIds.value.includes(id) }
// 多选成员的端点视觉＝自绘锚点层（anchor-dot）：库 drawDefaultFigures 只为 hover/click 选中态绘制锚点，
// box 选中的画线两者皆非、锚点根本不渲染（point 样式覆盖因此无效——用户验收实证）。dot 位置随
// 选中集合变化/可见范围变化/指针拖动实时重算，视觉与库单选选中态锚点一致（黄芯白圈 10px）。
const anchorDots = ref<Array<{ key: string; x: number; y: number }>>([])
function updateAnchorDots(): void {
  if (!chart) { anchorDots.value = []; return }
  const dots: Array<{ key: string; x: number; y: number }> = []
  for (const id of multiSelectedIds.value) {
    const overlay = (chart.getOverlays({ id }) as unknown as OverlayLike[])[0]
    if (!overlay) continue
    overlayHitGeometry(overlay).anchors.forEach((p, i) => dots.push({ key: `${id}:${i}`, x: p.x, y: p.y }))
  }
  anchorDots.value = dots
}
// 解除库内持久选中态（用户 D4 验收拍板：点击空白即解除）。库仅在收到空白 click 时自解，
// 而我们的框选接管 stopPropagation 拦掉了该链路——画线端点常显（假选中）的根因。
// 必须传 onDeselected 回调：setClickOverlayInfo 在新旧 id 不同时直接调用它（不判空）。
function deselectLibrarySelected(): void {
  if (!chart) return
  const store = (chart as unknown as { getChartStore: () => {
    getClickOverlayInfo: () => { overlay: { id: string; onDeselected?: (e: unknown) => void } | null }
    setClickOverlayInfo: (info: Record<string, unknown>, onSel?: (o: unknown, f: unknown) => void, onDes?: (o: unknown, f: unknown) => void) => void
  } }).getChartStore()
  const prev = store.getClickOverlayInfo()
  if (!prev?.overlay) return
  store.setClickOverlayInfo(
    { paneId: 'candle_pane', overlay: null, figureType: 'none', figureIndex: -1, figure: null },
    undefined,
    o => { (o as { onDeselected?: (e: unknown) => void }).onDeselected?.({ overlay: o }) },
  )
}
function toggleMultiSelect(id: string): void {
  if (isMultiSelected(id)) {
    multiSelectedIds.value = multiSelectedIds.value.filter(x => x !== id)
  }
  else {
    multiSelectedIds.value = [...multiSelectedIds.value, id]
  }
  updateAnchorDots()
}
function clearMultiSelection(): void {
  multiSelectedIds.value = []
  updateAnchorDots()
}
// 框选矩形与画线的相交判定：端点落在矩形内，或线体采样点（含射线/直线延伸段）落在矩形内
function selectDrawingsInRect(rect: { left: number; top: number; width: number; height: number }): void {
  if (!chart) return
  for (const overlay of visibleUserOverlays()) {
    if (isMultiSelected(overlay.id)) continue
    const pane = chart.getSize(overlay.paneId)
    if (!pane) continue
    const top = Math.max(rect.top, pane.top)
    const bottom = Math.min(rect.top + rect.height, pane.top + pane.height)
    if (bottom <= top) continue
    const visibleRect = { ...rect, top, height: bottom - top }
    const inside = (p: { x: number; y: number }) => p.x >= rect.left && p.x <= rect.left + rect.width && p.y >= top && p.y <= bottom
    const { anchors, segs, polygon } = overlayHitGeometry(overlay)
    const hit = anchors.some(inside) || segs.some(seg => segmentInRect(seg, visibleRect)) || (polygon && pointInPolygon({ x: rect.left, y: top }, polygon))
    if (hit) {
      multiSelectedIds.value = [...multiSelectedIds.value, overlay.id]
    }
  }
  updateAnchorDots()
}
// 画线命中/框选几何：anchors＝真实端点像素，segs＝线体覆盖线段（射线/直线按图元覆盖范围延伸）。
// 坐标按 overlay.paneId 转换——画线可落在主图或副图（取点第一击所在 pane 即落点，库同步 overlay.paneId）。
// absolute:true 必须带：库默认返回 pane 相对 y（主图 pane top=0 掩盖此差异，副图必须加 bounding.top 才是 host 坐标）
function overlayHitGeometry(overlay: OverlayLike): { anchors: Array<{ x: number; y: number }>; segs: Array<Array<{ x: number; y: number }>>; polygon?: Array<{ x: number; y: number }> } {
  const pts = overlay.points
    .filter(point => point.timestamp !== undefined && point.value !== undefined)
    .map(point => chart!.convertToPixel({ timestamp: point.timestamp, value: point.value }, { paneId: overlay.paneId || 'candle_pane', absolute: true }))
    .filter(c => !!c && Number.isFinite(c.x) && Number.isFinite(c.y)) as Array<{ x: number; y: number }>
  const pane = chart!.getSize(overlay.paneId || 'candle_pane')
  const yAxis = chart!.getSize(overlay.paneId || 'candle_pane', 'yAxis')
  const bounds = { left: 0, right: yAxis?.left ?? pane?.width ?? 2000, top: pane?.top ?? 0, bottom: (pane?.top ?? 0) + (pane?.height ?? 0) }
  return builtInGeometry(overlay.name, pts, bounds) ?? drawingFigureGeometry(overlay.name, pts, bounds, overlay.extendData)
}
function suppressNativeContextMenu(event: MouseEvent): void {
  event.preventDefault()
  if (suppressStatisticsContext) { suppressStatisticsContext = false; return }
  if (props.readOnly || props.drawTool) return
  hostRect = host.value?.getBoundingClientRect() ?? null
  const hit = hitTestUserOverlay(event.clientX, event.clientY)
  if (hit) openCtxMenu(hit.id, event.clientX - (hostRect?.left ?? 0), event.clientY - (hostRect?.top ?? 0))
}

// D3 验收反馈修复：纵轴拖拽缩放持续到松手。
// 库按 widget 名称路由拖拽事件：轴上起拖后指针移入主图即"中断"（名称不匹配不再分发）。
// 补丁＝轴上按下后，把真实指针的纵向位置重路由为"轴区域内"的合成 mousemove，
// 让库的原生缩放管线（_processYAxisScalingEvent，含其自身重绘）持续工作，直到松手。
let axisScaleDrag = false
let axisScaleDragX = 0
// CHART-PAN-01：时间轴（底部 x_axis_pane）左右拖动平移——普通左键在时间轴上按下即进入；
// 拖右看更早、拖左看更新（库 scrollByDistance 正距离＝视窗左移/看更早）。与图表区框选、
// Shift 测量、Ctrl/Alt/Meta 组合、分隔条/轴缩放互斥：只在 x_axis_pane 且无修饰键时启动。
let timeAxisPan: { pointerId: number; lastX: number } | null = null
// pointerdown 提供指针身份；只有 mousedown 真正交给图库后，移动才计为中键平移。
let middlePan: { pointerId: number; x: number; y: number; phase: 'pressed' | 'armed' | 'panning' } | null = null
let reportedPanning = false
// host 捕获阶段拦截 mousedown：主图空白的按下＝框选接管，拦截库的 mousedown——
// 否则库会在拖拽中对手动模式纵轴叠加纵向平移（框选时所有画线整体上下移动的根因）；
// 轴上按下与画线命中照常放行给库（轴缩放起点/画线选中拖拽不受影响）
// host 捕获阶段拦截 mousedown：
// ① 中键按下＝平移整个主图：合成左键 mousedown 交给库的原生滚动管线（横向平移＋手动纵轴纵向平移），
//    并 preventDefault 阻止浏览器中键自动滚动；
// ② 主图空白的左键按下＝框选接管，拦截库的 mousedown——否则库会在拖拽中对手动模式纵轴叠加纵向平移
//    （框选时所有画线整体上下移动的根因）；
// ③ 轴上按下与画线命中照常放行给库（轴缩放起点/画线选中拖拽不受影响），画线模式的取点交互也不受影响
function onHostMouseDown(event: MouseEvent): void {
  if (measurementRange.value || rulerOn.value) { event.preventDefault(); event.stopPropagation(); return }
  if (statisticsGesture) { event.preventDefault(); event.stopPropagation(); return }
  // 中键合成的左键 mousedown：直接放行给库（跳过本拦截器与冒泡修补，避免自我拦截）
  if ((event as MouseEvent & { __klineSynthetic?: boolean }).__klineSynthetic) return
  if (event.button === 0 && (paneResizePointerId !== null || isOverPaneSeparator(event))) return
  if (props.drawTool && event.button === 0) resetLibraryClick()
  // 左键点选画线（Ctrl 组合，或多选模式下普通左键——用户 D4 验收反馈：仅靠 Ctrl 无法凸显多选价值）：
  // 加入/移出多选集合（点空白清空多选），拦截库的单选与平移；主副图同权。仅左键（右键放行给库的菜单链路）
  if ((event.ctrlKey || props.multiSelect) && !props.drawTool && event.button === 0) {
    if (!isDrawPane(paneIdAt(event.clientY))) return
    hostRect = host.value?.getBoundingClientRect() ?? null
    const hit = hitTestUserOverlay(event.clientX, event.clientY)
    if (hit) toggleMultiSelect(hit.id)
    else { clearMultiSelection(); deselectLibrarySelected() }
    event.stopPropagation()
    return
  }
  if (event.button === 1) {
    event.preventDefault()
    if (!chart) return
    // 纵轴强制进入手动模式：库仅对手动模式纵轴记录值域基准并随拖拽纵向平移，
    // 否则自动模式下（Space/Home 之后）中键拖拽只有横向生效（用户 D3 验收反馈）
    ;(chart.getYAxes({ paneId: 'candle_pane' }) as unknown as Array<{ setAutoCalcTickFlag: (flag: boolean) => void }>).forEach(axis => axis.setAutoCalcTickFlag(false))
    // 中键只做画面平移：临时锁定用户画线，让合成按下不命中画线拖拽（用户 D3 验收反馈：功能重叠）
    const userOverlays = (chart.getOverlays() as unknown as Array<{ name: string; lock: boolean; isDrawing: () => boolean }>).filter(overlay => !engineMarkNames.has(overlay.name))
    userOverlays.forEach(overlay => { overlay.lock = true })
    const container = host.value?.firstElementChild as HTMLElement | null
    const synthetic = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: event.clientX, clientY: event.clientY })
    ;(synthetic as MouseEvent & { __klineSynthetic?: boolean }).__klineSynthetic = true
    container?.dispatchEvent(synthetic)
    if (container && middlePan) middlePan.phase = 'armed'
    userOverlays.forEach(overlay => { overlay.lock = props.readOnly })
    return
  }
  // 条件单触发点标记上按下：只拦截，不触发轴缩放/画线选择（1.2.2 起的保护保持不变；
  // 悬浮信息改由悬停驱动，点击不再显示）
  if (event.button === 2 && hitPendingOrders(event.clientX, event.clientY).length) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (event.button !== 0 || !chart) return
  if (hitPendingOrders(event.clientX, event.clientY).length) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (props.drawTool) return
  if (!isDrawPane(paneIdAt(event.clientY))) return
  hostRect = host.value?.getBoundingClientRect() ?? null
  if (hitTestUserOverlay(event.clientX, event.clientY)) return
  if (isOverPriceAxis(event.clientX, event.clientY)) {
    axisScaleDrag = true
    axisScaleDragX = event.clientX
    return
  }
  event.stopPropagation()
}

function isNearPendingOrder(clientX: number, clientY: number): boolean {
  if (props.mainHidden) return false
  if (!chart || !props.orders.some(order => order.status === 'pending')) return false
  const rect = host.value?.getBoundingClientRect()
  if (!rect) return false
  const order = props.orders.find(item => item.status === 'pending')!
  const point = chart.convertToPixel({ value: displayValue(order.triggerPrice) }, { paneId: 'candle_pane', absolute: true })
  const axis = chart.getSize('candle_pane', 'yAxis')
  const x = rect.left + (axis?.left ?? 0) - 7
  const y = rect.top + (point.y ?? Number.NaN)
  return Number.isFinite(y) && Math.abs(clientY - y) <= 12 && clientX >= x - 86 && clientX <= x + 12
}
// host 冒泡阶段（库的 mousedown 处理之后）补齐按下与选中状态：
// ① 压下态补齐：我们 7px 命中比库内 figure 命中（DEVIATION=2）宽，2~7px 环带库未命中会进滚动拖拽（整图平移 bug）；
// ② 选中态补齐：库 figure 点击分派对部分几何（水平全宽线体，Act2e 实证）不可靠——点击后 click 选中态未切换。
//    点击画线＝持久选中是用户拍板的确定性模型，命中即补齐（库已选中同一画线时不重复触发回调）。
function onHostMouseDownBubble(event: MouseEvent): void {
  if ((event as MouseEvent & { __klineSynthetic?: boolean }).__klineSynthetic) return
  // 只读：这里的手动按下/选中补齐会绕过库的 ignoreEvent 强开拖拽与选中链，必须整段拦下
  if (props.readOnly) return
  if (event.button !== 0 || !chart) return
  if (hitPendingOrders(event.clientX, event.clientY).length) return
  if (paneResizePointerId !== null || isOverPaneSeparator(event)) return
  if (props.drawTool) return
  if (!isDrawPane(paneIdAt(event.clientY))) return
  const hit = hitTestUserOverlay(event.clientX, event.clientY)
  if (!hit) return
  const store = (chart as unknown as { getChartStore: () => {
    setPressedOverlayInfo: (info: Record<string, unknown>) => void
    getPressedOverlayInfo: () => { overlay: unknown } | null
    setClickOverlayInfo: (info: Record<string, unknown>, onSel?: (o: unknown, f: unknown) => void, onDes?: (o: unknown, f: unknown) => void) => void
    getClickOverlayInfo: () => { overlay: { id: string } | null }
  } }).getChartStore()
  const paneId = hit.paneId || 'candle_pane'
  hostRect = host.value?.getBoundingClientRect() ?? null
  if (!store.getPressedOverlayInfo()?.overlay) {
    // absolute:true：输入为 host 坐标（库内部对副图会先减 bounding.top，主图 top=0 行为不变）
    const coord = chart.convertFromPixel([{ x: event.clientX - (hostRect?.left ?? 0), y: event.clientY - (hostRect?.top ?? 0) }], { paneId, absolute: true })[0]
    if (!coord || coord.dataIndex === undefined) return
    hit.startPressedMove({ dataIndex: coord.dataIndex, value: coord.value })
    store.setPressedOverlayInfo({ paneId, overlay: hit, figureType: 'other', figureIndex: -1, figure: null })
  }
  if (store.getClickOverlayInfo()?.overlay?.id !== hit.id) {
    store.setClickOverlayInfo(
      { paneId, overlay: hit, figureType: 'other', figureIndex: -1, figure: null },
      o => { (o as { onSelected?: (e: unknown) => void }).onSelected?.({ overlay: o }) },
      o => { (o as { onDeselected?: (e: unknown) => void }).onDeselected?.({ overlay: o }) },
    )
  }
}
// 拖拽中：把指针位置重路由为轴区域内的合成 mousemove（x 固定在按下点，y 用真实值——
// 库的缩放公式按 pageY 比例计算），真实移动事件本身因 widget 名称不匹配已被库忽略
function dispatchSyntheticAxisMove(event: PointerEvent): void {
  const container = host.value?.firstElementChild as HTMLElement | null
  if (!container) return
  container.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: axisScaleDragX, clientY: event.clientY }))
}
// The library discards a second click inside 500ms even when it is far away.
// A fresh tool/anchor is an independent action, not a double-click completion.
function resetLibraryClick(): void {
  ;(chart as unknown as { _chartEvent?: { _event?: { _resetClickTimeout?: () => void } } } | null)?._chartEvent?._event?._resetClickTimeout?.()
}
function completePointerAction(): void { schedulePaneBudget(); queueMicrotask(() => { updateAnchorDots(); recordDrawings() }) }
onMounted(() => {
  configurePhasePriceRange()
  // RF2-02：初始 props 即为遮蔽/换算态时（如直接恢复运行中的随机会话）也要在挂载期生效
  datePresentation.hidden = props.hideDates ?? false
  datePresentation.shiftDays = props.dateShiftDays ?? 0
  applyDateFormatter()
  // 独立实例不注册 window 级监听：收尾改挂图表宿主（预览窗也要维持同屏上限与锚点）。
  if (!props.standalone) window.addEventListener('pointerup', completePointerAction)
  else host.value?.addEventListener('pointerup', completePointerAction)
  if (!props.standalone) window.addEventListener('pointercancel', onPaneResizeCancel)
  else host.value?.addEventListener('pointercancel', onPaneResizeCancel)
  chart?.subscribeAction('onVisibleRangeChange', updateMarkerLayout)
  chart?.subscribeAction('onPaneDrag', () => { updateMarkerLayout(); bumpPaneSelectors() })
  markerResizeObserver = new ResizeObserver(() => { pop.onResize(); settlePaneSelectors(); schedulePaneBudget(); closeMeasurement(); enforceVisibleLimit(); updateMarkerLayout() })
  if (host.value) { markerResizeObserver.observe(host.value); const mainCanvas = host.value.querySelector('canvas'); if (mainCanvas) markerResizeObserver.observe(mainCanvas) }
  updateMarkerLayout()
  if (props.savedDrawings && props.bars.length) restoreDrawings(props.savedDrawings.filter(item => (item.timeframe ?? '1D') === props.timeframe), true)
  if (import.meta.env.MODE === 'journey') Object.assign((window as any).__trainerChart, {
    ma: () => {
      const indicator = chart?.getIndicators({ name: 'MA' })[0]
      return indicator ? { periods: indicator.calcParams, visible: indicator.visible, colors: indicator.styles?.lines?.map(line => line.color), result: indicator.result } : null
    },
    formulaIndicators: () => (chart?.getIndicators() ?? []).filter(indicator => isFormulaIndicatorName(indicator.name)).map(indicator => ({ name: indicator.name, paneId: indicator.paneId, hasResult: Array.isArray((indicator as unknown as { result?: Array<{ line?: unknown }> }).result) && (indicator as unknown as { result: Array<{ line?: unknown }> }).result.some(point => typeof point.line === 'number' && Number.isFinite(point.line)) })),
    earlierPending: () => journeyEarlierPending,
    formulaEdges: (name: string) => {
      const indicator = chart?.getIndicators({ name })[0]
      const rows = (indicator as unknown as { result?: Array<{ line?: unknown }> } | undefined)?.result
      const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null
      return rows?.length ? { first: finite(rows[0]?.line), last: finite(rows.at(-1)?.line) } : null
    },
    drawings,
    geometry: () => (chart?.getOverlays() ?? []).filter(overlay => !engineMarkNames.has(overlay.name) && !overlay.isDrawing()).map(overlay => ({ id: overlay.id, name: overlay.name, ...overlayHitGeometry(overlay as unknown as OverlayLike) })),
    panes: () => (chart?.getPaneOptions() as Array<{ id: string }> ?? []).filter(pane => pane.id !== 'x_axis_pane').map(pane => ({ id: pane.id, name: paneName(pane.id), ...chart!.getSize(pane.id) })),
    // M6-01 KDJ e2e 只读探针：各绘图窗格的语义指标名（['candle_pane','VOL','MACD','KDJ']，
    // KDJ 偏好关时不含 'KDJ'）——测试专用，不影响生产行为
    indicatorPanes: () => (chart?.getPaneOptions() as Array<{ id: string }> ?? []).filter(pane => pane.id !== 'x_axis_pane').map(pane => paneName(pane.id)),
    // M6-03 信息卡 e2e 只读探针：卡可见性/内容/位置（测试专用，不影响生产行为）
    hoverCard: () => ({ visible: hoverCard.value !== null, date: hoverCard.value?.model.date ?? null, rows: hoverCard.value?.model.rows.map(row => `${row.label}:${row.value}`) ?? null, pctText: hoverCard.value?.model.pct.text ?? null, pctCls: hoverCard.value?.model.pct.cls ?? null, x: hoverCard.value?.x ?? null, y: hoverCard.value?.y ?? null }),
    // RF2-02 时间轴 e2e 只读探针：当前 X 轴刻度文本（klinecharts 轴为 canvas 绘制，DOM 断言不可用；
    // 遮蔽期刻度文本为空串、揭示/真实期为 YYYY-MM-DD）。测试专用，不影响生产行为。
    xAxisLabels: () => {
      const paneAxis = (chart as unknown as { getXAxisPane?: () => { getXAxisComponent?: () => { getTicks?: () => Array<{ text: string }> } } } | null)
      const axis = paneAxis?.getXAxisPane?.().getXAxisComponent?.()
      return axis?.getTicks?.().map(tick => tick.text) ?? []
    },
    visibleRange: () => chart?.getVisibleRange(),
    costLine: () => {
      const overlay = chart?.getOverlays({ name: 'costLine' })[0]
      const value = overlay?.points[0]?.value
      return value === undefined ? null : { value, y: chart?.convertToPixel({ value }, { paneId: 'candle_pane', absolute: true }).y }
    },
    viewportMetrics: () => ({ width: chart?.getSize('candle_pane', 'main')?.width, bar: chart?.getBarSpace().bar, range: chart?.getVisibleRange(), scrollEnabled: chart?.isScrollEnabled() }),
    // CHART-PAN-01 时间轴拖动 e2e 只读探针：主图与时间轴 pane 在 host 内的矩形（尺寸/坐标）
    axisLabels: () => (chart?.getPaneOptions() as {id:string}[] ?? []).filter(p => p.id && p.id !== 'x_axis_pane').map(p => {
      const axis = chart!.getYAxes({paneId:p.id})[0] as unknown as {getTicks(): {text:string}[]} | undefined
      return { pane:paneName(p.id!), width:chart!.getSize(p.id!, 'yAxis')?.width, ticks:axis?.getTicks().map(t=>t.text), style:chart!.getStyles().yAxis.tickText }
    }),
    paneRects: () => ({ candle: chart?.getSize('candle_pane'), xAxis: chart?.getSize('x_axis_pane') }),
    bars: () => chart?.getDataList(),
    pointToPixel: (timestamp: number, value: number, pane = 'candle_pane') => chart?.convertToPixel({ timestamp, value }, { paneId: actualPaneId(pane), absolute: true }),
    lastPriceMarkShow: () => chart?.getStyles().candle.priceMark.last.show ?? null,
    lastPriceMarkColor: () => chart?.getStyles().candle.priceMark.last.upColor ?? null,
    phasePriceMark: () => {
      const overlays = chart?.getOverlays({ name: 'phasePriceLine' }) ?? []
      return {
        count: overlays.length, previousClose: props.previousClose ?? null,
        markers: overlays.map(overlay => {
          const coordinates = chart!.convertToPixel(overlay.points, { paneId: 'candle_pane' }) as Coordinate[]
          const params = { chart: chart!, overlay, coordinates, bounding: chart!.getSize('candle_pane', 'main')!, xAxis: null, yAxis: chart!.getYAxes({ paneId: 'candle_pane' })[0] ?? null } as OverlayCreateFiguresCallbackParams<unknown>
          return { price: overlay.points[0]?.value ?? null, y: coordinates[0]?.y ?? null, height: params.bounding.height, lineFigures: overlay.createPointFigures?.(params) ?? [], axisFigures: overlay.createYAxisFigures?.({ ...params, bounding: chart!.getSize('candle_pane', 'yAxis')! }) ?? [] }
        }),
      }
    },
    orderMarkerPoints: () => props.orders.filter(order => order.status === 'pending').map(order => ({ id: order.id, side: order.side, trigger: order.triggerPrice, x: chart?.getSize('candle_pane', 'yAxis')?.left ?? 0, y: chart?.convertToPixel({ value: displayValue(order.triggerPrice) }, { paneId: 'candle_pane', absolute: true }).y ?? null })),
    // CHART-INVERT-01 e2e 只读探针（测试专用，不影响生产行为）：
    // capture＝当前图表捕获（真实价持久面断言）；indicatorResult＝库内指标计算结果（镜像重算断言）；
    // yAxisTicks＝主图价格轴刻度文本（klinecharts 轴为 canvas，DOM 断言不可用）
    capture: () => captureState(),
    indicatorResult: (name: string) => chart?.getIndicators({ name })[0]?.result ?? null,
    yAxisTicks: () => (chart?.getYAxes({ paneId: 'candle_pane' })[0] as unknown as { getTicks?: () => Array<{ text: string }> } | undefined)?.getTicks?.().map(tick => tick.text) ?? null,
    yAxisRange: () => (chart?.getYAxes({ paneId: 'candle_pane' })[0] as unknown as { getRange?: () => { from: number; to: number } } | undefined)?.getRange?.() ?? null,
  })
})
onUnmounted(() => { cancelAnimationFrame(markerFrame); paneResizePointerId = null; clearPaneBudgetGesture(); paneHeightRequests.clear(); if (paneBudgetFrame !== null) cancelAnimationFrame(paneBudgetFrame); paneBudgetFrame = null; markerResizeObserver?.disconnect(); if (!props.standalone) window.removeEventListener('pointerup', completePointerAction); else host.value?.removeEventListener('pointerup', completePointerAction); if (!props.standalone) window.removeEventListener('pointercancel', onPaneResizeCancel); else host.value?.removeEventListener('pointercancel', onPaneResizeCancel) })
// 前复权推进（DRAW-02）：喂新K线前按旧基准捕获画线快照，喂完再统一投影到新基准。
// 基准推进与图形数量解耦（advanceRenderedBasis）：图上无画线（空图/清空/撤销到空）也必须
// 推进目标基准，否则跨权息后新建画线被盖印旧基准，下次普通刷新遭二次投影错位；
// 有画线时才恢复投影并恰好外发一次 drawingsChange 让持久化层保存新基准数值。
// 基准未变（刷新/周期切换/无权息推进）绝不重复投影；推进不清撤销历史（历史状态各带基准，
// 恢复时再投影）；投影走 restoreDrawings——restoringDrawings 静默语义操作并重播种上报基线，
// 不产生 drawing.move。只读回放快照永不按当前行情二次复权；prop 缺省时整段跳过＝旧行为。
watch(() => props.bars, (next, previous) => {
  const date = props.advanceDate
  const mode = props.clockMode === 'open_close' && props.advancePhase === 'close' ? 'evolve' : 'q'
  const advancing = !props.mainHidden && date && fxGateAllows({ enabled: appKlinePopMotion.value, panelOpen: trainingSettingsOpen.value || formulaStudioOpen.value })
  const targets = advancing && (props.clockMode !== 'open_close' || mode === 'evolve') ? popTargets(previous, next, previousPopFeed, {
    ...popFeed(), advanceDate: date, weekCloses: props.weekCloses, labelOnly: props.labelOnly,
    standalone: props.standalone, readOnly: props.readOnly, replayView: !!props.replayView, restoring: restoringView, disposed,
  }) : []
  const animate = targets.length > 0
  const from = renderedBasis
  const to = currentDrawingPriceBasis()
  // On a period change, the post-flush watcher restores that period's own drawings in the new basis.
  // The overlays still on the old surface must not be serialized with the new period.
  const samePeriod = fedTimeframe === props.timeframe
  const stale = samePeriod && from && to && !sameDrawingPriceBasis(from, to) && restoredDrawings ? drawings() : null
  // 收→开没有新柱；延续尚未结束的收盘演进，但价位线立即换到开盘价。
  const nextOpen = advancing && props.clockMode === 'open_close' && props.advancePhase === 'open'
    && previous.at(-1)?.date === next.at(-1)?.date && samePeriod
  const follow = pop.busy && !!(animate || nextOpen)
  phaseHold = animate ? phaseTarget ?? phaseShown : null
  feedData(follow)
  if (follow) pop.reanchor()
  // Schedule all tracks before the browser can paint. The tail owns the
  // phase-price handoff; earlier closes must project onto their own candles.
  for (const day of targets) {
    const meta = { code: props.symbolCode, name: props.symbolName, date: day, mirrorBasis: activeMirrorBasis() }
    if (!chart || !pop.start(chart, day, mode, meta, day !== targets.at(-1))) releasePhaseHold()
  }
  const { basis, changed } = advanceRenderedBasis(from, to)
  if (!basis || basis === from) return
  renderedBasis = basis
  if (changed) drawingHistory.rebasePriceBasis(basis)
  if (changed && stale?.length) {
    restoreDrawings(projectDrawings(stale, from!, basis))
    emit('drawingsChange', drawings())
  }
})
watch(() => [props.trades, props.costPrice, props.chartCostPrice, props.currentPrice, props.previousClose, props.orders], () => refreshMarks(), { deep: true }); watch(theme, value => { chart?.setStyles(chartStyles(value)); applyLastPriceStyle() })
watch([theme, themeState, appKlinePopMotion, trainingSettingsOpen, formulaStudioOpen, () => props.timeframe, () => props.trainingId,
  () => props.priceMirror, () => props.readOnly, () => props.standalone, () => props.replayView, () => !props.advanceDate], () => pop.cancel(), { flush: 'sync' })
// V14-PREVIEW-MERGE-01：主题重涂会重设 tooltip 样式，独立实例的图例可见性要按新样式再写一次。
watch([theme, themeState], () => { applyLegendVisibility() })
watch(theme, value => {
  if (!chart) return
  if (props.paneSelection) applyLegendOffset(appliedLegendOffset ?? paneSelectorLegendOffset())
  for (const name of ['MACD', 'KDJ'] as const) {
    for (const { paneId } of chart.getIndicators({ name })) {
      chart.overrideIndicator({ name, paneId, styles: builtinLineStyles(name, value) })
    }
  }
})
// THEME-CUSTOM-01：预设切换或逐项自定义后重涂图表、VOL 柱与内置指标线（颜色在 theme.ts 覆盖层解析）
watch(themeState, () => {
  if (!chart) return
  const mode = theme.value
  const palette = chartPalette(mode)
  // 先注入配色再重设样式：MACD 柱的 styles 回调在重绘时读模块级配色
  setIndicatorBarPalette(palette)
  chart.setStyles(chartStyles(mode))
  applyLastPriceStyle()
  for (const { paneId } of chart.getIndicators({ name: 'VOL' })) {
    chart.overrideIndicator({ name: 'VOL', paneId, styles: { bars: [{ upColor: palette.up, downColor: palette.down, noChangeColor: palette.flat }] } })
  }
  for (const name of ['MACD', 'KDJ'] as const) {
    for (const { paneId } of chart.getIndicators({ name })) {
      chart.overrideIndicator({ name, paneId, styles: builtinLineStyles(name, mode) })
    }
  }
  refreshMarks()
})
// CHART-INVERT-01 多空反转开关切换：立即重喂全序列（真实 ⇄ 镜像显示域），既有画线先按
// **切换前**显示域快照（drawingsAt(wasBasis) 反解到真实价）捕获，重喂后原样恢复
// （restoreDrawings 按新显示域镜像喂入）。快照为空（无画线）时无需恢复；周期面不重建
// （fedTimeframe 未变），撤销历史不清；恢复后补一次捕获（数据版本已变）。
watch(() => props.priceMirror, (_on, wasOn) => {
  if (!chart || disposed) return
  cancelStatisticsGesture()
  const wasBasis = wasOn ? mirrorBasisP0 : null
  const snapshot = restoredDrawings ? drawingsAt(wasBasis) : null
  feedData()
  if (snapshot?.length) {
    restoreDrawings(snapshot)
    emit('drawingsChange', drawings())
  }
  scheduleChartCapture()
})
// 副图偏好切换（任一）：立即增/删对应窗格（paneHeights 变化属布局结果，刷新捕获供后续
// 检查点；非用户导航，不发 chart.viewport 操作）
watch([appKdjSubchart, appVolSubchart, appMacdSubchart], () => { if (!props.paneSelection) applySubchartPanes(); scheduleChartCapture() })
watch(() => props.paneSelection, () => { applySubchartPanes(); applyFormulaIndicators(); scheduleChartCapture() }, { deep: true })
// 按钮标签/数量变化后（换指标、增删副图、拖拽窗格）重新量宽度，把图例让位量收到刚好让开的位置。
watch(paneSelectors, () => { syncLegendOffsetWithButtons() }, { flush: 'post' })
// V14-PANE-01：窗格重排后按钮位置变了，展开中的菜单要跟着重新钳制。
watch(paneSelectors, () => { updatePaneMenuPlacement() }, { flush: 'post' })
// V14-PANE-01：菜单打开后量测锚点与菜单尺寸再钳制（未量测前隐藏，避免闪出越界位置）。
watch(paneMenu, async () => {
  paneMenuPlacement.value = null
  await nextTick()
  updatePaneMenuPlacement()
})
// M9-04C：公式线变化（bars/周期/推进/公式库变化后父级重算）→ 同步指标
watch(() => props.formulaLines, () => { applyFormulaIndicators() })
watch(() => props.formulaConfigVersion, () => { hiddenNotices.value.clear(); closeNotice(false); rebuildFormulaIndicators() })
watch(() => props.priceMirror, () => { queueMicrotask(applyFormulaIndicators) })
onMounted(applyMaSettings)
watch(appMaSettings, applyMaSettings)
watch(() => [props.drawTool, props.multiSelect], () => { closeMeasurement(); closeStatistics() })
defineExpose({ zoomBy, panBy, moveCrosshair, resetView, deleteSelected, clearMultiSelection, undoDrawing, redoDrawing, clearDrawings, drawings, captureState, captureReplayView })
</script>

<template>
  <div class="chart-frame">
  <Teleport v-if="quoteSlot && !props.standalone" to="#chart-quote-slot">
    <ChartQuote v-if="!props.mainHidden" :period-label="periodLabel" :quote="quote" :source="quoteIndex === null ? '最近已知K线' : '光标K线'" />
  </Teleport>
  <div v-else-if="props.readOnly && !props.standalone" class="replay-quote">
    <ChartQuote :period-label="periodLabel" :quote="quote" :source="quoteIndex === null ? '最近已知K线' : '光标K线'" />
    <button type="button" class="ruler-trigger" :aria-pressed="rulerOn" title="左击主图任意两点测量价差，按 Esc 退出" @click="toggleRuler">价格尺</button>
  </div>
  <ChartQuote v-else :period-label="periodLabel" :quote="quote" :source="quoteIndex === null ? '最近已知K线' : '光标K线'" />
  <div ref="wrap" class="chart-wrap">
    <Teleport to="body">
    <div v-if="!props.standalone && props.paneSelection" ref="paneSelectorsRoot" class="pane-selectors">
      <section v-if="activeNotice" ref="noticePanel" class="pane-diagnostic-panel" role="dialog" :aria-label="activeNotice.headline" tabindex="-1"
        :style="paneMenuStyle" @wheel.stop>
        <header><strong>{{ activeNotice.headline }} · {{ activeNotice.formulaName }}</strong><button type="button" @click="closeNotice()">关闭</button></header>
        <ul><li v-for="(detail, i) in activeNotice.details" :key="i">{{ detail }}</li></ul>
        <p>{{ activeNotice.guidance }}</p><button type="button" @click="hideNotice">不再提示</button>
      </section>
      <div v-if="emptySubSlot >= 0" class="pane-add-sub" :style="paneAddStyle">
        <button type="button" class="pane-selector-button pane-add-button" :class="{ open: paneMenu === 'add' }" aria-haspopup="menu" :aria-expanded="paneMenu === 'add' ? 'true' : 'false'" aria-label="添加副图" title="添加副图" @click.stop="togglePaneMenu('add')">＋ 副图</button>
        <div v-if="paneMenu === 'add'" class="pane-selector-menu pane-add-menu" role="menu" aria-label="添加副图" :style="paneMenuStyle">
          <div class="pane-menu-head">添加到空副图槽位</div>
          <p v-if="paneAddOptions().length === 0" class="pane-menu-empty">可选指标都已显示。先在某个副图里换掉一个，或到公式工作台新建副图公式。</p>
          <button v-for="option in paneAddOptions()" :key="option.key" type="button" role="menuitemradio" :aria-checked="false" :title="option.note" :class="{ used: option.usedIn !== undefined }" @click.stop="addSubPane(option)">
            <span class="pane-menu-check" aria-hidden="true"></span>
            <span class="pane-menu-name">{{ option.label }}</span>
          </button>
        </div>
      </div>
      <div v-for="item in paneSelectors" :key="item.key" class="pane-selector" :class="{ 'formula-header': item.formulaId != null }"
        :data-pane-key="item.key" :style="{ left: item.left + 'px', top: item.top + 'px', width: item.formulaId == null ? undefined : item.width + 'px' }">
        <button type="button" class="pane-selector-button" :class="{ open: paneMenu === item.key }" aria-haspopup="menu" :aria-expanded="paneMenu === item.key ? 'true' : 'false'" :aria-label="`切换${item.slot === null ? '主图' : '副图 ' + (item.slot + 1)}指标，当前 ${item.label}`" :title="`切换${item.slot === null ? '主图' : '副图 ' + (item.slot + 1)}指标：${item.label}`" @click.stop="togglePaneMenu(item.key)">
          <span class="pane-selector-label">{{ item.label }}</span><span class="pane-selector-caret" aria-hidden="true">▾</span>
        </button>
        <button v-for="notice in noticesFor(item.key)" :key="notice.id" type="button" class="pane-failure" :class="{ 'pane-notice': notice.partial }"
          aria-haspopup="dialog" :aria-expanded="activeNoticeId === notice.id"
          :title="notice.formulaName + '：' + notice.headline" @click.stop="toggleNotice(notice.id, $event)">⚠ {{ notice.headline }}</button>
        <div v-if="item.formulaId != null" class="formula-readouts" :style="{ maxHeight: formulaReadoutHeight(item.height, formulaHeaders.get(item.formulaId)?.length ?? 0) + 'px' }" @wheel.stop>
          <span v-for="(entry, i) in formulaHeaders.get(item.formulaId)" :key="i">{{ entry.name }}: <b :style="{ color: entry.color }">{{ entry.text }}</b></span>
        </div>
        <div v-if="paneMenu === item.key" class="pane-selector-menu" role="menu" :aria-label="(item.slot === null ? '主图' : '副图 ' + (item.slot + 1)) + '指标'" :style="paneMenuStyle">
          <div class="pane-menu-head">{{ item.slot === null ? '主图指标' : '副图 ' + (item.slot + 1) }}</div>
          <button v-for="option in paneMenuOptions(item.slot)" :key="option.key" type="button" role="menuitemradio" :aria-checked="option.current ? 'true' : 'false'" :title="option.note" :class="{ selected: option.current, used: option.usedIn !== undefined }" @click.stop="choosePaneOption(item.slot, option)">
            <span class="pane-menu-check" aria-hidden="true">{{ option.current ? '✓' : '' }}</span>
            <span class="pane-menu-name">{{ option.label }}</span>
          </button>
        </div>
      </div>
    </div>
    </Teleport>
    <PriceRuler v-if="rulerOn && rulerPlot" :points="projectedRuler" :plot="rulerPlot" :snap="rulerSnap" @toggle-snap="toggleRulerSnap" @edit="editRuler" @close="closeMeasurement" @keydown.stop />

    <button v-if="maHistoryError && !props.mainHidden" class="ma-history-error" role="alert" @click="ensureMaHistory">{{ maHistoryError }}，点击重试</button>
    <div ref="host" class="chart-host" tabindex="-1" :class="{ 'statistics-selecting': rulerOn || statisticsRect }"></div>
    <TradeMarkers v-if="!props.mainHidden" ref="markerLayer" :trades="trades" :date-label="chartDateLabel" :visible="true" :passive="!!props.drawTool || !!props.multiSelect || rulerOn || !!measurementRange" :timeframe="timeframe" :project="projectTradeWick" :candles="projectTradeCandles" :has-bar="hasTradeBar" :width="markerWidth" :revision="markerRevision" :training-id="props.trainingId" :read-only="props.readOnly" @locate="locateTrade" />
    <RangeMeasurement v-if="measurementRange && measurementModel && measurementBox" :box="measurementBox.box" :panel="measurementBox.panel" :model="measurementModel" :period="periodLabel" @close="closeMeasurement" @edge-move="moveMeasurementEdge" />
    <div v-if="statisticsRect" class="statistics-selection" :style="{ left: `${statisticsRect.left}px`, top: `${statisticsRect.top}px`, width: `${statisticsRect.width}px`, height: `${statisticsRect.height}px` }"></div>
    <div v-if="orderTooltip" class="order-tooltip" :style="{ left: `${orderTooltip.x}px`, top: `${orderTooltip.y}px` }" role="status">{{ orderTooltip.text }}</div>
    <!-- M6-03 悬浮信息卡：日期＋开/高/低/收＋涨幅（红涨/绿跌/零灰）；纯信息层不拦截指针 -->
    <div v-if="hoverCard" class="hover-card" data-testid="hover-card" :style="{ left: `${hoverCard.x}px`, top: `${hoverCard.y}px` }">
      <div class="hover-card-date">{{ hoverCard.model.date }}</div>
      <div v-for="row in hoverCard.model.rows" :key="row.label" class="hover-card-row"><span class="hover-card-label">{{ row.label }}</span><span class="hover-card-value">{{ row.value }}</span></div>
      <div class="hover-card-row"><span class="hover-card-label">涨幅</span><span class="hover-card-value" :class="hoverCard.model.pct.cls">{{ hoverCard.model.pct.text }}</span></div>
    </div>
    <div class="select-rect"></div>
    <!-- 多选模式橡皮筋矩形：框选划线批量选中（不缩放 K 线） -->
    <div v-if="multiRect" class="multi-rect" :style="{ left: `${multiRect.left}px`, top: `${multiRect.top}px`, width: `${multiRect.width}px`, height: `${multiRect.height}px` }"></div>
    <!-- 右键菜单/编辑划线面板：锚定图表宿主层内并钳制边界（口径修订七） -->
    <div v-if="ctxMenu" class="ctx-menu" :style="{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }">
      <button @click="openEditPanel(ctxMenu.batch ? multiSelectedIds : [ctxMenu.overlayId], ctxMenu.x, ctxMenu.y)">{{ ctxMenu.batch ? `编辑划线（${multiSelectedIds.length}）` : '编辑划线' }}</button>
      <button @click="removeViaMenu">{{ ctxMenu.batch ? `删除画线（${multiSelectedIds.length}）` : '删除画线' }}</button>
    </div>
    <!-- 多选成员锚点层：box 选中的画线库不绘制锚点（仅 hover/click 选中态绘制），自绘端点与单选选中态同视觉 -->
    <div v-for="dot in anchorDots" :key="dot.key" class="anchor-dot" :style="{ left: `${dot.x - 5}px`, top: `${dot.y - 5}px` }"></div>
    <div v-if="editPanel" class="overlay-edit-panel" :style="{ left: `${editPanel.x}px`, top: `${editPanel.y}px` }">
      <div class="panel-title" title="按住标题栏拖动面板" @pointerdown="onPanelTitlePointerDown" @pointermove="onPanelTitlePointerMove" @pointerup="onPanelTitlePointerUp">编辑划线<span v-if="editForms.length > 1" class="panel-count">（{{ editForms.length }} 个）</span></div>
      <div v-if="editForms.length > 1" class="edit-tabs">
        <button v-for="(f, i) in editForms" :key="f.id" :class="{ active: activeEditIndex === i }" @click="activeEditIndex = i">{{ f.label }}</button>
      </div>
      <template v-if="editForms[activeEditIndex]">
        <div class="field-row"><span class="field-label">颜色</span><input v-model="editForms[activeEditIndex].color" type="color"></div>
        <template v-if="editForms[activeEditIndex].text">
          <textarea v-model="editForms[activeEditIndex].text!.text" aria-label="标注内容" maxlength="2000" rows="3"></textarea>
          <label>字号<input v-model.number="editForms[activeEditIndex].text!.size" type="number" min="10" max="36"></label>
          <label><input v-model="editForms[activeEditIndex].text!.bold" type="checkbox">加粗</label>
          <label><input v-model="editForms[activeEditIndex].text!.italic" type="checkbox">斜体</label>
          <label><input v-model="editForms[activeEditIndex].text!.collapsed" type="checkbox">收起为图标</label>
        </template>
        <template v-else>
          <div class="field-row"><span class="field-label">粗细</span><select v-model.number="editForms[activeEditIndex].size"><option v-for="s in [1, 2, 3, 4, 5]" :key="s" :value="s">{{ s }}px</option></select></div>
          <div class="field-row"><span class="field-label">样式</span><select v-model="editForms[activeEditIndex].style"><option value="solid">实线</option><option value="dashed">虚线</option><option value="dotted">点线</option></select></div>
        </template>
        <div v-for="(_, i) in editForms[activeEditIndex].values" :key="i" class="field-row"><span class="field-label">端点{{ i + 1 }}价位</span><input v-model.number="editForms[activeEditIndex].values[i]" type="number" step="0.01"></div>
      </template>
      <div class="panel-actions"><button @click="applyEdit">确定</button><button @click="closePanels">取消</button></div>
    </div>
    <section v-if="textReader" class="annotation-reader" role="dialog" aria-label="标注全文"
      :style="{ left: `min(${textReader.x}px, max(4px, 100% - 304px))`, top: `min(${textReader.y}px, max(4px, 100% - 264px))` }">
      <header>文本标注<button type="button" aria-label="关闭标注" @click="closeTextReader">×</button></header>
      <p ref="readerBody" tabindex="0">{{ textReader.text }}</p>
    </section>
    <div v-if="textPanel" class="text-edit-panel" :style="{ left: `${textPanel.x}px`, top: `${textPanel.y}px` }">
      <strong>文本标注</strong>
      <textarea ref="textInput" v-model="textPanel.text" aria-label="标注内容" maxlength="2000" rows="4"></textarea>
      <label>颜色<input v-model="textPanel.color" type="color" aria-label="文本颜色"></label>
      <label>字号<input v-model.number="textPanel.size" type="number" min="10" max="36" aria-label="字号"></label>
      <div class="text-style-options">
        <label><input v-model="textPanel.bold" type="checkbox">加粗</label>
        <label><input v-model="textPanel.italic" type="checkbox">斜体</label>
        <label><input v-model="textPanel.collapsed" type="checkbox">收起为图标</label>
      </div>
      <div class="panel-actions"><button :disabled="!textPanel.text.trim()" @click="confirmTextPanel">确定</button><button @click="cancelTextPanel">取消</button></div>
    </div>
  </div>

  </div>
</template>

<style scoped>
.ruler-trigger[aria-pressed=true] { outline:2px solid #329dad }
.chart-view-controls { display: flex; flex: none; align-items: center; gap: 4px; white-space: nowrap; }
/* Teleported actions follow the chart's existing recording-preparation lock. */
:global(.workspace:has(.training-grid[inert]) .chart-view-controls) { visibility: hidden; }
.fill-marks-trigger, .ma-settings-trigger { border: 1px solid var(--surface-border); border-radius: 4px; padding: 3px 8px; background: var(--control-background); color: var(--text-secondary); font-size: var(--font-size-xs); }
.ma-settings-trigger:disabled { opacity: .5; cursor: default; }
.fill-marks-trigger[aria-pressed="true"] { color: var(--text-primary); border-color: currentColor; }
.fill-marks-trigger:focus-visible, .ma-settings-trigger:focus-visible { outline: 2px solid #54b8cc; }
.ma-history-error { position: absolute; top: 35px; right: 90px; z-index: 4; padding: 4px 8px; border: 1px solid var(--surface-border); border-radius: 4px; background: var(--surface-background); color: var(--text-primary); font-size: var(--font-size-sm); }
/* CHART-LAYOUT-01（用户 2026-11-10 Issue #8 反馈）：图表宿主铺满面板可用高度。
   原先 3 行 grid（auto/minmax(0,1fr)/40px）假定行情条总在 frame 流内；训练页 ChartQuote 被
   Teleport 到状态条后，grid 首行 auto 被图表内容高度撑住（实测 536px），成交标记带落入中间
   1fr 行并溢出到第 3 行，frame 底部残留空白（首屏初始态实测 1024×680 剩 4px、1366×705 剩 29px、
   1440×900 剩 224px；CREATE 后强制重排的测试流程内 1440×900 为 29px）。改为 flex 纵向列：frame 高度 = 行情条（内联形态，回放页）＋图表宿主
   （占满剩余）；成交标记绝对定位；Teleport 与内联两种形态共用同一份样式，不再有空网格行。 */
.chart-frame { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.replay-quote { display: flex; align-items: stretch; background: var(--surface-background); }
.replay-quote > .chart-quote { flex: 1; }
.ruler-trigger { flex: none; padding: 0 10px; border: 0; border-left: 1px solid var(--surface-border); border-bottom: 1px solid var(--surface-border); color: var(--text-secondary); background: transparent; font-size: var(--font-size-sm); }
.ruler-trigger:hover, .ruler-trigger[aria-pressed="true"] { background: var(--color-accent-fill); color: #fff; }
.ruler-trigger:focus-visible { outline: var(--focus-ring-width) solid var(--focus-ring-color); outline-offset: -2px; }
.statistics-selection { position: absolute; pointer-events: none; z-index: 5; border: 1px solid #54b8cc; background: #54b8cc25; box-sizing: border-box; }
.statistics-selecting { cursor: crosshair; }
.chart-wrap { position: relative; flex: 1 1 0; width: 100%; min-width: 0; min-height: 0; overflow: hidden; user-select: none; }
/* M9-IDE-02 每个窗格左上角的当前指标按钮：只在本页显式选择时出现，点击弹出可切换列表。 */
.pane-selectors { position: fixed; inset: 0; z-index: 65; pointer-events: none; }
.pane-add-sub { position: absolute; pointer-events: auto; }
.pane-add-button { color: var(--text-muted, #7b8794); }
/* V14-PANE-01：＋副图菜单与其余菜单同源定位（chartPaneLayout.ts 钳制），pane-add-menu 只作右对齐标记。 */
.pane-selector { position: absolute; pointer-events: auto; }
.pane-selector.formula-header { display: flex; align-items: flex-start; gap: 8px; pointer-events: none; }
.formula-header > .pane-selector-button, .formula-header > .pane-selector-menu { flex: none; pointer-events: auto; }
.formula-readouts { display: flex; flex-wrap: wrap; column-gap: 12px; min-width: 0; overflow: auto; scrollbar-width: thin; pointer-events: auto; color: var(--text-primary); font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
.formula-readouts span { white-space: nowrap; }
.formula-readouts b { font-weight: 500; text-shadow: 0 0 1px #333; }
.pane-failure { flex: 0 1 auto; height: 20px; max-width: 240px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; pointer-events: auto; padding: 0 6px; border: 1px solid var(--hairline); border-radius: 4px; background: var(--surface-card); color: var(--color-danger-text); font-size: var(--font-size-xs); cursor: pointer; }
.pane-failure.pane-notice { color: var(--color-warning, #a15c00); }
:global(body.dark) .pane-failure.pane-notice { color: #edbd72; }
.pane-diagnostic-panel { position: fixed; z-index: 4; box-sizing: border-box; width: min(380px, calc(100vw - 16px)); max-height: min(360px, calc(100vh - 16px)); overflow: auto; overscroll-behavior: contain; pointer-events: auto; overflow-wrap: anywhere; padding: 10px; border: 1px solid var(--surface-border); border-radius: 8px; background: var(--surface-card); color: var(--text-primary); box-shadow: var(--shadow-float-strong); font-size: var(--font-size-sm); }
.pane-diagnostic-panel header { position: sticky; top: 0; background: var(--surface-card); display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.pane-diagnostic-panel button { flex-shrink: 0; cursor: pointer; }
.pane-diagnostic-panel ul { padding-left: 1.4em; } .pane-diagnostic-panel li + li { margin-top: 4px; }
.pane-selector-button { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 5px; max-width: 136px; height: 22px; padding: 0 8px; border: 1px solid var(--hairline, #d8e0e8); border-radius: 6px; background: var(--material-float-bg, #fff); color: var(--text-secondary, #5c7187); font-size: var(--font-size-sm); line-height: 1; cursor: pointer; box-shadow: var(--shadow-float, 0 1px 3px rgba(15, 23, 42, .12)); -webkit-backdrop-filter: blur(var(--material-blur, 0px)) saturate(var(--material-saturate, 100%)); backdrop-filter: blur(var(--material-blur, 0px)) saturate(var(--material-saturate, 100%)); }
.pane-selector-button:hover, .pane-selector-button.open { color: var(--color-accent, #2b8b99); border-color: var(--color-accent, #2b8b99); }
.pane-selector-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pane-selector-caret { font-size: 11px; opacity: .6; }
.pane-selector-menu { position: fixed; z-index: 3; width: 248px; max-height: 340px; overflow: auto; padding: 5px; border: 1px solid var(--hairline, #d8e0e8); border-radius: 10px; background: var(--material-float-bg, #fff); box-shadow: var(--shadow-float-strong, 0 10px 28px rgba(15, 23, 42, .24)); -webkit-backdrop-filter: blur(var(--material-blur-strong, 0px)) saturate(var(--material-saturate, 100%)); backdrop-filter: blur(var(--material-blur-strong, 0px)) saturate(var(--material-saturate, 100%)); }
.pane-menu-head { padding: 5px 8px 4px; color: var(--text-muted, #7b8794); font-size: var(--font-size-xs); }
.pane-menu-empty { margin: 0; padding: 4px 8px 8px; color: var(--text-muted, #7b8794); font-size: var(--font-size-xs); line-height: 1.5; }
.pane-selector-menu button { display: grid; grid-template-columns: 14px minmax(0, 1fr); align-items: center; column-gap: 4px; width: 100%; padding: 6px 8px; border: 0; border-radius: 4px; background: transparent; color: var(--text-primary, #25364b); text-align: left; cursor: pointer; }
.pane-selector-menu button:hover { background: var(--surface-hover, #eef4f7); }
.pane-selector-menu button.selected { background: var(--surface-selected, #e3f0f2); }
.pane-selector-menu button.used .pane-menu-name { color: var(--text-muted, #7b8794); }
.pane-menu-check { color: var(--color-accent, #2b8b99); font-size: 11px; }
.pane-menu-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--font-size-xs); }
/* 挂单悬浮信息层：只引用全局已定义的设计令牌（--surface-*、--text-*），深浅主题随令牌自动切换。
   此前引用未定义的 --surface-raised 导致深色主题下回落到浅色（用户 1.2.3 反馈）；纯信息层不拦截指针。 */
.order-tooltip { position: absolute; z-index: 20; max-width: 230px; white-space: pre-line; padding: 8px 10px; border: 1px solid var(--hairline, #dfe5eb); border-radius: 8px; background: var(--material-float-bg, #fff); color: var(--text-primary, #25364b); box-shadow: var(--shadow-float, 0 5px 18px rgba(0,0,0,.18)); font-size: var(--font-size-xs); line-height: 1.5; pointer-events: none; -webkit-backdrop-filter: blur(var(--material-blur-strong, 0px)) saturate(var(--material-saturate, 100%)); backdrop-filter: blur(var(--material-blur-strong, 0px)) saturate(var(--material-saturate, 100%)); }
.chart-host { width: 100%; height: 100%; isolation: isolate; }
/* M6-03 悬浮信息卡：日期＋开高低收＋涨幅；涨幅红涨/绿跌/零灰（冻结配色，与 phasePriceColor
   同约定）；背景随主题令牌（--surface-*），深浅主题均可见；纯信息层不拦截指针 */
.hover-card { position: absolute; z-index: 7; width: 128px; box-sizing: content-box; padding: 7px 9px; border: 1px solid var(--hairline, #dfe5eb); border-radius: 8px; background: var(--material-float-bg, #fff); color: var(--text-primary, #25364b); box-shadow: var(--shadow-float, 0 5px 18px rgba(0,0,0,.18)); font-size: var(--font-size-xs); line-height: 16px; pointer-events: none; display: grid; gap: 1px; -webkit-backdrop-filter: blur(var(--material-blur-strong, 0px)) saturate(var(--material-saturate, 100%)); backdrop-filter: blur(var(--material-blur-strong, 0px)) saturate(var(--material-saturate, 100%)); }
.hover-card-date { font-weight: 600; margin-bottom: 2px; }
.hover-card-row { display: flex; justify-content: space-between; gap: 10px; }
.hover-card-label { color: var(--text-secondary, #5c7187); }
.hover-card-value { font-variant-numeric: tabular-nums; }
.hover-card-value.pct-up { color: #ef4444; font-weight: 600; }
.hover-card-value.pct-down { color: #16a34a; font-weight: 600; }
.hover-card-value.pct-flat { color: #94a3b8; font-weight: 600; }
/* THEME-CUSTOM-01：上方三行是冻结默认字面量（经典预设零漂移）；主题令牌经 CSS 变量在其后覆盖 */
.hover-card-value.pct-up { color: var(--color-up-chart, #ef4444); }
.hover-card-value.pct-down { color: var(--color-down-chart, #16a34a); }
.hover-card-value.pct-flat { color: var(--color-flat-chart, #94a3b8); }
.select-rect { display: none; position: absolute; top: 0; height: 100%; border: 1px solid #2563eb; background: rgba(37,99,235,.08); pointer-events: none; z-index: 5; }
/* CHART-INVERT-01 水印已按用户 2026-10-28 验收整改移除：镜像态图面与正常模式完全一致 */
.ctx-menu { position: absolute; z-index: 8; display: grid; min-width: 128px; padding: 5px; background: var(--material-float-bg, #fff); border: 1px solid var(--hairline, #dfe5eb); border-radius: 10px; box-shadow: var(--shadow-float, 0 4px 16px rgba(15,23,42,.14)); -webkit-backdrop-filter: blur(var(--material-blur-strong, 0px)) saturate(var(--material-saturate, 100%)); backdrop-filter: blur(var(--material-blur-strong, 0px)) saturate(var(--material-saturate, 100%)); }
.ctx-menu button { border: 0; background: transparent; text-align: left; padding: 7px 10px; font-size: var(--font-size-sm); color: #334155; border-radius: 4px; }
.ctx-menu button:hover { background: #eef2f7; }
.overlay-edit-panel { position: absolute; z-index: 8; width: 208px; padding: 12px; background: #fff; border: 1px solid #dfe5eb; border-radius: 6px; box-shadow: 0 4px 16px rgba(15,23,42,.14); display: grid; gap: 8px; font-size: var(--font-size-sm); color: #334155; }
.overlay-edit-panel { max-height: calc(100% - 8px); overflow-y: auto; max-width: calc(100% - 8px); }
.text-edit-panel { position: absolute; z-index: 9; width: 272px; max-width: calc(100% - 8px); max-height: calc(100% - 8px); overflow: auto; padding: 12px; display: grid; gap: 9px; border: 1px solid #94a3b8; border-radius: 6px; background: #ffffff; color: #334155; font-size: var(--font-size-sm); }
.text-edit-panel textarea { resize: vertical; min-height: 60px; width: 100%; font: inherit; }
.annotation-reader { position: absolute; z-index: 9; display: flex; flex-direction: column; box-sizing: border-box;
  width: min(300px, 100% - 8px); max-height: min(260px, 100% - 8px); border: 1px solid var(--surface-border);
  border-radius: 8px; background: var(--surface-background); color: var(--text-primary); box-shadow: var(--shadow-float-strong); }
.annotation-reader header { display: flex; align-items: center; justify-content: space-between; padding: 5px 6px 5px 12px;
  border-bottom: 1px solid var(--surface-border); color: var(--text-secondary); font-size: var(--font-size-sm); }
.annotation-reader button { width: 26px; height: 26px; background: transparent; border: 0; border-radius: 4px; color: inherit; cursor: pointer; font-size: 18px; }
.annotation-reader button:hover { background: var(--surface-selected); }
.annotation-reader p { margin: 0; padding: 10px 12px; overflow: auto; overscroll-behavior: contain; user-select: text;
  white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.6; font-size: 14px; outline-offset: -2px; }
.text-edit-panel label { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.text-edit-panel input[type='number'] { width: 70px; }
.text-style-options, .text-edit-panel .panel-actions { display: flex; gap: 12px; }
.text-style-options { flex-wrap: wrap; }
.text-style-options label { gap: 4px; white-space: nowrap; }
.text-edit-panel .panel-actions button { flex: 1; padding: 6px; }
body.dark .text-edit-panel { background: var(--surface-background); color: var(--text-primary); border-color: var(--surface-border); }
body.dark .text-edit-panel textarea, body.dark .text-edit-panel input { background: var(--control-background); color: var(--text-primary); border: 1px solid var(--surface-border); }
.overlay-edit-panel .panel-title { font-weight: 650; cursor: move; user-select: none; touch-action: none; }
.overlay-edit-panel .field-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.overlay-edit-panel .field-label { flex: 0 0 auto; }
.overlay-edit-panel input[type='number'], .overlay-edit-panel select { flex: 1; min-width: 0; height: 26px; border: 1px solid #d5dde7; border-radius: 3px; padding: 0 6px; background: #fff; color: #233044; }
.overlay-edit-panel input[type='color'] { width: 40px; height: 26px; padding: 1px; border: 1px solid #d5dde7; border-radius: 3px; background: #fff; }
.overlay-edit-panel input[type='number']:hover, .overlay-edit-panel select:hover { border-color: #94bec5; }
.overlay-edit-panel .panel-actions { display: flex; gap: 8px; margin-top: 2px; }
.overlay-edit-panel .panel-actions button { flex: 1; height: 28px; border: 1px solid #d7dfe7; border-radius: 3px; background: #fafcfd; color: #5c7187; }
.overlay-edit-panel .panel-actions button:first-child { border-color: #2e8191; background: #eaf5f6; color: #245a72; font-weight: 600; }
body.dark .ctx-menu, body.dark .overlay-edit-panel { background: var(--material-float-bg); border-color: var(--hairline); color: var(--text-primary); }
body.dark .ctx-menu button { color: var(--text-primary); }
body.dark .ctx-menu button:hover { background: var(--surface-hover); }
body.dark .overlay-edit-panel input[type='number'], body.dark .overlay-edit-panel select { background: var(--control-background); border-color: var(--surface-border); color: var(--text-primary); }
body.dark .overlay-edit-panel input[type='color'] { background: var(--control-background); border-color: var(--surface-border); }
body.dark .overlay-edit-panel .panel-actions button { background: var(--control-background); border-color: var(--surface-border); color: var(--text-secondary); }
body.dark .overlay-edit-panel .panel-actions button:first-child { background: var(--surface-selected); border-color: var(--surface-border); color: var(--text-primary); }
.multi-rect { position: absolute; border: 1px dashed #38bdf8; background: rgba(56,189,248,.08); pointer-events: none; z-index: 5; }
/* 多选成员锚点：黄芯白圈 10px，与普通端点常态 8px/选中 11px 同一量级；随 updateAnchorDots 重算 */
.anchor-dot { position: absolute; width: 10px; height: 10px; border: 1px solid #ffffff; border-radius: 50%; background: #f5c343; pointer-events: none; z-index: 6; box-sizing: border-box; }
.edit-tabs { display: flex; flex-wrap: wrap; gap: 3px; }
.edit-tabs button { border: 1px solid #d7dfe7; background: #fafcfd; padding: 3px 8px; font-size: var(--font-size-xs); color: #5c7187; border-radius: 3px; }
.edit-tabs button.active { border-color: #2e8191; background: #eaf5f6; color: #245a72; font-weight: 600; }
.panel-count { color: #8a98aa; font-size: var(--font-size-xs); font-weight: 400; }
body.dark .edit-tabs button { background: var(--control-background); border-color: var(--surface-border); color: var(--text-secondary); }
body.dark .edit-tabs button.active { background: var(--surface-selected); border-color: var(--surface-border); color: var(--text-primary); }
body.dark .panel-count { color: var(--text-muted); }
</style>
