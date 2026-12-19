<script setup lang="ts">
// M4-HISTORY-01 历史训练列表：只读分页查询 + 稳定排序展示。
// 请求版本守卫：迟到/失败响应不得覆盖新状态，也不得留下永续 loading（FM-014 教训）。
// 运行中训练存在时服务端 409 HISTORY_ACTIVE_TRAINING：展示守卫说明，可经侧栏返回当前训练。
import { computed, onMounted, ref, watch } from 'vue'
import { ApiError, deleteTrainingHistory, fetchTrainingHistory, type HistoryItem } from '../api'
import { confirmAction } from '../confirm'
import { displayError } from '../errorText'
import { showToast } from '../toast'
import HistoryReport from '../components/HistoryReport.vue'
import { buildHistoryRecordingLinks, type HistoryRecordingLink } from '../recording/historyLink'
import type { RecordingLibraryItem } from '../recording/libraryTypes'
import { listRecordingLibrary, loadLibraryRecording } from '../recording/recordingRepository'
import { writeRecordingFile } from '../recording/recordingFile'
import { downloadRecording } from '../recording/useRecording'

import { Folders, List } from 'lucide-vue-next'
import CollectionBoard from '../components/CollectionBoard.vue'
import TrainingFavorites from '../components/TrainingFavorites.vue'
import type { Favorite } from '../trainingFavorites'

const details = defineModel<boolean>('details', { required: true })
const props = defineProps<{ replayError?: string; recordingsReady: boolean; initializationError?: string }>()
const emit = defineEmits<{ 'retry-env': []; apply: [item: Favorite, start: boolean]; create: []; 'replay-recording': [item: RecordingLibraryItem] }>()

const query = ref('')
const items = ref<HistoryItem[]>([])
const total = ref(0)
const limit = ref(20)
const offset = ref(0)
const loading = ref(false)
const deleting = ref(false)
const errorMessage = ref('')
const activeGuard = ref(false)
const selectedId = ref<number | null>(null)
const selectedIds = ref<number[]>([])
// FM-015/F2 三态归属：仅当"当前请求成功返回"后（loaded=true）才允许渲染空态或列表；
// 加载期间只显示加载态，不显示空态/列表/分页；失效响应不得回写任何状态。
const loaded = ref(false)
let loadVersion = 0

function guardHistory() {
  ++loadVersion
  activeGuard.value = true
  loading.value = loaded.value = false
  selectedId.value = null
  selectedIds.value = []
  items.value = []
  total.value = 0
  query.value = ''
}
async function load(): Promise<void> {
  if (activeGuard.value) return
  const requestVersion = ++loadVersion
  loading.value = true
  errorMessage.value = ''
  try {
    const payload = await fetchTrainingHistory({ limit: limit.value, offset: offset.value, q: query.value })
    if (requestVersion !== loadVersion) return
    items.value = payload.items
    total.value = payload.total
    limit.value = payload.limit
    offset.value = payload.offset
    loaded.value = true
  } catch (error) {
    if (requestVersion !== loadVersion) return
    if (error instanceof ApiError && error.code === 'HISTORY_ACTIVE_TRAINING') {
      guardHistory()
    } else {
      errorMessage.value = displayError(error, '无法读取历史训练')
    }
  } finally {
    if (requestVersion === loadVersion) loading.value = false
  }
}
onMounted(() => { void load() })
function search(value: string) {
  query.value = value
  offset.value = 0
  void load()
}
watch(details, () => {
  selectedIds.value = []
  if (query.value) search('')
})

const hasPrev = computed(() => offset.value > 0)
const hasNext = computed(() => offset.value + limit.value < total.value)
const rangeText = computed(() => total.value === 0 ? '' : `第 ${offset.value + 1}~${Math.min(offset.value + items.value.length, total.value)} 局 / 共 ${total.value} 局`)
function turnPage(direction: -1 | 1): void {
  const next = offset.value + direction * limit.value
  if (next < 0 || (direction === 1 && next >= total.value)) return
  offset.value = next
  void load()
}

