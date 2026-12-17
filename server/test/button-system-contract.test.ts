import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * V14-BTN-01 按钮体系统一（中性主操作与次按钮）契约。
 *
 * 口径来源：
 * - 用户 2026-12-06 验收反馈（启动页"建议先更新日线数据"弹窗：主按钮 26px/600、次按钮 37px/400）；
 * - TrainingSettings.vue:1277 UIUX-B2 既有口径「下单买入按钮的涨色语义不再用于'保存'这类中性主操作，改 accent 填充」；
 * - tokens.css 的 --control-h-* / --font-size-* / --font-weight-* / --color-accent-fill。
 *
 * 断言用迷你 CSS 级联解析器求"生效值"（而不是匹配写法形状）：
 * 同一动作行内主操作与次按钮的生效高度、字号、字重必须相等——
 * 把实现改回旧写法（主按钮 26px、次按钮 37px/400）必然变红。
 *
 * 解析器口径（V14-BTN-01 审查修复项 I1/I3；第二轮修复 F-1/F-5）：
 * - 容器上下文用「祖先类集合」表达，且选择器的全部祖先约束都命中才算适用；
 *   否则无法区分「TrainingSettings 的 .settings-actions」与「MigrationInlineWizard 的 .settings-actions」。
 * - 上下文必须是该行在真实 DOM 里的**完整祖先链**（含遮罩层与面板层）：
 *   选择器一旦带上上下文没覆盖的祖先类，整条规则会被静默跳过 → 浏览器里真实生效的违规不被检出
 *   （第二轮修复 F-1：`.settings-panel .settings-actions .ghost-button` 曾在补全前被整体跳过）。
 * - !important 单独置权（作者样式里 !important 压过更高权重的普通声明）。
 * - at-rule（@media/@supports）内的声明不再整块丢弃：默认视口口径仍只取普通规则，
 *   但 at-rule 内针对动作行容器的按钮几何声明会被单独检出并断言为空；
 *   守卫范围含全局 styles.css 与**组件 <style> 块**（第二轮修复 F-5，只读扫描，不改任何组件）。
 */

const stylesPath = new URL('../../web/src/styles.css', import.meta.url)
const webSrcDir = new URL('../../web/src/', import.meta.url)
const webSrcRoot = fileURLToPath(webSrcDir)
const tokensPath = new URL('../../web/src/tokens.css', import.meta.url)
const launcherPath = new URL('../../web/src/views/Launcher.vue', import.meta.url)
const trainingPath = new URL('../../web/src/views/Training.vue', import.meta.url)
const settingsPath = new URL('../../web/src/components/TrainingSettings.vue', import.meta.url)
const exportComparePath = new URL('../../web/src/components/FormulaExportCompare.vue', import.meta.url)
const wizardPath = new URL('../../web/src/components/MigrationInlineWizard.vue', import.meta.url)

/**
 * 动作行上下文＝该行在真实 DOM 里的**完整祖先链**（第二轮修复 F-1）。
 * 解析器要求选择器的全部祖先约束都出现在上下文里，上下文少一层 →
 * 带祖先类限定作用域的规则被静默跳过 → 浏览器里真实生效的违规漏检。
 * 链条来源（组件模板实测行号）：
 * - 面板行   .settings-mask > .settings-panel.training-settings-panel > .settings-actions（TrainingSettings.vue:978/979）
 * - 迁移向导 .settings-mask > .settings-panel.migration-wizard-panel > .settings-actions（MigrationInlineWizard.vue:142/143）
 * - 确认弹窗 .settle-mask > .settle-panel.data-confirm-panel > .data-confirm-actions（Launcher.vue:870/871/878）
 * - 结算弹窗 .settle-mask > .settle-panel > .settle-actions（Training.vue:1596/1597/1616）
 * - 交易行   .trade-panel > .trade-actions（Training.vue:1421/1465）
 */
const PANEL_ROW_CONTEXT = ['settings-mask', 'settings-panel', 'training-settings-panel', 'settings-actions']
const WIZARD_ROW_CONTEXT = ['settings-mask', 'settings-panel', 'migration-wizard-panel', 'settings-actions']
const CONFIRM_ROW_CONTEXT = ['settle-mask', 'settle-panel', 'data-confirm-panel', 'data-confirm-actions']
const SETTLE_ROW_CONTEXT = ['settle-mask', 'settle-panel', 'settle-actions']
const TRADE_ROW_CONTEXT = ['trade-panel', 'trade-actions']

