/** Versioned product contract, mirrored by the bundled browser engine. */
export type FormulaDialect = 'trainer-legacy' | 'tdx-a-share-v1'
export type FormulaPlacement = 'main' | 'sub'

/** Mirrors the shared runtime engine's parameter declaration at the server build boundary. */
export interface FormulaParameterDefinition {
  name: string
  min: number
  max: number
  defaultValue: number
}

export interface AuxiliaryFormulaInput {
  dialect?: FormulaDialect
  source: string
  parameters: FormulaParameterDefinition[]
}

export interface FormulaRow {
  dialect: FormulaDialect
  id: number
  name: string
  description: string
  placement: FormulaPlacement
  source: string
  parameters: FormulaParameterDefinition[]
  enabled: number
  builtin: number
  createdAt: string
  updatedAt: string
}

export interface FormulaView {
  dialect: FormulaDialect
  id: number
  name: string
  description: string
  placement: FormulaPlacement
  source: string
  parameters: FormulaParameterDefinition[]
  enabled: boolean
  builtin: boolean
  futureFunctions: string[]
  createdAt: string
  updatedAt: string
}

export interface FormulaValidationError {
  kind: 'lexer' | 'parser' | 'runtime'
  message: string
  line?: number
  column?: number
}

interface FormulaPosition { offset: number; line: number; column: number }
interface FormulaSpan { source: string; start: FormulaPosition; end: FormulaPosition }
export interface FormulaDiagnostic {
  code: string; severity: 'error' | 'warning' | 'info'; stage: string; revision: string
  cause?: { kind: 'runtime' | 'downstream' | 'unsupported'; upstreamLine?: number | null }
  span: FormulaSpan; statement?: FormulaSpan; nodeId: number | null; related: FormulaSpan[]; message: string; fix: string; evidence: string
}
export type FormulaValidationResult = { diagnostics?: FormulaDiagnostic[] } & (
  | { ok: true; futureFunctions: string[]; warnings: string[] }
  | { ok: false; error: FormulaValidationError; warnings: string[] }
)

/** 引擎输入行情（与 web/src/formula-engine MarketData 结构一致；timestamp 为本地午夜毫秒） */
export interface FormulaBar {
  periodEndTimestamp?: number | null
  timestamp: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  amount: number
}

export interface PlotDrawing {
  function: string
  timestamp: number
  values: Record<string, number>
  text?: string
  style?: { color?: string; size?: number; hidden?: boolean }
}
export interface ChartObservation {
  status: 'running' | 'settled' | 'abandoned'
  blind: boolean
  randomMode: 'random_stock' | 'random_time' | 'random_both' | null
  currentDate: string | null
  currentPhase: 'open' | 'close'
  /** Opaque version issued when the current trading date is hidden. */
  blindStep?: string
  // Outside the training page only the disclosure precondition is supplied.
  firstDate?: string
  lastDate?: string
  count?: number
}
export interface FormulaOutputLine {
  name: string
  style?: unknown
  data: Array<number | null>
}

// Transport mirror of the web engine; the server build does not import sources outside rootDir.
export type FormulaContextMode = 'provided' | 'standalone' | 'training' | 'masked' | 'replay'
export interface FormulaDependencyReport {
  items: Array<{field:string; axis:'1D'|'1W'|'1M'; origin:'root'|'helper'; kind:'data'|'drawing'; state:'available'|'unavailable'|'unsupported'|'unverified'|'undetermined'; purpose:string; source:string; reason:string}>
  firstMissing:string|null; complete:boolean
}
/**
 * V14-FORMULA-10：本机取不到的专有数据调用（按行提示）。这些行整行留空（null），其余语句照常求值；
 * 同一批提示也并入 warnings（人话文案），本字段给界面按行定位用。
 */
export interface FormulaUnsupportedCall {
  name: string
  line: number | null
  column: number | null
  reason: string
  /**
   * V14-FORMULA-CTX-01：这一行为什么留空。
   * - unsupported：本机取不到的专有数据（既有口径）；
   * - runtime：本行运行期出错（未定义变量、类型不符、上下文缺数据等）；
   * - downstream：本行引用了上游出错行的结果，跟着留空。
   * 缺省按 unsupported 解释（兼容既有调用方）。
   */
  kind?: 'unsupported' | 'runtime' | 'downstream'
  /** downstream 时：上游出错行号。 */
  upstreamLine?: number | null
}

export type FormulaEvaluationResult = {diagnostics?: FormulaDiagnostic[]; dependencies?:FormulaDependencyReport; unsupported?:FormulaUnsupportedCall[]} & (
  | {
      ok: true
      outputs: FormulaOutputLine[]
      drawings: PlotDrawing[]
      bars: Array<{ date: string; timestamp: number; plotTimestamp: number; up: boolean }>
      futureFunctions: string[]
      warnings: string[]
    }
  | { ok: false; error: FormulaValidationError; warnings: string[] })

export interface FormulaInputFields {
  dialect?: unknown
  name?: unknown
  description?: unknown
  placement?: unknown
  source?: unknown
  enabled?: unknown
}