const TIER_LABELS: Record<string, string> = { '1M': '1个月', '3M': '3个月', '6M': '6个月', '1Y': '1年', '2Y': '2年' }
// random＝M7 随机训练（结算后真实信息已揭晓，档位标签不再误报「自定义范围」）
const RANGE_MODE_LABELS: Record<string, string> = { preset: '自定义·预设', latest: '自定义·到最新', bars: '自定义·日K根数', random: '随机模式' }
function tierText(item: HistoryItem): string {
  return item.tier === 'RANGE' ? (RANGE_MODE_LABELS[item.rangeMode] ?? '自定义范围') : (TIER_LABELS[item.tier] ?? item.tier)
}
function classificationText(item: HistoryItem): string {
  return item.classification === 'early-settled' ? '提前结算' : '到期结算'
}
function money(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '--'
}
function percentText(item: HistoryItem): string {
  if (typeof item.returnRate !== 'number' || !Number.isFinite(item.returnRate)) return '--'
  const percent = item.returnRate * 100
  return `${percent >= 0 ? '+' : ''}${percent.toFixed(2)}%`
}
function toggleSelected(id: number): void {
  selectedIds.value = selectedIds.value.includes(id)
    ? selectedIds.value.filter(value => value !== id)
    : [...selectedIds.value, id]
}
function togglePageSelection(): void {
  const ids = items.value.map(item => item.id)
  selectedIds.value = ids.every(id => selectedIds.value.includes(id))
    ? selectedIds.value.filter(id => !ids.includes(id))
    : [...new Set([...selectedIds.value, ...ids])]
}
function isSelected(id: number): boolean { return selectedIds.value.includes(id) }
async function removeHistory(ids: number | number[]): Promise<void> {
  const list = typeof ids === 'number' ? [ids] : ids
  if (!list.length || deleting.value) return
  const prompt = list.length === 1 ? '确认删除这条训练记录？删除后无法恢复。' : `确认删除选中的 ${list.length} 条训练记录？删除后无法恢复。`
  deleting.value = true
  try {
    if (!await confirmAction({ title: '删除训练记录', message: prompt, confirmLabel: '删除', tone: 'danger' })) return
    await deleteTrainingHistory(ids)
    selectedIds.value = selectedIds.value.filter(id => !list.includes(id))
    if (offset.value >= total.value - list.length && offset.value > 0) offset.value = Math.max(0, offset.value - limit.value)
    showToast(list.length === 1 ? '已删除 1 条训练记录' : `已删除 ${list.length} 条训练记录`)
    await load()
  } catch (error) {
    if (error instanceof ApiError && error.code === 'HISTORY_ACTIVE_TRAINING') guardHistory()
    else errorMessage.value = displayError(error, '删除历史记录失败')
  } finally {
    deleting.value = false
  }
}

// REC-HIST-LINK：历史训练记录 ↔ 本机训练录像 关联呈现（用户 2026-10-12 拍板：
// 有录像可播可导出、无录像置灰加说明）。关联键＝录像侧 trainingKey 的训练 id 段
// （库主键，见 recording/historyLink.ts）；录像列表一次加载建 Map，行级渲染零查询。
const recordingLinks = ref(new Map<number, HistoryRecordingLink>())
const linksLoading = ref(true)
const linksError = ref('')
const exportingId = ref<number | null>(null)
const exportError = ref('')
// 冷启动先等应用确认录像隔离就绪，避免慢启动时提前耗尽重试。就绪后仍保留仓库切换时的短重试。
async function withNamespaceRetry<T>(action: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await action() }
    catch (error) {
      if (attempt < 30 && error instanceof Error && error.message.includes('尚未完成安装隔离初始化')) {
        await new Promise(resolve => setTimeout(resolve, 100))
        continue
      }
      throw error
    }
  }
}
async function loadRecordingLinks(): Promise<void> {
  linksLoading.value = true
  linksError.value = ''
  try {
    recordingLinks.value = buildHistoryRecordingLinks(await withNamespaceRetry(listRecordingLibrary))
  } catch (error) {
    recordingLinks.value = new Map()
    linksError.value = displayError(error, '无法读取本机录像库')
  } finally { linksLoading.value = false }
}
watch(() => props.recordingsReady, ready => { if (ready) void loadRecordingLinks() }, { immediate: true })
function recordingLinkOf(item: HistoryItem): HistoryRecordingLink | null {
  return recordingLinks.value.get(item.id) ?? null
}
// 用户拍板口径的置灰说明：这些训练物理上早于录像功能，没有录像可放
const NO_RECORDING_TITLE = '该训练早于录像功能，无录像'
function replayTitle(item: HistoryItem): string {
  if (linksLoading.value) return '正在读取本机录像库…'
  const link = recordingLinkOf(item)
  if (!link) return NO_RECORDING_TITLE
  // 多会话分界披露：同一训练跨页面多次录制会有多份录像，播放/导出取最新一份
  return link.count > 1 ? `该训练有 ${link.count} 份录像会话，播放/导出最新一份` : '播放/导出本局的录像'
}
function playRecording(item: HistoryItem): void {
  const link = recordingLinkOf(item)
  if (linksLoading.value || !link) return
  emit('replay-recording', link.latest)
}
async function exportRecording(item: HistoryItem): Promise<void> {
  if (exportingId.value !== null) return
  const link = recordingLinkOf(item)
  if (linksLoading.value || !link) return
  exportingId.value = item.id
  exportError.value = ''
  try {
    const file = await loadLibraryRecording(link.latest)
    if (!file) throw new Error('找不到这份录像')
    // 复用既有单条导出链路（writeRecordingFile gzip 封装），不另造格式
    const blob = await writeRecordingFile(file, true)
    downloadRecording(blob, `历史训练-${item.id}-录像.trainer-session.json.gz`)
    showToast('录像已导出')
  } catch (error) {
    exportError.value = displayError(error, '无法导出本局录像')
  } finally { exportingId.value = null }
}
const linkedOnPage = computed(() => items.value.filter(item => recordingLinkOf(item) !== null).length)
</script>

