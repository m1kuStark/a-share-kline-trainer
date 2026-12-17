import { readableCause } from './formula-engine/native/diagnostics'
import { plotOutputColors, plotTimestamp, type PlotLine, type PlotDrawing, type PlotStyle } from './formulaPlot'
import { MAX_VISIBLE_BARS } from './chartNavigation'
import type { Bar, FormulaView, Timeframe, TrainingMeta } from './api'
import type { AuxiliaryFormula, FormulaEvaluationOptions } from './formula-engine/crossPeriod'
import { FormulaEngine } from './formula-engine/FormulaEngine'
import { MissingFormulaDependency } from './formula-engine/capabilities'
import { scanFutureFunctions } from './formula-engine/futureFunctions'
import type { MarketData } from './formula-engine/types/MarketData'
import type { StockContext } from './formula-engine/marketContext'

// M9-04C 公式图表挂载：浏览器侧对"图表当前已加载 bars"求值，输出按 timestamp 对齐的
// 多输出线，供 KlineChart 以 klinecharts 动态指标渲染（主图挂 candle_pane，副图每公式一个 pane）。
// 引擎唯一来源 web/src/formula-engine：只 import 纯值入口（FormulaEngine/futureFunctions），
// 不 import index（index 把纯类型按值再导出，tsx/Node/Vite 运行时可能报 does not provide export）。

export interface FormulaLinePoint { timestamp: number; value: number | null }
export type FormulaChartLine = PlotLine
export interface FormulaChartRender {
  dependencies?: import('./formula-engine/capabilities').DependencyReport
  id: number
  name: string
  placement: 'main' | 'sub'
  lines: FormulaChartLine[]
  drawings: PlotDrawing[]
  warnings: string[]
  /** V14-FORMULA-10：本机取不到的专有数据调用（按行提示；这些行整行留空，其余语句照常出图）。 */
  diagnostics?: import('./api').FormulaDiagnostic[]
  unsupported?: import('./api').FormulaUnsupportedCall[]
  futureFunctions: string[]
  /** 人话错误（上下文缺失/语法/运行期）；有错误时本公式不渲染线条但不影响其他公式 */
  error: string | null
}

export type FormulaStockContext = StockContext

/** Live and replay must use this step's disclosure, not the recording's final identity. */
export function formulaCalendarPolicy(meta: TrainingMeta | null, timeframe: Timeframe) {
  const random = meta?.random
  const running = meta?.status === 'running'
  const hiddenTime = running && (random?.hideTime === true || random?.dimension === 'random_time' || random?.dimension === 'random_both')
  // Historical recordings can pass validation with an incomplete optional random object.
  // An explicit hidden dimension/flag wins; only random_stock + hideTime:false certifies public time.
  const randomSession = meta?.range?.mode === 'random' || random != null
  const publicRandomTime = random?.dimension === 'random_stock' && random.hideTime === false
  const unknown = !meta || (running && randomSession && !hiddenTime && !publicRandomTime)
  const publishedLabelOnly = !!(running && (hiddenTime || meta.blind))
  const blocked = timeframe === '1M' && (hiddenTime || unknown)
    ? hiddenTime ? '隐藏时间的训练中月线公式暂不可用，请切到日K或周K' : '未记录该步的时间披露状态，月线公式暂不可用'
    : null
  return { publishedLabelOnly, includePeriodEnd: !unknown && !publishedLabelOnly, blocked }
}

export interface EvaluateFormulaChartInput {
  contextMode?: import('./formula-engine/capabilities').ContextMode
  bars: Bar[]
  timeframe?: Timeframe
  /** The training only publishes existing chart labels (hidden time or legacy blind). */
  publishedLabelOnly?: boolean
  formulas: readonly FormulaView[]
  /**
   * 图表当前显式选中的公式（主图一条＋副图各槽位）。
   * 省略时沿用旧口径：只渲染已启用的公式；给定时以选中为准，停用公式仍可被手动查看。
   */
  selectedFormulaIds?: readonly number[] | null
  /** 随机训练/盲训/只读回放不注入（M7-01 边界） */
  stockContext?: FormulaStockContext | null
  /** A response for this step was received but its code or venue contradicted the chart. */
  rejectedStockIdentity?: boolean
  /**
   * V14-FORMULA-12：本机财务值、板块名称与跨品种日线（由 /api/formulas/chart-sources 下发）。
   * 缺省＝不注入：相关函数按引擎口径如实报缺。
   */
  dataSources?: FormulaChartDataSources
}

