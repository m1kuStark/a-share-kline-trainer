import type { ContextMode } from '../capabilities'
import type { PeriodSuffix } from '../crossPeriod'
import type { FormulaParameterDefinition } from '../parameters'

export type Axis = PeriodSuffix
export type Capability = 'finance' | 'blocks' | 'crossSymbol' | 'industryIndex' | 'HYBLOCK' | 'DYBLOCK' | 'GNBLOCK' | 'FGBLOCK' | 'name'
export type Target =
  | { kind: 'builtin'; revision: string; lines: readonly string[]; parameters: readonly string[]; defaults?: readonly number[] }
  | { kind: 'formula'; revision: string; source: string; parameters?: readonly FormulaParameterDefinition[] }

/** Optional at the API boundary so incomplete editor inputs get diagnostics rather than defaults. */
export interface NativeConfig {
  axis?: Axis
  adjustment?: string
  parameters?: readonly FormulaParameterDefinition[]
  parameterOverrides?: Readonly<Record<string, number>>
  targets?: Readonly<Record<string, Target>>
  sharesPerLot?: number
  contextMode?: ContextMode
  sources?: readonly Capability[]
  stockCode?: string
  revision?: string
}

export interface Position { offset: number; line: number; column: number }
export interface Span { source: string; start: Position; end: Position }
export function through(first: Span, last: Span): Span {
  return { source: first.source, start: first.start, end: last.end }
}
export interface Token {
  kind: 'space' | 'newline' | 'comment' | 'name' | 'number' | 'string' | 'symbol' | 'invalid' | 'end'
  raw: string
  span: Span
}
export type Expression = { span: Span; innerSpan?: Span } & (
  | { kind: 'number'; value: string }
  | { kind: 'string'; value: string }
  | { kind: 'name' | 'call'; name: string; args: Expression[]; axis?: string }
  | { kind: 'reference'; name: string; line: string; args?: Expression[]; axis?: string }
  | { kind: 'crossSymbol'; symbol: string; field: string }
  | { kind: 'binary' | 'unary'; operator: string; at: Span; args: Expression[] }
)
export interface Statement {
  kind: 'local' | 'output' | 'expression'
  name?: string
  at: Span
  expression: Expression
  styles: string[]
  span: Span
}

export interface Diagnostic {
  code: 'SYN001' | 'TYPE002' | 'UNIT003' | 'DATE004' | 'AXIS005' | 'LOOK006' | 'CAP007' | 'CFG008' | 'BIND009'
    | 'COMPAT010' | 'DATA101' | 'NUM102' | 'NUM103' | 'DEP104' | 'OUT201'
  severity: 'error' | 'warning' | 'info'
  stage: 'lexer' | 'parser' | 'sema' | 'units' | 'execution' | 'parameters' | 'output'
  revision: string
  span: Span
  nodeId: number | null
  /** Declaration/statement anchor, distinct from the offending expression. */
  statement?: Span
  /** Same category/normalized upstream as the originating legacy call; several issues can share it. */
  cause?: { kind: 'runtime' | 'downstream' | 'unsupported'; upstreamLine?: number | null }
  related: Span[]
  message: string
  fix: string
  evidence: string
}

type Details = Partial<Pick<Diagnostic, 'revision' | 'severity' | 'stage' | 'nodeId' | 'related' | 'evidence' | 'statement' | 'cause'>>
export class Diagnostics {
  readonly items: Diagnostic[] = []
  private readonly seen = new Map<string, Diagnostic>()
  constructor(readonly revision: string) {}

  report(code: Diagnostic['code'], span: Span, message: string, fix: string, details: Details = {}): undefined {
    // A higher-period helper may be evaluated for many historical prefixes. One
    // retained value disproves “all blank”, regardless of the order of those prefixes.
    const identity = code === 'DATA101' && details.statement
      ? [details.revision ?? this.revision, details.statement.start.offset, details.evidence] : message
    const key = JSON.stringify([span.source, span.start.offset, span.end.offset, code, identity])
    const previous = this.seen.get(key)
    if (!previous) {
      const item: Diagnostic = { code, severity: 'error', stage: 'sema', revision: this.revision, span,
        nodeId: null, related: [], message, fix, evidence: '', ...details }
      this.items.push(item)
      this.seen.set(key, item)
    } else if (code === 'DATA101' && previous.severity === 'warning' && details.severity === 'info') {
      Object.assign(previous, { severity: 'info', message, fix })
    }
    return undefined
  }
}