<template>
  <section class="history-page" :class="{ organizing: !details }" aria-label="历史训练">
    <header class="history-header">
      <h1>收藏</h1>
      <nav aria-label="收藏视图">
        <button :aria-pressed="!details" @click="details = false"><Folders :size="16" />整理分组</button>
        <button :aria-pressed="details" @click="details = true"><List :size="16" />历史明细</button>
      </nav>
      <TrainingFavorites v-if="!activeGuard" :disabled="!loaded || !!errorMessage" @apply="(item, start) => emit('apply', item, start)" />
      <button class="ghost-button" @click="emit('create')">返回创建训练</button>
    </header>

    <p v-if="!props.recordingsReady && props.initializationError" class="history-link-status" role="alert">
      录像库暂不可用：{{ props.initializationError }} <button @click="emit('retry-env')">重新连接</button>
    </p>
    <div v-if="activeGuard" class="history-guard" role="status">
      <strong>结束当前训练后可查看历史</strong>
      <p>当前有进行中的训练。为避免旧局相同股票的记录泄漏当前局的未来行情，历史查询在训练进行期间关闭；可经左侧「训练」返回当前训练。</p>
    </div>

    <CollectionBoard v-else-if="!details" :linking="linksLoading && !props.initializationError" :items="items" :total="total" :range="rangeText" :error="errorMessage"
      :loading="loading" :has-prev="hasPrev" :has-next="hasNext" :query="query" :links="recordingLinks"
      :replay-error="props.replayError || linksError" @page="turnPage" @search="search" @retry="load"
      @report="selectedId = $event" @play="playRecording" @guard="guardHistory" />

    <div v-else-if="errorMessage" class="history-error" role="alert">
      <p>{{ errorMessage }}</p>
      <button class="ghost-button" @click="load()">重试</button>
    </div>

    <!-- FM-015/F2：请求未完成时只显示加载态；仅成功响应后按 total 渲染空态或列表 -->
    <p v-else-if="loading" class="history-loading" role="status">加载中…</p>

    <template v-else>
      <h2>历史训练</h2>
      <p class="history-storage-note">训练历史保存在本机数据库，训练录像保存在浏览器的本地录像库，两者分开存储。历史条数多于录像条数属正常现象；没有录像也可查看成绩，有录像的训练可直接播放或导出。</p>
      <p v-if="!total" class="history-empty" role="status"><strong>暂无已结算训练</strong><span>完成并结算一轮训练后，可在这里查看成绩单与对应录像。</span></p>
      <div v-else class="history-content">
        <p v-if="linksError" class="history-link-status" role="alert">本机录像库暂不可读：{{ linksError }}（录像关联暂不可用，不影响历史记录查看）</p>
        <p v-else-if="!linksLoading && items.length" class="history-link-status" role="status">本页 {{ linkedOnPage }}/{{ items.length }} 局有本机录像；其余训练早于录像功能，或录像已删除/未保留。</p>
        <p v-if="props.replayError" class="history-link-status" role="alert">{{ props.replayError }}</p>
        <p v-if="exportError" class="history-link-status" role="alert">{{ exportError }}</p>
        <div v-if="items.length" class="history-batch-actions">
          <label class="history-select-all"><input type="checkbox" :checked="items.every(item => isSelected(item.id))" @change="togglePageSelection" />全选本页</label>
          <button class="danger-button" :disabled="!selectedIds.length || deleting" @click="removeHistory(selectedIds)">删除选中（{{ selectedIds.length }}）</button>
        </div>
        <div class="history-list">
        <!-- UIUX-B5：列头（B0 审计 P2——资金/收益率/笔数含义此前只能靠猜；与数据行同网格轨道对齐，aria-hidden 不入无障碍树） -->
        <div class="history-list-header" aria-hidden="true">
          <span></span>
          <span>标的</span>
          <span>日期区间</span>
          <span>分类</span>
          <span class="num">最终权益</span>
          <span class="num">收益率</span>
          <span class="num">笔数</span>
          <span></span>
          <span></span>
          <span>操作</span>
        </div>
        <div v-for="item in items" :key="item.id" class="history-row" :class="{ unavailable: item.integrity === 'unavailable' }" :data-training-id="item.id" @click="selectedId = item.id">
          <input class="history-row-check" type="checkbox" :checked="isSelected(item.id)" :aria-label="`选择第 ${item.id} 局`" @click.stop @change="toggleSelected(item.id)" />
          <span class="history-row-title"><button type="button" class="history-report-entry" :aria-label="`${item.code} ${item.name}，查看第 ${item.id} 局成绩单`" @click.stop="selectedId = item.id"><strong>{{ item.code }}</strong><span>{{ item.name }}</span></button><small v-if="item.rangeMode !== 'random'" class="history-range-label">{{ tierText(item) }}</small><small v-else class="random-mode-tag" title="本局来自随机模式训练">{{ tierText(item) }}</small></span>
          <span class="history-row-dates">{{ item.startDate }} ~ {{ item.settleDate ?? '未知' }}</span>
          <span class="history-row-classification" :class="item.classification">{{ classificationText(item) }}<span v-if="item.integrity === 'unavailable'" class="history-row-integrity" :title="item.integrityReason">不可认证</span></span>
          <span class="history-row-money" data-label="最终权益">{{ money(item.finalEquity) }}</span>
          <span class="history-row-return" data-label="收益率" :class="{ up: (item.returnRate ?? 0) > 0, down: (item.returnRate ?? 0) < 0 }">{{ percentText(item) }}</span>
          <span class="history-row-count">{{ item.tradeCount }} 笔</span>
          <button class="history-row-replay" type="button" :disabled="linksLoading || !recordingLinkOf(item)" :title="replayTitle(item)" :aria-label="`播放第 ${item.id} 局的录像`" @click.stop="playRecording(item)">播放录像</button>
          <button class="history-row-export" type="button" :disabled="linksLoading || !recordingLinkOf(item) || exportingId === item.id" :title="replayTitle(item)" :aria-label="`导出第 ${item.id} 局的录像`" @click.stop="exportRecording(item)">{{ exportingId === item.id ? '导出中…' : '导出录像' }}</button>
          <button class="history-row-delete" type="button" title="删除训练记录" aria-label="删除训练记录" :disabled="deleting" @click.stop="removeHistory(item.id)">删除</button>
        </div>
        </div>
      </div>

      <div v-if="total" class="history-pagination">
        <button class="ghost-button" :disabled="!hasPrev || loading" @click="turnPage(-1)">上一页</button>
        <span class="history-range">{{ rangeText }}</span>
        <button class="ghost-button" :disabled="!hasNext || loading" @click="turnPage(1)">下一页</button>
      </div>
    </template>

    <!-- 详情与列表共存：可在多局间直接切换（A→B 迟到响应由版本守卫丢弃，不留永续 loading） -->
    <div v-if="selectedId !== null" class="report-modal-mask" role="presentation" @click.self="selectedId = null">
      <HistoryReport :id="selectedId" @guard="guardHistory" @close="selectedId = null" @back="selectedId = null" />
    </div>
  </section>
