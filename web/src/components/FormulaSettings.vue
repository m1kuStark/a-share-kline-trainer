<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  ApiError, createFormula, deleteFormula, evaluateFormula, fetchActiveTraining, fetchFormulas, formulaDisclosureOf, hasPendingFormulaWrite,
  updateFormula, validateFormula,
  type FormulaEvaluationResult, type FormulaValidationResult, type FormulaView,
} from '../api'
import FormulaPlotPreview from './FormulaPlotPreview.vue'
import type FormulaSourceEditor from './FormulaSourceEditor.vue'
import type FormulaExportCompare from './FormulaExportCompare.vue'
import type { StudioBar, matchesStudioAxis, sourceLocation, studioInputBlock } from '../formulaStudio'
import type { FormulaPreviewContext } from '../api'
import type { FormulaDialect } from '../formula-engine/types/MarketData'
import type { FormulaParameterDefinition } from '../formula-engine/parameters'
import { formulaLibrary as items } from '../formulaLibraryChanges'

// 训练页公式管理和设置「公式指标」共用的本机公式编辑器。
// 管理本机 SQLite 公式库（M9-04A 契约）：列表/新建/编辑/校验/粘贴导入/预览/删除。
// 仅图表显示用途；不写训练、不下单；跨公式引用要求被引用公式名为纯英文。

type OkEvaluation = Extract<FormulaEvaluationResult, { ok: true }>
type Placement = 'main' | 'sub'
type ParameterDraft = { id: number; name: string; min: number | ''; max: number | ''; defaultValue: number | ''; trial: number | '' }
const definitionFields = [['min', '最小值'], ['max', '最大值'], ['defaultValue', '缺省值']] as const

type StudioTools={editor:typeof FormulaSourceEditor; window:(bars:readonly import('../api').Bar[])=>StudioBar[];
  matchesStudioAxis:typeof matchesStudioAxis;sourceLocation:typeof sourceLocation;studioInputBlock:typeof studioInputBlock;limit:number}
const props=defineProps<{chartContext?:FormulaPreviewContext|null; studio?:StudioTools; exportTool?:typeof FormulaExportCompare}>()
const sourceEditor=ref<InstanceType<typeof FormulaSourceEditor>|null>(null)
const studioTail=computed(()=>props.studio && props.chartContext ? props.studio.window(props.chartContext.bars) : [])
const periodName = {'1D':'日K','1W':'周K','1M':'月K'} as const
let previewVersion=0
const previewHideDates=ref(false)

const sectionRef = ref<HTMLElement | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const selectedId = ref<number | null>(null)
const confirmDelete = ref(false)
const saveMessage = ref('')
const validation = ref<FormulaValidationResult | null>(null)
const sourceWarnings = ref<string[]>([])
const trialWarnings = ref<string[]>([])
const warnings = computed(() => mergedWarnings(sourceWarnings.value, trialWarnings.value))
const preview = ref<OkEvaluation | null>(null)
const previewError = ref('')
const dependencies = ref<FormulaEvaluationResult['dependencies']>(undefined)
const dependencyState = {available:'本步可用', unavailable:'本步缺少', unsupported:'尚未实现', unverified:'历史未证实', undetermined:'待运行确认'} as const
const previewCode = ref('600519')
const previewParameterNote = ref('')
const parameterRows = ref<ParameterDraft[]>([])
let nextParameterId = 0
let listVersion = 0
const form = ref<{ name: string; description: string; placement: Placement; dialect: FormulaDialect; source: string; enabled: boolean }>({
  name: '', description: '', placement: 'sub', dialect: 'trainer-legacy', source: '', enabled: true,
})

const exportDraft=computed(()=>({name:form.value.name,source:form.value.source,dialect:form.value.dialect,
  parameters:parameterRows.value.map(({name,min,max,defaultValue,trial})=>({name,min,max,defaultValue,trial}))}))
const isBuiltin = computed(() => items.value.find(item => item.id === selectedId.value)?.builtin ?? false)
const canEditSource = computed(() => !busy.value && !isBuiltin.value)

