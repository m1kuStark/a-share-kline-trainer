<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Timeframe, TradeView } from './api'
import { groupTradeMarkers, tradePeriodTimestamp, type TradeMarkerCluster } from './tradeMarkerLayout'
import {
  markerKeyOf,
  reduceDetails,
  type DetailsEvent,
  type DetailsPanelState,
} from './tradeMarkerDetails'
import TradeMarkerDetails from './TradeMarkerDetails.vue'

const props = defineProps<{
  trades: TradeView[]
  dateLabel: (date: string) => string
  timeframe: Timeframe
  visible: boolean
  passive: boolean
  readOnly: boolean
  project: (timestamp: number, side: TradeView['side']) => {x:number;y:number} | null
  hasBar: (timestamp:number) => boolean
  width: number
  revision: number
  trainingId?: number
}>()

const emit = defineEmits<{ locate: [trade:TradeView | null] }>()
const ledger = ref(false)
let opener: HTMLElement | null = null
const markers = computed(() => {
  void props.revision
  if (!props.visible) return []
  const groups = groupTradeMarkers(props.trades, props.timeframe, ts =>
    (props.project(ts, 'buy') ?? props.project(ts, 'sell'))?.x ?? null, props.width)
  return groups.flatMap(group => {
    const point = props.project(tradePeriodTimestamp(group.trades[0]!.date, props.timeframe), group.side)
    return point ? [{ ...group, ...point, key:markerKeyOf(group) }] : []
  })
})
const ledgerGroup = computed<TradeMarkerCluster | null>(() => props.trades.length ? {
  side: props.trades[0]!.side, x:0, width:0, count:props.trades.length, trades:props.trades,
} : null)

const panel = ref<DetailsPanelState | null>(null)
const panelStyle = ref<Record<string, string>>({})

function dispatch(event: DetailsEvent): void {
  panel.value = reduceDetails(panel.value, event)
}

const currentMarker = computed(() => ledger.value ? ledgerGroup.value : markers.value.find(marker => marker.key === panel.value?.markerKey) ?? null)
const panelTrades = computed(() => currentMarker.value?.trades ?? [])
// F3：固定面板的徽标离屏（聚合集合不含该笔）时，选中成交仍从当前 props.trades 取得——
// 只用受限当前数据渲染，绝不缓存已消失/未来成交；回放后退 trades 收缩时此处为 null，浮层立即移除
const panelSelected = computed(() =>
  panelTrades.value.find(item => item.seq === panel.value?.selectedSeq)
  ?? props.trades.find(item => item.seq === panel.value?.selectedSeq)
  ?? null,
)

function markerLabel(marker: TradeMarkerCluster): string {
  const letter = marker.side === 'buy' ? 'B' : 'S'
  return marker.count === 1 ? letter : `${letter}${marker.count > 99 ? '99+' : marker.count}`
}

// Only the label is a view value. Projection, selection and the note key still use the original date/seq.
function displayTrade(trade: TradeView): TradeView {
  if (trade.blindLabel !== undefined) return trade
  const label = props.dateLabel(trade.date)
  return label === trade.date ? trade : { ...trade, blindLabel: label }
}
const displayRows = computed(() => panelTrades.value.map(displayTrade))

function markerTitle(marker: TradeMarkerCluster): string {
  const side = marker.side === 'buy' ? '买入' : '卖出'
  return `${side} ${marker.count} 笔\n${marker.trades.map(trade => (
    `${trade.blindLabel ?? props.dateLabel(trade.date)}  ${trade.shares.toLocaleString('zh-CN')} 股  ${trade.price.toFixed(2)} 元`
  )).join('\n')}`
}

// 指针/焦点离开标记和浮层后延迟收起（跨越徽标与浮层间隙时不闪烁）；固定或点击打开的不受影响
const presence = { pointerMarker: false, pointerPanel: false, focusMarker: false, focusPanel: false }
let hoverCloseTimer: number | null = null
let ignoreNextMarkerFocus = false

function cancelHoverClose(): void {
  if (hoverCloseTimer !== null) {
    window.clearTimeout(hoverCloseTimer)
    hoverCloseTimer = null
  }
}