</template>

<style scoped>
.history-page.organizing { padding: 0; height: calc(100dvh - var(--topbar-h) - 24px); max-height: none; display: flex; flex-direction: column; overflow: hidden; }
.history-header { align-items: center; gap: 12px; justify-content: flex-start; flex-wrap: wrap; }
.organizing .history-header { padding: 15px 20px; border-bottom: 1px solid var(--surface-border); margin: 0; }
.organizing .history-guard { margin: 20px; }
.history-header h1 { font-size: 21px; margin: 0 10px 0 0; }
.history-header nav { display: flex; padding: 3px; border-radius: 8px; background: var(--control-background); border: 1px solid var(--surface-border); }
.history-header nav button { display: flex; align-items: center; gap: 6px; background: transparent; color: var(--text-secondary); border: none; border-radius: 6px; padding: 7px 12px; font: inherit; }
.history-header nav button[aria-pressed=true] { background: var(--chart-background); color: var(--color-accent-text); font-weight: 600; box-shadow: 0 1px 3px #0002; }
.history-header > button { flex-shrink: 0; }
@media (max-width: 920px) {
  .organizing .history-header { padding: 10px; }
  .history-header { gap: 6px; }
  .history-header nav button { padding: 6px 8px; }
}
.history-empty { display: grid; justify-items: center; gap: 8px; padding: 48px 24px; line-height: 1.6; }
.history-empty strong { color: var(--text-primary); font-size: var(--font-size-lg); }
.history-row-title { flex-wrap: wrap; row-gap: 4px; }
.history-report-entry { display: grid; gap: 3px; padding: 2px 0; min-width: 0; border: 0; background: transparent; color: inherit; text-align: left; line-height: 1.5; cursor: pointer; }
.history-report-entry span { overflow-wrap: anywhere; }
.history-report-entry:hover strong { text-decoration: underline; text-underline-offset: 3px; }
.history-report-entry:focus-visible { outline: var(--focus-ring-width) solid var(--focus-ring-color); outline-offset: 3px; border-radius: 3px; }
.history-row { transition: background-color var(--motion-ui-fast), border-color var(--motion-ui-fast); }
@media (prefers-reduced-motion: reduce) { .history-row { transition: none; } }
@media (max-width: 1250px) {
  .history-list-header { display: none; }
  .history-row { grid-template-columns: 22px minmax(180px, 1fr) minmax(135px, .8fr) 84px 74px 64px; gap: 10px 12px; padding: 14px; }
  .history-row-check { grid-column: 1; grid-row: 1 / 3; align-self: start; margin-top: 5px; }
  .history-row-title { grid-column: 2; grid-row: 1 / 3; align-self: start; }
  .history-row-dates { grid-column: 3 / 5; grid-row: 1; }
  .history-row-classification { grid-column: 5 / 7; grid-row: 1; justify-self: end; }
  .history-row-money { grid-column: 3; grid-row: 2; text-align: left; }
  .history-row-return { grid-column: 4; grid-row: 2; }
  .history-row [data-label]::before { display: block; margin-bottom: 3px; content: attr(data-label); color: var(--text-secondary); font-size: var(--font-size-xs); font-weight: 400; }
  .history-row-count { grid-column: 5 / 7; grid-row: 2; }
  .history-row-replay { grid-column: 3; grid-row: 3; justify-self: start; }
  .history-row-export { grid-column: 4 / 6; grid-row: 3; justify-self: start; }
  .history-row-delete { grid-column: 6; grid-row: 3; justify-self: end; }
}
/* RF-05 随机模式训练在历史列表中的 tag（胶囊形态区别于普通范围文字标签） */
.random-mode-tag { display: inline-flex; margin-left: 6px; padding: 1px 7px; border-radius: 999px; border: 1px solid #b7d9d0; background: #eef8f4; color: #1f7a5c; font-size: var(--font-size-2xs); font-weight: 600; }
:global(body.dark .random-mode-tag){ border-color: #2b5c49; background: #14271f; color: #7ec8a8; }
/* REC-HIST-LINK：存储模型说明与录像关联状态行 */
.history-storage-note { margin: 6px 0 0; color: var(--text-secondary, #64748b); font-size: var(--font-size-sm); }
.history-link-status { margin: 0 0 10px; color: var(--text-secondary, #64748b); font-size: var(--font-size-sm); }
.history-link-status[role='alert'] { color: #a83535; }
:global(body.dark .history-link-status[role='alert']){ color: #ffaaaa; }
/* 行级播放/导出按钮（样式对齐 history-row-delete 的轻量文字按钮；styles.css 不在本卡授权范围） */
.history-row-replay, .history-row-export { border: 0; background: transparent; color: #3a6ea5; cursor: pointer; font-size: var(--font-size-sm); white-space: nowrap; padding: 4px 6px; }
.history-row-replay:hover:not(:disabled), .history-row-export:hover:not(:disabled) { text-decoration: underline; }
.history-row-replay:disabled, .history-row-export:disabled { color: var(--text-secondary, #94a3b8); cursor: not-allowed; opacity: .55; }
:global(body.dark .history-row-replay), :global(body.dark .history-row-export){ color: #7fa8d9; }
</style>
