import type { Timeframe } from '../tdx/kline.js'
import type { TdxMarket } from '../tdx/stocks.js'
import type { FormulaEngineModule } from './engine.js'
import { futureFunctionsOf, validationErrorOf } from './engine.js'
import type { FormulaDiagnostic, AuxiliaryFormulaInput, FormulaContextMode, FormulaDependencyReport, FormulaDialect, FormulaBar, FormulaEvaluationResult, FormulaOutputLine, FormulaParameterDefinition, FormulaUnsupportedCall, FormulaValidationError, FormulaValidationResult, PlotDrawing } from './types.js'

export interface EvaluateBarsInput {
  contextMode?: FormulaContextMode
  dialect?: FormulaDialect
  source: string
  bars: FormulaBar[]
  dates: string[]
  timeframe?: Timeframe
  stockContext?: Record<string, unknown> | null
  auxiliaryFormulas?: Record<string, string | AuxiliaryFormulaInput>
  parameters?: unknown
  parameterOverrides?: unknown
  limit: number
  warnings?: string[]
  /** 本机财务数据源（FINANCE(n)）：返回 undefined 表示该编号未实现，或本机快照缺该证券/字段。 */
  financeValue?: (id: number) => number | undefined
  /** 被评估证券所属板块名（INBLOCK 按整名精确匹配）。 */
  blockNames?: readonly string[]
  /** 跨品种日线数据源（"399005$CLOSE"）：返回 undefined 表示本机没有该品种日线。 */
  crossSymbolBars?: (symbol: string, market?: string) => FormulaBar[] | undefined
}

/** 跨品种引用（"399005$CLOSE"）的静态识别结果。 */
export interface CrossSymbolReferenceSpec {
  /** 六位代码（不含市场前缀）。 */
  symbol: string
  /** 显式市场前缀（sz/sh/bj）；源码没写时为 undefined，由数据源解析市场。 */
  market?: TdxMarket
  /** $ 之后的字段名（CLOSE/VOL/…）。 */
  field: string
}

export interface CrossSymbolReferenceScan {
  references: CrossSymbolReferenceSpec[]
  /** 收集方式：ast＝引擎 AST；regex＝AST 不可用或未识别时的文本兜底。 */
  via: 'ast' | 'regex'
}

/** 跨品种引用的市场前缀：只认 sz/sh/bj，其它写法按「无前缀」处理，交给数据源解析。 */
function marketOf(value: unknown): TdxMarket | undefined {
  if (typeof value !== 'string') return undefined
  const market = value.toLowerCase()
  return market === 'sz' || market === 'sh' || market === 'bj' ? market : undefined
}

/** 与引擎 parser 的 CROSS_SYMBOL_PATTERN 同形：双引号内「可选 SZ/SH/BJ 前缀 + 六位代码 + $ + 字段」。 */
const CROSS_SYMBOL_TEXT = /"(?:(SZ|SH|BJ))?(\d{6})\$([^"]+)"/gi

/**
 * 从 AST 里收集跨品种引用。
 * 节点类型名 'CrossSymbolReference' 与 web/src/formula-engine/parser/ast/nodes.ts 的 NodeType 取值同名；
 * 服务端不跨树 import web 源码（构建边界），因此按节点类型字符串识别。
 */
function crossSymbolReferencesOf(ast: unknown): CrossSymbolReferenceSpec[] {
  const found = new Map<string, CrossSymbolReferenceSpec>()
  const visit = (node: unknown, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 64) return
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1)
      return
    }
    const record = node as Record<string, unknown>
    if (record.type === 'CrossSymbolReference' && typeof record.symbol === 'string' && typeof record.field === 'string') {
      const market = marketOf(record.market)
      const key = (market ?? '') + record.symbol + '$' + record.field
      if (!found.has(key)) found.set(key, { symbol: record.symbol, ...(market ? { market } : {}), field: record.field })
    }
    for (const value of Object.values(record)) visit(value, depth + 1)
  }
  visit(ast, 0)
  return [...found.values()]
}

/** 文本兜底：从源码里取双引号包裹的跨品种引用（AST 不可用时使用）。 */
function crossSymbolReferencesOfText(source: string): CrossSymbolReferenceSpec[] {
  const found = new Map<string, CrossSymbolReferenceSpec>()
  for (const match of source.matchAll(new RegExp(CROSS_SYMBOL_TEXT.source, 'gi'))) {
    const market = marketOf(match[1])
    const symbol = match[2]
    const field = match[3]
    const key = (market ?? '') + symbol + '$' + field
    if (!found.has(key)) found.set(key, { symbol, ...(market ? { market } : {}), field })
  }
  return [...found.values()]
}