const parameterIssue=computed(()=>validation.value?.ok===false && validation.value.error.kind==='runtime')
const sourceAt=computed(()=>validation.value?.ok===false ? props.studio?.sourceLocation(form.value.source,validation.value.error) ?? null : null)
const validationMessage=computed(()=>{
  if (validation.value?.ok!==false) return ''
  const msg=validation.value.error.message, at=props.studio && sourceAt.value
  return at ? msg.replace(/（第 \d+ 行第 \d+ 列）/,`（第 ${at.line} 行第 ${at.column} 列）`) : msg
})
function updateSource(text:string){form.value.source=text;resetTransientState()}
function messageOf(failure: unknown): string {
  if (failure instanceof ApiError) return failure.message
  return failure instanceof Error ? failure.message : '请求失败'
}

function invalidatePreview(): void {
  previewVersion++
  trialWarnings.value = []
  preview.value = null
  previewError.value = ''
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
    name: item.name, description: item.description, placement: item.placement, dialect: item.dialect ?? 'trainer-legacy', source: item.source, enabled: item.enabled,
  }
  parameterRows.value = (item.parameters ?? []).map(parameter => ({ ...parameter, id: ++nextParameterId, trial: '' }))
  resetTransientState()
}

function startNew(): void {
  selectedId.value = null
  form.value = { name: '', description: '', placement: 'sub', dialect: 'trainer-legacy', source: '', enabled: true }
  parameterRows.value = []
  resetTransientState()
}

async function runValidate(): Promise<void> {
  if (form.value.source.trim() === '') {
    validation.value = { ok: false, error: { kind: 'parser', message: '公式源码不能为空' }, warnings: [] }
    return
  }
  busy.value = true
  error.value = ''
  try {
    const result = await validateFormula(form.value.source, parameterDefinitions(), form.value.dialect)
    validation.value = result
    sourceWarnings.value = result.warnings
    saveMessage.value = ''
  } catch (failure) {
    error.value = messageOf(failure)
  } finally {
    busy.value = false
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
    startNew()
    saveMessage.value = '已删除公式'
  } catch (failure) {
    error.value = messageOf(failure)
  } finally {
    busy.value = false
  }
}

async function runPreview(): Promise<void> {
  if (form.value.source.trim() === '') {
    previewError.value = '公式源码不能为空'
    return
  }
  busy.value = true
  invalidatePreview()
  const version = previewVersion
  error.value = ''
  try {
    const parameters = parameterDefinitions()
    const trial = parameterRows.value.flatMap(row => row.trial === '' ? [] : [[row.name.trim(), row.trial] as const])
    const parameterOverrides = trial.length ? Object.fromEntries(trial) : undefined
    const input = { draftId:selectedId.value ?? undefined, draftName:form.value.name.trim() || undefined, source: form.value.source, dialect: form.value.dialect, parameters, parameterOverrides, limit: props.studio?.limit ?? 120 }
    const ctx = props.chartContext
    if (ctx === null || (props.studio && !ctx)) throw new Error('训练图表尚未就绪，请刷新后再预览')
    // Only the root-source validation can identify a character in this editor; helper/runtime errors cannot.
    if (props.studio && !validation.value?.ok) {
      const check=await validateFormula(input.source, parameters, input.dialect)
      if(version!==previewVersion) return
      validation.value=check; sourceWarnings.value=check.warnings
      if(!check.ok) return
    }
    if(props.studio && ctx){
      const block=props.studio.studioInputBlock(ctx,input.source)
      if(block) throw new Error(block)
    }
    // A failed active-session lookup is not evidence that there is no training.
    const active = ctx === undefined ? (await fetchActiveTraining()).training : null
    if (version !== previewVersion) return
    const trainingId = ctx?.trainingId ?? active?.id
    const result = trainingId === undefined
      ? await evaluateFormula({ ...input, code: previewCode.value.trim() || '600519' })
      : await evaluateFormula({ ...input, trainingId, timeframe: ctx?.timeframe ?? '1D',
        observation: ctx?.observation ?? (active ? formulaDisclosureOf(active) : undefined) })
    if (version !== previewVersion) return
    if (result.ok && props.studio && (!ctx || !props.studio.matchesStudioAxis(result,studioTail.value,ctx.timeframe,ctx.bars.length))) {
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
    } else {
      preview.value = null
      previewError.value = result.error.message
      trialWarnings.value = result.warnings
    }
  } catch (failure) {
    if (version === previewVersion) previewError.value = messageOf(failure)
  } finally {
    busy.value = false
  }
}

