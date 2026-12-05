<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  ApiError, createFormula, deleteFormula, evaluateFormula, fetchActiveTraining, fetchFormulas, formulaDisclosureOf,
  hasPendingFormulaWrite, updateFormula, validateFormula,
  type FormulaEvaluationResult, type FormulaPreviewContext, type FormulaValidationResult, type FormulaView,
} from '../api'
import type { FormulaParameterDefinition } from '../formula-engine/parameters'
import type { FormulaDialect } from '../formula-engine/types/MarketData'
import { scanFutureFunctions } from '../formula-engine/futureFunctions'
import { chartMacd } from '../indicators'
import { buildStudioWindow, matchesStudioAxis, sourceLocation, studioInputBlock, STUDIO_LIMIT } from '../formulaStudio'
import { diagnosticsForSource } from '../formulaEditorLanguage'
import { appMaSettings, MA_MAX_PERIOD, MA_PRESETS, maPreset, maValidationError, saveMaSettings, type MaSettings } from '../maSettings'
import { applyFormulaQuickFix, applyFormulaQuickFixes, formulaQuickFixes, type FormulaQuickFix } from '../formulaQuickFix'
import { formulaLibrary as items } from '../formulaLibraryChanges'
import FormulaCodeEditor from './FormulaCodeEditor.vue'
import FormulaPlotPreview from './FormulaPlotPreview.vue'

const props = withDefaults(defineProps<{
  chartContext?: FormulaPreviewContext | null
  initialFormulaId?: number | null
  /** 通达信导出对照仅在非训练场景开放：训练中不得读取外部导出文件。 */
  exportAllowed?: boolean
}>(), { chartContext: undefined, initialFormulaId: null, exportAllowed: false })

type Placement = 'main' | 'sub'
type OkEvaluation = Extract<FormulaEvaluationResult, { ok: true }>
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
const trialWarnings = ref<string[]>([])
const preview = ref<OkEvaluation | null>(null)
const previewError = ref('')
const previewVersion = ref(0)
const previewHideDates = ref(false)
const previewParameterNote = ref('')
const previewCode = ref('600519')
const documentKey = ref(0)
const quickFixPreview = ref<{ title: string; before: string; after: string } | null>(null)
const dependencies = ref<FormulaEvaluationResult['dependencies']>(undefined)
const parameterRows = ref<ParameterDraft[]>([])
const form = ref<{ name: string; description: string; placement: Placement; dialect: FormulaDialect; source: string; enabled: boolean }>({
  name: '', description: '', placement: 'sub', dialect: 'trainer-legacy', source: '', enabled: true,
})
let nextParameterId = 0
let listVersion = 0
let autoValidateTimer: ReturnType<typeof setTimeout> | null = null

const isBuiltin = computed(() => items.value.find(item => item.id === selectedId.value)?.builtin ?? false)
const canEditSource = computed(() => !busy.value && !isBuiltin.value)
const contextual = computed(() => props.chartContext !== undefined && props.chartContext !== null)
const chartPending = computed(() => props.chartContext === null)
const exportAllowed = computed(() => props.exportAllowed)
const contextLabel = computed(() => {
  const ctx = props.chartContext
  if (ctx === null) return '训练图表未就绪'
  if (!ctx) return '首页 · 独立预览'
  return `训练 ${ctx.trainingId} · ${periodName[ctx.timeframe]} · 已披露到${ctx.hideDates ? '隐藏日期' : (ctx.observation.currentDate ?? '本步')}`
})
const studioTail = computed(() => {
  const ctx = props.chartContext
  if (!ctx) return undefined
  return buildStudioWindow(ctx.bars, chartMacd)
})
const formulaNames = computed(() => items.value
  .filter(item => !item.builtin && /^[A-Za-z_][A-Za-z0-9_]*$/.test(item.name))
  .map(item => item.name))
