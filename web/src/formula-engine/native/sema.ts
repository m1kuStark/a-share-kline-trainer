import type { FormulaParameterDefinition } from '../parameters'
import { Graph, IR_VERSION, type Binding, type IR, type Node, type Output } from './ir'
import { lex } from './lexer'
import { Diagnostics, type Axis, type Expression, type NativeConfig, type Span, type Statement, type Target } from './model'
import { isOperation, Operations } from './operations'
import { parse } from './parser'
import { isDataCall, isField, Reads } from './reads'

interface Scope {
  axis: Axis | null
  names: Map<string, Binding | undefined>
  outputs: Output[]
}
const aliases = new Set(['DIF', 'DEA', 'MACD'])
function axisName(name?: string): name is Axis {
  return name === 'DAY' || name === 'WEEK' || name === 'MONTH'
}

/** One compile session; no cross-source, cross-axis or cross-permission cache. */
export class Analyzer {
  readonly graph = new Graph()
  readonly bindings: Binding[] = []
  readonly symbols: Binding[] = []
  private ops: Operations
  private reads: Reads
  private readonly targets = new Map<string, Target>()
  private readonly stack: string[] = []
  private readonly helpers = new Map<string, Output[]>()

  constructor(private config: NativeConfig, private diagnostics: Diagnostics) {
    this.ops = new Operations(this.graph, diagnostics, config)
    this.reads = new Reads(this.ops)
  }
  private missing(field: string, span: Span) {
    return this.diagnostics.report('CFG008', span, `请显式指定 ${field}`, `补充 ${field} 后再分析。`, { evidence: field })
  }
  private bindingError(span: Span, message: string, related: Span[] = []) {
    return this.diagnostics.report('BIND009', span, message, '请核对名称、声明顺序和引用版本。', { related })
  }
  run(ast: Statement[], at: Span): IR {
    const { parameters, axis, adjustment, targets } = this.config
    if (!axisName(axis)) this.missing('axis', at)
    if (!adjustment?.trim()) this.missing('adjustment', at)
    if (!Array.isArray(parameters)) this.missing('parameters', at)
    for (const [name, target] of Object.entries(targets ?? {})) {
      const key = name.toUpperCase()
      if (this.targets.has(key)) this.bindingError(at, `引用目标 ${key} 有歧义`)
      else this.targets.set(key, target)
    }
    const selected = axisName(axis) ? axis : null
    const outputs = this.program(ast, selected, at, parameters, undefined, this.config.parameterOverrides)
    return { version: IR_VERSION, axis: selected, adjustment: adjustment?.trim() || null, nodes: this.graph.nodes, outputs }
  }
  private declare(scope: Scope, kind: Binding['kind'], name: string, span: Span, node: Node) {
    const symbol = { kind, name, span, nodeId: node.id }
    scope.names.set(name, symbol)
    this.symbols.push(symbol)
  }
  private program(ast: Statement[], axis: Axis | null, start: Span, parameters?: readonly FormulaParameterDefinition[],
    args?: Node[], overrides?: Readonly<Record<string, number>>): Output[] {
    const scope: Scope = { axis, names: new Map(), outputs: [] }
    const supplied = new Map(Object.entries(overrides ?? {}).map(([key, value]) => [key.toUpperCase(), value]))
    if (Array.isArray(parameters)) parameters.forEach((param: FormulaParameterDefinition, index) => {
      const name = param?.name?.toUpperCase()
      if (!name || !/^[\p{L}_][\p{L}_0-9]*$/u.test(name) || scope.names.has(name)
          || isDataCall(name) || aliases.has(name) || isOperation(name) || this.targets.has(name)) {
        return this.bindingError(start, `参数名称无效或重名：${name}`)
      }
      const { min, max, defaultValue } = param
      const value = args ? this.ops.fixed(args[index]) : supplied.has(name) ? supplied.get(name) : defaultValue
      supplied.delete(name)
      if (![min, max, defaultValue, value].every(Number.isFinite) || value === undefined || min > defaultValue || defaultValue > max || value < min || value > max) {
        return this.ops.error(start, `参数 ${name} 缺少有效定义或取值越界`)
      }
      const node = args?.[index] ?? this.graph.add('parameter', start, this.ops.type('number', null, false), [],
        { name, value, min, max, scope: start.source })
      this.declare(scope, 'parameter', name, start, node)
    })
    for (const name of supplied.keys()) this.bindingError(start, `未声明参数 ${name}`)
    for (const statement of ast) {
      const { name, at, kind, expression, styles, span } = statement
      let node = this.expression(scope, expression, 0)
      if (name && scope.names.has(name)) {
        const previous = scope.names.get(name)
        this.bindingError(at, `重复声明或遮蔽参数 ${name}`, previous ? [previous.span] : [])
        continue
      }
      if (name && (isField(name) || aliases.has(name))) {
        this.diagnostics.report('BIND009', at, `${name} 遮蔽同名内置值`, '可改用不同名称以免混淆。', { severity: 'info' })
      }
      if (node && name === 'DATE') node = this.ops.decode(node, 'YYYYMMDD', expression.span)
      if (node && kind === 'output' && ['text', 'event'].includes(node.type.unit)) {
        node = this.ops.error(expression.span, '数值输出不能使用文本或绘图事件')
      }
      if (!node) {
        if (name) scope.names.set(name, undefined) // Do not fall back to a hidden field or another target.
        continue
      }
      if (name && kind !== 'expression') this.declare(scope, kind, name, at, node)
      if (kind === 'output' || kind === 'expression' && node.op === 'draw') {
        scope.outputs.push({ name: name ?? '', nodeId: node.id, span, styles })
      }
    }
    return scope.outputs
  }

