<script setup lang="ts">
import { affectedStatements, blankRows, calculationNotices, diagnosticPosition } from '../formulaDiagnostics'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  evaluateFormulaPreview,
  fetchIndependentKline,
  type Bar,
  type FormulaPreviewResult,
  type FormulaUnsupportedCall,
  type IndependentKlineBar,
  type IndependentKlineResponse,
  type Timeframe,
  type TradeView,
} from '../api'
import type { FormulaParameterDefinition } from '../formula-engine/parameters'
import type { FormulaDialect } from '../formula-engine/types/MarketData'
import {
  aggregatePreviewBars,
  alignPreviewSeries,
  PREVIEW_NAVIGATION_ACTIONS,
  previewFormulaRender,
  previewOutputLegend,
  previewVisibleBars,
  type PreviewNavigationAction,
  type PreviewOutputLegendItem,
  type PreviewSeriesAlignment,
} from '../formulaIndicators'
import { cycleDirection, MAX_VISIBLE_BARS, nextTimeframe } from '../chartNavigation'
import type { StudioPreviewEvaluation } from '../formulaStudio'
import {
  KEYBOARD_SHORTCUTS_CHANGED_EVENT,
  loadKeyboardShortcuts,
  matchesActionShortcut,
  type KeyboardShortcutPreferences,
} from '../keyboardShortcuts'
import KlineChart from './KlineChart.vue'

// V14-PREVIEW-03 独立预览悬浮窗（用户 2026-12-06 反馈第 3 条）。
// 只读取数：行情走 fetchIndependentKline，公式走 evaluateFormulaPreview；
// 不读训练状态、不用训练快照、不发训练事件；入口随训练中的 IDE 锁定。
// 无交易界面：窗内没有买卖控件，也不响应推进与画线类热键。
//
// V14-PREVIEW-MERGE-01（用户 2026-12-08/09 拍板）：独立预览是唯一的预览窗。
// - 行情只取一次完整日线（前复权，基准日＝本机该品种最后一根日线），周/月由它在窗内现场聚合；
// - 与训练完全独立：不按训练推进日截断、不用训练那局的复权基准日，也不做「跟训练同轴」；
// - 尺寸只留两档：与训练行情区同尺寸（88vw × 84vh）与全屏。

const props = withDefaults(defineProps<{
  code: string
  securityName?: string
  initialTimeframe?: Timeframe
  source: string
  dialect: FormulaDialect
  parameters?: FormulaParameterDefinition[]
  parameterOverrides?: Record<string, number>
  draftId?: number
  draftName?: string
  placement: 'main' | 'sub'
}>(), { securityName: '', initialTimeframe: '1D' as Timeframe, parameters: () => [], draftName: '' })

const emit = defineEmits<{ close: []; evaluated: [result: StudioPreviewEvaluation] }>()

const timeframes: readonly Timeframe[] = ['1D', '1W', '1M']
const timeframeLabel: Record<Timeframe, string> = { '1D': '日K', '1W': '周K', '1M': '月K' }

const root = ref<HTMLElement | null>(null)
const chart = ref<InstanceType<typeof KlineChart> | null>(null)
/** 完整日线（前复权）：整个窗内只取这一次，日/周/月都从它来。 */
const dailyBars = ref<Bar[]>([])
const quote = ref<IndependentKlineResponse | null>(null)
const preview = ref<FormulaPreviewResult | null>(null)
const alignment = ref<PreviewSeriesAlignment | null>(null)
const failure = ref('')
const loading = ref(false)
const maximized = ref(false)
const visibleCount = ref(0)
const previewVersion = ref(0)
const timeframe = ref<Timeframe>(props.initialTimeframe)
let requestId = 0

const noTrades: TradeView[] = []

