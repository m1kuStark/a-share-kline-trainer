/**
 * 公式编辑器「语法报错一键修复」的纯计算模块。
 *
 * 只回答两件事：哪里能修（from/to）、怎么修（insert/replaceWith）。
 * 一键修复只改编辑器内容、可撤销、不自动保存，所以本模块不碰 DOM、
 * 不读文件、不写盘——落盘由调用方决定。
 *
 * 只做五种机械模式：半角标点、缺分号、同一行挤了两条语句。
 * 不做语义判断：语句是否合法、变量是否存在、括号是否配平都归后端校验。
 */

export interface FormulaQuickFix {
  id: string
  title: string
  from: number
  to: number
  insert?: string
  replaceWith?: string
}

const FIX_SEMICOLON = 'fullwidth-semicolon'
const FIX_COMMA = 'fullwidth-comma'
const FIX_PAREN = 'fullwidth-paren'
const FIX_MISSING = 'missing-semicolon'
const FIX_GLUED = 'glued-statements'

const TITLE_SEMICOLON = '把全角分号改成半角 ;'
const TITLE_COMMA = '把全角逗号改成半角 ,'
const TITLE_LEFT_PAREN = '把全角左括号改成半角 ('
const TITLE_RIGHT_PAREN = '把全角右括号改成半角 )'
const TITLE_MISSING = '给这行补上分号 ;'
const TITLE_GLUED = '把这行后面的语句换行分开'

/** 同一个 from 上的排序优先级：全角标点先于补分号，补分号先于换行。 */
const FIX_ORDER: Record<string, number> = {
  [FIX_SEMICOLON]: 0,
  [FIX_COMMA]: 1,
  [FIX_PAREN]: 2,
  [FIX_MISSING]: 3,
  [FIX_GLUED]: 4,
}

/** 源码分区：代码 / 字符串内部 / 注释。 */
const CODE = 0
const STRING = 1
const COMMENT = 2

const IDENT_START = /[A-Za-z_\u3400-\u9FFF]/
const IDENT_PART = /[A-Za-z0-9_\u3400-\u9FFF]/

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\v' || ch === '\f'
}

interface LineRange {
  from: number
  to: number
}

interface CodeSpan {
  start: number
  end: number
}

/**
 * 把源码分区：字符串内部标成 STRING（引号本身算 CODE，补分号要落在引号之后），
 * 注释整段标成 COMMENT（{...} 可以跨行，// 到行尾）。
 */
