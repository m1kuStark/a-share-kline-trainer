import type { ExecutionContext } from '../interpreter/Context'
import { Lexer } from '../lexer/Lexer'
import { Parser } from '../parser/Parser'
import { FUTURE_FUNCTIONS } from '../futureFunctions'
import type { ExecutableIR } from './compile'
import type { NativeEvaluator } from './evaluator'
import { IR_VERSION, type Node } from './ir'
import { lex } from './lexer'
import { Diagnostics, type Diagnostic, type Span, type Token } from './model'
import { fixedArity } from './operations'
import { parse } from './parser'
import { validDate } from './units'
import { isField } from './reads'

/** A source revision, not the version of the compiler. Never retain the draft in a run record. */
export function revisionOf(source: string) {
  let hash = 2166136261
  for (let i = 0; i < source.length; ++i) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function tokenAt(tokens: Token[], line?: number | null, column?: number | null) {
  return (tokens.find(t => t.span.start.line === line && t.span.start.column === column)
    ?? tokens.find(t => t.span.start.line === line && t.kind === 'name') ?? tokens[0]).span
}

/** Keep the precise legacy cause in error/unsupported, not implementation advice in the UI. */
export function readableCause(reason: string): string {
  const field = /^(\w+) function requires marketData\./.exec(reason)
  if (field) return `本次行情缺少 ${field[1]} 对应的数据，请检查所选证券的行情是否完整。`
  const numeric = /^(.+) must be numeric$/.exec(reason)
  if (numeric) return numeric[1].includes('operand') ? '运算符两边都需要数值。' : numeric[1] + ' 需要数值，不能直接使用文字或绘图。'
  const unknown = /^Unknown function: (.+)$/.exec(reason)
  if (unknown) return `没有找到函数 ${unknown[1]}，请检查函数名是否拼错。`
  const count = /^(\w+) expects (\d+(?: or \d+)?) arguments?(?: \(.*\))?, got (\d+)/.exec(reason)
  if (count) return `${count[1]} 需要 ${count[2].replace(' or ', ' 或 ')} 个参数，目前写了 ${count[3]} 个。`
  if (/options\.auxiliaryFormulas/.test(reason)) return reason.split('（')[0] + '，请先在公式库保存被引用的公式。'
  if (/StockContext|options\.|注入|提供器/.test(reason)) return (reason.match(/^[A-Za-z_]+(?:\(\d+\))?/)?.[0] ?? '这行公式') + ' 所需的证券数据本次不可用。'
  return reason.replace(/口径|方言|dialect/gi, '规则')
}

function failureInfo(error: unknown, tokens: Token[], out: Diagnostics, node?: Node) {
  const { line, column } = (error ?? {}) as {line?: number; column?: number}
  const at = node?.span ?? tokenAt(tokens, line, column)
  const raw = error instanceof Error ? error.message : String(error)
  const syntax = error instanceof Error && ['LexerError', 'ParserError'].includes(error.name)
  const detail = raw.replace(/^(?:Lexer|Parser) error at line \d+, column \d+: /, '')
  const message = /^Expected ;/.test(detail) ? '这条语句末尾缺少分号。'
    : /^Expected expression/.test(detail) ? '这里缺少表达式。'
    : /^Unexpected character/.test(detail) ? '这里有无法识别的字符。'
    : /^Expected .*\)/.test(detail) ? '这里缺少右括号。' : readableCause(detail)
  out.report(syntax ? 'SYN001' : 'TYPE002', at, message,
    syntax && !message.includes('参数') ? '请检查这里的括号、分隔符和上一条语句的分号。' : '请核对名称、参数个数和取值。',
    { stage: syntax ? error.name === 'LexerError' ? 'lexer' : 'parser' : 'execution', nodeId: node?.id ?? null })
}

/** The first failure comes from the compatibility compiler. A recovered native
 * error in a different statement is only a candidate until the same grammar
 * rejects it at the same token. Token boundaries ignore semicolons in trivia.
 * Each additional statement is parsed at most once, never evaluated. */
function recoverSyntax(source: string, tokens: Token[], issues: Diagnostic[], primary: Diagnostic) {
  if (issues.length === 1) return [primary]
  const confirmed = [primary]
  const pending = issues.filter(d => d !== primary).sort((a,b) => a.span.start.offset - b.span.start.offset)
  let start = tokens[0].span.start, index = 0
  for (const token of tokens) {
    if (token.raw !== ';' && token.kind !== 'end') continue
    const end = token.span.start.offset, first = index
    while (index < pending.length && pending[index].span.start.offset <= end) index++
    if (index > first && (primary.span.start.offset < start.offset || primary.span.start.offset > end)) {
      try {
        new Parser(new Lexer(source.slice(start.offset, token.span.end.offset)).tokenize()).parse()
      } catch (error) {
        const { name, line, column } = error as { name: string; line: number; column: number }
        const match = pending.slice(first, index).find(({ stage, span }) =>
          (stage === 'lexer' ? name === 'LexerError' : name === 'ParserError') &&
          span.start.line === start.line + line - 1 && span.start.column === column + (line === 1 ? start.column - 1 : 0))
        if (match) confirmed.push(match)
      }
    }
    start = token.span.end
  }
  return confirmed.sort((a,b) => a.span.start.offset - b.span.start.offset)
}