function mergedWarnings(left: string[], right: string[]): string[] {
  const merged = [...left]
  for (const warning of right) if (!merged.includes(warning)) merged.push(warning)
  return merged
}

watch(items, () => {
  invalidatePreview()
  if (selectedId.value !== null && !items.value.some(item => item.id === selectedId.value)) startNew()
},{flush:'sync'})
watch([()=>form.value.name,()=>form.value.placement],invalidatePreview,{flush:'sync'})
watch(()=>props.chartContext,invalidatePreview,{flush:'sync'})
onUnmounted(() => { listVersion += 1; previewVersion++ })
onMounted(async () => {
  await load()
  await nextTick()
  const content = sectionRef.value?.closest('.settings-content') as HTMLElement | null
  content?.scrollTo({ top: 0 })
})
</script>

<template>
  <section ref="sectionRef" class="settings-section formula-settings" aria-label="公式指标">
    <header v-if="studio" class="studio-intro"><div><span class="studio-kicker">本机公式库</span><h3>训练步工作台</h3></div><p>在当前行情上试算草稿。只有点保存，才会改变已启用的指标。</p></header>
    <h3 v-else>公式指标</h3>
    <p v-if="!studio" class="settings-section-note">
      管理本机保存的公式（SQLite，随训练数据目录备份与迁移），支持直接粘贴通达信多行或单行公式文本。
      公式只用于图表显示与预览，不写训练、不下单；跨公式引用要求被引用公式名为纯英文，中文名仅作显示。
    </p>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <div class="formula-layout" :class="{'studio-layout':studio}">
      <div class="formula-list-pane">
        <div class="formula-list-head">
          <strong>公式列表（{{ items.length }}）</strong>
          <button class="ghost-button" type="button" :disabled="busy" @click="startNew">新建</button>
        </div>
        <p v-if="loading" class="settings-section-note" role="status">读取中…</p>
        <ul class="formula-list" aria-label="公式列表">
          <li v-for="item in items" :key="item.id">
            <button
              type="button" class="formula-item" :class="{ selected: selectedId === item.id }"
              :aria-pressed="selectedId === item.id" :data-formula-id="item.id" :disabled="busy || hasPendingFormulaWrite(item.id)" @click="select(item)"
            >
              <span class="formula-item-name">
                {{ item.name }}
                <span v-if="item.builtin" class="formula-badge">内置</span>
                <span v-if="!item.enabled" class="formula-badge muted">已停用</span>
                <span v-if="hasPendingFormulaWrite(item.id)" class="formula-badge muted">正在写入…</span>
              </span>
              <span class="formula-item-meta">{{ item.placement === 'main' ? '主图叠加' : '副图指标' }}<template v-if="item.futureFunctions.length"> · 未来函数：{{ item.futureFunctions.join('、') }}</template></span>
            </button>
          </li>
          <li v-if="!loading && items.length === 0" class="formula-empty">还没有公式；点击「新建」后粘贴通达信公式源码。</li>
        </ul>
      </div>

      <div class="formula-editor">
        <div v-if="studio" class="work-title"><span>01</span><h4>公式编辑</h4></div>
        <div class="formula-grid">
          <label class="formula-field">
            <span>公式名（跨公式引用需纯英文）</span>
            <input v-model="form.name" aria-label="公式名称" maxlength="64" :disabled="busy || isBuiltin" placeholder="如 MY_MA5 或 周线MACD" />
          </label>
          <label class="formula-field">
            <span>显示位置</span>
            <select v-model="form.placement" aria-label="显示位置" :disabled="busy || isBuiltin">
              <option value="main">主图叠加</option>
              <option value="sub">副图指标</option>
            </select>
          </label>
        </div>
        <label class="formula-field">
          <span>公式口径</span>
          <select v-model="form.dialect" aria-label="公式口径" :disabled="!canEditSource" @change="resetTransientState">
            <option value="trainer-legacy">训练器原口径（成交量：股）</option>
            <option value="tdx-a-share-v1">通达信 A 股 v1（成交量：手）</option>
          </select>
          <small class="settings-section-note">{{ form.dialect === 'tdx-a-share-v1' ? '日 / 周 / 月周期码为 5 / 6 / 7；普通周月柱的日期取最后一个已披露交易日。' : '保留旧公式的成交量、周期码和日期；切换口径后可先预览，再决定是否保存。' }}</small>
        </label>
        <label class="formula-field">
          <span>说明（可选）</span>
          <input v-model="form.description" aria-label="公式说明" maxlength="500" :disabled="busy" />
        </label>
        <div v-if="studio" class="formula-field"><span>公式源码</span><component :is="studio.editor" ref="sourceEditor" :model-value="form.source" :disabled="!canEditSource" @update:model-value="updateSource" /></div>
        <label v-else class="formula-field">
          <span>公式源码（支持粘贴通达信多行/单行文本；// 与块注释均可）</span>
          <textarea v-model="form.source" @input="resetTransientState" aria-label="公式源码" rows="8" spellcheck="false" :disabled="!canEditSource" placeholder="MA5:MA(CLOSE,5);&#10;MA10:MA(CLOSE,10);"></textarea>
        </label>
        <fieldset v-if="!isBuiltin || parameterRows.length" class="formula-parameters" :disabled="busy">
          <legend>公式参数 <span class="settings-section-note">（可选）</span></legend>
          <div class="formula-parameters-head">
            <p class="settings-section-note">缺省值用于挂图；试算值只影响本次预览。</p>
            <button v-if="!isBuiltin" class="ghost-button" type="button" :disabled="parameterRows.length >= 32" @click="addParameter">添加参数</button>
          </div>
          <div v-for="(row, index) in parameterRows" :key="row.id" class="formula-parameter-row">
            <label class="formula-field">
              <span>名称</span>
              <input v-model="row.name" :aria-label="'参数名称 ' + (index + 1)" :disabled="isBuiltin" placeholder="N" spellcheck="false" @input="resetTransientState" />
            </label>
            <label v-for="[key, label] in definitionFields" :key="key" class="formula-field">
              <span>{{ label }}</span>
              <input v-model="row[key]" type="number" step="any" :aria-label="label + ' ' + (index + 1)" :disabled="isBuiltin" @input="resetTransientState" />
            </label>
            <label class="formula-field formula-trial-field">
              <span>试算值</span>
              <input v-model="row.trial" type="number" step="any" :aria-label="'试算值 ' + (index + 1)" placeholder="用缺省值" @input="invalidatePreview" />
            </label>
            <button v-if="!isBuiltin" class="ghost-button" type="button" :aria-label="'移除参数 ' + (index + 1)" @click="removeParameter(row.id)">移除</button>
          </div>
        </fieldset>
        <div class="formula-actions">
          <button class="ghost-button" type="button" :disabled="busy" @click="runValidate">校验</button>
          <button class="ghost-button" type="button" :disabled="busy || form.source.trim() === ''" @click="runPreview">预览</button>
          <button class="trade-action buy" type="button" :disabled="busy || form.source.trim() === '' || form.name.trim() === ''" @click="save">
            {{ busy ? '处理中…' : selectedId === null ? '保存新公式' : '保存修改' }}
          </button>
          <button v-if="selectedId !== null && !isBuiltin" class="ghost-button formula-danger" type="button" :disabled="busy" @click="remove">
            {{ confirmDelete ? '再次点击确认删除' : '删除' }}
          </button>
        </div>
        <label class="formula-field">
          <span>在图表启用（主图叠加/副图窗格；内置示例默认停用，勾选后渲染）</span>
          <span class="formula-enabled-toggle"><input v-model="form.enabled" type="checkbox" aria-label="在图表启用" :disabled="busy" /> 启用</span>
        </label>
        <label v-if="!studio && chartContext === undefined && (preview === null || preview.dataSource.kind === 'tdx')" class="formula-field formula-preview-code">
          <span>预览证券代码（无进行中训练时使用，需已连接通达信日线）</span>
          <input v-model="previewCode" aria-label="预览证券代码" :disabled="busy" spellcheck="false" @input="invalidatePreview" />
        </label>
        <p v-if="saveMessage" class="settings-saved" role="status">{{ saveMessage }}</p>
      </div>
      <div class="formula-results">
        <div v-if="studio" class="work-title"><span>02</span><h4>本步行情</h4><small>{{ chartContext ? periodName[chartContext.timeframe] + ' · 已披露 ' + chartContext.bars.length + ' 根' : '待训练图表就绪' }}</small></div>
        <div v-if="studio || preview" :class="{'formula-preview':preview,'market-frame':studio}" :aria-label="preview ? '公式预览' : undefined">
          <div v-if="preview" class="formula-preview-head">
            <strong>{{ periodName[preview.dataSource.timeframe] }}预览</strong>
            <span class="settings-section-note">{{ studio ? '本步行情' : preview.dataSource.note }}；计算 {{ preview.dataSource.calculationBars }} 根，显示 {{ preview.bars.length }} 根<template v-if="!previewHideDates"> · {{ preview.bars[0]?.date }} → {{ preview.bars.at(-1)?.date }}</template><template v-else> · 日期已隐藏</template></span>
          </div>
          <p v-else-if="studio" class="settings-section-note">{{ studioTail.length ? '基础行情 · 显示最近 '+studioTail.length+' 根' : '本步行情未就绪，不另取证券行情。' }}</p>
          <FormulaPlotPreview :result="preview" :tail="studio ? studioTail : undefined" :placement="form.placement" :hide-dates="chartContext?.hideDates" />
          <p v-if="previewParameterNote" class="formula-preview-note">{{ previewParameterNote }}</p>
        </div>
        <section v-if="studio" class="studio-diagnostics" aria-label="工作台诊断"><dl>
          <div><dt>语法</dt><dd>{{ !validation ? '未校验' : validation.ok ? '已通过' : parameterIssue ? '未判定' : '未通过' }}</dd></div>
          <div><dt>本步数据</dt><dd>{{ dependencies?.firstMissing ? '缺少 '+dependencies.firstMissing : preview ? '试算可用' : previewError ? '试算失败' : '待试算' }}</dd></div>
          <div><dt>图上输出</dt><dd>{{ preview ? '草稿 · '+preview.outputs.length+' 个输出 / '+preview.drawings.length+' 个图元' : '无草稿层' }}</dd></div>
        </dl></section>
        <p v-if="validation" class="formula-status" :class="validation.ok ? 'ok' : 'fail'" role="status">
          <template v-if="validation.ok">✓ 校验通过<template v-if="validation.futureFunctions.length">；未来函数：{{ validation.futureFunctions.join('、') }}（允许使用，图表会标记）</template></template>
          <template v-else>✕ <template v-if="studio && parameterIssue">参数声明：</template>{{ validationMessage }} <button v-if="studio && sourceAt" type="button" class="ghost-button locate" @click="sourceEditor?.locate(sourceAt)">定位到第 {{ sourceAt.line }} 行第 {{ sourceAt.column }} 列</button></template>
        </p>
        <ul v-if="warnings.length > 0" class="formula-warnings" aria-label="公式告警">
          <li v-for="(warning, index) in warnings" :key="index">{{ warning }}</li>
        </ul>
        <p v-if="previewError" class="error-text" role="alert">{{ previewError }}</p>
        <section v-if="dependencies && (dependencies.items.length || !dependencies.complete || dependencies.firstMissing)" class="formula-deps" aria-label="公式数据依赖">
          <strong>公式数据依赖</strong>
          <p v-if="dependencies.firstMissing">实际首个缺项：<code>{{ dependencies.firstMissing }}</code></p>
          <p v-else>本次没有记录到数据缺项。</p>
          <p v-if="!dependencies.complete">引用未能全部展开；以下是已识别的部分。</p>
          <small>源码提到不等于本步实际执行。来源和可用性按本次观察判断。</small>
          <ul>
            <li v-for="item in dependencies.items" :key="[item.field,item.axis,item.origin,item.state].join('/')">
              <div><code>{{ item.field }}</code> · {{ item.origin === 'helper' ? '辅助公式' : '当前公式' }} · {{ item.axis }} · {{ dependencyState[item.state] }}</div>
              <span>{{ item.purpose }}｜所需来源：{{ item.source }}。{{ item.reason }}</span>
            </li>
          </ul>
        </section>

      </div>
    </div>
    <component v-if="exportTool && chartContext === undefined && !studio" :is="exportTool" :draft="exportDraft" :placement="form.placement" />
    <p v-if="studio" class="settings-section-note">要核对通达信导出的原表，请结束训练后在首页「设置 → 公式指标」打开导出对照。外部行情不进入本步。</p>
  </section>
