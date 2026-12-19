<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { BookmarkPlus, Check, ChevronLeft, ChevronRight, Folder, FolderOpen, FolderPlus, GripVertical, Pencil, Play, Search, Trash2, X } from 'lucide-vue-next'
import { ApiError, fetchTrainingHistory, historyFolders, type HistoryFolder, type HistoryFolderAction, type HistoryItem } from '../api'
import type { HistoryRecordingLink } from '../recording/historyLink'
import { confirmAction } from '../confirm'
import { displayError } from '../errorText'
import { showToast } from '../toast'

const props = defineProps<{
  items: HistoryItem[]; total: number; range: string; error: string; loading: boolean
  hasPrev: boolean; hasNext: boolean; query: string; links: ReadonlyMap<number, HistoryRecordingLink>
  linking: boolean; replayError?: string
}>()
const emit = defineEmits<{
  search: [query: string]; page: [direction: -1 | 1]; report: [id: number]; play: [item: HistoryItem]
  retry: []; guard: []
}>()
const folders = ref<HistoryFolder[]>([])
const selected = ref<number>()
const current = computed(() => folders.value.find(folder => folder.id === selected.value))
const folderError = ref(''), memberError = ref(''), busy = ref(false), reading = ref(false)
const dialog = ref<HTMLDialogElement>(), input = ref<HTMLInputElement>()
const editor = ref<'pick' | 'new' | 'rename'>('new')
const pending = ref<HistoryItem>(), name = ref(''), draft = ref(props.query)
const dragging = ref<number>(), over = ref<number>()
const members = ref<HistoryItem[]>([]), start = ref(0), count = ref(0)
const size = 20
let timer: ReturnType<typeof setTimeout> | undefined
let readVersion = 0
let disposed = false
onBeforeUnmount(() => { clearTimeout(timer); readVersion++; disposed = true })
onMounted(() => { void update() })
watch(draft, value => {
  clearTimeout(timer)
  timer = setTimeout(() => emit('search', value.trim()), 180)
})
function failure(error: unknown) {
  if (error instanceof ApiError && error.code === 'HISTORY_ACTIVE_TRAINING') {
    dialog.value?.close()
    emit('guard')
  }
  return displayError(error, '暂时无法读取分组，请重试。')
}
async function readFolder(id: number, offset = 0) {
  const version = ++readVersion
  selected.value = id
  reading.value = true
  memberError.value = ''
  members.value = []
  try {
    const result = await fetchTrainingHistory({ folderId: id, limit: size, offset })
    if (version !== readVersion) return
    if (!result.items.length && offset > 0) return readFolder(id, Math.max(0, offset - size))
    members.value = result.items
    start.value = result.offset
    count.value = result.total
  } catch (error) {
    if (version === readVersion) memberError.value = failure(error)
  } finally { if (version === readVersion) reading.value = false }
}
async function update(action?: HistoryFolderAction) {
  if (busy.value) return
  busy.value = true
  folderError.value = ''
  try {
    const result = await historyFolders(action)
    if (disposed) return
    folders.value = result.folders
    const created = action?.action === 'create' ? result.folders.find(f => f.name === action.name) : undefined
    if (created && pending.value) {
      await historyFoldersAfterCreate(created.id, pending.value.id)
    }
    const target = created?.id ?? (action?.action === 'add' ? action.folderId : current.value?.id) ?? folders.value[0]?.id
    dialog.value?.close()
    if (target != null) await readFolder(target, action?.action === 'remove' && target === selected.value ? start.value : 0)
    else { ++readVersion; members.value = []; selected.value = undefined }
    if (action?.action === 'add' || (created && pending.value)) showToast('已添加到「' + current.value?.name + '」')
    if (action?.action === 'remove') showToast('已移出分组，历史训练仍保留')
  } catch (error) {
    if (!disposed) folderError.value = failure(error)
  } finally { busy.value = false }
}
async function historyFoldersAfterCreate(folderId: number, trainingId: number) {
  // Creating the folder succeeded. On a failed second request offer a retry
  // against the existing folder, never try to create the same name again.
  editor.value = 'pick'
  folders.value = (await historyFolders({ action: 'add', folderId, trainingId })).folders
}
function edit(mode: 'pick' | 'new' | 'rename', item?: HistoryItem) {
  if (busy.value) return
  pending.value = item
  editor.value = mode
  name.value = mode === 'rename' ? current.value?.name ?? '' : ''
  folderError.value = ''
  if (!dialog.value?.open) dialog.value?.showModal()
  void nextTick(() => input.value?.select())
}
function submit() {
  const label = name.value.trim()
  if (!label || busy.value) return
  if (editor.value === 'rename' && current.value) void update({ action: 'rename', folderId: current.value.id, name: label })
  else void update({ action: 'create', name: label })
}
async function deleteGroup(folder: HistoryFolder) {
  if (await confirmAction({ title: '删除分组', message: '删除「' + folder.name + '」？组内的历史训练、笔记和录像都会保留。', confirmLabel: '删除分组', tone: 'danger' }) && !disposed)
    await update({ action: 'delete', folderId: folder.id })
}
function drag(event: DragEvent, item: HistoryItem) {
  if (!event.dataTransfer || busy.value) { event.preventDefault(); return }
  dragging.value = item.id
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData('application/x-training-id', String(item.id))
}
function stopDrag() { dragging.value = over.value = undefined }
function drop(folder: HistoryFolder) {
  const id = dragging.value
  stopDrag()
  if (id == null || !props.items.some(item => item.id === id)) return
  if (folder.trainingIds.includes(id)) { showToast('这局已在「' + folder.name + '」中'); return }
  void update({ action: 'add', folderId: folder.id, trainingId: id })
}
function rate(item: HistoryItem) {
  return item.returnRate == null ? '—' : (item.returnRate >= 0 ? '+' : '') + (item.returnRate * 100).toFixed(2) + '%'
}
</script>

