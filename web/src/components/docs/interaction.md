# 图表事件仲裁与生命周期

本页记录 [KlineChart.vue](../KlineChart.vue) 的当前入口链。行为要求见 [交互规格](../../../../docs/specs/chart/interaction.md)（`CHART-GESTURE-PRIORITY`），显示与范围要求见 [显示规格](../../../../docs/specs/chart/display.md)（`CHART-VIEWPORT`）。

## 指针入口

CHART-MEASURE-01：Shift+左键主图拖动在现有pointerdown capture优先于普通选中/框选处理，保留绘图取点、多选、Ctrl/Alt/Meta、轴和原生分隔优先权。已完成图形可作为测量起点但不接库拖动。mousedown capture吞掉本次库取点/平移链；window原有pointermove/up/cancel更新与释放，Shift提前松开仍由测量持有手势。active期间panelChange及keydown capture隔离交易热键，完成后仅保留展示。closePanels、全局下一次pointerdown、blur、visible-range订阅、wheel和ResizeObserver清理结果；配置watch清理工具/多选切换。未新增全局监听器；五项浮层和SVG仅DOM展示，鼠标事件穿透，悬浮信息卡暂时避让。

CHART-ANALYSIS-01：常驻行情条位于chart-wrap上方独立网格行，保持host坐标系与MA图例。quoteIndex即时跟随crosshair/键盘，离开清空，日期走buildHoverModel；markerRevision使加载/前插/推进后的默认行情重算。右键主图空白或显式左键统计选择在现有pointerdown capture先仲裁；对应mousedown capture拦库右键事件，避免终点图形收到默认删除。绘图取点在pointerdown记录右键归属，取消后contextmenu不得误打开统计。窗口pointermove/up/cancel沿现有入口，未新增另一套手势监听；数据替换closePanels清统计状态，配置watch随Vue释放。临时矩形/menu不入drawings；native dialog负责模态焦点，panelChange与现有keydown capture隔离快捷键。

MA-01：主图顶部“MA 设置”按钮打开原生模态dialog，绘图取点期间禁用。面板只编辑草稿，应用原位更新指标；panelChange隔离训练快捷键，dialog接管焦点、Esc和输入，modal阻止画布手势。取消及关闭回到入口，不改变画线/视窗。组件新增配置watch由Vue卸载，不新增全局监听器。

`pointerdown` 与 `mousedown` 均在 host capture 处理，后者另有 bubble 修补。不能把它们理解成互不相关的操作；一次原生手势会依次经过两条链。

1. `__klineSynthetic` 标记的中键内部合成事件直接放行，避免拦截自己。
2. 左键命中原生分隔条或 `paneResizePointerId` 已存在时，让库处理相邻 pane 调高。`beginPaneResize` 清理框选、多选矩形、轴缩放状态；整次手势直到 `pointerup` 或 `pointercancel` 都不参与其他模式。真实命中带由库容器计算，包含 7px 带和右轴侧；隐藏分隔条高度为 0 时忽略。
3. Ctrl+左键或多选模式左键，在没有绘图工具时切换用户图形选中；空白清空。此分支拦截库的单选与平移。
4. 中键先把主图轴置手动模式，临时锁住用户图形，合成左键 `mousedown` 交给库滚动。松中键须补左键 `mouseup`，否则库的 `_startScrollCoordinate` 会残留，松手后仍跟随鼠标平移。
5. 绘图模式左键先重置库双击计时，再放行 overlay 取点；已绘图形的命中交给库选择与拖动。自定义命中线体 7px、锚点 8px，比库宽，因此 bubble 阶段补齐 pressed/click 状态。
6. 普通模式的价格轴左键设 `axisScaleDrag`，持续移动被重路由成轴内合成 `mousemove`，直到释放。绘图区空白先主动解除库持久选中：多选模式启动矩形选图，普通模式启动时间范围缩放，并拦截库原生平移，避免手动轴叠加纵向移动。
7. CHART-PAN-01：`x_axis_pane` 上的普通左键在 pointerdown capture 最先裁决并独占本次手势（`timeAxisPan`），进入后拦截库 mousedown/框选/测量/多选；window 既有 pointermove/up 链负责按像素 `scrollByDistance` 平移与释放，不新增监听器；`readOnly` 回放不限制该平移。

主图、VOL、MACD 的绘图区同权，时间轴排除。多选框选不缩放；关闭多选会清空集合和自绘锚点。选中层为 18px 黄芯白圈，随选中、可见范围和拖动重算，线体保留原色。hover 只改变指针。

源码复核待验证：当前 `onHostMouseDown` 的 Ctrl/多选分支位于价格轴判断之前，`paneIdAt` 只按 y 判 pane，分支内没有排除价格轴；不能据旧说明声称“多选下轴拖拽已保证可用”。应以真实事件核对该组合，再决定是否调整守卫顺序。

## 视窗、日期和标记