function readPreferences(): KeyboardShortcutPreferences {
  if (typeof localStorage === 'undefined') return loadKeyboardShortcuts({ getItem: () => null })
  return loadKeyboardShortcuts(localStorage)
}
const preferences = ref<KeyboardShortcutPreferences>(readPreferences())
function onShortcutsChanged(): void { preferences.value = readPreferences() }

function chartBars(rows: readonly IndependentKlineBar[]): Bar[] {
  return rows.map(row => ({
    date: row.date, open: row.open, high: row.high, low: row.low, close: row.close,
    volume: row.volume, amount: row.amount,
  }))
}

// 周/月由完整日线现场聚合：切换周期不再回服务端取「独立全历史聚合」那条数据路。
const bars = computed<Bar[]>(() => aggregatePreviewBars(dailyBars.value, timeframe.value))

async function loadDaily(code: string, version: number): Promise<IndependentKlineResponse | null> {
  // 前复权：与 /api/formulas/preview 同一价格基准（基准日＝本机该品种最后一根日线）。
  const kline = await fetchIndependentKline(code, { timeframe: '1D', adjust: 'forward' })
  if (version !== requestId) return null
  quote.value = kline
  dailyBars.value = chartBars(kline.bars)
  return kline
}

async function loadFormula(code: string, version: number): Promise<void> {
  // 未命名草稿：草稿名先 trim，空名与纯空白名一律落成 undefined（服务端对空串直接抛 400）。
  const draft = { source: props.source, dialect: props.dialect, timeframe: timeframe.value }
  const result = await evaluateFormulaPreview({
    draftId: props.draftId,
    draftName: props.draftName?.trim() || undefined,
    ...draft,
    parameters: props.parameters,
    parameterOverrides: props.parameterOverrides,
    code,
  })
  if (version !== requestId) return
  emit('evaluated', { ...draft, ok: result.ok, errorMessage: result.ok ? null : result.error.message,
    diagnostics: result.diagnostics, unsupported: result.unsupported ?? [], dependencies: result.dependencies })
  preview.value = result
  previewVersion.value++
  // 求值失败（ok:false）时不做日期对齐：失败响应的日期轴是空数组，
  // 对齐只会多出一条与真实原因无关的次生告警（长度不一致）。
  if (!result.ok) { alignment.value = null; return }
  alignment.value = alignPreviewSeries({
    barDates: bars.value.map(bar => bar.date),
    axisDates: result.axis.dates,
    barsTruncated: quote.value?.windowTruncated === true,
    axisTruncated: result.axis.truncated === true || result.dataSource.truncated === true,
  })
}

function reportLoadError(problem: unknown): void {
  failure.value = problem instanceof Error ? problem.message : '预览数据读取失败'
  preview.value = null
  alignment.value = null
  emit('evaluated', { source: props.source, dialect: props.dialect, timeframe: timeframe.value,
    ok: false, errorMessage: failure.value, unsupported: [], dependencies: undefined })
}

async function load(): Promise<void> {
  const code = props.code.trim()
  if (!code) { failure.value = '请先指定预览证券'; return }
  const version = ++requestId
  loading.value = true
  failure.value = ''
  try {
    const kline = await loadDaily(code, version)
    if (!kline || version !== requestId) return
    await loadFormula(code, version)
    if (version !== requestId) return
    await nextTick()
    chart.value?.resetView()
  } catch (problem) {
    if (version !== requestId) return
    reportLoadError(problem)
  } finally {
    if (version === requestId) loading.value = false
  }
}

// 公式结果按日期键对齐后才允许叠加；未对齐时只显示行情与原因，绝不错位绘制。
const formulaLines = computed(() => {
  const result = preview.value
  const aligned = alignment.value
  if (!result || !result.ok || !aligned?.aligned) return []
  return previewFormulaRender({
    id: props.draftId ?? -1,
    name: props.draftName || '草稿',
    placement: props.placement,
    dates: aligned.dates,
    outputs: result.outputs,
    drawings: result.drawings,
    warnings: result.warnings,
    futureFunctions: result.futureFunctions,
    dependencies: result.dependencies,
  })
})

