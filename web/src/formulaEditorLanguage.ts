import type { FormulaValidationResult } from './api'
import { sourceLocation } from './formulaStudio'

/**
 * 通达信公式的轻量语言服务（M9-IDE-02）。
 *
 * 这里只做编辑器体验所需的三件事：分词着色、补全候选、把服务端校验结果
 * 映射回原文字符位置。公式能否解析仍以 validate/evaluate 为准，前端不另造
 * 一套"看起来合法"的判断。
 */
export type FormulaTokenKind =
  | 'comment' | 'literal' | 'number' | 'function' | 'variable'
  | 'output' | 'assignment' | 'keyword' | 'operator' | 'punctuation'

export interface FormulaToken {
  from: number
  to: number
  text: string
  kind: FormulaTokenKind
}

export const FORMULA_VARIABLES: readonly string[] = [
  'OPEN', 'HIGH', 'LOW', 'CLOSE', 'VOL', 'VOLUME', 'AMOUNT', 'AMO',
  'O', 'H', 'L', 'C', 'V',
]

export const FORMULA_KEYWORDS: readonly string[] = [
  'AND', 'OR', 'NOT',
  'COLORRED', 'COLORGREEN', 'COLORBLUE', 'COLORWHITE', 'COLORYELLOW', 'COLORBLACK', 'COLORCYAN', 'COLORMAGENTA',
  'COLORSTICK', 'VOLSTICK', 'STICK', 'DOTLINE', 'NODRAW', 'DRAWNULL',
  'LINETHICK1', 'LINETHICK2', 'LINETHICK3', 'LINETHICK4', 'LINETHICK5', 'LINETHICK6', 'LINETHICK7',
]