/* ------------------------------------------------------------------ *
 * 迷你 CSS 级联解析：只覆盖本契约用到的规则形态
 * （普通类规则 + 后代组合；@media/@supports 整块跳过——
 *   契约断言的是默认视口下的基础几何）
 * ------------------------------------------------------------------ */

interface Rule {
  selector: string
  decls: Record<string, string>
  /** 带 !important 的属性名（作者样式里 !important 压过普通声明） */
  important: Set<string>
  specificity: number
  order: number
  /** 该规则是否位于 at-rule（@media/@supports）内部 */
  inAtRule?: boolean
  /** 所在 at-rule 的条件文本 */
  atPrelude?: string
}

interface ParseOptions {
  /** 是否把 at-rule（@media/@supports）内部的规则也解析进来（默认否） */
  includeAtRules?: boolean
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}
/** 去掉 @media/@supports/@keyframes 等块规则与 @import 等语句型 at-rule */
function stripAtRules(css: string): string {
  let out = ''
  let i = 0
  while (i < css.length) {
    const at = css.indexOf('@', i)
    if (at < 0) {
      out += css.slice(i)
      break
    }
    out += css.slice(i, at)
    const semi = css.indexOf(';', at)
    const brace = css.indexOf('{', at)
    if (brace >= 0 && (semi < 0 || brace < semi)) {
      let depth = 0
      let j = brace
      for (; j < css.length; j += 1) {
        if (css[j] === '{') depth += 1
        else if (css[j] === '}') {
          depth -= 1
          if (depth === 0) {
            j += 1
            break
          }
        }
      }
      i = j
    } else {
      i = semi < 0 ? css.length : semi + 1
    }
  }
  return out
}
function specificityOf(selector: string): number {
  let ids = 0
  let classes = 0
  let types = 0
  for (const part of selector.split(/\s+/).filter(Boolean)) {
    ids += (part.match(/#/g) || []).length
    classes += (part.match(/\./g) || []).length
    classes += (part.match(/\[/g) || []).length
    classes += (part.match(/:/g) || []).length
    if (/^[a-zA-Z][\w-]*/.test(part)) types += 1
  }
  return ids * 100 + classes * 10 + types
}
function scopedStyleOf(vueSource: string): string {
  const m = vueSource.match(/<style[^>]*\bscoped\b[^>]*>([\s\S]*?)<\/style>/)
  return m ? m[1] : ''
}
interface AtBlock {
  /** at-rule 条件文本（如 @media (max-height: 780px)） */
  prelude: string
  /** at-rule 块内的规则文本 */
  body: string
}

/** 取出所有带块规则的 at-rule（@media/@supports 等），供 at-rule 内声明的保守断言使用 */
function atRuleBlocks(css: string): AtBlock[] {
  const blocks: AtBlock[] = []
  let i = 0
  while (i < css.length) {
    const at = css.indexOf('@', i)
    if (at < 0) break
    const semi = css.indexOf(';', at)
    const brace = css.indexOf('{', at)
    if (brace >= 0 && (semi < 0 || brace < semi)) {
      let depth = 0
      let j = brace
      for (; j < css.length; j += 1) {
        if (css[j] === '{') depth += 1
        else if (css[j] === '}') {
          depth -= 1
          if (depth === 0) {
            j += 1
            break
          }
        }
      }
      blocks.push({ prelude: css.slice(at, brace).trim(), body: css.slice(brace + 1, j - 1) })
      i = j
    } else {
      i = semi < 0 ? css.length : semi + 1
    }
  }
  return blocks
}

/** 解析一层规则（不含 at-rule 语义）：!important 单独置权，值里剥掉标记 */
function parsePlainRules(
  css: string,
  scoped: boolean,
  orderStart: number,
): { rules: Rule[]; nextOrder: number } {
  const rules: Rule[] = []
  let order = orderStart
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(css)) !== null) {
    const decls: Record<string, string> = {}
    const important = new Set<string>()
    for (const part of m[2].split(';')) {
      const idx = part.indexOf(':')
      if (idx < 0) continue
      const prop = part.slice(0, idx).trim()
      let value = part.slice(idx + 1).trim()
      if (!prop) continue
      // !important 单独置权：标记从值里剥掉，标记本身记进 important 集合
      if (/!\s*important$/i.test(value)) {
        important.add(prop)
        value = value.replace(/!\s*important$/i, '').trim()
      }
      decls[prop] = value
    }
    for (const selector of m[1].split(',').map(s => s.trim()).filter(Boolean)) {
      rules.push({
        selector,
        decls,
        important,
        specificity: specificityOf(selector) + (scoped ? 10 : 0),
        order: order++,
      })
    }
  }
  return { rules, nextOrder: order }
}

function parseRules(
  css: string,
  scoped: boolean,
  orderStart: number,
  options?: ParseOptions,
): { rules: Rule[]; nextOrder: number } {
  // 默认视口口径：at-rule 整块不进级联（契约只断言默认视口的基础几何）
  const plain = options?.includeAtRules ? stripAtRules(css) : css
  const base = parsePlainRules(plain, scoped, orderStart)
  const rules = base.rules
  let order = base.nextOrder
  if (options?.includeAtRules) {
    // at-rule 内的规则单独收进来并打标（不进级联，只供保守断言用）
    for (const block of atRuleBlocks(css)) {
      const inner = parsePlainRules(block.body, scoped, order)
      for (const rule of inner.rules) {
        rule.inAtRule = true
        rule.atPrelude = block.prelude
        rules.push(rule)
      }
      order = inner.nextOrder
    }
  }
  return { rules, nextOrder: order }
}
interface Compound {
  classes: string[]
  hasPseudo: boolean
  pureClass: boolean
}

function compoundsOf(selector: string): Compound[] {
  return selector
    .split(/\s*[>+~]\s*|\s+/)
    .filter(Boolean)
    .map(part => {
      const classes = (part.match(/\.[A-Za-z0-9_-]+/g) || []).map(c => c.slice(1))
      const hasPseudo = part.includes(':')
      const pureClass = classes.length > 0 && !hasPseudo && !/^[a-zA-Z]/.test(part)
      return { classes, hasPseudo, pureClass }
    })
}

/**
 * 规则是否作用于「祖先上下文 context 内的 elementClass 元素」。
 * context 为 null 时，只取无容器约束的规则（基础类）；
 * 否则要求选择器的全部祖先约束都在 context 里（祖先链必须整体成立）。
 */
function appliesInContext(rule: Rule, elementClass: string, context: string[] | null): boolean {
  const compounds = compoundsOf(rule.selector)
  let elementIndex = -1
  for (let i = compounds.length - 1; i >= 0; i -= 1) {
    if (compounds[i].classes.includes(elementClass)) {
      elementIndex = i
      break
    }
  }
  if (elementIndex < 0) return false
  // 元素组合器上的伪类（:hover/:disabled 等）是状态态规则，不计入基础几何
  if (compounds[elementIndex].hasPseudo) return false
  const constraints = compounds.slice(0, elementIndex).filter(c => c.pureClass)
  if (context === null) return constraints.length === 0
  if (constraints.length === 0) return true
  return constraints.every(c => c.classes.some(cls => context.includes(cls)))
}

/**
 * 生效值：先比 !important（作者样式里 !important 压过普通声明），
 * 再比选择器权重，最后比源码顺序。
 */
function effectiveValue(
  rules: Rule[],
  prop: string,
  elementClass: string,
  context: string[] | null,
): string | undefined {
  let best: { value: string; important: boolean; specificity: number; order: number } | undefined
  for (const rule of rules) {
    if (!appliesInContext(rule, elementClass, context)) continue
    const value = rule.decls[prop]
    if (value === undefined) continue
    const isImportant = rule.important.has(prop)
    if (
      !best ||
      (isImportant && !best.important) ||
      (isImportant === best.important && (
        rule.specificity > best.specificity ||
        (rule.specificity === best.specificity && rule.order > best.order)
      ))
    ) {
      best = { value, important: isImportant, specificity: rule.specificity, order: rule.order }
    }
  }
  return best?.value
}

/** 读取 tokens.css 的 :root 变量（浅色主题；暗色经 token 翻转，不需要单独取值） */
function rootTokens(css: string): Map<string, string> {
  const tokens = new Map<string, string>()
  const stripped = stripAtRules(stripComments(css))
  const re = /:root\s*\{([^}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(stripped)) !== null) {
    for (const part of m[1].split(';')) {
      const idx = part.indexOf(':')
      if (idx < 0) continue
      const name = part.slice(0, idx).trim()
      const value = part.slice(idx + 1).trim()
      if (name.startsWith('--')) tokens.set(name, value)
    }
  }
  return tokens
}

function resolveToken(value: string, tokens: Map<string, string>): string {
  const trimmed = value.trim()
  const tokenRef = trimmed.match(/^var\(\s*(--[A-Za-z0-9_-]+)\s*\)$/)
  if (!tokenRef) return trimmed
  return tokens.get(tokenRef[1]) ?? trimmed
}

/** 长度值（px）→ 数值 */
function pxOf(value: string | undefined, tokens: Map<string, string>): number | undefined {
  if (value === undefined) return undefined
  const px = resolveToken(value, tokens).trim().match(/^(-?[\d.]+)px$/)
  return px ? Number(px[1]) : undefined
}

/** 无单位数值（字重）→ 数值 */
function numberOf(value: string | undefined, tokens: Map<string, string>): number | undefined {
  if (value === undefined) return undefined
  const raw = resolveToken(value, tokens).trim()
  const num = raw.match(/^(-?[\d.]+)$/)
  return num ? Number(num[1]) : undefined
}
interface Geometry {
  heightValue: string | undefined
  minHeightValue: string | undefined
  height: number
  fontSizeValue: string | undefined
  fontSize: number | undefined
  fontWeightValue: string | undefined
  fontWeight: number | undefined
  background: string | undefined
}

function geometryOf(
  rules: Rule[],
  elementClass: string,
  context: string[] | null,
  tokens: Map<string, string>,
): Geometry {
  const heightValue = effectiveValue(rules, 'height', elementClass, context)
  const minHeightValue = effectiveValue(rules, 'min-height', elementClass, context)
  const fontSizeValue = effectiveValue(rules, 'font-size', elementClass, context)
  const fontWeightValue = effectiveValue(rules, 'font-weight', elementClass, context)
  const height = pxOf(heightValue, tokens) ?? 0
  const minHeight = pxOf(minHeightValue, tokens) ?? 0
  return {
    heightValue,
    minHeightValue,
    height: Math.max(height, minHeight),
    fontSizeValue,
    fontSize: pxOf(fontSizeValue, tokens),
    fontWeightValue,
    fontWeight: numberOf(fontWeightValue, tokens),
    background: effectiveValue(rules, 'background', elementClass, context),
  }
}

function countOccurrences(source: string, needle: string): number {
  return source.split(needle).length - 1
}

function buttonTagWith(source: string, needle: string): string {
  const re = /<button\b[\s\S]*?>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(source)) !== null) {
    if (m[0].includes(needle)) return m[0]
  }
  return ''
}

