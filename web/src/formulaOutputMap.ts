import { Lexer } from './formula-engine/lexer/Lexer'
import { TokenType } from './formula-engine/lexer/TokenType'
import { Parser } from './formula-engine/parser/Parser'
import { isFunctionCall, isNumberLiteral, isOutputDeclaration, isUnaryExpression, UnaryOperator, type Expression, type OutputDeclaration } from './formula-engine/parser/ast/nodes'
import { PLOT_DOWN_COLOR, PLOT_UP_COLOR, plotColor, plotOutputColors, type PlotStyle } from './formulaPlot'

/**
 * 输出声明（`名称:表达式`）在源码中的位置。
 * 中间变量（`名称:=表达式`）不是参数，不入图例。
 * 位置只来自词法器 Token 的行列（AST 没有位置字段，parser 不改）。
 */
export interface OutputDeclarationLocation {
  name: string
  /** 1 起的行号，与词法器 Token.line 一致。 */
  line: number
  /** 1 起的列号，与词法器 Token.column 一致。 */
  column: number
  /** 声明名在源码中的起始偏移（UTF-16）。 */
  from: number
  /** 声明名在源码中的结束偏移（不含）。 */
  to: number
}

/**
 * 图例角标的语义种类（模型只给语义，文案由界面给出）。
 * - bar-direction：柱体逐根按涨跌色着色（VOLSTICK/COLORSTICK）
 * - icon-direction：DRAWICON 的方向标记逐根取 1 或 2
 * - not-drawn：画布整条不绘制该项（不得给出画布上不会出现的颜色）
 */
export type PreviewLegendBadge = 'bar-direction' | 'icon-direction' | 'not-drawn'

/** 预览区参数图例项：颜色 + 名称 + 声明名在源码中的区间。 */
export interface PreviewParameter {
  name: string
  /**
   * 单色项：画布对该项实际使用的颜色。
   * 双色项：色块左半（涨色）。画布不绘制该项：null（不得给出画布上不会出现的颜色）。
   */
  color: string | null
  /** 双色项：色块两段 [涨色, 跌色]；单色项为 null。 */
  directionColors: readonly [string, string] | null
  /** 角标语义（文案由界面给出）；无角标为 null。 */
  badge: PreviewLegendBadge | null
  from: number
  to: number
  /** NODRAW 输出：画布不画它，只在图例里出现（与图表图例口径一致）。 */
  hidden: boolean
}

/** 求值结果里的输出线（结构上兼容 api.FormulaOutputLine）。 */
export interface PreviewOutputLine {
  name: string
  style?: PlotStyle
}

/**
 * 引擎会产出图元的函数：这类输出进 drawings、不进 outputs
 * （Interpreter.visitOutputDeclaration 的分流口径）。
 */
const DRAWING_FUNCTIONS = new Set([
  'DRAWTEXT', 'DRAWICON', 'DRAWNUMBER', 'STICKLINE', 'DRAWLINE', 'POLYLINE', 'DRAWBAND', 'DRAWKLINE',
  'DRAWTEXT_FIX', 'DRAWNUMBER_FIX',
])

/** 输出表达式的根节点是绘图函数，即视为绘图型输出。 */
function isDrawingExpression(expression: Expression): boolean {
  return isFunctionCall(expression) && DRAWING_FUNCTIONS.has(expression.name.toUpperCase())
}

/**
 * 画布着色模型：按源码静态推导，与求值结果无关，
 * 这样同一参数在「未求值 / 已求值」两态之间不会变色。
 *
 * - 数值型输出的层序号＝引擎 outputs 的下标＝plotLayers 的层序号（引擎按输出名去重）。
 * - 绘图型输出不进 outputs，画布把它画在最后一层上：自带色就用自带色，
 *   没有自带色就用最后一层（最后一个数值型输出）的线色。
 */
interface OutputColorModel {
  /** 输出名 → 源码里同名的输出声明（按出现次序）。 */
  declarations: Map<string, OutputDeclaration[]>
  /** 输出名 → 该数值型输出在画布上的层序号。 */
  layerIndex: Map<string, number>
  /** 输出名 → 该输出的样式（引擎取 ast.body 里第一个同名声明的 style）。 */
  layerStyle: Map<string, PlotStyle | undefined>
  /** 数值型输出个数（＝画布层数）。 */
  layerCount: number
  /** 最后一个数值型输出的样式：绘图型输出没有自带色时，画布就用它。 */
  lastLayerStyle: PlotStyle | undefined
}

/** 源码每一行的起始偏移；CRLF 与 LF 都按一行计。 */
function lineStarts(source: string): number[] {
  const starts = [0]
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') starts.push(i + 1)
    else if (source[i] === '\r' && source[i + 1] !== '\n') starts.push(i + 1)
  }
  return starts
}

/**
 * 输出声明位置表（纯函数，不依赖 DOM）。
 * 语句边界按 `;` 与换行判定：`标识符 :` 是输出声明，`标识符 :=` 是中间变量。
 * 词法失败（源码连词法都过不了）时没有可用声明，返回空表。
 */
