<script setup lang="ts">
import { computed, ref } from 'vue'
import type { OrderView, TrainingSnapshot } from '../api'
import { recordedReason } from '../recording/dailyReplay'

const props = defineProps<{
  snapshot: TrainingSnapshot | null
  trainingInStep: boolean
  orders: readonly OrderView[] | null
}>()
const tradeSeq = ref<number | null>(null), orderId = ref<number | null>(null)
const trades = computed(() => props.snapshot?.trades ?? [])
const trade = computed(() => trades.value.find(row => row.seq === tradeSeq.value) ?? trades.value[0])
const order = computed(() => props.orders?.find(row => row.id === orderId.value) ?? props.orders?.[0])
const masked = computed(() => props.snapshot?.training.blind || props.snapshot?.training.random?.hideTime)
function phase(p: unknown) { return p === 'open' ? '开盘' : p === 'close' ? '收盘' : '阶段未记录' }
function execution(t: unknown) { return t === 'market' ? '市价成交' : t === 'conditional' ? '条件单成交' : '类型未记录' }
const statuses: Record<OrderView['status'], string> = { pending: '待触发', cancelled: '已撤单', filled: '已成交', expired: '已过期', rejected: '已拒绝' }
</script>

<template>
  <section class="replay-facts" aria-label="录像事实">
    <h3>录像事实 <small>只读</small></h3>
    <p v-if="snapshot && !trainingInStep" class="hint">本步无训练快照，以下为此前检查点。</p>
    <div class="facts-group">
      <div class="facts-head"><strong>已见成交</strong>
        <select v-if="trade" aria-label="查看成交" :value="trade.seq" @change="tradeSeq = Number(($event.target as HTMLSelectElement).value)">
          <option v-for="row in trades" :key="row.seq" :value="row.seq">#{{ row.seq }} · {{ row.side === 'buy' ? '买入' : '卖出' }} {{ row.shares }}股</option>
        </select>
      </div>
      <template v-if="trade">
        <p class="terms">{{ phase(trade.tradePhase) }} · {{ execution(trade.executionType) }}<template v-if="typeof trade.orderId === 'number' && Number.isSafeInteger(trade.orderId) && trade.orderId > 0"> · 订单 #{{ trade.orderId }}</template></p>
        <p class="reason">成交理由：{{ recordedReason(trade.reason) ?? '未记录' }}</p>
      </template>
      <p v-else class="hint">{{ snapshot ? '已记录：0 笔成交' : '成交未记录' }}</p>
    </div>
    <div class="facts-group">
      <div class="facts-head"><strong>原订单</strong>
        <select v-if="order" aria-label="查看订单" :value="order.id" @change="orderId = Number(($event.target as HTMLSelectElement).value)">
          <option v-for="row in orders" :key="row.id" :value="row.id">#{{ row.id }} · {{ statuses[row.status] }}</option>
        </select>
      </div>
      <template v-if="order">
        <p class="terms">{{ statuses[order.status] }} · {{ order.side === 'buy' ? '买入' : '卖出' }}{{ order.orderType === 'limit' ? '限价' : '止损' }} · {{ order.shares }}股 @{{ order.triggerPrice }}</p>
        <p class="reason">提交理由：{{ recordedReason(order.reason) ?? '未记录' }}</p>
        <p class="reason">系统原因：{{ order.statusReason?.trim() ? order.statusReason : '未记录' }}</p>
        <details><summary>订单时间与触发条件</summary>
          <p>创建：{{ masked ? '' : order.createdDate }} {{ phase(order.createdPhase) }}</p>
          <p>触发方向：{{ order.triggerDirection === 'up' ? '上触' : order.triggerDirection === 'down' ? '下触' : '未记录' }}</p>
          <p v-if="!masked">有效期至：{{ order.expiresDate ?? '未记录' }}</p>
          <p v-if="order.status === 'filled'">成交：{{ masked ? '' : order.filledDate }} {{ phase(order.filledPhase) }}</p>
        </details>
      </template>
      <p v-else class="hint">{{ orders === null ? '原订单未记录' : '已记录：0 笔订单' }}</p>
    </div>
  </section>
</template>

<style scoped>
.replay-facts { flex: 0 1 auto; min-height: 96px; max-height: 42%; overflow-y: auto; padding: 10px 12px; border: 1px solid var(--surface-border,#dfe5eb); background: var(--surface-background,#fff); font-size: var(--font-size-sm); }
h3 { display: flex; align-items: baseline; justify-content: space-between; margin: 0; font-size: var(--font-size-md); }
small, .hint, .terms, details { color: var(--text-muted,#617286); font-size: var(--font-size-xs); }
small { font-weight: normal; }
.facts-group { border-top: 1px solid var(--surface-border,#dfe5eb); margin-top: 7px; padding-top: 6px; }
.facts-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
select { max-width: 65%; padding: 2px 4px; border: 1px solid var(--surface-border,#c6d1de); border-radius: 3px; color: inherit; background: var(--control-background,#fff); font: inherit; }
p, details { margin: 4px 0 0; overflow-wrap: anywhere; }
.reason { white-space: pre-wrap; line-height: 1.4; }
summary { cursor: pointer; }
</style>
