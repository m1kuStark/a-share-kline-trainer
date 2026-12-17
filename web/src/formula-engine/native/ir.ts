import type { Axis, Span } from './model'
import type { ValueType } from './units'

export const IR_VERSION = 'native-ir/1'
export type Operation = 'literal' | 'load' | 'parameter' | 'readColumn' | 'readCurrent' | 'readIdentity' | 'resample'
  | 'reference' | 'indicator' | 'convert' | 'decode' | 'unary' | 'binary' | 'window' | 'offset' | 'select'
  | 'recurrence' | 'backfill' | 'draw' | 'format' | 'math'
export interface Node {
  id: number
  version: string
  op: Operation
  inputs: number[]
  data: Record<string, string | number | boolean>
  type: ValueType
  constant: boolean
  causality: 'past-present' | 'future'
  precision: 'float64'
  nullPolicy: 'propagate' | 'warmup-NaN' | 'selected-branch' | 'NaN'
  span: Span
  origins: Span[]
}
export interface Output { name: string; nodeId: number; span: Span; styles: string[] }
export interface IR {
  version: string
  axis: Axis | null
  adjustment: string | null
  nodes: Node[]
  outputs: Output[]
}
export interface Binding {
  kind: 'parameter' | 'local' | 'output' | 'field' | 'builtin' | 'formula'
  name: string
  span: Span
  nodeId: number
}

/** Intern only within this analysis. Children already have ids; a stateful kernel never reads its own node. */
export class Graph {
  readonly nodes: Node[] = []
  private readonly byKey = new Map<string, Node>()
  private readonly positions = new Set<string>()

  locate(node: Node, span: Span): Node {
    const key = `${node.id}:${span.source}:${span.start.offset}:${span.end.offset}`
    if (!this.positions.has(key)) {
      this.positions.add(key)
      node.origins.push(span)
    }
    return node
  }

  add(op: Operation, span: Span, type: ValueType, children: Node[], data: Node['data'], future = false, unique = false): Node {
    const inputs = children.map(n => n.id)
    const causality = future || children.some(n => n.causality === 'future') ? 'future' : 'past-present'
    const key = JSON.stringify([op, inputs, type, data, causality])
    const known = !unique && this.byKey.get(key)
    if (known) return this.locate(known, span)
    const node: Node = {
      id: this.nodes.length + 1, version: IR_VERSION, op, inputs, data, type, span, origins: [],
      constant: type.shape === 'scalar', causality, precision: 'float64',
      nullPolicy: type.dimension === 'null' ? 'NaN' : op === 'select' ? 'selected-branch'
        : ['window', 'recurrence', 'offset'].includes(op) ? 'warmup-NaN' : 'propagate',
    }
    this.nodes.push(node)
    // Two identical drawing statements still request two events.
    if (!unique && op !== 'draw') this.byKey.set(key, node)
    return this.locate(node, span)
  }
}
