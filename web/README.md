# 前端
Vue 3 页面和 klinecharts 图表运行在此目录。API 类型与请求封装在 [src/api.ts](./src/api.ts)，训练交易和防未来口径由 [训练规格](../docs/specs/training/rules.md) 定义。
成绩单的逐笔成交表由 [HistoryReport.vue](src/components/HistoryReport.vue) 展示；窄窗时仅表格区域横向滚动，保留全部列，可聚焦后用方向键查看，不能靠裁掉数值消除页面溢出。
```json
{"kind":"module","source_paths":["web/**"],"canonical_docs":["web/README.md","web/src/components/README.md","web/src/views/README.md"]}
```
| 要做的事 | 从这里读 |
|---|---|
| 改页面布局、周期请求、账户同步或快捷键 | [views 页面编排](./src/views/README.md) |
| 改图表命中、手势、画线或库依赖 | [components 图表入口](./src/components/README.md) |
| 改公式管理/校验/预览 | [FormulaStudio.vue](./src/components/FormulaStudio.vue)：侧边栏「公式」打开或关闭工作台，训练进行中由 [formulaStudioPanel.ts](./src/formulaStudioPanel.ts) 锁定并提示；[formulaLibraryChanges.ts](./src/formulaLibraryChanges.ts) 保存编辑器与图表共用的本页快照，不重复发布相同列表；[api.ts](./src/api.ts) 合并成功回执并按公式 ID 排队修改、删除；重开编辑器时等该条写入回执，再允许从当前库取稿 |
| 改自定义指标在预览和训练图上的形状 | [formulaPlot.ts](./src/formulaPlot.ts) 负责裁剪、时间定位、缩放范围和绘图；[FormulaPlotPreview.vue](./src/components/FormulaPlotPreview.vue) 与 [KlineChart.vue](./src/components/KlineChart.vue) 接各自的坐标系。保留 `FORMULA_<id>_<index>`；图例值与轴范围分开。固定位置绘图（`DRAWTEXT_FIX`／`DRAWNUMBER_FIX`，V14-FORMULA-04 新增）由同一文件按窗格绘图区的百分比定位（TYPE 0 左对齐、1 右对齐，`&` 折行，超 250 字符截断并提示），无效坐标只提示不补画；定位规则见[公式规格](../docs/specs/formulas.md)。支持清单见[公式规格](../docs/specs/formulas.md)。 |
| 改预览区参数图例或代码区高亮联动 | [formulaOutputMap.ts](./src/formulaOutputMap.ts) 用词法器 Token 的行列给出输出声明（`名称:表达式`）的名称与源码区间，中间变量（`名称:=表达式`）不是参数、不入图例；[FormulaStudio.vue](./src/components/FormulaStudio.vue) 按源码声明顺序列出将绘制到预览图中的参数（颜色 + 名称），鼠标悬停或键盘聚焦某项时，经 [FormulaCodeEditor.vue](./src/components/FormulaCodeEditor.vue) 的 CodeMirror Decoration 高亮该输出名的声明处；颜色按画笔同口径（`plotColor`）从源码静态推导，同一参数在未求值/已求值两态之间不变色，`NODRAW` 输出标「仅图例」，逐根按涨跌着色的输出（`VOLSTICK`/`COLORSTICK` 柱）用涨/跌双色块并标「按涨跌着色」，`DRAWICON` 按第三参数（方向标记）的取值给单色块（字面量 1／2）、给双色块并标「按图标方向着色」（第三参数逐根取值），第三参数是字面量但不在 {1,2}（画布整条不绘制）则不给颜色并标「不绘制」，图例不随预览结果消失 |
| 改退出协调的会话登记或刷新行为 | [lifecycleIdentity.ts](./src/lifecycleIdentity.ts)：顶层窗口幂等键、文档实例与窗口租约；登记协议见[后端说明](../server/README.md) | 复制标签页继承 sessionStorage 时另起独立窗口；抢不到租约时不静默换键，而是把原键上报服务端裁决（回收残留会话 / 另发新键），避免留下阻塞退出的幽灵会话 |
| 改自动保存、撤销、刷新恢复 | [画线持久化](./src/components/docs/drawing-persistence.md) |
| 改操作录制、导入导出与离线回放 | [recording 模块](./src/recording/README.md) |
| 改颜色、蜡烛、日期、成交标记或显示根数 | [显示规格](../docs/specs/chart/display.md)，再定位 [theme.ts](./src/theme.ts)、[indicators.ts](./src/indicators.ts)、[TradeMarkerRail.vue](./src/TradeMarkerRail.vue) |
| 改常驻版本号、更新日志或离线使用说明 | [App.vue](./src/App.vue) 负责健康接口版本与弹出门控并挂载全局进度条和更新内容弹窗；侧栏常驻「更新」入口（有新版显示红点），右下角全局进度提示由 [UpdateProgressStrip.vue](./src/components/UpdateProgressStrip.vue) 呈现，更新内容由 [UpdateContentDialog.vue](./src/components/UpdateContentDialog.vue) 分条展示、条目由 [updateFlow.ts](./src/updateFlow.ts) 的 `releaseNoteItems` 拆分；训练进行中只显示非模态进度、不弹模态。[whatsNew.ts](./src/whatsNew.ts) 提供纯版本筛选与已读状态；[whats-new/index.ts](./src/whats-new/index.ts) 静态收录摘要；设置入口由 [WhatsNewDialog.vue](./src/components/WhatsNewDialog.vue) 与 [UsageHelpDialog.vue](./src/components/UsageHelpDialog.vue) 呈现。 |
| 加界面回归或执行浏览器验收 | [E2E 入口](../e2e/README.md) 与 [测试协议](../docs/engineering/testing.md) |
预览区参数图例的颜色口径与词法边界：`formulaOutputMap.ts` 的颜色按画笔同口径（`plotColor`）从源码静态推导——数值型输出按输出层序号取调色板（层序号＝引擎 `outputs` 下标＝`plotLayers` 的层序号），绘图型输出（`DRAWTEXT` 等，进 `drawings` 不进 `outputs`）取自带 style 色，没有自带色就取画布最后一层的线色；因此同一参数在未求值与已求值两态之间不会变色。颜色不变量（范围限定于单色项与形态可静态判定的项）：**单色图例项的色块必须等于画布对该项实际使用的着色**，且不得出现画布上永远不会出现的颜色；逐根按涨跌着色的输出（`VOLSTICK`/`COLORSTICK` 柱体）画布颜色随每根 K 线变化，单色块无法诚实表达，改用涨/跌双色块并标「按涨跌着色」，双色取自 `formulaPlot.ts` 导出的 `PLOT_UP_COLOR`/`PLOT_DOWN_COLOR`（与画笔同一来源，不另写死色值）。`DRAWICON` 的箭头颜色由**第三参数（方向标记）的取值**决定，不按 K 线涨跌：第三参数是数字字面量 1 → 单色块 `PLOT_UP_COLOR`，字面量 2 → 单色块 `PLOT_DOWN_COLOR`；不是数字字面量（假设逐根取 1 或 2）→ 双色块并标「按图标方向着色」；若运行时取值越界，画布投影层会丢弃该图元并给出警告，图例仍按双色块呈现；是数字字面量但不在 {1,2} → 画笔整条不绘制，图例不给颜色并标「不绘制」。预览图例现在只有一处：独立预览窗页脚的固定高度条带（工作台小窗画布已摘除，窗内也不再画 klinecharts 内置图例块）；色块与画笔同源（`formulaPlot.ts` 的 `plotOutputColors()`），不会对同一输出给出矛盾颜色。同名重复声明时，图例色与高亮都指向**引擎取样式的那一处**（`ast.body` 里第一个同名声明）。声明位置只来自词法器 Token：词法扫描以 `;` 或换行作语句边界，而 parser 明确「换行不是语句分隔符」，两者对能通过 parser 的源码结论一致，只有 parser 报错而词法能过的源码（缺分号多行）才会出现图例与 AST 不一致。
[App.vue](./src/App.vue) 负责启动、首页/训练切换、按训练 id 重建视图以及数据更新状态控件；[dataStatus.ts](./src/dataStatus.ts) 是数据状态响应式单例。启动检查、回前台检查和轮询共享该 store；首页和训练页都以 `freshness` 判断新鲜度，兼容位 `needsUpdate` 不驱动黄色提醒或已最新结论。手动扫描的终态结果（包括没有新数据）和错误在训练页固定反馈区显示。
**更新前后是两条路径。** 侧栏「更新」只有在还有待处理的更新通知时才展示远端说明，否则进入「关于与更新」。桌面升级后提示和「设置 → 关于与更新 → 更新日志」使用包内版本索引。后者的日期是说明维护日，已读键按版本而非文字变更。v1.3.9 没有已读键，首次自动提示聚焦本版；有已读记录时显示此后所有非空更新，手动回看保留历史。编辑摘要、生成远端文案及核对步骤见[发布规则](../docs/engineering/release.md)。

