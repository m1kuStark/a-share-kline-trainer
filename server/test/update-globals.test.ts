import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import ts from 'typescript'

async function loadUpdateFlowModule(): Promise<Record<string, unknown>> {
  const source = await readFile(new URL('../../web/src/updateFlow.ts', import.meta.url), 'utf8')
  const js = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS })
  const exports_: Record<string, unknown> = {}
  new Function('exports', 'require', js)(exports_, (name: string): never => {
    throw new Error(`意外的依赖引用：${name}（updateFlow.ts 应保持纯函数）`)
  })
  return exports_
}

const readWebSource = async (relative: string): Promise<string> =>
  readFile(new URL(relative, import.meta.url), 'utf8')

describe('V14-UPDATE-GLOBAL-01：更新说明条目拆分', () => {
  it('忽略空输入与空白行', async () => {
    const { releaseNoteItems } = await loadUpdateFlowModule() as { releaseNoteItems: (notes?: string | null) => string[] }
    expect(releaseNoteItems(null)).toEqual([])
    expect(releaseNoteItems(undefined)).toEqual([])
    expect(releaseNoteItems('   ')).toEqual([])
    expect(() => releaseNoteItems('')).not.toThrow()
  })

  it('拆分 Markdown 多行列表、标题、围栏与序号', async () => {
    const { releaseNoteItems } = await loadUpdateFlowModule() as { releaseNoteItems: (notes?: string | null) => string[] }
    expect(releaseNoteItems('- 修好 A\n- 修好 B\n* 修好 C')).toEqual(['修好 A', '修好 B', '修好 C'])
    expect(releaseNoteItems('## 本版\n- 条目一\n```\n***\n- 条目二')).toEqual(['条目一', '条目二'])
    expect(releaseNoteItems('1. 甲\n2) 乙\n3、丙')).toEqual(['甲', '乙', '丙'])
  })

  it('折叠单行分号列表、保序去重并限制条数', async () => {
    const { releaseNoteItems } = await loadUpdateFlowModule() as { releaseNoteItems: (notes?: string | null, maxItems?: number) => string[] }
    expect(releaseNoteItems('修复 A；新增 B；改进 C')).toEqual(['修复 A', '新增 B', '改进 C'])
    expect(releaseNoteItems('A\nB\nA\nC')).toEqual(['A', 'B', 'C'])
    expect(releaseNoteItems('A\nB\nC', 2)).toEqual(['A', 'B'])
    expect(releaseNoteItems('A\nB', 0)).toEqual([])
  })
})

describe('V14-UPDATE-GLOBAL-01：全局更新状态呈现', () => {
  it('复用八态及桌面通道文案，隐藏 idle 与未知状态', async () => {
    const mod = await loadUpdateFlowModule()
    const text = mod.globalUpdateStateText as (state: string) => string
    const existing = mod.UPDATE_STATE_TEXT as Record<string, string>
    const desktop = mod.DESKTOP_APPLY_STATE_TEXT as Record<string, string>
    for (const state of ['downloading', 'verifying', 'backing_up', 'applying', 'restarting', 'completed', 'failed']) {
      expect(text(state)).toBe(existing[state])
    }
    expect(text('downloaded')).toBe(desktop.downloaded)
    expect(text('installing')).toBe(desktop.installing)
    expect(text('idle')).toBe('')
    expect(text('weird')).toBe('')
  })

  it('只将九种进行中或终态显示在全局提示', async () => {
    const { isGlobalUpdateState } = await loadUpdateFlowModule() as { isGlobalUpdateState: (state: string) => boolean }
    for (const state of ['downloading', 'verifying', 'backing_up', 'applying', 'restarting', 'downloaded', 'installing', 'completed', 'failed']) {
      expect(isGlobalUpdateState(state)).toBe(true)
    }
    for (const state of ['idle', '', 'weird']) expect(isGlobalUpdateState(state)).toBe(false)
  })
})

describe('V14-UPDATE-GLOBAL-01：应用接线与组件契约', () => {
  it('App.vue 增加全局入口和两个挂载点，同时保留既有更新/日志接线', async () => {
    const app = await readWebSource('../../web/src/App.vue')
    expect(app).toContain('class="rail-item update-entry"')
    expect(app).toMatch(/import UpdateProgressStrip from ['"]\.\/components\/UpdateProgressStrip\.vue['"]|import UpdateProgressStrip from ['"]\.\/components\/UpdateProgressStrip\.vue['"];/)
    expect(app).toMatch(/import UpdateContentDialog from ['"]\.\/components\/UpdateContentDialog\.vue['"]|import UpdateContentDialog from ['"]\.\/components\/UpdateContentDialog\.vue['"];/)
    expect(app).toContain('<UpdateProgressStrip')
    expect(app).toContain('<UpdateContentDialog')
    expect(app).toContain('onUpdateEntryClick')
    expect(app).toContain("requestedSettingsSection.value = 'about'")
    expect(app).toContain(':update-notice=')
    expect(app).toContain('updateNoticeHandled')
    expect(app).toContain('@open-whats-new="openWhatsNewHistory"')
    expect(app).not.toContain('http://')
    expect(app).not.toContain('https://')
  })

  it('进度条为无焦点管理的非模态提示且无外链', async () => {
    const source = await readWebSource('../../web/src/components/UpdateProgressStrip.vue')
    expect(source).toContain('role="status"')
    expect(source).toContain('aria-live="polite"')
    expect(source).not.toContain('role="dialog"')
    expect(source).not.toContain('focus(')
    expect(source).not.toContain('http://')
    expect(source).not.toContain('https://')
  })

  it('更新内容使用原生模态框并分条呈现，且无外链', async () => {
    const source = await readWebSource('../../web/src/components/UpdateContentDialog.vue')
    expect(source).toContain('<dialog')
    expect(source).toContain('showModal')
    expect(source).toContain('releaseNoteItems')
    expect(source).not.toContain('http://')
    expect(source).not.toContain('https://')
  })
})
