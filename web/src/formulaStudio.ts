import { affectedStatements, blankRows, calculationNotices, diagnosticPosition, type BlankRow } from './formulaDiagnostics'
import type { Bar, FormulaEvaluationResult, FormulaPreviewContext, FormulaPreviewResult, FormulaUnsupportedCall, FormulaValidationError, Timeframe } from './api'
import type { FormulaChartRender } from './formulaIndicators'
import { FormulaEngine } from './formula-engine/FormulaEngine'
import { isIdentifier, isOutputDeclaration } from './formula-engine/parser/ast/nodes'
import type { MacdPoint } from './indicators'
import { plotTimestamp } from './formulaPlot'
import { scanProprietaryData } from './formula-engine/proprietaryDataScan'

/** 独立预览返回的是哪份草稿、哪个周期的求值；错误不冒充编辑器校验结果。 */
export interface StudioPreviewEvaluation {
  source: string
  dialect: import('./formula-engine/types/MarketData').FormulaDialect
  timeframe: Timeframe
  ok: boolean
  errorMessage: string | null
  diagnostics?: FormulaPreviewResult['diagnostics']
  unsupported: FormulaUnsupportedCall[]
  dependencies: FormulaPreviewResult['dependencies']
}

export const STUDIO_LIMIT = 120
export type PreviewResult = Extract<FormulaEvaluationResult, {ok:true}>
export interface StudioBar { ordinal:number; timestamp:number; bar:Bar; macd:MacdPoint }
export function buildStudioWindow(bars:readonly Bar[], reference:(all:readonly Bar[])=>MacdPoint[]): StudioBar[] {
  const macd = reference(bars), first = Math.max(0, bars.length-STUDIO_LIMIT)
  return bars.slice(first).map((bar,i) => ({bar,ordinal:first+i+1,timestamp:plotTimestamp(bar.date),macd:macd[first+i]}))
}

/** plotTimestamp identifies the plotted period (not necessarily the formula-calendar timestamp). */
export function matchesStudioAxis(result:PreviewResult, tail:readonly StudioBar[], period:Timeframe, count:number):boolean {
  if (!tail.length || result.dataSource.kind !== 'training' || result.dataSource.timeframe !== period ||
      result.dataSource.calculationBars !== count || result.bars.length !== tail.length ||
      result.outputs.some(line=>line.data.length!==tail.length)) return false
  if (!result.bars.every((b,i) => b.date===tail[i].bar.date && b.plotTimestamp===tail[i].timestamp &&
      b.up===(tail[i].bar.close>=tail[i].bar.open))) return false
  const stamps=new Set(tail.map(b=>b.timestamp))
  return stamps.size===tail.length && result.drawings.every(d=>stamps.has(d.timestamp))
}

/** Old blind sessions have no masked calendar. Until the engine can enforce that boundary, admit only
 * direct price/volume reads. No calls, helper references, parameters or date-bearing expressions. */
const disclosedFields=new Set(['OPEN','HIGH','LOW','CLOSE','O','H','L','C','VOL','V','VOLUME','AMOUNT'])
export function studioInputBlock(context:FormulaPreviewContext,source:string):string|null {
  if(!context.hasFrozenHistory) return '本局没有可核验的不可变行情快照。保留已加载行情，不叠加草稿；请在有快照的新训练中试算。'
  const at=context.observation
  if(at.status==='running' && at.blind && at.currentDate===null && at.randomMode===null){
    try {
      const ast=new FormulaEngine().parse(source.trim())
      if(ast.body.length && ast.body.every(node=>isOutputDeclaration(node) && isIdentifier(node.value) &&
        disclosedFields.has(node.value.name.toUpperCase()) && !Object.keys(node.style??{}).length)) return null
    } catch { /* validation owns parse diagnostics; an unproven expression cannot enter blind evaluation */ }
    return '存量盲训没有可用于公式的遮蔽日历。本步仅试算直接量价读数；复杂草稿和辅助公式请在非盲训练中核对。'
  }
  return null
}


// ===== V14-FORMULA-01：公式失败的可见原因（训练图窗格） =====

/** 训练图窗格与公式的绑定：主图一条，副图三槽位各一条。 */
export interface FormulaPaneBinding { pane: 'main' | 'sub'; slot: number | null; formulaId: number }
/** 窗格选择的结构化视图（与 chartIndicators 的 ChartPaneSelection 兼容）。 */
export interface FormulaPaneSelectionLike {
  main: { kind: string; formulaId?: number }
  sub: readonly { kind: string; formulaId?: number }[]
}

