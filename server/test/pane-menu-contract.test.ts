import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import * as paneLayout from '../../web/src/chartPaneLayout'

const chartPath = new URL('../../web/src/components/KlineChart.vue', import.meta.url)
const tokensPath = new URL('../../web/src/tokens.css', import.meta.url)
const globalStylesPath = new URL('../../web/src/styles.css', import.meta.url)

/**
 * 独立 oracle（不取自实现）：视口边距 8px、菜单宽 248px、菜单高上限 340px、旧实现的下沉偏移 26px
 * 来自 V14-PANE-01 任务卡与 .pane-selector-menu 的既有 CSS；11px 字号硬下限来自 tokens.css
 * （用户 2026-12-05 拍板）。
 */
const VIEWPORT_MARGIN = 8
const MENU_WIDTH = 248
const MENU_MAX_HEIGHT = 340
const LEGACY_DROP_OFFSET = 26
const FONT_FLOOR_PX = 11

const chartSource = await readFile(chartPath, 'utf8')
const tokensSource = await readFile(tokensPath, 'utf8')
const globalStylesSource = await readFile(globalStylesPath, 'utf8')

function cssRule(source: string, selector: string): string {
  const styleStart = source.indexOf('<style')
  const styleEnd = source.lastIndexOf('</style>')
  if (styleStart < 0 || styleEnd < 0) throw new Error('style block not found')
  const css = source.slice(styleStart, styleEnd).replace(/\/\*[\s\S]*?\*\//g, '')
  const pattern = /([^{}]+)\{([^{}]*)\}/g
  let match: RegExpExecArray | null = pattern.exec(css)
  while (match !== null) {
    const selectors = match[1]!.split(',').map(part => part.trim())
    if (selectors.includes(selector)) return match[2] ?? ''
    match = pattern.exec(css)
  }
  throw new Error('CSS rule not found: ' + selector)
}

function templateBlock(source: string): string {
  const start = source.indexOf('<template>')
  const end = source.lastIndexOf('</template>')
  if (start < 0 || end < 0) throw new Error('template block not found')
  return source.slice(start, end)
}

/** 菜单 style 绑定块（paneMenuStyle computed）：最终写进盒子的行内样式都在这里。 */
function paneMenuStyleSource(source: string): string {
  const match = /const paneMenuStyle = computed<CSSProperties>\(\(\) => \{[\s\S]*?\n\}\)/.exec(source)
  if (!match) throw new Error('paneMenuStyle computed block not found')
  return match[0]
}

/** 样式表里 .pane-selector-menu 的固定宽度（菜单的自然宽度，行内样式可覆盖）。 */
function stylesheetMenuWidth(source: string): number {
  const match = /width:\s*(\d+)px/.exec(cssRule(source, '.pane-selector-menu'))
  if (!match) throw new Error('stylesheet menu width not found')
  return Number(match[1])
}

/**
 * 菜单盒最终渲染的宽度（独立 oracle，不复刻钳制函数内部中间变量）：
 * 组件把钳制后的宽度写进 style 时行内样式覆盖样式表的固定宽度；否则退回样式表宽度。
 */
function effectiveMenuWidth(placement: { width?: number }, source: string): number {
  const writesClampedWidth = /width:\s*placement\.width\s*\+\s*'px'/.test(paneMenuStyleSource(source))
  if (!writesClampedWidth) return stylesheetMenuWidth(source)
  if (typeof placement.width !== 'number') throw new Error('the clamp placement must carry the clamped width')
  return placement.width
}

/** 会在元素上生成固定定位包含块的属性：transform/filter/backdrop-filter/perspective/contain 会接管 position:fixed 的包含块。 */
const CONTAINING_BLOCK_PROPERTIES = ['transform', 'filter', 'backdrop-filter', 'perspective', 'contain']

/** 声明块里会改变固定定位包含块的声明（will-change 另按取值判定）。 */
function containingBlockDeclarations(declarations: string, label: string): string[] {
  const found: string[] = []
  for (const declaration of declarations.split(';')) {
    const text = declaration.trim()
    if (!text) continue
    const property = (text.split(':')[0] ?? '').trim().toLowerCase()
    if (property === '-webkit-backdrop-filter' || CONTAINING_BLOCK_PROPERTIES.includes(property)) {
      found.push(label + ': ' + text)
    } else if (property === 'will-change' && /transform|filter|perspective/.test(text)) {
      found.push(label + ': ' + text)
    }
  }
  return found
}

/** 全局样式表里 html/body（含 body.dark 等变体）上的包含块属性。 */
function rootElementContainingBlockDeclarations(source: string, label: string): string[] {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '')
  const found: string[] = []
  const pattern = /([^{}]+)\{([^{}]*)\}/g
  let match: RegExpExecArray | null = pattern.exec(css)
  while (match !== null) {
    const selectors = match[1]!.split(',').map(part => part.trim())
    if (selectors.some(selector => /^(html|body)(\.[\w-]+)*$/.test(selector))) {
      found.push(...containingBlockDeclarations(match[2] ?? '', label + ' ' + selectors.join(', ')))
    }
    match = pattern.exec(css)
  }
  return found
}