/** 常用函数（按通达信习惯给出签名提示）；补全不替代引擎的函数表。 */
export const FORMULA_FUNCTIONS: ReadonlyArray<{ name: string; signature: string; detail: string }> = [
  { name: 'MA', signature: 'MA(X,N)', detail: '简单移动平均' },
  { name: 'EMA', signature: 'EMA(X,N)', detail: '指数移动平均' },
  { name: 'SMA', signature: 'SMA(X,N,M)', detail: '加权移动平均' },
  { name: 'DMA', signature: 'DMA(X,A)', detail: '动态移动平均' },
  { name: 'MEMA', signature: 'MEMA(X,N)', detail: '平滑移动平均' },
  { name: 'REF', signature: 'REF(X,N)', detail: 'N 根前的值' },
  { name: 'REFV', signature: 'REFV(X,N)', detail: '可变偏移回看' },
  { name: 'HHV', signature: 'HHV(X,N)', detail: 'N 根内最高值' },
  { name: 'LLV', signature: 'LLV(X,N)', detail: 'N 根内最低值' },
  { name: 'HHVBARS', signature: 'HHVBARS(X,N)', detail: '距最高值根数' },
  { name: 'LLVBARS', signature: 'LLVBARS(X,N)', detail: '距最低值根数' },
  { name: 'SUM', signature: 'SUM(X,N)', detail: 'N 根求和' },
  { name: 'COUNT', signature: 'COUNT(COND,N)', detail: 'N 根内条件成立次数' },
  { name: 'CROSS', signature: 'CROSS(A,B)', detail: 'A 上穿 B' },
  { name: 'IF', signature: 'IF(COND,A,B)', detail: '条件选择' },
  { name: 'IFF', signature: 'IFF(COND,A,B)', detail: '条件选择（同 IF）' },
  { name: 'ABS', signature: 'ABS(X)', detail: '绝对值' },
  { name: 'MAX', signature: 'MAX(A,B)', detail: '较大值' },
  { name: 'MIN', signature: 'MIN(A,B)', detail: '较小值' },
  { name: 'BETWEEN', signature: 'BETWEEN(X,A,B)', detail: '是否在区间内' },
  { name: 'STD', signature: 'STD(X,N)', detail: '估算标准差' },
  { name: 'STDP', signature: 'STDP(X,N)', detail: '总体标准差' },
  { name: 'AVEDEV', signature: 'AVEDEV(X,N)', detail: '平均绝对偏差' },
  { name: 'BARSLAST', signature: 'BARSLAST(COND)', detail: '上次条件成立至今根数' },
  { name: 'BARSSINCE', signature: 'BARSSINCE(COND)', detail: '首次成立至今根数' },
  { name: 'FILTER', signature: 'FILTER(COND,N)', detail: 'N 根内只保留首次信号' },
  { name: 'BACKSET', signature: 'BACKSET(COND,N)', detail: '条件成立后向前赋值（未来函数）' },
  { name: 'ALIGN', signature: 'ALIGN(X)', detail: '按根对齐' },
  { name: 'INTPART', signature: 'INTPART(X)', detail: '取整' },
  { name: 'ROUND', signature: 'ROUND(X,N)', detail: '四舍五入' },
  { name: 'LOG', signature: 'LOG(X)', detail: '自然对数' },
  { name: 'POW', signature: 'POW(X,N)', detail: '幂' },
  { name: 'SQRT', signature: 'SQRT(X)', detail: '平方根' },
  { name: 'SIN', signature: 'SIN(X)', detail: '正弦' },
  { name: 'COS', signature: 'COS(X)', detail: '余弦' },
  { name: 'TAN', signature: 'TAN(X)', detail: '正切' },
  { name: 'STICKLINE', signature: 'STICKLINE(COND,P1,P2,W,EMPTY)', detail: '条件柱线' },
  { name: 'DRAWTEXT', signature: 'DRAWTEXT(COND,PRICE,TEXT)', detail: '条件文字' },
  { name: 'DRAWNUMBER', signature: 'DRAWNUMBER(COND,PRICE,NUMBER,DECIMAL)', detail: '条件数字' },
  { name: 'DRAWICON', signature: 'DRAWICON(COND,PRICE,ICON)', detail: '条件图标' },
  { name: 'DRAWLINE', signature: 'DRAWLINE(C1,P1,C2,P2,EXPAND)', detail: '条件连线' },
  { name: 'FINANCE', signature: 'FINANCE(N)', detail: '财务/品种字段' },
  { name: 'CODELIKE', signature: "CODELIKE('688')", detail: '代码前缀判断' },
  { name: 'NAMELIKE', signature: "NAMELIKE('ST')", detail: '名称判断' },
  { name: 'DATE', signature: 'DATE', detail: '日期 YYYYMMDD' },
  { name: 'TIME', signature: 'TIME', detail: '时间 HHMMSS' },
  { name: 'YEAR', signature: 'YEAR', detail: '年' },
  { name: 'MONTH', signature: 'MONTH', detail: '月' },
  { name: 'DAY', signature: 'DAY', detail: '日' },
  { name: 'WEEKDAY', signature: 'WEEKDAY', detail: '星期（周日为 0）' },
  { name: 'PERIOD', signature: 'PERIOD', detail: '周期码' },
  { name: 'CURRBARSCOUNT', signature: 'CURRBARSCOUNT', detail: '距末根根数' },
  { name: 'TOTALBARSCOUNT', signature: 'TOTALBARSCOUNT', detail: '本次窗口总根数' },
]

const IDENT = /^[A-Za-z_㐀-鿿][A-Za-z0-9_㐀-鿿]*/
const NUMBER = /^\d+(?:\.\d+)?/

function tokenizeIdentifier(source: string, from: number, to: number): FormulaToken {
  const text = source.slice(from, to)
  let look = to
  while (look < source.length && /\s/.test(source[look]!)) look++
  const rest = source.slice(look)
  const upper = text.toUpperCase()
  let kind: FormulaTokenKind = 'variable'
  if (rest.startsWith('(')) kind = 'function'
  else if (rest.startsWith(':=')) kind = 'assignment'
  else if (rest.startsWith(':')) kind = 'output'
  else if (FORMULA_KEYWORDS.includes(upper)) kind = 'keyword'
  return { from, to, text, kind }
}