/** 当前窗格挂着的公式（内置指标与空槽位不产生失败提示）。 */
export function formulaPaneBindings(selection: FormulaPaneSelectionLike | null | undefined): FormulaPaneBinding[] {
  if (!selection) return []
  const bindings: FormulaPaneBinding[] = []
  const main = selection.main
  if (main && main.kind === 'formula' && typeof main.formulaId === 'number') {
    bindings.push({ pane: 'main', slot: null, formulaId: main.formulaId })
  }
  selection.sub?.forEach((item, slot) => {
    if (item && item.kind === 'formula' && typeof item.formulaId === 'number') {
      bindings.push({ pane: 'sub', slot, formulaId: item.formulaId })
    }
  })
  return bindings
}

interface PaneDiagnosticContent {
  headline: string
  details: string[]
  guidance: string
}
export interface FormulaPaneFailure extends PaneDiagnosticContent {
  /** 窗格键：主图 'main'，副图 'sub:<槽位>'。 */
  key: string
  pane: 'main' | 'sub'
  slot: number | null
  formulaId: number
  formulaName: string
  /** 阻断求值的缺项字段名（unavailable／unsupported）：firstMissing 置首，其余保持依赖报告顺序。 */
  missing: string[]
  /** 非阻断的证据提示字段名（unverified／undetermined）：不阻断求值，只说明证据尚不充分。 */
  notes: string[]
  /** 人话原因：哪条公式、权威求值错误、缺项与提示。 */
  text: string
}

/** 真正让公式算不出来的缺项状态：缺数据（unavailable）或引擎未实现（unsupported）。 */
const BLOCKING_DEPENDENCY_STATES = new Set(['unavailable', 'unsupported'])
/** 证据状态：只是还没有证据，不阻断求值，不能混进缺项清单。 */
const EVIDENCE_DEPENDENCY_STATES = new Set(['unverified', 'undetermined'])
/** 提示里逐条列出的项数上限：其余只报总数，保证文案长度有界、不盖住主图。 */
const LISTED_FIELD_LIMIT = 5

/** 清单文案：逐条列出前几项及其原因，其余只报总数。 */
function describeFields(items: readonly { field: string; reason: string }[]): string {
  const listed = items.slice(0, LISTED_FIELD_LIMIT).map(item => item.field + '（' + item.reason + '）').join('；')
  return items.length > LISTED_FIELD_LIMIT ? listed + '…等 ' + items.length + ' 项' : listed
}

/** 求值失败的挂载公式：必须在窗格里留下可见原因（哪条公式、权威错误、哪些缺项），不得静默无显示。 */
export function formulaPaneFailures(bindings: readonly FormulaPaneBinding[], renders: readonly FormulaChartRender[]): FormulaPaneFailure[] {
  const byId = new Map(renders.map(render => [render.id, render]))
  const failures: FormulaPaneFailure[] = []
  for (const binding of bindings) {
    const render = byId.get(binding.formulaId)
    if (!render || !render.error) continue
    const items = render.dependencies?.items ?? []
    // 缺项只算真正阻断求值的项；证据不足的项单独归为提示，不混进缺项。
    const blocking = items.filter(item => BLOCKING_DEPENDENCY_STATES.has(item.state))
    // 权威首缺置首，其余保持依赖报告的既有顺序（不改报告本身的排序口径）。
    const lead = render.dependencies?.firstMissing
    const first = lead ? blocking.find(item => item.field === lead) : undefined
    const missing = first ? [first, ...blocking.filter(item => item !== first)] : blocking
    const notes = items.filter(item => EVIDENCE_DEPENDENCY_STATES.has(item.state))
    const paneLabel = binding.pane === 'main' ? '主图' : '副图 ' + ((binding.slot ?? 0) + 1)
    // 权威原因（真实求值错误）恒在最前，缺项清单只是补充说明。
    const problem = render.diagnostics?.find(d => d.severity === 'error')
    const parts = [paneLabel + '：' + render.error]
    if (problem) parts.push(diagnosticPosition(problem) + '，' + problem.fix)
    if (missing.length) parts.push('缺项：' + describeFields(missing))
    if (notes.length) parts.push('提示：' + describeFields(notes))
    failures.push({
      key: binding.pane === 'main' ? 'main' : 'sub:' + binding.slot,
      pane: binding.pane,
      slot: binding.slot,
      formulaId: binding.formulaId,
      formulaName: render.name,
      missing: missing.map(item => item.field),
      notes: notes.map(item => item.field),
      headline: paneLabel + ' · 公式求值失败',
      details: [render.error, ...(problem ? [diagnosticPosition(problem) + '，' + problem.fix] : []), ...missing.map(i => '缺项：' + i.field + ' · ' + i.reason), ...notes.map(i => '提示：' + i.field + ' · ' + i.reason)],
      guidance: '请在工作台检查公式和所需数据，修正后重新预览。',
      text: parts.join('；'),
    })
  }
  return failures
}

