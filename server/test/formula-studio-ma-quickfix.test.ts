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
    expect(editor).toMatch(/defineExpose\(\{ locate, focus, applyEdit \}\)/)
  })
})