export function diagnoseSource(source: string, error?: unknown, origin = 'main', checkDate = true): Diagnostic[] {
  const out = new Diagnostics(revisionOf(source))
  const syntax = new Diagnostics(out.revision)
  const tokens = lex(source, origin, syntax)
  const statements = parse(tokens, syntax)
  if (error) {
    if (syntax.items.length && error instanceof Error && ['LexerError', 'ParserError'].includes(error.name)) {
      const { line, column } = error as Error & { line?: number; column?: number }
      const stage = error.name === 'LexerError' ? 'lexer' : 'parser'
      const match = syntax.items.find(d => d.stage === stage && d.span.start.line === line && d.span.start.column === column)
      if (match) return recoverSyntax(source, tokens, syntax.items, match)
    }
    if (error instanceof Error && /参数/.test(error.message) && !('line' in error)) {
      const name = /参数\s+([\p{L}_][\p{L}_0-9]*)/u.exec(error.message)?.[1]
      const target = tokens.find(t => t.kind === 'name' && t.raw.toUpperCase() === name?.toUpperCase())
      out.report('TYPE002', target?.span ?? tokens[0].span, readableCause(error.message), '请在“说明与参数”里检查范围和试算值。', { stage: 'parameters' })
      return out.items
    }
    failureInfo(error, tokens, out)
    return out.items
  }
  if (syntax.items.length) {
    const issue = syntax.items[0]
    out.report('COMPAT010', issue.span, '这个写法可以运行。', issue.fix, { severity: 'info', stage: 'parser' })
    return out.items
  }
  for (const { name, at, expression } of statements) {
    if (name && isField(name)) out.report('BIND009', at, `${name} 与内置字段同名。`, '建议换个名称，避免读到内置值。', { severity: 'info' })
    const stack = [expression]
    while (stack.length) {
      const expr = stack.pop()!
      if (checkDate && expr.kind === 'binary' && ['=', '==', '<>', '!=', '>', '<', '>=', '<='].includes(expr.operator)) {
        for (const [i, side] of expr.args.entries()) {
          const other = expr.args[1 - i]
          if ((side.kind === 'name' || side.kind === 'call') && side.name === 'DATE' &&
              other.kind === 'number' && !validDate(other.value)) {
            out.report('DATE004', other.span, '比较日期时请使用有效的八位年月日。', '例如 2024 年 12 月 13 日写作 20241213。',
              { stage: 'units', severity: 'warning', related: [side.span] })
          }
        }
      }
      if (expr.kind === 'call') {
        const count = fixedArity(expr.name)
        if (count !== undefined && count !== expr.args.length) {
          out.report('TYPE002', expr.span, `${expr.name} 需要 ${count} 个参数，目前写了 ${expr.args.length} 个。`,
            '请核对括号内的参数和逗号。', { severity: 'warning' })
        }
      }
      if (expr.kind === 'call' && FUTURE_FUNCTIONS.includes(expr.name)) {
        out.report('LOOK006', expr.span, `${expr.name} 是未来函数，确认前可能重绘；允许使用。`, '请核对后续行情中的信号。', { severity: 'warning' })
      }
      if ('args' in expr && expr.args) stack.push(...expr.args)
    }
  }
  return out.items
}

export interface EngineRun {
  path: 'native' | 'legacy'
  fallbackReason?: string
  version: string
  executedNodes: number
  diagnostics: Diagnostic[]
}

/** A single run collects per-source diagnostics. Repeated higher-period prefixes dedupe by
 * source and range, not by line alone. UnsupportedCallDiagnostic stays byte-compatible. */
