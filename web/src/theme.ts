import { ref } from 'vue'
import type { CandleTooltipLegendsCustomCallback, DeepPartial, Styles } from 'klinecharts'

export type UiTheme = 'light' | 'dark'

// 默认深色：用户反馈浅色下均线与 MACD 不明显、眼睛不适
function initialTheme(): UiTheme {
  const saved = localStorage.getItem('trainer_theme')
  return saved === 'light' || saved === 'dark' ? saved : 'dark'
}

export const theme = ref<UiTheme>(initialTheme())

// 用户画线默认黄色（口径：上轮 M3 拍板沿用）：深浅主题下均可读；
// 引擎标记 bsMark/costLine 逐 figure 显式样式，不受全局 overlay 默认影响
export const DRAW_DEFAULT_COLOR = '#f5c343'
// 锚点常态/选中态样式常量（同源：chartStyles 全局默认与多选选中标识两处必须引用同一值）。
// 多选选中标识＝锚点呈选中态（变大变亮），线体颜色绝不变动（用户 D4 验收拍板：变色会与用户自定义颜色冲突）
// 用户 m00798：画线端点不得盖住 K 线，常态 8px、选中态 11px，接近价格尺的小圆点。
export const DRAW_POINT_DEFAULT = { color: DRAW_DEFAULT_COLOR, borderColor: '#ffffff', borderSize: 1, radius: 3 }
export const DRAW_POINT_ACTIVE = { color: DRAW_DEFAULT_COLOR, borderColor: '#ffffff', borderSize: 1, radius: 4.5 }

// 主图图例（candle tooltip）M6-03 起不再显示开高低收——OHLC 与涨幅并入悬浮信息卡
// （停留 1 秒触发，KlineChart 内实现）；左上角只剩 MA(25,60,144) 数值（库内 indicator
// tooltip legend 渲染，默认 showRule 'always'，不受 candle legend 模板影响）。
const candleLegendTemplate: CandleTooltipLegendsCustomCallback = () => []

// klinecharts uses each indicator figure's line color for its legend as well.
export function builtinLineStyles(name: 'MACD' | 'KDJ', mode: UiTheme) {
  const palette = [mode === 'light' ? '#000000' : '#f2f2f2', '#f5c343', '#d446d6']
  return { lines: palette.slice(0, name === 'MACD' ? 2 : 3).map(color => ({ color })) }
}

export function applyThemeClass(): void {
  document.body.classList.toggle('dark', theme.value === 'dark')
}

export function toggleTheme(): void {
  theme.value = theme.value === 'dark' ? 'light' : 'dark'
  localStorage.setItem('trainer_theme', theme.value)
  applyThemeClass()
}

// klinecharts v10 Styles：键为 grid/candle/indicator/xAxis/yAxis/separator/crosshair/overlay
export function chartStyles(t: UiTheme): DeepPartial<Styles> {
  const dark = t === 'dark'
  const lineColor = dark ? '#292929' : '#e6ebf2'
  const axisText = dark ? '#adadad' : '#7c8ba0'
  const crossColor = dark ? '#727272' : '#7a8ba0'
  const tooltipText = dark ? '#dedede' : '#2c3c50'
  return {
    grid: {
      show: true,
      horizontal: { color: lineColor },
      vertical: { color: dark ? '#202020' : '#eef2f6' },
    },
    separator: { color: lineColor },
    candle: {
      // 通达信经典画法：阳线空心（红框）、阴线实心（绿柱）
      type: 'candle_up_stroke' as const,
      bar: {
        compareRule: 'current_open' as const,
        upColor: '#ef4444', downColor: '#16a34a', noChangeColor: '#94a3b8',
        // 边框与影线必须与填充同色——klinecharts 默认预设是绿涨红跌的边框/影线，
        // 部分覆盖时不会同步，导致阴线包红边、阳线带绿影线
        upBorderColor: '#ef4444', downBorderColor: '#16a34a', noChangeBorderColor: '#94a3b8',
        upWickColor: '#ef4444', downWickColor: '#16a34a', noChangeWickColor: '#94a3b8',
      },
      priceMark: {
        high: { color: axisText },
        low: { color: axisText },
        // 最新价线方向色（国内口径红涨绿跌平灰）：klinecharts v10 线体与轴标签的
        // 颜色按 compareRule（默认相对前收）从 upColor/downColor/noChangeColor 取值，
        // line.color/text.backgroundColor 不参与方向色；默认值是国际惯例绿涨红跌，必须显式覆盖。
        last: { upColor: '#ef4444', downColor: '#16a34a', noChangeColor: '#94a3b8', text: { paddingLeft: 2, paddingRight: 2, color: '#ffffff' } },
      },
      tooltip: {
        // 标题行 "{ticker} · {period}"（training · 1天）无意义，隐藏；
        // M6-03：candle legend 模板返回空（OHLC 并入悬浮信息卡），左上角只留 MA 数值
        title: { show: false, color: tooltipText },
        legend: { template: candleLegendTemplate, color: tooltipText },
      },
    },
    indicator: {
      tooltip: { title: { color: tooltipText }, legend: { color: tooltipText } },
      lastValueMark: { text: { color: tooltipText } },
      lines: [
        { color: '#f5a623' },
        { color: '#54b8cc' },
        { color: '#c793e0' },
      ],
    },
    xAxis: {
      axisLine: { color: lineColor },
      tickLine: { color: lineColor },
      tickText: { color: axisText },
    },
    yAxis: {
      size: 'auto',
      axisLine: { color: lineColor },
      tickLine: { length: 2, color: lineColor },
      tickText: { marginStart: 1, marginEnd: 1, color: axisText },
    },
    crosshair: {
      horizontal: { line: { color: crossColor }, text: { paddingLeft: 2, paddingRight: 2, backgroundColor: crossColor, color: '#ffffff' } },
      vertical: { line: { color: crossColor }, text: { backgroundColor: crossColor, color: '#ffffff' } },
    },
    // 用户画线全局默认样式（用户 D2 验收反馈）：1px 虚线、统一黄色；锚点常态/选中态引用同源常量。
    // dashedValue 显式固定为库默认 [4,4]，与编辑应用时的值保持同一常量（避免编辑前后虚线段长不一致）
    overlay: {
      line: { color: DRAW_DEFAULT_COLOR, size: 1, style: 'dashed', dashedValue: [4, 4] },
      point: { ...DRAW_POINT_DEFAULT, activeColor: DRAW_POINT_ACTIVE.color, activeBorderColor: DRAW_POINT_ACTIVE.borderColor, activeBorderSize: DRAW_POINT_ACTIVE.borderSize, activeRadius: DRAW_POINT_ACTIVE.radius },
    },
  }
}
