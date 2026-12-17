export type Mailbox = { mode: 'local' } | { mode: 'online'; notice: string }
export interface Draft {
  mode: Mailbox['mode']
  requestId: string
  message: string
  state: 'draft' | 'unconfirmed' | 'limited' | 'rejected'
}
const key = 'trainer.feedback.outbox.v1'
const path = '/api/feedback'

// 只问当前训练器，不在打开窗口或恢复草稿时探测外部网络。
export async function mailbox(signal: AbortSignal): Promise<Mailbox | null> {
  const res = await fetch(path, { signal, cache: 'no-store', redirect: 'error' })
  if (!res.ok) throw new Error('暂时无法读取反馈方式')
  const cfg = await res.json()
  if (cfg?.mode === 'local') return { mode: 'local' }
  if (cfg?.mode === 'online' && typeof cfg.notice === 'string' && cfg.notice.trim()) return cfg
  if (cfg?.mode === 'off') return null
  throw new Error('未识别反馈方式')
}

export function restore(mode: Draft['mode']): Draft | null {
  const value = localStorage.getItem(key)
  if (!value) return null
  const d = JSON.parse(value)
  return d?.mode === mode && typeof d.requestId === 'string'
    && /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(d.requestId)
    && typeof d.message === 'string' && d.message.length <= 2000
    && ['draft', 'unconfirmed', 'limited', 'rejected'].includes(d.state)
    ? d : null
}

export function save(draft: Draft) {
  localStorage.setItem(key, JSON.stringify(draft))
}

export function forget(draft: Draft) {
  // 另一个窗口刚写入的新内容不属于这份回执。
  const saved = restore(draft.mode)
  if (saved?.requestId === draft.requestId && saved.message === draft.message) localStorage.removeItem(key)
}

export async function send({ requestId, message }: Draft, signal: AbortSignal) {
  const res = await fetch(path, { method: 'POST', signal, redirect: 'error', credentials: 'omit',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, message: message.trim() }) })
  if (res.status !== 200) return { status: res.status }
  const data = await res.json()
  if (data?.requestId !== requestId || typeof data.receipt !== 'string' || !/^FB-[A-F0-9]{16}$/.test(data.receipt)) {
    return { status: 502 }
  }
  return { status: 200, receipt: data.receipt as string }
}
