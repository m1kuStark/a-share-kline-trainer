<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { WHATS_NEW_TYPE_LABELS, type WhatsNewEntry } from '../whatsNew'

const props = defineProps<{
  entries: WhatsNewEntry[]
  mode: 'auto' | 'history'
  currentVersion: string | null
  lastSeen: string | null
}>()
// v1.3.9 没有已读标记，首次提示不把历史版本也当成本次更新。
// 有标记的跨版升级和手动回看仍展示父级传入的全部条目。
const displayedEntries = computed(() => {
  if (props.mode === 'auto' && !props.lastSeen && props.entries[0]?.version === props.currentVersion) {
    return props.entries.slice(0, 1)
  }
  return props.entries
})
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const previousFocus = document.activeElement as HTMLElement | null
onMounted(() => { dialog.value?.showModal() })
onUnmounted(() => { dialog.value?.close(); previousFocus?.focus() })
</script>

<template>
  <dialog ref="dialog" class="whats-new-dialog" role="dialog" aria-modal="true" aria-labelledby="whats-new-title" @cancel.prevent="emit('close')" @click.self="emit('close')" @keydown.stop>
    <header>
      <h2 id="whats-new-title">{{ mode === 'history' ? '更新日志' : `已更新到 v${currentVersion}` }}</h2>
      <button type="button" class="ghost-button" aria-label="关闭更新日志" @click="emit('close')">关闭</button>
    </header>
    <p v-if="mode === 'auto'" class="subtitle">{{ lastSeen ? `自 v${lastSeen} 以来的更新` : '首次查看更新内容，往期说明见「设置 → 关于与更新 → 更新日志」' }}</p>
    <p v-if="displayedEntries.length === 0" class="subtitle">当前没有可显示的版本记录。</p>
    <details v-for="(entry, index) in displayedEntries" :key="entry.version" :open="index < 3">
      <summary><strong>v{{ entry.version }}</strong><time :datetime="entry.date">说明更新于 {{ entry.date }}</time></summary>
      <ul>
        <li v-for="(item, itemIndex) in entry.items" :key="itemIndex">
          <span class="type-badge">{{ WHATS_NEW_TYPE_LABELS[item.type] }}</span>
          <span>{{ item.text }}</span>
        </li>
      </ul>
      <p v-if="entry.items.length === 0" class="subtitle">本版暂无更新摘要。</p>
    </details>
    <footer><button type="button" class="primary-action" @click="emit('close')">知道了</button></footer>
  </dialog>
</template>

<style scoped>
.whats-new-dialog { width: min(620px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); margin: auto; padding: 20px; overflow-y: auto; color: var(--text-primary); background: var(--surface-background); border: 1px solid var(--surface-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-float-strong); font-size: var(--font-size-sm); }
.whats-new-dialog::backdrop { background: rgba(15, 23, 42, .45); }
header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
h2 { margin: 0; font-size: var(--font-size-xl); }
.subtitle, time { color: var(--text-secondary); }
.subtitle { line-height: 1.6; }
details { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--surface-border); }
summary { cursor: pointer; }
time { margin-left: 12px; font-size: var(--font-size-xs); }
ul { display: grid; gap: 10px; padding: 0; margin: 12px 0 0; list-style: none; }
li { display: flex; align-items: baseline; gap: 8px; line-height: 1.7; overflow-wrap: anywhere; }
.type-badge { flex: 0 0 auto; padding: 0 6px; border-radius: var(--radius-sm); background: var(--control-background); color: var(--text-secondary); font-size: var(--font-size-xs); }
footer { display: flex; justify-content: flex-end; margin-top: 16px; }
footer .primary-action { width: auto; padding: 0 16px; margin: 0; }
</style>
