import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import {
  PREVIEW_NAVIGATION_ACTIONS,
  aggregatePreviewBars,
  alignPreviewSeries,
  previewOutputLegend,
  previewVisibleBars,
  resolvePreviewSecurity,
} from '../../web/src/formulaIndicators'
import { buildPlotRows, layoutPlotLabels, paintFormulaRows, plotColor, type PlotDrawing } from '../../web/src/formulaPlot'
import { formulaColor } from '../../web/src/formula-engine/colors'
import { MAX_VISIBLE_BARS } from '../../web/src/chartNavigation'
import { parseFormulaName } from '../src/formulas/storage.js'

// V14-PREVIEW-03 独立预览悬浮窗契约（RED 先行）。
// 用户 2026-12-06 反馈第 3 条：预览不与训练联动；输入框指定股票代码或名称；
// 悬浮窗尺寸对标训练行情区并显示主图与副图；键鼠缩放平移同训练行情区但无买卖界面；
// 行情覆盖全部历史；同屏上限与训练一致；图元文字不重叠错位。
// 期望值按本文件写明的契约独立推导，不从实现反推。

const windowPath = new URL('../../web/src/components/FormulaPreviewWindow.vue', import.meta.url)
const studioPath = new URL('../../web/src/components/FormulaStudio.vue', import.meta.url)
const chartPath = new URL('../../web/src/components/KlineChart.vue', import.meta.url)
const plotPath = new URL('../../web/src/formulaPlot.ts', import.meta.url)

/** 源文件为 CRLF，读入后归一化成 LF，函数级断言才能用 \n 书写 */
async function readSource(path: URL): Promise<string> {
  return (await readFile(path, 'utf8')).replace(/\r\n/g, '\n')
}

/** 剥掉一个函数的函数体（从签名行到列 0 的收尾花括号）：用于把临时兜底从常驻注册里剥掉 */
function stripFunction(source: string, signature: string): string {
  const start = source.indexOf(signature)
  if (start < 0) return source
  const end = source.indexOf('\n}', start)
  if (end < 0) return source
  return source.slice(0, start) + source.slice(end + 2)
}

/** 找出源码里每一处 window／document 级注册所在的语句（从上一个 ; { } 之后算起） */
function globalRegistrations(source: string): string[] {
  const found: string[] = []
  const pattern = /(window|document)\.addEventListener\(/g
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    const before = source.slice(0, match.index)
    const boundary = Math.max(before.lastIndexOf(';'), before.lastIndexOf('{'), before.lastIndexOf('}'))
    found.push(source.slice(boundary + 1, match.index + match[0].length))
  }
  return found
}

