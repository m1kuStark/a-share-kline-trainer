import type { Timeframe } from '../tdx/kline.js'
import type { EngineResult, FormulaEngineModule } from './engine.js'
import { futureFunctionsOf, validationErrorOf } from './engine.js'
import type { AuxiliaryFormulaInput, FormulaDialect, FormulaBar, FormulaEvaluationResult, FormulaParameterDefinition, FormulaValidationResult } from './types.js'

export interface EvaluateBarsInput {
  contextMode?: import('./types.js').FormulaContextMode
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
  /** M9-IDE-02: independent preview may skip statements with unavailable runtime data. */
  previewCompatibility?: boolean
}

/** 词法/语法与参数声明检查、未来函数静态标记；不做求值、不写数据。 */
export function validateSource(
  engine: FormulaEngineModule, source: string, warnings: string[] = [],
  options?: { parameters?: unknown; previousParameters?: readonly FormulaParameterDefinition[] },
): FormulaValidationResult {
  try {
    new engine.FormulaEngine().parse(source, options?.parameters, options?.previousParameters)
  } catch (error) {
    return { ok: false, error: validationErrorOf(error), warnings }
  }
  return { ok: true, futureFunctions: futureFunctionsOf(engine, source), warnings }
}

/** 在既有 bars 上求值（不负责取数/持久化）：输出线与 bars 等长；NaN/Infinity → null（JSON 安全） */
export function evaluateOnBars(engine: FormulaEngineModule, input: EvaluateBarsInput): FormulaEvaluationResult {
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
  if (input.previewCompatibility ?? input.contextMode === 'standalone') options.previewCompatibility = true
  const inspect = (failure?:unknown) => instance.inspectDependencies(input.source,options,failure,input.bars.at(-1))
  if (!input.bars.length) return {ok:false,error:{kind:'runtime',message:'没有可求值的行情数据'},warnings,dependencies:inspect()}
  let result
  try {
    result = instance.evaluate(input.source, input.bars, Object.keys(options).length > 0 ? options : undefined)
  } catch (error) {
    return { ok: false, error: validationErrorOf(error), warnings, dependencies:inspect(error) }
  }
  // Keep the public local-midnight field; plotTimestamp is the chart's UTC date key.
  const bars = input.bars.map((bar, index) => {
    const date = input.dates[index] ?? ''
    const stamp = Date.parse((date.length === 7 ? date+'-01' : date)+'T00:00:00Z')
    return { date, timestamp:bar.timestamp, plotTimestamp:Number.isFinite(stamp) ? stamp : bar.timestamp, up:bar.close >= bar.open }
  })
  const plot = instance.projectPlot(result, bars.map(b => b.plotTimestamp), input.limit)
  // Runtime warnings are optional on the engine contract; older bundled engines omit them.
  const runtimeWarnings = (result as EngineResult & { warnings?: string[] }).warnings ?? []
  return { ok:true, dependencies:inspect(), outputs:plot.outputs, drawings:plot.drawings, bars:bars.slice(-input.limit),
    futureFunctions:futureFunctionsOf(engine, input.source),
    warnings:[...new Set([...warnings, ...runtimeWarnings, ...plot.warnings])] }
}