### 公式工作台与训练锁定

训练中侧栏入口保持锁定。结算后选择「留在当前界面」时，[训练页](src/views/Training.vue)把已经收到的结算快照交回 [App](src/App.vue)，只同步同一局的已结算结果，避免侧栏沿用开局状态误锁工作台。此操作不重新开局、不切换图表、不写训练库。

训练页把已装载的 `Bar[]` 放进浏览器内的 `FormulaPreviewContext`；发往 `/api/formulas/evaluate` 的是 `trainingId`、周期和观察凭据，不是 OHLCV 数组。`FormulaStudio.vue` 拥有草稿、校验与保存。公式编辑器（`FormulaCodeEditor.vue`，CodeMirror 6）和源码定位（`formulaStudio.ts` 的 `sourceLocation`，经 `formulaEditorLanguage.ts` 的诊断传给编辑器）都由 `FormulaStudio.vue` 自己使用，不再由设置面板注入；普通 SQLite 设置面板不承载公式编辑。`FormulaCodeEditor.vue` 基于 CodeMirror 6，负责行号、着色与诊断，以及行号拖选、三击选行、可见选区、缩进和中文查找替换交互。V14-PREVIEW-MERGE-01（用户 2026-12-08/09 拍板）之后工作台不再有小窗试算画布：`FormulaPlotPreview` 与 `runPreview` 已从工作台摘除（组件本身保留给 `FormulaExportCompare.vue` 的导出对照），预览只剩公式 IDE 内的独立预览窗。训练进行中公式 IDE 不可用（`formulaStudioPanel.ts` 的锁定态，提示「训练进行中不能使用公式 IDE；训练结束后或退出模拟训练模式后才能使用公式 IDE。」），训练结束或退出模拟训练模式后恢复；预览入口都在 IDE 内，随 IDE 一并关闭。详见[公式规格](../docs/specs/formulas.md)和工作台证据。