/** 取包含 marker 的那条规则的选择器组原文（逗号并列的全部选择器） */
function cssRuleGroup(css: string, marker: string): string {
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(css)) !== null) {
    if ((m[1] + '{' + m[2] + '}').includes(marker)) return m[1].trim()
  }
  return ''
}

/** 动作行容器类（面板行 / 弹窗行） */
const ROW_CONTAINERS = ['settle-actions', 'data-confirm-actions', 'settings-actions']
/** 动作行内的按钮类 */
const ROW_BUTTONS = ['trade-action', 'primary-action', 'ghost-button']
/** 几何属性（统一几何口径只看这四项） */
const GEOMETRY_PROPS = ['height', 'min-height', 'font-size', 'font-weight']

/**
 * 找出 at-rule 内针对「动作行容器里的按钮」的几何声明——
 * 这类声明在默认视口口径之外生效（短视口等），会让契约的默认视口结论失真。
 * 容器之外的按钮声明只有带 !important 时才会压过容器级规则，同样禁止。
 */
function atRuleGeometryViolations(
  rules: Rule[],
  containers: string[],
  buttons: string[],
  props: string[],
): string[] {
  const out: string[] = []
  for (const rule of rules) {
    if (!rule.inAtRule) continue
    const compoundClasses = compoundsOf(rule.selector).map(c => c.classes)
    const hasContainer = compoundClasses.some(cs => cs.some(c => containers.includes(c)))
    const hasButton = compoundClasses.some(cs => cs.some(c => buttons.includes(c)))
    if (!hasButton) continue
    for (const prop of props) {
      const value = rule.decls[prop]
      if (value === undefined) continue
      if (!hasContainer && !rule.important.has(prop)) continue
      out.push(`${rule.atPrelude ?? ''} ${rule.selector} { ${prop}: ${value} }`)
    }
  }
  return out
}

