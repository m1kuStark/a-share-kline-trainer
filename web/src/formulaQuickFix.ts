/**
 * 公式编辑器「语法报错一键修复」的纯计算模块。
 *
 * 只回答两件事：哪里能修（from/to）、怎么修（insert/replaceWith）。
 * 一键修复只改编辑器内容、可撤销、不自动保存，所以本模块不碰 DOM、
 * 不读文件、不写盘——落盘由调用方决定。
 *
 * 机械模式：全角标点改半角、按语句（不是按物理行）补分号、同一行挤了两条语句时补换行。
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
const FIX_COLON = 'fullwidth-colon'
const FIX_EQUALS = 'fullwidth-equals'
const FIX_OPERATOR = 'fullwidth-operator'
const FIX_BRACKET = 'fullwidth-bracket'
const FIX_MISSING = 'missing-semicolon'
const FIX_GLUED = 'glued-statements'

const TITLE_SEMICOLON = '把全角分号改成半角 ;'
const TITLE_COMMA = '把全角逗号改成半角 ,'
const TITLE_LEFT_PAREN = '把全角左括号改成半角 ('
const TITLE_RIGHT_PAREN = '把全角右括号改成半角 )'
const TITLE_COLON = '把全角冒号改成半角 :'
const TITLE_EQUALS = '把全角等号改成半角 ='
const TITLE_OPERATOR = '把全角运算符改成半角'
const TITLE_BRACKET = '把全角方括号改成半角'
const TITLE_MISSING = '给这句补上分号 ;'
const TITLE_GLUED = '把分号后的语句换行分开'

/** 同一个 from 上的排序优先级：全角标点先于补分号，补分号先于换行。 */
const FIX_ORDER: Record<string, number> = {
  [FIX_SEMICOLON]: 0,
  [FIX_COMMA]: 1,
  [FIX_PAREN]: 2,
  [FIX_COLON]: 3,
  [FIX_EQUALS]: 4,
  [FIX_OPERATOR]: 5,
  [FIX_BRACKET]: 6,
  [FIX_MISSING]: 7,
  [FIX_GLUED]: 8,
}

/** 源码分区：代码 / 字符串内部 / 注释。 */
const CODE = 0
const STRING = 1
const COMMENT = 2

const IDENT_START = /[A-Za-z_\u3400-\u9FFF]/
const IDENT_PART = /[A-Za-z0-9_\u3400-\u9FFF]/

const FULLWIDTH: Record<string, { id: string; title: string; replace: string }> = {
  '；': { id: FIX_SEMICOLON, title: TITLE_SEMICOLON, replace: ';' },
  '，': { id: FIX_COMMA, title: TITLE_COMMA, replace: ',' },
  '（': { id: FIX_PAREN, title: TITLE_LEFT_PAREN, replace: '(' },
  '）': { id: FIX_PAREN, title: TITLE_RIGHT_PAREN, replace: ')' },
  '：': { id: FIX_COLON, title: TITLE_COLON, replace: ':' },
  '＝': { id: FIX_EQUALS, title: TITLE_EQUALS, replace: '=' },
  '＋': { id: FIX_OPERATOR, title: '把全角加号改成半角 +', replace: '+' },
  '－': { id: FIX_OPERATOR, title: '把全角减号改成半角 -', replace: '-' },
  '＊': { id: FIX_OPERATOR, title: '把全角乘号改成半角 *', replace: '*' },
  '／': { id: FIX_OPERATOR, title: '把全角除号改成半角 /', replace: '/' },
  '％': { id: FIX_OPERATOR, title: '把全角百分号改成半角 %', replace: '%' },
  '＜': { id: FIX_OPERATOR, title: '把全角小于号改成半角 <', replace: '<' },
  '＞': { id: FIX_OPERATOR, title: '把全角大于号改成半角 >', replace: '>' },
  '［': { id: FIX_BRACKET, title: '把全角左方括号改成半角 [', replace: '[' },
  '］': { id: FIX_BRACKET, title: '把全角右方括号改成半角 ]', replace: ']' },
}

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

