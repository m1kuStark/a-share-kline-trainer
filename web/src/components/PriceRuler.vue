<script setup lang="ts">
import { computed } from 'vue'
import { priceDifference, type RulerPoint } from '../priceRuler'
import { statisticsNumber } from '../chartStatistics'
type PixelPoint = RulerPoint & { x: number; y: number }
const props = defineProps<{ points: PixelPoint[]; snap: boolean; plot: { left: number; top: number; width: number; height: number } }>()
const emit = defineEmits<{ close: []; toggleSnap: []; edit: [index: number, key: 'price' | 'position', value: number] }>()
const diff = computed(() => props.points.length === 2 ? priceDifference(props.points[0]!.price, props.points[1]!.price) : null)
const trend = computed(() => !diff.value || diff.value.change === 0 ? 'flat' : diff.value.change > 0 ? 'up' : 'down')
const labels = ['A', 'B']
// Dock opposite the selected points. Keep the location stable while editing a field.
const dockLeft = computed(() => !!props.points[0] && props.points[0].x > props.plot.left + props.plot.width / 2)
function edit(index: number, key: 'price' | 'position', event: Event) {
  const input = event.target as HTMLInputElement, n = input.valueAsNumber
  if (Number.isFinite(n)) emit('edit', index, key, n)
  input.value = String(props.points[index]![key]) // rejected/empty edits retain last valid value; Vue applies accepted one next tick
}
</script>
<template>
  <div class="ruler-layer" :style="{ left: `${plot.left}px`, top: `${plot.top}px`, width: `${plot.width}px`, height: `${plot.height}px` }">
    <svg aria-hidden="true" class="ruler-line"><line v-if="points.length === 2" :x1="points[0]!.x-plot.left" :y1="points[0]!.y-plot.top" :x2="points[1]!.x-plot.left" :y2="points[1]!.y-plot.top" /></svg>
    <span v-for="(point, i) in points" :key="i" class="ruler-handle" :data-ruler-point="labels[i]" aria-hidden="true"
      :style="{left: `${point.x-plot.left}px`, top: `${point.y-plot.top}px`}"><i/><span>{{ labels[i] }}</span></span>
    <section role="group" aria-label="价格尺读数" class="ruler-panel" :class="{ left: dockLeft }">
      <header><strong>价格尺</strong><label><input type="checkbox" :checked="snap" @change="emit('toggleSnap')">吸附 OHLC</label><button type="button" aria-label="关闭价格尺" @click="emit('close')">×</button></header>
      <p v-if="points.length < 2" role="status">左击主图取 {{ points.length ? 'B（终点）' : 'A（起点）' }} · Esc 取消</p>
      <template v-if="points.length"><div class="ruler-row legend"><span></span><span>位置（柱序）</span><span>真实价格</span></div>
        <div v-for="(p,i) in points" :key="i" class="ruler-row"><b>{{ labels[i] }}</b>
          <input type="number" step="0.01" :aria-label="`${labels[i]} 位置`" :value="p.position" @change="edit(i,'position',$event)" @keydown.enter="($event.target as HTMLInputElement).blur()">
          <label><input type="number" step="0.01" :aria-label="`${labels[i]} 价格`" :value="p.price" @change="edit(i,'price',$event)" @keydown.enter="($event.target as HTMLInputElement).blur()"><small v-if="p.field">{{ p.field }}</small></label>
        </div>
      </template>
      <p v-if="diff" class="ruler-result" :class="trend"><span>B − A</span> <strong>{{ statisticsNumber(diff.change, '', true) }}</strong> · {{ statisticsNumber(diff.pct, '%', true) }}</p>
    </section>
  </div>
</template>
<style scoped>
.ruler-layer,.ruler-line { position:absolute; pointer-events:none; overflow:hidden; z-index:6 }
.ruler-line { inset:0; width:100%; height:100%; z-index:auto } line { stroke:#329dad; stroke-width:1.5 }
.ruler-handle { position:absolute; width:24px; height:24px; transform:translate(-50%,-50%); background:none; border:0; padding:0; display:grid; place-items:center; touch-action:none; color:var(--text-primary); pointer-events:none }
.ruler-handle i { width:5px; height:5px; border-radius:50%; background:#329dad; outline:1px solid var(--surface-background) } .ruler-handle span { position:absolute; bottom:13px; left:17px; font:600 10px sans-serif; text-shadow:0 0 3px var(--surface-background) }
.ruler-panel { position:absolute; right:8px; top:32px; width:min(234px,calc(100% - 16px)); max-height:calc(100% - 36px); overflow:auto; box-sizing:border-box; pointer-events:auto; background:var(--surface-background,#fff); border:1px solid var(--surface-border,#8899aa); border-radius:6px; padding:8px; color:var(--text-primary); box-shadow:0 3px 12px #0003; font:12px/1.45 system-ui; font-variant-numeric:tabular-nums }
.ruler-panel.left { left:8px; right:auto } header { display:flex; align-items:center; gap:8px } header label { margin-left:auto } header button { background:none; border:0; color:inherit; cursor:pointer; font-size:16px } p { margin:6px 0 0 }.ruler-row { display:grid; grid-template-columns:12px 1fr 1fr; align-items:center; gap:6px; margin-top:4px }.legend { color:var(--text-secondary); font-size:10px }.ruler-row input { width:100%; min-width:0; box-sizing:border-box; font:inherit; color:inherit; background:var(--control-background); border:1px solid var(--surface-border); border-radius:3px; padding:2px 4px }.ruler-row label { display:flex; align-items:center; gap:2px }small { white-space:nowrap }.ruler-result { border-top:1px solid var(--surface-border); padding-top:5px }.ruler-result span { color:var(--text-secondary); margin-right:5px }
</style>
