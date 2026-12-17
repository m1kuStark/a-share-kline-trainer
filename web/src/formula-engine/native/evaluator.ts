import type { ExecutionContext } from '../interpreter/Context'
import { fixedPointwise, FormulaKernels, type EvaluatedValue } from '../interpreter/Interpreter'
import type { BinaryOperator, UnaryOperator } from '../parser/ast/nodes'
import type { DrawingEvent } from '../types/FormulaResult'
import type { ExecutableIR, Instruction } from './compile'
import { IR_VERSION, type Node } from './ir'
import type { Axis } from './model'

/** One frame per axis/prefix. No AST, source lookup, dynamic code or cross-run buffers. */
export class NativeEvaluator extends FormulaKernels<number> {
  executedNodes = 0
  readonly failures = new Map<Instruction, Node>()
  readonly numeric = new Map<Node, 'NUM102' | 'NUM103'>()
  private readonly instructions: Array<() => EvaluatedValue>
  private current!: Instruction
  private shared = new Map<number, EvaluatedValue>()
  private overflow = new Set<number>()
  private reported = new WeakSet<object>()

  get failingNode() {
    return this.current && (this.failures.get(this.current) ?? this.ir.nodes[this.current.nodeId - 1])
  }

  constructor(context: ExecutionContext, private ir: ExecutableIR) {
    super(context)
    if (ir.version !== IR_VERSION) throw new Error('无法识别公式版本')
    this.instructions = ir.nodes.map(node => this.instruction(node))
  }

  execute() {
    this.runStatements(this.ir.statements.map(statement => {
      const { name, kind, nodeId, style, references } = statement
      const root = this.ir.nodes[nodeId - 1]
      return {
        name: name ?? null, output: kind === 'output', location: statement.span.start,
        label: name ?? (root.op === 'load' ? '语句' : String(root.data.name ?? '语句')),
        references: () => references,
        directNames: () => this.directNames(nodeId),
        execute: () => {
          this.current = statement
          if (kind === 'local') return this.assign({ name: name!, value: nodeId, style })
          if (kind === 'output') return this.output({ name: name!, value: nodeId, style })
          const value = this.evaluateOperand(nodeId)
          if (Array.isArray(value) && !this.isNumberArray(value)) {
            const events = value as DrawingEvent[]
            if (style) this.applyStatementStyle(events, style)
            this.context.addDrawings(events)
          }
        },
      }
    }))
  }

  private *directNames(root: number) {
    const stack = [root]
    while (stack.length) {
      const node = this.ir.nodes[stack.pop()! - 1]
      if (node.op === 'load') yield { name: String(node.data.name), location: node.span.start }
      if (node.op === 'binary' || node.op === 'unary') stack.push(...node.inputs.slice().reverse())
    }
  }

  protected evaluateOperand(id: number): EvaluatedValue {
    const cached = this.shared.get(id)
    if (cached !== undefined) return cached
    this.executedNodes++
    const node = this.ir.nodes[id - 1]
    try {
      const value = this.instructions[id - 1]()
      if (Array.isArray(value) && (this.reported.has(value) || value.some(v => v === Infinity || v === -Infinity))) {
        if (!this.numeric.has(node) && !this.reported.has(value) && !node.inputs.some(input => this.overflow.has(input))) {
          this.numeric.set(node, 'NUM103')
        }
        this.reported.add(value)
        this.overflow.add(id)
      }
      if (node.origins.length > 1) this.shared.set(id, value)
      return value
    } catch (error) {
      if (!this.failures.has(this.current)) this.failures.set(this.current, node)
      throw error
    }
  }

  private instruction(node: Node): () => EvaluatedValue {
    const { op, inputs, data, span } = node
    const location = span.start
    const name = String(data.name ?? data.field)
    switch (op) {
      case 'parameter': return () => new Array<number>(this.context.getDataLength()).fill(this.context.getParameter(name)!)
      case 'literal': return node.type.unit === 'text' ? () => String(data.value)
        : () => new Array<number>(this.context.getDataLength()).fill(Number(data.value))
      case 'load':
      case 'readColumn': return () => this.readName({ name, location })
      case 'reference': return () => this.reference({ indicator: String(data.indicator), line: String(data.line),
        period: data.period ? data.period as Axis : null, arguments: data.called ? inputs : undefined })
      case 'binary': return () => {
        const left = this.expectNumberArray(this.evaluateOperand(inputs[0]), 'binary left operand')
        const right = this.expectNumberArray(this.evaluateOperand(inputs[1]), 'binary right operand')
        const result = new Array<number>(Math.min(left.length, right.length))
        for (let i = 0; i < result.length; i++) {
          result[i] = this.evaluateBinaryOperation(left[i], data.operator as BinaryOperator, right[i])
          if (data.operator === '/' && right[i] === 0 && Number.isFinite(left[i])) this.numeric.set(node, 'NUM102')
        }
        return result
      }
      case 'unary': return () => this.expectNumberArray(this.evaluateOperand(inputs[0]), 'unary operand')
        .map(x => this.evaluateUnaryOperation(data.operator as UnaryOperator, x))
      case 'decode': return () => this.evaluateOperand(inputs[0])
      case 'convert': return () => this.expectNumberArray(this.evaluateOperand(inputs[0]), '数量')
        .map(x => data.to === 'lot' ? x / Number(data.sharesPerLot) : x * Number(data.sharesPerLot))
      case 'readCurrent':
        if (data.source === 'crossSymbol') return () => this.crossSymbol({ location, symbol: String(data.symbol),
          market: data.market ? String(data.market) : undefined, field: String(data.field) })
        return () => this.visitFunctionCall({ name, arguments: inputs, location })
      case 'math': case 'window': case 'offset': case 'recurrence': case 'draw': case 'select': case 'backfill': case 'format':
      case 'readIdentity': case 'indicator': return () => this.visitFunctionCall({ name, arguments: inputs, location })
      case 'resample': throw new Error('跨周期计算需要先指定引用的指标线')
    }
  }

  /** Structural scalar binding is independent of the observed bar count, even for empty series. */
  protected scalarOperand(id: number, pointwise = false): number | undefined {
    const { op, data, type, inputs } = this.ir.nodes[id - 1]
    if (op === 'parameter') return this.context.getParameter(String(data.name))
    // DRAWNULL is a per-bar placeholder, never a fixed argument, even in IF.
    if (op === 'literal') return type.unit === 'text' || type.unit === 'NaN' ? undefined : Number(data.value)
    const name = String(data.name ?? data.field)
    if (op === 'load' || op === 'readColumn') {
      if (this.priorityFieldReader(name)) return
      return (pointwise ? this.pointwiseLocals : this.constantLocals).get(name)
    }
    const kernel = pointwise ? fixedPointwise.get(name.toUpperCase()) : undefined
    if (op !== 'binary' && op !== 'unary' && (!kernel || kernel.length !== inputs.length)) return
    const values = inputs.map(child => this.scalarOperand(child, pointwise))
    if (!values.every((n): n is number => n !== undefined)) return
    if (op === 'binary') return this.evaluateBinaryOperation(values[0], data.operator as BinaryOperator, values[1])
    if (op === 'unary') return this.evaluateUnaryOperation(data.operator as UnaryOperator, values[0])
    return kernel!(...values.map(n => [n]))[0]
  }
}
