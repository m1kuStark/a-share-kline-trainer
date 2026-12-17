<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import {
  RECONNECT_INTERVAL_MS, RECONNECT_MAX_ATTEMPTS,
  detectUpdateChannel, globalUpdateStateText, isBusyUpdatePhase, isGlobalUpdateState, updateProgressPercent,
  type DesktopUpdateEvent, type DesktopUpdatesApi,
} from '../updateFlow'

const props = defineProps<{ settingsOpen: boolean }>()
const emit = defineEmits<{ 'open-settings': [] }>()

const phase = ref('')
const percent = ref<number | null>(null)
const message = ref('')
const dismissed = ref(false)
const desktopUpdatesApi = (window as unknown as { desktopUpdates?: DesktopUpdatesApi }).desktopUpdates
const channel = detectUpdateChannel(desktopUpdatesApi)

let unsubscribeDesktopEvents: (() => void) | undefined
let pollTimer: number | undefined
let clearTimer: number | undefined
let requestInFlight = false
let pollRequested = false
let disposed = false
let failedStatusChecks = 0

function clearPollTimer(): void {
  if (pollTimer !== undefined) window.clearTimeout(pollTimer)
  pollTimer = undefined
}

function clearPresentation(): void {
  clearPollTimer()
  if (clearTimer !== undefined) window.clearTimeout(clearTimer)
  clearTimer = undefined
  phase.value = ''
  percent.value = null
  message.value = ''
  dismissed.value = false
}

function schedulePoll(delay: number): void {
  clearPollTimer()
  pollTimer = window.setTimeout(() => {
    pollTimer = undefined
    void pollStatus()
  }, delay)
}

/**
 * 状态查询失败的重试：有更新在途（忙态）时按既有重连节奏重试，覆盖换装重启窗口；
 * 没有在途更新（页面加载时服务不可达、或训练器已退出后页面仍开着）只重试有限次，
 * 不再每秒无限请求。次数沿用 updateFlow 的 RECONNECT_MAX_ATTEMPTS。
 */
function retryStatus(): void {
  failedStatusChecks += 1
  if (!isBusyUpdatePhase(phase.value) && failedStatusChecks > RECONNECT_MAX_ATTEMPTS) return
  schedulePoll(RECONNECT_INTERVAL_MS)
}

function scheduleAutoClear(): void {
  clearPollTimer()
  if (clearTimer !== undefined) window.clearTimeout(clearTimer)
  clearTimer = window.setTimeout(() => {
    clearTimer = undefined
    clearPresentation()
  }, 10_000)
}

async function pollStatus(): Promise<void> {
  if (channel !== 'http' || disposed) return
  clearPollTimer()
  if (requestInFlight) {
    pollRequested = true
    return
  }
  requestInFlight = true
  try {
    const response = await fetch('/api/update/status')
    if (!response.ok) {
      retryStatus()
      return
    }
    failedStatusChecks = 0
    const view = await response.json() as { state?: unknown, progress?: number | null, error?: string | null }
    if (typeof view.state !== 'string') {
      clearPresentation()
      return
    }
    if (isBusyUpdatePhase(view.state)) {
      if (phase.value === '' || phase.value === 'completed' || phase.value === 'failed') dismissed.value = false
      if (clearTimer !== undefined) window.clearTimeout(clearTimer)
      clearTimer = undefined
      phase.value = view.state
      percent.value = view.state === 'downloading'
        ? updateProgressPercent(typeof view.progress === 'number' ? view.progress : null)
        : null
      message.value = ''
      schedulePoll(1_000)
      return
    }
    if (view.state === 'completed') {
      phase.value = 'completed'
      percent.value = 100
      message.value = ''
      scheduleAutoClear()
      return
    }
    if (view.state === 'failed') {
      if (clearTimer !== undefined) window.clearTimeout(clearTimer)
      clearTimer = undefined
      phase.value = 'failed'
      percent.value = null
      message.value = view.error ?? '未知原因'
      return
    }
    clearPresentation()
  } catch {
    // 本地服务切换或暂时不可达时静默重试，不把请求错误写入控制台。
    retryStatus()
  } finally {
    requestInFlight = false
    if (pollRequested && !disposed) {
      pollRequested = false
      clearPollTimer()
      void pollStatus()
    }
  }
}

