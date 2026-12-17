<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { releaseNoteItems } from '../updateFlow'

const props = defineProps<{
  latestVersion: string
  releaseNotes: string | null
  whatsNewEnabled: boolean
}>()
const emit = defineEmits<{ update: []; later: []; 'open-whats-new': [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const previousFocus = document.activeElement as HTMLElement | null
const items = computed(() => releaseNoteItems(props.releaseNotes))

onMounted(() => { dialog.value?.showModal() })
onUnmounted(() => { dialog.value?.close(); previousFocus?.focus() })
</script>

<template>
  <dialog
    ref="dialog"
    class="update-content-dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="update-content-title"
    @cancel.prevent="emit('later')"
    @click.self="emit('later')"
    @keydown.stop
  >
    <header>
      <h2 id="update-content-title">新版本 v{{ latestVersion }}</h2>
      <p class="subtitle">更新内容</p>
    </header>
    <ul v-if="items.length" class="update-note-items">
      <li v-for="(item, index) in items" :key="index"><span class="update-note-bullet" aria-hidden="true">•</span><span>{{ item }}</span></li>
    </ul>
    <p v-else class="empty-notes">这一版没有提供更新说明，可在「更新日志」里查看已完成版本的新增、修复与改进。</p>
    <footer>
      <button type="button" class="primary-action" @click="emit('update')">去更新</button>
      <button type="button" class="ghost-button" @click="emit('later')">稍后再看</button>
      <button
        type="button"
        class="ghost-button"
        :disabled="!whatsNewEnabled"
        :title="!whatsNewEnabled ? '训练进行中不能查看更新日志' : undefined"
        @click="emit('open-whats-new')"
      >查看更新日志</button>
    </footer>
  </dialog>
</template>

<style scoped>
.update-content-dialog { width: min(620px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); box-sizing: border-box; margin: auto; padding: 20px; overflow-y: auto; color: var(--text-primary); background: var(--surface-background); border: 1px solid var(--surface-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-float-strong); font-size: var(--font-size-sm); }
.update-content-dialog::backdrop { background: rgba(15, 23, 42, .45); }
header { margin-bottom: 16px; }
h2 { margin: 0; font-size: var(--font-size-xl); }
.subtitle { margin: 6px 0 0; color: var(--text-secondary); }
.update-note-items { display: grid; gap: 10px; padding: 0; margin: 0; list-style: none; }
.update-note-items li { display: flex; gap: 9px; line-height: 1.7; overflow-wrap: anywhere; }
.update-note-bullet { flex: 0 0 auto; color: var(--color-accent); }
.empty-notes { margin: 0; color: var(--text-secondary); line-height: 1.7; }
footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 20px; }
footer button { width: auto; padding: 0 14px; margin: 0; font: inherit; cursor: pointer; }
footer button:disabled { cursor: not-allowed; opacity: .55; }
:global(body.dark .update-content-dialog) { color: var(--text-primary); background: var(--surface-background); border-color: var(--surface-border); }
:global(body.dark .update-content-dialog::backdrop) { background: rgba(15, 23, 42, .6); }
</style>
