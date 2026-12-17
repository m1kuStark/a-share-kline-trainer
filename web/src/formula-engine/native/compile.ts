import { FUTURE_FUNCTIONS } from '../futureFunctions'
import * as ast from '../parser/ast/nodes'
import { Graph, IR_VERSION, type IR, type Node, type Operation } from './ir'
import { lex } from './lexer'
import { Diagnostics, type Axis, type Expression, type Span } from './model'
import { callOperation, isOperation, Operations } from './operations'
import { parse } from './parser'
import { isField, Reads } from './reads'
import { valueType, type Unit } from './units'

export interface Instruction {
  kind: 'local' | 'output' | 'expression'
  name?: string
  style?: ast.DrawingStyle
  nodeId: number
  span: Span
  references: string[]
}
export interface ExecutableIR extends IR { statements: Instruction[] }
export type Compilation = { ir: ExecutableIR } | { reason: string; span: Span; fix: string }

const operators = new Map([['=', '=='], ['<>', '!='], ['AND', '&&'], ['OR', '||']])
// AMO accepts missing amount (NaN); AMOUNT reports it. Do not merge their readers.
const pureFields = new Set(['OPEN', 'O', 'CLOSE', 'C', 'HIGH', 'H', 'LOW', 'L', 'VOL', 'VOLUME', 'V', 'DRAWNULL'])
const mismatch = Symbol('incompatible')

/** Link the P1 syntax tree to the already validated parameter/style contract. The strict
 * editor graph can be partial (e.g. missing data). Never run it. Emit a complete, ordered
 * graph with explicit loads instead of silently omitting an unresolved statement. */
export function compile(source: string, origin: string, contract: ast.Program, axis: Axis,
  parameters: ReadonlyMap<string, number>): Compilation {
  const errors = new Diagnostics(IR_VERSION)
  const tokens = lex(source, origin, errors)
  const statements = parse(tokens, errors)
  const syntax = errors.items[0]
  if (syntax) return { reason: syntax.code, span: syntax.span, fix: syntax.fix }
  const graph = new Graph()
  const ir: ExecutableIR = { version: IR_VERSION, axis, adjustment: null, nodes: graph.nodes, outputs: [], statements: [] }
  // Strict typing and common subexpressions use the same graph builder as P1. A call
  // requiring runtime binding (e.g. a local period) still gets a distinct instruction.
  const ops = new Operations(graph, new Diagnostics(IR_VERSION), { axis })
  const reads = new Reads(ops)
  const pure = new Set<number>()
  function reusable(node: Node) { pure.add(node.id); return node }
  let at = tokens[0].span
  let references: string[] = []

  // The compatibility parser is a guard, never an operand at execution time. In particular,
  // casing, escaped strings, precedence and quoted references must be lossless before dispatch.
  function bind(expr: Expression, old: ast.Expression, depth = 0): Node {
    const span = expr.innerSpan ?? expr.span
    at = span
    if (depth > 128 || !old) throw mismatch
    const child = (e: Expression, i: number, list: ast.Expression[]) => bind(e, list[i], depth + 1)
    function emit(op: Operation, inputs: Node[], data: Node['data'], unit: Unit = 'number', fixed = false) {
      // No interning for late-bound loads, providers or drawing events.
      return graph.add(op, span, valueType(unit, fixed ? null : axis, null), inputs, data,
        expr.kind === 'call' && FUTURE_FUNCTIONS.includes(expr.name), !fixed)
    }
    if (expr.kind === 'number' && ast.isNumberLiteral(old) && +expr.value === old.value)
      return reusable(graph.add('literal', span, ops.type('number', null, false), [], { value: expr.value }))
    if (expr.kind === 'string' && ast.isStringLiteral(old) && expr.value === old.value)
      return emit('literal', [], { value: expr.value }, 'text', true)
    if (expr.kind === 'name' && ast.isIdentifier(old) && old.name.toUpperCase() === expr.name && !expr.axis) {
      references.push(old.name)
      if (pureFields.has(expr.name)) return reusable(reads.field(expr.name, [], axis, span)!)
      if (parameters.has(expr.name)) return emit('parameter', [], { name: old.name }, 'number', true)
      return isField(expr.name) ? emit('readColumn', [], { field: old.name }) : emit('load', [], { name: old.name })
    }
    if (expr.kind === 'unary' && ast.isUnaryExpression(old) && expr.operator === old.operator)
      return emit('unary', [bind(expr.args[0], old.operand, depth + 1)], { operator: expr.operator })
    if (expr.kind === 'binary' && ast.isBinaryExpression(old) && (operators.get(expr.operator) ?? expr.operator) === old.operator)
      return emit('binary', [bind(expr.args[0], old.left, depth + 1), bind(expr.args[1], old.right, depth + 1)], { operator: old.operator })
    if (expr.kind === 'call' && ast.isFunctionCall(old) && old.name.toUpperCase() === expr.name &&
        expr.args.length === old.arguments.length && !expr.axis) {
      const op = callOperation(expr.name)
      const args = expr.args.map((e, i) => child(e, i, old.arguments))
      if (args.length && args.every(n => pure.has(n.id)) && isOperation(expr.name) &&
          !['draw', 'format'].includes(op) && !['TOLOTS','TOSHARES','LOTS','SHARES','DATEVALUE'].includes(expr.name)) {
        const typed = ops.call(expr.name, span, args, expr.args.map(arg => arg.span), axis)
        if (typed) return reusable(typed)
      }
      return emit(op, args, { name: old.name },
        op === 'draw' ? 'event' : op === 'format' ? 'text' : 'number')
    }
    if (expr.kind === 'crossSymbol' && ast.isCrossSymbolReference(old) && expr.symbol === ((old.market ?? '') + old.symbol).toUpperCase() &&
        expr.field === old.field.toUpperCase()) {
      return emit('readCurrent', [], { source: 'crossSymbol', symbol: old.symbol, field: old.field, market: old.market ?? '' })
    }
    if (expr.kind === 'reference' && ast.isPeriodReference(old) && expr.name === old.indicator.toUpperCase() &&
        expr.line === old.line.toUpperCase() && (expr.axis ?? null) === old.period && expr.args?.length === old.arguments?.length) {
      return emit('reference', expr.args?.map((e, i) => child(e, i, old.arguments!)) ?? [],
        { indicator: old.indicator, line: old.line, period: old.period ?? '', called: !!old.arguments })
    }
    throw mismatch
  }
  try {
    if (statements.length !== contract.body.length) throw mismatch
    statements.forEach(({ kind, expression, name, span, styles }, i) => {
      at = span
      const old = contract.body[i] as ast.VariableDeclaration | ast.OutputDeclaration | ast.ExpressionStatement
      const declaration = old.type !== ast.NodeType.ExpressionStatement
      const actual = declaration ? old.name : undefined
      if (actual?.toUpperCase() !== name || kind !== (!declaration ? 'expression' : ast.isOutputDeclaration(old) ? 'output' : 'local')) throw mismatch
      references = []
      const node = bind(expression, declaration ? old.value : old.expression)
      ir.statements.push({ kind, name: actual, style: old.style, nodeId: node.id, span, references: references.reverse() })
      if (kind === 'output' || node.op === 'draw') ir.outputs.push({ name: actual ?? '', nodeId: node.id, span, styles })
    })
    return { ir }
  } catch (error) {
    if (error !== mismatch) throw error
    return { reason: 'BIND009', span: at, fix: '请检查名称、引号和括号，复杂表达式可以拆成多行。' }
  }
}