type ClampCase = {
  name: string
  viewport: { width: number; height: number }
  anchor: { left: number; top: number; right: number; bottom: number }
  size: { width: number; height: number; maxHeight: number }
}

const CLAMP_CASES: ClampCase[] = [
  { name: 'roomy', viewport: { width: 1280, height: 720 }, anchor: { left: 40, top: 100, right: 176, bottom: 122 }, size: { width: MENU_WIDTH, height: 400, maxHeight: MENU_MAX_HEIGHT } },
  { name: 'bottom-edge', viewport: { width: 1280, height: 720 }, anchor: { left: 40, top: 690, right: 176, bottom: 712 }, size: { width: MENU_WIDTH, height: 400, maxHeight: MENU_MAX_HEIGHT } },
  { name: 'right-edge', viewport: { width: 1280, height: 720 }, anchor: { left: 1200, top: 100, right: 1270, bottom: 122 }, size: { width: MENU_WIDTH, height: 400, maxHeight: MENU_MAX_HEIGHT } },
  { name: 'bottom-right-corner', viewport: { width: 1280, height: 720 }, anchor: { left: 1150, top: 640, right: 1270, bottom: 700 }, size: { width: MENU_WIDTH, height: 400, maxHeight: MENU_MAX_HEIGHT } },
  { name: 'tiny-viewport', viewport: { width: 320, height: 240 }, anchor: { left: 10, top: 10, right: 100, bottom: 32 }, size: { width: MENU_WIDTH, height: 400, maxHeight: MENU_MAX_HEIGHT } },
  { name: 'short-content', viewport: { width: 1280, height: 720 }, anchor: { left: 40, top: 100, right: 176, bottom: 122 }, size: { width: MENU_WIDTH, height: 120, maxHeight: MENU_MAX_HEIGHT } },
  // V14-PANE-01 复查：视口比菜单自然宽度还窄（248 + 两档边距 = 264），菜单盒必须收窄才可能不越界。
  { name: 'narrow-viewport', viewport: { width: 240, height: 200 }, anchor: { left: 10, top: 20, right: 100, bottom: 42 }, size: { width: MENU_WIDTH, height: 400, maxHeight: MENU_MAX_HEIGHT } },
  // 退化输入：锚点按钮整体落在视口下方。
  { name: 'anchor-below-viewport', viewport: { width: 800, height: 600 }, anchor: { left: 40, top: 700, right: 176, bottom: 722 }, size: { width: MENU_WIDTH, height: 400, maxHeight: MENU_MAX_HEIGHT } },
  // 退化输入：视口高度小于菜单最小高度（PANE_MENU_MIN_HEIGHT = 96）。
  { name: 'short-viewport', viewport: { width: 800, height: 60 }, anchor: { left: 40, top: 10, right: 176, bottom: 32 }, size: { width: MENU_WIDTH, height: 400, maxHeight: MENU_MAX_HEIGHT } },
]