function scheduleHoverClose(): void {
  cancelHoverClose()
  hoverCloseTimer = window.setTimeout(() => {
    hoverCloseTimer = null
    if (!presence.pointerMarker && !presence.pointerPanel && !presence.focusMarker && !presence.focusPanel) {
      dispatch({ type: 'pointer-leave' })
    }
  }, 120)
}

function onMarkerEnter(marker: TradeMarkerCluster): void {
  presence.pointerMarker = true
  cancelHoverClose()
  if (!panel.value) ledger.value = false
  dispatch({ type: 'preview', marker })
}

function onMarkerLeave(): void {
  presence.pointerMarker = false
  scheduleHoverClose()
}

function onMarkerFocus(marker: TradeMarkerCluster): void {
  if (ignoreNextMarkerFocus) {
    ignoreNextMarkerFocus = false
    presence.focusMarker = true
    return
  }
  presence.focusMarker = true
  cancelHoverClose()
  if (!panel.value) ledger.value = false
  dispatch({ type: 'preview', marker })
}

function onMarkerBlur(event: FocusEvent): void {
  presence.focusMarker = false
  const next = event.relatedTarget as HTMLElement | null
  if (!next?.closest('.trade-marker-details')) scheduleHoverClose()
}

function activate(marker: TradeMarkerCluster, seq?: number): void {
  cancelHoverClose()
  ledger.value = false
  dispatch({ type: 'activate', marker, seq })
}

function focusDetails() {
  void nextTick(() => document.querySelector<HTMLElement>('.trade-marker-details .details-pin')?.focus({preventScroll:true}))
}
function openLedger(el: HTMLElement) {
  if (!ledgerGroup.value) return
  cancelHoverClose()
  ledger.value = true
  opener = el
  dispatch({ type:'activate', marker:ledgerGroup.value })
  focusDetails()
}
defineExpose({openLedger})
watch(() => [panel.value?.selectedSeq, panel.value?.markerKey, ledger.value], () => emit('locate', null))
watch(() => props.visible, () => { if (!ledger.value) closePanel(false) })
watch(() => props.trainingId, () => closePanel(false))
function onSelect(seq: number): void {
  if (currentMarker.value) dispatch({ type: 'select', marker: currentMarker.value, seq })
}

function closePanel(refocusBadge: boolean): void {
  const key = panel.value?.markerKey
  dispatch({ type: 'close' })
  cancelHoverClose()
  presence.pointerMarker = false
  presence.pointerPanel = false
  presence.focusMarker = false
  presence.focusPanel = false
  if (refocusBadge && key) {
    const el = ledger.value ? opener : badgeEls.get(key)
    if (el && document.activeElement !== el) {
      ignoreNextMarkerFocus = !ledger.value
      el.focus()
    }
  }
}

// 布局重算（周期切换/平移缩放/成交变化）后重锚定：选中成交消失立即清选择和固定
watch([markers, () => props.trades], () => {
  dispatch({ type: 'sync', markers: ledger.value && ledgerGroup.value ? [ledgerGroup.value] : markers.value, trades: props.trades })
})

const badgeEls = new Map<string, HTMLElement>()

function setBadgeEl(key: string, el: unknown): void {
  if (el instanceof HTMLElement) badgeEls.set(key, el)
  else badgeEls.delete(key)
}

function updatePanelPosition(): void {
  const state = panel.value
  if (!state) return
  const el = ledger.value ? opener : badgeEls.get(state.markerKey)
  // 固定面板的徽标滚出视口时保留上次位置（成交仍是当前事实）；组件卸载即整体清理
  if (!el) return
  const rect = el.getBoundingClientRect()
  const panelWidth = Math.min(288, window.innerWidth - 16)
  const left = Math.max(8, Math.min(window.innerWidth - panelWidth - 8, rect.left + rect.width / 2 - panelWidth / 2))
  const above = rect.top - 14, below = window.innerHeight - rect.bottom - 14
  panelStyle.value = above > below
    ? { left:`${left}px`, bottom:`${window.innerHeight - rect.top + 6}px`, maxHeight:`${Math.min(320,above)}px` }
    : { left:`${left}px`, top:`${rect.bottom + 6}px`, maxHeight:`${Math.min(320,below)}px` }

}

watch([panel, markers, () => props.revision], updatePanelPosition, { flush: 'post' })