describe('V14-PREVIEW-03 独立预览悬浮窗', () => {
  it('FPW-SECURITY-INPUT 证券输入框接受代码或名称并按检索候选启动独立预览', async () => {
    const studio = await readSource(studioPath)
    // 检索接线走既有 searchStocks（服务端支持代码、中文名、拼音首字母前缀与子串）
    expect(studio).toMatch(/import \{[^}]*searchStocks[^}]*\} from '\.\.\/api'/)
    expect(studio).toMatch(/searchStocks\(/)
    // 输入框不锁死 6 位数字：中文名与拼音首字母都要能输入
    const at = studio.indexOf('aria-label="预览证券代码或名称"')
    expect(at).toBeGreaterThanOrEqual(0)
    const inputTag = studio.slice(studio.lastIndexOf('<input', at), studio.indexOf('>', at) + 1)
    expect(inputTag).toMatch(/type="search"/)
    expect(inputTag).not.toMatch(/maxlength/)
    // 纯函数：未选中候选时允许直接回车 6 位代码；选中候选时按候选取代码与名称
    expect(resolvePreviewSecurity({ query: '999901', candidates: [] })).toEqual({ code: '999901', name: '' })
    expect(resolvePreviewSecurity({
      query: 'pf',
      candidates: [{ code: '999902', name: '测试证券乙' }],
      highlighted: 0,
    })).toEqual({ code: '999902', name: '测试证券乙' })
    // 既不是候选也不是 6 位代码：不得擅自启动
    expect(resolvePreviewSecurity({ query: '测试', candidates: [] })).toBeNull()
    expect(resolvePreviewSecurity({ query: '', candidates: [] })).toBeNull()
  })

  it('FPW-FLOATING-WINDOW-MAIN-SUB 悬浮窗尺寸对标训练行情区且只有主图与副图没有交易控件', async () => {
    const preview = await readSource(windowPath)
    const chart = await readSource(chartPath)
    expect(preview).toMatch(/<KlineChart/)
    // 独立实例：既锁写入口也不注册宿主级监听
    expect(preview).toMatch(/:standalone="true"/)
    expect(preview).toMatch(/:read-only="true"/)
    // 尺寸只留两档（V14-PREVIEW-MERGE-01，用户 2026-12-08 拍板）：与训练行情区同尺寸（视口宽 88% × 高 84%）＋全屏。
    expect(preview).toMatch(/width:\s*88vw/)
    expect(preview).toMatch(/height:\s*84vh/)
    // 第二档是全屏（铺满视口），不是第三个中间尺寸
    expect(preview).toMatch(/\.preview-window\.maximized \{[^}]*width:\s*100vw;[^}]*height:\s*100vh;/)
    expect(preview).toMatch(/\{\{ maximized \? '同尺寸' : '全屏' \}\}/)
    // 没有第三档：除默认与全屏外不再出现别的视口宽度百分比
    expect(preview.match(/width:\s*\d+vw/g)?.sort()).toEqual(['width: 100vw', 'width: 88vw'])
    // 无买卖界面：窗内不得出现买入、卖出等交易控件与交易热键
    expect(preview).not.toMatch(/买入|卖出/)
    expect(preview).not.toMatch(/\bbuy\b|\bsell\b/i)
    // 主图与副图：公式按声明位置挂载（主图挂 candle_pane，副图自建窗格），与训练行情区同构
    expect(preview).toMatch(/:formula-lines="formulaLines"/)
    expect(chart).toMatch(/formula\.placement === 'main' \? 'candle_pane' : undefined/)
  })

  it('FPW-NO-TRAINING-COUPLING 独立预览实例不注册窗口与文档级监听也不外发训练事件', async () => {
    const chart = await readSource(chartPath)
    expect(chart).toMatch(/standalone\?: boolean/)
    expect(chart).toMatch(/standalone: false/)
    // window 与 document 级监听在独立实例下不注册
    expect(chart).toMatch(/if \(!props\.standalone\) window\.addEventListener\('keydown', onPanelKeydown, true\)/)
    expect(chart).toMatch(/if \(!props\.standalone\) window\.addEventListener\('pointerdown', onGlobalPointerDown, true\)/)
    expect(chart).toMatch(/if \(!props\.standalone\) document\.addEventListener\('pointerdown', onPaneMenuPointerDown, true\)/)
    expect(chart).toMatch(/if \(!props\.standalone\) document\.addEventListener\('keydown', onPaneMenuKeydown, true\)/)
    // 指针手势改挂图表宿主而不是 window（独立实例不碰全局监听）
    expect(chart).toMatch(/pointerHost\.addEventListener\('pointermove', onPointerMove\)/)
    expect(chart).toMatch(/pointerHost\.addEventListener\('pointerup', onPointerUp\)/)
    // 训练页仍挂 window（录像的 pointerup 兜底依赖全局监听）：行为一字不变
    expect(chart).toMatch(/window\.addEventListener\('pointermove', onPointerMove\)/)
    // 窗格切换按钮与行情条都不 Teleport 到宿主页面（不得污染训练页）
    expect(chart).toMatch(/<Teleport to="body">/)
    expect(chart).toMatch(/<div v-if="!props\.standalone && props\.paneSelection" ref="paneSelectorsRoot" class="pane-selectors">/)
    expect(chart).toMatch(/<Teleport v-if="quoteSlot && !props\.standalone" to="#chart-quote-slot">/)
    // 手势收尾兜底：独立实例只在手势进行期间临时挂 window 的 pointerup/pointercancel/blur，收尾即摘；
    // 常驻监听仍然只挂宿主（否则在时间轴上拖动、指针移出图表再松手时平移会卡住）。
    expect(chart).toMatch(/function onPointerDown\(event: PointerEvent\): void \{\n  armStandalonePointerFallback\(\)/)
    expect(chart).toMatch(/function armStandalonePointerFallback\(\): void \{\n  if \(!props\.standalone \|\| standalonePointerFallback\) return/)
    expect(chart).toMatch(/if \(lastPointerUpEvent === event\) return/)
    expect(chart).toMatch(/try \{ handlePointerUp\(event\) \} finally \{ disarmStandalonePointerFallback\(\) \}/)
    expect(chart).toMatch(/function onStandaloneBlur\(\): void \{ cancelTimeAxisPan\(\); disarmStandalonePointerFallback\(\) \}/)
    // 不外发 chartCapture 与 operation
    expect(chart).toMatch(/function scheduleChartCapture\(\): void \{\n  if \(props\.standalone\) return/)
    expect(chart).toMatch(/function emitOperation\(action: Action, params\?: JsonValue\): void \{\n  if \(props\.standalone\) return/)
  })

  it('FPW-NAVIGATION-SHORTCUTS 悬浮窗只响应导航与周期，窗口级键盘监听成对释放', async () => {
    const preview = await readSource(windowPath)
    // 白名单＝导航动作：不含推进、买卖、撤销重做、删除画线与周期切换
    expect([...PREVIEW_NAVIGATION_ACTIONS].sort()).toEqual([
      'crosshairLeft', 'crosshairRight', 'panLeft', 'panRight', 'resetView', 'zoomIn', 'zoomOut',
    ])
    for (const forbidden of ['advance', 'buy', 'sell', 'undo', 'redo', 'deleteDrawing', 'timeframePrev', 'timeframeNext']) {
      expect(PREVIEW_NAVIGATION_ACTIONS).not.toContain(forbidden)
    }
    expect(preview).toMatch(/tabindex="0"/)
    expect(preview).not.toMatch(/@keydown="onKeydown"/)
    expect(preview).toContain("window.addEventListener('keydown', onKeydown)")
    expect(preview).toContain("window.removeEventListener('keydown', onKeydown)")
    expect(preview).toContain('cycleDirection(event)')
    // 键位取自 keyboardShortcuts 的匹配器与用户自定义键位
    expect(preview).toMatch(/matchesActionShortcut\(/)
    expect(preview).toMatch(/loadKeyboardShortcuts\(/)
  })

  it('FPW-MAX-VISIBLE-BARS 同屏上限复用训练常量且预览不新造常量', async () => {
    const preview = await readSource(windowPath)
    expect(preview).toMatch(/MAX_VISIBLE_BARS/)
    // 不得在本组件里另写一个上限数字
    expect(preview).not.toMatch(/840/)
    expect(previewVisibleBars(5000).max).toBe(MAX_VISIBLE_BARS)
    expect(previewVisibleBars(5000).initial).toBeLessThanOrEqual(MAX_VISIBLE_BARS)
    expect(previewVisibleBars(120).max).toBe(120)
    expect(previewVisibleBars(120).initial).toBe(120)
  })

  it('FPW-FULL-HISTORY-BROWSABLE 预览覆盖全部历史并明示总根数与截断状态', async () => {
    const preview = await readSource(windowPath)
    // 取全量：行情不传日期窗口，公式不传 limit（省略即全历史）
    const quoteCall = preview.slice(preview.indexOf('fetchIndependentKline('), preview.indexOf('fetchIndependentKline(') + 220)
    expect(quoteCall).toMatch(/fetchIndependentKline\(/)
    expect(quoteCall).not.toMatch(/from:|to:|limit:/)
    const evaluateCall = preview.slice(preview.indexOf('evaluateFormulaPreview('), preview.indexOf('evaluateFormulaPreview(') + 400)
    expect(evaluateCall).toMatch(/evaluateFormulaPreview\(/)
    expect(evaluateCall).not.toMatch(/limit:/)
    // 总根数、返回根数与截断状态都在窗内明示
    expect(preview).toMatch(/totalBars/)
    expect(preview).toMatch(/returnedBars/)
    expect(preview).toMatch(/windowTruncated/)
  })

  it('FPW-TIMEFRAME-ALIGNED 行情与公式结果按日期键对齐后才允许绘制', () => {
    const dates = ['2025-01-02', '2025-01-03', '2025-01-06']
    const aligned = alignPreviewSeries({ barDates: dates, axisDates: dates })
    expect(aligned.aligned).toBe(true)
    expect(aligned.reason).toBeNull()
    expect(aligned.dates).toEqual(dates)
    // 长度不一致：不得错位绘制
    const short = alignPreviewSeries({ barDates: dates, axisDates: dates.slice(0, 2) })
    expect(short.aligned).toBe(false)
    expect(short.reason).toContain('长度')
    expect(short.dates).toEqual([])
    // 日期序列不一致：不得错位绘制
    const shifted = alignPreviewSeries({ barDates: dates, axisDates: ['2025-01-02', '2025-01-03', '2025-01-07'] })
    expect(shifted.aligned).toBe(false)
    expect(shifted.reason).toContain('第 3 根')
    // 任一方截断都必须被识别出来供界面明示
    expect(alignPreviewSeries({ barDates: dates, axisDates: dates, barsTruncated: true }).truncated).toBe(true)
    expect(alignPreviewSeries({ barDates: dates, axisDates: dates, axisTruncated: true }).truncated).toBe(true)
    expect(alignPreviewSeries({ barDates: dates, axisDates: dates }).truncated).toBe(false)
  })

  it('FPW-DEPENDENCY-GAP-VISIBLE 依赖缺口与求值失败原因如实显示且行情照常显示', async () => {
    const preview = await readSource(windowPath)
    // 失败分支：错误原因与依赖报告都在窗内可见
    expect(preview).toMatch(/error\.message/)
    expect(preview).toMatch(/dependencies/)
    expect(preview).toMatch(/firstMissing/)
    expect(preview).toMatch(/role="alert"/)
    // K 线不随求值失败消失：图表元素不得挂在求值结果条件下
    const chartAt = preview.indexOf('<KlineChart')
    expect(chartAt).toBeGreaterThanOrEqual(0)
    const chartTag = preview.slice(chartAt, preview.indexOf('>', chartAt) + 1)
    expect(chartTag).not.toMatch(/v-if/)
  })

  it('FPW-OUTPUT-LEGEND-COMPLETE 多输出公式在悬浮窗内每条输出都有颜色与名称', async () => {
    const legend = previewOutputLegend([
      { name: 'A', style: { color: 'COLORRED' }, data: [1, 2] },
      { name: 'B', style: undefined, data: [3, 4] },
    ])
    expect(legend.map(item => item.name)).toEqual(['A', 'B'])
    expect(legend[0].color).toBe(formulaColor('COLORRED'))
    expect(legend[1].color).toBe(plotColor(undefined, 1))
    const preview = await readSource(windowPath)
    expect(preview).toMatch(/previewOutputLegend\(/)
    expect(preview).toMatch(/v-for="item in legend"/)
  })

  it('FPW-NO-LABEL-AVOIDANCE 两边都不做图元文字自动避让（与通达信一致）', async () => {
    const plot = await readSource(plotPath)
    // 绘制路径不再调用避让排布：labels 收集与 layoutPlotLabels 都已从 paintFormulaRows 摘掉
    expect(plot).not.toMatch(/for \(const item of layoutPlotLabels/)
    expect(plot).not.toMatch(/measureText\(label\.text\)/)
    // 保留的函数仍在（拍板：可以留着不用），但不再参与绘制
    expect(typeof layoutPlotLabels).toBe('function')
    // 窗格边界仍要传给绘制：DRAWTEXT_FIX／DRAWNUMBER_FIX 的百分比锚点靠它换算（fixedDrawWindow 依赖）
    const chart = await readSource(chartPath)
    expect(chart).toMatch(/paintFormulaRows\(ctx, points, v => yAxis\.convertToPixel\(v\), instance\.getBarSpace\(\)\.bar, line\.style, index, labelBounds\)/)
    expect(chart).toMatch(/const labelBounds = props\.standalone && pane \?/)
  })

  it('FPW-FORWARD-ADJUSTED 悬浮窗与公式预览同一前复权基准，基准日＝本机最后一根日线', async () => {
    const preview = await readSource(windowPath)
    // 行情显式取前复权日线：与 /api/formulas/preview 同一价格基准（取 raw 会让公式线与 K 线错位）
    const quoteCall = preview.slice(preview.indexOf('fetchIndependentKline('), preview.indexOf('fetchIndependentKline(') + 220)
    expect(quoteCall).toMatch(/adjust: 'forward'/)
    // 只取日线：周/月由窗内现场聚合，不再向服务端要 1W/1M 的独立聚合行情
    expect(quoteCall).toMatch(/timeframe: '1D'/)
    // 标题栏常驻前复权与基准日，并按响应如实显示复权模式
    expect(preview).toMatch(/前复权/)
    expect(preview).toMatch(/adjustmentMode/)
    expect(preview).toMatch(/baseDate/)
  })

  it('FPW-LOCAL-AGGREGATION 周/月由完整日线在窗内现场聚合，日期键与聚合口径按契约推导', async () => {
    const preview = await readSource(windowPath)
    expect(preview).toMatch(/aggregatePreviewBars\(dailyBars\.value, timeframe\.value\)/)
    // 切周期只重算公式，不重新取行情
    const switchBlock = preview.slice(preview.indexOf('async function switchTimeframe'), preview.indexOf('watch(() => [props.code'))
    expect(switchBlock).not.toMatch(/fetchIndependentKline/)
    expect(switchBlock).toMatch(/loadFormula\(/)
    // 契约口径：周键＝所在周周一、月键＝YYYY-MM；开取首根、高取最高、低取最低、收取末根、量额相加
    const fixture = [
      { date: '2020-01-02', open: 10, high: 12, low: 9, close: 11, volume: 100, amount: 1000 },
      { date: '2020-01-03', open: 11, high: 15, low: 10, close: 14, volume: 200, amount: 2000 },
      { date: '2020-01-06', open: 14, high: 16, low: 13, close: 15, volume: 300, amount: 3000 },
    ]
    expect(aggregatePreviewBars(fixture, '1D')).toEqual(fixture)
    expect(aggregatePreviewBars(fixture, '1W')).toEqual([
      { date: '2019-12-30', open: 10, high: 15, low: 9, close: 14, volume: 300, amount: 3000 },
      { date: '2020-01-06', open: 14, high: 16, low: 13, close: 15, volume: 300, amount: 3000 },
    ])
    expect(aggregatePreviewBars(fixture, '1M').map(bar => bar.date)).toEqual(['2020-01'])
  })

  it('FPW-LEGEND-STRIP-OUTSIDE-PLOT 参数图例移到绘图区外且条带高度固定', async () => {
    const preview = await readSource(windowPath)
    // 页脚条带定高：默认档与全屏档共用同一高度变量，绘图区按同量收缩
    expect(preview).toMatch(/--preview-legend-height:\s*\d+px/)
    expect(preview).toMatch(/flex: 0 0 var\(--preview-legend-height\)/)
    expect(preview).toMatch(/height: var\(--preview-legend-height\)/)
    // 图例在 <footer> 里、图表在 body 里：图例不压在绘图区上
    const body = preview.slice(preview.indexOf('<div class="preview-window-body">'), preview.indexOf('<footer class="preview-window-foot">'))
    expect(body).not.toMatch(/preview-window-legend/)
    // 独立实例关掉 klinecharts 内置图例块；训练页照常显示
    const chart = await readSource(chartPath)
    const applyLegend = chart.slice(chart.indexOf('function applyLegendVisibility'), chart.indexOf('function syncLegendOffsetWithButtons'))
    expect(applyLegend).toMatch(/props\.standalone \? 'none' : 'always'/)
    expect(applyLegend).toMatch(/indicator: \{ tooltip: \{ showRule \} \}/)
    // 光标悬停读数仍在（hover-card 与内置图例无关）
    expect(chart).toMatch(/data-testid="hover-card"/)
  })

  it('FPW-NO-TRAINING-STEP-PREVIEW 工作台不再有小窗试算画布，独立预览不带训练步提示', async () => {
    const studio = await readSource(studioPath)
    const preview = await readSource(windowPath)
    // 工作台摘掉小窗画布与 runPreview（组件本身保留：导出行情对照仍在用）
    expect(studio).not.toMatch(/<FormulaPlotPreview/)
    expect(studio).not.toMatch(/runPreview\(/)
    // 独立预览用完整日线：没有「本步」这类训练步提示
    expect(preview).not.toMatch(/本步/)
    expect(studio).not.toMatch(/本步可用/)
  })

  it('FPW-DRAFT-NAME-NORMALIZED 未命名草稿的空名与纯空白名不得原样发给服务端', async () => {
    const preview = await readSource(windowPath)
    const request = preview.slice(preview.indexOf('evaluateFormulaPreview({'), preview.indexOf('evaluateFormulaPreview({') + 400)
    expect(request).toMatch(/evaluateFormulaPreview\(\{/)
    // 求值请求里的草稿名必须先 trim，空名与纯空白名一律落成 undefined
    const matched = /draftName: ([^,\n]+),/.exec(request)
    expect(matched).not.toBeNull()
    // 把源码里这一句表达式当函数求值（不另写一份实现）：空名／纯空白名必须落成 undefined
    const evaluate = new Function('props', `return (${matched![1]})`) as unknown as (props: { draftName?: string }) => string | undefined
    expect(evaluate({ draftName: '' })).toBeUndefined()
    expect(evaluate({ draftName: '   ' })).toBeUndefined()
    expect(evaluate({ draftName: undefined })).toBeUndefined()
    expect(evaluate({ draftName: ' 均线 ' })).toBe('均线')
    // 不得把未经处理的草稿名原样发出去
    expect(request).not.toMatch(/draftName: props\.draftName[,}]/)
    // 服务端口径：空名与纯空白名都会被拒绝（400），所以客户端必须先落成 undefined
    expect(() => parseFormulaName('')).toThrow(/name 必填/)
    expect(() => parseFormulaName('   ')).toThrow(/name 必填/)
  })

  it('FPW-NO-RESIDENT-GLOBAL-LISTENERS 独立实例不注册任何常驻的 window 与 document 级监听', async () => {
    const chart = await readSource(chartPath)
    // 剥掉手势进行期间临时挂 window 的兜底（arm／disarm 两个函数体）：剩下的都是常驻注册
    const resident = stripFunction(stripFunction(chart, 'function armStandalonePointerFallback(): void {'), 'function disarmStandalonePointerFallback(): void {')
    const registrations = globalRegistrations(resident)
    expect(registrations.length).toBeGreaterThan(0)
    // 每一处 window／document 级注册都必须带 !props.standalone 门控（同一条语句内）
    for (const registration of registrations) {
      expect(registration, registration).toMatch(/!props\.standalone/)
    }
    // 临时兜底本身：只在手势进行期间挂 window，收尾即摘
    const arm = chart.slice(chart.indexOf('function armStandalonePointerFallback(): void {'), chart.indexOf('function disarmStandalonePointerFallback(): void {'))
    expect(arm).toMatch(/if \(!props\.standalone \|\| standalonePointerFallback\) return/)
    const disarm = chart.slice(chart.indexOf('function disarmStandalonePointerFallback(): void {'), chart.indexOf('function onStandaloneBlur('))
    expect(disarm).toMatch(/window\.removeEventListener\('pointerup', onPointerUp\)/)
  })

  it('FPW-TRAINING-PAINT-ORDER 训练页与独立预览都按源码顺序即时绘制（叠放次序一致）', async () => {
    const events: PlotDrawing[] = [
      { function: 'DRAWTEXT', timestamp: 1000, values: { price: 10 }, text: '甲' },
      { function: 'DRAWICON', timestamp: 1000, values: { price: 12, value: 1 } },
      { function: 'DRAWNUMBER', timestamp: 1000, values: { price: 14, value: 1.5, decimals: 1 } },
    ]
    const row = [...buildPlotRows({ name: '', points: [] }, events, null).values()][0]
    const calls: string[] = []
    const ctx = {
      font: '', textBaseline: '', textAlign: '', fillStyle: '', strokeStyle: '', lineWidth: 0,
      save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, stroke() {},
      fillRect() {}, strokeRect() {}, setLineDash() {},
      fill() { calls.push('fill') },
      fillText(text: string) { calls.push('fillText:' + text) },
      measureText(text: string) { return { width: text.length * 6 } },
    } as unknown as CanvasRenderingContext2D
    // 训练页路径（没有边界）：文字按源码顺序即时绘制，叠放次序与 1.4.0 一致
    paintFormulaRows(ctx, [{ row, x: 20, up: true }], v => v, 8, undefined, 0)
    expect(calls).toEqual(['fillText:甲', 'fill', 'fillText:1.5'])
    // 独立预览实例（有边界）：同一顺序、同一结果——边界只给固定位置图元换算百分比，不再触发避让
    calls.length = 0
    paintFormulaRows(ctx, [{ row, x: 20, up: true }], v => v, 8, undefined, 0, { top: 0, bottom: 400 })
    expect(calls).toEqual(['fillText:甲', 'fill', 'fillText:1.5'])
  })

  it('FPW-FAILURE-NO-ALIGN-WARNING 求值失败时不再报日期对齐告警且图例区显示失败态', async () => {
    const preview = await readSource(windowPath)
    const load = preview.slice(preview.indexOf('async function loadFormula('), preview.indexOf('async function load('))
    // 求值失败（ok:false）时直接落空对齐结果，不做日期对齐
    expect(load).toMatch(/if \(!result\.ok\) \{ alignment\.value = null; return \}/)
    expect(load.indexOf('alignPreviewSeries(')).toBeGreaterThan(load.indexOf('if (!result.ok)'))
    // 对齐告警只在有对齐结果时才可能显示
    expect(preview).toMatch(/v-if="alignment && !alignment\.aligned && alignment\.reason"/)
    // 图例区：失败态不得显示「当前源码没有可绘制的数值输出」
    const footer = preview.slice(preview.indexOf('<footer'), preview.indexOf('</footer>'))
    expect(footer).toMatch(/v-else-if="evaluationError"/)
    expect(footer).toMatch(/公式求值失败/)
    // 非失败态仍保留原来的空输出文案
    expect(footer).toMatch(/当前源码没有可绘制的数值输出。/)
  })

  it('FPW-STANDALONE-POINTERMOVE-FALLBACK 独立实例手势期间临时挂 window 的 pointermove 且按事件身份判重', async () => {
    const chart = await readSource(chartPath)
    const arm = chart.slice(chart.indexOf('function armStandalonePointerFallback(): void {'), chart.indexOf('function disarmStandalonePointerFallback(): void {'))
    // 手势进行期间临时挂 window 的 pointermove：指针移出图表后滚动量仍更新
    expect(arm).toMatch(/window\.addEventListener\('pointermove', onPointerMove\)/)
    const disarm = chart.slice(chart.indexOf('function disarmStandalonePointerFallback(): void {'), chart.indexOf('function onStandaloneBlur('))
    expect(disarm).toMatch(/window\.removeEventListener\('pointermove', onPointerMove\)/)
    // 宿主监听与 window 兜底会收到同一个事件对象：按身份判重，只处理一次
    expect(chart).toMatch(/let lastPointerMoveEvent: PointerEvent \| null = null/)
    expect(chart).toMatch(/if \(lastPointerMoveEvent === event\) return/)
  })
})