`zoomBy`、`resetView`、框选向左/向右四条程序化缩放路径调用 `restoreYAxisAutoFit()`；手动轴冻结不能带入新范围。`chartNavigation.ts` 提供840上限，图表按主画布宽度钳柱宽，并在范围变化微任务和ResizeObserver后再次校正。MA-01训练页按启用的最大MA周期预热，至少200根，默认首批1040根；修改成长周期时按缺口主动forward前插，失败可重试。普通向左浏览仍按300根加载，加载量不等于同屏量。库forward前插自锚定，禁止再补偿滚动。

`Training.loadVersion` 防过期周期请求，图表 `dataVersion` 防旧动态历史响应写回；`chart.setPeriod` 跟随日/周/月，形成中周期按当前周期归属锚点。`updateMarkerRail` 等布局后上报 `viewportDates`：实际可见末根、已载入末根和是否在最新端。页面据此区分日期与周/月周期，不能把横轴外推刻度或周一起点当截止日。

历史成交使用服务端 `chartPrice`。影线外 B/S 按周期柱和方向聚合；按聚合后的短标宽度同时检查左右界，放不下整标不渲染；命中区和小标共用 DOM 几何，绘图或取点时不拦截手势。「成交与笔记」在现有顶栏，独立于标记开关和视口。随机时间的遮蔽与揭示复用图表日期格式；明细组件只接收带展示标签的视图，原始 date/seq 仍作为笔记键、选择和定位依据。精确价只在选定成交并请求定位后显示，不能作为用户图形编辑；成本线使用账户同源成本。刷新行情走原训练读取边界，回到最新只调用 `resetView`，不推进日期。

## 多空反转（CHART-INVERT-01，2026-10-26 用户拍板）

- 开关由训练页（周期按钮行近旁）与回放页（周期按钮近旁）传入 `priceMirror` prop；不持久化，每会话从关开始。切换立即重喂全序列（同一 `feedData` 路径，视窗按数据装载语义回到默认），周期面不重建、撤销历史不清；既有画线先按切换前显示域快照回真实价，重喂后按新显示域恢复。
- 组件内 `loadedData` 是唯一真实序列事实源；镜像只发生在 `chartFeedData()`（feed/前插喂库最后一跳）与 `displayValue()`（B/S 标记/成本线/阶段价线/挂单标记像素锚定）。capture/emit/画线持久面（`drawings()` 反镜像读回、`restoreDrawings` 镜像喂入，对称成对）与订单悬浮文本全部真实价；悬浮信息卡从 `loadedData` 取数（交易决策信息不撒谎）。镜像基准 P₀＝本会话首次启用时已加载序列首根收盘价，解析后冻结至组件卸载（补历史前插不重算）。
- 多空反转（2026-10-28 验收整改）：主图**零水印**（无额外图面元素，不参与指针入口与监听表）；开关按钮并入副图开关组（原生 button＋aria-pressed＋`indicator-toggle` 同族样式），键盘可达。

## 监听与卸载

| 持有者 | 注册项 | 释放 |
|---|---|---|
| 图表 host | wheel（非 passive）；pointerdown capture；mousedown capture/bubble；dblclick；contextmenu | `onUnmounted` 对应移除 |
| 图表 window | pointermove；pointerup 手势处理；pointerup 历史记录；pointercancel 分隔取消；keydown capture；pointerdown capture 全局关闭 | 两处 `onUnmounted` 成对移除 |
| 图表区间统计 | window blur取消未完成统计选择/菜单；pointercancel沿已有入口取消 | 对应onUnmounted移除blur；无额外持久化或计时器 |
| 图表实例与尺寸 | visible-range / pane-drag 订阅；宿主与主图 Canvas 的 ResizeObserver；价格轴重投影的 requestAnimationFrame 及微任务 | 库公开 `dispose(host)`；observer disconnect；取消重投影帧；微任务检查 `disposed` |
| 图表录制与回放 | 150ms尾沿捕获/用户视窗操作计时器；回放恢复requestAnimationFrame | `cancelChartCapture()`、`cancelViewportOperation()`、`cancelReplayRestore()`；只读/卸载/程序恢复时不发捕获反馈 |
| Training | keydown；pagehide；document visibilitychange；保存/短提示计时器 | 卸载移除、清计时器并尝试 flush |
| App / dataStatus | window focus；document visibilitychange；状态轮询；提醒动画计时器 | 卸载移除并 `cancelDataWatchers()`、清动画计时器 |

新增监听同步登记本表。App 按训练 id 重建 Training，已结算训练可通过 URL 查询参数重开，返回首页清理参数；组件卸载不能仅移除 DOM 而留下图库实例。

相关回归：[journey](../../../../e2e/journey.spec.ts)、[pane-resize](../../../../e2e/pane-resize.spec.ts)、[m3-round3](../../../../e2e/m3-round3.spec.ts)、[compact-chart](../../../../e2e/compact-chart.spec.ts)、[chart-invert](../../../../e2e/chart-invert.spec.ts)。