export function outputDeclarations(source: string): OutputDeclarationLocation[] {
  const bom = source.charCodeAt(0) === 0xfeff
  const text = bom ? source.slice(1) : source
  let tokens
  try {
    tokens = new Lexer(text).tokenize()
  } catch {
    return []
  }
  const starts = lineStarts(source)
  const declarations: OutputDeclarationLocation[] = []
  let atStatementStart = true
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.type === TokenType.SEMICOLON || token.type === TokenType.NEWLINE) {
      atStatementStart = true
      continue
    }
    if (atStatementStart && token.type === TokenType.IDENTIFIER && tokens[i + 1]?.type === TokenType.COLON) {
      const shift = bom && token.line === 1 ? 1 : 0
      const from = (starts[token.line - 1] ?? source.length) + token.column - 1 + shift
      declarations.push({
        name: token.value,
        line: token.line,
        column: token.column + shift,
        from,
        to: from + token.value.length,
      })
      atStatementStart = false
      continue
    }
    atStatementStart = false
  }
  return declarations
}

/**
 * 按源码静态推导画布着色模型。解析不过（引擎同样求不了值）时返回 null。
 * 只读 AST 已有的 OutputDeclaration.style，不给 AST 加位置字段、不改 parser。
 */
function outputColorModel(source: string): OutputColorModel | null {
  let program
  try {
    program = new Parser(new Lexer(source).tokenize()).parse()
  } catch {
    return null
  }
  const declarations = new Map<string, OutputDeclaration[]>()
  const layerStyle = new Map<string, PlotStyle | undefined>()
  const layerIndex = new Map<string, number>()
  let layerCount = 0
  let lastLayerStyle: PlotStyle | undefined
  for (const statement of program.body) {
    if (!isOutputDeclaration(statement)) continue
    const declaration = statement
    const sameName = declarations.get(declaration.name)
    if (sameName) sameName.push(declaration)
    else declarations.set(declaration.name, [declaration])
    // 引擎取样式用的是 ast.body 里第一个同名声明，与声明是不是绘图型无关。
    if (!layerStyle.has(declaration.name)) layerStyle.set(declaration.name, declaration.style)
    if (isDrawingExpression(declaration.value)) continue
    if (layerIndex.has(declaration.name)) continue
    layerIndex.set(declaration.name, layerCount++)
    lastLayerStyle = layerStyle.get(declaration.name)
  }
  return { declarations, layerIndex, layerStyle, layerCount, lastLayerStyle }
}

/** 图例项的颜色口径：单色项一个色块；逐根按方向着色的项两个色块；画布不绘制的项不给颜色。 */
interface LegendEntry {
  /** 单色项＝画布对该项实际使用的颜色；双色项＝色块左半（涨色）；画布不绘制＝null。 */
  color: string | null
  /** 双色项：色块两段 [涨色, 跌色]；其余为 null。 */
  directionColors: readonly [string, string] | null
  /** 角标语义；无角标为 null。 */
  badge: PreviewLegendBadge | null
}

/** 涨跌两色：与画笔同源（web/src/formulaPlot.ts 导出的 token），不另写死色值。 */
const DIRECTION_COLORS: readonly [string, string] = [PLOT_UP_COLOR, PLOT_DOWN_COLOR]

/**
 * DRAWICON 第三参数（方向标记）的静态形态。
 * 画笔口径（web/src/formulaPlot.ts）：第三参数取值 1 → 涨色箭头、2 → 跌色箭头；
 * 取值不在 {1,2} 的图元整条不绘制；取值逐根变化时画布上两种颜色都可能出现。
 */
type IconDirection = 'up' | 'down' | 'variable' | 'invalid'

/** 编译期常量数值：数字字面量，或数字字面量的负号；不是常量返回 null。 */
function constantNumber(expression: Expression): number | null {
  if (isNumberLiteral(expression)) return expression.value
  if (isUnaryExpression(expression) && expression.operator === UnaryOperator.Minus) {
    const inner = constantNumber(expression.operand)
    return inner === null ? null : -inner
  }
  return null
}

/**
 * 该输出是不是 DRAWICON，以及它的第三参数是什么形态。
 * 自带色不在这里判：调用点先判自带色（画笔也先看 e.style.color），本函数只管方向形态。
 */
function iconDirection(declaration: OutputDeclaration): IconDirection | null {
  if (!isFunctionCall(declaration.value)) return null
  if (declaration.value.name.toUpperCase() !== 'DRAWICON') return null
  const argument = declaration.value.arguments[2]
  if (!argument) return 'variable'
  const constant = constantNumber(argument)
  if (constant === null) return 'variable'
  if (constant === 1) return 'up'
  if (constant === 2) return 'down'
  return 'invalid'
}

