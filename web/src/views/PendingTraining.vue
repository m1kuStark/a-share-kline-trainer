<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { Shuffle } from 'lucide-vue-next'
import KlineChart from '../components/KlineChart.vue'
import {
  confirmCandidate, discardCandidate, fetchCandidateBars, rerollCandidate,
  type Bar, type RandomCandidate,
} from '../api'
import { displayError } from '../errorText'

const props = defineProps<{ initial: RandomCandidate }>()
const emit = defineEmits<{ confirmed: [] }>()
const candidate = shallowRef(props.initial)
const bars = shallowRef<Bar[]>([])
const error = ref('')
const busy = ref<'preview' | 'reroll' | 'confirm' | null>('preview')
const canConfirm = ref(false)
let version = 0
let consumed = false

async function preview(reroll = false) {
  const request = ++version
  busy.value = reroll ? 'reroll' : 'preview'
  error.value = ''
  // 换股请求可能已到达服务端，即使响应丢失也不能确认旧画面。
  canConfirm.value = false
  bars.value = []
  try {
    if (reroll) {
      const result = await rerollCandidate(candidate.value.draftId)
      if (request !== version) return
      candidate.value = result.pending
      busy.value = 'preview'
    }
    const result = await fetchCandidateBars(candidate.value.draftId)
    if (request !== version) return
    const startDate = candidate.value.startDate
    bars.value = startDate === null ? result.bars : result.bars.filter(bar => bar.date < startDate)
    canConfirm.value = true
  } catch (cause) {
    if (request === version) error.value = displayError(cause, '候选加载失败，请重新随机')
  } finally {
    if (request === version) busy.value = null
  }
}

async function start() {
  if (busy.value || !canConfirm.value) return
  const request = ++version
  busy.value = 'confirm'
  error.value = ''
  try {
    await confirmCandidate(candidate.value.draftId)
    consumed = true
    if (request === version) emit('confirmed')
  } catch (cause) {
    if (request !== version) return
    error.value = displayError(cause, '开始训练失败，请重试')
    busy.value = null
  }
}

onMounted(() => { void preview() })
onBeforeUnmount(() => {
  version++
  // 页面关闭或断网时由服务端 TTL 回收。
  if (!consumed && busy.value !== 'confirm') void discardCandidate(candidate.value.draftId).catch(() => {})
})
</script>

<template>
  <div class="training-shell">
    <div class="training-grid candidate-grid">
      <section class="chart-panel" data-testid="candidate-chart" aria-label="起始日前行情">
        <header class="preview-heading"><strong>起始日前行情</strong><span>日线 · 前复权</span></header>
        <div class="preview-body">
          <KlineChart v-if="bars.length" :bars="bars" :trades="[]" :cost-price="null" read-only standalone />
          <p v-else class="preview-empty">{{ busy ? '正在加载候选行情…' : error ? '行情暂不可用' : '暂无起始日前的行情' }}</p>
        </div>
      </section>
      <aside class="candidate" data-testid="random-candidate" aria-label="随机候选" :aria-busy="!!busy">
        <header>
          <div class="candidate-kind">
            {{ candidate.dimension === 'random_stock' ? '随机股票' : '全随机' }} · 待确认
            <span v-if="candidate.limitUpStart" class="random-mode-badge">涨停起点</span>
          </div>
          <h1>{{ candidate.hideStock ? '股票名称已隐藏' : candidate.name }}</h1>
          <span v-if="!candidate.hideStock" class="stock-code">{{ candidate.code }}</span>
        </header>
        <dl>
          <div><dt>市场</dt><dd>{{ candidate.marketLabel }}</dd></div>
          <div><dt>板块</dt><dd>{{ candidate.boardLabel }}</dd></div>
          <div v-if="candidate.industryName"><dt>行业</dt><dd>{{ candidate.industryName }}</dd></div>
          <div v-if="!candidate.hideTime"><dt>起始日</dt><dd>{{ candidate.startDate }}</dd></div>
          <div v-else><dt>起始日</dt><dd>已隐藏</dd></div>
          <div><dt>训练周期</dt><dd>{{ candidate.tierLabel }}</dd></div>
        </dl>
        <div class="actions">
          <button type="button" class="primary-action" :disabled="!!busy || !canConfirm" @click="start">开始训练</button>
          <button type="button" class="ghost-button" :disabled="!!busy" @click="preview(true)">
            <Shuffle :size="15" aria-hidden="true" />重新随机
          </button>
        </div>
        <div role="status" aria-live="polite">
          <p v-if="busy">{{ busy === 'confirm' ? '正在开始训练…' : busy === 'reroll' ? '正在重新随机…' : '正在加载行情…' }}</p>
          <p v-for="notice in candidate.notices" :key="notice" class="notice">{{ notice }}</p>
        </div>
        <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.candidate-grid { padding-block: 10px; gap: 10px; grid-template-columns: minmax(0, 1fr) clamp(232px, 22vw, 312px); }
.preview-heading, .candidate {
  background: var(--surface-background);
  color: var(--text-primary);
}
.preview-heading {
  display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 14px;
  padding: 10px 12px; border-bottom: 1px solid var(--surface-border);
}
.preview-heading span, .preview-empty, .candidate-kind, .stock-code, dt, [role="status"] { color: var(--text-secondary); }
.preview-body { flex: 1; min-height: 0; }
.preview-empty { height: 100%; display: grid; place-items: center; margin: 0; }
.candidate {
  min-width: 0; min-height: 0; overflow: auto; overflow-wrap: anywhere;
  padding: clamp(14px, 1.5vw, 22px); border: 1px solid var(--surface-border); border-radius: 8px;
  font-variant-numeric: tabular-nums; font-size: var(--font-size-md);
}
.candidate-kind { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: var(--font-size-sm); }
h1 { margin: 18px 0 4px; font-size: 24px; line-height: 1.3; }
.stock-code { letter-spacing: .06em; }
dl { margin: 20px 0; padding: 10px 0; border-block: 1px solid var(--surface-border); }
dl div { display: flex; gap: 12px; justify-content: space-between; padding: 8px 0; }
dt { flex-shrink: 0; }
dd { margin: 0; text-align: right; font-weight: 600; }
.actions { display: grid; gap: 10px; }
.actions button {
  display: flex; align-items: center; justify-content: center; gap: 7px;
  margin: 0; width: 100%; height: 38px; font-size: var(--font-size-md);
}
.actions button:disabled { cursor: not-allowed; opacity: .55; }
p { margin: 12px 0 0; line-height: 1.6; font-size: var(--font-size-sm); }
.notice { background: var(--surface-selected); color: var(--text-primary); padding: 10px; border-radius: var(--radius-md); }
</style>
