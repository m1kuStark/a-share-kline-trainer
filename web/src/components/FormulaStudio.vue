<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  createFormula, deleteFormula, evaluateFormula, fetchActiveTraining, fetchFormulas, formulaDisclosureOf,
  hasPendingFormulaWrite, searchStocks, updateFormula, validateFormula,
  type FormulaPreviewContext, type FormulaValidationResult, type FormulaView, type Stock,
} from '../api'
import type { FormulaParameterDefinition } from '../formula-engine/parameters'
import type { FormulaDialect } from '../formula-engine/types/MarketData'
import { scanFutureFunctions } from '../formula-engine/futureFunctions'
import { blankRows, calculationNotices, diagnosticPosition } from '../formulaDiagnostics'
import { sourceLocation, studioFailureLines, studioProprietaryHints, studioUnrenderableSummary, type StudioFailureLine, type StudioPreviewEvaluation } from '../formulaStudio'
import { failureDiagnostics, tokenizeFormula, validationDiagnostics } from '../formulaEditorLanguage'
import { offsetToLineColumn, scanFullWidthPunctuation } from '../formulaSourceIssues'
import { previewHighlight, previewParameters, type PreviewLegendBadge, type PreviewParameter } from '../formulaOutputMap'
import { resolvePreviewSecurity } from '../formulaIndicators'
import { appMaSettings, MA_MAX_PERIOD, MA_PRESETS, maPreset, maValidationError, saveMaSettings, type MaSettings } from '../maSettings'
import { applyFormulaQuickFix, formulaQuickFixes, type FormulaQuickFix } from '../formulaQuickFix'
import { formulaLibrary as items } from '../formulaLibraryChanges'
import { formulaStudioOpen } from '../formulaStudioPanel'
import { showToast } from '../toast'
import { displayError } from '../errorText'
import FormulaCodeEditor from './FormulaCodeEditor.vue'
import FormulaMigrationPrompt from './FormulaMigrationPrompt.vue'
import FormulaPreviewWindow from './FormulaPreviewWindow.vue'

const props = withDefaults(defineProps<{
  chartContext?: FormulaPreviewContext | null
  initialFormulaId?: number | null
  /** 通达信导出对照仅在非训练场景开放：训练中不得读取外部导出文件。 */
  exportAllowed?: boolean
}>(), { chartContext: undefined, initialFormulaId: null, exportAllowed: false })
defineEmits<{ close: [] }>()

type Placement = 'main' | 'sub'
type ParameterDraft = { id: number; name: string; min: number | ''; max: number | ''; defaultValue: number | ''; trial: number | '' }
type ConsoleTab = 'problems' | 'details' | 'export' | 'ma'
const definitionFields = [['min', '最小值'], ['max', '最大值'], ['defaultValue', '缺省值']] as const
const periodName = { '1D': '日K', '1W': '周K', '1M': '月K' } as const
const exportTool = defineAsyncComponent(() => import('./FormulaExportCompare.vue'))

const editor = ref<InstanceType<typeof FormulaCodeEditor> | null>(null)
const loading = ref(false)
const busy = ref(false)
const validating = ref(false)
const error = ref('')
const saveMessage = ref('')
const confirmDelete = ref(false)
const selectedId = ref<number | null>(null)
const query = ref('')
const libraryFilter = ref<'all' | 'main' | 'sub'>('all')
const consoleTab = ref<ConsoleTab>('problems')
const cursor = ref({ line: 1, column: 1 })
const validation = ref<FormulaValidationResult | null>(null)
const sourceWarnings = ref<string[]>([])
const hoveredParameter = ref<string | null>(null)
const parameterRows = ref<ParameterDraft[]>([])
const form = ref<{ name: string; description: string; placement: Placement; dialect: FormulaDialect; source: string; enabled: boolean }>({
  name: '', description: '', placement: 'sub', dialect: 'trainer-legacy', source: '', enabled: true,
})
// 只向引导公开阶段，不暴露用户源码。后台的自动校验不能替代用户点「校验」。
const guideNew = ref(false)
const guideChecked = ref(false)
let nextParameterId = 0
let listVersion = 0
let validationVersion = 0
let autoValidateTimer: ReturnType<typeof setTimeout> | null = null

const isBuiltin = computed(() => items.value.find(item => item.id === selectedId.value)?.builtin ?? false)
const canEditSource = computed(() => !busy.value && !isBuiltin.value)
const contextual = computed(() => props.chartContext !== undefined && props.chartContext !== null)
const exportAllowed = computed(() => props.exportAllowed)
const contextLabel = computed(() => {
  const ctx = props.chartContext
  if (!ctx) return '首页 · 独立预览'
  return `训练 ${ctx.trainingId} · ${periodName[ctx.timeframe]} · 已披露到${ctx.hideDates ? '隐藏日期' : (ctx.observation.currentDate ?? '本步')}`
})
const formulaNames = computed(() => items.value
  .filter(item => !item.builtin && /^[A-Za-z_][A-Za-z0-9_]*$/.test(item.name))
  .map(item => item.name))
const parameterNames = computed(() => parameterRows.value.map(row => row.name.trim()).filter(Boolean))
// 参数图例（V14-PREVIEW-01 / V14-PREVIEW-MERGE-01）：只按源码静态推导——工作台已没有小窗画布，
// 图例不再依赖任何求值结果，颜色与独立预览窗的画笔同源（plotOutputColors）。
const previewParameterList = computed(() => previewParameters(form.value.source, null))
// 图例色块：单色项给画笔实际着色；逐根按方向着色的项给涨/跌双色块；不绘制的项不给颜色。
function parameterSwatch(parameter: PreviewParameter): Record<string, string> {
  if (parameter.directionColors) {
    const up = parameter.directionColors[0]
    const down = parameter.directionColors[1]
    return { background: 'linear-gradient(90deg, ' + up + ' 50%, ' + down + ' 50%)' }
  }
  return parameter.color ? { background: parameter.color } : {}
}
// 图例角标文案：语义在模型里（PreviewLegendBadge），文案在界面。
const LEGEND_BADGE_TEXT: Record<PreviewLegendBadge, string> = {
  'bar-direction': '按涨跌着色',
  'icon-direction': '按图标方向着色',
  'not-drawn': '不绘制',
}
function badgeText(parameter: PreviewParameter): string {
  return parameter.badge ? LEGEND_BADGE_TEXT[parameter.badge] : ''
}
// 悬停（或键盘聚焦）某个图例项时，代码区高亮该输出名的声明处。
const editorHighlight = computed(() => previewHighlight(previewParameterList.value, hoveredParameter.value))
interface StudioProblem {
  key: string
  severity: 'error' | 'warning' | 'info'
  message: string
  summary?: string
  line?: number | null; column?: number | null; from?: number; to?: number
}
const lastPreview = ref<StudioPreviewEvaluation | null>(null)
const failureLines = computed(() => studioFailureLines(form.value.source,
  blankRows(lastPreview.value?.unsupported, lastPreview.value?.diagnostics, true)))