/** 返回覆盖整段源码的 token；空白也各占一个 token，便于高亮层直接拼回原文。 */
export function tokenizeFormula(source: string): FormulaToken[] {
  const tokens: FormulaToken[] = []
  let i = 0
  const push = (from: number, to: number, kind: FormulaTokenKind) => {
    if (to > from) tokens.push({ from, to, text: source.slice(from, to), kind })
  }
  while (i < source.length) {
    const ch = source[i]!
    if (/\s/.test(ch)) {
      let j = i + 1
      while (j < source.length && /\s/.test(source[j]!)) j++
      push(i, j, 'punctuation')
      i = j
      continue
    }
    if (ch === '{') {
      const end = source.indexOf('}', i + 1)
      const stop = end < 0 ? source.length : end + 1
      push(i, stop, 'comment')
      i = stop
      continue
    }
    if (ch === '/' && source[i + 1] === '/') {
      let j = i + 2
      while (j < source.length && source[j] !== '\n' && source[j] !== '\r') j++
      push(i, j, 'comment')
      i = j
      continue
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1
      while (j < source.length && source[j] !== ch && source[j] !== '\n' && source[j] !== '\r') j++
      if (j < source.length && source[j] === ch) j++
      push(i, j, 'literal')
      i = j
      continue
    }
    const number = NUMBER.exec(source.slice(i))
    if (number && (/\d/.test(ch) || (ch === '.' && /\d/.test(source[i + 1] ?? '')))) {
      push(i, i + number[0].length, 'number')
      i += number[0].length
      continue
    }
    const ident = IDENT.exec(source.slice(i))
    if (ident) {
      const to = i + ident[0].length
      tokens.push(tokenizeIdentifier(source, i, to))
      i = to
      continue
    }
    if ((ch === ':' && source[i + 1] === '=') || (ch === '!' && source[i + 1] === '=')) {
      push(i, i + 2, 'operator')
      i += 2
      continue
    }
    if ('+-*/<>=!'.includes(ch)) {
      push(i, i + 1, 'operator')
      i++
      continue
    }
    push(i, i + 1, 'punctuation')
    i++
  }
  return tokens
}

export interface FormulaCompletionOption {
  label: string
  type: 'function' | 'variable' | 'keyword' | 'parameter' | 'formula' | 'snippet'
  detail: string
  apply?: string
}

export interface CompletionContextWords {
  parameters?: readonly string[]
  formulas?: readonly string[]
  builtinIndicators?: readonly string[]
}

const SNIPPETS: ReadonlyArray<FormulaCompletionOption> = [
  { label: 'MA(CLOSE,5)', type: 'snippet', detail: '5 日均线', apply: 'MA(CLOSE,5)' },
  { label: 'REF(CLOSE,1)', type: 'snippet', detail: '昨收', apply: 'REF(CLOSE,1)' },
  { label: 'HHV(HIGH,20)', type: 'snippet', detail: '20 日最高', apply: 'HHV(HIGH,20)' },
  { label: 'LLV(LOW,20)', type: 'snippet', detail: '20 日最低', apply: 'LLV(LOW,20)' },
  { label: 'CROSS(A,B)', type: 'snippet', detail: '上穿条件', apply: 'CROSS(A,B)' },
  { label: 'BARSLAST(COND)', type: 'snippet', detail: '条件距今根数', apply: 'BARSLAST(COND)' },
  { label: 'STICKLINE(COND,P1,P2,W,EMPTY)', type: 'snippet', detail: '条件柱线', apply: 'STICKLINE(COND,P1,P2,W,EMPTY)' },
  { label: 'DRAWTEXT(COND,PRICE,TEXT)', type: 'snippet', detail: '条件文字', apply: 'DRAWTEXT(COND,PRICE,TEXT)' },
]

