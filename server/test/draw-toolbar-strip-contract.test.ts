import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const trainingPath = new URL('../../web/src/views/Training.vue', import.meta.url)
const chartPath = new URL('../../web/src/components/KlineChart.vue', import.meta.url)

describe('划线工具栏竖条化 + 价格尺并入 + 移除 MA 设置入口（2026-12-05 用户拍板）', () => {
  it('默认以可拖动的竖长条呈现常用工具，并可展开为完整矩形面板', async () => {
    const training = await readFile(trainingPath, 'utf8')
    expect(training).toMatch(/import \{[^}]*loadDrawToolbarMode[^}]*\} from '\.\.\/drawToolbarMode'/)
    expect(training).toMatch(/const toolbarMode = ref<DrawToolbarMode>\(loadDrawToolbarMode\(localStorage\)\)/)
    // 竖条只列常用工具，并带展开按钮
    expect(training).toMatch(/class="draw-toolbar-strip"/)
    // 竖条同样受顶栏「划线」开关控制：隐藏划线工具时竖条必须一并消失（2026-12-05 审查发现）
    expect(training).toMatch(/v-if="toolbarMode === 'strip' && toolbarVisible" class="draw-toolbar-strip"/)
    expect(training).toMatch(/v-for="tool in favoriteTools"[\s\S]*?class="strip-tool"/)
    expect(training).toMatch(/setToolbarMode\('panel'\)/)
    // 竖条可拖动
    expect(training).toMatch(/function onStripDragStart\(event: PointerEvent\): void/)
    // 矩形面板保留：全部工具与常用工具自定义
    expect(training).toMatch(/class="draw-toolbar is-floating"/)
    expect(training).toMatch(/class="favorite-tools tool-list"/)
    expect(training).toMatch(/class="other-tools tool-list"/)
    expect(training).toMatch(/setToolbarMode\('strip'\)/)
  })

  it('价格尺改由工具栏触发，图表顶栏不再有 MA 设置与价格尺按钮', async () => {
    const training = await readFile(trainingPath, 'utf8')
    const chart = await readFile(chartPath, 'utf8')
    expect(training).toMatch(/:ruler-request="rulerRequest"/)
    expect(training).toMatch(/@ruler-change="rulerActive = \$event"/)
    expect(chart).toMatch(/rulerRequest\?: number/)
    expect(chart).toMatch(/rulerChange: \[boolean\]/)
    expect(chart).toMatch(/watch\(\(\) => props\.rulerRequest[\s\S]*?toggleRuler\(\)/)
    expect(chart).not.toMatch(/class="ma-settings-trigger"/)
    expect(chart).not.toMatch(/MaSettingsDialog/)
    expect(chart).not.toMatch(/aria-label="价格尺"/)
  })
})