编辑器内的长行横向滚动，不会撑宽工作台。有位置的问题条和修复建议可按原文行列定位，目标行居中并短暂标亮；点「一键修复」才会改源码，可撤销、不自动保存。[formulaSourceIssues.ts](./src/formulaSourceIssues.ts) 区分代码、字符串和注释中的全角标点；只有代码里的标点算语法错误。预览窗通过 `evaluated` 回传求值结果，工作台只接收同一份草稿的结果。运行期错误和下游留空分别标色并按行加下划线；源码改动后清除旧结果。状态栏和检查器共用渲染失败条目总数。没有有效行号的诊断仍列为错误，注明「位置未知」，不跳转、不标亮。

工作台顶栏的[复制 AI 转换提示词](./src/components/FormulaMigrationPrompt.vue)只将[随包规则及能力清单](./src/formulaMigrationPrompt.ts)写入剪贴板，失败可手动全选；不接收草稿参数、不调用聊天服务。默认首块只给本证券独立输出，未确认的跨品种、板块、行业和快照等整条分支进入增强清单；内置指标与跨品种示例在默认引擎执行。规则与版本维护见[迁移说明](../skills/README.md)。

首页没有活动训练时，可在工作台的「通达信对照」页签核对本机导出。`FormulaExportCompare.vue` 只持有临时文件、对照依据与观察柱；`nativeExportComparison.ts` 校验屏幕表，调用现有 FormulaEngine 按通达信原表语义重算草稿，再按日期和具名输出比较。表头未列出的对照依据由人核对，不能拿当前训练行情补齐。身份公式只用人工核对的交易所＋原表代码；逐列证据区分有限数值、空值位置和差异，条件日期与绘图外观另列。两股四份原表复核分别记录裸量与月 KDJ 的修前差异；同批复跑留有各步骤结果，不覆盖旧报告。