describe('pane menu viewport clamp', () => {
  function expectInsideViewport(testCase: ClampCase): void {
    const placement = paneLayout.clampPaneMenuToViewport(testCase.viewport, testCase.anchor, testCase.size)
    // 盒宽取「最终渲染出来的宽度」：组件把钳制后的宽度写进 style 时是行内值，否则是样式表固定宽度。
    const width = effectiveMenuWidth(placement, chartSource)
    expect(placement.left).toBeGreaterThanOrEqual(VIEWPORT_MARGIN)
    expect(placement.left + width).toBeLessThanOrEqual(testCase.viewport.width - VIEWPORT_MARGIN)
    expect(placement.top).toBeGreaterThanOrEqual(VIEWPORT_MARGIN)
    expect(placement.top + placement.maxHeight).toBeLessThanOrEqual(testCase.viewport.height - VIEWPORT_MARGIN)
    expect(placement.maxHeight).toBeGreaterThan(0)
    expect(placement.maxHeight).toBeLessThanOrEqual(Math.min(testCase.size.height, testCase.size.maxHeight))
  }

  it('keeps the roomy menu box inside the viewport', () => { expectInsideViewport(CLAMP_CASES[0]!) })
  it('keeps the bottom-edge menu box inside the viewport', () => { expectInsideViewport(CLAMP_CASES[1]!) })
  it('keeps the right-edge menu box inside the viewport', () => { expectInsideViewport(CLAMP_CASES[2]!) })
  it('keeps the bottom-right-corner menu box inside the viewport', () => { expectInsideViewport(CLAMP_CASES[3]!) })
  it('keeps the tiny-viewport menu box inside the viewport', () => { expectInsideViewport(CLAMP_CASES[4]!) })
  it('keeps the short-content menu box inside the viewport', () => { expectInsideViewport(CLAMP_CASES[5]!) })

  it('keeps the narrow-viewport menu box inside the viewport', () => {
    const testCase = CLAMP_CASES[6]!
    const placement = paneLayout.clampPaneMenuToViewport(testCase.viewport, testCase.anchor, testCase.size)
    // 视口 240px：两档边距之间只剩 224px，菜单盒必须先收窄，否则右缘必然越出视口。
    expect(placement.width).toBeTypeOf('number')
    expect(placement.width).toBeLessThanOrEqual(testCase.viewport.width - VIEWPORT_MARGIN * 2)
    const width = effectiveMenuWidth(placement, chartSource)
    expect(width, 'the rendered box must be narrower than the stylesheet width').toBeLessThan(MENU_WIDTH)
    expect(placement.left).toBeGreaterThanOrEqual(VIEWPORT_MARGIN)
    expect(placement.left + width).toBeLessThanOrEqual(testCase.viewport.width - VIEWPORT_MARGIN)
  })

  it('writes the clamped menu width into the menu style so the rendered box follows the clamp', () => {
    expect(paneMenuStyleSource(chartSource)).toMatch(/width:\s*placement\.width\s*\+\s*'px'/)
  })

  it('keeps a menu whose anchor is entirely below the viewport inside the viewport', () => {
    const testCase = CLAMP_CASES[7]!
    const placement = paneLayout.clampPaneMenuToViewport(testCase.viewport, testCase.anchor, testCase.size)
    expect(placement.top).toBeGreaterThanOrEqual(VIEWPORT_MARGIN)
    expect(placement.top + placement.maxHeight).toBeLessThanOrEqual(testCase.viewport.height - VIEWPORT_MARGIN)
    expect(placement.maxHeight).toBeGreaterThan(0)
  })

  it('keeps the menu usable in a viewport shorter than the minimum menu height', () => {
    const testCase = CLAMP_CASES[8]!
    const placement = paneLayout.clampPaneMenuToViewport(testCase.viewport, testCase.anchor, testCase.size)
    expect(placement.top).toBeGreaterThanOrEqual(VIEWPORT_MARGIN)
    expect(placement.top + placement.maxHeight).toBeLessThanOrEqual(testCase.viewport.height - VIEWPORT_MARGIN)
    expect(placement.maxHeight).toBeGreaterThan(0)
  })

  it('flips a bottom-edge menu above the button instead of hanging out of the viewport', () => {
    const testCase = CLAMP_CASES[1]!
    const placement = paneLayout.clampPaneMenuToViewport(testCase.viewport, testCase.anchor, testCase.size)
    expect(placement.flipped).toBe(true)
    expect(placement.top + placement.maxHeight).toBeLessThanOrEqual(testCase.anchor.top)
  })

  it('rejects the legacy unclamped placement that made the overflow unreachable', () => {
    const testCase = CLAMP_CASES[1]!
    const legacy = { left: testCase.anchor.left, top: testCase.anchor.bottom + LEGACY_DROP_OFFSET, maxHeight: MENU_MAX_HEIGHT }
    expect(legacy.top + legacy.maxHeight).toBeGreaterThan(testCase.viewport.height - VIEWPORT_MARGIN)
    const placement = paneLayout.clampPaneMenuToViewport(testCase.viewport, testCase.anchor, testCase.size)
    expect(placement.top + placement.maxHeight).toBeLessThanOrEqual(testCase.viewport.height - VIEWPORT_MARGIN)
  })

  it('keeps every option reachable by scrolling when the content is taller than the clamped box', () => {
    const testCase = CLAMP_CASES[1]!
    const placement = paneLayout.clampPaneMenuToViewport(testCase.viewport, testCase.anchor, testCase.size)
    // 滚动容器整体落在视口内 → 可滚到的内容末端也落在视口内（越界段不再是死区）。
    expect(placement.top).toBeGreaterThanOrEqual(VIEWPORT_MARGIN)
    expect(placement.top + placement.maxHeight).toBeLessThanOrEqual(testCase.viewport.height - VIEWPORT_MARGIN)
    expect(testCase.size.height - placement.maxHeight).toBeGreaterThan(0)
  })

  it('locks the shared clamp constants against the stylesheet geometry', () => {
    expect(paneLayout.PANE_MENU_WIDTH).toBe(MENU_WIDTH)
    expect(paneLayout.PANE_MENU_MAX_HEIGHT).toBe(MENU_MAX_HEIGHT)
    expect(paneLayout.PANE_MENU_VIEWPORT_MARGIN).toBe(VIEWPORT_MARGIN)
    const menu = cssRule(chartSource, '.pane-selector-menu')
    expect(menu).toMatch(/width:\s*248px/)
    expect(menu).toMatch(/max-height:\s*340px/)
  })
})

