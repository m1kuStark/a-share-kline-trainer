<script setup lang="ts">
import { statisticsNumber as number, type TwoPointMeasurement } from '../chartStatistics'
defineProps<{ model: TwoPointMeasurement; period: string; panel: { x: number; y: number }; maxHeight: number }>()
const emit = defineEmits<{ close: [] }>()
const color = (value: number | null) => {
  const rounded = value === null || !Number.isFinite(value) ? 0 : Number(value.toFixed(2))
  return rounded === 0 ? 'flat' : rounded > 0 ? 'up' : 'down'
}
</script>

<template>
  <div class="range-measure-panel" role="dialog" aria-label="区间统计" tabindex="-1" @keydown.stop :style="{ left: `${panel.x}px`, top: `${panel.y}px`, maxHeight: `${maxHeight}px` }">
      <header>
        <strong>区间统计 · {{ period }}</strong>
        <button aria-label="关闭区间统计" @click="emit('close')">关闭</button>
      </header>
      <p class="range-measure-dates range-stat-dates">{{ model.startDate }} → {{ model.endDate }} · {{ model.count }} 根 K 线（含首尾）</p>
      <dl>
        <div><dt>起点收盘价</dt><dd>{{ number(model.startClose) }}</dd></div>
        <div><dt>终点收盘价</dt><dd>{{ number(model.range.close) }}</dd></div>
        <div><dt>涨跌幅</dt><dd :class="color(model.changePct)">{{ number(model.changePct, '%', true) }}</dd></div>
        <div><dt>价差</dt><dd :class="color(model.change)">{{ number(model.change, '', true) }}</dd></div>
        <div><dt>K线数量</dt><dd>{{ model.count }} 根</dd></div>

        <div><dt>区间涨跌幅</dt><dd :class="color(model.range.changePct)">{{ number(model.range.changePct, '%', true) }}</dd></div>
        <div><dt>区间涨跌额</dt><dd :class="color(model.range.change)">{{ number(model.range.change, '', true) }}</dd></div>
        <div><dt>区间振幅</dt><dd>{{ number(model.range.amplitudePct, '%') }}</dd></div>
        <div><dt>起始开盘价</dt><dd>{{ number(model.range.open) }}</dd></div>
        <div><dt>区间最高价</dt><dd>{{ number(model.range.high) }}<small>{{ model.range.highDate }}</small></dd></div>
        <div><dt>区间最低价</dt><dd>{{ number(model.range.low) }}<small>{{ model.range.lowDate }}</small></dd></div>
        <div><dt>最高价相对基准</dt><dd :class="color(model.range.highPct)">{{ number(model.range.highPct, '%', true) }}</dd></div>
        <div><dt>最低价相对基准</dt><dd :class="color(model.range.lowPct)">{{ number(model.range.lowPct, '%', true) }}</dd></div>
        <div><dt>总成交量（手）</dt><dd>{{ number(model.range.volume === null ? null : model.range.volume / 100) }}</dd></div>
        <div><dt>平均每根成交量（手）</dt><dd>{{ number(model.range.volume === null ? null : model.range.volume / model.range.count / 100) }}</dd></div>
        <div><dt>总成交额（万元）</dt><dd>{{ number(model.range.amount === null ? null : model.range.amount / 10000) }}</dd></div>
        <div><dt>平均每根成交额（万元）</dt><dd>{{ number(model.range.amount === null ? null : model.range.amount / model.range.count / 10000) }}</dd></div>
        <div><dt>上涨 / 下跌 / 平盘</dt><dd><span class="up">{{ model.range.up }}</span> / <span class="down">{{ model.range.down }}</span> / {{ model.range.flat }} 根</dd></div>
        <div v-if="model.range.unclassified"><dt>缺前收未分类</dt><dd>{{ model.range.unclassified }} 根</dd></div>
        <div><dt>累计换手率</dt><dd>--<small>缺少历史流通股本</small></dd></div>
      </dl>
      <p class="range-measure-note">价差、涨跌幅按两端收盘价计算。区间基准：{{ model.range.baseKind === 'previousClose' ? '首根前收' : '首根开盘' }} {{ number(model.range.base) }}。拖动左右边界调整，Esc 关闭。</p>
    </div>
</template>

<style scoped>
.range-measure-panel { display:flex; flex-direction:column; overflow:auto; position: absolute; width: 300px; max-width: calc(100% - 8px); box-sizing: border-box; padding: 8px 10px; border: 1px solid #54b8cc; border-radius: 6px; color: var(--text-primary, #25364b); background: var(--surface-background, #fff); box-shadow: 0 6px 18px #0004; font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; pointer-events: auto; }
header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
header strong { font-size: 11px; }
header button { padding: 2px 8px; font-size: 11px; color: inherit; background: var(--control-background, #f5f7fa); border: 1px solid var(--surface-border, #dfe5eb); border-radius: 4px; cursor: pointer; }
header button:focus-visible { outline: 2px solid #54b8cc; }
.range-measure-dates, .range-measure-note { margin: 3px 0; color: var(--text-secondary, #64748b); font-size: 10px; line-height: 15px; }
dl { min-height:0; margin: 3px 0; max-height: 232px; overflow: auto; }
dl > div { display: flex; justify-content: space-between; gap: 8px; }
dt { color: var(--text-secondary, #64748b); }
dd { margin: 0; white-space: nowrap; text-align: right; }
dd small { display: block; color: var(--text-secondary, #64748b); font-size: 9px; }
.up { color: var(--color-up-chart, #ef4444); } .down { color: var(--color-down-chart, #16a34a); } .flat { color: var(--text-secondary, #64748b); }
</style>