/** 训练图公式可用的本机数据源（引擎注入点）。 */
export interface FormulaChartDataSources {
  financeValue?: (id: number) => number | undefined
  blockNames?: readonly string[]
  crossSymbolBars?: (symbol: string, market?: string) => MarketData[] | undefined
}

/** 图表 KLineData timestamp 约定：UTC 午夜（KlineChart dateTimestamp 同源）；月键缺日按 01 补。
 *  引擎内部只把 timestamp 当单调时间轴；跨周期按本地日历日分组时，UTC 午夜在 Asia/Shanghai 仍属同日。 */
export function barTimestamp(date: string): number {
  return plotTimestamp(date)
}

function formulaDayTime(date:string):number {
  const [y,m,d=1]=date.split('-').map(Number)
  return new Date(y,m-1,d).getTime() // evaluation uses the server's local civil midnight, never the x-axis key
}

export function toMarketData(bars: Bar[], timestampOf = barTimestamp, timeframe: Timeframe = '1D', publishedLabelOnly = false): Array<MarketData & { chartTimeframe: Timeframe }> {
  return bars.map(bar => ({
    chartTimeframe: timeframe,
    timestamp: timestampOf(bar.date),
    ...(timeframe === '1D' ? {} : { periodEndTimestamp: publishedLabelOnly ? timestampOf(bar.date) : bar.periodEndDate ? timestampOf(bar.periodEndDate) : null }),
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    amount: bar.amount,
  }))
}

const CONTEXT_MISSING_TEXT = '缺少证券上下文（随机训练/盲训/只读回放），NAMELIKE/CODELIKE/HYBLOCK 等上下文函数不可用'

function humanizeFormulaError(name: string, failure: unknown, rejectedStockIdentity = false): string {
  const raw = failure instanceof Error ? failure.message : String(failure)
  if (/StockContext/i.test(raw) || /requires? .*context/i.test(raw) || /上下文/.test(raw)) {
    if (rejectedStockIdentity && failure instanceof MissingFormulaDependency) {
      return `公式「${name}」求值失败：证券上下文与当前训练标的不符，${failure.field} 不可用`
    }
    return '公式「' + name + '」求值失败：' + CONTEXT_MISSING_TEXT
  }
  return '公式「' + name + '」求值失败：' + readableCause(raw)
}

/**
 * 对当前 bars 求值所有 enabled 公式；单公式失败只记录 error，不影响其他公式。
 * 主图/副图由 placement 决定（渲染层负责 pane 归属）。NaN/Infinity 归一为 null。
 */
export function evaluateFormulaChart(input: EvaluateFormulaChartInput): FormulaChartRender[] {
  const selected = input.selectedFormulaIds ? new Set(input.selectedFormulaIds) : null
  const formulas = input.formulas.filter(formula => (formula.placement === 'main' || formula.placement === 'sub')
    && (selected ? selected.has(formula.id) : formula.enabled))
  if (formulas.length === 0) return []
  const marketData = toMarketData(input.bars, formulaDayTime, input.timeframe, input.publishedLabelOnly)
  const timestamps = input.bars.map(bar => barTimestamp(bar.date))
  const auxiliaryFormulas = Object.fromEntries(input.formulas.map(formula => [formula.name, {
    source: formula.source, parameters: formula.parameters, dialect: formula.dialect,
  }]))
  const engine = new FormulaEngine()
  const renders: FormulaChartRender[] = []
  for (const formula of formulas) {
    const futureFunctions = safeFutureFunctions(formula.source)
    const options = { ...buildOptions(auxiliaryFormulas,input.stockContext ?? null,input.timeframe,input.dataSources),
      parameters:formula.parameters, dialect:formula.dialect, contextMode:input.contextMode }
    const inspect = (failure?: unknown) => engine.inspectDependencies(formula.source,options,failure,marketData.at(-1))
    if (marketData.length === 0) {
      renders.push({ id: formula.id, name: formula.name, placement: formula.placement, lines: [], drawings: [], warnings: [], futureFunctions, dependencies:inspect(), error: null })
      continue
    }
    try {
      const result = engine.evaluate(formula.source, marketData, options)
      const {outputs, drawings, warnings} = engine.projectPlot(result, timestamps, timestamps.length)
      // V14-FORMULA-10：本机取不到的专有数据调用按行提示（这些行留空，其余语句照常出图）。
      for (const note of unsupportedWarningsOf(result, engine.lastRun?.diagnostics)) warnings.push(note)
      const unsupported = unsupportedCallsOf(result)
      if (input.publishedLabelOnly && (input.timeframe === '1W' || input.timeframe === '1M')) warnings.push(`日期字段按已披露的${input.timeframe === '1W' ? '周' : '月'}标签计算，不提供该柱末交易日`)
      const lines: FormulaChartLine[] = outputs.map(output => ({ name:output.name, style:output.style,
        points:timestamps.map((timestamp,i)=>({timestamp, value:output.data[i]})) }))
      renders.push({ id:formula.id, name:formula.name, placement:formula.placement, lines, drawings, warnings, unsupported, diagnostics: engine.lastRun?.diagnostics, futureFunctions, dependencies:inspect(), error:null })
    } catch (failure) {
      const diagnostics = engine.lastRun?.diagnostics
      const syntax = diagnostics?.find(d => d.severity === 'error' && d.code === 'SYN001')
      renders.push({ id: formula.id, name: formula.name, placement: formula.placement, lines: [], drawings: [],
        warnings: unsupportedWarningsOf(failure, diagnostics), unsupported: unsupportedCallsOf(failure), diagnostics, futureFunctions,
        error: humanizeFormulaError(formula.name, syntax?.message ?? failure, input.rejectedStockIdentity), dependencies: inspect(failure) })
    }
  }
  return renders
}

