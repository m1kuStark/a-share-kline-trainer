import type { Axis, Diagnostics, Span } from './model'
import type { Node } from './ir'

const dimensions = {
  number: 'number', 'yuan/share': 'price', yuan: 'amount', share: 'quantity', lot: 'quantity',
  fraction: 'ratio', percent: 'ratio', bars: 'count', offset: 'count', samples: 'count',
  YYYYMMDD: 'date', period: 'period', board: 'board', bool: 'boolean', text: 'text', NaN: 'null', event: 'event',
} as const
export type Unit = keyof typeof dimensions
export interface ValueType {
  shape: 'scalar' | 'series' | 'event'
  dimension: typeof dimensions[Unit]
  unit: Unit
  axis: Axis | null
  adjustment: string | null
  nullable: boolean
}
export function valueType(unit: Unit, axis: Axis | null, adjustment: string | null, nullable = true): ValueType {
  return { shape: unit === 'event' ? 'event' : axis ? 'series' : 'scalar', dimension: dimensions[unit], unit,
    axis, adjustment: unit === 'yuan/share' ? adjustment : null, nullable }
}
export function numeric(node: Node) {
  return !['boolean', 'text', 'date', 'period', 'board', 'event'].includes(node.type.dimension)
}
export function validDate(raw: string) {
  if (!/^[1-9]\d{7}$/.test(raw)) return false
  const year = +raw.slice(0, 4), month = +raw.slice(4, 6), day = +raw.slice(6)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return day >= 1 && day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
}

/** No implicit rate, date decoding or axis broadcast. Caller binds validated calendar literals first. */
export function combine(diagnostics: Diagnostics, at: Span, related: Span[], operator: string, a: Node, b: Node): Unit | undefined {
  const left = a.type.unit, right = b.type.unit
  const mismatch = () => diagnostics.report('UNIT003', at, `不能直接组合 ${left} 与 ${right}`,
    '请统一量纲和单位。股与手须显式使用 TOLOTS 或 TOSHARES。', { stage: 'units', related })
  if (left === 'NaN') return right
  if (right === 'NaN') return left
  if (operator === '*' || operator === '/') {
    if (!numeric(a) || !numeric(b)) return mismatch()
    if (operator === '/' && left === right) return 'fraction'
    if (right === 'number' || right === 'fraction') return left
    if (operator === '*') {
      if (left === 'number' || left === 'fraction') return right
      if ((left === 'yuan/share' && right === 'share') || (left === 'share' && right === 'yuan/share')) return 'yuan'
    } else {
      if (left === 'yuan' && right === 'share') return 'yuan/share'
      if (left === 'yuan' && right === 'yuan/share') return 'share'
    }
    return mismatch()
  }
  if (left === right && a.type.adjustment === b.type.adjustment) return left
  // Contextually typed numeric constants are not a declaration of share/lot or enum encoding.
  const contextual = (literal: Node, other: Node) => literal.constant && literal.type.unit === 'number'
    && ['price', 'amount', 'ratio', 'count'].includes(other.type.dimension)
  if (contextual(a, b)) return right
  if (contextual(b, a)) return left
  return mismatch()
}