### 按钮体系
同一动作行里的主操作与次按钮必须同高、同字号、同字重，只用填充色区分主次。几何统一只在容器级完成（`.settle-actions`／`.data-confirm-actions`／`.settings-actions`）：弹窗行取 `--control-h-lg`（36px），面板行取 `--control-h-sm`（26px）；基础类 `.trade-action`／`.ghost-button` 的 26px 高度不动（`server/test/ui-scale-contract.test.ts` 锁定该基线）。
确认、保存、更新这类中性主操作用 `.primary-action`，底色走 `--color-accent-fill`（暗色经 token 自动翻转），不再借用交易面板买键的涨红语义。`.trade-action.buy`／`.trade-action.sell` 与 `--color-up-fill`／`--color-down-fill` 只属于交易面板的下单买／卖键，不得挪用到确认、保存、更新类按钮上。
契约见 `server/test/button-system-contract.test.ts`；本轮改动与验证记录见 V14-BTN-01 验证记录。
### 独立预览取数（V14-PREVIEW-02）
[api.ts](./src/api.ts) 新增两个客户端函数，取数与训练解耦，界面入口仍遵守公式 IDE 的训练锁定：
- `evaluateFormulaPreview({ code, source | formulaId, timeframe?, limit? })` → `POST /api/formulas/preview`。省略 `limit` 即取该证券**全部历史**；结果只给紧凑日期轴 `axis.dates`（与行情同日期键）与数值数组 `outputs[].data`，并带 `axis.totalBars`/`axis.truncated` 自报是否截断，`dataSource.windowed` 自报本次是否来自显式 limit 造成的**实际裁短**窗口重算。
- `fetchIndependentKline(code, { timeframe?, from?, to?, adjust? })` → `GET /api/kline/:code?scope=independent`。返回 OHLCV `bars`（V14-PREVIEW-MERGE-01 起**默认前复权**，基准日＝本机该品种最后一根日线；与公式预览同一价格基准）与 `totalBars`/`returnedBars`/`windowTruncated`（窗口裁切标志，与求值端的 `truncated` 不同名）；`from`/`to` 只支持 `tf=1D`，周/月带日期窗口会被服务端 400 拒绝。独立预览窗只请求一次 `tf=1D`，周/月在窗内按 `formulaIndicators.ts` 的 `aggregatePreviewBars` 现场聚合（周键＝所在周周一、月键＝`YYYY-MM`，与服务器 `aggregateBars` 同规则）。
显式 `limit` **实际裁短**（`limit` 小于该周期的全量根数）时才是独立窗口重算：窗口内指标暖机起点随之改变，同一日期同一公式的数值与全历史口径不可直接比较（`dataSource.windowed` 为 `true` 即表示窗口重算；`limit` 不小于全量根数时窗口等于全历史、`windowed=false`，数值与全历史同源）。
既有函数（`evaluateFormula` 等）的返回形状未变；训练挂图仍走原路径、只用已披露行情。独立预览悬浮窗 UI 属 V14-PREVIEW-03。
图表相关纯函数目前仍在 `src/`：几何、overlay 注册、画线快照、工具偏好、周期导航和成交聚合各自独立。

[分章实操](./src/components/OnboardingTour.vue)从真实行情入口和公式侧栏分别进入，[步骤映射](./src/onboarding/guide.ts)只读页面状态，表单仅创建成功后交给训练提示；工作台切章保留草稿，自动校验不替代手动点击。首见反馈红点与新手引导相互独立。[训练图公式读数](./src/formulaHeader.ts)与固定文字分区；[价格缺口](./src/priceGaps.ts)从已知柱计算，不读取公式和行情接口。训练提示卡按可用图表区域放置，避开图例行、坐标轴和画线工具，收卡不代表完成操作。

