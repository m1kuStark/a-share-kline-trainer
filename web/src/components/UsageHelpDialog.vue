<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const previousFocus = document.activeElement as HTMLElement | null
onMounted(() => { dialog.value?.showModal() })
onUnmounted(() => { dialog.value?.close(); previousFocus?.focus() })
</script>

<template>
  <dialog ref="dialog" class="usage-help-dialog" role="dialog" aria-modal="true" aria-labelledby="usage-help-title" @cancel.prevent="emit('close')" @click.self="emit('close')" @keydown.stop>
    <header>
      <h2 id="usage-help-title">使用说明</h2>
      <button type="button" class="ghost-button" aria-label="关闭使用说明" @click="emit('close')">关闭</button>
    </header>
    <h3>一次训练的完整流程</h3>
    <ol>
      <li>输入股票代码或名称选择股票，设置训练周期或自定义起止日及初始资金，创建后只能看到起始日及之前的行情。</li>
      <li>按空格推进，收盘模式逐交易日推进，开盘与收盘模式逐阶段推进，开盘阶段不显示当天完整 K 线。</li>
      <li>推进一周（默认 F）走到本周最后一根日线收盘；本周已收完则走完下一个有交易的周。订单变化时暂停，Esc 停止后续步骤。</li>
      <li>按 B 买入、S 卖出，普通单按当前阶段价格成交，买入仓位按总权益计算并向下取整到 100 股，默认 T+1。</li>
      <li>在图表上画线观察，画线按训练保存，设置中的费用和 T+1 默认值只影响新训练。</li>
      <li>可以提前结算、持有到计划结束日自动结算，或放弃训练；数据不足时等待更新，已结算训练不会自动重开。</li>
    </ol>
    <p>同一时间只能有一笔进行中的训练，开新训练前先结算或放弃当前训练。</p>
    <h3>开局前准备指标</h3>
    <p>点侧栏「公式」打开公式 IDE。新建主图或副图，点「校验」，选一只股票后点「打开预览」。要在训练里显示，请在「说明与参数」勾选「在图表启用」并保存。训练中不能打开公式 IDE。</p>
    <p>「复制 AI 转换提示词」只复制规则，不会上传公式。把改写结果粘回来后，请核对数值和信号日期。改均线请用「均线设置」里的「保存均线设置」。</p>
    <h3>重看引导和反馈问题</h3>
    <p>在「设置 → 关于与更新」点「新手引导」，可切换「开始训练」和「公式 IDE」两章。打开侧栏「反馈」。若显示「提交反馈」，按提示提交后记下编号。「保存并复制」只在本机保存草稿并复制内容，请粘贴到邮件里发送。</p>
    <h3>快捷键与图表操作</h3>
    <ul>
      <li>空格推进，B / S 买卖，↑ / ↓ 缩放 K 线，← / → 移动十字光标。</li>
      <li>Shift+← / Shift+→ 平移视图，Home 恢复默认视图，[ / ] 切换日、周、月周期。</li>
      <li>Delete 删除选中画线，Esc 退出画线模式或多选，Ctrl+Z 撤销，Ctrl+Shift+Z 或 Ctrl+Y 重做。</li>
      <li>点「隐藏主图」只看副图；点「恢复主图」找回主图和标记。点击 B/S 写交易笔记，点三点气泡直接读笔记。</li>
      <li>训练结算后到「收藏」，拖动记录或点书签归类。「历史明细」保留成绩单、录像和删除操作。</li>
      <li>主图空白处向右框选放大、向左框选缩小，滚轮平移历史，Ctrl+滚轮缩放，拖动底部时间轴左右平移。</li>
      <li>价格轴滚轮缩放纵轴，VOL / MACD 区域双击可最大化；K 线红涨绿跌，阳线空心、阴线实心。</li>
    </ul>
    <p>输入文字、编辑弹层打开或正在画线时，交易快捷键会被隔离。</p>
    <footer><button type="button" class="primary-action" @click="emit('close')">知道了</button></footer>
  </dialog>
</template>

<style scoped>
.usage-help-dialog { width: min(620px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); margin: auto; padding: 20px; overflow-y: auto; color: var(--text-primary); background: var(--surface-background); border: 1px solid var(--surface-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-float-strong); font-size: var(--font-size-sm); }
.usage-help-dialog::backdrop { background: rgba(15, 23, 42, .45); }
header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
h2 { margin: 0; font-size: var(--font-size-xl); }
h3 { margin: 18px 0 8px; font-size: var(--font-size-lg); }
ol, ul { display: grid; gap: 8px; margin: 0; padding-left: 22px; line-height: 1.7; }
p { color: var(--text-secondary); line-height: 1.6; }
li { overflow-wrap: anywhere; }
footer { display: flex; justify-content: flex-end; margin-top: 16px; }
footer .primary-action { width: auto; padding: 0 16px; margin: 0; }
</style>
