import type { Graph, Node, Operation } from './ir'
import type { Axis, Diagnostics, NativeConfig, Span } from './model'
import { combine, numeric, validDate, valueType, type Unit } from './units'

const comparisons = new Set(['=', '==', '<>', '!=', '<', '<=', '>', '>='])
const logical = new Set(['AND', 'OR', '&&', '||'])
const windows = new Set(['MA', 'SUM', 'HHV', 'LLV', 'WMA', 'STD', 'STDP', 'MEDIAN', 'COUNT', 'EVERY', 'EXIST'])
const recurrences = new Set(['EMA', 'SMA', 'DMA', 'SAR'])
const offsets = new Set(['REF', 'REFV', 'REFX', 'REFXV'])
const future = new Set(['REFX', 'REFXV', 'BACKSET', 'FILTER', 'FILTERX'])
const drawingArgs = new Map([['DRAWTEXT', 3], ['DRAWNUMBER', 3], ['DRAWICON', 3], ['STICKLINE', 5],
  ['DRAWTEXT_FIX', 5], ['DRAWNUMBER_FIX', 5], ['DRAWKLINE', 4], ['DRAWBAND', 4], ['DRAWLINE', 5], ['POLYLINE', 2]])

const simple = new Set(['TOLOTS', 'TOSHARES', 'LOTS', 'SHARES', 'DATEVALUE', 'IF', 'IFF', 'IFN', 'CROSS', 'MAX', 'MIN',
  'ABS', 'ROUND', 'FLOOR', 'CEILING', 'STRCAT', 'VARCAT', 'CON2STR', 'VAR2STR'])
export function isOperation(name: string) {
  return simple.has(name) || windows.has(name) || recurrences.has(name) || offsets.has(name) || future.has(name) || drawingArgs.has(name)
}

/** Only unambiguous, fixed arities. Overloaded calls stay with the runtime kernel. */
export function fixedArity(name: string) {
  if (name === 'SMA' || name === 'DRAWNUMBER') return undefined
  if (drawingArgs.has(name)) return drawingArgs.get(name)
  if (['IF', 'IFF', 'IFN', 'SAR'].includes(name)) return 3
  if (['ABS', 'ROUND', 'FLOOR', 'CEILING', 'FINANCE', 'INBLOCK', 'CODELIKE', 'NAMELIKE'].includes(name)) return 1
  if (windows.has(name) || recurrences.has(name) || offsets.has(name) || future.has(name) ||
      ['CROSS', 'MAX', 'MIN', 'STRCAT', 'VARCAT', 'CON2STR', 'VAR2STR'].includes(name)) return 2
}

/** Runtime classification also covers calls not yet dimensioned by the strict editor checks. */
export function callOperation(name: string): Operation {
  if (drawingArgs.has(name)) return 'draw'
  if (recurrences.has(name)) return 'recurrence'
  if (offsets.has(name)) return 'offset'
  if (name === 'BACKSET') return 'backfill'
  if (windows.has(name) || future.has(name) || name === 'CROSS') return 'window'
  if (['IF', 'IFF', 'IFN'].includes(name)) return 'select'
  if (['STRCAT', 'VARCAT', 'CON2STR', 'VAR2STR'].includes(name)) return 'format'
  if (['FINANCE', 'INBLOCK', 'NAMELIKE', 'CODELIKE'].includes(name)) return 'readCurrent'
  return 'math'
}

/** Static facts only. No series, provider or user code is evaluated here. */
export class Operations {
  private readonly numbers = new Map<number, number>()
  constructor(readonly graph: Graph, readonly diagnostics: Diagnostics, readonly config: NativeConfig) {}