function buildOptions(auxiliaryFormulas: Record<string, AuxiliaryFormula>, stockContext: FormulaStockContext | null, seriesTimeframe?: Timeframe, dataSources?: FormulaChartDataSources): FormulaEvaluationOptions {
  const options: FormulaEvaluationOptions = { auxiliaryFormulas, seriesTimeframe }
  if (stockContext) options.stockContext = stockContext
  // V14-FORMULA-12：本机财务/板块/跨品种数据源；现势数据闸门仍由引擎按 contextMode 施加。
  if (dataSources?.financeValue) options.financeValue = dataSources.financeValue
  if (dataSources?.blockNames) options.blockNames = dataSources.blockNames
  if (dataSources?.crossSymbolBars) options.crossSymbolBars = dataSources.crossSymbolBars
  return options
}

/**
 * V14-FORMULA-12：把 /api/formulas/chart-sources 的响应装成引擎注入点（纯函数，可单测）。
 * 跨品种序列按标签空间日期换算成本地午夜时间戳，与主图 bars 同一口径，引擎才能按日历日同轴对齐。
 */
export function chartSourceProviders(payload: import('./api').FormulaChartSourcesPayload): FormulaChartDataSources {
  const finance = new Map(payload.finance.map(item => [item.id, item.value]))
  const series = new Map(payload.crossSymbol.map(entry => [entry.symbol + '|' + (entry.market ?? ''), entry]))
  const sources: FormulaChartDataSources = {}
  if (payload.finance.length > 0) {
    sources.financeValue = (id: number) => finance.get(id) ?? undefined
  }
  if (payload.blockNames) sources.blockNames = payload.blockNames
  if (payload.crossSymbol.length > 0) {
    // 仅在本次响应内共享只读转换结果；下一根、切周期或切股不会复用旧行情。
    const converted = new Map<typeof payload.crossSymbol[number], MarketData[]>()
    sources.crossSymbolBars = (symbol: string, market?: string) => {
      const entry = series.get(symbol + '|' + (market ?? '')) ?? series.get(symbol + '|')
      if (!entry) return undefined
      if (entry.error) throw new Error(entry.error)
      if (!entry.bars) return undefined
      const hit = converted.get(entry)
      if (hit) return hit
      const bars = entry.bars.map(bar => ({
        timestamp: formulaDayTime(bar.date),
        open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume,
        ...(bar.amount === null ? {} : { amount: bar.amount }),
      }))
      converted.set(entry, bars)
      return bars
    }
  }
  return sources
}