/**
 * 静态收集源码里的全部跨品种引用（求值前一次性预取日线用）。
 * 优先用引擎 AST；AST 解析失败或未识别时退回文本正则。
 */
export function collectCrossSymbolReferences(engine: FormulaEngineModule, source: string): CrossSymbolReferenceScan {
  let astParsed = false
  try {
    const ast = new engine.FormulaEngine().parse(source)
    astParsed = true
    const references = crossSymbolReferencesOf(ast)
    if (references.length) return { references, via: 'ast' }
  } catch {
    // 源码有语法错：求值阶段会照常报语法错，这里退回文本收集，不额外失败。
  }
  const textReferences = crossSymbolReferencesOfText(source)
  if (textReferences.length) return { references: textReferences, via: 'regex' }
  return { references: [], via: astParsed ? 'ast' : 'regex' }
}

/**
 * 静态收集源码里的 FINANCE(字面编号)（把本机财务值下发给浏览器侧求值用）。
 * 只收字面整数编号；表达式编号由引擎按行提示，不猜值。
 */
export function collectFinanceIds(engine: FormulaEngineModule, source: string): number[] {
  const found = new Set<number>()
  let ast: unknown
  try {
    ast = new engine.FormulaEngine().parse(source)
  } catch {
    return []
  }
  const visit = (node: unknown, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 64) return
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1)
      return
    }
    const record = node as Record<string, unknown>
    if (record.type === 'FunctionCall' && typeof record.name === 'string' && record.name.toUpperCase() === 'FINANCE' && Array.isArray(record.arguments)) {
      const first = record.arguments[0] as Record<string, unknown> | undefined
      if (first && first.type === 'NumberLiteral' && typeof first.value === 'number' && Number.isSafeInteger(first.value) && first.value >= 0) {
        found.add(first.value)
      }
    }
    for (const value of Object.values(record)) visit(value, depth + 1)
  }
  visit(ast, 0)
  return [...found].sort((a, b) => a - b)
}

/** 词法/语法与参数声明检查、未来函数静态标记；不做求值、不写数据。 */
export function validateSource(
  engine: FormulaEngineModule, source: string, warnings: string[] = [],
  options?: { dialect?: FormulaDialect; parameters?: unknown; previousParameters?: readonly FormulaParameterDefinition[] },
): FormulaValidationResult {
  const instance = new engine.FormulaEngine()
  try {
    instance.parse(source, options?.parameters, options?.previousParameters)
  } catch (error) {
    return { ok: false, error: validationErrorOf(error), warnings, diagnostics: instance.diagnoseSource?.(source, error) ?? [] }
  }
  return { ok: true, futureFunctions: futureFunctionsOf(engine, source), warnings, diagnostics: instance.diagnoseSource?.(source, undefined, 'main', options?.dialect !== 'tdx-a-share-v1') ?? [] }
}

/**
 * V14-FORMULA-10：本机取不到的专有数据调用 → 按行提示（求值与独立预览共用同一口径）。
 * 这些行留空（null），其余语句照常求值出图；提示文案与公式 IDE 的按行标注同义。
 */
/** 原始按行提示（界面按行定位用）：求值结果或抛出的错误对象上都可能挂着。 */
export function unsupportedCallsOf(result: unknown): FormulaUnsupportedCall[] {
  const items = (result as { unsupported?: FormulaUnsupportedCall[] } | null)?.unsupported ?? []
  return items.map(item => ({
    name: item.name, line: item.line ?? null, column: item.column ?? null, reason: item.reason,
    ...(item.kind ? { kind: item.kind } : {}),
    ...(item.upstreamLine === undefined ? {} : { upstreamLine: item.upstreamLine }),
  }))
}

/**
 * V14-FORMULA-CTX-01：单条按行提示的人话文案。三种原因各说各的——
 * 「本机取不到」可以删掉该行；「运行期出错」要改公式本身；「受上游影响」只需修上游那一行。
 * 与 web/src/formulaIndicators.ts 的同名函数同口径（跨构建边界不能共用源码，两处必须一起改）。
 */
export function unsupportedWarningText(item: FormulaUnsupportedCall): string {
  const at = item.line === null ? '' : `第 ${item.line} 行${item.column === null ? '' : `第 ${item.column} 列`}：`
  if (item.kind === 'downstream') return `${at}${item.name} ${item.reason}；这一行跟着留空。`
  if (item.kind === 'runtime') return `${at}${item.name} 计算出错（${item.reason}）；这一行已留空，其余语句照常计算。`
  return `${at}${item.name} 不支持（${item.reason}）；这一行不生效、已留空，可以删掉或注释掉。`
}

