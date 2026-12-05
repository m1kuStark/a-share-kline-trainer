<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Timeframe, TradeView } from './api'
import { groupTradeMarkers, tradePeriodTimestamp, type TradeMarkerCluster } from './tradeMarkerLayout'
import {
  disclosedTradeGroup,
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
const panel = ref<DetailsPanelState | null>(null)
const panelStyle = ref<Record<string, string>>({})

function dispatch(event: DetailsEvent): void {
  panel.value = reduceDetails(panel.value, event)
}

const panelGroup = computed(() => {
  const state = panel.value
  if (!state) return null
  const visible = markers.value.find(marker => marker.trades.some(item => item.seq === state.selectedSeq))
  return visible ?? (state.pinned ? disclosedTradeGroup(props.trades, props.timeframe, state.selectedSeq) : null)
})
const panelSelected = computed(() => panelGroup.value?.trades.find(item => item.seq === panel.value?.selectedSeq) ?? null)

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
const displayRows = computed(() => panelGroup.value?.trades.map(displayTrade) ?? [])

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
  dispatch({ type: 'preview', marker })
}

function onMarkerBlur(event: FocusEvent): void {
  presence.focusMarker = false
  const next = event.relatedTarget as HTMLElement | null
  if (!next?.closest('.trade-marker-details')) scheduleHoverClose()
}

function activate(marker: TradeMarkerCluster, seq?: number): void {
  cancelHoverClose()
  dispatch({ type: 'activate', marker, seq })
}

function focusDetails() {
  void nextTick(() => document.querySelector<HTMLElement>('.trade-marker-details .details-pin')?.focus({preventScroll:true}))
}
watch(() => [panel.value?.selectedSeq, panel.value?.markerKey], () => emit('locate', null))
watch(() => props.visible, () => closePanel(false))
watch(() => props.trainingId, () => closePanel(false))
function onSelect(seq: number): void {
  if (panelGroup.value) dispatch({ type: 'select', marker: panelGroup.value, seq })
}

function releasePin(type: 'unpin' | 'note-saved'): void {
  dispatch({ type })
  // Without a drawable badge an unpinned panel has no anchor. Clear its selection, too.
  if (!panelGroup.value) closePanel(false)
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
    const el = badgeEls.get(key)
    if (el && document.activeElement !== el) {
      ignoreNextMarkerFocus = true
      el.focus()
    }
  }
}

// 布局重算（周期切换/平移缩放/成交变化）后重锚定：选中成交消失立即清选择和固定
watch([markers, () => props.trades, () => props.timeframe], () => {
  dispatch({ type: 'sync', markers: markers.value, trades: props.trades, timeframe: props.timeframe })
})

const badgeEls = new Map<string, HTMLElement>()

function setBadgeEl(key: string, el: unknown): void {
  if (el instanceof HTMLElement) badgeEls.set(key, el)
  else badgeEls.delete(key)
}

function updatePanelPosition(): void {
  const state = panel.value
  if (!state) return
  const el = badgeEls.get(state.markerKey)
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
    >{{ markerLabel(marker) }}</button>
  </div>
  <TradeMarkerDetails
    v-if="panel && panelSelected"
    :trades="displayRows"
    :selected="displayTrade(panelSelected)"
    :pinned="panel.pinned"
    :position="panelStyle"
    :training-id="props.trainingId"
    :read-only="props.readOnly"
    :can-locate="props.hasBar(tradePeriodTimestamp(panelSelected.date, timeframe))"
    @locate="emit('locate', panelSelected)"
    @select="onSelect"
    @toggle-pin="panel.pinned ? releasePin('unpin') : dispatch({ type: 'pin' })"
    @pin="dispatch({ type: 'pin' })"
    @save-note="releasePin('note-saved')"
    @close="closePanel(true)"
    @pointer-enter="onPanelPointerEnter"
    @pointer-leave="onPanelPointerLeave"
    @focus-in="onPanelFocusIn"
    @focus-out="onPanelFocusOut"
  />
</template>

<style scoped>
.trade-marker-layer { position:absolute; z-index:3; inset:0 auto 0 0; overflow:hidden; pointer-events:none; }
.trade-marker-badge { --chip:#a8492a; position:absolute; transform:translateX(-50%); pointer-events:auto;
  display:flex; align-items:center; justify-content:center; box-sizing:border-box; height:20px; padding:0;
  border:0; border-radius:5px; background:var(--chip); color:#fff; font:700 12px/1 system-ui;
  box-shadow:0 1px 3px rgba(0,0,0,.35); cursor:pointer; white-space:nowrap; }
.trade-marker-badge[data-side="sell"] { --chip:#3568b8; }
/* 细虚线把徽标与影线外端连起来：买入在下方（线朝上），卖出在上方（线朝下）。 */
.trade-marker-badge::before { content:''; position:absolute; left:50%; width:0; height:7px;
  border-left:1px dashed rgba(226,232,240,.55); transform:translateX(-.5px); }
.trade-marker-badge[data-side="buy"]::before { bottom:100%; }
.trade-marker-badge[data-side="sell"]::before { top:100%; }
.trade-marker-badge:hover, .trade-marker-badge:focus-visible, .trade-marker-badge[aria-expanded="true"] {
  outline:2px solid #f8fafc; outline-offset:1px; }
.trade-marker-badge:focus-visible { outline-style:solid; }
</style>