const failureSummary = computed(() => studioUnrenderableSummary(failureLines.value))
const locatedFailureLines = computed(() => failureLines.value.filter(
  (failure): failure is StudioFailureLine & { line: number } => failure.line !== null,
))
function onEvaluated(payload: StudioPreviewEvaluation): void {
  if (payload.source !== form.value.source || payload.dialect !== form.value.dialect) return
  lastPreview.value = payload
  if (payload.diagnostics?.some(d => d.stage === 'parameters' && d.severity === 'error')) consoleTab.value = 'details'
  else if (failureSummary.value.lines || !payload.ok) consoleTab.value = 'problems'
}
// 均线设置区（2026-12-05 用户拍板：训练页不再提供 MA 设置按钮，均线在公式管理器里改）
const maDraft = ref<MaSettings>({ version: 1, lines: appMaSettings.value.lines.map(line => ({ ...line })) })
const maError = ref('')
watch(appMaSettings, value => { maDraft.value = { version: 1, lines: value.lines.map(line => ({ ...line })) } }, { deep: true })
function applyMaPreset(periods: readonly number[]): void { maDraft.value = maPreset(periods); maError.value = '' }
function saveMa(): void {
  const problem = maValidationError(maDraft.value)
  if (problem) { maError.value = problem; return }
  try {
    saveMaSettings({ version: 1, lines: maDraft.value.lines.map(line => ({ period: Number(line.period), color: line.color })) })
    maError.value = ''
    showToast('已保存，图表已更新')
  } catch (failure) {
    maError.value = displayError(failure, '无法保存均线设置')
  }
}
// 一键修复：只改编辑器内容（可撤销），不写公式库。
// V14-FORMULA-10：专有数据调用检出（独立分组、提示级；不改源码、不写公式库；不拦截预览按钮，预览结果由解释器按未知函数报错）。
const proprietaryHints = computed(() => studioProprietaryHints(form.value.source))
const proprietaryRanges = computed(() => proprietaryHints.value.map(hint => ({ from: hint.from, to: hint.to })))
function locateProprietary(hint: { line: number; column: number }): void {
  editor.value?.locate(hint.line, hint.column)
}
const quickFixes = computed(() => formulaQuickFixes(form.value.source).map(fix => ({ ...fix, ...offsetToLineColumn(form.value.source, fix.from) })))
function applyQuickFix(fix: FormulaQuickFix): void {
  if (editor.value) { editor.value?.applyEdit(fix.from, fix.to, fix.replaceWith ?? fix.insert ?? ''); return }
  form.value.source = applyFormulaQuickFix(form.value.source, fix)
}
const punctuation = computed<StudioProblem[]>(() => scanFullWidthPunctuation(form.value.source).map(issue => ({
  ...issue, key: 'punct:' + issue.from,
  message: `第 ${issue.line} 行第 ${issue.column} 列的全角${issue.name}${issue.zone === 'code'
    ? '不能用于代码，请改成半角' : '在' + (issue.zone === 'string' ? '字符串' : '注释') + '内，只影响显示文字，不影响语法与渲染'}`,
})))
const sourceProblems = computed<StudioProblem[]>(() => {
  const result = validation.value
  if (!result || result.ok) return punctuation.value
  // The punctuation scanner has a more specific suggestion at the same position.
  const errors = result.diagnostics?.filter(item => item.severity === 'error')
  if (errors?.length) {
    const seen = new Set(punctuation.value.filter(issue => issue.severity === 'error').map(issue => issue.from))
    return [...errors.filter(d => !seen.has(d.span.start.offset)).map(diagnosticProblem), ...punctuation.value]
  }
  const at = sourceLocation(form.value.source, result.error)
  if (punctuation.value.some(issue => issue.severity === 'error' && issue.from === at?.offset)) return punctuation.value
  const message = at ? result.error.message.replace(/（第 \d+ 行第 \d+ 列）/, `（第 ${at.line} 行第 ${at.column} 列）`) : result.error.message
  return [{ key: 'syntax', severity: 'error', from: at?.offset, line: at?.line, column: at?.column, message }, ...punctuation.value]
})
const futureProblems = computed<StudioProblem[]>(() => {
  const checked = validation.value?.diagnostics?.filter(d => d.code === 'LOOK006')
  if (checked?.length) return checked.map(diagnosticProblem)
  const names = safeFutureFunctions(form.value.source)
  const tokens = names.length ? tokenizeFormula(form.value.source) : []
  return names.map(name => {
    const token = tokens.find(t => t.kind === 'function' && t.text.toUpperCase() === name)
    return { key: 'future:' + name, severity: 'warning', message: `${name} 是未来函数，确认前可能重绘；允许使用。`,
      ...(token ? { from: token.from, to: token.to, ...offsetToLineColumn(form.value.source, token.from) } : {}) }
  })
})
const otherWarnings = computed(() => [...new Set(sourceWarnings.value.filter(w => !w.startsWith('检测到全角标点')))])
function diagnosticProblem(d: import('../api').FormulaDiagnostic): StudioProblem {
  const { start, end, source } = d.span
  const location = source === 'main' ? { from: start.offset, to: end.offset, line: start.line, column: start.column } : {}
  return { key: [d.code, source, start.offset].join(':'), severity: d.severity, ...location,
    summary: source === 'main' ? d.message : undefined,
    message: (source === 'main' ? '' : diagnosticPosition(d) + '：') + d.message + ' ' + d.fix }
}
const additionalProblems = computed(() => [
  ...(validation.value?.diagnostics ?? []).filter(d => d.severity !== 'error' && d.code !== 'LOOK006' &&
    !lastPreview.value?.diagnostics?.some(p => p.code === d.code && p.severity === 'error' && p.span.start.offset === d.span.start.offset)),
  ...calculationNotices(lastPreview.value?.diagnostics),
].map(diagnosticProblem))
const previewProblem = computed<StudioProblem[]>(() => {
  const result = lastPreview.value
  if (!result || result.ok) return []
  const d = result.diagnostics?.find(item => item.severity === 'error')
  return [d ? diagnosticProblem(d) : { key: 'preview-error', severity: 'error', message: '预览失败：' + result.errorMessage }]
})
const problems = computed<StudioProblem[]>(() => [
  ...sourceProblems.value, ...futureProblems.value,
  ...failureLines.value.map(f => ({ key: 'preview:' + f.key, severity: 'error' as const, message: f.text, summary: f.line && f.kind !== 'downstream' ? f.reason : undefined, line: f.line, column: f.column, from: f.from, to: f.to })),
  ...previewProblem.value, ...additionalProblems.value,
  ...otherWarnings.value.map(message => ({ key: 'warning:' + message, severity: 'warning' as const, message })),
])
const severityLabels = { error: '错误', warning: '警告', info: '信息' } as const
const problemGroups = computed(() => (['error', 'warning', 'info'] as const).map(level => ({
  level, label: severityLabels[level], rows: problems.value.filter(p => p.severity === level),
})).filter(group => group.rows.length))
const diagnostics = computed(() => [
  ...(validation.value?.diagnostics?.some(d => d.severity === 'error') ? [] : validationDiagnostics(form.value.source, validation.value)),
  ...[...sourceProblems.value, ...futureProblems.value, ...additionalProblems.value, ...previewProblem.value].flatMap(p => p.from !== undefined && p.to !== undefined
    ? [{ from: p.from, to: p.to, severity: p.severity, message: p.message }] : []),
  ...locatedFailureLines.value.flatMap(f => f.from !== undefined && f.to !== undefined
    ? [{ from: f.from, to: f.to, severity: 'error' as const, message: f.text }] : []),
  ...failureDiagnostics(form.value.source, locatedFailureLines.value.filter(f => f.from === undefined)),
])
const syntaxErrors = computed(() => sourceProblems.value.filter(p => p.severity === 'error').length)
const hintCount = computed(() => problems.value.filter(p => p.severity === 'warning').length)
const validationState = computed<'checking' | 'idle' | 'error' | 'warn' | 'ok'>(() => {
  if (failureSummary.value.lines) return 'error'
  if (validating.value) return 'checking'
  if (!form.value.source.trim()) return 'idle'
  if (syntaxErrors.value || lastPreview.value?.ok === false) return 'error'
  if (!validation.value?.ok && !lastPreview.value?.ok) return 'idle'
  return hintCount.value ? 'warn' : 'ok'
})
const validationSummary = computed(() => {
  if (validationState.value === 'checking') return '正在检查语法…'
  if (validationState.value === 'idle') return form.value.source.trim() ? '尚未校验' : '等待输入'
  if (syntaxErrors.value) return `语法未通过（${syntaxErrors.value} 处错误）`
  const { lines, unknown } = failureSummary.value
  if (lines) return `语法可解析 · ${lines} 行无法渲染` + (unknown ? `（${unknown} 行位置未知）` : '')
  if (lastPreview.value?.ok === false) return '预览失败 · 请查看问题列表'
  return hintCount.value ? `语法通过 · ${hintCount.value} 处提示` : '语法通过'
})
const libraryCounts = computed(() => ({
  main: items.value.filter(item => item.placement === 'main').length,
  sub: items.value.filter(item => item.placement === 'sub').length,
}))
const filteredItems = computed(() => {
  const needle = query.value.trim().toLowerCase()
  return items.value.filter(item =>
    (libraryFilter.value === 'all' || item.placement === libraryFilter.value) &&
    (!needle || item.name.toLowerCase().includes(needle) || item.description.toLowerCase().includes(needle)))
})
const groupedItems = computed(() => [
  { key: 'main', label: '主图公式', hint: '叠加在 K 线上', items: filteredItems.value.filter(item => item.placement === 'main') },
  { key: 'sub', label: '副图公式', hint: '独立窗格', items: filteredItems.value.filter(item => item.placement === 'sub') },
].filter(group => group.items.length))
const currentNode = computed(() => items.value.find(item => item.id === selectedId.value) ?? null)
const dirty = computed(() => {
  const item = currentNode.value
  if (!item) return form.value.name.trim() !== '' || form.value.source.trim() !== ''
  return item.name !== form.value.name || item.description !== form.value.description ||
    item.placement !== form.value.placement || item.source !== form.value.source ||
    (item.dialect ?? 'trainer-legacy') !== form.value.dialect || item.enabled !== form.value.enabled ||
    JSON.stringify((item.parameters ?? []).map(({ name, min, max, defaultValue }) => ({ name, min, max, defaultValue }))) !==
      JSON.stringify(parameterRows.value.map(({ name, min, max, defaultValue }) => ({ name, min, max, defaultValue })))
})
const exportDraft = computed(() => ({
  name: form.value.name,
  source: form.value.source,
  parameters: parameterRows.value.map(({ name, min, max, defaultValue, trial }) => ({ name, min, max, defaultValue, trial })),
}))
function safeFutureFunctions(source: string): string[] {
  try { return scanFutureFunctions(source) } catch { return [] }
}
function messageOf(failure: unknown): string {
  return displayError(failure, '请求失败')
}

