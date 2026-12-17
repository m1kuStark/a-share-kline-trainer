import { readFile } from 'node:fs/promises'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// V14-UI-FEEDBACK-01：toast store 的纯逻辑回归（transpile 真实模块，零依赖）。
async function loadToastModule(): Promise<Record<string, unknown>> {
  const source = await readFile(new URL('../../web/src/toast.ts', import.meta.url), 'utf8')
  const js = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS })
  const exports_: Record<string, unknown> = {}
  new Function('exports', 'require', js)(exports_, (name: string): unknown => {
    throw new Error('意外的依赖引用：' + name + '（toast.ts 必须零依赖）')
  })
  return exports_
}
type ToastItem = { id: number; message: string; kind: string; durationMs: number }

describe('V14-UI-FEEDBACK-01 toast store', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('auto dismisses success/info after 2000ms', async () => {
    const mod = await loadToastModule()
    const show = mod.showToast as (input: unknown) => number
    const items = () => (mod.getToasts as () => ToastItem[])()
    show('已保存')
    expect(items().length).toBe(1)
    vi.advanceTimersByTime(1999)
    expect(items().length).toBe(1)
    vi.advanceTimersByTime(1)
    expect(items().length).toBe(0)
  })

  it('uses 4000ms for warnings and honors explicit durations >= 500ms', async () => {
    const mod = await loadToastModule()
    const show = mod.showToast as (input: unknown) => number
    const items = () => (mod.getToasts as () => ToastItem[])()
    show({ message: '警告', kind: 'warning' })
    vi.advanceTimersByTime(3999)
    expect(items().length).toBe(1)
    vi.advanceTimersByTime(1)
    expect(items().length).toBe(0)
    show({ message: '短提示', durationMs: 600 })
    vi.advanceTimersByTime(599)
    expect(items().length).toBe(1)
    vi.advanceTimersByTime(1)
    expect(items().length).toBe(0)
  })

  it('dedupes the same message in place and restarts its timer', async () => {
    const mod = await loadToastModule()
    const show = mod.showToast as (input: unknown) => number
    const items = () => (mod.getToasts as () => ToastItem[])()
    const first = show('已保存')
    vi.advanceTimersByTime(1200)
    const second = show(' 已保存 ')
    expect(second).toBe(first)
    expect(items().length).toBe(1)
    vi.advanceTimersByTime(1200)
    expect(items().length).toBe(1)
    vi.advanceTimersByTime(800)
    expect(items().length).toBe(0)
  })

  it('caps the stack at four and drops the oldest', async () => {
    const mod = await loadToastModule()
    const show = mod.showToast as (input: unknown) => number
    const items = () => (mod.getToasts as () => ToastItem[])()
    for (let index = 1; index <= 5; index++) show('提示 ' + index)
    expect(items().length).toBe(4)
    expect(items().map(item => item.message)).toEqual(['提示 2', '提示 3', '提示 4', '提示 5'])
  })

  it('supports manual dismissal and returns isolated snapshots', async () => {
    const mod = await loadToastModule()
    const show = mod.showToast as (input: unknown) => number
    const get = mod.getToasts as () => ToastItem[]
    const dismiss = mod.dismissToast as (id: number) => void
    const id = show('已复制')
    const copy = get()
    copy[0]!.message = '被外部改动'
    expect(get()[0]!.message).toBe('已复制')
    dismiss(id)
    expect(get().length).toBe(0)
  })

  it('notifies subscribers immediately and on every change', async () => {
    const mod = await loadToastModule()
    const show = mod.showToast as (input: unknown) => number
    const subscribe = mod.subscribeToasts as (listener: (items: ToastItem[]) => void) => () => void
    const seen: string[][] = []
    const unsubscribe = subscribe(items => seen.push(items.map(item => item.message)))
    show('甲')
    show('乙')
    unsubscribe()
    show('丙')
    expect(seen[0]).toEqual([])
    expect(seen[1]).toEqual(['甲'])
    expect(seen[2]).toEqual(['甲', '乙'])
    expect(seen.length).toBe(3)
  })

  it('resetToasts clears pending timers and items', async () => {
    const mod = await loadToastModule()
    const show = mod.showToast as (input: unknown) => number
    const reset = mod.resetToasts as () => void
    const items = () => (mod.getToasts as () => ToastItem[])()
    show('待清理')
    reset()
    expect(items().length).toBe(0)
    vi.advanceTimersByTime(5000)
    expect(items().length).toBe(0)
  })

  it('carries no error kind: critical errors stay in page alerts', async () => {
    const mod = await loadToastModule()
    expect(mod.TOAST_KINDS).toEqual(['success', 'info', 'warning'])
  })
})