</template>

<style scoped>
.formula-settings { display: flex; flex-direction: column; gap: 10px; }
.formula-layout { display: flex; flex-direction: column; gap: 12px; align-items: stretch; }
.formula-list-pane { border: 1px solid var(--surface-border); border-radius: 10px; padding: 10px; background: var(--surface-background); }
.formula-list-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.formula-list { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; max-height: 190px; overflow-y: auto; }
.formula-item { display: flex; flex-direction: column; gap: 2px; min-width: 150px; max-width: 260px; text-align: left; padding: 8px 10px; border: 1px solid var(--surface-border); border-radius: 8px; background: var(--surface-card); color: var(--text-primary); cursor: pointer; }
.formula-item:hover { background: var(--surface-hover); }
.formula-item.selected { background: var(--surface-selected); border-color: var(--text-secondary); }
.formula-item-name { display: flex; align-items: center; gap: 6px; font-weight: 600; overflow-wrap: anywhere; }
.formula-item-meta { font-size: var(--font-size-xs); color: var(--text-secondary, #51637a); }
.formula-badge { font-size: 11px; font-weight: 500; padding: 0 5px; border-radius: 999px; background: var(--surface-selected); color: var(--text-primary); }
.formula-badge.muted { background: transparent; border: 1px solid var(--surface-border); color: var(--text-muted); }
.formula-empty { font-size: var(--font-size-xs); color: var(--text-secondary, #51637a); padding: 10px 4px; }
.formula-editor { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.formula-grid { display: grid; grid-template-columns: minmax(0, 1fr) 150px; gap: 10px; }
.formula-field { display: flex; flex-direction: column; gap: 4px; font-size: var(--font-size-sm, 13px); min-width: 0; }
.formula-field > span { color: var(--text-secondary, #51637a); }
.formula-field input, .formula-field select, .formula-field textarea { width: 100%; box-sizing: border-box; }
.formula-field textarea { font-family: 'Cascadia Mono', 'Consolas', monospace; font-size: 12px; line-height: 1.5; resize: vertical; }
.formula-parameters { min-inline-size: 0; margin: 0; padding: 6px 10px 10px; border: 1px solid var(--surface-border); border-radius: 10px; }
.formula-parameters legend { padding: 0 4px; color: var(--text-primary); font-weight: 600; }
.formula-parameters-head { display: flex; gap: 8px; flex-wrap: wrap; justify-content: space-between; align-items: center; }
.formula-parameters-head > p { margin: 0; font-size: var(--font-size-sm, 13px); color: var(--text-secondary); line-height: 1.5; }
.formula-parameter-row { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)) auto; align-items: end; gap: 8px; margin-top: 8px; }
.formula-parameter-row input { min-width: 0; min-height: 32px; padding: 4px 6px; border: 1px solid var(--surface-border); border-radius: 6px; background: var(--surface-card); color: var(--text-primary); font: inherit; }
.formula-trial-field input { background: var(--surface-background); }
.formula-deps { min-width:0; padding:10px 12px; border:1px solid var(--surface-border); border-radius:8px; background:var(--surface-card); overflow-wrap:anywhere; }
.formula-deps p { margin:4px 0; }
.formula-deps ul { list-style:none; padding:0; margin:8px 0 0; }
.formula-deps li + li { border-top:1px solid var(--surface-border); margin-top:6px; padding-top:6px; }
.formula-deps span, .formula-deps small { color:var(--text-secondary); }
.formula-preview-note { margin: 2px 0 8px; font-size: var(--font-size-sm, 13px); color: var(--text-secondary); }
.formula-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.formula-actions .trade-action { flex: 0 0 auto; width: auto; min-width: 130px; }
.formula-enabled-toggle { display: flex; align-items: center; gap: 6px; color: var(--text-primary); }
.formula-enabled-toggle input { width: auto; }
.formula-danger { color: var(--error, #c0392b); }
.formula-status { margin: 0; font-size: var(--font-size-sm, 13px); }
.formula-status.ok { color: #2f9e69; }
.formula-status.fail { color: var(--error, #c0392b); }
.formula-warnings { margin: 0; padding-left: 18px; font-size: var(--font-size-xs); color: #c08b1f; }
.formula-preview { border: 1px solid var(--surface-border); border-radius: 10px; padding: 10px; background: var(--surface-card); }
.formula-preview-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.formula-preview-code { max-width: 260px; }
.formula-results{display:flex;flex-direction:column;gap:8px;min-width:0}.formula-results:empty{display:none}
.studio-intro,.work-title{display:flex;align-items:center;gap:10px}.studio-intro{justify-content:space-between}.studio-intro h3,.work-title h4,.studio-intro p,.market-frame>p{margin:0}.studio-intro h3{font-size:18px;letter-spacing:.02em}.studio-kicker,.work-title>span,.work-title small,.studio-intro p{color:var(--text-secondary);font-size:12px}.work-title>span{font-family:Consolas,monospace;border-bottom:2px solid var(--color-accent-indicator);padding-bottom:2px}.work-title small{margin-left:auto}.work-title h4{font-size:15px}
.studio-layout{display:grid;grid-template-columns:minmax(320px,0.82fr) minmax(0,1.4fr);gap:12px 20px;align-items:start}.studio-layout .formula-list-pane{grid-column:1/-1;display:flex;align-items:center;gap:10px;padding:6px 10px}.studio-layout .formula-list-head{gap:6px;margin:0;flex-shrink:0}.studio-layout .formula-list{flex:1;flex-wrap:nowrap;overflow-x:auto;max-height:64px}.studio-layout .formula-item{min-width:unset;max-width:320px;padding:4px 8px}.studio-layout .formula-item-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.studio-layout .formula-item-meta{font-size:10px;white-space:nowrap}.studio-layout .formula-grid{grid-template-columns:minmax(0,1fr) 115px}.studio-layout .formula-editor{gap:8px}.studio-layout .formula-field>input:not([type=checkbox]),.studio-layout .formula-field>select{padding:4px 7px;min-height:29px;font:inherit;border:1px solid var(--surface-border);border-radius:5px;background:var(--surface-card);color:var(--text-primary)}.studio-layout .formula-parameter-row{gap:5px;grid-template-columns:repeat(5,minmax(0,1fr)) auto}.studio-layout .formula-actions .trade-action{min-width:92px}
.market-frame{min-width:0;border:1px solid var(--surface-border);border-radius:10px;padding:10px;background:var(--surface-card)}.market-frame>p:first-child{margin-bottom:5px}.studio-diagnostics dl{display:grid;grid-template-columns:.8fr 1fr 1.3fr;gap:8px;margin:0}.studio-diagnostics dl div{border-left:2px solid var(--surface-border);padding-left:8px}.studio-diagnostics dt{font-size:11px;color:var(--text-secondary)}.studio-diagnostics dd{margin:3px 0 0;font-size:13px;overflow-wrap:anywhere}.locate{margin-left:4px}.formula-status.fail,.formula-results>.error-text{color:var(--color-danger-text)}
@media(max-width:850px){.studio-layout{grid-template-columns:minmax(0,1fr)}.studio-intro{align-items:flex-start;flex-direction:column;gap:4px}.studio-layout .formula-list-pane{flex-wrap:wrap}.studio-layout .formula-list{min-width:0}.studio-layout .formula-results{padding-top:5px}}
@media (max-width: 650px) {
  .formula-parameter-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
</style>