function resetTransientState(): void {
  guideChecked.value = false
  validationVersion++
  validating.value = false
  validation.value = null
  sourceWarnings.value = []
  error.value = ''
  saveMessage.value = ''
  confirmDelete.value = false
}
function updateSource(text: string): void {
  form.value.source = text
  resetTransientState()
  scheduleAutoValidate()
}
function addParameter(): void {
  parameterRows.value.push({ id: ++nextParameterId, name: '', min: '', max: '', defaultValue: '', trial: '' })
  resetTransientState()
}
function removeParameter(id: number): void {
  parameterRows.value = parameterRows.value.filter(row => row.id !== id)
  resetTransientState()
}
function parameterDefinitions(): FormulaParameterDefinition[] {
  return parameterRows.value.map((row, index) => {
    const name = row.name.trim()
    if (!name) throw new Error(`第 ${index + 1} 个参数需要名称`)
    if (row.min === '' || row.max === '' || row.defaultValue === '') throw new Error(`参数 ${name} 需要填写最小值、最大值和缺省值`)
    return { name, min: row.min, max: row.max, defaultValue: row.defaultValue }
  })
}
async function load(): Promise<void> {
  const version = ++listVersion
  loading.value = true
  error.value = ''
  try {
    await fetchFormulas()
    if (version !== listVersion) return
    const wanted = props.initialFormulaId != null ? items.value.find(item => item.id === props.initialFormulaId) : null
    const first = wanted ?? items.value.find(item => !item.builtin && item.enabled) ?? items.value[0]
    if (first) select(first)
  } catch (failure) {
    if (version === listVersion) error.value = messageOf(failure)
  } finally {
    if (version === listVersion) loading.value = false
  }
}
function select(item: FormulaView): void {
  if (hasPendingFormulaWrite(item.id)) return
  guideNew.value = false
  selectedId.value = item.id
  form.value = {
    name: item.name, description: item.description, placement: item.placement,
    dialect: item.dialect ?? 'trainer-legacy', source: item.source, enabled: item.enabled,
  }
  parameterRows.value = (item.parameters ?? []).map(parameter => ({ ...parameter, id: ++nextParameterId, trial: '' }))
  resetTransientState()
  nextTick(() => { if (formulaStudioOpen.value) editor.value?.focus() })
}
function startNew(placement: Placement): void {
  guideNew.value = true
  selectedId.value = null
  form.value = { name: '', description: '', placement, dialect: 'trainer-legacy', source: '', enabled: true }
  parameterRows.value = []
  resetTransientState()
  consoleTab.value = 'details'
  nextTick(() => { if (formulaStudioOpen.value) editor.value?.focus() })
}
function scheduleAutoValidate(): void {
  if (autoValidateTimer) clearTimeout(autoValidateTimer)
  if (isBuiltin.value || form.value.source.trim() === '') return
  autoValidateTimer = setTimeout(() => { void runValidate(true) }, 650)
}
async function runValidate(silent = false): Promise<void> {
  if (autoValidateTimer) { clearTimeout(autoValidateTimer); autoValidateTimer = null }
  if (form.value.source.trim() === '') {
    if (!silent) validation.value = { ok: false, error: { kind: 'parser', message: '公式源码不能为空' }, warnings: [] }
    return
  }
  const version = ++validationVersion
  validating.value = true
  if (!silent) error.value = ''
  try {
    const result = await validateFormula(form.value.source, parameterDefinitions(), form.value.dialect)
    if (version !== validationVersion) return
    validation.value = result
    if (!silent) guideChecked.value = result.ok
    sourceWarnings.value = result.warnings
    if (!result.ok) consoleTab.value = 'problems'
  } catch (failure) {
    if (version !== validationVersion) return
    const message = messageOf(failure)
    validation.value = { ok: false, error: { kind: 'runtime', message }, warnings: [] }
    if (!silent) error.value = message
  } finally {
    if (version === validationVersion) validating.value = false
  }
}
async function save(): Promise<void> {
  if (form.value.source.trim() === '') return
  busy.value = true
  error.value = ''
  saveMessage.value = ''
  try {
    const payload = {
      description: form.value.description.trim(),
      placement: form.value.placement,
      enabled: form.value.enabled,
      ...(!isBuiltin.value ? { name: form.value.name.trim(), source: form.value.source, parameters: parameterDefinitions(), dialect: form.value.dialect } : {}),
    }
    const currentId = selectedId.value
    const creating = currentId === null
    const saved = currentId === null
      ? await createFormula({ ...payload, name: form.value.name.trim(), source: form.value.source })
      : await updateFormula(currentId, payload)
    selectedId.value = saved.id
    sourceWarnings.value = saved.warnings ?? []
    validation.value = { ok: true, futureFunctions: saved.futureFunctions, warnings: sourceWarnings.value }
    saveMessage.value = creating ? '已保存新公式' : '已保存修改'
    await fetchFormulas()
    confirmDelete.value = false
  } catch (failure) {
    error.value = messageOf(failure)
  } finally {
    busy.value = false
  }
}
async function remove(): Promise<void> {
  const currentId = selectedId.value
  if (currentId === null) return
  if (!confirmDelete.value) {
    confirmDelete.value = true
    saveMessage.value = '再次点击「删除」确认删除该公式（不影响训练数据）'
    return
  }
  busy.value = true
  error.value = ''
  try {
    await deleteFormula(currentId)
    startNew(form.value.placement)
    saveMessage.value = '已删除公式'
  } catch (failure) {
    error.value = messageOf(failure)
  } finally {
    busy.value = false
  }
}
function locateProblem(problem: Pick<StudioProblem, 'from' | 'line' | 'column'>): void {
  if (problem.from !== undefined) editor.value?.locateOffset(problem.from)
  else if (problem.line != null) editor.value?.locate(problem.line, problem.column ?? 1)
}
function onCursor(line: number, column: number): void {
  cursor.value = { line, column }
}
watch([() => form.value.source, () => form.value.dialect, selectedId], () => { lastPreview.value = null }, { flush: 'sync' })
watch(() => form.value.dialect, () => { resetTransientState(); scheduleAutoValidate() })
watch(items, () => {
  if (selectedId.value !== null && !items.value.some(item => item.id === selectedId.value)) startNew(form.value.placement)
}, { flush: 'sync' })
watch(() => parameterRows.value.map(row => [row.name, row.min, row.max, row.defaultValue, row.trial]), () => {
  lastPreview.value = null
  scheduleAutoValidate()
}, { deep: true })
onUnmounted(() => {
  listVersion++
  validationVersion++
  if (autoValidateTimer) clearTimeout(autoValidateTimer)
})
// ===== V14-PREVIEW-03 独立预览悬浮窗：证券检索输入与启动 =====
// 预览与训练完全解耦：输入框按代码/中文名/拼音首字母检索（searchStocks），
// 启动后在公式 IDE 内打开悬浮窗；不读训练状态、不用训练快照。
const previewQuery = ref('')
const previewCandidates = ref<Stock[]>([])
const previewHighlightIndex = ref(-1)
const previewSecurity = ref<{ code: string; name: string } | null>(null)
const previewOpen = ref(false)
const securityError = ref('')
const previewTrigger = ref<HTMLButtonElement | null>(null)
const guideStage = computed(() => {
  if (previewOpen.value) return 'previewing'
  // 重看时直接使用已修改的公式。引导到「+ 主图」会重置尚未保存的编辑。
  if (!guideNew.value && (isBuiltin.value || !dirty.value)) return 'new'
  if (!form.value.source.trim()) return 'edit'
  if (!guideChecked.value && !form.value.source.trimEnd().endsWith(';')) return 'writing'
  if (!guideChecked.value || !validation.value?.ok) return 'validate'
  if (lastPreview.value?.ok) return 'finish'
  return previewSecurity.value?.code === previewQuery.value.trim() ? 'preview' : 'security'
})
defineExpose({ dirty, guideStage, guideInvalid: computed(() => validation.value?.ok === false),
  guideFailed: computed(() => lastPreview.value?.ok === false) })
