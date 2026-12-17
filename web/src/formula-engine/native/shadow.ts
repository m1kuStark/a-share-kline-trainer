import type { FormulaEvaluationOptions } from '../crossPeriod'
import type { FormulaParameterDefinition } from '../parameters'
import { analyzeFormula, builtinTargets, type Capability, type NativeAnalysis, type NativeConfig, type Target } from './index'

interface Flags { shadow: boolean; editor: boolean }
let overrides: Partial<Flags> = {}
export function setNativeFlags(flags: Partial<Flags> = {}) { overrides = { ...flags } }

function flag(key: string, fallback: boolean) {
  const parse = (value?: string | null) => value === '1' || value === 'true' ? true : value === '0' || value === 'false' ? false : undefined
  try {
    const stored = parse(globalThis.localStorage?.getItem(key))
    if (stored !== undefined) return stored
  } catch { /* localStorage can be unavailable or denied. */ }
  try { return parse(globalThis.process?.env?.[key]) ?? fallback } catch { return fallback }
}
export function nativeEngineEnabled() { return flag('TRAINER_FORMULA_NATIVE_ENGINE', true) }
export function nativeFlags(): Flags {
  return {
    shadow: overrides.shadow ?? flag('TRAINER_FORMULA_NATIVE_SHADOW', true),
    editor: overrides.editor ?? flag('TRAINER_FORMULA_NATIVE_EDITOR', false),
  }
}
export function analyzeNativeDraft(source: string, config: NativeConfig) {
  return nativeFlags().editor ? analyzeFormula(source, config) : undefined
}

type ShadowContext = Pick<NativeConfig, 'axis' | 'adjustment' | 'parameters' | 'sharesPerLot' | 'revision'> & {
  targetRevisions?: Readonly<Record<string, string>>
}
interface ShadowRecord { phase: 'parse' | 'evaluate'; failed: boolean; analysis?: NativeAnalysis }
const contexts = new WeakMap<object, ShadowContext>()
const records = new WeakMap<object, ShadowRecord>()
const evaluating = new WeakSet<object>()

/** Only supplemental metadata. This API cannot grant data access or inject a replacement value. */
export function configureNativeShadow(engine: object, context: ShadowContext = {}) { contexts.set(engine, context) }
export function getNativeShadow(engine: object) { return records.get(engine) }

/** Do not trigger a lazy option/provider a second time or subscribe to unrelated reactive fields. */
function data<T extends object>(input: T | null | undefined): Partial<T> | undefined {
  if (!input) return
  const props = Object.getOwnPropertyDescriptors(input)
  return Object.fromEntries(Object.entries(props).filter(([, entry]) => 'value' in entry)
    .map(([key, entry]) => [key, entry.value])) as Partial<T>
}
function parameterData(input: unknown): FormulaParameterDefinition[] | undefined {
  if (!Array.isArray(input)) return
  const definitions: FormulaParameterDefinition[] = []
  for (let i = 0; i < input.length; i++) {
    const param = data<FormulaParameterDefinition>(Object.getOwnPropertyDescriptor(input, i)?.value)
    if (!param) return
    const { name, min, max, defaultValue } = param
    if (name === undefined || min === undefined || max === undefined || defaultValue === undefined) return
    definitions.push({ name, min, max, defaultValue })
  }
  return definitions
}
function inputs(context: ShadowContext, definitions: unknown, raw?: FormulaEvaluationOptions): NativeConfig {
  const options = data(raw)
  const parameters = raw ? options?.parameters : definitions
  const stock = data(options?.stockContext), sources: Capability[] = []
  if (options?.financeValue) sources.push('finance')
  if (options?.blockNames) sources.push('blocks')
  if (options?.crossSymbolBars) sources.push('crossSymbol')
  if (stock?.industryIndexBars?.length) sources.push('industryIndex')
  if (data(stock?.industry)?.name) sources.push('HYBLOCK')
  if (stock?.regionName) sources.push('DYBLOCK')
  if (stock?.conceptName) sources.push('GNBLOCK')
  if (stock?.styleName) sources.push('FGBLOCK')
  if (stock?.name && stock.name !== stock.code) sources.push('name')
  const targets: Record<string, Target> = options?.builtinIndicators ? {} : { ...builtinTargets }
  const helpers = options?.auxiliaryFormulas
  if (helpers && context.targetRevisions) {
    for (const [name, revision] of Object.entries(context.targetRevisions)) {
      const helper = helpers instanceof Map ? Map.prototype.get.call(helpers, name) : Object.getOwnPropertyDescriptor(helpers, name)?.value
      if (helper === undefined || Object.hasOwn(targets, name.toUpperCase())) continue
      const definition = typeof helper === 'string' ? { source: helper } : data<{ source: string; parameters?: unknown }>(helper)
      if (!definition?.source) continue
      targets[name.toUpperCase()] = { kind: 'formula', revision, source: definition.source,
        parameters: parameterData(definition.parameters) }
    }
  }
  const timeframe = options?.seriesTimeframe
  return {
    axis: timeframe ? ({ '1D': 'DAY', '1W': 'WEEK', '1M': 'MONTH' } as const)[timeframe] : context.axis,
    parameters: parameterData(parameters === undefined ? context.parameters : parameters),
    adjustment: context.adjustment, sharesPerLot: context.sharesPerLot, revision: context.revision,
    parameterOverrides: data(options?.parameterOverrides) as NativeConfig['parameterOverrides'], contextMode: options?.contextMode, stockCode: stock?.code, sources, targets,
  }
}

function observe(engine: object, phase: ShadowRecord['phase'], source: string, parameters?: unknown, options?: FormulaEvaluationOptions) {
  try {
    if (!nativeFlags().shadow) { records.delete(engine); return }
    const config = inputs(contexts.get(engine) ?? {}, parameters, options)
    records.set(engine, { phase, failed: false, analysis: analyzeFormula(source, config) })
  } catch {
    // Never expose the source, an internal exception or native diagnostics on the legacy channel.
    records.set(engine, { phase, failed: true })
  }
}
export function observeParse(engine: object, source: string, parameters?: unknown) {
  if (!evaluating.has(engine)) observe(engine, 'parse', source, parameters)
}

/** One pass per top-level evaluation, including when the interpreter reparses each helper prefix. */
export function withNativeShadow<T>(engine: object, source: string, options: FormulaEvaluationOptions | undefined, legacy: () => T): T {
  if (evaluating.has(engine)) return legacy()
  evaluating.add(engine)
  try {
    observe(engine, 'evaluate', source, undefined, options)
    return legacy()
  } finally { evaluating.delete(engine) }
}