export interface FormulaPaneNotice extends PaneDiagnosticContent {
  /** 窗格键：主图 'main'，副图 'sub:<槽位>'。 */
  key: string
  pane: 'main' | 'sub'
  slot: number | null
  formulaId: number
  formulaName: string
  /** 按行提示：这些行整行留空，其余语句照常出图。 */
  items: Array<{ name: string; line: number | null; reason: string; kind?: FormulaUnsupportedCall['kind']; upstreamLine?: number | null }>
  /** 人话提示：哪条公式、哪几行不生效、为什么、可以怎么办。 */
  text: string
}

/**
 * V14-FORMULA-10：挂载公式含「本机取不到」的专有数据调用时，公式不再整体失败——
 * 这些行整行留空，其余语句照常出图。窗格里必须留下常驻可见的按行提示，不得静默留空。
 * 求值失败的公式仍由 formulaPaneFailures 承担；两者互斥（同一条渲染要么失败要么出图）。
 */
export function formulaPaneNotices(bindings: readonly FormulaPaneBinding[], renders: readonly FormulaChartRender[]): FormulaPaneNotice[] {
  const byId = new Map(renders.map(render => [render.id, render]))
  const notices: FormulaPaneNotice[] = []
  for (const binding of bindings) {
    const render = byId.get(binding.formulaId)
    if (!render || render.error) continue
    const notes = calculationNotices(render.diagnostics)
    const calls = blankRows(render.unsupported, render.diagnostics)
    for (const d of notes) calls.push({ name: d.span.source === 'main' ? '计算' : d.span.source,
      line: d.span.start.line, column: d.span.start.column, reason: d.message + d.fix, kind: 'runtime',
      ...(d.statement ? { statementKey: `${d.statement.source}:${d.statement.start.offset}` } : {}) })
    const count = affectedStatements(calls).length
    if (calls.length === 0) continue
    const paneLabel = binding.pane === 'main' ? '主图' : '副图 ' + ((binding.slot ?? 0) + 1)
    const listed = calls.slice(0, LISTED_FIELD_LIMIT)
      .map(call => call.name + (call.line === null ? '' : '（第 ' + call.line + ' 行）') + '：' + call.reason)
      .join('；')
    const tail = calls.length > LISTED_FIELD_LIMIT ? '…等 ' + calls.length + ' 处' : ''
    // V14-FORMULA-CTX-01：运行期出错与受上游影响的行不能劝用户「删掉」——要改的是公式本身。
    const needsFix = calls.some(call => call.kind === 'runtime' || call.kind === 'downstream')
    const guidance = notes.length ? '请检查提示中的计算条件，其余位置照常出图。' : needsFix ? '请修正出错的那几行（未定义变量、拼写或本机取不到的上下文数据），其余语句照常出图。'
      : '可以删掉或注释掉这些行，其余语句照常出图。'
    notices.push({
      key: binding.pane === 'main' ? 'main' : 'sub:' + binding.slot,
      pane: binding.pane,
      slot: binding.slot,
      formulaId: binding.formulaId,
      formulaName: render.name,
      headline: paneLabel + ' · ' + count + (notes.length ? ' 行有提示' : ' 行不生效'),
      details: calls.map(call => (call.line === null ? '位置未知' : '第 ' + call.line + ' 行') + ' · ' + call.name + '：' + call.reason),
      guidance,
      items: calls.map(call => ({
        name: call.name, line: call.line, reason: call.reason,
        ...(call.kind ? { kind: call.kind } : {}),
        ...(call.upstreamLine === undefined ? {} : { upstreamLine: call.upstreamLine }),
      })),
      text: paneLabel + '：公式「' + render.name + '」有 ' + count + ' 行'
        + (notes.length ? '有计算提示：' : needsFix ? '出错或受上游影响、已留空：' : '不生效、已留空：') + listed + tail
        + (notes.length ? '' : '；' + guidance),
    })
  }
  return notices
}

// ===== V14-FORMULA-10：通达信专有数据调用检出（提示级；不改源码、不写公式库；不拦截预览按钮） =====

export interface StudioProprietaryHint {
  key: string
  name: string
  category: string
  line: number
  column: number
  from: number
  to: number
  /** 人话提示：这一行不生效、可以删掉或注释掉、为什么。 */
  text: string
}

