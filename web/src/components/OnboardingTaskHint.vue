<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import OnboardingCard from './OnboardingCard.vue'
import { TOUR_TOTAL, type TourStep } from '../onboarding/tourSteps'
import { showToast, subscribeToasts } from '../toast'

const props = defineProps<{ step: TourStep; motion: boolean; blocked?: boolean; autoOpen?: boolean }>()
const emit = defineEmits<{ skip: [] }>()
const open = ref(false)
const button = ref<HTMLButtonElement | null>(null)
const card = ref<HTMLElement | null>(null)
const live = ref('')
const halo = ref<Record<string, string> | null>(null)
const position = ref<{ left: number; top: number; width: number } | null>(null)
let unsubscribe: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null
let resizeFrame = 0
function visibleRect(element: Element | null): DOMRect | null {
  if (!(element instanceof HTMLElement)) return null
  const r = element.getBoundingClientRect()
  return r.width && r.height ? r : null
}
function overlaps(a: DOMRect, b: DOMRect): boolean { return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top }
function place(): void {
  if (!open.value || !button.value || !card.value) return
  const rect = visibleRect(document.querySelector(`[data-tour="${props.step.target}"]`))
  halo.value = rect ? { left: `${rect.left - 4}px`, top: `${rect.top - 4}px`, width: `${rect.width + 8}px`, height: `${rect.height + 8}px` } : null
  const chart = visibleRect(document.querySelector('.chart-host'))
  const gap = 8
  const h = card.value.offsetHeight, width = card.value.offsetWidth
  const left = Math.max(16, (chart?.left ?? 0) + gap)
  const top = Math.max(16, chart?.top ?? visibleRect(document.querySelector('.status-strip'))?.bottom ?? 36) + gap
  const right = Math.min(window.innerWidth, chart?.right ?? window.innerWidth) - 80
  const bottom = Math.min(window.innerHeight, chart?.bottom ?? window.innerHeight) - 32
  const obstacles = Array.from(document.querySelectorAll('.toast-viewport, .toast-stack, .pane-selector-button, .pane-failure, .pane-diagnostic-panel, .pane-selector-menu, .pane-add-sub, .draw-toolbar, .draw-toolbar-strip, .trade-marker-badge, .trade-marker-details, .statistics-selection, .chart-quote-slot, .crosshair-readout, .hover-card, .chart-hover-tooltip, .order-tooltip, .range-measurement'))
    .map(el => visibleRect(el)).filter((rect): rect is DOMRect => !!rect)
  // The indicator legend continues on canvas to the right of its DOM selector.
  const legends = Array.from(document.querySelectorAll('.pane-selector'))
    .map(el => visibleRect(el)).filter((rect): rect is DOMRect => !!rect)
    .map(rect => new DOMRect(left, rect.top, right - left, rect.height))
  const rows = [top, ...legends.map(rect => rect.bottom + gap)].sort((a, b) => a - b)
  const columns = [left, (left + right - width) / 2, right - width]
  const chosen = rows.flatMap(y => columns.map(x => new DOMRect(x, y, width, h))).find(r =>
    r.left >= left && r.top >= top && r.right <= right && r.bottom <= bottom &&
    !legends.some(rect => overlaps(r, rect)) && !obstacles.some(rect => overlaps(r, rect)))
  if (!chosen) {
    position.value = null
    if (open.value) { open.value = false; live.value = ''; void nextTick(() => button.value?.focus({ preventScroll: true })) }
    return
  }
  position.value = { left: chosen.left, top: chosen.top, width }
}
function schedulePlace(): void { cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(place) }
function openCard(): void { void showCard(false) }
async function showCard(guideAdvance: boolean): Promise<void> {
  if (props.blocked) { showToast({ message: '画线完成后继续', kind: 'info' }); return }
  open.value = true; live.value = `展开新手引导第 ${props.step.index} 步`
  await nextTick()
  if (card.value) resizeObserver?.observe(card.value)
  place()
  // Until placement has rendered the card is visibility:hidden and cannot receive Escape.
  await nextTick()
  if (!open.value || !position.value) return
  const advance = guideAdvance && props.step.id === 'training-advance'
    ? document.querySelector<HTMLButtonElement>('[data-tour="training-advance"]:enabled') : null
  ;(advance ?? card.value?.querySelector<HTMLElement>('h2'))?.focus({ preventScroll: true })
}
async function closeCard(): Promise<void> { open.value = false; live.value = ''; await nextTick(); button.value?.focus({ preventScroll: true }) }
// Only a guided start introduces the first real action; never cover the chart again on reload.
let introduced = false
watch(() => props.autoOpen, ready => {
  if (!ready || introduced || props.step.id !== 'training-advance') return
  introduced = true
  void showCard(true)
}, { flush: 'post', immediate: true })
watch(() => props.blocked, blocked => { if (blocked && open.value) void closeCard() })
watch(() => props.step.id, async (next, previous) => {
  if (open.value && next !== previous) { open.value = false; live.value = `已完成上一步，新手引导第 ${props.step.index} 步` }
  await nextTick()
  schedulePlace()
})
function dismissOnAdvance(event: KeyboardEvent): void {
  if (open.value && event.key === 'Escape' && !event.defaultPrevented &&
      event.target instanceof HTMLElement && event.target.matches('[data-tour="training-advance"]')) {
    event.preventDefault()
    void closeCard()
  }
}
onMounted(() => {
  window.addEventListener('keydown', dismissOnAdvance)
  unsubscribe = subscribeToasts(schedulePlace)
  resizeObserver = new ResizeObserver(schedulePlace)
  if (button.value) resizeObserver.observe(button.value)
  window.addEventListener('resize', schedulePlace); window.addEventListener('scroll', schedulePlace, true)
})
onUnmounted(() => { window.removeEventListener('keydown', dismissOnAdvance); unsubscribe?.(); resizeObserver?.disconnect(); window.removeEventListener('resize', schedulePlace); window.removeEventListener('scroll', schedulePlace, true); cancelAnimationFrame(resizeFrame) })
</script>

