// 统一操作反馈层（V14-UI-FEEDBACK-01）。
// 单一入口：业务代码只从这里 import showToast；关键错误仍留在页面 role=alert。
// 本模块零 Vue/浏览器依赖，便于 server/test 以 transpile 方式验证。
export const TOAST_DEFAULT_DURATION_MS = 2000
export const TOAST_WARNING_DURATION_MS = 4000
export const TOAST_MAX_VISIBLE = 4
export const TOAST_KINDS = ['success', 'info', 'warning'] as const
export type ToastKind = typeof TOAST_KINDS[number]
export interface ToastInput { message: string; kind?: ToastKind; durationMs?: number }
export interface ToastItem { id: number; message: string; kind: ToastKind; durationMs: number; createdAt: number }

type Listener = (items: ToastItem[]) => void
const listeners = new Set<Listener>()
let items: ToastItem[] = []
const timers = new Map<number, ReturnType<typeof setTimeout>>()
let nextId = 1

function snapshot(): ToastItem[] { return items.map(item => ({ ...item })) }
function notify(): void { const copy = snapshot(); for (const listener of [...listeners]) listener(copy) }
function clearTimer(id: number): void {
  const timer = timers.get(id)
  if (timer !== undefined) { clearTimeout(timer); timers.delete(id) }
}
function remove(id: number): void {
  clearTimer(id)
  const next = items.filter(item => item.id !== id)
  if (next.length === items.length) return
  items = next
  notify()
}
function schedule(item: ToastItem): void {
  clearTimer(item.id)
  const timer = setTimeout(() => { timers.delete(item.id); remove(item.id) }, item.durationMs)
  timers.set(item.id, timer)
}
function resolveKind(input: ToastInput): ToastKind {
  return input.kind !== undefined && TOAST_KINDS.includes(input.kind) ? input.kind : 'success'
}

export function showToast(input: string | ToastInput): number {
  const raw: ToastInput = typeof input === 'string' ? { message: input } : input
  const message = raw.message.trim()
  if (!message) return -1
  const kind = resolveKind(raw)
  const fallback = kind === 'warning' ? TOAST_WARNING_DURATION_MS : TOAST_DEFAULT_DURATION_MS
  const durationMs = typeof raw.durationMs === 'number' && raw.durationMs >= 500 ? Math.floor(raw.durationMs) : fallback
  const existing = items.find(item => item.message === message)
  if (existing) {
    existing.kind = kind
    existing.durationMs = durationMs
    existing.createdAt = Date.now()
    items = [...items.filter(item => item.id !== existing.id), existing]
    schedule(existing)
    notify()
    return existing.id
  }
  while (items.length >= TOAST_MAX_VISIBLE) {
    const oldest = items[0]
    if (!oldest) break
    clearTimer(oldest.id)
    items = items.slice(1)
  }
  const item: ToastItem = { id: nextId++, message, kind, durationMs, createdAt: Date.now() }
  items = [...items, item]
  schedule(item)
  notify()
  return item.id
}

export function dismissToast(id: number): void { remove(id) }
export function getToasts(): ToastItem[] { return snapshot() }
export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener)
  listener(snapshot())
  return () => { listeners.delete(listener) }
}
export function resetToasts(): void {
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  items = []
  notify()
}
