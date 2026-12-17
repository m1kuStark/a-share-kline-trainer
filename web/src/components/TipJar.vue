<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import type { CompanionBubble } from '../companion'
import type { CharacterFxStage, KittenExpression } from '../characterfx'
import KittenFace from './KittenFace.vue'
import FeedbackReport from './FeedbackReport.vue'
import { usePetStroke } from '../companion/stroke'
import { PETS } from '../companion/pets'
import { appKittenGaze, currentPet } from '../appSettings'
import { Mail } from 'lucide-vue-next'
import { appendDraft, formatDraftForCopy, readDrafts, writeDrafts } from '../feedbackDraft'
import wechatQr from '../assets/tip/wechat-qr.png'
import alipayQr from '../assets/tip/alipay-qr.png'

const props = defineProps<{ companion?: CompanionBubble | null; kittenMotionEnabled: boolean; kittenPanelOpen: boolean; sessionKey: string | number }>()
const emit = defineEmits<{ pat: []; stroke: [active: boolean]; 'dismiss-companion': []; 'dialog-change': [open: boolean]; 'interaction-change': [busy: boolean] }>()
const feedback = ref<HTMLButtonElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const kittenStage: CharacterFxStage = { mount: () => trigger.value, rect: () => trigger.value?.getBoundingClientRect() ?? null }
const bubble = ref<HTMLDivElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const dialogOpen = ref(false)
const near = ref(false)
const patted = ref(false)
let lastStrokeAt = -Infinity
const { pressed, lean, press, move, release, lost, cancel, isTap } = usePetStroke(
  () => { near.value = false }, active => {
    if (!active) { lastStrokeAt = -Infinity; emit('stroke', false); return }
    const now = performance.now()
    if (now - lastStrokeAt < 2500) return
    lastStrokeAt = now
    emit('stroke', true)
  },
)
const interacting = computed(() => near.value || patted.value || pressed.value)
const kittenPlayToken = ref(0)
const blocked = computed(() => dialogOpen.value || props.kittenPanelOpen)
const visibleBubble = computed(() => blocked.value ? null : props.companion)
const presented = computed(() => !blocked.value && (!!visibleBubble.value || interacting.value))
const kittenExpression = computed<KittenExpression>(() => {
  if (!props.kittenMotionEnabled || blocked.value) return 'neutral'
  return interacting.value ? 'happy' : props.companion?.expression ?? 'neutral'
})
let patTimer: number | undefined
function resetPet(): void {
  cancel()
  window.clearTimeout(patTimer)
  patted.value = near.value = false
}
watch([blocked, currentPet, () => props.sessionKey, () => props.kittenMotionEnabled], resetPet, { flush: 'sync' })
watch(interacting, busy => emit('interaction-change', busy), { flush: 'sync' })
function approach(): void {
  if (blocked.value || near.value) return
  if (props.companion?.kind !== 'pat') emit('dismiss-companion')
  near.value = true
  kittenPlayToken.value++
}
function pat(event: MouseEvent): void {
  if (!isTap(event) || !currentPet.value || blocked.value) return
  window.clearTimeout(patTimer)
  patted.value = true
  patTimer = window.setTimeout(() => { patted.value = false }, PETS[currentPet.value].blink)
  emit('pat')
}
// 与版本更新弹窗分开：初装和升级都只提示一次，打开反馈页便视为已发现。
const discoveryKey = 'trainer.feedback.seen.v1'
const showNew = ref(true)
try { showNew.value = localStorage.getItem(discoveryKey) !== '1' } catch { /* 仅本次窗口记忆 */ }
const tabs = [{ key: 'feedback', label: '问题反馈' }, { key: 'sponsor', label: '赞助与打赏' }] as const
const activeTab = ref<typeof tabs[number]['key']>('feedback')
function moveTab(event: KeyboardEvent): void {
  const key = event.key
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return
  event.preventDefault()
  activeTab.value = key === 'Home' ? 'feedback' : key === 'End' ? 'sponsor' : activeTab.value === 'feedback' ? 'sponsor' : 'feedback'
  void nextTick(() => document.getElementById(`tip-tab-${activeTab.value}`)?.focus())
}
function trapTab(event: KeyboardEvent): void {
  const overlay = event.currentTarget as HTMLElement
  const items = Array.from(overlay.querySelectorAll<HTMLElement>('button:enabled, textarea:enabled, input:enabled, a[href], summary'))
    .filter(el => el.tabIndex >= 0 && el.getClientRects().length > 0)
  const index = items.indexOf(document.activeElement as HTMLElement)
  if (index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
    event.preventDefault()
    ;(event.shiftKey ? items.at(-1) : items[0])?.focus()
  }
}