/** V14-FORMULA-10：本机取不到的专有数据调用 → 原始按行提示（界面按行定位用；与服务端 evaluate 的口径一致）。 */
export function unsupportedCallsOf(result: unknown): import('./api').FormulaUnsupportedCall[] {
  const items = (result as { unsupported?: import('./api').FormulaUnsupportedCall[] } | null)?.unsupported ?? []
  return items.map(item => ({
    name: item.name, line: item.line ?? null, column: item.column ?? null, reason: item.reason,
    ...(item.kind ? { kind: item.kind } : {}),
    ...(item.upstreamLine === undefined ? {} : { upstreamLine: item.upstreamLine }),
  }))
}

/**
 * V14-FORMULA-CTX-01：单条按行提示的人话文案（三种原因各说各的；与服务端 evaluate.ts 的同名函数同口径，
 * 跨构建边界不能共用源码，两处必须一起改）。
 */
export function unsupportedWarningText(item: import('./api').FormulaUnsupportedCall): string {
  const at = item.line === null ? '' : `第 ${item.line} 行${item.column === null ? '' : `第 ${item.column} 列`}：`
  if (item.kind === 'downstream') return `${at}${item.name} ${item.reason}；这一行跟着留空。`
  if (item.kind === 'runtime') return `${at}${item.name} 计算出错（${item.reason}）；这一行已留空，其余语句照常计算。`
  return `${at}${item.name} 不支持（${item.reason}）；这一行不生效、已留空，可以删掉或注释掉。`
}

/** V14-FORMULA-10：按行提示文案（与服务端 evaluate 的口径一致）。 */
export function unsupportedWarningsOf(result: unknown, diagnostics: readonly import('./api').FormulaDiagnostic[] = []): string[] {
  const retained = diagnostics.filter(d => d.code === 'DATA101' && d.severity === 'info')
  return unsupportedCallsOf(result).map(item => {
    const notice = retained.find(d => d.evidence === item.name && d.span.start.line === item.line && d.span.start.column === item.column)
    return notice ? notice.message + notice.fix : unsupportedWarningText(item)
  })
}

function safeFutureFunctions(source: string): string[] {
  try {
    return scanFutureFunctions(source)
  } catch {
    return []
  }
}

// ===== 指标命名与 pane 语义（KlineChart 与 server 单测共用） =====

export const FORMULA_INDICATOR_PREFIX = 'FORMULA_'

export function formulaIndicatorName(formulaId: number, lineIndex: number): string {
  return FORMULA_INDICATOR_PREFIX + formulaId + '_' + lineIndex
}

export function isFormulaIndicatorName(name: string): boolean {
  return name.startsWith(FORMULA_INDICATOR_PREFIX)
}

/** 当前图中公式指标占用的 paneId 集合（用于 paneHeights 捕获跳过公式 pane） */
export function formulaPaneIdsOf(indicators: ReadonlyArray<{ name: string; paneId: string }>): Set<string> {
  const ids = new Set<string>()
  for (const indicator of indicators) {
    if (isFormulaIndicatorName(indicator.name)) ids.add(indicator.paneId)
  }
  return ids
}

/**
 * 录像 paneHeights 捕获语义映射：跳过公式 pane（不得把公式窗格高度写回 candle_pane），
 * 其余 pane 用调用方给出的语义名。纯函数（server 单测覆盖）。
 */
export function paneHeightsForCapture(
  panes: ReadonlyArray<{ id: string; height: number }>,
  formulaPaneIds: ReadonlySet<string>,
  semanticName: (paneId: string) => string,
): Record<string, number> {
  const heights: Record<string, number> = {}
  for (const pane of panes) {
    if (pane.id === 'x_axis_pane') continue
    if (formulaPaneIds.has(pane.id)) continue
    if (Number.isFinite(pane.height) && pane.height > 0) heights[semanticName(pane.id)] = pane.height
  }
  return heights
}

/** 公式渲染状态的人话摘要（状态区提示；无错误时返回空串） */
export function formulaChartStatus(renders: ReadonlyArray<FormulaChartRender>): string {
  const errors = renders.map(render => render.error).filter((error): error is string => !!error)
  const future = new Set<string>()
  for (const render of renders) for (const name of render.futureFunctions) future.add(name)
  const notes = [...new Set(renders.flatMap(r => r.warnings ?? []))]
  if (future.size > 0) notes.unshift('公式未来函数：' + [...future].join('、') + '（允许使用，图表标记）')
  return [...errors, ...notes].join('；')
}