export class RunDiagnostics {
  readonly report: EngineRun
  readonly out: Diagnostics
  constructor(source: string, enabled: boolean) {
    this.out = new Diagnostics(revisionOf(source))
    this.report = { path: enabled ? 'native' : 'legacy', version: IR_VERSION, executedNodes: 0,
      diagnostics: this.out.items, ...(!enabled ? { fallbackReason: 'disabled' } : {}) }
  }
  append(items: Diagnostic[]) {
    for (const { code, span, message, fix, ...details } of items) this.out.report(code, span, message, fix, details)
  }
  fallback(reason: string, span: Span, fix: string, source: string) {
    this.report.path = 'legacy'
    this.report.fallbackReason = reason
    this.out.report('COMPAT010', span, '已保留原写法的计算结果。', fix,
      { stage: 'parser', severity: 'info', evidence: reason, revision: revisionOf(source) })
  }
  collect(source: string, origin: string, context: ExecutionContext, ir?: ExecutableIR,
    frame?: NativeEvaluator, error?: unknown) {
    const calls = context.getUnsupportedCalls()
    this.report.executedNodes += frame?.executedNodes ?? 0
    if (!calls.length && !error && !frame?.numeric.size) return
    const out = new Diagnostics(revisionOf(source))
    const tokens = lex(source, origin, new Diagnostics(out.revision))
    const failed = new Map<string, Span>()
    for (const item of calls) {
      const downstream = item.kind === 'downstream'
      const at = tokenAt(tokens, item.line, item.column)
      const statement = ir?.statements.find(s => s.span.start.offset <= at.start.offset && s.span.end.offset > at.start.offset)
      const outcome = context.callOutcomes.get(item)
      const anchor = outcome?.location ? tokenAt(tokens, outcome.location.line, outcome.location.column) : at
      // A thrown node belongs to the runtime error, not to other missing operands.
      const node = statement && ((item.kind === 'runtime' ? frame?.failures.get(statement) : undefined) ?? ir?.nodes.find(n =>
        downstream ? n.span.start.offset >= at.start.offset && n.span.end.offset <= statement.span.end.offset &&
          (n.data.name === item.name || n.data.field === item.name) : n.span.start.offset === at.start.offset)
        ?? ir?.nodes[statement.nodeId - 1])
      const operand = outcome?.operand
      const span = node?.span ?? (operand ? tokenAt(tokens, operand.line, operand.column) : at)
      const related = item.upstreamLine ? failed.get(item.upstreamLine + ':' + item.name.toUpperCase()) : undefined
      const retained = outcome?.hasValue === true
      const cause = { kind: item.kind ?? 'unsupported', upstreamLine: item.upstreamLine }
      out.report(downstream ? 'DEP104' : 'DATA101', span, retained ? `${item.name} 本次没有可用数据。` : readableCause(item.reason),
        retained ? '该语句仍有有效结果。' : downstream ? `请先修正第 ${item.upstreamLine ?? '?'} 行。` : item.kind === 'runtime' ? '请检查名称是否已定义、所需数据是否可用。' : '请检查所需数据，或注释掉这一行。',
        { stage: 'execution', severity: retained ? 'info' : 'warning', statement: anchor, evidence: item.name, cause,
          nodeId: node?.id ?? null, related: related ? [related] : [] })
      for (const other of outcome?.others ?? []) {
        const target = tokenAt(tokens, other.line, other.column)
        const load = ir?.nodes.find(n => n.op === 'load' && n.span.start.offset === target.start.offset)
        out.report('DATA101', target, other.reason, '请检查名称是否已定义。',
          { stage: 'execution', severity: 'warning', statement: anchor, evidence: item.name, cause, nodeId: load?.id ?? null })
      }
      if (item.line) failed.set(item.line + ':' + (statement?.name ?? source.slice(at.start.offset, at.end.offset)).toUpperCase(), span)
    }
    for (const [node, code] of frame?.numeric ?? []) {
      const zero = code === 'NUM102'
      out.report(code, node.span, zero ? '计算时除数为零。' : '计算结果超出数值范围。',
        zero ? '请检查除数是否可能为零。' : '请检查输入值和计算范围。',
        { severity: 'warning', stage: 'execution', nodeId: node.id })
    }
    if (error && !this.out.items.some(d => d.severity === 'error')) failureInfo(error, tokens, out, frame?.failingNode)
    this.append(out.items)
  }
}

/** Storage trims and normalizes newlines. API ranges belong to the submitted draft, not
 * that storage string. Only translate main; an auxiliary source has its own coordinates. */
export function draftDiagnostics(items: Diagnostic[], raw?: string): Diagnostic[] {
  if (!raw || !items.length) return items
  const leading = raw.slice(0, raw.length - raw.trimStart().length)
  const starts = [0]
  for (const match of raw.matchAll(/\r\n?|\n/g)) starts.push(match.index + match[0].length)
  const shift = leading.split(/\r\n?|\n/).length - 1
  const indent = leading.length - starts[shift]
  const position = (p: Span['start']) => {
    const line = p.line + shift, column = p.column + (p.line === 1 ? indent : 0)
    return { line, column, offset: starts[line - 1] + column - 1 }
  }
  const adjust = (s: Span) => s.source !== 'main' ? s : { source: s.source, start: position(s.start), end: position(s.end) }
  const revision = revisionOf(raw)
  return items.map(d => {
    if (d.span.source !== 'main') return d
    const result = { ...d, revision, span: adjust(d.span), related: d.related.map(adjust) }
    if (d.statement) result.statement = adjust(d.statement)
    // The old unsupported payload still uses normalized line numbers. Only remap
    // our own upstream labels, never digits inside a user name or an error cause.
    if (shift && d.code === 'DEP104') {
      const shiftLine = (_: string, prefix: string, n: string) => `${prefix}${Number(n) + shift} 行`
      result.message = d.message.replace(/^(受第 )(\d+) 行/, shiftLine)
      result.fix = d.fix.replace(/^(请先修正第 )(\d+) 行/, shiftLine)
    }
    return result
  })
}
