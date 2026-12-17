import type { FormulaDiagnostic, FormulaUnsupportedCall } from './api'
import { readableCause } from './formula-engine/native/diagnostics'

export function calculationNotices(items: readonly FormulaDiagnostic[] = []) {
  return items.filter(d => d.code === 'NUM102' || d.code === 'NUM103' || (d.code === 'DATA101' && d.severity === 'info'))
}
export function diagnosticPosition(d: FormulaDiagnostic) {
  const { source, start } = d.span
  return (source === 'main' ? '' : `辅助公式「${source}」`) + `第 ${start.line} 行第 ${start.column} 列`
}

export type BlankRow = FormulaUnsupportedCall & {
  /** Present only for a located main-draft diagnostic; already translated by the API. */
  draftSpan?: FormulaDiagnostic['span']
  statementKey?: string
}

/** Old responses have no statement identity. Never merge them by physical line alone. */
export function affectedStatements<T extends { statementKey?: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>()
  return items.filter(item => {
    if (!item.statementKey) return true
    if (seen.has(item.statementKey)) return false
    seen.add(item.statementKey)
    return true
  })
}

/** Old responses have no ranges. Keep explicitly unknown rows unlocatable, and never
 * apply an auxiliary formula's positions to the open draft. */
export function blankRows(calls: readonly FormulaUnsupportedCall[] = [], diagnostics: readonly FormulaDiagnostic[] = [], editor = false): BlankRow[] {
  const rows = diagnostics.filter(d => d.code === 'DATA101' || d.code === 'DEP104')
  if (!rows.length) return calls.map(call => ({ ...call, reason: readableCause(call.reason) }))
  return rows.flatMap((d, i): BlankRow[] => {
    if (d.severity === 'info') return []
    // A failed declaration and the references to it have the same name. Never
    // infer their classification from array indexes (one call can have many spans).
    const matches = (c: FormulaUnsupportedCall) => c.name === d.evidence && (d.cause
      ? (c.kind ?? 'unsupported') === d.cause.kind : (c.kind === 'downstream') === (d.code === 'DEP104'))
    const call = calls[i] && matches(calls[i]) ? calls[i] : calls.find(matches)
    const helper = d.span.source !== 'main'
    const name = helper ? `${d.span.source} · ${d.evidence}` : d.evidence
    const reason = (editor && helper ? `${diagnosticPosition(d)}：` : '') + d.message
    const known = call?.line !== null && !(editor && helper)
    return [{ ...(d.cause ?? call), name, reason, line: known ? d.span.start.line : null, column: known ? d.span.start.column : null,
      ...(editor && known ? { draftSpan: d.span } : {}),
      ...(d.statement ? { statementKey: `${d.statement.source}:${d.statement.start.offset}` } : {}) }]
  })
}