let securitySearchTimer: ReturnType<typeof setTimeout> | null = null

async function searchSecurities(query: string): Promise<void> {
  try {
    const result = await searchStocks(query)
    previewCandidates.value = result.items.slice(0, 20)
    previewHighlightIndex.value = -1
    securityError.value = ''
  } catch (failure) {
    previewCandidates.value = []
    securityError.value = messageOf(failure)
  }
}
function onSecurityInput(): void {
  if (securitySearchTimer) clearTimeout(securitySearchTimer)
  const query = previewQuery.value.trim()
  if (!query) { previewCandidates.value = []; previewHighlightIndex.value = -1; return }
  securitySearchTimer = setTimeout(() => { void searchSecurities(query) }, 200)
}
function pickSecurity(index: number): void {
  previewHighlightIndex.value = index
  const item = previewCandidates.value[index]
  if (!item) return
  previewSecurity.value = { code: item.code, name: item.name }
  previewQuery.value = item.code
  securityError.value = ''
}
function onSecurityKeydown(event: KeyboardEvent): void {
  const count = previewCandidates.value.length
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    previewHighlightIndex.value = count ? (previewHighlightIndex.value + 1) % count : -1
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    previewHighlightIndex.value = count ? (previewHighlightIndex.value <= 0 ? count - 1 : previewHighlightIndex.value - 1) : -1
    return
  }
  if (event.key === 'Enter') { event.preventDefault(); confirmSecurity(); return }
  if (event.key === 'Escape') { previewCandidates.value = []; previewHighlightIndex.value = -1 }
}
function confirmSecurity(): void {
  const resolved = resolvePreviewSecurity({
    query: previewQuery.value,
    candidates: previewCandidates.value.map(item => ({ code: item.code, name: item.name })),
    highlighted: previewHighlightIndex.value,
  })
  if (!resolved) { securityError.value = '请从候选中选择，或直接输入 6 位证券代码'; return }
  previewSecurity.value = resolved
  previewQuery.value = resolved.code
  securityError.value = ''
}
function openPreviewWindow(): void {
  confirmSecurity()
  if (!previewSecurity.value) return
  previewOpen.value = true
}
function closePreviewWindow(): void {
  previewOpen.value = false
  nextTick(() => { previewTrigger.value?.focus() })
}
// 悬浮窗用的参数定义：定义不完整时不传（求值失败原因由窗内如实显示）
const previewParametersForWindow = computed<FormulaParameterDefinition[]>(() => {
  try { return parameterDefinitions() } catch { return [] }
})
const previewTrialOverrides = computed<Record<string, number> | undefined>(() => {
  const trial = parameterRows.value.flatMap(row => row.trial === '' ? [] : [[row.name.trim(), row.trial] as const])
  return trial.length ? Object.fromEntries(trial) : undefined
})
onMounted(load)
</script>