/** 补全列表按来源排序：参数、公式名、函数、变量、关键字、片段；同名只留第一个。 */
export function formulaCompletionOptions(context: CompletionContextWords = {}): FormulaCompletionOption[] {
  const options: FormulaCompletionOption[] = []
  const seen = new Set<string>()
  const add = (option: FormulaCompletionOption) => {
    const key = option.label.toUpperCase()
    if (seen.has(key)) return
    seen.add(key)
    options.push(option)
  }
  for (const name of context.parameters ?? []) add({ label: name, type: 'parameter', detail: '本公式参数' })
  for (const name of context.formulas ?? []) add({ label: name, type: 'formula', detail: '跨公式引用' })
  for (const name of context.builtinIndicators ?? []) add({ label: name, type: 'formula', detail: '内置指标引用' })
  for (const func of FORMULA_FUNCTIONS) add({ label: func.name, type: 'function', detail: func.signature + ' · ' + func.detail })
  for (const name of FORMULA_VARIABLES) add({ label: name, type: 'variable', detail: '行情字段' })
  for (const name of FORMULA_KEYWORDS) add({ label: name, type: 'keyword', detail: '关键字/样式' })
  for (const snippet of SNIPPETS) add(snippet)
  return options
}

/** CodeMirror 之外也可用的前缀过滤（大小写不敏感，中文原样匹配）。 */
export function filterCompletions(options: readonly FormulaCompletionOption[], prefix: string): FormulaCompletionOption[] {
  const needle = prefix.trim().toUpperCase()
  if (!needle) return [...options]
  return options.filter(option => option.label.toUpperCase().includes(needle))
}

export interface EditorDiagnostic {
  from: number
  to: number
  severity: 'error' | 'warning' | 'info'
  message: string
}

/**
 * 服务端校验错误 → 原文字符区间。只标记根式本身的位置；辅助公式或运行期错误
 * 没有本式行列时，不把标记硬贴到第一行。
 */
export function validationDiagnostics(source: string, result: FormulaValidationResult | null): EditorDiagnostic[] {
  if (!result || result.ok) return []
  const location = sourceLocation(source, result.error)
  if (!location) return []
  const from = Math.min(Math.max(0, location.offset), Math.max(0, source.length - 1))
  const to = Math.min(source.length, Math.max(from + 1, location.offset + 1))
  return [{ from, to, severity: 'error', message: result.error.message }]
}

/** 求值失败按物理行标注；同一行的多个原因共用一条诊断。 */
export function failureDiagnostics(source: string, failures: readonly { line: number; column?: number | null; text: string }[]): EditorDiagnostic[] {
  if (!failures.length) return []
  const byLine = new Map<number, Set<string>>()
  for (const { line, text } of failures) {
    if (!Number.isInteger(line) || line < 1) continue
    const reasons = byLine.get(line) ?? new Set<string>()
    reasons.add(text)
    byLine.set(line, reasons)
  }
  const result: EditorDiagnostic[] = []
  let start = 0, line = 1
  for (const content of source.split('\n')) {
    const messages = byLine.get(line++)
    if (messages) {
      const end = start + content.replace(/\r$/, '').length
      const to = end === start ? Math.min(source.length, start + 1) : end
      const from = to === start ? Math.max(0, start - 1) : start
      result.push({ from, to, severity: 'error', message: [...messages].join('；') })
    }
    start += content.length + 1
  }
  return result
}

/** 未来函数允许使用，但要在编辑器里明确提示；同一函数只标首次出现。 */
export function futureFunctionDiagnostics(source: string, names: readonly string[]): EditorDiagnostic[] {
  if (!names.length) return []
  const tokens = tokenizeFormula(source)
  return names.flatMap(name => {
    const token = tokens.find(t => t.kind === 'function' && t.text.toUpperCase() === name.toUpperCase())
    if (!token) return []
    return [{ from: token.from, to: token.to, severity: 'warning' as const, message: `${name} 是未来函数：允许使用，但确认前可能重绘` }]
  })
}

export function diagnosticsForSource(source: string, result: FormulaValidationResult | null, futureFunctions: readonly string[] = []): EditorDiagnostic[] {
  return [...validationDiagnostics(source, result), ...futureFunctionDiagnostics(source, futureFunctions)]
}