[陪伴猫](../docs/specs/companion.md)：[选择框](./src/components/CompanionPicker.vue) 在启动页与设置共用；[侧栏](./src/components/TipJar.vue) 将摸猫和反馈分成两个按钮，未领养也能反馈。[反馈请求和待确认草稿](./src/feedbackReport.ts)与原邮件草稿分开，详见[反馈规则](../docs/specs/feedback.md)。[手势](./src/companion/stroke.ts) 只接管在猫上按下的主指针：单击给气泡，长按往返时眯眼蹭手，按折返节奏逐句回应，不补发单击。[台词](./src/companion/voice.ts)分角色与场合洗牌。普通陪伴由 Training 在行情加载确认后发送无载荷事件，和行情场景评分分开。眼神只读窗口内的位置，生命周期见[交互说明](./src/components/docs/interaction.md)。

图表特效的公共层已从 [klinePop.ts](./src/klinePop.ts) 抽出：内核 [fx](./src/fx/)（统一时钟、单槽取消、层工厂、应用内开关与遮挡门、效果清单）与图表宿主 [chartfx](./src/chartfx/)（蜡烛投影、布局确认、挂层与撤层；连续推进每根一槽，已播轨道只在接收新行情后重锚，不重启时钟）；角色宿主 [characterfx](./src/characterfx/) 通过统一时钟和单槽撤销承载侧栏三只猫的 WAAPI 动作；[陪伴模块](./src/companion/) 负责选择偏好、角色短句、眼神跟随和场景评分，分层与五条硬规则见[动画基础设施提案](../docs/proposals/animation-infrastructure.md)。
### 独立预览悬浮窗（V14-PREVIEW-03）

[FormulaPreviewWindow.vue](./src/components/FormulaPreviewWindow.vue) 是公式 IDE 内的独立预览悬浮窗，也是唯一预览：检查器里的输入框按代码／中文名／拼音首字母检索证券（`searchStocks`），确认后打开窗体，显示主图与副图；尺寸只留两档——「与训练行情区同尺寸」（**固定视口比例 88vw × 84vh**，不测量也不跟随训练行情区的实际像素尺寸，档位名沿用既有界面文案）与「全屏」（铺满视口），没有第三个尺寸。行情取该证券**本机完整日线**（前复权，基准日＝该品种最后一根日线），同屏上限复用 [chartNavigation.ts](./src/chartNavigation.ts) 的 `MAX_VISIBLE_BARS`；窗内页脚图例条带固定高度（`--preview-legend-height`），绘图区按同量收缩。

只读取数：窗内只用 `fetchIndependentKline` 与 `evaluateFormulaPreview`，不读训练状态、不用训练快照、不调带 `trainingId` 的接口；入口随训练中的 IDE 一并关闭；行情只取一次 `tf=1D` 且显式传 `adjust: 'forward'`（与公式同价格基准；公式引用的其它品种也前复权、各取自己完整日线），公式不传 `limit`（全历史）。独立预览与训练彼此独立：不按推进日截断、不用训练那局的基准日，也不跟训练同轴。两路数据按日期键一一对应后才允许叠加绘制，不一致时窗内明示原因并停止叠加。

[KlineChart.vue](./src/components/KlineChart.vue) 的 `standalone` 开关（默认 false）让预览实例不注册**常驻**的 window／document 级监听、不 Teleport 到宿主槽位、不外发 `chartCapture` 与 `operation`；训练页不传该开关，行为一字不变。独立实例的指针收尾挂图表宿主（`pointermove`／`pointerup` 与窗格分隔条的 `pointercancel`），手势进行期间临时挂 `window` 的 `pointerup`／`pointercancel`／`pointermove`／`blur` 兜底并在收尾时立即摘掉——窗口里始终不存在独立实例留下的常驻全局监听。键盘由预览窗口挂载时监听 window，卸载时移除；跳过输入控件，画布失焦仍能用 ↑↓ 缩放、Shift+←→ 平移、Home 复位、[ / ] 切周期。价格轴滚轮或拖动调纵轴，双击恢复自适应。[chartYAxisFit.ts](./src/chartYAxisFit.ts) 负责可见价格带提取与自动范围保护的纯计算：训练页与独立预览共用同一规则，范围超过可见价格带的 1.6 倍时收到价格带上下各留 5%，先合并最新视窗阶段价；退化价格带保持原范围。[KlineChart.vue](./src/components/KlineChart.vue) 仅在自动纵轴范围调用，价格轴手动缩放不受影响。日期对齐、同屏上限、窗内周月聚合（`aggregatePreviewBars`）、输出图例与证券解析的纯函数在 [formulaIndicators.ts](./src/formulaIndicators.ts)。图元文字**两边都不做自动避让**（V14-PREVIEW-MERGE-01）：训练页与独立预览都按源码顺序即时绘制；`formulaPlot.ts` 的 `layoutPlotLabels` 保留但不参与绘制，窗格边界仍传给绘制层给 `DRAWTEXT_FIX`／`DRAWNUMBER_FIX` 换算百分比锚点。独立实例还关掉了 klinecharts 内置图例块（`KlineChart.vue` 的 `applyLegendVisibility`，`showRule: 'none'`），光标悬停读数（hover-card）照常保留。

