// 统一确认框状态（V14-UI-FEEDBACK-01）。零依赖；宿主组件负责焦点与 inert。
export type ConfirmTone = 'default' | 'danger'
export interface ConfirmOptions { title: string; message: string; confirmLabel?: string; cancelLabel?: string; tone?: ConfirmTone }
export interface ConfirmRequest { id: number; title: string; message: string; confirmLabel: string; cancelLabel: string; tone: ConfirmTone }

interface Pending { request: ConfirmRequest; resolve: (accepted: boolean) => void }
type Listener = (request: ConfirmRequest | null) => void
const listeners = new Set<Listener>()
const queue: Pending[] = []
let active: Pending | null = null
let nextId = 1

function view(): ConfirmRequest | null { return active ? { ...active.request } : null }
function notify(): void { const current = view(); for (const listener of [...listeners]) listener(current) }
function startNext(): void {
  active = queue.shift() ?? null
  notify()
}

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  const title = options.title.trim() || '请确认操作'
  const message = options.message.trim()
  const request: ConfirmRequest = {
    id: nextId++,
    title,
    message,
    confirmLabel: options.confirmLabel?.trim() || '确定',
    cancelLabel: options.cancelLabel?.trim() || '取消',
    tone: options.tone === 'danger' ? 'danger' : 'default',
  }
  return new Promise<boolean>(resolve => {
    queue.push({ request, resolve })
    if (!active) startNext()
  })
}

export function getActiveConfirm(): ConfirmRequest | null { return view() }
export function subscribeConfirm(listener: Listener): () => void {
  listeners.add(listener)
  listener(view())
  return () => { listeners.delete(listener) }
}
export function settleConfirm(accepted: boolean): void {
  const current = active
  if (!current) return
  active = null
  current.resolve(accepted)
  startNext()
}
export function resetConfirms(): void {
  const pending = active ? [active, ...queue] : [...queue]
  active = null
  queue.length = 0
  for (const item of pending) item.resolve(false)
  notify()
}
