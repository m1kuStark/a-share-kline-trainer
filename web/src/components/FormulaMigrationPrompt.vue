<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { migrationPrompt } from '../formulaMigrationPrompt'

const trigger = ref<HTMLButtonElement>()
const panel = ref<HTMLElement>()
const text = ref<HTMLTextAreaElement>()
const state = ref<'idle' | 'copying' | 'copied' | 'manual'>('idle')
const expanded = ref(false)

async function reveal() {
  expanded.value = true
  await nextTick()
  const field = text.value
  if (!field || !panel.value?.matches(':popover-open')) return
  field.focus()
  // Keep the target version and first instruction visible, even with the entire prompt selected.
  if (state.value === 'manual') field.setSelectionRange(0, field.value.length, 'backward')
  field.scrollTop = 0
}

async function copy() {
  if (state.value === 'copying') return
  expanded.value = false
  state.value = 'copying'
  panel.value?.showPopover()
  try {
    await navigator.clipboard.writeText(migrationPrompt)
    state.value = 'copied'
  } catch {
    state.value = 'manual'
    await reveal()
  }
}

function close() {
  panel.value?.hidePopover()
  trigger.value?.focus()
}
</script>

<template>
  <div class="migration" @keydown.stop @keydown.esc.prevent="close">
    <button ref="trigger" type="button" class="copy" title="从通达信等软件迁移指标。只复制转换规则，不含当前公式。" @click="copy">
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3">
        <rect x="5.5" y="5.5" width="8.5" height="9" rx="1.5" /><path d="M10.5 4V3A1.5 1.5 0 0 0 9 1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h1" />
      </svg>
      复制 AI 转换提示词
    </button>
    <section ref="panel" popover="auto" class="guide" aria-label="公式转换指引">
      <div class="heading">
        <strong role="status">{{ state === 'manual' ? '请手动复制提示词' : state === 'copied' ? '提示词已复制' : '正在复制提示词…' }}</strong>
        <button type="button" class="close" aria-label="关闭转换指引" @click="close">×</button>
      </div>
      <p v-if="state === 'manual'">自动复制未成功。按 Ctrl+C 复制已选内容。</p>
      <textarea v-if="expanded" ref="text" readonly aria-label="公式转换提示词" :value="migrationPrompt" spellcheck="false" />
      <ol>
        <li>粘贴到常用的聊天 AI，在末尾附上通达信等软件的原公式，再发送。</li>
        <li>把独立版粘回新建公式，点「校验」并「打开预览」。再核对日期、缺失信号和增强清单。</li>
      </ol>
      <p class="privacy">仅复制规则。私有公式只发给可信的 AI。</p>
      <button v-if="state === 'copied' && !expanded" type="button" class="view" @click="reveal">查看提示词</button>
    </section>
  </div>
</template>

<style scoped>
.migration button { color: var(--color-accent-text); background: transparent; border: 0; font-size: var(--font-size-sm); }
.copy { display: flex; align-items: center; gap: 5px; height: 26px; padding: 0 9px; border-radius: 6px; anchor-name: --migration-trigger; }
.copy:hover, .migration:has(:popover-open) .copy { background: var(--color-accent-tint); }
.guide {
  position: fixed; inset: 46px 12px auto auto; margin: 0; width: min(352px, 100vw - 32px);
  box-sizing: border-box; max-height: calc(100vh - 110px); overflow: auto; padding: 14px 16px;
  background: var(--surface-card); border: 1px solid var(--surface-border); border-radius: 10px;
  box-shadow: 0 8px 28px rgb(0 0 0 / 18%); color: var(--text-primary); font-size: 13px; line-height: 1.65;
}
@supports (top: anchor(bottom)) { .guide { position-anchor: --migration-trigger; top: calc(anchor(bottom) + 8px); } }
.heading { display: flex; align-items: center; justify-content: space-between; font-size: 14px; }
.migration .close { width: 26px; height: 26px; padding: 0; border-radius: 5px; color: var(--text-secondary); font-size: 19px; line-height: 1; }
.close:hover { background: var(--surface-hover); }
.guide ol { margin: 9px 0 12px; padding-left: 19px; }
.guide li + li { margin-top: 6px; }
.guide li::marker { color: var(--color-accent-text); font-weight: 600; }
.guide p { margin: 8px 0 0; }
.guide .privacy { border-top: 1px solid var(--hairline); padding-top: 9px; color: var(--text-secondary); font-size: 12px; }
.view { margin-top: 5px; padding: 3px 0; }
.view:hover { text-decoration: underline; }
.guide textarea {
  display: block; width: 100%; height: 130px; box-sizing: border-box; padding: 8px; margin-top: 10px;
  border: 1px solid var(--surface-border); border-radius: 6px; resize: vertical;
  color: var(--text-primary); background: var(--surface-canvas); font: 12px/1.6 Consolas, monospace;
}
</style>