const fields = reactive({ symptom: '', steps: '', expected: '', contact: '' })
let autoSymptom = ''
function prefillEmail(message: string) {
  if (!fields.symptom || fields.symptom === autoSymptom) {
    autoSymptom = message
    fields.symptom = message
  }
}
const version = ref('未知'), versionPending = ref(false), draftCount = ref<number | null>(0)
const feedbackStatus = ref(''), manualCopy = ref(''), copying = ref(false)
let visit: AbortController | null = null
async function loadVersion(signal: AbortSignal): Promise<void> {
  try {
    const response = await fetch('/api/health', { signal })
    if (!response.ok) return
    const { currentVersion } = await response.json()
    if (!signal.aborted && typeof currentVersion === 'string' && currentVersion.trim()) version.value = currentVersion
  } catch { /* 本次打开保持「未知」，不借用上次的版本号。 */ }
  finally { if (!signal.aborted) versionPending.value = false }
}
async function sendFeedback(): Promise<void> {
  const signal = visit?.signal
  if (!signal || signal.aborted || copying.value || versionPending.value) return
  manualCopy.value = ''
  if (!fields.symptom.trim() || !fields.steps.trim()) {
    feedbackStatus.value = '请先填写「现象」和「复现步骤」。'
    document.getElementById(!fields.symptom.trim() ? 'tip-symptom' : 'tip-steps')?.focus()
    return
  }
  const content = { ...fields, appVersion: version.value }, text = formatDraftForCopy(content)
  try {
    // 每次发送重新读，避免用打开弹窗时的计数覆盖后来保存的草稿。
    const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    const drafts = appendDraft(readDrafts(localStorage), { ...content, id, createdAt: new Date().toISOString() })
    writeDrafts(localStorage, drafts)
    draftCount.value = drafts.items.length
  } catch {
    feedbackStatus.value = '本机草稿未能保存，请手动选中复制。'
    manualCopy.value = text
    return
  }
  copying.value = true
  try {
    await navigator.clipboard.writeText(text)
    if (!signal.aborted) feedbackStatus.value = '已保存并复制。请粘贴到邮件中发送。'
  } catch {
    if (!signal.aborted) {
      feedbackStatus.value = '已保存到本机草稿，但复制失败，请手动选中复制。'
      manualCopy.value = text
    }
  } finally { if (!signal.aborted) copying.value = false }
}
function focusClose(): void { closeButton.value?.focus({ preventScroll: true }) }
function open(): void {
  emit('dismiss-companion')
  activeTab.value = 'feedback'
  showNew.value = false
  try { localStorage.setItem(discoveryKey, '1') } catch { /* 不阻断反馈 */ }
  feedbackStatus.value = manualCopy.value = ''
  copying.value = false
  try { draftCount.value = readDrafts(localStorage).items.length } catch { draftCount.value = null }
  version.value = '未知'; versionPending.value = true
  visit = new AbortController()
  void loadVersion(visit.signal)
  dialogOpen.value = true
  emit('dialog-change', true)
  void nextTick(focusClose)
}
async function close(): Promise<void> {
  if (!dialogOpen.value) return
  visit?.abort(); visit = null
  dialogOpen.value = false
  emit('dialog-change', false)
  await nextTick()
  feedback.value?.focus({ preventScroll: true })
}