<template>
  <section class="formula-studio" aria-label="公式工作台">
    <header class="studio-head">
      <div class="studio-brand">
        <span class="studio-glyph" aria-hidden="true">Σ</span>
        <div>
          <h1>公式工作台</h1>
          <p>本机公式库 · {{ items.length }} 条 · {{ contextual ? '与当前训练同屏' : '独立预览' }}</p>
        </div>
      </div>
      <div class="studio-context" :class="{ live: contextual }"><span class="context-dot" />{{ contextLabel }}</div>
      <div class="studio-head-actions">
        <FormulaMigrationPrompt />
        <button type="button" class="studio-btn" :disabled="busy || isBuiltin" data-guide="validate" @click="runValidate(false)">校验</button>
        <button type="button" class="studio-btn primary" :disabled="busy || form.source.trim() === ''" @click="save">保存</button>
      </div>
    </header>

    <p v-if="error" class="studio-alert" role="alert">{{ error }}</p>

    <div class="studio-body">
      <aside class="studio-library" aria-label="公式库">
        <div class="library-tools">
          <input v-model="query" type="search" aria-label="搜索公式" placeholder="搜索公式名或说明" />
          <div class="library-new">
            <button type="button" data-guide="new" :disabled="loading" title="新建主图公式" @click="startNew('main')">+ 主图</button>
            <button type="button" title="新建副图公式" @click="startNew('sub')">+ 副图</button>
          </div>
        </div>
        <div class="library-filter" role="group" aria-label="公式位置">
          <button type="button" :class="{ selected: libraryFilter === 'all' }" @click="libraryFilter = 'all'">全部 <b>{{ items.length }}</b></button>
          <button type="button" :class="{ selected: libraryFilter === 'main' }" @click="libraryFilter = 'main'">主图 <b>{{ libraryCounts.main }}</b></button>
          <button type="button" :class="{ selected: libraryFilter === 'sub' }" @click="libraryFilter = 'sub'">副图 <b>{{ libraryCounts.sub }}</b></button>
        </div>
        <div class="library-scroll">
          <p v-if="loading" class="library-empty" role="status">读取公式库…</p>
          <template v-for="group in groupedItems" :key="group.key">
            <div class="library-group-head"><span>{{ group.label }}</span><small>{{ group.hint }}</small></div>
            <button
              v-for="item in group.items" :key="item.id" type="button" class="library-row"
              :class="{ selected: selectedId === item.id, muted: !item.enabled }"
              :aria-pressed="selectedId === item.id" :disabled="busy || hasPendingFormulaWrite(item.id)"
              @click="select(item)"
            >
              <span class="library-placement">{{ item.placement === 'main' ? '主' : '副' }}</span>
              <span class="library-name">{{ item.name }}</span>
              <span v-if="item.builtin" class="library-tag">内置</span>
              <span v-else-if="!item.enabled" class="library-tag muted">未启用</span>
              <span v-if="item.futureFunctions.length" class="library-future" :title="'未来函数：' + item.futureFunctions.join('、')">ƒ</span>
            </button>
          </template>
          <p v-if="!loading && filteredItems.length === 0" class="library-empty">没有匹配的公式。可以直接新建，或清空搜索。</p>
        </div>
        <footer class="library-foot">
          <span>{{ dirty ? '草稿未保存' : '已同步公式库' }}</span>
          <span v-if="saveMessage" :class="{ ok: !error }">{{ saveMessage }}</span>
        </footer>
      </aside>

      <section class="studio-editor" aria-label="公式代码">
        <div class="editor-head">
          <input
            v-model="form.name" class="formula-name" data-guide="finish" aria-label="公式名称" maxlength="64"
            :disabled="busy || isBuiltin" placeholder="公式名称（跨公式引用需纯英文）"
          />
          <span class="placement-badge" :class="form.placement">{{ form.placement === 'main' ? '主图叠加' : '副图窗格' }}</span>
          <span v-if="isBuiltin" class="readonly-badge">内置只读</span>
          <span v-else-if="dirty" class="dirty-dot" title="有未保存修改">●</span>
          <div class="editor-head-spacer" />
          <label class="head-field">位置
            <select v-model="form.placement" :disabled="busy || isBuiltin">
              <option value="main">主图叠加</option>
              <option value="sub">副图指标</option>
            </select>
          </label>
        </div>
        <div class="editor-code" data-guide="edit">
          <FormulaCodeEditor
            ref="editor" :model-value="form.source" :disabled="!canEditSource" :diagnostics="diagnostics"
            :parameters="parameterNames" :formula-names="formulaNames" :builtin-indicators="['MACD', 'KDJ', 'VOL']"
            :failure-lines="locatedFailureLines" :highlight="editorHighlight" :proprietary-ranges="proprietaryRanges"
            @update:model-value="updateSource" @cursor="onCursor" @save="save"
          />
        </div>
        <div class="editor-status">
          <span class="status-position">行 {{ cursor.line }}，列 {{ cursor.column }}</span>
          <span class="status-validation" :class="validationState"><i />{{ validationSummary }}</span>
          <span class="status-spacer" />
          <span class="status-hint">Ctrl+Space 补全 · Ctrl+S 保存 · 预览在右侧「独立预览」</span>
          <span v-if="busy" class="status-busy">处理中…</span>
        </div>
        <div class="studio-console">
          <nav class="console-tabs" role="tablist" aria-label="公式控制台">
            <button type="button" role="tab" :aria-selected="consoleTab === 'problems'" :class="{ selected: consoleTab === 'problems' }" @click="consoleTab = 'problems'">问题 <b v-if="problems.length">{{ problems.length }}</b></button>
            <button type="button" role="tab" :aria-selected="consoleTab === 'details'" :class="{ selected: consoleTab === 'details' }" @click="consoleTab = 'details'">说明与参数</button>
            <button type="button" role="tab" :aria-selected="consoleTab === 'export'" :class="{ selected: consoleTab === 'export' }" @click="consoleTab = 'export'">通达信对照</button>
            <button type="button" role="tab" :aria-selected="consoleTab === 'ma'" :class="{ selected: consoleTab === 'ma' }" @click="consoleTab = 'ma'">均线设置</button>
          </nav>
          <div class="console-body">
            <section v-show="consoleTab === 'problems'" class="problems" aria-label="问题列表">
              <button v-for="problem in problems" :key="problem.key" type="button" class="problem-row" :class="problem.severity" :disabled="problem.from === undefined && problem.line == null" @click="locateProblem(problem)">
                <span class="problem-kind">{{ severityLabels[problem.severity] }}</span>
                <span class="problem-text">{{ problem.message }}</span>
                <span v-if="problem.line" class="problem-at">第 {{ problem.line }} 行{{ problem.column ? ` 第 ${problem.column} 列` : '' }}</span>
              </button>
              <p v-if="problems.length === 0" class="console-empty">没有待处理的问题。编辑后会停顿 0.65 秒自动检查语法。</p>
              <div v-if="quickFixes.length" class="quick-fixes">
                <p class="quick-fix-head">可一键修复 {{ quickFixes.length }} 处（只改编辑器内容，可 Ctrl+Z 撤销，不会自动保存）</p>
                <div v-for="fix in quickFixes" :key="fix.id + ':' + fix.from" class="quick-fix-item">
                  <button type="button" class="quick-fix-row" @click="editor?.locateOffset(fix.from)"><span class="quick-fix-text">{{ fix.title }}</span><span class="problem-at">第 {{ fix.line }} 行第 {{ fix.column }} 列</span></button>
                  <button type="button" class="studio-btn small" @click.stop="applyQuickFix(fix)">一键修复</button>
                </div>
              </div>
            </section>
            <section v-show="consoleTab === 'ma'" class="ma-panel" aria-label="均线设置">
              <div class="ma-presets">
                <button v-for="preset in MA_PRESETS" :key="preset.label" type="button" class="studio-btn small" @click="applyMaPreset(preset.periods)">{{ preset.label }}</button>
              </div>
              <div class="ma-columns"><span>均线</span><span>周期（0＝关闭）</span><span>颜色</span></div>
              <div v-for="(line, index) in maDraft.lines" :key="index" class="ma-row">
                <span>第 {{ index + 1 }} 条</span>
                <input v-model.number="line.period" type="number" min="0" :max="MA_MAX_PERIOD" step="1" :aria-label="'第 ' + (index + 1) + ' 条均线周期'" />
                <input v-model="line.color" type="color" :aria-label="'第 ' + (index + 1) + ' 条均线颜色'" />
              </div>
              <p v-if="maError" class="ma-error" role="alert">{{ maError }}</p>
              <div class="ma-actions">
                <button type="button" class="studio-btn primary" @click="saveMa">保存均线设置</button>
                <button type="button" class="studio-btn" @click="applyMaPreset(MA_PRESETS[0].periods)">恢复默认</button>
              </div>
            </section>
            <section v-show="consoleTab === 'details'" class="details">
              <label class="details-field">说明
                <textarea v-model="form.description" rows="2" maxlength="500" :disabled="busy" placeholder="这条公式做什么、参数怎么用" @input="resetTransientState" />
              </label>
              <label class="details-toggle">
                <input v-model="form.enabled" type="checkbox" :disabled="busy" />
                <span>在图表启用</span>
                <small>停用后仍可在主图/副图的切换列表里手动查看。</small>
              </label>
              <fieldset class="parameter-box" :disabled="busy || isBuiltin">
                <legend>数值参数 <span>最多 32 项；名称不区分大小写</span></legend>
                <p class="parameter-hint">参数名可用字母、数字和汉字，不能以数字开头，也不得与系统函数或指标同名。</p>
                <div v-for="row in parameterRows" :key="row.id" class="parameter-row">
                  <label>名称<input v-model="row.name" placeholder="N" autocomplete="off" /></label>
                  <label>最小<input v-model="row.min" type="number" step="any" placeholder="2" /></label>
                  <label>最大<input v-model="row.max" type="number" step="any" placeholder="60" /></label>
                  <label>缺省<input v-model="row.defaultValue" type="number" step="any" placeholder="5" /></label>
                  <label>试算<input v-model="row.trial" type="number" step="any" placeholder="仅本次" /></label>
                  <button type="button" class="parameter-remove" title="删除参数" @click="removeParameter(row.id)">×</button>
                </div>
                <button type="button" class="parameter-add" :disabled="busy || isBuiltin || parameterRows.length >= 32" @click="addParameter">+ 添加参数</button>
              </fieldset>
              <div class="details-actions">
                <button type="button" class="studio-btn danger" :disabled="busy || selectedId === null || isBuiltin" @click="remove">{{ confirmDelete ? '确认删除' : '删除公式' }}</button>
              </div>
            </section>
            <section v-show="consoleTab === 'export'" class="export-pane">
              <template v-if="!exportAllowed">
                <p class="console-empty">训练进行中不读取外部导出文件。结束训练后回到首页，再打开公式工作台即可使用「通达信导出对照」。</p>
              </template>
              <component :is="exportTool" v-else :draft="exportDraft" :placement="form.placement" />
            </section>
          </div>
        </div>
      </section>

      <aside class="studio-inspector" aria-label="预览与校验">
        <section class="inspector-block preview-security-block">
          <header class="inspector-head">
            <div><h2>独立预览</h2><p>与训练解耦 · 完整日线 · 前复权</p></div>
          </header>
          <label class="inspector-code" data-guide="security">证券代码或名称
            <input
              v-model="previewQuery"
              type="search"
              placeholder="代码 / 名称 / 拼音首字母"
              aria-label="预览证券代码或名称"
              autocomplete="off"
              @input="onSecurityInput"
              @keydown="onSecurityKeydown"
            />
          </label>
          <ul v-if="previewCandidates.length" class="security-candidates" aria-label="证券候选">
            <li v-for="(item, index) in previewCandidates" :key="item.code">
              <button type="button" :class="{ highlighted: index === previewHighlightIndex }" @mousedown.prevent="pickSecurity(index)">
                <span class="security-code">{{ item.code }}</span>{{ item.name }}
              </button>
            </li>
          </ul>
          <p class="inspector-note">↑↓ 选择候选，回车确认；也可直接输入 6 位证券代码。</p>
          <p v-if="securityError" class="inspector-error" role="alert">{{ securityError }}</p>
          <button ref="previewTrigger" data-guide="preview" type="button" class="studio-btn primary" :disabled="!previewQuery.trim()" @click="openPreviewWindow">打开预览</button>
        </section>
        <section v-if="previewParameterList.length" class="inspector-block">
          <header class="inspector-head"><div><h2>参数图例</h2><p>按源码声明 · 与预览窗同色</p></div></header>
          <div class="preview-parameters">
            <ul aria-label="预览参数图例">
              <li v-for="parameter in previewParameterList" :key="parameter.name + ':' + parameter.from">
                <button
                  type="button" class="preview-parameter" :class="{ active: hoveredParameter === parameter.name }"
                  @mouseenter="hoveredParameter = parameter.name" @mouseleave="hoveredParameter = null"
                  @focus="hoveredParameter = parameter.name" @blur="hoveredParameter = null"
                ><i v-if="parameter.color || parameter.directionColors" :style="parameterSwatch(parameter)" aria-hidden="true" />{{ parameter.name }}<small v-if="parameter.hidden">仅图例</small><small v-if="parameter.badge">{{ badgeText(parameter) }}</small></button>
              </li>
            </ul>
          </div>
        </section>
        <section class="inspector-block">
          <header class="inspector-head"><div><h2>校验</h2><p>点击问题定位到源码，修改建议见下方问题列表。</p></div></header>
          <dl class="validation-grid">
            <div><dt>状态</dt><dd :class="validationState">{{ validationSummary }}</dd></div>
            <div><dt>源码</dt><dd>{{ form.source.split('\n').length }} 行 · {{ form.source.length }} 字符</dd></div>
            <div><dt>公式库</dt><dd>{{ currentNode?.builtin ? '内置示例' : selectedId === null ? '未保存草稿' : '用户公式 #' + selectedId }}</dd></div>
          </dl>
          <ul v-if="validation?.ok && otherWarnings.length" class="inspector-list">
            <li v-for="warning in otherWarnings" :key="warning">{{ warning }}</li>
          </ul>
        </section>

        <section v-if="problemGroups.length" class="inspector-block check-groups" aria-label="按级别检查">
          <div v-for="group in problemGroups" :key="group.level" :class="group.level">
            <h3>{{ group.label }} <span>{{ group.rows.length }}</span></h3>
            <button v-for="row in group.rows" :key="row.key" type="button" :title="row.message"
              :disabled="row.from === undefined && row.line == null" @click="locateProblem(row)">
              <span v-if="row.line">第 {{ row.line }} 行</span><span>{{ row.summary ?? row.message }}</span>
            </button>
          </div>
        </section>

        <section v-if="proprietaryHints.length" class="inspector-block">
          <header class="inspector-head"><div><h2>专有数据调用</h2><p>静态检查 · 调用缺少数据不一定导致整行无值</p></div></header>
          <ul class="dependency-list">
            <li v-for="hint in proprietaryHints" :key="hint.key">
              <div>
                <button type="button" class="studio-btn small" @click="locateProprietary(hint)"><code>{{ hint.name }}</code> · 第 {{ hint.line }} 行</button>
              </div>
              <small>{{ hint.text }}</small>
            </li>
          </ul>
        </section>
      </aside>
    </div>
    <FormulaPreviewWindow
      v-if="previewOpen && previewSecurity"
      :code="previewSecurity.code"
      :security-name="previewSecurity.name"
      :source="form.source"
      :dialect="form.dialect"
      :parameters="previewParametersForWindow"
      :parameter-overrides="previewTrialOverrides"
      :draft-id="selectedId ?? undefined"
      :draft-name="form.name"
      :placement="form.placement"
      @evaluated="onEvaluated"
      @close="closePreviewWindow"
    />
  </section>