const parameterNames = computed(() => parameterRows.value.map(row => row.name.trim()).filter(Boolean))
const diagnostics = computed(() => diagnosticsForSource(
  form.value.source,
  validation.value,
  safeFutureFunctions(form.value.source),
))
// 均线设置区（2026-12-05 用户拍板：训练页不再提供 MA 设置按钮，均线在公式管理器里改）
const maDraft = ref<MaSettings>({ version: 1, lines: appMaSettings.value.lines.map(line => ({ ...line })) })
const maError = ref('')
const maSaved = ref(false)
watch(appMaSettings, value => { maDraft.value = { version: 1, lines: value.lines.map(line => ({ ...line })) } }, { deep: true })
function applyMaPreset(periods: readonly number[]): void { maDraft.value = maPreset(periods); maError.value = ''; maSaved.value = false }
function saveMa(): void {
  const problem = maValidationError(maDraft.value)
  if (problem) { maError.value = problem; maSaved.value = false; return }
  try {
    saveMaSettings({ version: 1, lines: maDraft.value.lines.map(line => ({ period: Number(line.period), color: line.color })) })
    maError.value = ''
    maSaved.value = true
  } catch (failure) {
    maError.value = failure instanceof Error ? failure.message : '无法保存均线设置'
    maSaved.value = false
  }
}
// 一键修复：只改编辑器内容（可撤销），不写公式库。
const quickFixes = computed(() => formulaQuickFixes(form.value.source))
const quickFixGroups = computed(() => {
  const groups = new Map<string, { id: string; title: string; fixes: FormulaQuickFix[] }>()
  for (const fix of quickFixes.value) {
    const existing = groups.get(fix.id)
    if (existing) existing.fixes.push(fix)
    else groups.set(fix.id, { id: fix.id, title: fix.title, fixes: [fix] })
  }
  return [...groups.values()]
})
function quickFixText(fix: FormulaQuickFix): string { return fix.replaceWith ?? fix.insert ?? '' }
function applyQuickFix(fix: FormulaQuickFix): void {
  if (editor.value) { editor.value?.applyEdit(fix.from, fix.to, quickFixText(fix)); return }
  form.value.source = applyFormulaQuickFix(form.value.source, fix)
}
function applyQuickFixGroup(group: { fixes: FormulaQuickFix[] }): void {
  if (editor.value) {
    editor.value?.applyEdits(group.fixes.map(fix => ({ from: fix.from, to: fix.to, insert: quickFixText(fix) })))
    return
  }
  form.value.source = applyFormulaQuickFixes(form.value.source, group.fixes)
}
function applyAllQuickFixes(): void {
  if (editor.value) {
    editor.value?.applyEdits(quickFixes.value.map(fix => ({ from: fix.from, to: fix.to, insert: quickFixText(fix) })))
    return
  }
  form.value.source = applyFormulaQuickFixes(form.value.source, quickFixes.value)
}
function previewQuickFix(fix: FormulaQuickFix | undefined): void {
  if (!fix) return
  const source = form.value.source
  const start = Math.max(0, fix.from - 36)
  const end = Math.min(source.length, fix.to + 36)
  const head = source.slice(start, fix.from)
  const tail = source.slice(Math.min(fix.to, source.length), end)
  const original = source.slice(fix.from, fix.to) || '（空位置）'
  quickFixPreview.value = {
    title: fix.title,
    before: head + '⟦' + original + '⟧' + tail,
    after: head + '⟦' + quickFixText(fix) + '⟧' + tail,
  }
  editor.value?.highlightRanges([{ from: fix.from, to: fix.to }])
}
function clearQuickFixPreview(): void {
  quickFixPreview.value = null
  editor.value?.clearHighlight()
}
const problems = computed(() => {
  const list: Array<{ key: string; severity: 'error' | 'warning'; message: string; line?: number; column?: number }> = []
  const result = validation.value
  if (result && !result.ok) {
    const at = sourceLocation(form.value.source, result.error)
    list.push({
      key: 'syntax',
      severity: 'error',
      message: at ? result.error.message.replace(/（第 \d+ 行第 \d+ 列）/, `（第 ${at.line} 行第 ${at.column} 列）`) : result.error.message,
      line: at?.line,
      column: at?.column,
    })
  }
  for (const name of safeFutureFunctions(form.value.source)) {
    list.push({ key: 'future:' + name, severity: 'warning', message: `${name} 是未来函数，确认前可能重绘；允许使用。` })
  }
  for (const warning of mergedWarnings(sourceWarnings.value, trialWarnings.value)) {
    if (!list.some(item => item.message === warning)) list.push({ key: 'warning:' + warning, severity: 'warning', message: warning })
  }
  if (previewError.value) list.push({ key: 'preview', severity: 'error', message: previewError.value })
  return list
})
const validationState = computed<'idle' | 'checking' | 'ok' | 'error'>(() => {
  if (validating.value) return 'checking'
  if (form.value.source.trim() === '') return 'idle'
  if (validation.value?.ok === false) return 'error'
  if (validation.value?.ok) return 'ok'
  return 'idle'
})
const validationSummary = computed(() => {
  if (isBuiltin.value && validationState.value === 'idle') return '内置示例 · 只读'
  if (validationState.value === 'checking') return '正在检查语法…'
  if (validationState.value === 'idle') return form.value.source.trim() === '' ? '等待输入' : '尚未校验'
  if (validationState.value === 'error') return validation.value?.ok === false ? '语法未通过' : '语法未通过'
  const future = validation.value?.ok ? validation.value.futureFunctions : []
  return future.length ? `语法通过 · 未来函数 ${future.length}` : '语法通过'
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
  dialect: form.value.dialect,
  parameters: parameterRows.value.map(({ name, min, max, defaultValue, trial }) => ({ name, min, max, defaultValue, trial })),
}))
const dependencyState = {
  available: '本步可用', unavailable: '本步缺少', unsupported: '尚未实现', unverified: '历史未证实', undetermined: '待运行确认',
} as const

