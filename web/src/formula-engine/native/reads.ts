import { IMPLEMENTED_FINANCE_IDS } from '../financeIds'
import { boardTypeOfCode, crossSymbolFields, industryIndexFields } from '../marketContext'
import type { Axis, Capability, Span } from './model'
import type { Node } from './ir'
import type { Operations } from './operations'
import type { Unit } from './units'

const aliases = new Map(Object.entries({ O: 'OPEN', H: 'HIGH', L: 'LOW', C: 'CLOSE', V: 'VOL', VOLUME: 'VOL', AMO: 'AMOUNT' }))
const columns = new Map<string, Unit>([
  ['OPEN', 'yuan/share'], ['HIGH', 'yuan/share'], ['LOW', 'yuan/share'], ['CLOSE', 'yuan/share'],
  ['VOL', 'share'], ['AMOUNT', 'yuan'], ['TRADABLESHARES', 'share'], ['DATE', 'YYYYMMDD'], ['PERIOD', 'period'],
  ['YEAR', 'number'], ['MONTH', 'number'], ['DAY', 'number'], ['WEEKDAY', 'number'], ['TIME', 'number'],
  ['ADVANCE', 'samples'], ['DECLINE', 'samples'], ['CURRBARSCOUNT', 'bars'], ['TOTALBARSCOUNT', 'bars'],
  ['ISLASTBAR', 'bool'], ['TR', 'yuan/share'],
])
const blocks = new Map<string, Capability>(['HYBLOCK', 'DYBLOCK', 'GNBLOCK', 'FGBLOCK'].map(n => [n, n as Capability]))
export function isField(name: string) {
  return aliases.has(name) || columns.has(name) || blocks.has(name) || Object.hasOwn(industryIndexFields, name) || name === 'DRAWNULL'
}
export function isDataCall(name: string) {
  return isField(name) || ['FINANCE', 'INBLOCK', 'NAMELIKE', 'CODELIKE'].includes(name)
}

/** This layer accepts evidence of injection only. It has no path to a provider, bars or the clock. */
export class Reads {
  constructor(private ops: Operations) {}

  private permitted(source: Capability | 'identity', span: Span): boolean {
    const { contextMode: mode, sources, stockCode } = this.ops.config
    const forbidden = mode !== 'provided' && mode !== 'standalone' && !(mode === 'training' && source === 'identity')
    if (!forbidden && (source === 'identity' ? !!stockCode : sources?.includes(source))) return true
    this.ops.diagnostics.report('CAP007', span, forbidden ? `当前观察模式无权读取 ${source}` : `未注入 ${source} 数据源`,
      '请核对已获许可的观察上下文和数据源，不能用现势值补算。', { evidence: forbidden ? 'forbidden' : 'missing-source' })
    return false
  }
  private daily(axis: Axis | null, span: Span) {
    if (axis === 'DAY' || !axis) return true
    this.ops.diagnostics.report('AXIS005', span, '该数据只在日轴提供', '请改用 #DAY 和日线输入。')
    return false
  }
  /** Resample the observation input, not an already calculated indicator or a helper output. */
  input(axis: Axis, span: Span): Node[] {
    const { graph, config } = this.ops
    return axis === config.axis ? [] : [graph.add('resample', span, this.ops.type('bars', axis), [],
      { from: config.axis!, to: axis, tail: 'visible-prefix' })]
  }
  cross(symbol: string, field: string, axis: Axis | null, span: Span) {
    const daily = this.daily(axis, span)
    if (!this.permitted('crossSymbol', span) || !daily || !axis) return
    const column = crossSymbolFields[field]
    if (!column) return this.ops.diagnostics.report('CAP007', span, '未提供该跨品种列', '请核对字段。', { evidence: 'unsupported' })
    const unit = column === 'volume' ? 'share' : column === 'amount' ? 'yuan' : 'yuan/share'
    return this.ops.graph.add('readCurrent', span, this.ops.type(unit, axis), [], { source: 'crossSymbol', symbol, column })
  }
  field(name: string, args: Node[], axis: Axis | null, span: Span): Node | undefined {
    const { config, graph } = this.ops
    const field = aliases.get(name) ?? name
    if (axis && args.some(n => n.type.axis && n.type.axis !== axis)) {
      return this.ops.diagnostics.report('AXIS005', span, '读取参数与数据不在同一轴', '请核对数据与参数的周期。',
        { related: args.map(n => n.span) })
    }
    const unit = columns.get(field)
    if (field === 'DRAWNULL' && !args.length) return graph.add('literal', span, this.ops.type('NaN', null), [], { value: 'NaN' })
    if (unit && !args.length) {
      if (!axis) return
      return graph.add('readColumn', span, this.ops.type(unit, axis), this.input(axis, span), { field })
    }
    const industry = industryIndexFields[field]
    const current = (source: Capability, result: Unit) => {
      if (!this.permitted(source, span) || !axis) return
      return graph.add('readCurrent', span, this.ops.type(result, axis), args, { field, source })
    }
    if (industry && !args.length) {
      if (!this.daily(axis, span)) return
      return current('industryIndex', industry === 'volume' ? 'share' : industry === 'amount' ? 'yuan' : 'yuan/share')
    }
    const block = blocks.get(field)
    if (block && !args.length) return current(block, 'text')
    const id = field === 'FINANCE' && args.length === 1 ? this.ops.fixed(args[0]) : undefined
    if (field === 'FINANCE' && args.length === 1 && id !== 3) {
      if (!this.permitted('finance', span) || !axis) return
      if (id === undefined || !Number.isSafeInteger(id)) return this.ops.error(span, 'FINANCE 需要固定整数编号')
      if (!IMPLEMENTED_FINANCE_IDS.includes(id)) {
        return this.ops.diagnostics.report('CAP007', span, '未提供该财务编号', '请核对已支持的编号。', { evidence: 'unsupported' })
      }
      // Units of the injected columns, after the provider's scale conversion (server/src/tdx/finance.ts).
      const result = [1, 5, 6, 7].includes(id) ? 'share' : id === 9 ? 'percent' : [18, 32, 33, 34].includes(id) ? 'yuan/share'
        : id >= 10 ? 'yuan' : 'number'
      return graph.add('readCurrent', span, this.ops.type(result, axis), args, { field, source: 'finance', id })
    }
    if ((field === 'FINANCE' || field === 'CODELIKE') && args.length === 1) {
      if (!this.permitted('identity', span) || !axis) return
      if (field === 'FINANCE') {
        try {
          if (!/^\d{6}$/.test(config.stockCode!)) throw new Error('invalid identity')
          boardTypeOfCode(config.stockCode!)
        } catch {
          return this.ops.diagnostics.report('CAP007', span, '无法核实品种号段', '请核对已披露的证券身份。', { evidence: 'missing-source' })
        }
      } else if (args[0].type.unit !== 'text') return this.ops.error(span, 'CODELIKE 需要文本')
      return graph.add('readIdentity', span, this.ops.type(field === 'FINANCE' ? 'board' : 'bool', axis), args, { field })
    }
    if ((field === 'INBLOCK' || field === 'NAMELIKE') && args.length === 1 && args[0].type.unit === 'text') {
      return current(field === 'INBLOCK' ? 'blocks' : 'name', 'bool')
    }
    return this.ops.error(span, `${name} 实参不符`)
  }
}