  type(unit: Unit, axis: Axis | null, nullable = true) {
    return valueType(unit, axis, this.config.adjustment?.trim() || null, nullable)
  }
  error(span: Span, message: string) {
    return this.diagnostics.report('TYPE002', span, message, '检查参数的个数、类型和取值范围。')
  }
  /** Restricted constant folding for parameter/window checks, not runtime values. */
  fixed(node: Node): number | undefined {
    if (!node.constant || !numeric(node)) return undefined
    if (node.op === 'literal' || node.op === 'parameter') return Number(node.data.value)
    return this.numbers.get(node.id)
  }
  coherent(args: Node[], at: Span, related: Span[]) {
    const axes = new Set(args.map(n => n.type.axis).filter(Boolean))
    if (axes.size < 2) return true
    this.diagnostics.report('AXIS005', at, `表达式混用 ${[...axes].join(' / ')} 轴`, '请在同一轴上计算。', { related })
    return false
  }
  decode(node: Node, unit: 'YYYYMMDD' | 'period' | 'board', at: Span): Node | undefined {
    if (node.type.unit === unit || node.type.unit === 'NaN') return node
    const raw = node.op === 'literal' && node.type.unit === 'number' ? String(node.data.value) : ''
    if (unit === 'YYYYMMDD' && !validDate(raw)) {
      return this.diagnostics.report('DATE004', at, '日期需要合法的八位日历码', '请使用 YYYYMMDD，例如 20241213，并核对年月日。',
        { stage: 'units', nodeId: node.id, related: [node.span] })
    }
    if (unit === 'period' && !/^10[123]$/.test(raw)) return this.error(at, '周期码必须为 101、102 或 103')
    if (unit === 'board' && !/^[1-4]$/.test(raw)) return this.error(at, '品种编号必须为 1 至 4')
    return this.graph.add('decode', at, this.type(unit, null, false), [node], { encoding: unit })
  }
  private pair(operator: string, at: Span, spans: Span[], pair: Node[]) {
    for (const index of [0, 1]) {
      const unit = pair[1 - index].type.unit
      if (unit !== 'YYYYMMDD' && unit !== 'period' && unit !== 'board') continue
      const decoded = this.decode(pair[index], unit, spans[index])
      if (!decoded) return
      pair[index] = decoded
    }
    return combine(this.diagnostics, at, spans, operator, pair[0], pair[1])
  }
  operator(operator: string, span: Span, at: Span, args: Node[], spans: Span[]): Node | undefined {
    if (!this.coherent(args, at, spans)) return
    const [a, b] = args
    const axis = a.type.axis ?? b?.type.axis ?? null
    if (!b) {
      if (operator === '!' ? a.type.unit !== 'bool' : !numeric(a)) return this.error(at, '一元运算的操作数类型不符')
      const node = this.graph.add('unary', span, a.type, args, { operator })
      const x = this.fixed(a)
      if (x !== undefined) this.numbers.set(node.id, operator === '-' ? -x : x)
      return node
    }
    let unit: Unit | undefined
    if (logical.has(operator)) {
      if (args.some(n => n.type.unit !== 'bool')) return this.error(at, '逻辑运算要求布尔值')
      unit = 'bool'
    } else {
      const comparison = comparisons.has(operator)
      if (!comparison && !args.every(numeric)) return this.error(at, '算术运算要求数值')
      unit = this.pair(operator, at, spans, args)
      if (!unit) return
      if (comparison) unit = 'bool'
    }
    const node = this.graph.add('binary', span, this.type(unit, axis, a.type.nullable || b.type.nullable || ['/', '%'].includes(operator)), args, { operator })
    const x = this.fixed(a), y = this.fixed(b)
    if (x !== undefined && y !== undefined && numeric(node)) {
      const result = operator === '+' ? x + y : operator === '-' ? x - y : operator === '*' ? x * y : operator === '/' ? x / y : x % y
      if (Number.isFinite(result)) this.numbers.set(node.id, result)
    }
    return node
  }

  private convert(name: string, span: Span, input: Node) {
    const unit = name.endsWith('LOTS') ? 'lot' : 'share'
    const type = this.type(unit, input.type.axis, input.type.nullable)
    if (name === 'LOTS' || name === 'SHARES') {
      if (input.type.unit !== 'number' || !input.constant) return this.error(span, `${name} 只接受固定数量；换算请用 TOLOTS / TOSHARES`)
      return this.graph.add('decode', span, type, [input], { encoding: unit })
    }
    const { sharesPerLot } = this.config
    if (input.type.unit !== (unit === 'lot' ? 'share' : 'lot') || !sharesPerLot || !Number.isSafeInteger(sharesPerLot) || sharesPerLot < 1) {
      return this.diagnostics.report('UNIT003', span, '换算需要相反单位的输入和已绑定的每手股数', '请核对原始单位并绑定 sharesPerLot 正整数。',
        { stage: 'units', related: [input.span] })
    }
    return this.graph.add('convert', span, type, [input], { from: input.type.unit, to: unit, sharesPerLot })
  }

