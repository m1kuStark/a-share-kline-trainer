/** UTF-16 偏移，与 CodeMirror 和引擎一致。引号本身算代码，修复分号时可落在引号后面。 */
export const CODE = 0
const STRING = 1
const COMMENT = 2

/**
 * 把源码分区：字符串内部标成 STRING（引号本身算 CODE，补分号要落在引号之后），
 * 注释整段标成 COMMENT（{...} 可以跨行，// 到行尾）。
 */
export function formulaSourceZones(source: string, syntax: 'lexer' | 'quick-fix' = 'lexer'): Uint8Array {
  const mask = new Uint8Array(source.length)
  let i = 0
  while (i < source.length) {
    const ch = source[i]!
    // 原一键修复只识别单引号、不跳过转义；保留其输出契约。诊断按引擎的两种引号分区。
    if (ch === "'" || (syntax === 'lexer' && ch === '"')) {
      const inner = i + 1
      let j = inner
      while (j < source.length && source[j] !== ch && source[j] !== '\n' && source[j] !== '\r') {
        j += syntax === 'lexer' && source[j] === '\\' && j + 1 < source.length ? 2 : 1
      }
      for (let k = inner; k < j; k++) mask[k] = STRING
      i = j < source.length && source[j] === ch ? j + 1 : j
      continue
    }
    if (ch === '{') {
      const end = source.indexOf('}', i + 1)
      const stop = end < 0 ? source.length : end + 1
      for (let k = i; k < stop; k++) mask[k] = COMMENT
      i = stop
      continue
    }
    if (ch === '/' && source[i + 1] === '/') {
      let j = i + 2
      while (j < source.length && source[j] !== '\n' && source[j] !== '\r') j++
      for (let k = i; k < j; k++) mask[k] = COMMENT
      i = j
      continue
    }
    i++
  }
  return mask
}

export type SourcePunctuationIssue = {
  char: string; name: string; from: number; to: number; line: number; column: number
  zone: 'code' | 'string' | 'comment'; severity: 'error' | 'warning'
}

// 与 server/src/formulas/text.ts 的 FULL_WIDTH_PUNCTUATION 同集；不替换源码。
const punctuation: Readonly<Record<string, string>> = {
  '，': '逗号', '。': '句号', '；': '分号', '：': '冒号', '（': '左括号', '）': '右括号',
  '！': '叹号', '？': '问号', '、': '顿号', '“': '左双引号', '”': '右双引号',
  '‘': '左单引号', '’': '右单引号', '【': '左方括号', '】': '右方括号', '《': '左书名号', '》': '右书名号',
}

export function offsetToLineColumn(source: string, offset: number): { line: number; column: number } {
  const end = Math.min(source.length, Math.max(0, Math.trunc(offset)))
  let line = 1, start = 0
  for (let i = 0; i < end; i++) {
    if (source[i] === '\n') { line++; start = i + 1 }
  }
  return { line, column: end - start + 1 }
}

export function scanFullWidthPunctuation(source: string): SourcePunctuationIssue[] {
  const zones = formulaSourceZones(source)
  const issues: SourcePunctuationIssue[] = []
  let line = 1, start = 0
  for (let from = 0; from < source.length; from++) {
    const char = source[from]!
    if (char === '\n') { line++; start = from + 1; continue }
    const name = punctuation[char]
    if (!name) continue
    const zone = zones[from] === STRING ? 'string' : zones[from] === COMMENT ? 'comment' : 'code'
    issues.push({ char, name, from, to: from + 1, line, column: from - start + 1, zone, severity: zone === 'code' ? 'error' : 'warning' })
  }
  return issues
}