function onPanelPointerEnter(): void {
  presence.pointerPanel = true
  cancelHoverClose()
}

function onPanelPointerLeave(): void {
  presence.pointerPanel = false
  scheduleHoverClose()
}

function onPanelFocusIn(): void {
  presence.focusPanel = true
  cancelHoverClose()
}

function onPanelFocusOut(event: FocusEvent): void {
  presence.focusPanel = false
  const next = event.relatedTarget as HTMLElement | null
  if (!next?.closest('.trade-marker-details')) scheduleHoverClose()
}

function onWindowPointerDown(event: PointerEvent): void {
  if (!panel.value) return
  const target = event.target as HTMLElement | null
  if (target?.closest('.trade-marker-details') || target?.closest('.trade-marker-badge')) return
  dispatch({ type: 'outside-pointerdown' })
}

function onWindowResize(): void {
  updatePanelPosition()
}

onMounted(() => {
  window.addEventListener('pointerdown', onWindowPointerDown)
  window.addEventListener('resize', onWindowResize)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onWindowPointerDown)
  window.removeEventListener('resize', onWindowResize)
  cancelHoverClose()
})
</script>

<template>
  <div
    class="trade-marker-layer"
    :style="{ width: `${width}px` }"
    :inert="passive"
    role="group"
    aria-label="成交标记"
    @keydown.esc="closePanel(true)"
  >
    <button type="button"
      v-for="marker in markers"
      :key="marker.key"
      :ref="el => setBadgeEl(marker.key, el)"
      class="trade-marker-badge"
      :data-side="marker.side"
      :data-count="marker.count"
      :style="{ left: `${marker.x}px`, top: `${marker.y}px`, width: `${marker.width}px` }"
      :aria-label="markerTitle(marker)"
      :aria-expanded="panel?.markerKey === marker.key ? 'true' : 'false'"
      @pointerenter="onMarkerEnter(marker)"
      @pointerleave="onMarkerLeave()"
      @focus="onMarkerFocus(marker)"
      @blur="onMarkerBlur($event)"
      @click="activate(marker)"
      @keydown.enter.prevent.stop="activate(marker); focusDetails()"
      @keydown.space.prevent.stop="activate(marker); focusDetails()"
    ><i aria-hidden="true"></i>{{ markerLabel(marker) }}</button>
  </div>
  <TradeMarkerDetails
    v-if="panel && panelSelected"
    :trades="displayRows"
    :selected="displayTrade(panelSelected)"
    :pinned="panel.pinned"
    :position="panelStyle"
    :training-id="props.trainingId"
    :read-only="props.readOnly" :ledger="ledger"
    :can-locate="props.hasBar(tradePeriodTimestamp(panelSelected.date, timeframe))"
    @locate="emit('locate', panelSelected)"
    @select="onSelect"
    @toggle-pin="dispatch(panel.pinned ? { type: 'unpin' } : { type: 'pin' })"
    @pin="dispatch({ type: 'pin' })"
    @save-note="dispatch({ type: 'note-saved' })"
    @close="closePanel(true)"
    @pointer-enter="onPanelPointerEnter"
    @pointer-leave="onPanelPointerLeave"
    @focus-in="onPanelFocusIn"
    @focus-out="onPanelFocusOut"
  />
</template>

<style scoped>
.trade-marker-layer { position:absolute; z-index:3; inset:0 auto 0 0; overflow:hidden; pointer-events:none; }
.trade-marker-badge { --ink:#e88918; position:absolute; transform:translateX(-50%); pointer-events:auto;
  display:flex; align-items:center; flex-direction:column; gap:1px; background:transparent; border:0;
  box-sizing:border-box; padding:0 2px; color:var(--ink); font:bold 10px/10px system-ui; cursor:pointer; white-space:nowrap;
  text-shadow:0 0 2px var(--surface-background); }
.trade-marker-badge i { border:solid transparent; border-width:0 4px 5px; border-bottom-color:var(--ink); }
.trade-marker-badge[data-side="sell"] { --ink:#24a6d9; flex-direction:column-reverse; }
.trade-marker-badge[data-side="sell"] i { transform:rotate(180deg); }
.trade-marker-badge:focus-visible { outline:2px solid currentColor; outline-offset:-2px; border-radius:2px; }
</style>