</template>

<style scoped>
.formula-studio {
  position: fixed;
  inset: 0 0 0 56px;
  z-index: 75;
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--surface-canvas);
  color: var(--text-primary);
}
.studio-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 48px;
  padding: 5px 12px 5px 10px;
  background: var(--material-bar-bg);
  border-bottom: 1px solid var(--hairline);
}
.studio-brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
.studio-glyph {
  width: 32px; height: 32px; display: grid; place-items: center;
  border: 1px solid var(--color-accent-indicator); border-radius: 6px;
  color: var(--color-accent-indicator); font: 600 20px/1 'Cascadia Mono', Consolas, monospace;
}
.studio-brand h1 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: 0; }
.studio-brand p { margin: 2px 0 0; color: var(--text-muted); font-size: var(--font-size-xs); white-space: nowrap; }
.studio-context {
  margin-left: auto; max-width: 36vw; padding: 3px 9px; border: 1px solid var(--surface-border); border-radius: var(--radius-pill);
  color: var(--text-muted); font-size: var(--font-size-xs); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.studio-context.live { color: var(--color-accent-text); border-color: var(--color-accent-indicator); background: var(--color-accent-tint); }
.context-dot { display: inline-block; width: 6px; height: 6px; margin-right: 6px; border-radius: 50%; background: currentColor; vertical-align: 1px; }
.studio-head-actions { display: flex; gap: 6px; flex: 0 0 auto; }
.studio-btn {
  height: 26px; padding: 0 12px; border: 1px solid var(--surface-border); border-radius: 6px;
  background: var(--surface-card); color: var(--text-secondary); font-size: var(--font-size-sm);
}
.studio-btn:hover:not(:disabled) { border-color: var(--color-accent); color: var(--color-accent-text); background: var(--surface-hover); }
.studio-btn:disabled { opacity: .45; cursor: not-allowed; }
.studio-btn.primary { background: var(--color-accent-fill); border-color: var(--color-accent-fill); color: #fff; font-weight: 600; }
.studio-btn.primary:hover:not(:disabled) { filter: brightness(1.08); color: #fff; }
.studio-btn.small { height: 26px; padding: 0 9px; font-size: var(--font-size-xs); }
.studio-btn.danger { color: var(--color-danger-text); border-color: var(--color-danger); }
.studio-alert { margin: 0; padding: 7px 14px; background: #fdf2ee; border-bottom: 1px solid #ecc9b8; color: #a2502e; font-size: var(--font-size-sm); }
body.dark .studio-alert { background: #35231d; border-color: #6b3d2b; color: #f0b092; }
.studio-body {
  flex: 1; min-height: 0; display: grid;
  grid-template-columns: 240px minmax(0, 1fr) 320px;
  background: var(--surface-canvas);
}
.studio-library { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--surface-background); border-right: 1px solid var(--surface-border); }
.library-tools { padding: 10px 10px 7px; display: grid; gap: 7px; }
.library-tools input, .inspector-code input, .details-field textarea, .parameter-row input, .head-field select {
  border: 1px solid var(--surface-border); border-radius: 4px; background: var(--surface-card); color: var(--text-primary);
  font: inherit; font-size: var(--font-size-sm); outline: none;
}
.library-tools input { height: 30px; padding: 0 9px; }
.library-tools input:focus, .inspector-code input:focus, .details-field textarea:focus, .parameter-row input:focus, .head-field select:focus {
  border-color: var(--focus-input-border); box-shadow: 0 0 0 2px var(--focus-input-ring);
}
.library-new { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.library-new button {
  height: 24px; border: 1px dashed var(--surface-border); border-radius: 6px; background: transparent;
  color: var(--text-secondary); font-size: var(--font-size-xs);
}
.library-new button:hover { border-color: var(--color-accent); color: var(--color-accent-text); background: var(--surface-hover); }
.library-filter { display: flex; gap: 2px; margin: 0 10px 8px; padding: 2px; border-radius: 8px; background: var(--control-background); }
.library-filter button {
  flex: 1; height: 24px; border: 0; border-radius: 6px; background: transparent;
  color: var(--text-muted); font-size: var(--font-size-xs);
}
.library-filter button b { font-weight: 500; color: inherit; opacity: .7; }
.library-filter button.selected { color: var(--text-primary); background: var(--surface-card); box-shadow: 0 1px 2px rgba(15, 23, 42, .14); font-weight: 600; }
.library-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 6px 0 10px; }
.library-group-head {
  display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
  padding: 9px 12px 4px; color: var(--text-muted); font-size: var(--font-size-xs);
}
.library-group-head span { color: var(--text-secondary); font-weight: 600; font-size: var(--font-size-xs); }
.library-row {
  width: calc(100% - 12px); margin: 0 6px; min-height: 30px; display: flex; align-items: center; gap: 7px; padding: 4px 10px;
  border: 0; border-radius: 6px; background: transparent; color: var(--text-primary);
  text-align: left; font-size: var(--font-size-sm);
}
.library-row:hover { background: var(--surface-hover); }
.library-row.selected { background: var(--surface-selected); }
.library-row.muted { color: var(--text-muted); }
.library-placement {
  flex: 0 0 18px; width: 18px; height: 18px; display: grid; place-items: center;
  border: 1px solid var(--surface-border); border-radius: 5px; font-size: var(--font-size-xs); color: var(--text-secondary);
}
.library-row.selected .library-placement { border-color: var(--color-accent-indicator); color: var(--color-accent-text); }
.library-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: 'Cascadia Mono', Consolas, monospace; font-size: 12px; }
.library-tag { flex: 0 0 auto; padding: 0 5px; border-radius: 5px; background: var(--surface-selected); color: var(--text-muted); font-size: var(--font-size-xs); }
.library-tag.muted { background: transparent; border: 1px solid var(--surface-border); }
.library-future { flex: 0 0 auto; color: #b07a1f; font: 600 12px/1 'Cascadia Mono', Consolas, monospace; }
.library-empty { margin: 8px 12px; color: var(--text-muted); font-size: var(--font-size-xs); line-height: 1.6; }
.library-foot {
  flex: 0 0 auto; display: flex; justify-content: space-between; gap: 8px; padding: 6px 10px;
  border-top: 1px solid var(--surface-border); color: var(--text-muted); font-size: var(--font-size-xs);
}
.library-foot .ok { color: #2f9e69; }
.studio-editor { min-width: 0; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(180px, 1fr) 24px minmax(110px, 30%); background: var(--surface-canvas); overflow: hidden; }
.editor-head { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-bottom: 1px solid var(--surface-border); background: var(--surface-background); min-width: 0; }
.formula-name {
  flex: 1; min-width: 120px; height: 28px; padding: 0 9px; border: 1px solid transparent; border-radius: 6px;
  background: transparent; color: var(--text-primary); font: 600 13px/28px 'Cascadia Mono', Consolas, monospace; outline: none;
}
.formula-name:hover { border-color: var(--surface-border); }
.formula-name:focus { border-color: var(--focus-input-border); box-shadow: 0 0 0 2px var(--focus-input-ring); background: var(--surface-card); }
.placement-badge, .readonly-badge { flex: 0 0 auto; padding: 1px 6px; border-radius: 5px; font-size: var(--font-size-xs); }
.placement-badge.main { background: var(--color-accent-tint); color: var(--color-accent-text); border: 1px solid var(--color-accent-indicator); }
.placement-badge.sub { background: var(--surface-selected); color: var(--text-secondary); border: 1px solid var(--surface-border); }
.readonly-badge { border: 1px solid var(--surface-border); color: var(--text-muted); }
.dirty-dot { color: #c08b1f; font-size: 11px; }
.editor-head-spacer { flex: 1; }
.head-field { display: flex; align-items: center; gap: 5px; color: var(--text-muted); font-size: var(--font-size-xs); white-space: nowrap; }
.head-field select { height: 24px; padding: 0 5px; font-size: var(--font-size-xs); }
.editor-code { min-width: 0; min-height: 0; padding: 8px 10px; }
.editor-status {
  display: flex; align-items: center; gap: 12px; padding: 0 12px; border-top: 1px solid var(--surface-border);
  background: var(--surface-background); color: var(--text-muted); font-size: var(--font-size-xs); font-variant-numeric: tabular-nums;
}
.status-spacer { flex: 1; }
.status-hint { white-space: nowrap; }
.status-validation { display: inline-flex; align-items: center; gap: 5px; }
.status-validation i { width: 6px; height: 6px; border-radius: 50%; background: var(--text-muted); }
.status-validation.ok { color: #2f9e69; } .status-validation.ok i { background: #2f9e69; }
.status-validation.error { color: var(--color-danger-text); } .status-validation.error i { background: var(--color-danger); }
.status-validation.checking { color: #b07a1f; } .status-validation.checking i { background: #b07a1f; animation: pulse 1s ease-in-out infinite; }
.status-validation.warn, .validation-grid dd.warn { color: var(--color-warning, #a15c00); }
:global(body.dark .formula-studio) .status-validation.warn, :global(body.dark .formula-studio) .validation-grid dd.warn { color: #edbd72; }
.status-validation.warn i { background: currentColor; }
.status-busy { color: var(--color-accent-text); }
.studio-console { min-height: 0; display: flex; flex-direction: column; border-top: 1px solid var(--surface-border); background: var(--surface-background); }
.console-tabs { flex: 0 0 32px; display: flex; align-items: center; gap: 2px; padding: 0 8px; border-bottom: 1px solid var(--surface-border); }
.console-tabs button {
  height: 24px; border: 0; border-radius: 6px; background: transparent; color: var(--text-muted);
  padding: 0 10px; font-size: var(--font-size-xs);
}
.console-tabs button.selected { color: var(--text-primary); background: var(--control-background); font-weight: 600; }
.console-tabs button b { margin-left: 4px; padding: 0 5px; border-radius: 999px; background: var(--color-danger); color: #fff; font-size: 11px; line-height: 16px; }
.console-body { flex: 1; min-height: 0; overflow-y: auto; }
.problems { display: flex; flex-direction: column; }
.quick-fixes { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--surface-border); display: flex; flex-direction: column; gap: 4px; }
.quick-fix-head { margin: 0; color: var(--text-secondary); font-size: var(--font-size-xs); }
.quick-fix-row { flex: 1; min-width: 0; display: flex; gap: 8px; align-items: center; text-align: left; border: 0; background: transparent; color: inherit; cursor: pointer; }
.quick-fix-row:hover { background: var(--surface-selected); }
.quick-fix-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 6px; }
.quick-fix-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--font-size-sm); }
.ma-panel { display: flex; flex-direction: column; gap: 6px; padding: 6px 10px; }
.ma-presets { display: flex; flex-wrap: wrap; gap: 6px; }
.ma-columns, .ma-row { display: grid; grid-template-columns: 64px minmax(0, 1fr) 64px; align-items: center; gap: 8px; }
.ma-columns { color: var(--text-muted); font-size: var(--font-size-xs); }
.ma-row input[type=number] { height: 26px; padding: 0 6px; border: 1px solid var(--surface-border); border-radius: 5px; background: var(--surface-card); color: var(--text-primary); font: inherit; }
.ma-row input[type=color] { width: 100%; height: 26px; padding: 0; border: 1px solid var(--surface-border); border-radius: 5px; background: var(--surface-card); }
.ma-error { margin: 0; color: var(--color-danger-text); font-size: var(--font-size-xs); }
.ma-actions { display: flex; align-items: center; gap: 8px; }
.ma-saved { color: var(--color-accent-text); font-size: var(--font-size-xs); }
.problem-row {
  display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 8px; align-items: baseline;
  width: 100%; padding: 6px 12px; border: 0; border-bottom: 1px solid var(--surface-border); background: transparent;
  color: var(--text-primary); text-align: left; font-size: var(--font-size-xs);
}
.problem-row:hover { background: var(--surface-hover); }
.problem-kind { font-weight: 600; }
.problem-row.error .problem-kind { color: var(--color-danger-text); }
.problem-row.warning .problem-kind, .check-groups .warning h3 { color: #915500; }
:global(body.dark .formula-studio .problem-row.warning .problem-kind), :global(body.dark .formula-studio .check-groups .warning h3) { color: #edbc67; }
.problem-row.info .problem-kind, .check-groups .info h3 { color: var(--color-accent-text); }
.check-groups .error h3 { color: var(--color-danger-text); }
.check-groups h3 { margin: 0 0 3px; font-size: var(--font-size-xs); font-weight: 600; }
.check-groups > div + div { margin-top: 9px; }
.check-groups h3 span, .check-groups button span:first-child:not(:last-child) { color: var(--text-muted); font-variant-numeric: tabular-nums; }
.check-groups button { display: flex; gap: 8px; width: 100%; background: transparent; border: none; border-radius: 4px; padding: 5px 2px; color: var(--text-primary); font-size: var(--font-size-xs); line-height: 1.5; text-align: left; }
.check-groups button span:last-child { min-width: 0; overflow-wrap: anywhere; }
.check-groups button span:first-child:not(:last-child) { flex: none; }
.check-groups button:not(:disabled):hover { background: var(--surface-hover); }
.check-groups button:focus-visible { outline: 2px solid var(--color-accent-text); }
.problem-text { min-width: 0; overflow-wrap: anywhere; }
.problem-at { color: var(--text-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.console-empty { margin: 0; padding: 12px 14px; color: var(--text-muted); font-size: var(--font-size-xs); line-height: 1.6; }
.details { display: grid; gap: 9px; padding: 10px 12px; }
.details-field { display: grid; gap: 4px; color: var(--text-secondary); font-size: var(--font-size-xs); }
.details-field textarea { padding: 6px 8px; resize: vertical; min-height: 44px; }
.details-toggle { display: flex; align-items: center; gap: 7px; color: var(--text-secondary); font-size: var(--font-size-xs); }
.details-toggle input { width: auto; }
.details-toggle small { color: var(--text-muted); }
.parameter-box { margin: 0; padding: 6px 8px 8px; border: 1px solid var(--surface-border); border-radius: 6px; min-inline-size: 0; }
.parameter-box legend { padding: 0 4px; color: var(--text-secondary); font-size: var(--font-size-xs); }
.parameter-box legend span { margin-left: 6px; color: var(--text-muted); font-size: var(--font-size-xs); }
.parameter-hint { margin: 2px 0 0; color: var(--text-muted); font-size: var(--font-size-xs); line-height: 1.5; }
.parameter-row { display: grid; grid-template-columns: 1.2fr repeat(4, 1fr) 22px; gap: 5px; align-items: end; margin-top: 5px; }
.parameter-row label { display: grid; gap: 2px; color: var(--text-muted); font-size: var(--font-size-xs); }
.parameter-row input { width: 100%; height: 24px; padding: 0 5px; font-size: var(--font-size-xs); min-width: 0; }
.parameter-remove { width: 22px; height: 24px; border: 1px solid var(--surface-border); border-radius: 6px; background: transparent; color: var(--text-muted); }
.parameter-add { margin-top: 6px; height: 24px; padding: 0 8px; border: 1px dashed var(--surface-border); border-radius: 6px; background: transparent; color: var(--text-secondary); font-size: var(--font-size-xs); }
.parameter-add:hover, .parameter-remove:hover { border-color: var(--color-accent); color: var(--color-accent-text); }
.details-actions { display: flex; justify-content: flex-end; }
.export-pane { padding: 10px 12px; }
.studio-inspector { min-width: 0; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 1px; background: var(--surface-border); border-left: 1px solid var(--surface-border); }
.inspector-block { background: var(--surface-background); padding: 11px 12px 13px; }
.inspector-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.inspector-head h2 { margin: 0; font-size: var(--font-size-md); font-weight: 600; }
.inspector-head p { margin: 2px 0 0; color: var(--text-muted); font-size: var(--font-size-xs); }
.inspector-note { margin: 0 0 8px; color: var(--text-muted); font-size: var(--font-size-xs); line-height: 1.55; }
.inspector-note.accent { color: var(--color-accent-text); }
.inspector-error { margin: 0 0 8px; color: var(--color-danger-text); font-size: var(--font-size-xs); line-height: 1.5; overflow-wrap: anywhere; }
.inspector-code { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; color: var(--text-muted); font-size: var(--font-size-xs); }
.inspector-code input { width: 100px; height: 25px; padding: 0 7px; font-family: 'Cascadia Mono', Consolas, monospace; }
.preview-canvas { min-height: 156px; }
.preview-security-block .security-candidates {
  list-style: none;
  margin: 0 0 8px;
  padding: 0;
  max-height: 148px;
  overflow-y: auto;
  border: 1px solid var(--surface-border);
  border-radius: var(--radius-sm);
}
.preview-security-block .security-candidates button {
  width: 100%;
  display: flex;
  gap: 8px;
  padding: 4px 8px;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  font-size: var(--font-size-xs);
}
.preview-security-block .security-candidates button:hover { background: var(--surface-hover); }
.preview-security-block .security-candidates button.highlighted { background: var(--color-accent-tint); color: var(--color-accent-text); }
.preview-security-block .security-code { font-family: 'Cascadia Mono', Consolas, monospace; color: var(--text-primary); }
.preview-parameters { margin: 0 0 8px; }
.preview-parameters-head { margin: 0 0 4px; color: var(--text-muted); font-size: var(--font-size-xs); }
.preview-parameters ul { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 4px 6px; }
.preview-parameter {
  display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 7px;
  border: 1px solid var(--surface-border); border-radius: 6px; background: var(--surface-card);
  color: var(--text-secondary); font: inherit; font-size: var(--font-size-sm); cursor: pointer;
}
.preview-parameter:hover, .preview-parameter.active { border-color: var(--color-accent); color: var(--color-accent-text); background: var(--color-accent-tint); }
.preview-parameter i { width: 10px; height: 3px; border-radius: 2px; }
.validation-grid { display: grid; gap: 6px; margin: 0; }
.validation-grid > div { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 8px; align-items: baseline; }
.validation-grid dt { color: var(--text-muted); font-size: var(--font-size-xs); }
.validation-grid dd { margin: 0; font-size: var(--font-size-xs); overflow-wrap: anywhere; }
.validation-grid dd.ok { color: #2f9e69; } .validation-grid dd.error { color: var(--color-danger-text); }
.inspector-list { margin: 8px 0 0; padding-left: 16px; color: #b07a1f; font-size: var(--font-size-xs); line-height: 1.5; }
.dependency-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 7px; }
.dependency-list li { padding-top: 6px; border-top: 1px solid var(--surface-border); }
.dependency-list li:first-child { border-top: 0; padding-top: 0; }
.dependency-list div { display: flex; gap: 7px; align-items: baseline; flex-wrap: wrap; }
.dependency-list code { color: var(--color-accent-text); font-size: 11px; }
.dependency-list span, .dependency-list small { color: var(--text-muted); font-size: var(--font-size-xs); overflow-wrap: anywhere; }
.studio-btn:focus-visible, .quick-fix-row:focus-visible, .problem-row:focus-visible, .library-new button:focus-visible, .library-row:focus-visible, .console-tabs button:focus-visible, .library-filter button:focus-visible, .parameter-add:focus-visible, .parameter-remove:focus-visible, .preview-parameter:focus-visible {
  outline: var(--focus-ring-width) solid var(--focus-ring-color); outline-offset: 1px;
}
.studio-btn:active:not(:disabled), .library-new button:active, .library-row:active { transform: translateY(.5px); }
.formula-studio small { font-size: inherit; }
.formula-studio .preview-parameter small { margin-left: 3px; color: var(--text-muted); font-size: var(--font-size-sm); }
@keyframes pulse { 50% { opacity: .3; } }
@media (prefers-reduced-motion: reduce) { .status-validation.checking i { animation: none; } }
@media (max-width: 1280px) {
  .studio-body { grid-template-columns: 212px minmax(0, 1fr) 296px; }
  .studio-context { max-width: 26vw; }
}
@media (max-width: 1040px) {
  .studio-body { grid-template-columns: 210px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto; }
  .studio-inspector { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; max-height: 240px; border-left: 0; border-top: 1px solid var(--surface-border); overflow-y: auto; }
  .preview-block { grid-row: span 2; }
}
@media (max-width: 820px) {
  .studio-head { flex-wrap: wrap; gap: 8px; }
  .studio-context { display: none; }
  .studio-head-actions { margin-left: auto; }
  .studio-body { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto; }
  .studio-library { max-height: 180px; border-right: 0; border-bottom: 1px solid var(--surface-border); }
  .library-filter { display: none; }
  .library-scroll { max-height: 84px; }
  .studio-inspector { grid-template-columns: minmax(0, 1fr); max-height: 200px; }
  .preview-block { grid-row: auto; }
  .editor-status { gap: 8px; }
  .status-hint { display: none; }
}
</style>