/** 取组件内全部 <style> 块（scoped 与非 scoped 都算：非 scoped 同样是注入文档的全局样式） */
function styleBlocksOf(vueSource: string): string[] {
  const blocks: string[] = []
  const re = /<style[^>]*>([\s\S]*?)<\/style>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(vueSource)) !== null) blocks.push(m[1])
  return blocks
}

/** 递归收集 web/src 下的全部 .vue 文件（只读扫描，不修改任何组件文件） */
async function listVueFiles(dir: URL): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const child = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir)
    if (entry.isDirectory()) out.push(...(await listVueFiles(child)))
    else if (entry.name.endsWith('.vue')) out.push(fileURLToPath(child))
  }
  return out
}

/**
 * 组件 <style> 块里的 at-rule 几何声明守卫（第二轮修复 F-5）。
 * 只读扫描：把组件样式与全局 styles.css 一并纳入 at-rule 违规检测范围，
 * 避免「违规藏进组件 scoped 样式的 @media」这一盲区。
 */
async function componentAtRuleGuard(): Promise<{
  files: number
  blocks: number
  atRuleRules: number
  violations: string[]
}> {
  const files = await listVueFiles(webSrcDir)
  const violations: string[] = []
  let blocks = 0
  let atRuleRules = 0
  for (const file of files) {
    const source = await readFile(file, 'utf8')
    for (const block of styleBlocksOf(source)) {
      blocks += 1
      const rules = parseRules(stripComments(block), false, 0, { includeAtRules: true }).rules
      atRuleRules += rules.filter(r => r.inAtRule === true).length
      for (const v of atRuleGeometryViolations(rules, ROW_CONTAINERS, ROW_BUTTONS, GEOMETRY_PROPS)) {
        violations.push(`${file.replace(webSrcRoot, '')} :: ${v}`)
      }
    }
  }
  return { files: files.length, blocks, atRuleRules, violations }
}

