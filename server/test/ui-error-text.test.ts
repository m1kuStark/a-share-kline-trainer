import { readFile } from 'node:fs/promises'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// V14-UI-FEEDBACK-01：errorText 的人话映射回归（transpile 真实模块，零依赖）。
async function loadErrorTextModule(): Promise<Record<string, unknown>> {
  const source = await readFile(new URL('../../web/src/errorText.ts', import.meta.url), 'utf8')
  const js = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS })
  const exports_: Record<string, unknown> = {}
  new Function('exports', 'require', js)(exports_, (name: string): unknown => {
    throw new Error('意外的依赖引用：' + name + '（errorText.ts 必须零依赖）')
  })
  return exports_
}

describe('V14-UI-FEEDBACK-01 errorText', () => {
  it('maps known codes when the message is technical', async () => {
    const mod = await loadErrorTextModule()
    const display = mod.displayError as (error: unknown, fallback: string) => string
    expect(display({ code: 'UPDATE_NOT_PACKAGED', message: 'boom' }, '更新失败')).toContain('发布包')
    expect(display({ code: 'HISTORY_ACTIVE_TRAINING', message: 'boom' }, '无法读取')).toContain('结束当前训练')
  })

  it('preserves an existing Chinese server message (more specific than the code map)', async () => {
    const mod = await loadErrorTextModule()
    const display = mod.displayError as (error: unknown, fallback: string) => string
    const message = '有进行中的训练，结束训练（结算或放弃）后再更新'
    expect(display({ code: 'ACTIVE_TRAINING', message }, '更新失败')).toBe(message)
  })

  it('turns network and HTTP failures into human text', async () => {
    const mod = await loadErrorTextModule()
    const display = mod.displayError as (error: unknown, fallback: string) => string
    expect(display({ message: 'Failed to fetch' }, '无法读取历史训练')).toBe('无法连接本地服务，请确认训练器仍在运行')
    expect(display({ message: '请求失败（500）' }, '无法读取历史训练')).toContain('HTTP 500')
    expect(display({ name: 'AbortError', message: 'AbortError' }, '操作失败')).toBe('操作失败')
  })

  it('falls back for English-only and empty errors, but accepts a known string code', async () => {
    const mod = await loadErrorTextModule()
    const display = mod.displayError as (error: unknown, fallback: string) => string
    expect(display({ message: 'Unexpected token' }, '删除失败')).toBe('删除失败')
    expect(display(null, '删除失败')).toBe('删除失败')
    expect(display({}, '')).toBe('操作失败，请重试')
    expect(display('RANGE_PREVIEW_STALE', '创建失败')).toContain('重新生成')
  })

  it('classifies technical messages and exposes the code', async () => {
    const mod = await loadErrorTextModule()
    const technical = mod.isTechnicalMessage as (message: string) => boolean
    const codeOf = mod.errorCodeOf as (error: unknown) => string | undefined
    expect(technical('中文原因')).toBe(false)
    expect(technical('Failed to fetch')).toBe(true)
    expect(technical('')).toBe(true)
    expect(codeOf({ code: 'ACTIVE_TRAINING' })).toBe('ACTIVE_TRAINING')
    expect(codeOf('RANGE_PREVIEW_STALE')).toBe('RANGE_PREVIEW_STALE')
    expect(codeOf({ message: 'x' })).toBeUndefined()
  })
})