  call(name: string, span: Span, args: Node[], spans: Span[], current: Axis | null): Node | undefined {
    if (!this.coherent(args, span, spans)) return
    const [a, b, c] = args, axis = args.find(n => n.type.axis)?.type.axis ?? null
    const invalid = (message: string) => this.error(span, `${name}：${message}`)
    const count = (n: number) => invalid(`需要 ${n} 个参数`)
    const emit = (op: Operation, unit: Unit, on = axis, children = args) => {
      const state: Node['data'] = op === 'recurrence' ? { name, state: 'per-series' } : { name }
      const node = this.graph.add(op, span, this.type(unit, on), children, state, future.has(name))
      if (future.has(name)) this.diagnostics.report('LOOK006', span, `${name} 可能修订过去`, '请核对观察窗口。', { nodeId: node.id, severity: 'warning' })
      return node
    }
    if (['TOLOTS', 'TOSHARES', 'LOTS', 'SHARES', 'DATEVALUE'].includes(name)) {
      if (args.length !== 1) return count(1)
      return name === 'DATEVALUE' ? this.decode(a, 'YYYYMMDD', spans[0]) : this.convert(name, span, a)
    }
    if (['IF', 'IFF', 'IFN'].includes(name)) {
      if (args.length !== 3) return count(3)
      if (a.type.unit !== 'bool') return invalid('条件须为布尔值')
      const branches = [b, c], unit = this.pair(name, span, spans.slice(1), branches)
      return unit && emit('select', unit, axis, [a, ...branches])
    }
    if (['CROSS', 'MAX', 'MIN'].includes(name)) {
      if (args.length !== 2) return count(2)
      if (!args.every(numeric)) return invalid('需要数值')
      const unit = this.pair(name, span, spans, args)
      return unit && (name === 'CROSS' ? emit('window', 'bool', axis ?? current) : emit('math', unit))
    }
    if (windows.has(name) || offsets.has(name) || recurrences.has(name) || future.has(name)) {
      const size = name === 'SMA' || name === 'SAR' ? 3 : 2
      if (args.length !== size) return count(size)
      const condition = ['COUNT', 'EVERY', 'EXIST', 'BACKSET', 'FILTER', 'FILTERX'].includes(name)
      if (condition ? a.type.unit !== 'bool' : !offsets.has(name) && !numeric(a)) return invalid(condition ? '条件须为布尔值' : '需要数值列')
      const offset = offsets.has(name), length = this.fixed(name === 'SAR' ? a : b)
      if (name !== 'DMA' && (!Number.isSafeInteger(length) || length! < (offset ? 0 : 1))) {
        return invalid(offset ? '历史偏移须为非负整数' : '窗口长度须为固定正整数')
      }
      if (name === 'DMA' && !numeric(b)) return invalid('权重需要数值')
      if (size === 3 && !args.slice(1).every(n => (this.fixed(n) ?? 0) > 0)) return invalid('需要固定正参数')
      const op = offset ? 'offset' : recurrences.has(name) ? 'recurrence' : name === 'BACKSET' ? 'backfill' : 'window'
      return emit(op, name === 'SAR' ? 'yuan/share' : name === 'COUNT' ? 'bars' : a.type.unit, axis ?? current)
    }
    if (['ABS', 'ROUND', 'FLOOR', 'CEILING'].includes(name)) {
      if (args.length !== 1 || !numeric(a)) return invalid('需要一个数值')
      return emit('math', a.type.unit)
    }
    if (['STRCAT', 'VARCAT', 'CON2STR', 'VAR2STR'].includes(name)) {
      if (args.length !== 2 || (name.endsWith('CAT') ? args.some(n => n.type.unit !== 'text') : !args.every(numeric))) return invalid('文本参数类型不符')
      return emit('format', 'text')
    }
    const arity = drawingArgs.get(name)
    if (arity) {
      if (args.length !== arity) return count(arity)
      for (let i = 0; i < arity; i++) {
        const condition = i === 0 && !['DRAWKLINE', 'DRAWBAND'].includes(name) || name === 'DRAWLINE' && i === 2
        const text = name.startsWith('DRAWTEXT') && i === arity - 1
        if (condition ? args[i].type.unit !== 'bool' : text ? args[i].type.unit !== 'text' : !numeric(args[i])) {
          return invalid(`第 ${i + 1} 个绘图参数类型不符`)
        }
      }
      return emit('draw', 'event', axis ?? current)
    }
    return this.diagnostics.report('CAP007', span, `尚未声明函数 ${name} 的原生能力`, '请核对函数名和能力清单。', { evidence: 'unsupported' })
  }
}