function scanSegments(source: string): Uint8Array {
  const mask = new Uint8Array(source.length)
  let i = 0
  while (i < source.length) {
    const ch = source[i]!
    if (ch === "'") {
      const inner = i + 1
      let j = inner
      while (j < source.length && source[j] !== "'" && source[j] !== '\n' && source[j] !== '\r') j++
      for (let k = inner; k < j; k++) mask[k] = STRING
      i = j < source.length && source[j] === "'" ? j + 1 : j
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

/** 按换行切开物理行；行尾的 \r 留在行内（当空白处理）。 */
function splitLines(source: string): LineRange[] {
  const lines: LineRange[] = []
  let start = 0
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') {
      lines.push({ from: start, to: i })
      start = i + 1
    }
  }
  lines.push({ from: start, to: source.length })
  return lines
}

/** 一行里属于代码、且不是空白的首尾位置；整行没有代码时返回 null。 */
function codeSpan(source: string, mask: Uint8Array, line: LineRange): CodeSpan | null {
  let start = -1
  let end = -1
  for (let i = line.from; i < line.to; i++) {
    if (mask[i] !== CODE) continue
    if (isSpace(source[i]!)) continue
    if (start < 0) start = i
    end = i
  }
  return start < 0 ? null : { start, end }
}

/**
 * 语句行判定（从严，宁可漏判不可误判）：含 := 或以 <标识符>: 开头，
 * 且不是纯右括号之类，也不是注释行、纯字符串行。
 */
function isStatementLine(source: string, mask: Uint8Array, line: LineRange, span: CodeSpan): boolean {
  let onlyBrackets = true
  for (let i = span.start; i <= span.end; i++) {
    const ch = source[i]!
    if (ch !== '}' && ch !== ')' && ch !== ']') {
      onlyBrackets = false
      break
    }
  }
  if (onlyBrackets) return false

  for (let i = line.from; i + 1 < line.to; i++) {
    if (source[i] === ':' && source[i + 1] === '=' && mask[i] === CODE && mask[i + 1] === CODE) return true
  }

  if (!IDENT_START.test(source[span.start]!)) return false
  let j = span.start + 1
  while (j <= span.end && mask[j] === CODE && IDENT_PART.test(source[j]!)) j++
  return j <= span.end && source[j] === ':' && mask[j] === CODE
}

/**
 * 列出可以一键修的位置与改法。
 *
 * 五种模式：全角分号/逗号/括号改半角、语句行末尾补分号、同一行挤了两条语句时补换行。
 * 字符串与注释内部一律不报；返回结果按 from 升序，同一区间不重复报。
 */
export function formulaQuickFixes(source: string): FormulaQuickFix[] {
  if (!source) return []
  const mask = scanSegments(source)
  const fixes: FormulaQuickFix[] = []

  // 1-3：全角标点改半角，只看代码区。
  for (let i = 0; i < source.length; i++) {
    if (mask[i] !== CODE) continue
    const ch = source[i]!
    if (ch === '；') {
      fixes.push({ id: FIX_SEMICOLON, title: TITLE_SEMICOLON, from: i, to: i + 1, replaceWith: ';' })
    } else if (ch === '，') {
      fixes.push({ id: FIX_COMMA, title: TITLE_COMMA, from: i, to: i + 1, replaceWith: ',' })
    } else if (ch === '（') {
      fixes.push({ id: FIX_PAREN, title: TITLE_LEFT_PAREN, from: i, to: i + 1, replaceWith: '(' })
    } else if (ch === '）') {
      fixes.push({ id: FIX_PAREN, title: TITLE_RIGHT_PAREN, from: i, to: i + 1, replaceWith: ')' })
    }
  }

  for (const line of splitLines(source)) {
    const span = codeSpan(source, mask, line)
    if (!span) continue

    // 4：语句行末尾缺分号 → 在有效代码末尾（行尾空白与行尾注释之前）补一个。
    // 行尾已经是半角分号，或已经是全角分号（另有半角化修复），都不重复报。
    if (isStatementLine(source, mask, line, span)) {
      const last = source[span.end]!
      if (last !== ';' && last !== '；') {
        fixes.push({ id: FIX_MISSING, title: TITLE_MISSING, from: span.end + 1, to: span.end + 1, insert: ';' })
      }
    }

    // 5：同一行里 ; 之后还有非空白、非注释的代码 → 在 ; 之后换行。
    for (let i = line.from; i < line.to; i++) {
      if (source[i] !== ';' || mask[i] !== CODE) continue
      let j = i + 1
      while (j < line.to && isSpace(source[j]!)) j++
      if (j >= line.to) continue
      if (source[j] === '{') continue
      if (source[j] === '/' && source[j + 1] === '/') continue
      fixes.push({ id: FIX_GLUED, title: TITLE_GLUED, from: i + 1, to: i + 1, insert: '\n' })
    }
  }

  fixes.sort((a, b) => (a.from - b.from) || (a.to - b.to) || (FIX_ORDER[a.id] ?? 9) - (FIX_ORDER[b.id] ?? 9))
  const unique: FormulaQuickFix[] = []
  for (const fix of fixes) {
    const previous = unique[unique.length - 1]
    if (previous && previous.from === fix.from && previous.to === fix.to) continue
    unique.push(fix)
  }
  return unique
}

/**
 * 按一条修复改源码：只动 [from,to) 这段，其余原样返回。
 * 纯插入时 to === from；insert 与 replaceWith 同时存在时以 replaceWith 为准。
 */
export function applyFormulaQuickFix(source: string, fix: FormulaQuickFix): string {
  const from = Math.min(Math.max(fix.from, 0), source.length)
  const to = Math.min(Math.max(fix.to, from), source.length)
  if (fix.replaceWith !== undefined) return source.slice(0, from) + fix.replaceWith + source.slice(to)
  if (fix.insert !== undefined) return source.slice(0, from) + fix.insert + source.slice(to)
  return source
}