/** 源码里的专有数据调用；编辑器按区间标注，检查器按行列列出，点击可定位。 */
export function studioProprietaryHints(source: string): StudioProprietaryHint[] {
  return scanProprietaryData(source).map(finding => ({
    key: [finding.name, finding.from, finding.to].join('/'),
    name: finding.name,
    category: finding.category,
    line: finding.line,
    column: finding.column,
    from: finding.from,
    to: finding.to,
    // Static scanning cannot know which branches contribute to the result.
    text: finding.category === 'finance-dynamic-id' ? 'FINANCE 的编号需要使用固定的非负整数。'
      : `${finding.name} 在本机不可用。请通过预览检查对输出的影响。`,
  }))
}

// ===== V14-FORMULA-CTX-01：预览结果里的按行失败 → 编辑器标注与问题列表 =====

export type StudioFailureKind = NonNullable<FormulaUnsupportedCall['kind']>

export interface StudioFailureLine {
  key: string
  statementKey?: string
  from?: number
  to?: number
  kind: StudioFailureKind
  name: string
  /** 换算到编辑器原文的行号；无法定位时为 null。 */
  line: number | null
  column: number | null
  /** 上游出错行（编辑器行号）；非 downstream 时为 null。 */
  upstreamLine: number | null
  reason: string
  /** 问题列表里的人话文案。 */
  text: string
}

/** 预览已确认留空的行，按服务端去首尾空白前的原文换算。专有数据静态提示不等于已求值失败。 */
export function studioFailureLines(raw: string, calls: readonly BlankRow[] | null | undefined): StudioFailureLine[] {
  const normalized = raw.replace(/\r\n?/g, '\n')
  const leading = normalized.slice(0, normalized.length - normalized.trimStart().length)
  const shift = leading.split('\n').length - 1, firstIndent = leading.length - leading.lastIndexOf('\n') - 1
  const total = normalized.split('\n').length
  const editorLine = (line: number | null | undefined) =>
    line != null && Number.isInteger(line) && line >= 1 && line + shift <= total ? line + shift : null
  return (calls ?? []).map((call, index) => {
    const kind = call.kind ?? 'unsupported'
    const span = call.draftSpan
    const line = span?.start.line ?? editorLine(call.line)
    const upstreamLine = kind === 'downstream' ? editorLine(call.upstreamLine) : null
    const positionKey = line === null ? ['unknown', index] : [call.line, call.column ?? '']
    const text = kind === 'downstream'
      ? `${call.name} 引用了${upstreamLine === null ? '上游出错行' : `第 ${upstreamLine} 行`}的结果，跟着留空`
      : kind === 'unsupported' ? `${call.name} 在本机不支持：${call.reason}（这一行已留空）`
        : `${call.name} 计算出错：${call.reason}（这一行已留空，其余语句照常计算）`
    return {
      key: [kind, call.name, ...positionKey].join('/'),
      kind,
      name: call.name,
      line,
      column: span?.start.column ?? (line === null || call.column === null ? null : call.column + (call.line === 1 ? firstIndent : 0)),
      ...(span ? { from: span.start.offset, to: span.end.offset } : {}),
      ...(call.statementKey ? { statementKey: call.statementKey } : {}),
      upstreamLine,
      reason: call.reason,
      text: line === null ? `位置未知 · ${text}` : text,
    }
  })
}

export interface StudioUnrenderableSummary { lines: number; located: number; unknown: number }

/** Count affected statements; independent errors keep their own clickable token. */
export function studioUnrenderableSummary(items: readonly Pick<StudioFailureLine, 'line' | 'statementKey'>[]): StudioUnrenderableSummary {
  const statements = affectedStatements(items)
  const located = statements.filter(item => item.line !== null).length
  return { lines: statements.length, located, unknown: statements.length - located }
}

export interface SourceLocation { line:number; column:number; offset:number }
/** validateSource strips BOM/outer whitespace. Translate its 1-based UTF-16 locations back into the native textarea (LF). */
export function sourceLocation(raw:string, error?:FormulaValidationError): SourceLocation|null {
  if (!error || error.kind==='runtime' || !Number.isInteger(error.line) || !Number.isInteger(error.column)) return null
  const line=error.line!, col=error.column!, text=raw.replace(/\r\n?/g,'\n'), trimmed=text.trim(), lines=trimmed.split('\n')
  if (!trimmed || line<1 || line>lines.length || col<1 || col>lines[line-1].length+1) return null
  let offset=text.length-text.trimStart().length+col-1
  for(let i=0;i<line-1;i++) offset+=lines[i].length+1
  const prefix=text.slice(0,offset)
  return {line:prefix.split('\n').length,column:offset-prefix.lastIndexOf('\n'),offset}
}