const legend = computed<PreviewOutputLegendItem[]>(() => {
  const result = preview.value
  if (!result || !result.ok) return []
  return previewOutputLegend(result.outputs)
})

// V14-FORMULA-10：本机取不到的专有数据调用按行提示——这些行整行留空，其余语句照常出图，预览不被阻断。
const unsupportedCalls = computed(() => blankRows(preview.value?.unsupported, preview.value?.diagnostics))
const blankCount = computed(() => affectedStatements(unsupportedCalls.value).length)
const calculationIssues = computed(() => calculationNotices(preview.value?.diagnostics))
// V14-FORMULA-CTX-01：运行期出错与受上游影响的行不能劝用户「删掉」——要改的是公式本身。
const needsFormulaFix = computed(() => unsupportedCalls.value.some(call => call.kind === 'runtime' || call.kind === 'downstream'))
function callKindLabel(call: FormulaUnsupportedCall): string {
  if (call.kind === 'downstream') return '受上游影响'
  if (call.kind === 'runtime') return '计算出错'
  return '不生效'
}
const dependencyItems = computed(() => preview.value?.dependencies?.items ?? [])
const firstMissing = computed(() => preview.value?.dependencies?.firstMissing ?? null)
const evaluationError = computed(() => {
  const result = preview.value
  if (!result || result.ok) return ''
  const d = result.diagnostics?.find(item => item.severity === 'error')
  return d ? diagnosticPosition(d) + '：' + d.message + ' ' + d.fix : result.error.message
})
// 完整日线：总根数＝本机该品种日线全量；当前周期根数＝窗内聚合后的根数（两者都不裁短）。
const totalBars = computed(() => quote.value?.totalBars ?? dailyBars.value.length)
const returnedBars = computed(() => bars.value.length)
const windowTruncated = computed(() => quote.value?.windowTruncated === true)
const axisTruncated = computed(() => {
  const result = preview.value
  return result?.axis.truncated === true || result?.dataSource.truncated === true
})
const adjustmentLabel = computed(() => quote.value?.adjustmentMode === 'forward' ? '前复权' : '未复权')
/** 复权基准日：本机该品种最后一根日线（独立预览不借用训练推进日）。 */
const baseDate = computed(() => dailyBars.value.at(-1)?.date ?? '')
const visible = computed(() => previewVisibleBars(returnedBars.value))

// 预览打开期间由窗级监听接管导航（画布失焦也可用）：只响应导航类动作（缩放/平移/十字线/复位），不响应推进、买卖与画线热键。
function applyNavigation(action: PreviewNavigationAction): void {
  const instance = chart.value
  if (!instance) return
  if (action === 'zoomIn') instance.zoomBy(1 / 1.3)
  else if (action === 'zoomOut') instance.zoomBy(1.3)
  else if (action === 'panLeft') instance.panBy(-1)
  else if (action === 'panRight') instance.panBy(1)
  else if (action === 'crosshairLeft') instance.moveCrosshair(-1)
  else if (action === 'crosshairRight') instance.moveCrosshair(1)
  else if (action === 'resetView') instance.resetView()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented) return
  const target = event.target as HTMLElement | null
  if (target?.isContentEditable || (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); emit('close'); return }
  const direction = cycleDirection(event)
  if (direction) {
    event.preventDefault(); event.stopPropagation()
    void switchTimeframe(nextTimeframe(timeframe.value, direction))
    return
  }
  for (const action of PREVIEW_NAVIGATION_ACTIONS) {
    if (!matchesActionShortcut(action, event, preferences.value)) continue
    event.preventDefault()
    event.stopPropagation()
    applyNavigation(action)
    return
  }
}