<template>
  <div class="collection-board">
    <aside class="collection-rail" aria-label="历史训练">
      <header><strong>历史训练</strong><small v-if="!loading && !error">{{ total }} 局</small></header>
      <label class="search"><Search :size="16" /><input v-model="draft" type="search" aria-label="查找历史训练" placeholder="股票名称或代码" maxlength="80" /></label>
      <div class="collection-scroll">
        <p v-if="error" role="alert">{{ error }} <button @click="emit('retry')">重试</button></p>
        <p v-else-if="loading" role="status">正在读取…</p>
        <p v-else-if="!total" role="status">{{ query ? '没有找到匹配的训练' : '结算一局训练后，可在这里整理。' }}</p>
        <article v-for="item in loading || error ? [] : items" :key="item.id" :data-training-id="item.id" :draggable="!busy"
          :class="{ assigned: current?.trainingIds.includes(item.id) }" @dragstart="drag($event, item)" @dragend="stopDrag">
          <GripVertical :size="15" aria-hidden="true" />
          <button class="summary" :aria-label="item.name + ' 查看第 ' + item.id + ' 局成绩单'" @click="emit('report', item.id)">
            <span><b>{{ item.name }}</b> <small>{{ item.code }}</small></span>
            <small>{{ item.startDate }} 至 {{ item.settleDate ?? '未知' }}</small>
            <span><em :class="{ up: (item.returnRate ?? 0) > 0, down: (item.returnRate ?? 0) < 0 }">{{ rate(item) }}</em><small>第 {{ item.id }} 局 · {{ item.tradeCount }} 笔</small></span>
          </button>
          <button aria-label="添加到分组" title="添加到分组" :disabled="busy" @click="edit('pick', item)"><BookmarkPlus :size="18" /></button>
        </article>
      </div>
      <footer v-if="total && !loading && !error">
        <button aria-label="上一页" :disabled="!hasPrev" @click="emit('page', -1)"><ChevronLeft :size="16" /></button>
        <small>{{ range }}</small>
        <button aria-label="下一页" :disabled="!hasNext" @click="emit('page', 1)"><ChevronRight :size="16" /></button>
      </footer>
    </aside>
    <section class="collection-desk" aria-label="管理分组">
      <header>
        <div><strong>我的分组</strong><p>从左侧拖入训练，或点击书签添加。一局可加入多个分组。</p></div>
        <button class="create" :disabled="busy" @click="edit('new')"><FolderPlus :size="17" />新建分组</button>
      </header>
      <p v-if="folderError && !dialog?.open" role="alert">{{ folderError }} <button @click="update()">重新载入</button></p>
      <div class="folders">
        <button v-for="(folder, i) in folders" :key="folder.id" class="collection-folder" :data-tone="i % 4" :aria-pressed="selected === folder.id"
          :aria-label="'打开分组 ' + folder.name" :class="{ target: over === folder.id }" :disabled="busy"
          @click="readFolder(folder.id)" @dragover.prevent="dragging && (over = folder.id)"
          @dragleave="over = undefined" @drop.prevent="drop(folder)">
          <component :is="folder.id === selected ? FolderOpen : Folder" :size="30" :stroke-width="1.55" />
          <span><b>{{ folder.name }}</b><small>{{ folder.trainingIds.length }} 局</small></span>
        </button>
      </div>
      <div v-if="!current && !busy && !folderError" class="empty">
        <FolderPlus :size="42" :stroke-width="1.4" />
        <strong>先建一个分组</strong>
        <p>比如「量价练习」或「需要复盘」。移出分组不会删除原训练。</p>
      </div>
      <template v-if="current">
        <header class="group">
          <strong>{{ current.name }}</strong>
          <small>{{ current.trainingIds.length }} 局</small>
          <button aria-label="重命名分组" title="重命名分组" :disabled="busy" @click="edit('rename')"><Pencil :size="16" /></button>
          <button aria-label="删除分组" title="删除分组" :disabled="busy" @click="deleteGroup(current)"><Trash2 :size="16" /></button>
        </header>
        <p v-if="memberError" role="alert">{{ memberError }} <button @click="readFolder(current.id)">重试</button></p>
        <p v-else-if="reading" role="status">正在读取…</p>
        <div v-else-if="!members.length" class="empty" @dragover.prevent="dragging && (over = current.id)" @dragleave="over = undefined" @drop.prevent="drop(current)" :class="{ target: over === current.id }">
          <FolderOpen :size="40" :stroke-width="1.4" /><strong>把历史训练拖到这里</strong><p>这里只保存分组关系，不会复制训练和录像。</p>
        </div>
        <article v-for="item of members" :key="item.id" class="collection-member">
          <button class="summary" :aria-label="item.name + ' 查看第 ' + item.id + ' 局成绩单'" @click="emit('report', item.id)">
            <span><b>{{ item.name }}</b><small>{{ item.code }} · 第 {{ item.id }} 局</small></span>
            <small>{{ item.startDate }} 至 {{ item.settleDate ?? '未知' }} · {{ item.tradeCount }} 笔</small>
          </button>
          <em :class="{ up: (item.returnRate ?? 0) > 0, down: (item.returnRate ?? 0) < 0 }">{{ rate(item) }}</em>
          <button v-if="links.has(item.id)" title="播放录像" aria-label="播放录像" @click="emit('play', item)"><Play :size="16" /></button>
          <button title="移出分组" aria-label="移出分组" :disabled="busy" @click="update({ action: 'remove', folderId: current.id, trainingId: item.id })"><X :size="17" /></button>
        </article>
        <footer v-if="count > size">
          <button :disabled="!start || reading" @click="readFolder(current.id, start - size)">上一页</button>
          <small>{{ start + 1 }}–{{ start + members.length }} / {{ count }}</small>
          <button :disabled="start + size >= count || reading" @click="readFolder(current.id, start + size)">下一页</button>
        </footer>
      </template>
      <p v-if="linking" role="status">正在关联录像…</p>
      <p v-if="replayError" role="alert">{{ replayError }}</p>
    </section>
    <dialog ref="dialog" aria-label="编辑收藏分组" @cancel="busy && $event.preventDefault()" @close="folderError = ''">
      <template v-if="editor === 'pick' && pending">
        <strong>添加到分组</strong>
        <p>{{ pending.name }} · 第 {{ pending.id }} 局</p>
        <button v-for="folder of folders" :key="folder.id" class="option" :disabled="busy || folder.trainingIds.includes(pending.id)"
          @click="update({ action: 'add', folderId: folder.id, trainingId: pending.id })">
          <Folder :size="17" />{{ folder.name }}<Check v-if="folder.trainingIds.includes(pending.id)" :size="16" />
        </button>
        <footer><button :disabled="busy" @click="dialog?.close()">取消</button>
          <button class="create" :disabled="busy" @click="edit('new', pending)">新建分组并添加</button></footer>
      </template>
      <form v-else @submit.prevent="submit">
        <strong>{{ editor === 'rename' ? '重命名分组' : '新建分组' }}</strong>
        <input ref="input" v-model="name" aria-label="分组名称" placeholder="输入分组名称" maxlength="80" required />
        <footer><button type="button" :disabled="busy" @click="dialog?.close()">取消</button>
          <button class="create" :disabled="busy || !name.trim()">保存分组</button></footer>
      </form>
      <p v-if="folderError" role="alert">{{ folderError }}</p>
    </dialog>
  </div>
