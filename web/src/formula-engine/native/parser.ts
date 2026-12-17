import { formulaColor } from '../colors'
import { Diagnostics, through, type Expression, type Statement, type Token } from './model'

const priority = new Map([
  ['OR', 1], ['||', 1], ['AND', 2], ['&&', 2], ['=', 3], ['==', 3], ['!=', 3], ['<>', 3],
  ['>', 3], ['<', 3], ['>=', 3], ['<=', 3], ['+', 4], ['-', 4], ['*', 5], ['/', 5], ['%', 5],
])
const abortStatement = Symbol('syntax')
function isStyle(raw: string) {
  const style = raw.toUpperCase()
  return /^(LINETHICK\d+|DOTLINE|STICK|COLORSTICK|VOLSTICK|NODRAW)$/.test(style) ||
    (style.startsWith('COLOR') && !!formulaColor(style))
}

/** Only completed statements can enter semantic analysis. Newlines are never delimiters. */
export function parse(tokens: Token[], diagnostics: Diagnostics): Statement[] {
  const input = tokens.filter(t => t.kind !== 'comment' && t.kind !== 'space' && t.kind !== 'newline')
  let cursor = 0
  const peek = () => input[cursor]
  const take = () => input[cursor++]
  const previous = () => input[cursor - 1]
  const accept = (raw: string) => peek().raw === raw && !!take()
  function fail(message: string, fix: string): never {
    if (peek().kind !== 'invalid') diagnostics.report('SYN001', peek().span, message, fix, { stage: 'parser' })
    throw abortStatement
  }
  function expect(raw: string) {
    if (!accept(raw)) fail(`缺少 ${raw}`, `请在此处补上 ${raw}`)
  }
  function name() {
    if (peek().kind !== 'name') fail('缺少名称', '请填写有效的标识符。')
    return take().raw.toUpperCase()
  }
  function args(depth: number) {
    const items: Expression[] = []
    expect('(')
    if (!accept(')')) {
      do { items.push(expression(depth + 1)) } while (accept(','))
      expect(')')
    }
    return items
  }
  function primary(depth: number): Expression {
    const { raw, span, kind } = peek()
    const range = () => through(span, previous().span)
    if (accept('(')) {
      const inner = expression(depth + 1)
      expect(')')
      return { ...inner, innerSpan: inner.innerSpan ?? inner.span, span: range() }
    }
    if (accept('-') || accept('+') || accept('!')) {
      const operand = expression(depth + 1, 6)
      return { kind: 'unary', operator: raw, at: span, args: [operand], span: range() }
    }
    if (kind === 'number') { take(); return { kind, value: raw, span } }
    if (kind === 'string') {
      take()
      const value = raw.slice(1, -1), upper = value.toUpperCase()
      const cross = /^((?:SZ|SH|BJ)?\d{6})\$(.+)$/.exec(upper)
      if (cross) return { kind: 'crossSymbol', symbol: cross[1], field: cross[2], span }
      const ref = /^([\p{L}_][\p{L}_0-9]*)\.([\p{L}_][\p{L}_0-9]*)(?:#(\w+))?$/u.exec(upper)
      if (ref && (ref[3] || (raw[0] === '"' && peek().raw === '('))) {
        const call = ref[3] ? undefined : args(depth)
        return { kind: 'reference', name: ref[1], line: ref[2], axis: ref[3], args: call, span: range() }
      }
      return { kind, value, span }
    }
    if (kind !== 'name') fail('缺少表达式', '请检查操作数与参数。')
    const id = name()
    if (accept('.')) {
      const line = name()
      if (accept('#')) return { kind: 'reference', name: id, line, axis: name(), span: range() }
      const call = args(depth)
      return { kind: 'reference', name: id, line, args: call, span: range() }
    }
    const called = peek().raw === '(', items = called ? args(depth) : []
    const axis = accept('#') ? name() : undefined
    return { kind: called ? 'call' : 'name', name: id, args: items, axis, span: range() }
  }
  function expression(depth: number, min = 1): Expression {
    if (depth > 128) fail('表达式嵌套过深', '请拆成多条局部赋值。')
    let left = primary(depth)
    while (true) {
      const operator = peek().raw.toUpperCase(), power = priority.get(operator) ?? 0
      if (power < min) return left
      const at = take().span, right = expression(depth + 1, power + 1)
      left = { kind: 'binary', operator, at, args: [left, right], span: through(left.span, right.span) }
    }
  }
  function statement(): Statement {
    const at = peek().span
    const declaration = peek().kind === 'name' && [':=', ':'].includes(input[cursor + 1].raw)
    const id = declaration ? name() : undefined
    const kind = declaration ? take().raw === ':=' ? 'local' : 'output' : 'expression'
    const value = expression(0), styles: string[] = []
    while (accept(',')) {
      if (!isStyle(peek().raw)) fail('未知样式', '请使用支持的颜色或线型。')
      styles.push(name())
    }
    if (isStyle(peek().raw)) {
      fail('样式前没有逗号', '建议在样式前加半角逗号，例如 C,COLORRED;。')
    }
    expect(';')
    return { kind, name: id, at, expression: value, styles, span: through(at, previous().span) }
  }
  const statements: Statement[] = []
  while (peek().kind !== 'end') {
    if (accept(';')) continue
    try { statements.push(statement()) } catch (error) {
      if (error !== abortStatement) throw error
      while (peek().kind !== 'end' && !accept(';')) take()
    }
  }
  return statements
}
