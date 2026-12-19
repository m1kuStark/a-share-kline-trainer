# klinecharts 适配登记

`CHART-LIBRARY-PIN`：当前钉定 10.0.3，版本见 [package.json](../../../../package.json) 与锁文件。适配代码仍在 [KlineChart.vue](../KlineChart.vue) 及上级 `src/`，本页是依赖登记，不代表存在独立 adapter 模块。

覆盖库行为前先查该版本源码，确认真正生效的属性、回调名和命中逻辑。升级必须逐项复核下表，配合 [前端契约测试](../../../../server/test/frontend-contract.test.ts)、版本哨兵和真实事件回归；公共方法也可能包含本项目依赖的实现细节。

## 内部结构与行为

| 依赖 | 当前用途与复核点 |
|---|---|
| `getDataList` / `convertFromPixel` / `convertToPixel` / `getSize('candle_pane','main')` | CHART-ANALYSIS-01用公开API将拖选端点吸附/钳制到已加载K线，主图bounding限定选区；只读统计含原始date/amount附加字段。10.0.3右键图形事件在mousedown分发，故统计手势必须在host mousedown capture阻止；普通绘图右键继续放行，contextmenu仅处理自有菜单。升级须回归主图/副图边界、图形菜单、单根/反向区间、只读回放及日期遮蔽。 |
| `getChartStore()._processDataLoad('forward')` | MA-01仅在长周期缺少预热历史时主动触发既有loader。10.0.3以_loading防并发，经callback调用_addData的forward分支，前插不改右侧偏移，指标自动重算；不执行init或滚动补偿。切换周期时 `setPeriod()` 会同步用旧 loader 初始化，随后 `setDataLoader()` 再初始化；每个 loader 绑定装载时的代际和周期，过期 loader 既不发补历史也不喂库，已在途响应同样不能写入新窗口。复核主动补载、失败重试和切周期作废旧响应；不要再做滚动补偿。 |
| `overrideIndicator({name,paneId,calcParams,styles,visible})` | MA-01通过公开API更新MA参数、颜色和可见性；10.0.3模板regenerateFigures按参数生成图例，calc在完整窗口后输出收盘价等权均值。变更参数触发重算；不重建图表或替换行情。 |
| `registerIndicator`/`createIndicator`/`overrideIndicator`/`setPaneOptions`（公式指标） | M9-04C：单模板 calc 从 `indicator.extendData.points` 按 timestamp 查表返回 figure `line` 值；`createIndicator({name,paneId:'candle_pane'})` 叠主图、副图首行 `createIndicator(...,false)` 建 pane、后续输出行传首行 paneId 复用窗格；`overrideIndicator({id,extendData})` 更新数据；公式指标名固定 `FORMULA_<id>_<index>`；录像 paneHeights 捕获用 `formulaPaneIdsOf` 跳过公式 pane。升级复核：extendData 透传、override 触发 recalc、paneId 复用、副图最小高度与分隔条拖动。 |
| `getPaneOptions` / `setPaneOptions` / `getSize('x_axis_pane')` / `styles.separator.size`（密集布局） | 10.0.3 先扣轴/分隔线，再分副图，正常 candle 仅得余高；单设主图 minHeight 无效。组件与 `chartPaneLayout.ts` 分开首选/有效高度并预留主图。原生拖动先同步写 options.height，再异步 layout，松手预算读取实时值。升级复核压缩恢复、两类分隔拖动、全停用和最大化；见[显示规格](../../../../docs/specs/chart/display.md)。 |
| `setPaneOptions({id:'candle_pane', state:'minimize', minHeight:0})`（训练隐藏主图） | 10.0.3 单设 height=0 不触发调高。最小化时取 minHeight，首个 normal 副图承接余高；仍须按副图个数扣原生分隔线。训练页只临时分配副图高度，恢复和录像沿用原高度。升级用 [主图切换](../../../../e2e/main-pane.spec.ts) 复核实际画布、时间轴、分隔条、画线和价格浮层。 |
| `_chartStore.getLayoutOptions().barSpaceLimit.min/max` | onMounted 改为 0.1/300；允许窄屏多根和少根放大。实际 840 限制另由 `clampBarSpace` / `enforceVisibleLimit` 执行，范围变化后微任务再校正。 |
| `yAxis.setAutoCalcTickFlag(false/true)` | 中键前设手动，`restoreYAxisAutoFit` 恢复自动；检查轴拖拽、框选、键盘缩放和复位组合。 |
| `yAxis.getRange/setRange/valueToRealValue/realValueToDisplayValue` | 已知值域读写接口；getRange 用于只读断言，其余作为历史备用登记，不表示当前主动调用。 |
| `_event._handler` | 历史登记的 Event 门面拖拽状态（含 `_startScrollCoordinate`）备用入口；当前中键释放用合成左键 mouseup 清理，不主动改写该字段。 |
| `getChartStore().getClickOverlayInfo/setClickOverlayInfo` | 空白解选和扩大命中后的持久选中补齐。解选时必须提供 `onDeselected` 回调，库不判空。 |
| `getChartStore().getPressedOverlayInfo/setPressedOverlayInfo` 与 overlay `startPressedMove` | 7px 自定义命中补足库未命中的 2~7px 区间，避免拖线变成整图平移；坐标换算后再写 pressed 状态。 |
| `_chartEvent._event._resetClickTimeout()` | 新工具和每次取点前清双击累计，防 500ms 内第二击被吞或提前完成。 |
| `getSeparatorPanes()` → `getBounding()/getWidget().getContainer()` | 从实际容器获得原生 7px 命中带和宽度；顶部按 `round((容器高 - separator.size)/2)` 偏移，忽略 height=0，保留原生最小高度与 dragEnabled 行为。 |
| `SeparatorWidget` 的 `throttle(..., 20)` | 10.0.3 只有前沿、无尾沿补发，可能丢弃鼠标末步；等待布局不能补回。精确回归超过20ms后真实重送终点，保留位移/松手高度断言。升级复核节流与 mouseup，丢步不是固定坐标偏移。 |
| overlay `forceComplete()`、store `progressOverlayComplete()` | 折线右键结束时移除预览点并转入完成集合；恢复折线走相同完成路径。 |
| figure `checkEventOn` 的 `DEVIATION=2` | 线/矩形等库命中容差小于本项目 7px，需检查 bubble 选中补齐是否仍必要。 |
| overlay `createPointFigures` | 注册钩子名不可写成 `createFigures`，否则静默不渲染；检查 [overlays.ts](../../overlays.ts) 与 [drawingOverlays.ts](../../drawingOverlays.ts)。 |
| overlay `createYAxisFigures` | 阶段价位线用公开回调单独绘制轴标签；线体和标签样式读取 `candle.priceMark.last.line/text`，不在绘图区重复写价格。有有效 `currentPrice` 时隐藏内置 last mark，避免收盘阶段重合绘制。核查 10.0.3 的 OverlayYAxisView、CandleLastPriceView 和默认 latest 样式（1px、dash[4,4]）；主轴位置由 `yAxis.isFromZero()` 决定标签方向。 |
| `overrideYAxis({createRange})` | 正常主图轴的公开范围回调仅在可视范围包含末根时纳入有效阶段价，随后仍由库添加 gap padding；保证跳空开盘价可见，不伪造 K 线或注入未来 OHLC。10.0.3 的 overrideYAxis 重设自动范围标志，故回调仅在挂载时注册一次，以闭包读取阶段价，主题/订单刷新不重复注册。历史视窗返回原默认范围，手动纵轴和副图范围规则不变；当前仅 normal 单右轴，切换对数轴前须重新评估映射。 |
| `getBarSpace().gapBar` / `halfGapBar` | 决定蜡烛实体宽和左缘（偶数宽补 1px）；周推进的每根新柱分别按已确认的披露键投影，同帧播放；连推中的旧柱按披露日定位后用同一 `convertToPixel({dataIndex})` 重锚遮罩和轨道，不保留上一帧索引；升级复核[奇偶几何](../../../../server/test/kline-pop.test.ts)与[真柱像素边界](../../../../e2e/kline-pop.spec.ts)。 |
| figure `attrs.width` | [indicators.ts](../../indicators.ts) 用它覆盖 MACD 柱宽为 2/5；覆盖主题前核对实际绘制键。 |
| 数据 forward 前插自锚定 | `loadEarlierBars` 不作额外滚动补偿；验证补历史后时间锚点不漂移。 |
| `drawText` 强制左上对齐 | bsMark 箭尖锚定成交价；字母通过 text figure 的 align/baseline 定位。按时间戳在当前周期数据二分核对，时间戳不相等不画；缩至多根共用一像素时不能从 x 反推所属 K 线；影线外标记使用 getDataList/getSize/convertToPixel；无常驻轨道。原生 Y 轴 auto 按真实刻度测宽，仅缩减 tickText 边距与 tickLine 长度。 |
| `getSize` 的 bounding | right/bottom 恒为 0；命中只能使用 left+width / top+height，不能拿空字段作边界。 |
| `convertToPixel/convertFromPixel` 默认 `absolute=false` | y 默认相对 pane，不加/减 bounding.top。命中几何、按点换算等 host 坐标必须 `absolute: true`；主图 top=0 会掩盖副图错误。第一击所在 pane 决定 overlay 落点。 |
| `getYAxes({ paneId })[0]` | 当前单右轴。启用双轴前重查可见轴、命中与缩放目标，不得沿用首轴假设。 |
| `setPaneOptions({id,height})` / `scrollToTimestamp` | 回放依赖公开API重排语义窗格并以右缘时间定位；10.0.3 scrollToTimestamp使用最近数据点。恢复必须在默认reset与布局后执行，数据版本变化重新应用。 |
| `getDataList()`保留Bar附加字段 | 录制从完整已加载列表还原真实date/amount（含前插历史）；升级验证字段未被库丢弃。捕获不使用仅含最近批次的props.bars。 |
| `IndicatorCreate.draw` / `createTooltipDataSource` / `overrideYAxis` | 10.0.3 的负 `zLevel` 使用 destination-over。灰带用空 figures、无图例的只读指标，仅消费显示序列。隐藏 MA 仍可能打印 shortName，切自定义时置空；训练自定义图例改由选择器同排承载。仅创建自定义副图时注册一次线性 createRange 与零 gap，避免重复重置手动缩放。 |
| `indicator.tooltip.showRule`（`'always'\|'follow_cross'\|'none'`） | V14-PREVIEW-MERGE-01：独立预览实例用 `'none'` 关掉窗格左上角的内置图例块（指标名与参数值），图例改由窗体页脚固定高度条带承载；训练页保持 `'always'`。该键是 10.0.3 的公开样式项（见 dist/index.d.ts 的 `TooltipStyle`），不是内部结构依赖；复核点在「主题切换重涂 `chart.setStyles(chartStyles())` 之后仍要重新写一次」（`applyLegendVisibility`），否则会退回默认显示。cursor 悬停读数（hover-card）与坐标轴刻度不受影响。 |

