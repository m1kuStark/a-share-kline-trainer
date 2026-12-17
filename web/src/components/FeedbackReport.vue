<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { CheckCircle2, Send } from 'lucide-vue-next'
import { forget, mailbox, restore, save, send, type Draft, type Mailbox } from '../feedbackReport'

const emit = defineEmits<{ email: [message: string] }>()
const target = ref<Mailbox | null>(null), draft = ref<Draft | null>(null)
const loading = ref(true), pending = ref(false), email = ref(false)
const storageError = ref(''), receipt = ref('')
const visit = new AbortController()
const reason = {
  draft: '',
  unconfirmed: '尚未确认收件。可用原内容重新提交，不会重复记录。',
  limited: '提交过于频繁，请稍后重试。',
  rejected: '本次内容未受理，请修改后提交或改用邮件。',
}
const status = computed(() => pending.value ? '正在提交…' : reason[draft.value?.state ?? 'draft'])
const retry = computed(() => draft.value?.state === 'unconfirmed' || draft.value?.state === 'limited')
const canSubmit = computed(() => !!draft.value?.message.trim() && draft.value.state !== 'rejected' && !pending.value)
// 另存一份最近确实写入的快照，后续写满磁盘时也能清掉旧草稿。
let persisted: Draft | null = null

const lookupFailed = ref(false)
async function readTarget() {
  loading.value = true
  lookupFailed.value = false
  try {
    // 冷启动时本机服务可能正在扫描行情。等待期间仍可主动切到邮件，迟到结果不抢回表单。
    const result = await mailbox(AbortSignal.any([visit.signal, AbortSignal.timeout(12_000)]))
    if (visit.signal.aborted || email.value || !result) return
    target.value = result
    try {
      persisted = restore(target.value.mode)
      if (persisted) draft.value = { ...persisted }
    } catch { storageError.value = '无法读取本机草稿。' }
  } catch { if (!email.value) lookupFailed.value = true }
  finally { loading.value = false }
}
onMounted(readTarget)
onBeforeUnmount(() => visit.abort())

function persist(statusOnly = false) {
  if (!draft.value) return
  try {
    // 提交只更新自己的进度，不能把另一个窗口新输入的草稿覆盖掉。
    if (statusOnly) {
      const latest = restore(draft.value.mode)
      if (latest && latest.requestId !== persisted?.requestId && latest.requestId !== draft.value.requestId) {
        storageError.value = '另一窗口有新草稿，本次进度只保留在当前窗口。'
        return
      }
    }
    save(draft.value)
    persisted = { ...draft.value }
    storageError.value = ''
  } catch { storageError.value = '无法保存草稿，请勿关闭窗口。' }
}
function clear() {
  try {
    if (persisted) forget(persisted)
    persisted = null
    storageError.value = ''
    draft.value = null
  } catch { storageError.value = '未能清除本机草稿，请稍后再试。' }
}
function edit(event: Event) {
  if (!target.value || pending.value) return
  const field = event.target as HTMLTextAreaElement
  const message = field.value
  if (!message) {
    clear()
    if (draft.value) field.value = draft.value.message
    return
  }
  const old = draft.value
  // 两个窗口可能同时恢复同一份未提交的草稿；只有正文一致才复用请求号。
  if (old?.message.trim() === message.trim()) old.message = message
  else draft.value = { mode: target.value.mode, message, requestId: crypto.randomUUID(), state: 'draft' }
  persist()
}
async function submit() {
  const item = draft.value
  if (!canSubmit.value || !item || !target.value) return
  pending.value = true
  item.state = 'unconfirmed'
  persist(true)
  try {
    const result = await send(item, AbortSignal.any([visit.signal, AbortSignal.timeout(10000)]))
    if (visit.signal.aborted) return
    if (result.receipt) {
      receipt.value = result.receipt
      draft.value = null
      clear()
    } else {
      if (result.status === 429) item.state = 'limited'
      if (result.status === 400 || result.status === 409) item.state = 'rejected'
      if (item.state !== 'unconfirmed') persist(true)
    }
  } catch { /* 超时或断线：保留上面已写入的未确认状态。 */ }
  finally { pending.value = false }
}
function useMail() {
  emit('email', draft.value?.message ?? '')
  email.value = true
}
</script>

