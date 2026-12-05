import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const tokensPath = new URL('../../web/src/tokens.css', import.meta.url)
const stylesPath = new URL('../../web/src/styles.css', import.meta.url)
const trainingPath = new URL('../../web/src/views/Training.vue', import.meta.url)

describe('字号与按钮尺寸基线（2026-12-05 用户拍板：正文 12px、最小 11px、按钮 26px）', () => {
  it('正文字号取 12px 基准，最小字号不低于 11px', async () => {
    const tokens = await readFile(tokensPath, 'utf8')
    const styles = await readFile(stylesPath, 'utf8')
    expect(tokens).toMatch(/--font-size-sm: 12px/)
    expect(tokens).toMatch(/--font-size-2xs: 11px/)
    expect(tokens).not.toMatch(/--font-size-[a-z0-9-]+: 10px/)
    expect(styles).toMatch(/body \{[^}]*font-size: var\(--font-size-sm\)/)
  })

  it('常规按钮高度统一 26px', async () => {
    const styles = await readFile(stylesPath, 'utf8')
    expect(styles).toMatch(/\.ghost-button \{[^}]*height: 26px/)
    expect(styles).toMatch(/\.advance-button \{[^}]*height: 26px/)
    expect(styles).toMatch(/\.advance-action \{[^}]*height: 26px/)
    expect(styles).toMatch(/\.trade-action \{[^}]*height: 26px/)
    expect(styles).toMatch(/\.draw-toolbar button \{[^}]*height: 26px/)
    expect(styles).toMatch(/\.draw-toolbar select \{[^}]*height: 26px/)
  })

  it('训练账户栏只压缩排版，不新增内容', async () => {
    const styles = await readFile(stylesPath, 'utf8')
    const training = await readFile(trainingPath, 'utf8')
    expect(styles).toMatch(/\.account-stats \{[^}]*gap: 10px 10px; padding: 12px 0/)
    expect(styles).toMatch(/\.panel-divider \{[^}]*margin: 1px 0 12px/)
    expect(styles).toMatch(/\.weight-grid \{[^}]*margin: 12px 0 10px/)
    expect(training).toMatch(/\.trade-panel \{ padding: 12px; \}/)
    expect(training).toMatch(/\.equity-block \{ padding: 10px 0; \}/)
    expect(training).toMatch(/\.account-stats \{ gap: 8px 10px; padding: 10px 0; \}/)
    expect(training).toMatch(/\.panel-divider \{ margin-bottom: 8px; \}/)
    expect(training).toMatch(/\.weight-grid \{ margin-top: 8px; \}/)
  })
})