// ===== V14-PREVIEW-03：独立预览悬浮窗接入图表 =====
// 悬浮窗只读取数（V14-PREVIEW-02 的两个客户端函数），不读写训练状态、不发训练事件。
// 本节只放可单测的纯函数：日期键对齐、同屏上限、输出图例、证券解析与图表挂载数据。

/**
 * 悬浮窗键盘只响应导航类动作。
 * 不含推进、买卖、撤销重做或删除画线；[ / ] 切周期复用训练页 cycleDirection，单独处理。
 */
export const PREVIEW_NAVIGATION_ACTIONS = [
  'zoomIn', 'zoomOut', 'crosshairLeft', 'crosshairRight', 'panLeft', 'panRight', 'resetView',
] as const
export type PreviewNavigationAction = typeof PREVIEW_NAVIGATION_ACTIONS[number]

export interface PreviewSeriesAlignment {
  /** 日期键一一对应：可以把公式结果叠加到 K 线上 */
  aligned: boolean
  /** 任一侧被裁短（行情窗口裁切或公式轴截断）：必须在界面上明示 */
  truncated: boolean
  /** 不能对齐时的原因（中文，直接显示在悬浮窗内）；对齐时为 null */
  reason: string | null
  /** 对齐用的日期键（aligned 为 true 时与行情同序同长） */
  dates: string[]
}

/**
 * 两路数据按日期键对齐（V14-PREVIEW-03）。
 * 公式结果的 axis.dates[i] 必须与行情 bars[i].date 一一对应后才允许绘制；
 * 长度或日期序列不一致时只报原因、不返回可绘制的数据，绝不错位绘制。
 */
export function alignPreviewSeries(input: {
  barDates: readonly string[]
  axisDates: readonly string[]
  barsTruncated?: boolean
  axisTruncated?: boolean
}): PreviewSeriesAlignment {
  const barDates = input.barDates
  const axisDates = input.axisDates
  const truncated = input.barsTruncated === true || input.axisTruncated === true
  if (barDates.length !== axisDates.length) {
    return {
      aligned: false,
      truncated,
      reason: `行情与公式结果的日期序列长度不一致（行情 ${barDates.length} 根 / 公式 ${axisDates.length} 根），已停止叠加绘制`,
      dates: [],
    }
  }
  const mismatch = barDates.findIndex((date, index) => date !== axisDates[index])
  if (mismatch >= 0) {
    return {
      aligned: false,
      truncated,
      reason: `第 ${mismatch + 1} 根的日期键不一致（行情 ${barDates[mismatch]} / 公式 ${axisDates[mismatch]}），已停止叠加绘制`,
      dates: [],
    }
  }
  return { aligned: true, truncated, reason: null, dates: [...barDates] }
}

/** 悬浮窗初始显示根数：沿用训练行情区的默认根数（同屏上限另取 MAX_VISIBLE_BARS）。 */
const PREVIEW_INITIAL_BARS = 150

export interface PreviewVisibleBars {
  /** 初始同屏根数 */
  initial: number
  /** 同屏上限（训练行情区的常量，不另造） */
  max: number
}

/** 同屏上限复用训练常量 MAX_VISIBLE_BARS；全历史一次性喂入，同屏仍受上限约束。 */
export function previewVisibleBars(totalBars: number): PreviewVisibleBars {
  const total = Number.isFinite(totalBars) && totalBars > 0 ? Math.floor(totalBars) : 0
  const max = Math.min(MAX_VISIBLE_BARS, total)
  const initial = Math.min(PREVIEW_INITIAL_BARS, Math.max(max, 1))
  return { initial, max }
}

/** 周/月聚合的日期键与服务器 aggregateBars 同一规则：周取周一、月取 YYYY-MM。 */
function previewAggregateKey(date: string, timeframe: Timeframe): string {
  if (timeframe === '1M') return date.slice(0, 7)
  const day = new Date(date + 'T00:00:00Z')
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7))
  return day.toISOString().slice(0, 10)
}

/**
 * 独立预览窗内的周/月聚合（V14-PREVIEW-MERGE-01，用户 2026-12-08 拍板）：
 * 行情只取完整日线一次，周/月由它在窗内现场聚合，不再回到「独立全历史聚合」那条数据路。
 * 开盘取首根、高取最高、低取最低、收取末根、量额相加——与服务器 aggregateBars 同规则，
 * 日期键（周一 / YYYY-MM）也相同，求值轴按同一键逐根对齐。
 */
