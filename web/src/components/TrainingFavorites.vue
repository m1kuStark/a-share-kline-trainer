<script setup lang="ts">
import { computed, ref } from 'vue'
import { Bookmark, FolderPlus, X } from 'lucide-vue-next'
import { fetchTrainingFavorites, saveTrainingFavorites } from '../api'
import { showToast } from '../toast'
import { displayError } from '../errorText'
import type { Favorite, FavoriteBook, FavoriteConfig, Folder } from '../trainingFavorites'

const props = defineProps<{ config?: FavoriteConfig | null; disabled: boolean }>()
const emit = defineEmits<{ apply: [item: Favorite, start: boolean] }>()
const dialog = ref<HTMLDialogElement>()
const book = ref<FavoriteBook>()
const busy = ref(false)
const error = ref('')
const filter = ref<string | null | undefined>()
const rows = computed(() => book.value?.items.filter(i => filter.value === undefined || i.folderId === filter.value))
const folder = computed(() => book.value?.folders.find(f => f.id === filter.value))
const editor = ref<{ kind: 'folder' | 'item'; target?: Folder; remove: boolean }>()
const name = ref('')
const destination = ref<string | null>(null)

async function reload() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  filter.value = undefined
  editor.value = undefined
  book.value = undefined
  try {
    book.value = await fetchTrainingFavorites()
    if (props.config) edit('item')
  }
  catch (e) { error.value = displayError(e, '收藏读取失败') }
  finally { busy.value = false }
}
async function open() {
  dialog.value?.showModal()
  await reload()
}
function edit(kind: 'folder' | 'item', target?: Folder, remove = false) {
  name.value = target?.name ?? (kind === 'item' ? props.config?.code + ' · ' + props.config?.period.start : '')
  destination.value = filter.value ?? null
  editor.value = { kind, target, remove }
}
async function write(next: FavoriteBook) {
  if (busy.value) return
  busy.value = true
  try {
    book.value = await saveTrainingFavorites(next)
    if (props.config) {
      dialog.value?.close()
      showToast('已保存，可在「收藏 → 开局配置」中查看')
    }
    editor.value = undefined
    if (filter.value && !folder.value) filter.value = undefined
  } catch (e) { error.value = displayError(e, '收藏保存失败') }
  finally { busy.value = false }
}
function commit() {
  const b = book.value
  if (!b || !editor.value) return
  const { kind, target, remove } = editor.value
  const id = target?.id ?? crypto.randomUUID()
  const label = name.value.trim()
  if (!remove && !label) return
  if (kind === 'folder') {
    const folders = remove ? b.folders.filter(f => f.id !== id)
      : target ? b.folders.map(f => f.id === id ? { id, name: label } : f)
      : [...b.folders, { id, name: label }]
    const items = remove ? b.items.map(i => i.folderId === id ? { ...i, folderId: null } : i) : b.items
    void write({ ...b, folders, items })
  } else if (target) {
    const items = remove ? b.items.filter(i => i.id !== id) : b.items.map(i => i.id === id ? { ...i, name: label } : i)
    void write({ ...b, items })
  } else if (props.config) {
    void write({ ...b, items: [...b.items, { ...props.config, id, name: label, folderId: destination.value }] })
  }
}
function move(item: Favorite, event: Event) {
  const folderId = (event.target as HTMLSelectElement).value || null
  const b = book.value!
  void write({ ...b, items: b.items.map(i => i.id === item.id ? { ...i, folderId } : i) })
}
function apply(item: Favorite, start: boolean) {
  if (props.disabled || busy.value) return
  dialog.value?.close()
  emit('apply', item, start)
}
</script>