interface CodeLine {
  line: LineRange
  span: CodeSpan
  text: string
  depthDelta: number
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

function codeText(source: string, mask: Uint8Array, span: CodeSpan): string {
  let out = ''
  for (let i = span.start; i <= span.end; i++) {
    if (mask[i] === CODE) out += source[i]
  }
  return out
}

/** 语句行判定：含 := 或以 <标识符>: 开头（全角冒号/等号按半角看）。 */
function isStatementLine(text: string): boolean {
  const normalized = text.replace(/：/g, ':').replace(/＝/g, '=')
  if (normalized.includes(':=')) return true
  if (!IDENT_START.test(normalized[0] ?? '')) return false
  let j = 1
  while (j < normalized.length && IDENT_PART.test(normalized[j]!)) j++
  while (j < normalized.length && /\s/.test(normalized[j]!)) j++
  return normalized[j] === ':'
}

function bracketDelta(text: string): number {
  let depth = 0
  for (const ch of text) {
    if (ch === '(' || ch === '（' || ch === '[' || ch === '［') depth++
    else if (ch === ')' || ch === '）' || ch === ']' || ch === '］') depth--
  }
  return depth
}

const CONTINUATION_END = /(?:[,，+＋\-－*＊/／%％=＝<＜>＞?？]|[(（\[]|\b(?:AND|OR))\s*$/i
const CONTINUATION_START = /^(?:[,，+＋\-－*＊/／%％=＝<＜>＞?？]|[(（\[)）\]]|\b(?:AND|OR)\b)/i

function endsWithContinuation(text: string): boolean {
  return CONTINUATION_END.test(text)
}

function startsWithContinuation(text: string): boolean {
  return CONTINUATION_START.test(text)
}

/**
 * 列出可以一键修的位置与改法。
 *
 * 全角标点只看代码区；补分号按逻辑语句分组：括号未闭合、上一行以运算符/逗号结尾、
 * 下一行以 AND/OR/运算符/闭括号开头都算同一条语句，只在整条语句末尾补。
 * 返回结果按 from 升序，同一区间不重复报。
 */
export function formulaQuickFixes(source: string): FormulaQuickFix[] {
  if (!source) return []
  const mask = scanSegments(source)
  const fixes: FormulaQuickFix[] = []

  // 1：全角标点改半角，只看代码区（字符串、注释内部不动）。
  for (let i = 0; i < source.length; i++) {
    if (mask[i] !== CODE) continue
    const mapping = FULLWIDTH[source[i]!]
    if (!mapping) continue
    fixes.push({ id: mapping.id, title: mapping.title, from: i, to: i + 1, replaceWith: mapping.replace })
  }

  const lines: CodeLine[] = []
  for (const line of splitLines(source)) {
    const span = codeSpan(source, mask, line)
    if (!span) continue
    const text = codeText(source, mask, span)
    lines.push({ line, span, text, depthDelta: bracketDelta(text) })
  }

  // 2：按逻辑语句补分号，避免把跨行表达式的续行当成独立语句。
  let open = false
  let depth = 0
  let startIsStatement = false
  for (let i = 0; i < lines.length; i++) {
    const current = lines[i]!
    if (!open) {
      open = true
      depth = 0
      startIsStatement = isStatementLine(current.text)
    }
    depth = Math.max(0, depth + current.depthDelta)
    const last = current.text[current.text.length - 1] ?? ''
    const terminated = last === ';' || last === '；'
    const next = lines[i + 1]
    const continues = !terminated && (
      depth > 0 ||
      endsWithContinuation(current.text) ||
      (next !== undefined && startsWithContinuation(next.text))
    )
    if (terminated || !continues) {
      if (startIsStatement && !terminated) {
        fixes.push({ id: FIX_MISSING, title: TITLE_MISSING, from: current.span.end + 1, to: current.span.end + 1, insert: ';' })
      }
      open = false
    }
  }

  // 3：同一行里 ; 之后还有非空白、非注释的代码 → 在 ; 之后换行。
  for (const entry of lines) {
    for (let i = entry.line.from; i < entry.line.to; i++) {
      if (source[i] !== ';' || mask[i] !== CODE) continue
      let j = i + 1
      while (j < entry.line.to && isSpace(source[j]!)) j++
      if (j >= entry.line.to) continue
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

/** 批量应用：按偏移从后往前改，保证前面的偏移不被后面的改动影响。 */
export function applyFormulaQuickFixes(source: string, fixes: FormulaQuickFix[]): string {
  const ordered = [...fixes].sort((a, b) => (b.from - a.from) || (b.to - a.to) || (FIX_ORDER[b.id] ?? 9) - (FIX_ORDER[a.id] ?? 9))
  let out = source
  for (const fix of ordered) out = applyFormulaQuickFix(out, fix)
  return out
}