<template>
  <span class="hint-slot" :class="{ 'with-motion': motion }">
    <button ref="button" class="hint-main" type="button" :aria-expanded="open" :aria-label="`新手引导 ${step.index}/${TOUR_TOTAL} · ${step.title}`" @click="openCard">新手 {{ step.index }}/{{ TOUR_TOTAL }} · {{ step.title }}</button>
    <button class="hint-skip" type="button" aria-label="跳过本场新手引导" title="跳过本场" @click="emit('skip')">×</button>
    <span class="sr-only" role="status" aria-live="polite">{{ live }}</span>
  </span>
  <Teleport to="body">
    <div v-if="open && position && halo" aria-hidden="true" class="task-spotlight" :style="halo" />
    <div v-if="open" ref="card" class="task-card-position" :style="{ left: `${position?.left ?? 0}px`, top: `${position?.top ?? 0}px`, width: `${position?.width ?? 312}px`, visibility: position ? 'visible' : 'hidden' }" tabindex="-1">
      <OnboardingCard :step="step" :motion="motion" @skip="emit('skip')" @close="closeCard" />
    </div>
  </Teleport>
</template>

<style scoped>
.task-spotlight { position: fixed; z-index: calc(var(--z-onboarding-hint-card, 65) - 1); border-radius: 7px; pointer-events: none; box-shadow: 0 0 0 2px #49d4bf, 0 0 0 200vmax rgb(6 15 26 / .56); }
.hint-slot { display: inline-flex; align-items: center; flex: 0 1 auto; min-width: 0; max-width: 310px; white-space: nowrap; overflow: hidden; font-size: var(--font-size-xs); }
.hint-main, .hint-skip { padding: 0; border: 0; background: transparent; color: var(--color-accent-text, #245a72); font: inherit; cursor: pointer; }
.hint-main { overflow: hidden; text-overflow: ellipsis; }
.hint-skip { flex: 0 0 18px; width: 18px; margin-left: 3px; font-size: 16px; line-height: 18px; }
.task-card-position { position: fixed; z-index: var(--z-onboarding-hint-card, 65); }
.sr-only { position: fixed; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }
</style>