<template>
  <div class="favorites">
    <button v-if="config !== undefined" :disabled="disabled || busy || !config" :title="config ? '保存到本机' : '请先选择股票并填好日期和资金'" @click="open">收藏当前配置</button>
    <button v-else :disabled="disabled || busy" @click="open"><Bookmark :size="15" />开局配置</button>
    <dialog ref="dialog" :aria-label="config ? '收藏当前配置' : '开局配置'">
      <header><h2>{{ config ? '收藏当前配置' : '开局配置' }}</h2><button aria-label="关闭收藏" @click="dialog?.close()"><X :size="16" /></button></header>
      <p>仅保存在本机。新局按当前行情和费用规则创建，原样复盘请看历史录像。</p>
      <p v-if="error" role="alert" class="error-text">{{ error }} <button @click="reload">重新载入</button></p>
      <p v-else-if="!book" role="status">正在读取收藏…</p>
      <fieldset v-else :disabled="busy">
        <form v-if="editor" @submit.prevent="commit">
          <template v-if="editor.remove">
            <strong>删除「{{ editor.target?.name }}」？</strong>
            <p>{{ editor.kind === 'folder' ? '其中的收藏将移回未分类。' : '不会删除已创建的训练。' }}</p>
          </template>
          <template v-else>
            <label>{{ editor.kind === 'folder' ? '文件夹名称' : '收藏名称' }}<input v-model="name" maxlength="80" required /></label>
            <label v-if="editor.kind === 'item' && !editor.target">所在文件夹
              <select v-model="destination"><option :value="null">未分类</option><option v-for="f in book.folders" :key="f.id" :value="f.id">{{ f.name }}</option></select>
            </label>
          </template>
          <div class="actions">
            <button type="button" @click="config ? dialog?.close() : editor = undefined">取消</button>
            <button class="primary-action" :disabled="!editor.remove && !name.trim()">{{ editor.remove ? '确认删除' : editor.kind === 'item' ? '保存收藏' : '保存文件夹' }}</button>
          </div>
        </form>
        <template v-else>
          <nav aria-label="收藏文件夹">
            <button :aria-pressed="filter === undefined" @click="filter = undefined">全部收藏</button>
            <button :aria-pressed="filter === null" @click="filter = null">未分类</button>
            <button v-for="f in book.folders" :key="f.id" :aria-pressed="filter === f.id" @click="filter = f.id">{{ f.name }}</button>
            <button @click="edit('folder')"><FolderPlus :size="15" />新建文件夹</button>
          </nav>
          <div v-if="folder" class="actions">
            <button @click="edit('folder', folder)">重命名文件夹</button>
            <button @click="edit('folder', folder, true)">删除文件夹</button>
          </div>
          <p v-if="!rows?.length">这里还没有收藏。选择股票和日期后，点击「收藏当前配置」。</p>
          <article v-for="item in rows" :key="item.id" class="favorite-row">
            <div>
              <strong>{{ item.name }}</strong>
              <p>{{ item.code }} · {{ item.period.start }} · {{ item.period.tier === 'RANGE' ? '至 ' + item.period.end : item.period.tier }}</p>
              <small>{{ item.clock === 'close_only' ? '仅收盘' : '开盘 + 收盘' }} · {{ item.adjust === 'raw' ? '不复权' : '前复权' }} · {{ item.cash.toLocaleString() }} 元{{ item.ordersEnabled ? ' · 条件单' : '' }}</small>
            </div>
            <div class="actions">
              <select aria-label="移动到" :value="item.folderId ?? ''" @change="move(item, $event)">
                <option value="">未分类</option><option v-for="f in book.folders" :key="f.id" :value="f.id">{{ f.name }}</option>
              </select>
              <button @click="edit('item', item)">改名</button>
              <button @click="edit('item', item, true)">删除</button>
              <button @click="apply(item, false)">载入修改</button>
              <button class="primary-action" @click="apply(item, true)">开始训练</button>
            </div>
          </article>
        </template>
      </fieldset>
    </dialog>
  </div>
</template>

<style scoped>
.favorites, header, nav, .actions, .favorite-row { display:flex; flex-wrap:wrap; align-items:center; gap:8px }
.favorites { margin-left:auto }
dialog { width:min(840px, 94vw); max-height:82dvh; overflow:auto; padding:22px; color:var(--text-primary); background:var(--surface-card); border:1px solid var(--surface-border); border-radius:var(--radius-lg); box-shadow:var(--shadow-float-strong) }
dialog::backdrop { background:rgb(12 26 38 / 42%) }
header, .favorite-row { justify-content:space-between }
h2, p { margin:0 }
p, small { color:var(--text-secondary); font-size:var(--font-size-sm); line-height:1.7 }
header + p, form label, nav { display:flex; align-items:center; gap:12px; margin:10px 0 18px }
fieldset { min-width:0; border:0; margin:0; padding:0 }
button, input, select { display:inline-flex; align-items:center; gap:6px; min-height:32px; padding:5px 10px; font:inherit; border-radius:var(--radius-sm); border:1px solid var(--surface-border); overflow-wrap:anywhere }
button:not(.primary-action), input, select { background:var(--control-background); color:var(--text-primary) }
button:not(.primary-action):hover, button[aria-pressed=true] { background:var(--surface-selected) }
button:disabled { opacity:.55; cursor:not-allowed }
input, form select { flex:1 }
.actions { justify-content:flex-end }
.actions .primary-action { width:auto; margin:0; justify-content:center; padding-inline:14px; font-weight:600 }
nav button[aria-pressed=true] { border-color:var(--text-secondary); font-weight:600 }
.favorite-row > div:first-child { min-width:0; max-width:100% }
.actions select { max-width:115px }
.favorite-row { padding:14px 0; border-top:1px solid var(--surface-border); overflow-wrap:anywhere }
</style>