function requestPollNow(): void {
  if (channel !== 'http' || disposed) return
  if (requestInFlight) {
    pollRequested = true
    return
  }
  clearPollTimer()
  void pollStatus()
}

function onWindowFocus(): void {
  requestPollNow()
}

function handleDesktopEvent(event: DesktopUpdateEvent): void {
  const type = (event as unknown as { type: string }).type
  if (type === 'update-available-notice') return
  if (type === 'download-started') {
    phase.value = 'downloading'
    percent.value = 0
    message.value = ''
    dismissed.value = false
    return
  }
  if (type === 'download-progress') {
    const progressEvent = event as Extract<DesktopUpdateEvent, { type: 'download-progress' }>
    phase.value = 'downloading'
    percent.value = updateProgressPercent(progressEvent.percent / 100)
    message.value = ''
    return
  }
  if (type === 'downloaded') {
    phase.value = 'downloaded'
    percent.value = 100
    message.value = ''
    return
  }
  if (type === 'installing') {
    phase.value = 'installing'
    message.value = ''
    return
  }
  if (type === 'error') {
    const errorEvent = event as Extract<DesktopUpdateEvent, { type: 'error' }>
    phase.value = 'failed'
    message.value = errorEvent.message
  }
}

watch(() => props.settingsOpen, (open, wasOpen) => {
  if (wasOpen && !open) requestPollNow()
})

onMounted(() => {
  if (channel === 'desktop') {
    if (desktopUpdatesApi) unsubscribeDesktopEvents = desktopUpdatesApi.onUpdateEvent(handleDesktopEvent)
    return
  }
  window.addEventListener('focus', onWindowFocus)
  requestPollNow()
})

onUnmounted(() => {
  disposed = true
  clearPollTimer()
  if (clearTimer !== undefined) window.clearTimeout(clearTimer)
  window.removeEventListener('focus', onWindowFocus)
  unsubscribeDesktopEvents?.()
})
</script>

<template>
  <section
    v-if="isGlobalUpdateState(phase) && !dismissed"
    class="update-progress-strip"
    role="status"
    aria-live="polite"
    aria-label="更新进度"
  >
    <p class="update-progress-label">
      {{ globalUpdateStateText(phase) }}<span v-if="phase === 'downloading' && percent !== null"> {{ percent }}%</span>
    </p>
    <div class="update-progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="percent ?? undefined">
      <span class="update-progress-fill" :style="{ width: (percent ?? 0) + '%' }"></span>
    </div>
    <p v-if="phase === 'failed'" class="update-progress-message">{{ message }}</p>
    <div class="update-progress-actions">
      <button type="button" @click="emit('open-settings')">查看</button>
      <button type="button" @click="dismissed = true">收起</button>
    </div>
  </section>
</template>

<style scoped>
.update-progress-strip { position: fixed; right: 10px; bottom: 12px; z-index: 88; box-sizing: border-box; display: grid; gap: 8px; width: min(264px, calc(100vw - 40px)); padding: 12px; border: 1px solid var(--surface-border); border-radius: var(--radius-md); background: var(--surface-background); color: var(--text-primary); box-shadow: var(--shadow-float); font-size: var(--font-size-sm); }
.update-progress-label, .update-progress-message { margin: 0; line-height: 1.5; overflow-wrap: anywhere; }
.update-progress-message { color: var(--text-secondary); }
.update-progress-bar { height: 4px; overflow: hidden; border-radius: 2px; background: var(--surface-border); }
.update-progress-fill { display: block; height: 100%; border-radius: inherit; background: var(--color-accent); transition: width 160ms ease; }
.update-progress-actions { display: flex; justify-content: flex-end; gap: 6px; }
.update-progress-actions button { padding: 2px 8px; border: 1px solid var(--surface-border); border-radius: var(--radius-sm); background: transparent; color: var(--text-secondary); font: inherit; font-size: var(--font-size-xs); cursor: pointer; }
.update-progress-actions button:hover { color: var(--text-primary); }
:global(body.dark .update-progress-strip) { background: var(--surface-background); border-color: var(--surface-border); color: var(--text-primary); }
:global(body.dark .update-progress-message) { color: var(--text-secondary); }
:global(body.dark .update-progress-actions button) { border-color: var(--surface-border); color: var(--text-secondary); }
</style>