export function aggregatePreviewBars(bars: readonly Bar[], timeframe: Timeframe): Bar[] {
  if (timeframe === '1D') return bars.map(bar => ({ ...bar }))
  const groups = new Map<string, Bar[]>()
  for (const bar of bars) {
    const key = previewAggregateKey(bar.date, timeframe)
    const group = groups.get(key)
    if (group) group.push(bar)
    else groups.set(key, [bar])
  }
  return [...groups.entries()].map(([date, group]) => ({
    date,
    open: group[0].open,
    high: Math.max(...group.map(bar => bar.high)),
    low: Math.min(...group.map(bar => bar.low)),
    close: group[group.length - 1].close,
    volume: group.reduce((sum, bar) => sum + bar.volume, 0),
    amount: group.reduce((sum, bar) => sum + bar.amount, 0),
  }))
}

export interface PreviewOutputLegendItem {
  name: string
  color: string
  directionColors: readonly [string, string] | null
  hidden: boolean
  /** 末值（最近一个有值的位置），没有可绘制的值时为 null */
  value: string | null
}

/**
 * 悬浮窗内的输出图例：每条输出都给颜色与名称（不得只显示第一条）。
 * 取色与画笔同源（plotOutputColors），逐根按涨跌着色的输出给涨/跌双色。
 */
export function previewOutputLegend(
  outputs: readonly { name: string; style?: PlotStyle; data: readonly (number | null)[] }[],
): PreviewOutputLegendItem[] {
  return outputs.map((output, index) => {
    const painted = plotOutputColors(output.style, index)
    let last: number | null = null
    for (let i = output.data.length - 1; i >= 0; i--) {
      const value = output.data[i]
      if (value !== null && value !== undefined && Number.isFinite(value)) { last = value; break }
    }
    return {
      name: output.name,
      color: painted.color,
      directionColors: painted.directionColors,
      hidden: output.style?.hidden === true,
      value: last === null ? null : last.toFixed(3),
    }
  })
}

export interface PreviewSecurity {
  code: string
  name: string
}

/**
 * 证券输入的解析：优先取当前高亮的检索候选；未选中候选时允许直接回车 6 位代码；
 * 两者都不成立时返回 null（不得擅自启动预览）。
 */
export function resolvePreviewSecurity(input: {
  query: string
  candidates: readonly { code: string; name: string }[]
  highlighted?: number
}): PreviewSecurity | null {
  const query = input.query.trim()
  const candidates = input.candidates
  const highlighted = input.highlighted ?? -1
  if (highlighted >= 0 && highlighted < candidates.length) {
    const picked = candidates[highlighted]!
    return { code: picked.code, name: picked.name }
  }
  if (/^\d{6}$/.test(query)) {
    return { code: query, name: candidates.find(item => item.code === query)?.name ?? '' }
  }
  return null
}

export interface PreviewRenderInput {
  id: number
  name: string
  placement: 'main' | 'sub'
  /** 与行情同序的日期键（已对齐） */
  dates: readonly string[]
  outputs: readonly { name: string; style?: PlotStyle; data: readonly (number | null)[] }[]
  drawings: readonly PlotDrawing[]
  warnings?: readonly string[]
  futureFunctions?: readonly string[]
  dependencies?: import('./formula-engine/capabilities').DependencyReport
  error?: string | null
}

/**
 * 把独立预览的求值结果装配成图表挂载数据（与训练页同一挂载结构）。
 * 主图公式挂 candle_pane，副图公式自建窗格——悬浮窗与训练行情区同构。
 */
export function previewFormulaRender(input: PreviewRenderInput): FormulaChartRender[] {
  const timestamps = input.dates.map(date => plotTimestamp(date))
  const lines: FormulaChartLine[] = input.outputs.map(output => ({
    name: output.name,
    ...(output.style ? { style: output.style } : {}),
    points: timestamps.map((timestamp, index) => ({ timestamp, value: output.data[index] ?? null })),
  }))
  return [{
    id: input.id,
    name: input.name,
    placement: input.placement,
    lines,
    drawings: [...input.drawings],
    warnings: [...(input.warnings ?? [])],
    futureFunctions: [...(input.futureFunctions ?? [])],
    ...(input.dependencies ? { dependencies: input.dependencies } : {}),
    error: input.error ?? null,
  }]
}
