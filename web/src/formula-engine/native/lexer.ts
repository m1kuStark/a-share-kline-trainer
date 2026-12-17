import { Diagnostics, type Position, type Token } from './model'

/** No preprocessing: offsets and columns count UTF-16 code units, including trivia. */
export function lex(source: string, origin: string, diagnostics: Diagnostics): Token[] {
  const tokens: Token[] = []
  let cursor: Position = { offset: 0, line: 1, column: 1 }
  function emit(kind: Token['kind'], raw: string, error?: string) {
    const start = cursor
    const lines = raw.split(/\r\n?|\n/)
    cursor = {
      offset: start.offset + raw.length, line: start.line + lines.length - 1,
      column: lines.length === 1 ? start.column + raw.length : lines[lines.length - 1].length + 1,
    }
    const span = { source: origin, start, end: cursor }
    tokens.push({ kind, raw, span })
    if (error) diagnostics.report('SYN001', span, error, '检查分隔符、引号和注释是否配对。', { stage: 'lexer' })
  }
  const patterns: [Token['kind'], RegExp][] = [
    ['newline', /\r\n?|\n/y], ['space', /[^\S\r\n]+/y], ['comment', /\/\/[^\r\n]*/y],
    ['name', /[\p{L}_][\p{L}_0-9]*/uy], ['number', /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y],
    ['symbol', /:=|>=|<=|<>|!=|==|&&|\|\||[+\-*/%=<>()!,:;.#]/y],
  ]
  while (cursor.offset < source.length) {
    const i = cursor.offset, c = source[i]
    if (c === '{' || c === '"' || c === "'") {
      const end = source.indexOf(c === '{' ? '}' : c, i + 1)
      if (end < 0) emit('invalid', source.slice(i), c === '{' ? '注释未闭合' : '字符串未闭合')
      else emit(c === '{' ? 'comment' : 'string', source.slice(i, end + 1))
      continue
    }
    for (const [kind, regex] of patterns) {
      regex.lastIndex = i
      const match = regex.exec(source)
      if (match) { emit(kind, match[0]); break }
    }
    if (i === cursor.offset) emit('invalid', String.fromCodePoint(source.codePointAt(i)!), '无法识别的字符')
  }
  emit('end', '')
  return tokens
}
