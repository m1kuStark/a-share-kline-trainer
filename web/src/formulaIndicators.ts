import { plotTimestamp, type PlotLine, type PlotDrawing } from './formulaPlot'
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
  return '公式「' + name + '」求值失败：' + raw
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
    const options = { ...buildOptions(auxiliaryFormulas,input.stockContext ?? null,input.timeframe),
      parameters:formula.parameters, dialect:formula.dialect, contextMode:input.contextMode }
    const inspect = (failure?: unknown) => engine.inspectDependencies(formula.source,options,failure,marketData.at(-1))
    if (marketData.length === 0) {
      renders.push({ id: formula.id, name: formula.name, placement: formula.placement, lines: [], drawings: [], warnings: [], futureFunctions, dependencies:inspect(), error: null })
      continue
    }
    try {
      const result = engine.evaluate(formula.source, marketData, options)
      const {outputs, drawings, warnings} = engine.projectPlot(result, timestamps, timestamps.length)
      if (input.publishedLabelOnly && (input.timeframe === '1W' || input.timeframe === '1M')) warnings.push(`日期字段按已披露的${input.timeframe === '1W' ? '周' : '月'}标签计算，不提供该柱末交易日`)
      const lines: FormulaChartLine[] = outputs.map(output => ({ name:output.name, style:output.style,
        points:timestamps.map((timestamp,i)=>({timestamp, value:output.data[i]})) }))
      renders.push({ id:formula.id, name:formula.name, placement:formula.placement, lines, drawings, warnings, futureFunctions, dependencies:inspect(), error:null })
    } catch (failure) {
      renders.push({ id: formula.id, name: formula.name, placement: formula.placement, lines: [], drawings: [], warnings: [], futureFunctions, error: humanizeFormulaError(formula.name, failure, input.rejectedStockIdentity), dependencies:inspect(failure) })
    }
  }
  return renders
}

function buildOptions(auxiliaryFormulas: Record<string, AuxiliaryFormula>, stockContext: FormulaStockContext | null, seriesTimeframe?: Timeframe): FormulaEvaluationOptions {
  const options: FormulaEvaluationOptions = { auxiliaryFormulas, seriesTimeframe }
  if (stockContext) options.stockContext = stockContext
  return options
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