### 公式失败的可见原因
[公式诊断适配](src/formulaDiagnostics.ts)把 `diagnostics` 与旧 `unsupported` 放在一起核对，避免同一原因重复计数。[工作台](src/components/FormulaStudio.vue)按错误、警告、信息分组并定位到当前源码；[独立预览](src/components/FormulaPreviewWindow.vue)区分整行留空与数值问题。[挂图](src/formulaIndicators.ts)保留运行诊断，[窗格和状态行](src/formulaStudio.ts)共享提示。引擎选择与内部记录见[求值器索引](src/formula-engine/README.md)，不是界面选项。

引擎未实现的函数会进依赖报告：`web/src/formula-engine/capabilities.ts` 的 `ENGINE_FUNCTION_NAMES` 是解释器实际派发表的实现集，未收录的名字状态为 `unsupported`、原因写明「引擎未实现该函数或拼写有误」，与数据缺项（`unavailable`）分开。训练图里挂载的公式求值失败时，`formulaStudio.ts` 的 `formulaPaneFailures` 给出「哪条公式、权威错误、哪些缺项」，`KlineChart.vue` 把它贴在窗格图例位下方（默认只显示一行角标），`Training.vue` 的状态行给出同一句说明；副图公式失败时窗格仍然保留，不静默消失。（V14-FORMULA-CTX-01 起只有仍会整条报错的失败才走这条路径；按行留空的语句改由 `formulaPaneNotices` 的按行提示与编辑器高亮承担。）
失败文案的形状（`formulaStudio.ts`）：权威错误 `render.error` 恒在最前，缺项清单只是补充；缺项只算阻断求值的项（`unavailable`／`unsupported`），证据不足的项（`unverified`／`undetermined`）单列在 `notes` 里、文案分「缺项：」与「提示：」；缺项按 `firstMissing` 置首，其余保持依赖报告顺序（报告本身的排序口径不动；该规则保留，按行留空后整式失败路径不再产生首缺，触发路径以仍会整条报错的失败为准）；摘要最多列 5 条，其余报总数。点训练窗格角标可展开全部明细、滚动查看原因和建议；「关闭」、Esc 或点外部收起但保留角标。「不再提示」只针对该窗格当前公式，换公式或公式配置版本变化后重新显示。预览窗仍在图表外逐行显示原因。
### 纯计算技术面函数（V14-FORMULA-05）

`CON2STR`／`VAR2STR`／`SAR` 三个纯计算函数已进解释器派发表，并与 `web/src/formula-engine/capabilities.ts` 的 `ENGINE_FUNCTION_NAMES` 同步（`server/test/formula-technical-gap-contract.test.ts` 双向钉住）。口径已按 V14-FORMULA-ALIGN-01 的实机取样更新：`CON2STR(A,N)` 取末值、`VAR2STR(A,N)` 按官方口径**逐根成串**（逐根文本序列留在上下文里，不进 `FormulaResult.variables`）；成串按单精度 `Math.fround(value).toFixed(N)` 给出，负号保留，空值渲染为 `-`。`STRCAT` 取末根（非序列化），`VARCAT` 在任一操作数是逐根文本序列时逐根拼接；`IF`／`IFF`／`IFN` 的第二、三分支允许字符串。`SAR(N,S,M)` 的 S／M 按官方示例以百分比计（2%＝0.02、20%＝0.2）：首个有效值在 `BARSCOUNT=N-1` 处且等于 `LLV(LOW,N)`，段内步长 `a = 2·S/100`，段内递推 `SAR ← SAR + a·(EP − SAR)`，全程单精度；取样未覆盖的部分（反转触发条件、过渡段 a/EP、AF 累加、M 上限、通达信 EP 带前视）沿用引擎既有规则，登记为与通达信的已知差异。字符串拼接只有 `STRCAT`／`VARCAT`，`+` 仍是数值加法。逐条口径见[公式规格](../docs/specs/formulas.md)与验证记录。