/**
 * 图例颜色＝画笔实际用的颜色（web/src/formulaPlot.ts 的同一口径）：
 * 数值型输出取自己那层的颜色；绘图型输出取自带色，没有自带色就取画布最后一层的线色。
 * 逐根按涨跌着色的输出（VOLSTICK/COLORSTICK 柱、无自带色的 DRAWICON）画布颜色随每根 K 线变化，
 * 单色块无法诚实表达，改给涨/跌双色块并由界面标注「按涨跌着色」。
 */
function legendEntry(
  name: string,
  declarationIndex: number,
  astDeclaration: OutputDeclaration | undefined,
  model: OutputColorModel | null,
  outputs: readonly PreviewOutputLine[] | null,
): LegendEntry {
  if (!model) {
    // 源码连 parser 都过不了（引擎同样求不了值）：退回到求值结果，再退回到声明序号调色板。
    const index = outputs ? outputs.findIndex(output => output.name === name) : -1
    const color = index >= 0 && outputs ? plotColor(outputs[index].style, index) : plotColor(undefined, declarationIndex)
    return { color, directionColors: null, badge: null }
  }
  if (!astDeclaration || isDrawingExpression(astDeclaration.value)) {
    const lastIndex = model.layerCount > 0 ? model.layerCount - 1 : 0
    const own = astDeclaration?.style
    // 自带色优先（画笔先看图元自带的 style.color）
    if (own?.color) return { color: plotColor(own, lastIndex), directionColors: null, badge: null }
    const direction = astDeclaration ? iconDirection(astDeclaration) : null
    // 第三参数是字面量 1/2：画布整条只有一种颜色 → 单色块，不给方向角标
    if (direction === 'up') return { color: PLOT_UP_COLOR, directionColors: null, badge: null }
    if (direction === 'down') return { color: PLOT_DOWN_COLOR, directionColors: null, badge: null }
    // 第三参数非字面量：以「逐根取 1 或 2」为假设 → 画布两种颜色都可能出现 → 双色块，标「按图标方向着色」。
    // 假设边界（第五轮按独立审查裁决补注）：上面「非字面量第三参数逐根取 1 或 2」是前提，不是恒真事实。
    // 若实际取值越界（不在 {1,2}），画布投影层（web/src/formulaPlot.ts 的 projectPlot）会整条丢弃该图元，
    // 并给出警告「DRAWICON 暂只绘制 1、2 号方向标记」；此时双色块里的两色不会都出现在画布上。
    // 双色块是假设下的诚实表达，不属于「画布上永远不会出现的颜色」意义上的违约。
    if (direction === 'variable') return { color: PLOT_UP_COLOR, directionColors: DIRECTION_COLORS, badge: 'icon-direction' }
    // 第三参数是字面量但不在 {1,2}：画笔整条不绘制 → 不给颜色，标「不绘制」
    if (direction === 'invalid') return { color: null, directionColors: null, badge: 'not-drawn' }
    return { color: plotColor(model.lastLayerStyle, lastIndex), directionColors: null, badge: null }
  }
  const style = model.layerStyle.get(name)
  const index = model.layerIndex.get(name) ?? 0
  const painted = plotOutputColors(style, index)
  // 柱体逐根按涨跌色着色：画布不用该层的线色 → 双色块，标「按涨跌着色」
  if (painted.directionColors) return { color: painted.color, directionColors: painted.directionColors, badge: 'bar-direction' }
  return { color: painted.color, directionColors: null, badge: null }
}

/**
 * 预览区参数图例：按源码声明顺序排列。
 * 颜色由源码静态推导（与画笔同一口径），不随求值结果变化：
 * 求值成功时颜色＝画布实际着色，求值失败时同一份源码仍给同样的颜色。
 */
export function previewParameters(source: string, outputs: readonly PreviewOutputLine[] | null): PreviewParameter[] {
  const declarations = outputDeclarations(source)
  const model = outputColorModel(source)
  const seen = new Map<string, number>()
  return declarations.map((declaration, index) => {
    const occurrence = seen.get(declaration.name) ?? 0
    seen.set(declaration.name, occurrence + 1)
    const astDeclaration = model?.declarations.get(declaration.name)?.[occurrence]
    const entry = legendEntry(declaration.name, index, astDeclaration, model, outputs)
    return {
      name: declaration.name,
      color: entry.color,
      directionColors: entry.directionColors,
      badge: entry.badge,
      from: declaration.from,
      to: declaration.to,
      hidden: astDeclaration?.style?.hidden === true,
    }
  })
}

/** 悬停（或键盘聚焦）某个图例项时，代码区要高亮的声明名区间；没有命中返回 null。 */
export function previewHighlight(parameters: readonly PreviewParameter[], hovered: string | null): { from: number; to: number } | null {
  if (!hovered) return null
  // 高亮指向颜色来源处＝首个同名声明（列表按源码声明顺序排列，find 取首项即首个同名声明）。
  const parameter = parameters.find(item => item.name === hovered)
  return parameter ? { from: parameter.from, to: parameter.to } : null
}
