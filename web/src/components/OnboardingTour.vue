<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { TOUR_TOTAL } from '../onboarding/tourSteps'
import { guidePage, type GuideChapter, type StudioStage } from '../onboarding/guide'

const props = defineProps<{
  chapter: GuideChapter; stepIndex: number; mode: 'first-run' | 'replay'; motion: boolean; connected: boolean
  dates?: { caption: string; valid: boolean } | null
  dimension?: boolean; ready?: boolean; problem?: string; studioStep?: StudioStage; invalid?: boolean; previewFailed?: boolean
}>()
const emit = defineEmits<{ chapter: [chapter: GuideChapter]; primary: []; datesConfirmed: []; skip: []; close: []; fill: [] }>()
const editing = ref(false)
const checkRequested = ref(false)
const guide = computed(() => guidePage(props, editing.value, checkRequested.value))
const chapterTotal = computed(() => props.chapter === 'training' ? TOUR_TOTAL : 7)
const card = ref<HTMLElement | null>(null)
const headline = ref<HTMLElement | null>(null)
const position = ref({ left: '16px', top: '16px' })
const ring = ref<Record<string, string> | null>(null)
const clip = ref('none')
let frame = 0
let resize: ResizeObserver | undefined
let changes: MutationObserver | undefined
let target: HTMLElement | null = null
const focusable = 'button:enabled, input:enabled, select:enabled, [contenteditable="true"], [tabindex="0"]'
function nodes(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(guide.value.selector)).filter(el => el.getClientRects().length > 0)
}
function place(scroll = false): void {
  const host = card.value
  if (!host) return
  const list = nodes()
  const first = list[0]
  if (target !== first) {
    if (target) resize?.unobserve(target)
    target = first ?? null
    if (target) resize?.observe(target)
  }
  if (scroll) first?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
  const pad = 12, gap = 14, w = host.offsetWidth, h = host.offsetHeight
  const W = window.innerWidth, H = window.innerHeight
  const clamp = (n: number, max: number) => Math.max(pad, Math.min(n, max - pad))
  const rects = list.map(el => el.getBoundingClientRect())
  let left = (W - w) / 2, top = (H - h) / 2
  if (rects.length) {
    const x = Math.max(2, Math.min(...rects.map(r => r.left)) - 5)
    const y = Math.max(2, Math.min(...rects.map(r => r.top)) - 5)
    const r = Math.min(W - 2, Math.max(...rects.map(b => b.right)) + 5)
    const b = Math.min(H - 2, Math.max(...rects.map(b => b.bottom)) + 5)
    ring.value = { left: `${x}px`, top: `${y}px`, width: `${r - x}px`, height: `${b - y}px` }
    // A real hit-test hole: no cloned controls, event forwarding or synthetic clicks.
    clip.value = `polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,${x}px ${y}px,${r}px ${y}px,${r}px ${b}px,${x}px ${b}px,${x}px ${y}px,0 0)`
    left = clamp((x + r - w) / 2, W - w)
    top = clamp((y + b - h) / 2, H - h)
    if (r + gap + w <= W - pad) left = r + gap
    else if (x - gap - w >= pad) left = x - gap - w
    else if (b + gap + h <= H - pad) top = b + gap
    else if (y - gap - h >= pad) top = y - gap - h
    else { left = W - w - pad; top = H - h - pad }
  } else { ring.value = null; clip.value = 'none' }
  position.value = { left: `${clamp(left, W - w)}px`, top: `${clamp(top, H - h)}px` }
}
function schedule(): void {
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; place() })
}
function controls(): HTMLElement[] {
  return Array.from(new Set(nodes().flatMap(el => [el, ...Array.from(el.querySelectorAll<HTMLElement>(focusable))])))
    .filter(el => el.matches(focusable) && el.getClientRects().length > 0)
}
function close(): void {
  const restore = controls()[0]
  emit('close')
  void nextTick(() => restore?.focus({ preventScroll: true }))
}
function keydown(e: KeyboardEvent): void {
  if (e.defaultPrevented) return
  if (e.key === 'Escape') { e.preventDefault(); close(); return }
  if (e.key !== 'Tab' || !card.value) return
  const buttons = [...controls(), ...Array.from(card.value.querySelectorAll<HTMLElement>('button:enabled'))]
  const index = buttons.indexOf(document.activeElement as HTMLElement)
  e.preventDefault()
  buttons[(index + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus()
}
function modeClick(e: MouseEvent): void {
  if (guide.value.key === 'mode' && e.target instanceof Element && e.target.closest('[data-guide="mode"] button')) emit('primary')
}
function edit(): void {
  if (props.studioStep === 'writing' && !editing.value && !checkRequested.value) {
    checkRequested.value = true
    return
  }
  editing.value = !editing.value
  checkRequested.value = !editing.value
  if (editing.value) void nextTick(() => controls()[0]?.focus())
}
watch(() => props.chapter, () => { editing.value = false; checkRequested.value = false })
watch(() => props.studioStep, stage => {
  if (stage === 'edit' || stage === 'new' || stage === 'security') checkRequested.value = false
})
watch(() => guide.value.key, async () => {
  await nextTick()
  place(true)
  // Never steal focus mid-keystroke, including during IME composition.
  if (document.activeElement === document.body || card.value?.contains(document.activeElement)) headline.value?.focus({ preventScroll: true })
}, { flush: 'post' })
onMounted(() => {
  resize = new ResizeObserver(schedule)
  if (card.value) resize.observe(card.value)
  changes = new MutationObserver(schedule)
  // Suggestions are positioned outside the field box; include them in the aperture.
  const app = document.querySelector('#app')
  if (app) changes.observe(app, { childList: true, subtree: true })
  window.addEventListener('scroll', schedule, true)
  window.addEventListener('resize', schedule)
  window.addEventListener('keydown', keydown)
  window.addEventListener('click', modeClick)
  place(true)
  headline.value?.focus({ preventScroll: true })
})
onUnmounted(() => {
  resize?.disconnect(); changes?.disconnect(); cancelAnimationFrame(frame)
  window.removeEventListener('scroll', schedule, true)
  window.removeEventListener('resize', schedule)
  window.removeEventListener('keydown', keydown)
  window.removeEventListener('click', modeClick)
})
</script>

<template>
  <Teleport to="body">
    <div class="tour-dim" :style="{ clipPath: clip }" aria-hidden="true" />
    <div v-if="ring" class="tour-ring" :style="ring" aria-hidden="true" />
    <section ref="card" class="tour-card-position" :class="{ motion }" :style="position" data-onboarding-card role="dialog" aria-labelledby="guide-title" aria-describedby="guide-caption">
      <header><span>新手引导 · {{ guide.index }}/{{ chapterTotal }}</span>
        <button v-if="mode === 'first-run'" type="button" @click="close">跳过引导</button>
        <button v-else type="button" aria-label="关闭新手引导" @click="close">关闭</button>
      </header>
      <nav aria-label="引导章节">
        <button type="button" aria-label="第一章 开始训练" :aria-pressed="chapter === 'training'" @click="emit('chapter', 'training')">01　开始训练</button>
        <button type="button" aria-label="公式 IDE" :aria-pressed="chapter === 'formula'" @click="emit('chapter', 'formula')">02　公式 IDE</button>
      </nav>
      <div :key="guide.key" aria-live="polite">
        <h2 id="guide-title" ref="headline" tabindex="-1">{{ guide.title }}</h2>
        <p id="guide-caption">{{ guide.caption }}</p>
        <code v-if="guide.key === 'edit' || guide.key === 'validate'">例线:MA(C,5);</code>
      </div>
      <footer>
        <button v-if="chapter === 'training' && stepIndex === 1" type="button" class="primary-button" @click="emit('primary')">{{ connected ? '下一步' : '去连接' }}</button>
        <template v-else-if="chapter === 'training'">
          <button v-if="guide.key === 'dates'" type="button" class="primary-button" :disabled="!dates?.valid" @click="emit('datesConfirmed')">确认日期</button>
          <button type="button" @click="emit('fill')">直接填表</button>
        </template>
        <button v-else-if="guide.key === 'finish'" type="button" class="primary-button" @click="close">结束引导</button>
        <button v-else-if="editing || studioStep === 'validate' || studioStep === 'writing' || previewFailed" type="button" @click="edit">{{ guide.key === 'edit' ? '去校验' : '继续编辑' }}</button>
        <span v-else>请操作高亮区域</span>
      </footer>
    </section>
  </Teleport>
</template>

<style scoped>
.tour-dim, .tour-ring { position: fixed; z-index: var(--z-onboarding-overlay, 85); }
.tour-dim { inset: 0; background: rgb(6 15 26 / .63); }
.tour-ring { border-radius: 7px; pointer-events: none; box-shadow: 0 0 0 2px #49d4bf, 0 0 18px #22bfae66; }
.tour-card-position { position: fixed; z-index: var(--z-onboarding-card, 89); width: min(330px, calc(100vw - 24px)); max-height: calc(100vh - 24px); overflow: auto; padding: 16px; border-radius: 12px; border: 1px solid var(--surface-border); background: var(--surface-card); color: var(--text-primary); box-shadow: 0 12px 40px rgb(4 12 22 / .26); font-size: 13px; }
header, nav, footer { display: flex; align-items: center; gap: 5px; }
header, footer { color: var(--text-secondary); font-size: 12px; justify-content: space-between; }
button { border: 0; background: transparent; color: inherit; border-radius: 6px; padding: 5px 7px; }
button:hover { color: var(--color-accent-text); background: var(--color-accent-tint); }
nav { background: var(--surface-background); padding: 4px; border-radius: 8px; margin: 8px 0 14px; }
nav button { flex: 1; padding: 7px 0; color: var(--text-secondary); }
nav button[aria-pressed="true"] { background: var(--color-accent-tint); color: var(--color-accent-text); font-weight: 650; }
h2 { margin: 0 0 6px; font-size: 17px; line-height: 1.4; outline: none; }
p { margin: 0; font-size: 13px; line-height: 1.65; }
code { display: block; margin-top: 8px; user-select: all; padding: 7px; border-radius: 5px; background: var(--surface-background); }
footer { justify-content: flex-end; margin-top: 12px; }
footer button { border: 1px solid var(--surface-border); min-height: 30px; color: var(--text-primary); }
.primary-button, .primary-button:hover { padding: 6px 14px; background: var(--color-accent-fill); color: white; }
.motion > div { animation: guide-in 150ms ease-out both; }
@keyframes guide-in { from { opacity: .35; transform: translateY(3px); } to { opacity: 1; transform: none; } }
</style>