### 专有数据按行提示（V14-FORMULA-10）

`web/src/formula-engine/proprietaryDataScan.ts` 是纯计算扫描模块：整名精确匹配（大小写不敏感）、`//` 与 `{}` 注释内不报、字符串内只识别跨品种引用形状、`FINANCE` 只在第一个实参是字面编号时判定编号。名单在 `proprietaryDataLists.ts`＝官方专有数据名单 − 引擎已实现集（动态读取，不硬编码快照）。

`FormulaStudio.vue` 把检出结果单列为检查器「专有数据调用」分组（与「数据依赖」并列，不占 `firstMissing`、不改 V14-FORMULA-01 的状态语义），每条可点击定位；`FormulaCodeEditor.vue` 用 `proprietaryRanges` 在编辑器里按区间标注。**提示级**：不改源码、不自动注释、不写公式库、不自动保存，也不拦截「运行预览」按钮。**预览不阻断**（本轮达成）：解释器对「本机取不到」的调用一律按行记一条提示并整行留空（NaN），其余语句照常求值出图——名单里的专有函数、以及本次取不到数据的 `FINANCE(n≠3)`／`INBLOCK`／跨品种引用（现势数据闸门拒绝、未注入数据源、本机缺该证券/字段、数据源如实报错如市场不唯一）都走这条口径；V14-FORMULA-CTX-01 起，`FINANCE(3)`、证券上下文函数（`NAMELIKE`／`CODELIKE`／`HYBLOCK`／`DYBLOCK`／`GNBLOCK`／`FGBLOCK` 等）、pending 能力（如 `FROMOPEN`）、缺已披露日历与**未定义的名字**也只让该语句整段留空并按行标出（`kind:'runtime'`），引用它的下游语句按 `kind:'downstream'` 跟着留空；语法错误、参数个数或类型错误、未知函数（拼写错误）、固定实参口径错、辅助公式引用结构错、零行情与行业指数用在周／月轴仍整体报错。留空不是假值：不得用 0、别的编号或现势值顶替；该语句已产生的绘图一律回滚。提示文案写明第几行第几列、这一行不生效、可以删掉或注释掉、为什么。

按行提示的展示位：独立预览悬浮窗（`FormulaPreviewWindow.vue`）在报错区下方单列「有 N 行不生效、已留空」并逐条给出行号与原因；训练图窗格（`KlineChart.vue`）用 `formulaStudio.ts` 的 `formulaPaneNotices` 在图例位下方留常驻提示（与失败提示同一位置口径，`.pane-notice` 告警色），`Training.vue` 状态行同步同一句；训练页试算沿用 `FormulaSettings.vue` 的告警列表。原始诊断走 `unsupported` 字段（服务端 `unsupportedCallsOf`、前端 `unsupportedCallsOf`），人话文案并入 `warnings`。跨辅助公式的提示会累积，失败分支也保留；位置与原因都相同的诊断只保留一条（跨周期广播会把辅助公式按组重算多次，不得把一行报成多行）。公式 IDE 的编辑器按行高亮出错行（`cm-failure-line-runtime`）与受上游影响的行（`cm-failure-line-downstream`），问题列表新增按行失败条目并可定位。

### 窗格指标切换菜单
主图/副图左上角的指标切换按钮及其展开菜单在 [KlineChart.vue](./src/components/KlineChart.vue)；定位纯函数与常量在 [chartPaneLayout.ts](./src/chartPaneLayout.ts)：`clampPaneMenuToViewport(视口尺寸, 锚点矩形, 菜单尺寸)` 把菜单钳制在视口内（优先按钮下方，放不下翻到上方，再放不下压缩高度并内部滚动），菜单盒整体不越界、选项全部滚得到。组件只负责量测锚点与菜单尺寸并接线，不在视图层散落魔法数。

