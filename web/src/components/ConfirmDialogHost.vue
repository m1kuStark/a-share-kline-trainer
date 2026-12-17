<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { settleConfirm, subscribeConfirm, type ConfirmRequest } from '../confirm'

const request = ref<ConfirmRequest | null>(null)
const panel = ref<HTMLElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)
const confirmButton = ref<HTMLButtonElement | null>(null)
let unsubscribe: (() => void) | null = null
let previousFocus: HTMLElement | null = null
let addedInert = false

function appRoot(): HTMLElement | null { return document.getElementById('app') }
function setInert(on: boolean): void {
  const root = appRoot()
  if (!root) return
  if (on) {
    if (!root.hasAttribute('inert')) { root.setAttribute('inert', ''); addedInert = true }
  } else if (addedInert) {
    root.removeAttribute('inert')
    addedInert = false
  }
}
function focusables(): HTMLElement[] {
  const root = panel.value
  if (!root) return []
  return Array.from(root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
    .filter(el => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true')
}
function withinPanel(el: HTMLElement | null): boolean { return !!el && !!panel.value?.contains(el) }
function onKeydown(event: KeyboardEvent): void {
  if (!request.value) return
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); settleConfirm(false); return }
  if (event.key !== 'Tab') return
  const list = focusables()
  if (!list.length) { event.preventDefault(); return }
  const first = list[0]!
  const last = list[list.length - 1]!
  const current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  if (event.shiftKey) {
    if (current === first || !withinPanel(current)) { event.preventDefault(); last.focus() }
  } else if (current === last || !withinPanel(current)) {
    event.preventDefault(); first.focus()
  }
}
watch(request, async (next, prev) => {
  if (next) {
    if (!prev) {
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setInert(true)
    }
    await nextTick()
    const target = next.tone === 'danger' ? cancelButton.value : confirmButton.value
    target?.focus()
  } else if (prev) {
    setInert(false)
    await nextTick()
    previousFocus?.focus()
    previousFocus = null
  }
})
onMounted(() => { unsubscribe = subscribeConfirm(next => { request.value = next }) })
onUnmounted(() => { unsubscribe?.(); unsubscribe = null; setInert(false) })
</script>

<template>
  <div v-if="request" class="confirm-overlay" role="presentation" @click.self="settleConfirm(false)" @keydown="onKeydown">
    <div ref="panel" class="confirm-panel" role="alertdialog" aria-modal="true" aria-labelledby="trainer-confirm-title" :aria-describedby="request.message ? 'trainer-confirm-message' : undefined">
      <h2 id="trainer-confirm-title">{{ request.title }}</h2>
      <p v-if="request.message" id="trainer-confirm-message">{{ request.message }}</p>
      <div class="confirm-actions">
        <button ref="cancelButton" type="button" class="confirm-secondary" @click="settleConfirm(false)">{{ request.cancelLabel }}</button>
        <button ref="confirmButton" type="button" class="confirm-primary" :class="{ danger: request.tone === 'danger' }" @click="settleConfirm(true)">{{ request.confirmLabel }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.confirm-overlay { position: fixed; inset: 0; z-index: 140; display: flex; align-items: center; justify-content: center; background: rgba(15, 23, 42, .45); }
.confirm-panel { width: min(440px, calc(100vw - 40px)); padding: 22px 24px; border-radius: 10px; background: var(--surface-background, #fff); color: var(--text-primary, #1e293b); box-shadow: 0 18px 48px rgba(15, 23, 42, .25); }
.confirm-panel h2 { margin: 0 0 10px; font-size: 17px; }
.confirm-panel p { margin: 6px 0; font-size: var(--font-size-md, 13px); line-height: 1.6; color: var(--text-secondary, #475569); }
.confirm-actions { display: flex; gap: 10px; margin-top: 16px; }
.confirm-secondary, .confirm-primary { min-height: 36px; border-radius: 4px; padding: 7px 16px; font-size: var(--font-size-md, 13px); font-weight: 600; cursor: pointer; }
.confirm-secondary { border: 1px solid var(--surface-border, #dfe5eb); background: transparent; color: inherit; }
.confirm-primary { border: 1px solid var(--color-accent-fill, #24697a); background: var(--color-accent-fill, #24697a); color: #fff; }
.confirm-primary.danger { border-color: var(--color-danger, #b64a4a); background: var(--color-danger, #b64a4a); }
.confirm-secondary:hover, .confirm-primary:hover { filter: brightness(1.08); }
.confirm-secondary:focus-visible, .confirm-primary:focus-visible { outline: var(--focus-ring-width, 2px) solid var(--focus-ring-color, #2b8b99); outline-offset: 2px; }
:global(body.dark .confirm-panel) { background: var(--surface-card, #202020); color: #e4e4e4; border: 1px solid var(--surface-border, #3a3a3a); }
:global(body.dark .confirm-panel p) { color: #b8b8b8; }
:global(body.dark .confirm-secondary) { border-color: #4a4a4a; color: #e4e4e4; }
</style>