describe('pane menu render contract', () => {
  it('renders each menu option on a single line and keeps the note as a hover title', () => {
    const template = templateBlock(chartSource)
    expect(template).not.toMatch(/<small/)
    const buttons = template.match(/<button v-for="option in [^"]+"[\s\S]*?<\/button>/g) ?? []
    expect(buttons.length).toBeGreaterThanOrEqual(2)
    for (const button of buttons) {
      // 单行：勾选位 + 名称，第二行描述改为悬停提示
      expect(button).not.toMatch(/<small/)
      expect(button).toMatch(/class="pane-menu-check"/)
      expect(button).toMatch(/class="pane-menu-name"/)
      expect(button).toMatch(/:title="option\.note"/)
      // 「已在副图 N · 选择后交换」语义：used 样式仍在（降色 + 悬停提示）
      expect(button).toMatch(/used: option\.usedIn !== undefined/)
    }
  })

  it('keeps the used-in-pane exchange semantics and the add-menu filter', () => {
    expect(chartSource).toMatch(/usedIn\?: number/)
    expect(chartSource).toMatch(/used: option\.usedIn !== undefined/)
    expect(chartSource).toMatch(/option\.usedIn === undefined/)
    expect(chartSource).toMatch(/已在副图 /)
  })

  it('stacks the open menu above the sibling pane selector buttons', () => {
    const menu = cssRule(chartSource, '.pane-selector-menu')
    const button = cssRule(chartSource, '.pane-selector-button')
    const menuZ = /z-index:\s*(\d+)/.exec(menu)
    const buttonZ = /z-index:\s*(\d+)/.exec(button)
    expect(menuZ, 'the open menu must declare an explicit z-index').not.toBeNull()
    expect(buttonZ, 'the selector button must declare an explicit z-index').not.toBeNull()
    expect(Number(menuZ![1])).toBeGreaterThan(Number(buttonZ![1]))
  })

  it('uses a smaller font in the menu than on the selector button and never below 11px', () => {
    const button = cssRule(chartSource, '.pane-selector-button')
    const name = cssRule(chartSource, '.pane-menu-name')
    expect(button).toMatch(/font-size:\s*var\(--font-size-sm\)/)
    expect(name).toMatch(/font-size:\s*var\(--font-size-xs\)/)
    const xs = Number(/--font-size-xs:\s*(\d+)px/.exec(tokensSource)![1])
    const sm = Number(/--font-size-sm:\s*(\d+)px/.exec(tokensSource)![1])
    expect(xs).toBeGreaterThanOrEqual(FONT_FLOOR_PX)
    expect(sm).toBeGreaterThanOrEqual(FONT_FLOOR_PX)
    expect(xs).toBeLessThan(sm)
  })

  it('keeps the pane selector contract locked by frontend-contract.test.ts', () => {
    expect(chartSource).toMatch(/class="pane-selector-button"[^>]*aria-haspopup="menu"/)
    expect(chartSource).toMatch(/role="menuitemradio"/)
    expect(chartSource).toMatch(/BUILTIN_SUB_INDICATORS/)
    expect(chartSource).toMatch(/selectMainIndicator\(/)
    expect(chartSource).toMatch(/selectSubIndicator\(/)
    expect(cssRule(chartSource, '.pane-selector-button')).toMatch(/max-width:\s*136px/)
    expect(chartSource).toMatch(/left: Math\.max\(4, rect\.left \+ 6\)/)
    expect(chartSource).toMatch(/paneSelectorLegendOffset\(Math\.max\(\.\.\.widths\)/)
    expect(chartSource).toMatch(/watch\(paneSelectors, \(\) => \{ syncLegendOffsetWithButtons\(\) \}, \{ flush: 'post' \}\)/)
  })
})

describe('pane menu clamp wiring', () => {
  it('positions the menu with the shared clamp function instead of scattered magic numbers', () => {
    expect(chartSource).toMatch(/import \{[^}]*clampPaneMenuToViewport[^}]*\} from '\.\.\/chartPaneLayout'/)
    expect(chartSource).toMatch(/clampPaneMenuToViewport\(/)
    expect(chartSource).toMatch(/window\.innerWidth/)
    expect(chartSource).toMatch(/window\.innerHeight/)
    expect(chartSource).toMatch(/getBoundingClientRect\(\)/)
  })

  it('positions the open menu against the viewport so clamped coordinates are viewport coordinates', () => {
    expect(cssRule(chartSource, '.pane-selector-menu')).toMatch(/position:\s*fixed/)
    expect(chartSource).not.toMatch(/\.pane-add-menu \{[^}]*bottom/)
  })

  it('keeps the fixed-positioned menu anchored to the viewport by teleporting it to body', () => {
    expect(cssRule(chartSource, '.pane-selector-menu')).toMatch(/position:\s*fixed/)
    const template = templateBlock(chartSource)
    const teleported = /<Teleport to="body">([\s\S]*?)<\/Teleport>/.exec(template)
    expect(teleported, 'the pane selector layer must be teleported to <body>').not.toBeNull()
    expect(teleported![1]).toMatch(/class="pane-selectors"/)
    // 固定定位的包含块：body/html 或菜单祖先层上的 transform/filter/will-change/contain 会接管
    // position:fixed 的包含块，钳制出来的视口坐标随之失准（菜单会相对祖先定位）。
    expect(rootElementContainingBlockDeclarations(globalStylesSource, 'styles.css')).toEqual([])
    expect(rootElementContainingBlockDeclarations(tokensSource, 'tokens.css')).toEqual([])
    for (const selector of ['.pane-selectors', '.pane-selector', '.pane-add-sub']) {
      expect(containingBlockDeclarations(cssRule(chartSource, selector), selector)).toEqual([])
    }
  })
})

/** 组件里量「所有窗格切换按钮实测最大右缘」的函数体（V14-PANE-02 水平净空口径）。 */
function paneSelectorMaxRightSource(source: string): string {
  const match = /function measuredPaneSelectorMaxRight\(\)[^{]*\{[\s\S]*?\n\}/.exec(source)
  if (!match) throw new Error('measuredPaneSelectorMaxRight function not found in KlineChart.vue')
  return match[0]
}

/** 组件里菜单定位函数（updatePaneMenuPlacement）的函数体。 */
function paneMenuPlacementSource(source: string): string {
  const match = /function updatePaneMenuPlacement\(\)[^{]*\{[\s\S]*?\n\}/.exec(source)
  if (!match) throw new Error('updatePaneMenuPlacement function not found in KlineChart.vue')
  return match[0]
}

/**
 * V14-PANE-02：指标切换菜单与窗格切换按钮的横向净空。
 * 独立 oracle（不取自实现）：切换按钮最宽 136px（frontend-contract.test.ts 锁定的样式），
 * 锚点间隙 4px（PANE_MENU_ANCHOR_GAP），视口边距 8px（既有钳制口径）。
 */
describe('pane menu horizontal clearance', () => {
  const CLEAR_VIEWPORT = { width: 1280, height: 720 }
  // 一个最宽（136px）的切换按钮：左缘 12、右缘 148。
  const CLEAR_ANCHOR = { left: 12, top: 100, right: 148, bottom: 122 }
  const CLEAR_SIZE = { width: MENU_WIDTH, height: 400, maxHeight: MENU_MAX_HEIGHT }
  const ANCHOR_GAP = 4

  it('keeps the menu left edge clear of the measured pane selector button edge', () => {
    // 净空左缘＝实测的切换按钮最大右缘＋锚点间隙；菜单左缘不得小于它。
    const clearLeft = CLEAR_ANCHOR.right + ANCHOR_GAP
    const placement = paneLayout.clampPaneMenuToViewport(CLEAR_VIEWPORT, CLEAR_ANCHOR, CLEAR_SIZE, { clearLeft })
    expect(placement.left).toBeGreaterThanOrEqual(clearLeft)
    // 净空后菜单仍须整体落在视口内（视口 1280 宽、菜单 248，放得下）。
    expect(placement.left).toBeGreaterThanOrEqual(VIEWPORT_MARGIN)
    expect(placement.left + placement.width).toBeLessThanOrEqual(CLEAR_VIEWPORT.width - VIEWPORT_MARGIN)
  })

  it('keeps the anchor-left placement unchanged when no selector clearance is given', () => {
    // 新参数可选：不给净空时缺省行为与今天逐字相同（菜单左缘＝锚点左缘）。
    const placement = paneLayout.clampPaneMenuToViewport(CLEAR_VIEWPORT, CLEAR_ANCHOR, CLEAR_SIZE)
    expect(placement.left).toBe(CLEAR_ANCHOR.left)
  })

  it('keeps the menu inside the viewport when the selector clearance does not fit', () => {
    // 视口 320px：净空位置放不下（两档边距之间只剩 304px，净空左缘 150 越界）→ 钳制优先，
    // 菜单左缘退回可用的最右位置，仍不越出视口。
    const viewport = { width: 320, height: 240 }
    const anchor = { left: 10, top: 10, right: 146, bottom: 32 }
    const clearLeft = 150
    const placement = paneLayout.clampPaneMenuToViewport(viewport, anchor, CLEAR_SIZE, { clearLeft })
    const width = effectiveMenuWidth(placement, chartSource)
    expect(placement.left).toBeLessThan(clearLeft)
    expect(placement.left).toBeGreaterThanOrEqual(VIEWPORT_MARGIN)
    expect(placement.left + width).toBeLessThanOrEqual(viewport.width - VIEWPORT_MARGIN)
  })

  it('ignores the selector clearance for a right aligned add-pane menu', () => {
    // 「＋副图」菜单保持右对齐（align:'right'），不套净空规则。
    const anchor = { left: 900, top: 100, right: 1000, bottom: 122 }
    const placement = paneLayout.clampPaneMenuToViewport(CLEAR_VIEWPORT, anchor, CLEAR_SIZE, { align: 'right', clearLeft: 1000 })
    expect(placement.left).toBe(anchor.right - CLEAR_SIZE.width)
  })

  it('passes the measured maximum selector button edge as the menu clearance', () => {
    const measure = paneSelectorMaxRightSource(chartSource)
    // 净空基准必须是「所有窗格切换按钮的实测最大右缘」（排除「＋副图」按钮），不是锚点自身右缘：
    // 按钮宽度可变（最宽 136px），窄按钮的右缘小于宽兄弟按钮，只按锚点算仍会压盖。
    expect(measure).toMatch(/querySelectorAll<HTMLElement>\('\.pane-selector-button:not\(\.pane-add-button\)'\)/)
    expect(measure).toMatch(/getBoundingClientRect\(\)\.right/)
    expect(measure).toMatch(/Math\.max\(\.\.\./)
    const placement = paneMenuPlacementSource(chartSource)
    // 量了必须用：定位函数真的取用实测最大右缘。
    expect(placement).toMatch(/measuredPaneSelectorMaxRight\(\)/)
    const lines = placement.split(/\r?\n/)
    const measuredLine = lines.find(line => line.includes('measuredPaneSelectorMaxRight()')) ?? ''
    const measuredName = /const (\w+) =/.exec(measuredLine)?.[1]
    expect(measuredName, 'the placement must take the measured maximum right edge').toBeTruthy()
    // 菜单左缘＝实测最大右缘＋锚点间隙；净空作为可选参数交给钳制函数。
    // 菜单左缘＝实测最大右缘＋锚点间隙（同一行里推导：间隙加在实测值上）。
    const clearLine = lines.find(line => line.includes('const clearLeft =')) ?? ''
    const clearParts = clearLine.split('+').map(part => part.trim())
    expect(clearParts.length).toBeGreaterThanOrEqual(2)
    expect(clearParts[clearParts.length - 1]).toBe('PANE_MENU_ANCHOR_GAP')
    expect(clearParts[0]).toContain(measuredName ?? '')
    expect(placement).toMatch(/clampPaneMenuToViewport\([\s\S]*?clearLeft/)
  })

  it('keeps the add-pane menu right aligned without the selector clearance', () => {
    const placement = paneMenuPlacementSource(chartSource)
    expect(placement).toMatch(/isAddMenu = menuEl\.classList\.contains\('pane-add-menu'\)/)
    expect(placement).toMatch(/align: isAddMenu \? 'right' : 'left'/)
    // 「＋副图」菜单不参与净空量测（它在图表右下角，右对齐）。
    expect(placement).toMatch(/isAddMenu \? null : measuredPaneSelectorMaxRight\(\)/)
  })
})