function safeFutureFunctions(source: string): string[] {
  try { return scanFutureFunctions(source) } catch { return [] }
}
function messageOf(failure: unknown): string {
  if (failure instanceof ApiError) return failure.message
  return failure instanceof Error ? failure.message : '请求失败'
}
function mergedWarnings(left: string[], right: string[]): string[] {
  const merged = [...left]
  for (const warning of right) if (!merged.includes(warning)) merged.push(warning)
  return merged
}
function invalidatePreview(): void {
  previewVersion.value++
  preview.value = null
  previewError.value = ''
  trialWarnings.value = []
  dependencies.value = undefined
  previewParameterNote.value = ''
}
function resetTransientState(): void {
  validation.value = null
  sourceWarnings.value = []
  invalidatePreview()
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
  selectedId.value = item.id
  form.value = {
    name: item.name, description: item.description, placement: item.placement,
    dialect: item.dialect ?? 'trainer-legacy', source: item.source, enabled: item.enabled,
  }
  parameterRows.value = (item.parameters ?? []).map(parameter => ({ ...parameter, id: ++nextParameterId, trial: '' }))
  resetTransientState()
  documentKey.value++
  nextTick(() => editor.value?.focus())
}
function startNew(placement: Placement): void {
  selectedId.value = null
  form.value = { name: '', description: '', placement, dialect: 'trainer-legacy', source: '', enabled: true }
  parameterRows.value = []
  resetTransientState()
  consoleTab.value = 'details'
  documentKey.value++
  nextTick(() => editor.value?.focus())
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
  validating.value = true
  if (!silent) error.value = ''
  try {
    const result = await validateFormula(form.value.source, parameterDefinitions(), form.value.dialect)
    validation.value = result
    sourceWarnings.value = result.warnings
    if (!result.ok) consoleTab.value = 'problems'
    if (silent) saveMessage.value = ''
  } catch (failure) {
    const message = messageOf(failure)
    validation.value = { ok: false, error: { kind: 'runtime', message }, warnings: [] }
    if (!silent) error.value = message
  } finally {
    validating.value = false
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
async function runPreview(): Promise<void> {
  if (autoValidateTimer) { clearTimeout(autoValidateTimer); autoValidateTimer = null }
  if (form.value.source.trim() === '') {
    previewError.value = '公式源码不能为空'
    return
  }
  busy.value = true
  invalidatePreview()
  const version = previewVersion.value
  error.value = ''
  try {
    const parameters = parameterDefinitions()
    if (!validation.value?.ok) {
      const check = await validateFormula(form.value.source, parameters, form.value.dialect)
      if (version !== previewVersion.value) return
      validation.value = check
      sourceWarnings.value = check.warnings
      if (!check.ok) { consoleTab.value = 'problems'; return }
    }
    const ctx = props.chartContext
    if (ctx === null) throw new Error('训练图表尚未就绪，请刷新后再预览')
    if (ctx) {
      const block = studioInputBlock(ctx, form.value.source)
      if (block) throw new Error(block)
    }
    const active = ctx === undefined ? (await fetchActiveTraining()).training : null
    if (version !== previewVersion.value) return
    const trial = parameterRows.value.flatMap(row => row.trial === '' ? [] : [[row.name.trim(), row.trial] as const])
    const parameterOverrides = trial.length ? Object.fromEntries(trial) : undefined
    const input = {
      draftId: selectedId.value ?? undefined,
      draftName: form.value.name.trim() || undefined,
      source: form.value.source,
      dialect: form.value.dialect,
      parameters,
      parameterOverrides,
      limit: STUDIO_LIMIT,
    }
    const trainingId = ctx?.trainingId ?? active?.id
    const result = trainingId === undefined
      ? await evaluateFormula({ ...input, code: previewCode.value.trim() || '600519' })
      : await evaluateFormula({
          ...input, trainingId, timeframe: ctx?.timeframe ?? '1D',
          observation: ctx?.observation ?? (active ? formulaDisclosureOf(active) : undefined),
        })
    if (version !== previewVersion.value) return
    if (result.ok && ctx && studioTail.value && !matchesStudioAxis(result, studioTail.value, ctx.timeframe, ctx.bars.length)) {
      throw new Error('试算结果与本步行情不同轴，已清除草稿。请刷新图表后再预览。')
    }
    dependencies.value = result.dependencies
    previewHideDates.value = ctx?.hideDates ?? (active?.random?.hideTime === true || (active?.blind === true && active.currentDate === null))
    if (result.ok) {
      previewParameterNote.value = trial.length
        ? '试算值 ' + trial.map(([name, value]) => `${name}=${value}`).join('、') + ' · 未保存，不影响挂图'
        : parameters.length ? '按缺省值试算' : ''
      preview.value = result
      trialWarnings.value = result.warnings
      consoleTab.value = 'problems'
    } else {
      preview.value = null
      previewError.value = result.error.message
      trialWarnings.value = result.warnings
      consoleTab.value = 'problems'
    }
  } catch (failure) {
    if (version === previewVersion.value) { previewError.value = messageOf(failure); consoleTab.value = 'problems' }
  } finally {
    busy.value = false
  }
}
function locateProblem(problem: { line?: number; column?: number }): void {
  if (!problem.line || !problem.column) return
  editor.value?.locate(problem.line, problem.column)
}
function onCursor(line: number, column: number): void {
  cursor.value = { line, column }
}
watch(items, () => {
  invalidatePreview()
  if (selectedId.value !== null && !items.value.some(item => item.id === selectedId.value)) startNew(form.value.placement)
}, { flush: 'sync' })
watch([() => form.value.name, () => form.value.placement, () => form.value.dialect], invalidatePreview, { flush: 'sync' })
watch(() => form.value.source, invalidatePreview, { flush: 'sync' })
watch(() => parameterRows.value.map(row => [row.name, row.min, row.max, row.defaultValue, row.trial]), () => {
  invalidatePreview()
  scheduleAutoValidate()
}, { deep: true })
watch(() => props.chartContext, invalidatePreview, { flush: 'sync' })
onUnmounted(() => {
  listVersion++
  previewVersion.value++
  if (autoValidateTimer) clearTimeout(autoValidateTimer)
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
        <button type="button" class="studio-btn" :disabled="busy || isBuiltin" @click="runValidate(false)">校验</button>
        <button type="button" class="studio-btn primary" :disabled="busy || form.source.trim() === ''" @click="save">保存</button>
      </div>
    </header>

    <p v-if="error" class="studio-alert" role="alert">{{ error }}</p>

    <div class="studio-body">
      <aside class="studio-library" aria-label="公式库">
        <div class="library-tools">
          <input v-model="query" type="search" aria-label="搜索公式" placeholder="搜索公式名或说明" />
          <div class="library-new">
            <button type="button" title="新建主图公式" @click="startNew('main')">+ 主图</button>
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
            v-model="form.name" class="formula-name" aria-label="公式名称" maxlength="64"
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
          <label class="head-field">口径
            <select v-model="form.dialect" :disabled="!canEditSource">
              <option value="trainer-legacy">训练器原口径</option>
              <option value="tdx-a-share-v1">通达信 A 股 v1</option>
            </select>
          </label>
        </div>
        <div class="editor-code">
          <FormulaCodeEditor
            ref="editor" :model-value="form.source" :document-key="documentKey" :disabled="!canEditSource" :diagnostics="diagnostics"
            :parameters="parameterNames" :formula-names="formulaNames" :builtin-indicators="['MACD', 'KDJ', 'VOL']"
            @update:model-value="updateSource" @cursor="onCursor" @save="save" @run="runPreview"
          />
        </div>
        <div class="editor-status">
          <span class="status-position">行 {{ cursor.line }}，列 {{ cursor.column }}</span>
          <span class="status-dialect">{{ form.dialect === 'tdx-a-share-v1' ? '通达信 A 股 v1 · 量按手' : '训练器原口径 · 量按股' }}</span>
          <span class="status-validation" :class="validationState"><i />{{ validationSummary }}</span>
          <span class="status-spacer" />
          <span class="status-hint">Ctrl+Space 补全 · Ctrl+S 保存 · Ctrl+Enter 预览</span>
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
              <button v-for="problem in problems" :key="problem.key" type="button" class="problem-row" :class="problem.severity" @click="locateProblem(problem)">
                <span class="problem-kind">{{ problem.severity === 'error' ? '错误' : '提示' }}</span>
                <span class="problem-text">{{ problem.message }}</span>
                <span v-if="problem.line" class="problem-at">第 {{ problem.line }} 行{{ problem.column ? ` 第 ${problem.column} 列` : '' }}</span>
              </button>
              <p v-if="problems.length === 0" class="console-empty">没有待处理的问题。编辑后会停顿 0.65 秒自动检查语法。</p>
              <div v-if="quickFixGroups.length" class="quick-fixes" @mouseleave="clearQuickFixPreview">
                <div class="quick-fix-head">
                  <p>可一键修复 {{ quickFixes.length }} 处（只改编辑器内容，可 Ctrl+Z 撤销，不会自动保存）</p>
                  <button type="button" class="studio-btn small" @click="applyAllQuickFixes">全部应用</button>
                </div>
                <div v-if="quickFixPreview" class="quick-fix-preview" aria-live="polite">
                  <strong>{{ quickFixPreview.title }}</strong>
                  <p><span>改前</span><code>{{ quickFixPreview.before }}</code></p>
                  <p><span>改后</span><code>{{ quickFixPreview.after }}</code></p>
                </div>
                <div
                  v-for="group in quickFixGroups" :key="group.id" class="quick-fix-row"
                  @mouseenter="previewQuickFix(group.fixes[0])" @focusin="previewQuickFix(group.fixes[0])"
                >
                  <span class="quick-fix-text">{{ group.title }}<b v-if="group.fixes.length > 1"> × {{ group.fixes.length }}</b></span>
                  <button type="button" class="studio-btn small" @click="applyQuickFixGroup(group)">一键修复</button>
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
                <input v-model.number="line.period" type="number" min="0" :max="MA_MAX_PERIOD" step="1" aria-label="第 1 条均线周期" />
                <input v-model="line.color" type="color" :aria-label="'第 ' + (index + 1) + ' 条均线颜色'" />
              </div>
              <p v-if="maError" class="ma-error" role="alert">{{ maError }}</p>
              <div class="ma-actions">
                <button type="button" class="studio-btn primary" @click="saveMa">保存均线设置</button>
                <button type="button" class="studio-btn" @click="applyMaPreset(MA_PRESETS[0].periods)">恢复默认</button>
                <span v-if="maSaved" class="ma-saved" role="status">已保存，图表已更新</span>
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
        <section class="inspector-block preview-block">
          <header class="inspector-head">
            <div><h2>预览</h2><p>{{ preview ? '末尾 ' + STUDIO_LIMIT + ' 根 · 与训练同步' : '只读试算，不挂图' }}</p></div>
            <button type="button" class="studio-btn small" :disabled="busy || chartPending" @click="runPreview">{{ preview ? '重新预览' : '运行预览' }}</button>
          </header>
          <p v-if="chartPending" class="inspector-note">训练图表尚未就绪；刷新训练页后再预览。</p>
          <p v-else-if="!contextual" class="inspector-note">独立预览：使用指定证券的本地日线，不读取训练快照。</p>
          <label v-if="!contextual && !chartPending" class="inspector-code">证券代码
            <input v-model="previewCode" inputmode="numeric" maxlength="6" placeholder="600519" />
          </label>
          <p v-if="previewParameterNote" class="inspector-note accent">{{ previewParameterNote }}</p>
          <p v-if="previewError" class="inspector-error" role="alert">{{ previewError }}</p>
          <div class="preview-canvas">
            <FormulaPlotPreview
              :result="preview" :tail="studioTail" :placement="form.placement"
              :hide-dates="previewHideDates" :market-label="contextual ? '当前训练' : '本地日线'"
            />
          </div>
          <p v-if="!preview && !previewError" class="inspector-note">点「运行预览」在本步行情上试算草稿。保存前不会改变图表。</p>
        </section>

        <section class="inspector-block">
          <header class="inspector-head"><div><h2>校验</h2><p>语法与未来函数</p></div></header>
          <dl class="validation-grid">
            <div><dt>状态</dt><dd :class="validationState">{{ validationSummary }}</dd></div>
            <div><dt>源码</dt><dd>{{ form.source.split('\n').length }} 行 · {{ form.source.length }} 字符</dd></div>
            <div><dt>公式库</dt><dd>{{ currentNode?.builtin ? '内置示例' : selectedId === null ? '未保存草稿' : '用户公式 #' + selectedId }}</dd></div>
          </dl>
          <ul v-if="validation?.ok && validation.warnings.length" class="inspector-list">
            <li v-for="warning in validation.warnings" :key="warning">{{ warning }}</li>
          </ul>
        </section>

        <section v-if="dependencies" class="inspector-block">
          <header class="inspector-head"><div><h2>数据依赖</h2><p>本步现场</p></div></header>
          <ul class="dependency-list">
            <li v-for="item in dependencies.items" :key="[item.field, item.axis, item.origin, item.state].join('/')">
              <div><code>{{ item.field }}</code><span>{{ item.origin === 'helper' ? '辅助' : '本式' }} · {{ item.axis }} · {{ dependencyState[item.state] }}</span></div>
              <small>{{ item.purpose }}｜{{ item.source }}</small>
            </li>
          </ul>
          <p v-if="dependencies.firstMissing" class="inspector-error">首个缺项：{{ dependencies.firstMissing }}</p>
        </section>
      </aside>
    </div>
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
.editor-code { min-width: 0; min-height: 0; overflow: hidden; padding: 8px 10px; }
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
.quick-fix-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.quick-fix-head p { margin: 0; color: var(--text-secondary); font-size: var(--font-size-xs); }
.quick-fix-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 6px; border-radius: 5px; }
.quick-fix-row:hover, .quick-fix-row:focus-within { background: var(--surface-hover); }
.quick-fix-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--font-size-sm); }
.quick-fix-text b { color: var(--text-muted); font-weight: 500; }
.quick-fix-preview { display: grid; gap: 4px; margin: 4px 6px 2px; padding: 7px 8px; border: 1px solid var(--surface-border); border-radius: 6px; background: var(--surface-card); }
.quick-fix-preview strong { color: var(--text-secondary); font-size: var(--font-size-xs); font-weight: 600; }
.quick-fix-preview p { display: grid; grid-template-columns: 30px minmax(0, 1fr); gap: 6px; margin: 0; align-items: baseline; }
.quick-fix-preview span { color: var(--text-muted); font-size: var(--font-size-xs); }
.quick-fix-preview code { overflow-wrap: anywhere; color: var(--text-primary); font-family: 'Cascadia Mono', Consolas, monospace; font-size: var(--font-size-xs); }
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
.problem-row.warning .problem-kind { color: #b07a1f; }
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
.studio-btn:focus-visible, .library-new button:focus-visible, .library-row:focus-visible, .console-tabs button:focus-visible, .library-filter button:focus-visible, .parameter-add:focus-visible, .parameter-remove:focus-visible {
  outline: var(--focus-ring-width) solid var(--focus-ring-color); outline-offset: 1px;
}
.studio-btn:active:not(:disabled), .library-new button:active, .library-row:active { transform: translateY(.5px); }
.formula-studio small { font-size: inherit; }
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
  .status-hint, .status-dialect { display: none; }
}
</style>