菜单的水平位置另有一条净空口径：普通窗格菜单的左缘取「所有窗格切换按钮的**实测最大右缘** ＋ `PANE_MENU_ANCHOR_GAP`」（`clampPaneMenuToViewport` 的可选参数 `clearLeft`；不传时行为与净空前逐字相同），因此展开的菜单与任何窗格切换按钮都不横向相交。按钮宽度可变（最宽 136px），净空基准因此取实测**最大**右缘而不是锚点自身右缘。「＋副图」菜单在图表右下角、右对齐，不套净空；视口放不下净空位置时由既有钳制优先，菜单仍不越出视口。
钳制结果里的盒宽（`min(自然宽, 视口宽 − 两档边距)`）必须随位置一起写进菜单的行内样式（`width`），否则盒子仍按样式表的固定 248px 渲染，视口窄于 264px 时右缘照样越界。菜单用 `position: fixed`，因此 `.pane-selectors` 必须 `<Teleport to="body">`，且 `html`/`body` 与菜单祖先层上不得出现 `transform`/`filter`/`backdrop-filter`/`perspective`/`contain`/`will-change`（变换类）：它们会接管固定定位的包含块，让钳制出来的视口坐标失准。
菜单与按钮的层叠、选项形态与字号：菜单 `position: fixed`＋`z-index: 3`，切换按钮 `z-index: 1`（展开的菜单盖在兄弟窗格按钮之上）；选项只渲染一行（勾选位＋名称），描述（如「已在副图 N · 选择后交换」）改为悬停提示，`used` 降色样式与「＋副图」菜单的过滤逻辑不变；切换按钮 12px（`--font-size-sm`）、菜单项 11px（`--font-size-xs`），均不低于 11px 硬下限。按钮几何（最宽 136px、左偏 6px）与内置图例让位口径见 `chartPaneLayout.ts` 的 `paneSelectorLegendOffset()`。
仓库根目录执行 `npm run dev` 启动开发服务；`npm run typecheck:web` 检查 Vue 类型，`npm run build:web` 生成生产页面。开发端口为 5173，API 为 8787；Agent使用npm run agent:dev，Journey使用独立动态端口与产物；见[运行协议](../docs/engineering/parallel-development.md)。
[Vite 配置](vite.config.ts) 的 `/api` 代理显式保留原 Host，使浏览器 Origin 与访问地址一致，通过[服务入口守卫](../server/README.md#本机-http-边界)。不要改回字符串代理的默认 `changeOrigin: true`；这会使开发页面写请求被 403 拒绝。setup/control 的独立令牌与来源规则仍生效。

### 统一操作提示与确认框（V14-UI-FEEDBACK-01）

- 操作成功/导出等瞬时反馈统一走 [toast.ts](./src/toast.ts) 的 `showToast`：同一句话在屏时再次触发只原地刷新并重新计时，默认 2 秒自动消失，最多同时 4 条。
- 关键错误（交易、训练、保存、连接失败）仍留在页面内的 `role="alert"` 常驻区域，不降级成自动消失的 toast。
- 破坏性操作统一走 [confirm.ts](./src/confirm.ts) 的 `confirmAction`，由 [ConfirmDialogHost.vue](./src/components/ConfirmDialogHost.vue) 呈现；确认框带焦点圈定、Esc 取消、背景 `inert`。
- 训练进行中不主动弹 toast；图表区域不出现 toast。
- 设置页（训练默认设置／偏好／数据目录／关于与更新）已迁移（V14-SETTINGS-FEEDBACK-01）：保存、复制诊断等瞬时成功反馈走 `showToast`，错误留在页内 `role="alert"`，下载并更新的确认走 `confirmAction`。

### 收藏与历史

统一入口 [History.vue](src/views/History.vue) 保留成绩单和录像操作；[CollectionBoard.vue](src/components/CollectionBoard.vue) 管理已结算训练的引用，[TrainingFavorites.vue](src/components/TrainingFavorites.vue) 保存和恢复开局参数。两者不修改录像库的分类。交互边界见[历史规格](../docs/specs/training/history.md)。