describe('V14-BTN-01 按钮体系统一（中性主操作与次按钮）', () => {
  it('弹窗动作行内主操作与次按钮的生效高度、字号、字重一致（统一几何只走容器级覆盖）', async () => {
    const styles = await readFile(stylesPath, 'utf8')
    const tokens = await readFile(tokensPath, 'utf8')
    const launcher = await readFile(launcherPath, 'utf8')
    const training = await readFile(trainingPath, 'utf8')
    const tokenMap = rootTokens(tokens)
    const globalRules = parseRules(stripAtRules(stripComments(styles)), false, 0).rules

    const dialogRows = [
      {
        name: '启动页确认弹窗 .data-confirm-actions',
        context: CONFIRM_ROW_CONTEXT,
        component: launcher,
      },
      {
        name: '训练结算/揭示弹窗 .settle-actions',
        context: SETTLE_ROW_CONTEXT,
        component: training,
      },
    ]

    for (const row of dialogRows) {
      const rules = [
        ...globalRules,
        ...parseRules(stripAtRules(stripComments(scopedStyleOf(row.component))), true, 10_000).rules,
      ]
      const primary = geometryOf(rules, 'primary-action', row.context, tokenMap)
      const secondary = geometryOf(rules, 'ghost-button', row.context, tokenMap)

      // 同行主/次按钮几何一致（高度/字号/字重）
      expect(primary.height, row.name + ' 主次按钮高度不一致').toBe(secondary.height)
      expect(primary.fontSize, row.name + ' 主次按钮字号不一致').toBe(secondary.fontSize)
      expect(primary.fontWeight, row.name + ' 主次按钮字重不一致').toBe(secondary.fontWeight)

      // 统一后的几何值走 token（不硬编码）
      expect(primary.heightValue, row.name + ' 动作行高度未走 token').toMatch(/^var\(--/)
      expect(primary.fontSizeValue, row.name + ' 动作行字号未走 token').toMatch(/^var\(--/)
      expect(primary.fontWeightValue, row.name + ' 动作行字重未走 token').toMatch(/^var\(--/)

      // 弹窗动作行高度钉在 --control-h-lg（36px），与 .settle-actions 既值一致
      expect(primary.height, row.name + ' 动作行高度不是 36px').toBe(36)
      expect(primary.fontSize, row.name + ' 动作行字号不是 13px').toBe(13)
      expect(primary.fontWeight, row.name + ' 动作行字重不是 600').toBe(600)
    }
  })

  it('面板动作行（设置面板 .settings-actions）内主操作与次按钮几何一致，高度仍为 26px 基线', async () => {
    const styles = await readFile(stylesPath, 'utf8')
    const tokens = await readFile(tokensPath, 'utf8')
    const settings = await readFile(settingsPath, 'utf8')
    const tokenMap = rootTokens(tokens)
    const rules = [
      ...parseRules(stripAtRules(stripComments(styles)), false, 0).rules,
      ...parseRules(stripAtRules(stripComments(scopedStyleOf(settings))), true, 10_000).rules,
    ]
    const context = PANEL_ROW_CONTEXT
    const primary = geometryOf(rules, 'primary-action', context, tokenMap)
    const secondary = geometryOf(rules, 'ghost-button', context, tokenMap)

    expect(primary.height, '设置面板动作行主次按钮高度不一致').toBe(secondary.height)
    expect(primary.fontSize, '设置面板动作行主次按钮字号不一致').toBe(secondary.fontSize)
    expect(primary.fontWeight, '设置面板动作行主次按钮字重不一致').toBe(secondary.fontWeight)
    expect(primary.height, '设置面板动作行高度不再是 26px 基线').toBe(26)
    expect(primary.fontSize, '设置面板动作行字号不是 13px').toBe(13)
    expect(primary.fontWeight, '设置面板动作行字重不是 600').toBe(600)
  })
  it('确认/保存/更新类中性主操作不再借用交易面板买键类（trade-action buy）', async () => {
    const launcher = await readFile(launcherPath, 'utf8')
    const training = await readFile(trainingPath, 'utf8')
    const settings = await readFile(settingsPath, 'utf8')
    const exportCompare = await readFile(exportComparePath, 'utf8')

    // 启动页确认弹窗：主按钮改中性主操作
    expect(buttonTagWith(launcher, '@click="confirmUpdateFirst"')).toContain('class="primary-action"')
    expect(countOccurrences(launcher, 'class="trade-action buy"')).toBe(0)

    // 训练页：三个模态主操作改中性主操作；买键仍留一处
    expect(countOccurrences(training, 'class="trade-action buy"')).toBe(1)
    expect(countOccurrences(training, 'class="primary-action"')).toBe(3)
    expect(buttonTagWith(training, '@click="confirmEnd"')).toContain('class="primary-action"')
    expect(buttonTagWith(settings, '@click="saveDataDir"')).toContain('class="primary-action"')
    expect(buttonTagWith(settings, '@click="saveTdxPath"')).toContain('class="primary-action"')
    expect(buttonTagWith(settings, '@click="startUpdateApply"')).toContain('class="primary-action"')
    expect(countOccurrences(settings, 'class="trade-action buy"')).toBe(0)

    // 公式导出对照：提交按钮改中性主操作
    expect(buttonTagWith(exportCompare, 'type="submit"')).toContain('class="primary-action"')
    expect(countOccurrences(exportCompare, 'class="trade-action buy"')).toBe(0)
  })

  it('中性主操作底色走 accent 填充 token，不使用涨红语义', async () => {
    const styles = await readFile(stylesPath, 'utf8')
    const tokens = await readFile(tokensPath, 'utf8')
    const tokenMap = rootTokens(tokens)
    const rules = parseRules(stripAtRules(stripComments(styles)), false, 0).rules
    const primary = geometryOf(rules, 'primary-action', null, tokenMap)

    expect(primary.background).toBe('var(--color-accent-fill)')
    expect(primary.background).not.toBe('var(--color-up-fill)')
    expect(tokens).toMatch(/--color-accent-fill: #24697a;/)
    // 暗色主题经 token 翻转（不做 body.dark 成对补写）
    expect(tokens).toMatch(/body\.dark \{[\s\S]*--color-accent-fill: #484848;/)
  })

  it('交易面板买卖键与涨跌色 token 完全不动', async () => {
    const styles = await readFile(stylesPath, 'utf8')
    const tokens = await readFile(tokensPath, 'utf8')
    const training = await readFile(trainingPath, 'utf8')
    const tokenMap = rootTokens(tokens)
    const rules = [
      ...parseRules(stripAtRules(stripComments(styles)), false, 0).rules,
      ...parseRules(stripAtRules(stripComments(scopedStyleOf(training))), true, 10_000).rules,
    ]

    // 买键/卖键类名与文案保留
    expect(training).toMatch(/<button class="trade-action buy"[^>]*>买入</)
    expect(training).toMatch(/<button class="trade-action sell"[^>]*>卖出</)

    // 涨跌色 token 未变
    expect(tokens).toMatch(/--color-up-fill: #c95752;/)
    expect(tokens).toMatch(/--color-down-fill: #31937b;/)
    expect(styles).toMatch(/\.trade-action\.buy \{ background: var\(--color-up-fill\); \}/)
    expect(styles).toMatch(/\.trade-action\.sell \{ background: var\(--color-down-fill\); \}/)

    // 交易面板按钮排的几何不受动作行统一影响（仍是 26px 基线）
    const tradeRow = geometryOf(rules, 'trade-action', TRADE_ROW_CONTEXT, tokenMap)
    expect(tradeRow.height).toBe(26)
    expect(tradeRow.fontSize).toBe(13)
    expect(tradeRow.fontWeight).toBe(600)
  })

  it('基础按钮类高度未被改动（统一几何只走容器级覆盖）', async () => {
    const styles = await readFile(stylesPath, 'utf8')
    expect(styles).toMatch(/\.ghost-button \{[^}]*height: 26px/)
    expect(styles).toMatch(/\.trade-action \{[^}]*height: 26px/)
    expect(styles).toMatch(/\.primary-action \{[^}]*height: 26px/)
  })

  it('启动页确认弹窗的容器类名与两个按钮文案保留', async () => {
    const launcher = await readFile(launcherPath, 'utf8')
    expect(launcher).toMatch(/class="settle-panel data-confirm-panel"/)
    expect(launcher).toMatch(/>先更新数据</)
    expect(launcher).toMatch(/>仍要开始训练</)
  })
  it('共享按钮四态（过渡/焦点环/按压反馈）覆盖 .primary-action', async () => {
    const styles = await readFile(stylesPath, 'utf8')

    // 1) 过渡
    const transitionGroup = cssRuleGroup(styles, 'transition: background-color var(--motion-ui-fast)')
    expect(transitionGroup, '共享按钮过渡规则未找到').not.toBe('')
    expect(transitionGroup, '.primary-action 未纳入共享按钮过渡规则').toContain('.primary-action')

    // 2) 键盘焦点环
    const focusGroup = cssRuleGroup(styles, '.ghost-button:focus-visible, .advance-button:focus-visible')
    expect(focusGroup, '共享按钮焦点环规则未找到').not.toBe('')
    expect(focusGroup, '.primary-action 未纳入共享按钮焦点环规则').toContain('.primary-action:focus-visible')

    // 3) 按压反馈
    const activeGroup = cssRuleGroup(styles, '.ghost-button:active:not(:disabled), .advance-button:active')
    expect(activeGroup, '共享按钮按压反馈规则未找到').not.toBe('')
    expect(activeGroup, '.primary-action 未纳入共享按钮按压反馈规则').toContain('.primary-action:active')
  })

  it('面板动作行规则只作用于 TrainingSettings，不波及 MigrationInlineWizard 的动作行', async () => {
    const styles = await readFile(stylesPath, 'utf8')
    const tokens = await readFile(tokensPath, 'utf8')
    const settings = await readFile(settingsPath, 'utf8')
    const wizard = await readFile(wizardPath, 'utf8')
    const tokenMap = rootTokens(tokens)
    const globalRules = parseRules(stripAtRules(stripComments(styles)), false, 0).rules
    const settingsRules = parseRules(stripAtRules(stripComments(scopedStyleOf(settings))), true, 10_000).rules
    const wizardRules = parseRules(stripAtRules(stripComments(scopedStyleOf(wizard))), true, 20_000).rules

    // 面板动作行规则必须挂在 TrainingSettings 专属祖先类上；迁移向导不得带该类
    expect(settings, 'TrainingSettings 面板根缺少专属祖先类').toContain('training-settings-panel')
    expect(wizard, 'MigrationInlineWizard 不得携带 TrainingSettings 专属祖先类').not.toContain('training-settings-panel')

    // 迁移向导动作行的次按钮不得被本卡面板行规则波及（保持基础 12px/非加粗）
    const wizardGhost = geometryOf(
      [...globalRules, ...wizardRules],
      'ghost-button',
      WIZARD_ROW_CONTEXT,
      tokenMap,
    )
    expect(wizardGhost.fontSize, 'MigrationInlineWizard 动作行次按钮被本卡面板行规则波及').toBe(12)
    expect(wizardGhost.fontWeight, 'MigrationInlineWizard 动作行次按钮被本卡面板行规则波及').not.toBe(600)

    // 收窄后 TrainingSettings 自己的动作行仍满足 BTN-ROW-GEOMETRY
    const context = PANEL_ROW_CONTEXT
    const primary = geometryOf([...globalRules, ...settingsRules], 'primary-action', context, tokenMap)
    const secondary = geometryOf([...globalRules, ...settingsRules], 'ghost-button', context, tokenMap)
    expect(primary.height, '设置面板动作行主次按钮高度不一致').toBe(secondary.height)
    expect(primary.height, '设置面板动作行高度不再是 26px 基线').toBe(26)
    expect(primary.fontSize, '设置面板动作行主次按钮字号不一致').toBe(secondary.fontSize)
    expect(primary.fontWeight, '设置面板动作行主次按钮字重不一致').toBe(secondary.fontWeight)
  })
  it('解析器能识别 !important 覆盖（合成夹具）', () => {
    const css = [
      '.data-confirm-actions .ghost-button { height: 36px; min-height: 36px; }',
      '.x .y .data-confirm-actions .ghost-button { height: 99px; }',
      '.data-confirm-actions .ghost-button { height: 37px !important; }',
    ].join('\n')
    const rules = parseRules(stripAtRules(stripComments(css)), false, 0).rules
    const ghost = geometryOf(rules, 'ghost-button', ['data-confirm-actions'], new Map())
    // 作者样式里 !important 压过更高权重的普通声明
    expect(ghost.height, '!important 覆盖未被识别').toBe(37)
  })

  it('解析器能识别 at-rule 内的行容器按钮几何声明（合成夹具）', () => {
    const css = '@media (max-height: 780px) { .data-confirm-actions .ghost-button { height: 37px; } }'
    const rules = parseRules(stripComments(css), false, 0, { includeAtRules: true }).rules
    const violations = atRuleGeometryViolations(rules, ['data-confirm-actions'], ['ghost-button'], ['height'])
    expect(violations.length, 'at-rule 内的行容器按钮几何声明未被识别').toBe(1)
    expect(violations[0]).toContain('37px')
  })

  it('动作行按钮的几何声明不得藏在 at-rule 内（真实样式表守卫）', async () => {
    const styles = await readFile(stylesPath, 'utf8')
    const rules = parseRules(stripComments(styles), false, 0, { includeAtRules: true }).rules
    const atRuleRules = rules.filter(r => r.inAtRule === true)
    // 防空转：真实样式表里确有 at-rule，检测器必须真的看到了它们
    expect(atRuleRules.length, '真实样式表里的 at-rule 未被解析（检测器空转）').toBeGreaterThan(0)
    const violations = atRuleGeometryViolations(rules, ROW_CONTAINERS, ROW_BUTTONS, GEOMETRY_PROPS)
    expect(violations, '动作行按钮的几何声明出现在 at-rule 内').toEqual([])

    // 组件 <style> 块同样在守卫范围（第二轮修复 F-5：只读扫描，不改任何组件文件）
    const componentGuard = await componentAtRuleGuard()
    // 防空转：组件样式里确有 at-rule，检测器必须真的看到了它们
    expect(componentGuard.atRuleRules, '组件样式里的 at-rule 未被解析（检测器空转）').toBeGreaterThan(0)
    expect(componentGuard.violations, '动作行按钮的几何声明出现在组件样式的 at-rule 内').toEqual([])
  })
})
