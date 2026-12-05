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
| 改公式管理/校验/预览 | [FormulaSettings.vue](./src/components/FormulaSettings.vue)：训练页「公式管理」和设置「公式指标」共用编辑器；[formulaLibraryChanges.ts](./src/formulaLibraryChanges.ts) 保存编辑器与图表共用的本页快照，不重复发布相同列表；[api.ts](./src/api.ts) 合并成功回执并按公式 ID 排队修改、删除；重开编辑器时等该条写入回执，再允许从当前库取稿 |
| 改自定义指标在预览和训练图上的形状 | [formulaPlot.ts](./src/formulaPlot.ts) 负责裁剪、时间定位、缩放范围和绘图；[FormulaPlotPreview.vue](./src/components/FormulaPlotPreview.vue) 与 [KlineChart.vue](./src/components/KlineChart.vue) 接各自的坐标系。保留 `FORMULA_<id>_<index>`；图例值与轴范围分开。支持清单见[公式规格](../docs/specs/formulas.md)。 |
| 改自动保存、撤销、刷新恢复 | [画线持久化](./src/components/docs/drawing-persistence.md) |
| 改操作录制、导入导出与离线回放 | [recording 模块](./src/recording/README.md) |
| 改颜色、蜡烛、日期、成交标记或显示根数 | [显示规格](../docs/specs/chart/display.md)，再定位 [theme.ts](./src/theme.ts)、[indicators.ts](./src/indicators.ts)、[TradeMarkerRail.vue](./src/TradeMarkerRail.vue) |
| 加界面回归或执行浏览器验收 | [E2E 入口](../e2e/README.md) 与 [测试协议](../docs/engineering/testing.md) |

[App.vue](./src/App.vue) 负责启动、首页/训练切换、按训练 id 重建视图以及数据更新状态控件；[dataStatus.ts](./src/dataStatus.ts) 是数据状态响应式单例。启动检查、回前台检查和轮询共享该 store；首页和训练页都以 `freshness` 判断新鲜度，兼容位 `needsUpdate` 不驱动黄色提醒或已最新结论。手动扫描的终态结果（包括没有新数据）和错误在训练页固定反馈区显示。

### 训练步公式工作台

训练页把已装载的 `Bar[]` 放进浏览器内的 `FormulaPreviewContext`；发往 `/api/formulas/evaluate` 的是 `trainingId`、周期和观察凭据，不是 OHLCV 数组。`FormulaSettings.vue` 仍拥有草稿、校验、试算版本与保存。训练专用编辑器、纯算窗和源码定位由 `TrainingSettings.vue` 传给同一个编辑面板；普通 SQLite 设置不依赖训练专用适配。

工作台主体在 [FormulaStudio.vue](./src/components/FormulaStudio.vue)，编辑器在 [FormulaCodeEditor.vue](./src/components/FormulaCodeEditor.vue)：只有右侧一个运行预览入口；快捷修复按模式分组、可整组或全部应用并悬停预览改动；切换公式重建编辑状态，撤销不跨文件；Ctrl+F 为顶部中文查找替换面板，长行在编辑区内部横向滚动。直达时用 `FormulaSourceEditor.vue` 显示原文本的行号和着色，用 `formulaStudio.ts` 核对返回窗口；普通设置保留原编辑方式。`indicators.ts` 中的 `chartMacd` 是训练内置 MACD 与参考层共用的递推；`FormulaPlotPreview.vue` 用同一横轴显示已披露量价、参考 MACD 和草稿，草稿图元沿用挂图的 `formulaPlot.ts` 画法。详见[公式规格](../docs/specs/formulas.md)和[工作台证据](../docs/verification/2026-12/M9-IDE-01/README.md)。

无训练的首页设置还可选择[本机导出对照](../docs/verification/2026-12/M9-IDE-COMPARE-01/README.md)。`FormulaExportCompare.vue` 只持有临时文件、口径与观察柱；`nativeExportComparison.ts` 校验屏幕表、复用现有 FormulaEngine 重算、按日期和具名输出比较。终端未写入表头的口径由人核对，不能拿当前训练行情补齐。 身份公式只用人工核对的交易所＋原表代码；[逐列证据](../docs/verification/2026-12/M9-IDE-COMPARE-01/output-evidence/README.md)区分有限数值、空值位置和差异，条件日期与绘图外观另列。两股[四份原表复核](../docs/verification/2026-12/M9-IDE-COMPARE-01/output-evidence/native-capture/batch-01-report.md)分别记录裸量与月 KDJ 的修前差异；[同批复跑](../docs/verification/2026-12/M9-NATIVE-PARITY-01/README.md)留有各步骤结果，不覆盖旧报告。

图表相关纯函数目前仍在 `src/`：几何、overlay 注册、画线快照、工具偏好、周期导航和成交聚合各自独立。`components/` 当前只有图表组件，尚无独立 chart adapter 目录。

仓库根目录执行 `npm run dev` 启动开发服务；`npm run typecheck:web` 检查 Vue 类型，`npm run build:web` 生成生产页面。开发端口为 5173，API 为 8787；Agent使用npm run agent:dev，Journey使用独立动态端口与产物；见[运行协议](../docs/engineering/parallel-development.md)。

[Vite 配置](vite.config.ts) 的 `/api` 代理显式保留原 Host，使浏览器 Origin 与访问地址一致，通过[服务入口守卫](../server/README.md#本机-http-边界)。不要改回字符串代理的默认 `changeOrigin: true`；这会使开发页面写请求被 403 拒绝。setup/control 的独立令牌与来源规则仍生效。