  private use(kind: Binding['kind'], name: string, span: Span, node?: Node) {
    if (!node) return
    this.bindings.push({ kind, name, span, nodeId: node.id })
    return this.graph.locate(node, span)
  }
  private expression(scope: Scope, expr: Expression, depth: number): Node | undefined {
    const { span } = expr, { graph, ops } = this
    if (depth > 128) return this.bindingError(span, '表达式深度超过上限')
    if (expr.kind === 'number' || expr.kind === 'string') {
      if (expr.kind === 'number' && !Number.isFinite(+expr.value)) return ops.error(span, '数值字面量溢出')
      return graph.add('literal', span, ops.type(expr.kind === 'number' ? 'number' : 'text', null, false), [], { value: expr.value })
    }
    if (expr.kind === 'crossSymbol') {
      return this.use('field', `${expr.symbol}$${expr.field}`, span, this.reads.cross(expr.symbol, expr.field, scope.axis, span))
    }
    const children = expr.args ?? []
    const args = children.map(arg => this.expression(scope, arg, depth + 1))
    if (!args.every((n): n is Node => !!n)) return
    const spans = children.map(arg => arg.span)
    if ('operator' in expr) return ops.operator(expr.operator, span, expr.at, args, spans)
    const { name, axis } = expr
    if (axis && (!axisName(axis) || scope.axis && scope.axis !== 'DAY' && scope.axis !== axis)) {
      return this.diagnostics.report('AXIS005', span, `不能从当前输入取得 #${axis}`, '请显式提供可聚合的日线或同周期数据。')
    }
    const selected = axisName(axis) && scope.axis ? axis : scope.axis
    if (expr.kind === 'reference') return this.reference(name, expr.line, expr.args ? args : undefined, selected, span)
    if (expr.kind === 'name' && scope.names.has(name)) {
      const symbol = scope.names.get(name)
      if (!symbol) return
      if (axis) return this.bindingError(span, '局部值不能重新指定周期')
      return this.use(symbol.kind, name, span, graph.nodes[symbol.nodeId - 1])
    }
    if (isDataCall(name)) return this.use('field', name, span, this.reads.field(name, args, selected, span))
    if (expr.kind === 'name' && aliases.has(name)) return this.reference('MACD', name, undefined, selected, span)
    if (expr.kind === 'name') return this.bindingError(span, `未声明名称 ${name}`)
    if (axis) return this.diagnostics.report('AXIS005', span, '不能直接给函数结果改轴', '在输入列或引用目标上明确指定周期。')
    return ops.call(name, span, args, spans, scope.axis)
  }

  private reference(name: string, line: string, args: Node[] | undefined, axis: Axis | null, span: Span): Node | undefined {
    const target = this.targets.get(name), key = `${name}.${line}`
    if (!target) return this.missing(`targets.${name}`, span)
    if (!target.revision?.trim()) return this.missing(`targets.${name}.revision`, span)
    if (!Array.isArray(target.parameters)) return this.missing(`targets.${name}.parameters`, span)
    if (args && (args.length !== target.parameters.length || args.some(n => this.ops.fixed(n) === undefined))) {
      return this.ops.error(span, `${key} 需要 ${target.parameters.length} 个固定数值参数`)
    }
    if (!axis) return
    const data = { target: key, revision: target.revision }
    if (target.kind === 'builtin') {
      if (!target.lines.includes(line)) return this.bindingError(span, `目标没有输出线 ${key}`)
      if (!args && !target.defaults) return this.missing(`targets.${name}.defaults`, span)
      const params = args ?? target.defaults!.map(value => this.graph.add('literal', span,
        this.ops.type('number', null, false), [], { value: String(value) }))
      if (params.length !== target.parameters.length || params.some(n => !Number.isSafeInteger(this.ops.fixed(n)) || this.ops.fixed(n)! <= 0)) {
        return this.ops.error(span, `${key} 需要固定正整数参数`)
      }
      const type = this.ops.type(name === 'MACD' ? 'yuan/share' : 'percent', axis)
      return this.use('builtin', key, span, this.graph.add('indicator', span, type, [...this.reads.input(axis, span), ...params], data))
    }
    if (!target.source?.trim()) return this.missing(`targets.${name}.source`, span)
    if (this.stack.includes(name)) return this.bindingError(span, `辅助公式循环引用 ${[...this.stack, name].join(' → ')}`)
    if (this.stack.length >= 8) return this.bindingError(span, '辅助公式深度超过 8 层')
    const cacheKey = JSON.stringify([name, axis, args?.map(n => n.id)])
    let lines = this.helpers.get(cacheKey)
    if (!lines) {
      this.stack.push(name)
      const tokens = lex(target.source, `${name}@${target.revision}`, this.diagnostics)
      lines = this.program(parse(tokens, this.diagnostics), axis, tokens[0].span, target.parameters, args)
      this.stack.pop()
      this.helpers.set(cacheKey, lines)
    }
    const found = lines.find(o => o.name === line)
    if (!found) return this.bindingError(span, `缺少有效输出线 ${key}`)
    const node = this.graph.nodes[found.nodeId - 1]
    if (node.type.axis && node.type.axis !== axis) {
      return this.diagnostics.report('AXIS005', span, '被引输出与指定周期不一致', '请核对辅助公式的输出轴。', { related: [found.span] })
    }
    return this.use('formula', key, span, this.graph.add('reference', span, this.ops.type(node.type.unit, axis), [node], data))
  }
}
