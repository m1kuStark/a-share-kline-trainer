<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { dismissToast, subscribeToasts, type ToastItem } from '../toast'

const items = ref<ToastItem[]>([])
let unsubscribe: (() => void) | null = null
onMounted(() => { unsubscribe = subscribeToasts(next => { items.value = next }) })
onUnmounted(() => { unsubscribe?.(); unsubscribe = null })
</script>

<template>
  <div class="toast-viewport" aria-live="polite" aria-atomic="false" aria-relevant="additions" aria-label="操作提示">
    <TransitionGroup name="toast" tag="div" class="toast-stack">
      <div v-for="item in items" :key="item.id" class="toast" :class="'toast-' + item.kind" role="status">
        <span class="toast-message">{{ item.message }}</span>
        <button type="button" class="toast-close" aria-label="关闭提示" @click="dismissToast(item.id)">×</button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-viewport { position: fixed; top: calc(var(--topbar-h, 28px) + 14px); right: 16px; z-index: 130; width: min(360px, calc(100vw - 32px)); pointer-events: none; }
.toast-stack { display: flex; flex-direction: column; gap: 8px; align-items: stretch; }
.toast { pointer-events: auto; display: flex; align-items: flex-start; gap: 8px; padding: 9px 10px 9px 12px; border: 1px solid var(--surface-border, #d5dfdc); border-left: 3px solid var(--toast-accent, var(--color-accent, #2b8b99)); border-radius: var(--radius-md, 6px); background: var(--surface-background, #fff); color: var(--text-primary, #26373b); box-shadow: var(--shadow-float, 0 12px 32px rgba(15, 23, 42, .18)); font-size: var(--font-size-sm, 12px); line-height: var(--line-height-base, 1.45); }
.toast-success { --toast-accent: #2f8f6b; }
.toast-info { --toast-accent: var(--color-accent, #2b8b99); }
.toast-warning { --toast-accent: #a86b1f; }
.toast-message { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.toast-close { flex: 0 0 auto; border: 0; background: transparent; color: var(--text-muted, #7c8b8b); padding: 0 2px; line-height: 1; font-size: 15px; cursor: pointer; }
.toast-close:hover { color: var(--text-primary, #26373b); }
.toast-enter-active, .toast-leave-active { transition: opacity var(--motion-ui-enter, 180ms) var(--motion-ui-ease, cubic-bezier(.2, .7, .2, 1)), transform var(--motion-ui-enter, 180ms) var(--motion-ui-ease, cubic-bezier(.2, .7, .2, 1)); }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateY(6px); }
@media (prefers-reduced-motion: reduce) { .toast-enter-active, .toast-leave-active { transition: none; } }
:global(body.dark .toast) { background: var(--surface-card, #202020); color: #e4e4e4; border-color: var(--surface-border, #3a3a3a); }
:global(body.dark .toast-success) { --toast-accent: #52b394; }
:global(body.dark .toast-warning) { --toast-accent: #d5a25a; }
:global(body.dark .toast-close) { color: #b8b8b8; }
</style>