function reposition(): void {
  if (!trigger.value || !bubble.value) return
  const rect = trigger.value.getBoundingClientRect(), el = bubble.value
  const viewport = document.documentElement
  const cat = trigger.value.querySelector('[data-kitten-face]')?.getBoundingClientRect()
  const left = Math.max(8, rect.right + 12, (cat?.right ?? 0) + 5)
  el.style.left = `${left}px`
  const available = Math.max(0, viewport.clientWidth - left - 8)
  el.style.maxWidth = `${Math.min(240, available)}px`
  // 两行语录稍向下靠近口鼻，给上方副图标题留出间隔。
  const top = rect.top + (rect.height - el.offsetHeight) / 2 + (el.offsetHeight > 32 ? 6 : 0)
  el.style.top = `${Math.max(8, Math.min(top, viewport.clientHeight - el.offsetHeight - 8))}px`
}
// 气泡不命中指针。只观察穿过气泡的真实点击，不 preventDefault、不拦背景操作。
function dismissAtPoint(event: MouseEvent): void {
  const rect = bubble.value?.getBoundingClientRect()
  if (event.detail && rect && event.clientX >= rect.left && event.clientX <= rect.right
    && event.clientY >= rect.top && event.clientY <= rect.bottom) emit('dismiss-companion')
}
watch(visibleBubble, (visible, _, onCleanup) => {
  if (!visible) return
  reposition()
  window.addEventListener('resize', reposition)
  window.addEventListener('scroll', reposition, true)
  document.addEventListener('click', dismissAtPoint, true)
  onCleanup(() => {
    document.removeEventListener('click', dismissAtPoint, true)
    window.removeEventListener('resize', reposition)
    window.removeEventListener('scroll', reposition, true)
  })
}, { flush: 'post' })
onBeforeUnmount(() => { resetPet(); visit?.abort() })
</script>

