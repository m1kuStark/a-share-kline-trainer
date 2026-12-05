import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const studioPath = new URL('../../web/src/components/FormulaStudio.vue', import.meta.url)
const editorPath = new URL('../../web/src/components/FormulaCodeEditor.vue', import.meta.url)

describe('公式管理器：均线设置区 + 语法一键修复（2026-12-05 用户拍板）', () => {
  it('在公式管理器内提供均线周期与颜色设置，并写回 appMaSettings', async () => {
    const studio = await readFile(studioPath, 'utf8')
    expect(studio).toMatch(/import \{[^}]*appMaSettings[^}]*\} from '\.\.\/maSettings'/)
    expect(studio).toMatch(/import \{[^}]*saveMaSettings[^}]*\} from '\.\.\/maSettings'/)
    expect(studio).toMatch(/import \{[^}]*maValidationError[^}]*\} from '\.\.\/maSettings'/)
    expect(studio).toMatch(/consoleTab === 'ma'/)
    expect(studio).toMatch(/v-for="\(line, index\) in maDraft\.lines"/)
    expect(studio).toMatch(/saveMaSettings\(/)
  })

  it('一键修复只改编辑器内容，不写公式库', async () => {
    const studio = await readFile(studioPath, 'utf8')
    const editor = await readFile(editorPath, 'utf8')
    expect(studio).toMatch(/import \{[^}]*formulaQuickFixes[^}]*\} from '\.\.\/formulaQuickFix'/)
    expect(studio).toMatch(/const quickFixes = computed\(\(\) => formulaQuickFixes\(form\.value\.source\)\)/)
    expect(studio).toMatch(/editor\.value\?\.applyEdit\(/)
    const at = studio.indexOf('function applyQuickFix')
    expect(at).toBeGreaterThanOrEqual(0)
    const end = studio.indexOf('\n}', at)
    expect(end).toBeGreaterThan(at)
    expect(studio.slice(at, end)).not.toMatch(/\bsave\(\)/)
    expect(editor).toMatch(/applyEdit/)
  })

  it('IDE 按钮高度统一 26px，且字号不低于 11px', async () => {
    const studio = await readFile(studioPath, 'utf8')
    expect(studio).toMatch(/\.studio-btn \{\s*height: 26px/)
    expect(studio).toMatch(/\.studio-btn\.small \{ height: 26px/)
    expect(studio).not.toMatch(/font-size: 10px/)
  })

  it('问题行标出报错行列，点击后把光标定位到该位置', async () => {
    const studio = await readFile(studioPath, 'utf8')
    const editor = await readFile(editorPath, 'utf8')
    expect(studio).toMatch(/class="problem-row"/)
    expect(studio).toMatch(/@click="locateProblem\(problem\)"/)
    expect(studio).toMatch(/第 \{\{ problem\.line \}\} 行/)
    expect(studio).toMatch(/editor\.value\?\.locate\(problem\.line, problem\.column\)/)
    expect(editor).toMatch(/function locate\(line: number, column: number\): void/)
    expect(editor).toMatch(/defineExpose\(\{ locate, focus, applyEdit/)
  })
})

describe('公式工作台八项返修（M9-IDE-02）', () => {
  it('去掉左上返回按钮与顶栏重复的运行预览，只保留右栏预览', async () => {
    const studio = await readFile(studioPath, 'utf8')
    expect(studio).not.toMatch(/class="studio-back"/)
    const head = studio.slice(studio.indexOf('<header class="studio-head">'), studio.indexOf('</header>'))
    expect(head).toMatch(/@click="runValidate\(false\)"/)
    expect(head).toMatch(/@click="save"/)
    expect(head).not.toMatch(/@click="runPreview"/)
    expect(studio).toMatch(/@click="runPreview">\{\{ preview \? '重新预览' : '运行预览' \}\}/)
  })

  it('快捷修复按模式分组并提供全部应用，悬停显示改动预览', async () => {
    const studio = await readFile(studioPath, 'utf8')
    expect(studio).toMatch(/quickFixGroups = computed/)
    expect(studio).toMatch(/function applyAllQuickFixes\(/)
    expect(studio).toMatch(/function previewQuickFix\(/)
    expect(studio).toMatch(/@mouseenter="previewQuickFix\(group\.fixes\[0\]\)"/)
    expect(studio).toMatch(/全部应用/)
    expect(studio).toMatch(/class="quick-fix-preview"/)
    expect(studio).toMatch(/editor\.value\?\.applyEdits\(/)
    expect(studio).toMatch(/editor\.value\?\.highlightRanges\(/)
  })

  it('切换公式时重建编辑器状态，撤销历史不跨文件', async () => {
    const studio = await readFile(studioPath, 'utf8')
    const editor = await readFile(editorPath, 'utf8')
    expect(studio).toMatch(/:document-key="documentKey"/)
    expect(studio).toMatch(/documentKey\.value\+\+/)
    expect(editor).toMatch(/documentKey\?:/ )
    expect(editor).toMatch(/function createState\(/)
    expect(editor).toMatch(/instance\.setState\(createState\(\)\)/)
    expect(editor).toMatch(/watch\(\(\) => props\.documentKey/)
  })

  it('编辑器提供顶部中文搜索与长行横向滚动', async () => {
    const editor = await readFile(editorPath, 'utf8')
    expect(editor).toMatch(/import \{ search \} from '@codemirror\/search'/)
    expect(editor).toMatch(/search\(\{ top: true \}\)/)
    expect(editor).toMatch(/EditorState\.phrases\.of\(\{/)
    for (const text of ['查找', '替换', '全部替换', '区分大小写', '整词']) expect(editor).toContain(text)
    expect(editor).toMatch(/\.cm-panel\.cm-search/)
    expect(editor).toMatch(/\.cm-content[^}]*min-width: max-content/s)
    expect(editor).toMatch(/\.cm-line[^}]*white-space: pre/s)
  })
})