// 切周期只重算公式：日线已经整段在窗内，聚合是即时的，不再重新取行情。
async function switchTimeframe(next: Timeframe): Promise<void> {
  if (next === timeframe.value) return
  timeframe.value = next
  // 旧结果属于上一个周期：先清空，绝不让另一条周期的线叠在新周期的行情上。
  preview.value = null
  alignment.value = null
  failure.value = ''
  const code = props.code.trim()
  if (!code) return
  // 初次读日线期间只更新周期；在途的 load 会按当前周期求值，不再发第二次行情请求。
  if (quote.value?.code !== code) { if (!loading.value) await load(); return }
  const version = ++requestId
  loading.value = true
  try {
    await loadFormula(code, version)
    if (version !== requestId) return
    await nextTick()
    chart.value?.resetView()
  } catch (problem) {
    if (version === requestId) reportLoadError(problem)
  } finally {
    if (version === requestId) loading.value = false
  }
}

watch(() => [props.code, props.source, props.dialect, props.parameters, props.parameterOverrides], () => { void load() })
onMounted(() => {
  void load()
  void nextTick(() => root.value?.focus())
  window.addEventListener(KEYBOARD_SHORTCUTS_CHANGED_EVENT, onShortcutsChanged)
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => {
  requestId++
  window.removeEventListener(KEYBOARD_SHORTCUTS_CHANGED_EVENT, onShortcutsChanged)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div
    ref="root"
    class="preview-window"
    :class="{ maximized }"
    role="dialog"
    aria-label="独立预览窗口"
    tabindex="0"
    @wheel.stop
  >
    <header class="preview-window-head">
      <div class="preview-window-title">
        <strong>独立预览</strong>
        <span class="preview-security">{{ props.code }}<template v-if="props.securityName"> {{ props.securityName }}</template></span>
        <span class="preview-adjust">{{ adjustmentLabel }}<template v-if="baseDate"> · 基准日 {{ baseDate }}</template></span>
      </div>
      <div class="preview-window-actions">
        <button
          v-for="item in timeframes"
          :key="item"
          type="button"
          class="preview-window-btn"
          :class="{ selected: timeframe === item }"
          :aria-pressed="timeframe === item"
          @click="switchTimeframe(item)"
        >{{ timeframeLabel[item] }}</button>
        <button type="button" class="preview-window-btn" :title="maximized ? '回到与训练行情区同尺寸' : '铺满整个窗口'" @click="maximized = !maximized">{{ maximized ? '同尺寸' : '全屏' }}</button>
        <button type="button" class="preview-window-btn preview-window-close" aria-label="关闭预览" @click="emit('close')">×</button>
      </div>
    </header>

    <div class="preview-window-status">
      <span>完整日线 <b>{{ totalBars }}</b> 根</span>
      <span>{{ timeframeLabel[timeframe] }} <b>{{ returnedBars }}</b> 根</span>
      <span v-if="windowTruncated">行情窗口已裁切</span>
      <span v-if="axisTruncated">公式轴已截断</span>
      <span>同屏上限 <b>{{ MAX_VISIBLE_BARS }}</b> 根 · 当前同屏 <b>{{ visibleCount }}</b> 根</span>
      <span v-if="loading">读取中…</span>
      <span>价格轴滚轮/拖动调纵轴，双击恢复自适应；↑↓缩放、Shift+←→平移、[ ]切周期、Home复位</span>
    </div>

    <p v-if="failure" class="preview-window-alert" role="alert">{{ failure }}</p>
    <p v-if="alignment && !alignment.aligned && alignment.reason" class="preview-window-alert" role="alert">{{ alignment.reason }}</p>
    <div v-if="evaluationError" class="preview-window-dependency" role="alert">
      <p class="preview-window-dependency-head">公式求值失败：{{ evaluationError }}</p>
      <ul v-if="dependencyItems.length">
        <li v-for="item in dependencyItems" :key="[item.field, item.axis, item.origin, item.state].join('/')">
          <code>{{ item.field }}</code> · {{ item.axis }} · {{ item.state }} · {{ item.reason }}
        </li>
      </ul>
      <p v-if="firstMissing">首个缺项：{{ firstMissing }}</p>
    </div>
    <div v-if="unsupportedCalls.length || calculationIssues.length" class="preview-window-dependency preview-window-unsupported" role="status">
      <p v-if="unsupportedCalls.length" class="preview-window-dependency-head">有 {{ blankCount }} 行{{ needsFormulaFix ? '出错或受上游影响' : '不生效' }}、已留空（其余语句照常出图）</p>
      <ul v-if="unsupportedCalls.length">
        <li v-for="call in unsupportedCalls" :key="[call.name, call.line, call.column, call.kind ?? ''].join('/')">
          <code>{{ call.name }}</code> · {{ callKindLabel(call) }} · {{ call.line === null ? '位置未知' : '第 ' + call.line + ' 行' }} · {{ call.reason }}
        </li>
      </ul>
      <p v-if="unsupportedCalls.length && !needsFormulaFix" class="blank-help">可以删掉或注释掉这些行。</p>
      <p v-if="calculationIssues.length" class="preview-window-dependency-head">计算提示（仅在输出无效时断线）</p>
      <ul v-if="calculationIssues.length">
        <li v-for="d in calculationIssues" :key="d.span.source + ':' + d.span.start.offset">
          {{ diagnosticPosition(d) }} · {{ d.message }}{{ d.fix }}
        </li>
      </ul>
    </div>

    <div class="preview-window-body">
      <KlineChart
        ref="chart"
        :bars="bars"
        :trades="noTrades"
        :cost-price="null"
        :standalone="true"
        :read-only="true"
        :timeframe="timeframe"
        :default-count="visible.initial"
        :formula-lines="formulaLines"
        :formula-config-version="previewVersion"
        @visible-count="visibleCount = $event"
      />
    </div>

    <footer class="preview-window-foot">
      <ul v-if="legend.length" class="preview-window-legend" aria-label="公式输出图例">
        <li v-for="item in legend" :key="item.name">
          <i
            aria-hidden="true"
            :style="item.directionColors
              ? { background: 'linear-gradient(90deg, ' + item.directionColors[0] + ' 50%, ' + item.directionColors[1] + ' 50%)' }
              : { background: item.color }"
          />{{ item.name }}<span v-if="item.value">（{{ item.value }}）</span><small v-if="item.hidden">仅图例</small>
        </li>
      </ul>
      <p v-else-if="evaluationError" class="preview-window-note">公式求值失败，没有可绘制的数值输出（原因见上方报错区）。</p>
      <p v-else-if="loading" class="preview-window-note">正在按 {{ timeframeLabel[timeframe] }} 求值…</p>
      <p v-else class="preview-window-note">当前源码没有可绘制的数值输出。</p>
    </footer>
  </div>
</template>

<style scoped>
.preview-window {
  /* 页脚图例条带固定高度：默认档与全屏档共用同一高度，绘图区按同一量收缩，切档不再跳变。 */
  --preview-legend-height: 30px;
  position: fixed;
  left: 6vw;
  top: 8vh;
  width: 88vw;
  height: 84vh;
  z-index: 90;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  overscroll-behavior: contain;
  border: 1px solid var(--surface-border);
  border-radius: var(--radius-lg);
  background: var(--surface-canvas);
  color: var(--text-primary);
  box-shadow: var(--shadow-float-strong);
}
/* 第二档只有全屏：铺满视口，不再有第三个尺寸。 */
.preview-window.maximized { left: 0; top: 0; width: 100vw; height: 100vh; border: none; border-radius: 0; }
.preview-window:focus { outline: none; }
.preview-window:focus-visible { outline: var(--focus-ring-width) solid var(--focus-ring-color); outline-offset: 2px; }
.preview-window-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--surface-border);
  background: var(--material-bar-bg);
}
.preview-window-title { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.preview-window-title strong { font-size: var(--font-size-md); font-weight: 600; }
.preview-security { color: var(--text-secondary); font-size: var(--font-size-sm); font-family: 'Cascadia Mono', Consolas, monospace; }
.preview-adjust { padding: 1px 6px; border: 1px solid var(--surface-border); border-radius: var(--radius-sm); color: var(--text-muted); font-size: var(--font-size-xs); }
.preview-window-actions { margin-left: auto; display: flex; align-items: center; gap: 4px; }
.preview-window-btn {
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--surface-border);
  border-radius: var(--radius-sm);
  background: var(--surface-card);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
}
.preview-window-btn:hover { border-color: var(--color-accent); color: var(--color-accent-text); }
.preview-window-btn.selected { color: var(--color-accent-text); border-color: var(--color-accent-indicator); background: var(--color-accent-tint); font-weight: 600; }
.preview-window-close { font-size: var(--font-size-md); line-height: 1; }
.preview-window-status {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--surface-border);
  background: var(--surface-background);
  color: var(--text-muted);
  font-size: var(--font-size-xs);
  font-variant-numeric: tabular-nums;
}
.preview-window-status b { color: var(--text-primary); font-weight: 600; }
.preview-window-alert {
  flex: 0 0 auto;
  margin: 0;
  padding: 6px 10px;
  border-bottom: 1px solid #ecc9b8;
  background: #fdf2ee;
  color: #a2502e;
  font-size: var(--font-size-xs);
  line-height: 1.5;
}
body.dark .preview-window-alert { background: #35231d; border-color: #6b3d2b; color: #f0b092; }
.preview-window-dependency {
  flex: 0 0 auto;
  max-height: 132px;
  overflow-y: auto;
  padding: 6px 10px;
  border-bottom: 1px solid var(--surface-border);
  background: var(--surface-background);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}
.preview-window-dependency-head { margin: 0 0 3px; color: var(--color-danger-text); font-weight: 600; }
/* 按行提示不是失败：与报错区同形不同色，避免把「这行不生效」误读成「整条公式算不出来」。 */
.preview-window-unsupported { border-color: var(--color-warning, #c08b1f); }
.preview-window-unsupported .preview-window-dependency-head { color: #915500; }
:global(body.dark .preview-window-unsupported .preview-window-dependency-head) { color: #edbc67; }
.preview-window-unsupported ul + p { margin: 4px 0 0; }
.preview-window-unsupported li { overflow-wrap: anywhere; }
.preview-window-dependency ul { margin: 0; padding-left: 16px; }
.preview-window-dependency code { color: var(--color-accent-text); }
.preview-window-body { flex: 1 1 0; min-height: 0; overflow: hidden; }
/* 图例由产品侧放在绘图区之外（V14-PREVIEW-MERGE-01）：条带高度固定，图表按同量收缩，不压 K 线。 */
.preview-window-foot {
  flex: 0 0 var(--preview-legend-height);
  height: var(--preview-legend-height);
  display: flex;
  align-items: center;
  overflow: hidden;
  padding: 0 10px;
  border-top: 1px solid var(--surface-border);
  background: var(--surface-background);
}
.preview-window-legend { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: nowrap; align-items: center; gap: 4px 12px; width: 100%; overflow-x: auto; overflow-y: hidden; white-space: nowrap; }
.preview-window-legend li { flex: 0 0 auto; }
.preview-window-legend li { display: inline-flex; align-items: center; gap: 4px; color: var(--text-secondary); font-size: var(--font-size-xs); }
.preview-window-legend i { width: 10px; height: 3px; border-radius: 2px; }
.preview-window-legend small { margin-left: 2px; color: var(--text-muted); font-size: inherit; }
.preview-window-note { margin: 0; color: var(--text-muted); font-size: var(--font-size-xs); }
</style>
