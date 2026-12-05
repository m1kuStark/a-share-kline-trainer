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

export type FormulaValidationResult =
  | { ok: true; futureFunctions: string[]; warnings: string[] }
  | { ok: false; error: FormulaValidationError; warnings: string[] }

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
export type FormulaEvaluationResult = {dependencies?:FormulaDependencyReport} & (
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
