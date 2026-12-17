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
    // V14-FORMULA-UX-02：修复项附原文行列（可点定位），来源仍是同一个纯函数。
    expect(studio).toMatch(/const quickFixes = computed\(\(\) => formulaQuickFixes\(form\.value\.source\)\.map\(/)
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
    // V14-FORMULA-UX-02：优先按原文偏移定位（全角标点/一键修复有精确字符位置），
    // 没有偏移时退回行列；两条路径都必须落到同一个居中定位入口。
    expect(studio).toMatch(/editor\.value\?\.locateOffset\(problem\.from\)/)
    expect(studio).toMatch(/editor\.value\?\.locate\(problem\.line, problem\.column \?\? 1\)/)
    expect(editor).toMatch(/function locate\(line: number, column: number\): void/)
    expect(editor).toMatch(/function locateOffset\(offset: number\): void/)
    expect(editor).toMatch(/defineExpose\(\{ locate, locateOffset, focus, applyEdit \}\)/)
  })
})