export function unsupportedWarningsOf(result: unknown, diagnostics: readonly FormulaDiagnostic[] = []): string[] {
  const retained = diagnostics.filter(d => d.code === 'DATA101' && d.severity === 'info')
  return unsupportedCallsOf(result).map(item => {
    const notice = retained.find(d => d.evidence === item.name && d.span.start.line === item.line && d.span.start.column === item.column)
    return notice ? notice.message + notice.fix : unsupportedWarningText(item)
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function constantOutputWarnings(outputs: FormulaOutputLine[]): string[] {
  const warned = new Set<string>()
  const warnings: string[] = []
  for (const output of outputs) {
    const style = isRecord(output.style) ? output.style : null
    const first = output.data[0]
    if (style?.hidden === true || warned.has(output.name) || output.data.length === 0
      || typeof first !== 'number' || !Number.isFinite(first)
      || output.data.some(value => typeof value !== 'number' || !Number.isFinite(value) || value !== first)) continue
    warned.add(output.name)
    const value = Object.is(first, -0) ? '0' : String(first)
    warnings.push('输出「' + output.name + '」在返回窗口内恒为 ' + value + '；该输出不参与主图纵轴。常见原因包括日期比较条件恒真/恒假，或窗口内输入缺失/不变。')
  }
  return warnings
}

type EvaluationBar = { date: string; timestamp: number; plotTimestamp: number; up: boolean }

type EvaluationOutcome = { diagnostics: FormulaDiagnostic[] } & (
  | { ok: true; outputs: FormulaOutputLine[]; drawings: PlotDrawing[]; warnings: string[]; unsupported: FormulaUnsupportedCall[]; dependencies: FormulaDependencyReport; bars: EvaluationBar[] }
  | { ok: false; error: FormulaValidationError; warnings: string[]; unsupported: FormulaUnsupportedCall[]; dependencies: FormulaDependencyReport; bars: EvaluationBar[] }
)

/** 求值内核（不负责取数/持久化）：输出线与 bars 等长；NaN/Infinity → null（JSON 安全）。limit＝投影窗口。 */
function runEvaluation(engine: FormulaEngineModule, input: EvaluateBarsInput, limit: number): EvaluationOutcome {
  const warnings = [...(input.warnings ?? [])]
  const instance = new engine.FormulaEngine()
  const options: Record<string, unknown> = {}
  if (input.contextMode) options.contextMode = input.contextMode
  if (input.dialect) options.dialect = input.dialect
  if (input.timeframe) options.seriesTimeframe = input.timeframe
  if (input.auxiliaryFormulas && Object.keys(input.auxiliaryFormulas).length > 0) options.auxiliaryFormulas = input.auxiliaryFormulas
  if (input.stockContext) options.stockContext = input.stockContext
  if (input.parameters !== undefined) options.parameters = input.parameters
  if (input.parameterOverrides !== undefined) options.parameterOverrides = input.parameterOverrides
  // 现势数据源（FINANCE/INBLOCK）与跨品种日线一律透传给引擎：由引擎自己按 contextMode 施加现势数据闸门，
  // 服务端不重复过滤，避免两处口径漂移。inspectDependencies 与 evaluate 用的是同一份 options。
  if (input.financeValue) options.financeValue = input.financeValue
  if (input.blockNames) options.blockNames = input.blockNames
  if (input.crossSymbolBars) options.crossSymbolBars = input.crossSymbolBars
  const inspect = (failure?:unknown) => instance.inspectDependencies(input.source,options,failure,input.bars.at(-1))
  if (!input.bars.length) return {ok:false,diagnostics:[],error:{kind:'runtime',message:'没有可求值的行情数据'},warnings,unsupported:[],dependencies:inspect(),bars:[]}
  let result
  try {
    result = instance.evaluate(input.source, input.bars, Object.keys(options).length > 0 ? options : undefined)
  } catch (error) {
    // 失败分支同样保留已按行记下的「本机取不到」提示（错误对象由引擎挂载）。
    return { ok: false, diagnostics: instance.lastRun?.diagnostics ?? [], error: validationErrorOf(error), warnings: [...warnings, ...unsupportedWarningsOf(error, instance.lastRun?.diagnostics)], unsupported: unsupportedCallsOf(error), dependencies:inspect(error), bars:[] }
  }
  // Keep the public local-midnight field; plotTimestamp is the chart's UTC date key.
  const bars = input.bars.map((bar, index) => {
    const date = input.dates[index] ?? ''
    const stamp = Date.parse((date.length === 7 ? date+'-01' : date)+'T00:00:00Z')
    return { date, timestamp:bar.timestamp, plotTimestamp:Number.isFinite(stamp) ? stamp : bar.timestamp, up:bar.close >= bar.open }
  })
  const plot = instance.projectPlot(result, bars.map(b => b.plotTimestamp), limit)
  const outputWarnings = constantOutputWarnings(plot.outputs)
  return { ok:true, diagnostics: instance.lastRun?.diagnostics ?? [], outputs:plot.outputs, drawings:plot.drawings, dependencies:inspect(), unsupported: unsupportedCallsOf(result),
    warnings:[...warnings, ...unsupportedWarningsOf(result, instance.lastRun?.diagnostics), ...plot.warnings, ...outputWarnings], bars }
}

/** 在既有 bars 上求值（不负责取数/持久化）：输出线与 bars 等长；NaN/Infinity → null（JSON 安全） */
export function evaluateOnBars(engine: FormulaEngineModule, input: EvaluateBarsInput): FormulaEvaluationResult {
  const outcome = runEvaluation(engine, input, input.limit)
  if (!outcome.ok) return { ok: false, error: outcome.error, warnings: outcome.warnings, diagnostics: outcome.diagnostics, unsupported: outcome.unsupported, dependencies: outcome.dependencies }
  return { ok:true, dependencies:outcome.dependencies, diagnostics:outcome.diagnostics, unsupported:outcome.unsupported, outputs:outcome.outputs, drawings:outcome.drawings, bars:outcome.bars.slice(-input.limit),
    futureFunctions:futureFunctionsOf(engine, input.source), warnings:outcome.warnings }
}

/** 独立预览的紧凑日期轴：只有日期与根数，没有「每根一个对象」。 */
export interface FormulaPreviewAxis {
  dates: string[]
  count: number
  totalBars: number
  truncated: boolean
  firstDate: string | null
  lastDate: string | null
}

export type FormulaPreviewResult = { diagnostics?: FormulaDiagnostic[] } & (
  | { ok: true; outputs: FormulaOutputLine[]; drawings: PlotDrawing[]; axis: FormulaPreviewAxis; futureFunctions: string[]; warnings: string[]; unsupported: FormulaUnsupportedCall[]; dependencies?: FormulaDependencyReport }
  | { ok: false; error: FormulaValidationError; axis: FormulaPreviewAxis; warnings: string[]; unsupported: FormulaUnsupportedCall[]; dependencies?: FormulaDependencyReport }
)

export interface PreviewBarsInput {
  contextMode?: FormulaContextMode
  dialect?: FormulaDialect
  source: string
  bars: FormulaBar[]
  dates: string[]
  timeframe?: Timeframe
  /** 该证券该周期的全部历史根数（响应必须自报是否截断）。 */
  totalBars: number
  /** 数据侧的真实截断状态：失败分支的 axis 也必须用它，不得按 dates.length 反推。 */
  truncated: boolean
  stockContext?: Record<string, unknown> | null
  auxiliaryFormulas?: Record<string, string | AuxiliaryFormulaInput>
  parameters?: unknown
  parameterOverrides?: unknown
  warnings?: string[]
  /** 本机财务数据源（FINANCE(n)）：返回 undefined 表示该编号未实现，或本机快照缺该证券/字段。 */
  financeValue?: (id: number) => number | undefined
  /** 被评估证券所属板块名（INBLOCK 按整名精确匹配）。 */
  blockNames?: readonly string[]
  /** 跨品种日线数据源（"399005$CLOSE"）：返回 undefined 表示本机没有该品种日线。 */
  crossSymbolBars?: (symbol: string, market?: string) => FormulaBar[] | undefined
}

/** 独立预览求值：全历史不截断（limit＝bars.length），响应只给日期轴＋数值数组。 */
export function evaluatePreviewBars(engine: FormulaEngineModule, input: PreviewBarsInput): FormulaPreviewResult {
  const outcome = runEvaluation(engine, { ...input, limit: input.bars.length }, input.bars.length)
  const dates = outcome.bars.map(bar => bar.date)
  const axis: FormulaPreviewAxis = {
    dates,
    // 失败分支没有求值点，但轴仍须如实自报数据侧的实际根数与截断状态
    count: input.bars.length,
    totalBars: input.totalBars,
    truncated: input.truncated,
    firstDate: dates[0] ?? null,
    lastDate: dates.at(-1) ?? null,
  }
  if (!outcome.ok) return { ok: false, error: outcome.error, axis, warnings: outcome.warnings, diagnostics: outcome.diagnostics, unsupported: outcome.unsupported, dependencies: outcome.dependencies }
  return { ok: true, outputs: outcome.outputs, drawings: outcome.drawings, axis,
    futureFunctions: futureFunctionsOf(engine, input.source), warnings: outcome.warnings, diagnostics: outcome.diagnostics, unsupported: outcome.unsupported, dependencies: outcome.dependencies }
}
