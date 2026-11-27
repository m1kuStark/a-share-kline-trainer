<script setup lang="ts">
import { ref } from 'vue'
import RangeStatisticsDialog from './RangeStatisticsDialog.vue'
import type { TwoPointMeasurement } from '../chartStatistics'

const props = defineProps<{
  box: { left: number; top: number; width: number; height: number }
  panel: { x: number; y: number }
  model: TwoPointMeasurement
  period: string
}>()
const emit = defineEmits<{
  close: []
  edgeMove: [payload: { edge: 'start' | 'end'; clientX: number }]
}>()
const dragging = ref<'start' | 'end' | null>(null)
function begin(edge: 'start' | 'end', event: PointerEvent): void {
  dragging.value = edge
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  event.preventDefault()
  event.stopPropagation()
}
function move(edge: 'start' | 'end', event: PointerEvent): void {
  if (dragging.value !== edge) return
  emit('edgeMove', { edge, clientX: event.clientX })
  event.preventDefault()
  event.stopPropagation()
}
function end(event: PointerEvent): void {
  dragging.value = null
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <div class="range-measure-layer" aria-hidden="false">
    <div class="range-measure-box" :style="{ left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` }" />
    <div class="range-measure-handle is-start" role="separator" aria-label="起始 K 线边界" data-edge="start"
      :style="{ left: `${box.left - 4}px`, top: `${box.top}px`, height: `${box.height}px` }"
      @pointerdown="begin('start', $event)" @pointermove="move('start', $event)" @pointerup="end" @pointercancel="end" />
    <div class="range-measure-handle is-end" role="separator" aria-label="结束 K 线边界" data-edge="end"
      :style="{ left: `${box.left + box.width - 4}px`, top: `${box.top}px`, height: `${box.height}px` }"
      @pointerdown="begin('end', $event)" @pointermove="move('end', $event)" @pointerup="end" @pointercancel="end" />
    <RangeStatisticsDialog :model="model" :period="period" :panel="panel" :max-height="Math.max(0, box.top + box.height - panel.y - 4)" @close="emit('close')" />
  </div>
</template>

<style scoped>
.range-measure-layer { position: absolute; inset: 0; z-index: 7; pointer-events: none; }
.range-measure-box { position: absolute; border: 1px dashed #54b8cc; background: color-mix(in srgb, #54b8cc 10%, transparent); box-sizing: border-box; pointer-events: none; }
.range-measure-handle { position: absolute; width: 9px; cursor: ew-resize; pointer-events: auto; touch-action: none; }
.range-measure-handle::before { content: ''; position: absolute; left: 3px; top: 0; bottom: 0; width: 3px; border-radius: 2px; background: #54b8cc; }
.range-measure-handle:focus-visible { outline: 2px solid #54b8cc; }
</style>