生命周期与释放登记见 [事件仲裁](./interaction.md)。样式语义、透明测量标签、成交标记和国内配色由 [显示规格](../../../../docs/specs/chart/display.md) 定义，默认虚线参数必须在主题和编辑应用间同源。

## 只读测试接口

CHART-MEASURE-01复用公开`convertFromPixel([{y}], {paneId:'candle_pane', absolute:true})`取测量价，`convertToPixel({dataIndex})`取加载K线中心；不自行线性插值或改轴显示单位。复核10.0.3 `ChartImp.convertFromPixel`会在absolute模式减pane.top并调用该pane的yAxis.convertFromPixel。端点钳制主图和已载数据索引，再按当前两位价格精度量化；真实事件回归使用公开投影往返核验价格和方向，无新增内部结构依赖。

`window.__trainerChart` 仅在 `import.meta.env.MODE === 'journey'` 时注入；`DEV` 不能代替这个条件，因为 build 时恒为 false。生产构建必须无钩子。

接口包括数量/模式/轴范围、hitTest/overlayInfo、单选与多选、drawings/geometry/panes、visibleRange/viewportMetrics/bars、costLine 和 pointToPixel。`earlierPending` 只在 Journey 中读补历史在途计数，目的是等已释放的旧请求实际结算（含丢弃），不能用它调度请求。phasePriceMark 只读返回阶段线数量、价格、前收和公开回调生成的线体/轴标签图元，用于检查唯一标记与价位坐标；图元不能代替主代理的实际 Canvas 视觉核查。测试先用真实鼠标/键盘操作，再读结果或投影下一步坐标；禁止借 hook 创建、移动、删除图形。临时矩形、菜单和面板仍须检查 DOM 可见性，状态值不能证明已渲染。运行与产物恢复见 [E2E](../../../../e2e/README.md)。

### klinecharts 内置键盘热键（CHART-ZOOM-01）

- 钉定 klinecharts 10.0.3 内置 `scrollLeft/scrollRight` 等全局 hotkey（document keydown），与本应用快捷键系统（Shift+←/→ 平移）重复执行，导致每按一次实际移动两步且方向叠加。
- 处理：`init(..., { hotkey: { enabled: false } })` 关闭库内置热键，键盘导航完全由应用 `keyboardShortcuts.ts` + Training/KlineChart 显式动作负责；升级库版本时须复核该选项与 hotkey 默认值。