<template>
  <div class="rail-tip">
    <button ref="feedback" class="rail-item rail-feedback" type="button" aria-label="问题反馈与支持作者" title="问题反馈与支持作者"
      aria-haspopup="dialog" :aria-expanded="dialogOpen" @keydown.space.stop @keydown.enter.stop @click="open">
      <Mail aria-hidden="true" /><span>反馈</span><i v-if="showNew" class="feedback-new" aria-hidden="true" />
    </button>
    <button v-if="currentPet" ref="trigger" type="button" class="rail-item rail-tip-button" :data-kitten-expression="kittenExpression"
      :aria-label="`摸摸${PETS[currentPet].name}`" :title="`摸摸${PETS[currentPet].name}`"
      :class="{ petting: pressed }" aria-description="单击和它打招呼，按住来回移动可以摸摸它"
      @pointerdown="!blocked && press($event)" @pointermove="move" @pointerup="release"
      @pointercancel="lost" @lostpointercapture="lost" @contextmenu.prevent
      @pointerenter="approach" @pointerleave="near = false" @focus="trigger?.matches(':focus-visible') && approach()" @blur="resetPet"
      @keydown.space.stop @keydown.enter.stop @click="pat">
      <KittenFace :key="currentPet" :pet="currentPet" :gaze="appKittenGaze" :patted="patted" :lean="lean"
        :play-token="kittenPlayToken" :stage="kittenStage" :expression="kittenExpression" :presented="presented"
        :motion-enabled="kittenMotionEnabled" :panel-open="blocked" :session-key="sessionKey" />
    </button>

    <Teleport to="body">
      <div v-if="visibleBubble" ref="bubble" class="tip-bubble" :data-pet="currentPet" :data-kind="visibleBubble.kind" role="status">{{ visibleBubble.text }}</div>
      <div v-if="dialogOpen" class="tip-overlay" role="dialog" aria-modal="true" aria-label="训练器反馈与赞助" tabindex="-1"
        @click.self="close"
        @keydown.esc.stop.prevent="close" @keydown.tab.stop="trapTab" @keydown.stop>
        <section class="tip-dialog">
          <button ref="closeButton" type="button" class="tip-close" aria-label="关闭" @click="close">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="m4 4 8 8m0-8-8 8" /></svg>
          </button>
          <div class="tip-tabs" role="tablist" aria-label="反馈与赞助" @keydown="moveTab">
            <button v-for="tab in tabs" :id="`tip-tab-${tab.key}`" :key="tab.key" type="button" role="tab"
              :aria-selected="activeTab === tab.key" :aria-controls="`tip-pane-${tab.key}`" :tabindex="activeTab === tab.key ? 0 : -1"
              @click="activeTab = tab.key">{{ tab.label }}<span v-if="tab.key === 'sponsor'" class="sponsor-spark" aria-hidden="true" /></button>
          </div>
          <div v-show="activeTab === 'feedback'" id="tip-pane-feedback" role="tabpanel" aria-labelledby="tip-tab-feedback">
            <FeedbackReport v-slot="{ unavailable }" @email="prefillEmail">
              <p class="tip-notice"><template v-if="unavailable">在线反馈暂未启用。</template>内容只保存在本机。复制后，请粘贴到邮件中发送。<br /><a href="mailto:starkdu@foxmail.com">starkdu@foxmail.com</a></p>
              <form class="tip-form" novalidate @submit.prevent="sendFeedback">
                <div class="tip-field"><div><label for="tip-symptom">现象</label> <small>必填</small></div>
                  <textarea id="tip-symptom" v-model="fields.symptom" required rows="2"></textarea></div>
                <div class="tip-field"><div><label for="tip-steps">复现步骤</label> <small>必填</small></div>
                  <textarea id="tip-steps" v-model="fields.steps" required rows="2"></textarea></div>
                <div class="tip-field"><div><label for="tip-expected">期望结果</label> <small>选填</small></div>
                  <textarea id="tip-expected" v-model="fields.expected" rows="1"></textarea></div>
                <div class="tip-field-pair">
                  <div class="tip-field"><label for="tip-version">版本</label><input id="tip-version" readonly :value="versionPending ? '读取中…' : version" /></div>
                  <div class="tip-field"><div><label for="tip-contact">联系方式</label> <small>选填</small></div><input id="tip-contact" v-model="fields.contact" /></div>
                </div>
                <div class="tip-form-foot">
                  <span v-if="draftCount !== null">本机已有 {{ draftCount }} 条草稿</span><span v-else>无法读取本机草稿。</span>
                  <button class="tip-send primary-action" type="submit" :disabled="copying || versionPending">保存并复制</button>
                </div>
                <p class="tip-feedback-status" role="status">{{ feedbackStatus }}</p>
                <div v-if="manualCopy" class="tip-field"><label for="tip-manual-copy">手动复制内容</label><textarea id="tip-manual-copy" readonly rows="4" :value="manualCopy"></textarea></div>
              </form>
            </FeedbackReport>
          </div>
          <div v-show="activeTab === 'sponsor'" id="tip-pane-sponsor" role="tabpanel" aria-labelledby="tip-tab-sponsor">
            <header class="tip-postcard">
              <svg class="tip-mug" viewBox="0 0 126 96" aria-hidden="true" focusable="false">
                <ellipse cx="61" cy="83" rx="47" ry="6" fill="#be753b" opacity=".23" />
                <g stroke-linejoin="round" stroke-linecap="round" stroke="#432d28" stroke-width="3.6" fill="#fffaf0">
                  <path d="M83 36C117 24 114 69 82 62L83 54C103 58 105 37 84 45Z" />
                  <path d="M22 33Q21 82 55 82Q88 83 89 33Z" />
                  <ellipse cx="55.5" cy="33" rx="33.5" ry="8.5" fill="#b97145" />
                  <path d="M53 68C33 58 46 46 53 54C62 44 74 57 53 68Z" fill="#fd926d" stroke-width="2.7" />
                  <path d="M48 24C55 17 41 15 49 6M62 20C68 15 57 13 65 6" stroke-width="2.7" fill="none" />
                </g>
                <path fill="#efac39" d="M15 7Q16 17 25 17Q15 18 15 28Q14 18 5 17Q14 16 15 7M102 4Q103 16 115 16Q103 17 102 29Q101 17 90 16Q101 15 102 4" />
              </svg>
              <h2>赞助与打赏</h2>
              <p class="tip-description">训练器的所有功能都免费开放，赞助完全自愿，不影响任何功能。</p>
            </header>
            <div class="tip-qr-grid">
              <figure class="tip-qr-card"><img :src="wechatQr" alt="微信收款码" width="200" height="200" /><figcaption>微信</figcaption></figure>
              <figure class="tip-qr-card"><img :src="alipayQr" alt="支付宝收款码" width="200" height="200" /><figcaption>支付宝</figcaption></figure>
            </div>
            <p class="tip-contact-note">联系邮箱：<a href="mailto:starkdu@foxmail.com">starkdu@foxmail.com</a></p>
          </div>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.feedback-new { position: absolute; top: 3px; right: 5px; width: 7px; height: 7px; border-radius: 50%; background: #f54f53; box-shadow: 0 0 0 1.5px var(--surface-card); }
.sponsor-spark { display: inline-block; margin-left: 4px; line-height: 1; pointer-events: none; }
.sponsor-spark::before { content: '✨'; }
@media (prefers-reduced-motion: no-preference) {
  .tip-tabs button[aria-selected="false"] .sponsor-spark { animation: sponsor-hop 3600ms ease-in-out 180ms infinite; }
}
@keyframes sponsor-hop {
  0%, 24%, 100% { transform: translateY(0); }
  7% { transform: translateY(-5px) rotate(12deg) scale(1.24); filter: brightness(1.35); }
  13% { transform: translateY(1px); }
  18% { transform: translateY(-2px) rotate(-6deg); }
}
.tip-tabs { display: flex; gap: 4px; margin: 0 32px 16px 0; border-bottom: 1px solid var(--surface-border); }
.tip-tabs button { padding: 7px 10px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--text-secondary); }
.tip-tabs button[aria-selected="true"] { border-bottom-color: var(--color-accent); color: var(--text-primary); font-weight: 650; }
.tip-tabs button:focus-visible, .tip-form :is(input, textarea, button):focus-visible { outline: var(--focus-ring-width) solid var(--focus-ring-color); outline-offset: 2px; }
.tip-notice { margin: 0 0 16px; padding: 9px 11px; border-inline-start: 3px solid var(--color-accent); border-radius: var(--radius-sm); background: var(--surface-selected); color: var(--text-primary); font-size: var(--font-size-sm); line-height: 1.6; }
.tip-notice a { color: inherit; text-underline-offset: 3px; }
.tip-form, .tip-field { display: grid; gap: 12px; }
.tip-field { min-width: 0; gap: 4px; }
.tip-field label { color: var(--text-primary); font-size: var(--font-size-md); font-weight: 600; }
.tip-field small { margin-inline-start: 3px; color: var(--text-secondary); font-size: var(--font-size-xs); font-weight: 400; }
.tip-field :is(input, textarea) { width: 100%; min-width: 0; padding: 6px 9px; border: 1px solid var(--surface-border); border-radius: var(--radius-md); background: var(--control-background); color: var(--text-primary); font: inherit; line-height: 1.45; }
.tip-field textarea { resize: vertical; }
.tip-field input:read-only { color: var(--text-secondary); }
.tip-field-pair { display: grid; grid-template-columns: 1fr 2fr; gap: 12px; }
.tip-form-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 10px; border-top: 1px solid var(--surface-border); color: var(--text-secondary); font-size: var(--font-size-xs); line-height: 1.5; overflow-wrap: anywhere; }
.tip-send { flex: none; width: auto; min-width: 62px; height: 30px; margin: 0; }
.tip-feedback-status { margin: 0; color: var(--text-primary); line-height: 1.6; }
.tip-feedback-status:empty { margin-top: -12px; }
.tip-postcard { position: relative; margin-bottom: 14px; padding: 16px 114px 16px 16px; border-radius: 14px; color: #412a24; background: linear-gradient(110deg, #fff1d6, #ffdbb8); }
.tip-postcard .tip-description { margin: 5px 0 0; color: #674638; text-wrap: pretty; }
.tip-mug { position: absolute; top: 50%; right: 5px; width: 110px; transform: translateY(-50%) rotate(-6deg); pointer-events: none; }
@media (max-width: 430px) {
  .tip-postcard { padding: 12px 84px 12px 12px; }
  .tip-mug { width: 80px; }
}
.tip-contact-note { margin: 5px 0 0; color: var(--text-secondary); font-size: var(--font-size-sm); }
.tip-contact-note a { color: var(--color-accent-text); text-decoration: underline; text-underline-offset: 2px; }
.tip-contact-note a:focus-visible { outline: var(--focus-ring-width) solid var(--focus-ring-color); outline-offset: 2px; }
</style>