</template>

<style scoped>
.collection-board {
  --edge: 1px solid var(--surface-border);
  --tint: color-mix(in srgb, var(--chart-background) 92%, #35968e);
  --focus: #29837f; --rise: #bb3734; --fall: #087452;
  display: grid; grid-template-columns: clamp(268px,24%,340px) minmax(0,1fr); flex: 1; min-height: 0;
  background: var(--chart-background); font-variant-numeric: tabular-nums;
}
:global(body.dark .collection-board) { --focus: #68cac1; --rise: #ff887d; --fall: #66cf9e; }
.collection-rail { display: flex; flex-direction: column; border-right: var(--edge); min-height: 0; background: var(--surface-card); }
.collection-desk, .collection-scroll, .folders, dialog { overflow: auto; scrollbar-width: thin; }
.collection-desk { padding: 24px clamp(18px,3vw,54px); }
.collection-scroll { flex: 1; padding: 0 10px; }
.collection-rail header { padding: 20px 17px 0; }
.collection-rail footer { border-top: var(--edge); padding: 7px; margin: 0; }
header, footer, article, button, .summary span, .search { display: flex; align-items: center; gap: 8px; }
header, footer { justify-content: space-between; }
footer { margin-top: 16px; }
strong { font-size: 17px; overflow-wrap: anywhere; }
small, p { font-size: 12px; color: var(--text-secondary); }
p { margin: 6px 0; line-height: 1.65; }
p[role=alert] { color: var(--rise); }
button, input { color: inherit; font: inherit; background: transparent; border: 0; border-radius: 6px; min-width: 0; }
button { padding: 7px; justify-content: center; cursor: pointer; min-height: 32px; }
button:not(:disabled):hover { background: var(--surface-selected); }
button:disabled { opacity: .52; cursor: default; }
button:focus-visible, .search:focus-within, input:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
.search, form input { border: var(--edge); border-radius: 7px; background: var(--chart-background); padding: 8px 10px; margin: 14px 16px; }
.search svg, article > svg { color: var(--text-secondary); flex-shrink: 0; }
.search input { width: 100%; outline: none; }
.collection-rail article { padding: 12px 6px; border-bottom: var(--edge); gap: 4px; cursor: grab; }
article:hover { background: var(--surface-hover); }
article.assigned { background: var(--tint); box-shadow: inset 3px 0 var(--focus); border-radius: 5px; }
.summary { flex: 1; flex-direction: column; text-align: left; align-items: start; padding: 3px; gap: 4px; line-height: 1.5; }
.summary span { flex-wrap: wrap; gap: 4px 9px; }
.summary b { overflow-wrap: anywhere; font-size: 14px; }
em { font-style: normal; font-weight: 600; font-size: 14px; }
em.up { color: var(--rise); }
em.down { color: var(--fall); }
button.create { background: #216c6c; color: white; padding: 9px 15px; flex-shrink: 0; font-weight: 600; }
button.create:not(:disabled):hover { background: #185756; }
button.create:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.folders { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%,184px),1fr)); gap: 12px; margin-top: 20px; max-height: 32vh; }
.collection-folder { --tone: #368b8a; min-height: 78px; padding: 12px 16px; gap: 13px; justify-content: start; border: var(--edge); border-radius: 10px; text-align: left; }
.collection-folder[data-tone="1"] { --tone: #d59538; }
.collection-folder[data-tone="2"] { --tone: #7686d8; }
.collection-folder[data-tone="3"] { --tone: #b67295; }
.collection-folder svg { color: var(--tone); fill: color-mix(in srgb, var(--tone) 22%, transparent); flex-shrink: 0; pointer-events: none; }
.collection-folder span { display: grid; gap: 5px; overflow-wrap: anywhere; pointer-events: none; }
.collection-folder[aria-pressed=true] { border-color: var(--focus); background: var(--tint); }
.target { outline: 2px dashed var(--focus); outline-offset: -3px; background: var(--tint); }
.group { justify-content: flex-start; padding: 14px 0; margin-top: 24px; border-bottom: var(--edge); }
.group small { margin-right: auto; white-space: nowrap; }
.empty { min-height: 220px; display: grid; align-content: center; justify-items: center; text-align: center; padding: 16px; gap: 8px; margin-top: 18px; border: 1px dashed var(--surface-border); border-radius: 10px; }
.empty svg { color: var(--focus); }
.collection-member { padding: 12px 4px; border-bottom: var(--edge); }
.collection-member em { margin: 0 10px; }
dialog { width: min(400px,90vw); max-height: 78vh; padding: 22px; border: var(--edge); border-radius: 12px; background: var(--surface-card); color: var(--text-primary); box-shadow: var(--shadow-float-strong); }
dialog::backdrop { background: rgb(7 14 19 / 46%); }
form input { display: block; width: 100%; margin: 18px 0; }
.option { width: 100%; justify-content: start; padding: 10px 4px; overflow-wrap: anywhere; }
.option svg { flex-shrink: 0; }
@media (max-width: 950px) {
  .collection-board { grid-template-columns: 238px minmax(0,1fr); }
  .collection-desk { padding: 14px; }
  .collection-member { flex-wrap: wrap; gap: 4px; }
  .collection-member em { margin: 0 3px; }
  .collection-folder { min-height: 60px; padding: 8px; }
  .folders { grid-template-columns: repeat(auto-fill,minmax(145px,1fr)); gap: 8px; }
}
</style>