<template>
  <p v-if="loading && !email" class="hint">正在读取反馈方式… <button type="button" class="link" @click="useMail">改用邮件</button></p>
  <template v-else-if="!target || email">
    <p v-if="lookupFailed" class="hint" role="status">暂时无法读取反馈方式。<button type="button" class="link" @click="readTarget">重新检查反馈方式</button></p>
    <slot :unavailable="!target && !email && !lookupFailed" />
  </template>
  <section v-else-if="receipt" class="received">
    <CheckCircle2 :size="32" aria-hidden="true" />
    <div role="status">
      <strong>{{ target.mode === 'local' ? '本机测试已收件' : '反馈已收到' }}</strong>
      <p>反馈编号 <code>{{ receipt }}</code></p>
    </div>
    <p class="hint">{{ target.mode === 'local' ? '这次测试没有把内容发送给作者。' : '如需跟进，请在邮件中附上这个编号。' }}</p>
    <p v-if="storageError" role="alert">{{ storageError }}</p>
    <button v-if="storageError" type="button" class="link" @click="clear">清除草稿</button>
    <button v-else type="button" class="link" @click="receipt = ''">再写一条</button>
  </section>
  <form v-else class="report" @submit.prevent="submit">
    <div class="heading">
      <label for="feedback-message">问题描述</label>
      <span class="hint">{{ draft?.message.length ?? 0 }} / 2000</span>
    </div>
    <textarea id="feedback-message" :value="draft?.message ?? ''" :readonly="pending" rows="6" maxlength="2000"
      placeholder="刚才做了什么？哪里和预期不一样？" aria-describedby="report-note" @input="edit"></textarea>
    <div class="hint privacy">
      <div id="report-note">
        <p v-if="target.mode === 'local'" class="local">仅在本机测试，不会发送给作者。</p>
        <p>请勿填写个人隐私或账户信息。</p>
      </div>
      <details>
        <summary>反馈说明</summary>
        <p>只提交你填写的文字和随机编号，不附带日志、截图或交易数据。</p>
        <p v-if="target.mode === 'online'">{{ target.notice }}</p>
      </details>
    </div>
    <p v-if="storageError" role="alert">{{ storageError }}</p>
    <p role="status" class="status">{{ status }}</p>
    <div class="actions">
      <button class="link" type="button" :disabled="pending" @click="useMail">改用邮件</button>
      <button v-if="draft" class="link" type="button" :disabled="pending" @click="clear">清除草稿</button>
      <button class="primary-action submit" type="submit" :disabled="!canSubmit">
        <Send :size="14" aria-hidden="true" />{{ pending ? '提交中' : retry ? '重新提交' : '提交反馈' }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.report { display: grid; gap: 10px; min-width: 0; }
.heading, .actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.heading { justify-content: space-between; }
label { font-size: var(--font-size-md); font-weight: 600; }
.hint, .link { color: var(--text-secondary); font-size: var(--font-size-sm); }
.hint, .status, [role=alert] { overflow-wrap: anywhere; line-height: 1.6; }
.report p, .received p { margin: 0; }
.local { color: var(--color-accent-text); font-weight: 600; }
.report textarea { box-sizing: border-box; min-width: 0; width: 100%; resize: vertical; padding: 10px 12px; border: 1px solid var(--surface-border); border-radius: var(--radius-md); color: var(--text-primary); background: var(--control-background); font: inherit; font-size: var(--font-size-md); line-height: 1.6; }
.privacy { position: relative; }
#report-note { padding-right: 6.5em; }
.privacy summary { position: absolute; top: 0; right: 0; cursor: pointer; color: var(--color-accent-text); }
.privacy details p { margin-top: 4px; }
.report :is(textarea, button, summary):focus-visible, .received button:focus-visible { outline: var(--focus-ring-width) solid var(--focus-ring-color); outline-offset: 2px; }
.status:empty { display: none; }
.status:not(:empty) { background: var(--surface-selected); border-radius: var(--radius-md); padding: 8px 10px; }
.actions { padding-top: 12px; border-top: 1px solid var(--surface-border); }
.link { background: transparent; border: 0; padding: 4px 0; }
.link:hover { text-decoration: underline; color: var(--text-primary); }
.submit { display: flex; align-items: center; justify-content: center; gap: 6px; margin: 0 0 0 auto; padding: 0 14px; height: 34px; width: auto; }
.received { display: grid; justify-items: center; gap: 12px; text-align: center; padding: 18px 0 6px; }
.received svg { color: var(--color-accent-text); }
.received strong { display: block; margin-bottom: 10px; font-size: var(--font-size-xl); }
.received code { user-select: all; overflow-wrap: anywhere; }
</style>
