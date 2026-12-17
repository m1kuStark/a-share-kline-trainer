import { readFile } from 'node:fs/promises'
import ts from 'typescript'
import { beforeEach, describe, expect, it } from 'vitest'

// V14-UI-FEEDBACK-01：确认框队列的纯逻辑回归（transpile 真实模块，零依赖）。
async function loadConfirmModule(): Promise<Record<string, unknown>> {
  const source = await readFile(new URL('../../web/src/confirm.ts', import.meta.url), 'utf8')
  const js = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS })
  const exports_: Record<string, unknown> = {}
  new Function('exports', 'require', js)(exports_, (name: string): unknown => {
    throw new Error('意外的依赖引用：' + name + '（confirm.ts 必须零依赖）')
  })
  return exports_
}
type Request = { title: string; message: string; confirmLabel: string; cancelLabel: string; tone: string }

describe('V14-UI-FEEDBACK-01 confirm store', () => {
  beforeEach(async () => {
    const mod = await loadConfirmModule()
    ;(mod.resetConfirms as () => void)()
  })

  it('applies default labels and tone, then resolves true on confirm', async () => {
    const mod = await loadConfirmModule()
    const confirmAction = mod.confirmAction as (options: unknown) => Promise<boolean>
    const active = mod.getActiveConfirm as () => Request | null
    const settle = mod.settleConfirm as (accepted: boolean) => void
    const pending = confirmAction({ title: '删除', message: '确认删除？' })
    expect(active()).toMatchObject({ title: '删除', message: '确认删除？', confirmLabel: '确定', cancelLabel: '取消', tone: 'default' })
    settle(true)
    await expect(pending).resolves.toBe(true)
    expect(active()).toBeNull()
  })

  it('keeps later requests queued and resolves them in order', async () => {
    const mod = await loadConfirmModule()
    const confirmAction = mod.confirmAction as (options: unknown) => Promise<boolean>
    const active = mod.getActiveConfirm as () => Request | null
    const settle = mod.settleConfirm as (accepted: boolean) => void
    const first = confirmAction({ title: '第一', message: 'A', tone: 'danger' })
    const second = confirmAction({ title: '第二', message: 'B' })
    expect(active()?.title).toBe('第一')
    settle(false)
    await expect(first).resolves.toBe(false)
    expect(active()?.title).toBe('第二')
    settle(true)
    await expect(second).resolves.toBe(true)
    expect(active()).toBeNull()
  })

  it('ignores settle when no request is active', async () => {
    const mod = await loadConfirmModule()
    const confirmAction = mod.confirmAction as (options: unknown) => Promise<boolean>
    const settle = mod.settleConfirm as (accepted: boolean) => void
    const first = confirmAction({ title: '甲', message: 'A' })
    const second = confirmAction({ title: '乙', message: 'B' })
    settle(true)
    settle(true)
    settle(true)
    await expect(first).resolves.toBe(true)
    await expect(second).resolves.toBe(true)
  })

  it('reset resolves every pending request false', async () => {
    const mod = await loadConfirmModule()
    const confirmAction = mod.confirmAction as (options: unknown) => Promise<boolean>
    const reset = mod.resetConfirms as () => void
    const first = confirmAction({ title: '甲', message: 'A' })
    const second = confirmAction({ title: '乙', message: 'B' })
    reset()
    await expect(first).resolves.toBe(false)
    await expect(second).resolves.toBe(false)
  })

  it('notifies subscribers immediately and when the active request changes', async () => {
    const mod = await loadConfirmModule()
    const confirmAction = mod.confirmAction as (options: unknown) => Promise<boolean>
    const settle = mod.settleConfirm as (accepted: boolean) => void
    const subscribe = mod.subscribeConfirm as (listener: (request: Request | null) => void) => () => void
    const seen: Array<string | null> = []
    subscribe(request => seen.push(request?.title ?? null))
    const pending = confirmAction({ title: '删除', message: 'A' })
    settle(true)
    await pending
    expect(seen).toEqual([null, '删除', null])
  })
})
