# 图表组件

[KlineChart.vue](./KlineChart.vue) 持有图表实例、模式仲裁、选中与编辑状态、数据窗口、绘图历史和标记投影。现有库适配直接写在该组件中；本文档不表示已经拆出独立适配层。

```json
{"kind":"module","source_paths":["web/src/components/**"],"canonical_docs":["web/src/components/README.md","web/src/components/docs/interaction.md","web/src/components/docs/library-adapter.md","web/src/components/docs/drawing-persistence.md"]}
```

| 任务 | 正文与实现 |
|---|---|
| 应用内更新与使用说明弹窗 | [WhatsNewDialog.vue](./WhatsNewDialog.vue) 与 [UsageHelpDialog.vue](./UsageHelpDialog.vue) 由 App.vue 挂载；父级传入更新记录，已读标记缺失时首次自动提示只显示本版摘要（若有）；手动历史不裁剪。使用现有主次按钮样式与原生模态对话框。 |
| 全局更新进度与更新内容 | [UpdateProgressStrip.vue](./UpdateProgressStrip.vue) 是非模态全局进度提示，[UpdateContentDialog.vue](./UpdateContentDialog.vue) 按条呈现待更新版本内容，均由 App.vue 挂载。 |
| Shift两点区间测量 | KlineChart沿既有指针入口两次 Shift 点击取起止 K 线；[RangeMeasurement.vue](RangeMeasurement.vue) 展示 Select Box、可拖动边界与区间数据窗口，计算在[chartStatistics.ts](../chartStatistics.ts)，不接画线持久层。 |
| 常驻行情、区间统计 | KlineChart复用buildHoverModel展示常驻行情，沿既有指针入口接右键选区；[chartStatistics.ts](../chartStatistics.ts)仅对传入的已见数据计算，[统计窗口](RangeStatisticsDialog.vue)负责只读展示与模态焦点。 |
| 灰带与公式标题 | [priceGaps.ts](../priceGaps.ts) 为已见主图计算剩余区间；[formulaHeader.ts](../formulaHeader.ts) 按时间戳读取各列并计算副图上下留白。 |
| 主图均线参数 | 入口在 [FormulaStudio.vue](./FormulaStudio.vue) 下方「均线设置」，由 [maSettings.ts](../maSettings.ts) 校验，点「保存均线设置」提交。八条均线，日周月共用，默认 25/60/144，0 关闭。 |
| 改指针、快捷键、窗格或视窗 | [事件仲裁与生命周期](./docs/interaction.md)；[chartNavigation.ts](../chartNavigation.ts) |
| 升级图库、覆盖默认绘制 | [库适配登记](./docs/library-adapter.md)；[theme.ts](../theme.ts)、[indicators.ts](../indicators.ts)、[overlays.ts](../overlays.ts) |
| 改创建/编辑/撤销/恢复/保存 | [画线持久化](./docs/drawing-persistence.md)；[drawingState.ts](../drawingState.ts)、[drawingOutbox.ts](../drawingOutbox.ts) |
| 改工具形状与命中 | [drawingOverlays.ts](../drawingOverlays.ts)、[drawingGeometry.ts](../drawingGeometry.ts)、[builtInGeometry.ts](../builtInGeometry.ts) |
| 改成交聚合与影线外标记与逐笔笔记 | [TradeMarkers.vue](../TradeMarkers.vue)、[tradeMarkerLayout.ts](../tradeMarkerLayout.ts) |
| 改录制捕获或只读回放 | [录制契约](docs/recording.md)：真实动作标签、captureError、用户与程序复位 |

清空画线走统一 `confirmAction`（标题「清空画线」），图表内不弹 toast；训练态关键错误留在固定状态区或 `role="alert"`，不降级为自动消失提示。

行为定义只维护在 [交互规格](../../../docs/specs/chart/interaction.md) 与 [显示规格](../../../docs/specs/chart/display.md)；此处记录当前接线方式和维护风险。页面输入由 [Training.vue](../views/Training.vue) 编排，交易/推进成功后同步账户成本，再读取行情。

回归入口是 [前端契约测试](../../../server/test/frontend-contract.test.ts) 和 [E2E 套件](../../../e2e/README.md)。查完成状态或验收结果时转到 status，不要从实现清单推断用户验收。

[新手引导](OnboardingTour.vue) 高亮实际控件，首局和公式两章见[交互稿](../../../docs/proposals/onboarding-tour.md)。定位监听滚动、尺寸和候选列表变化，退出断开观察与键盘事件。训练页用 [OnboardingTaskHint](OnboardingTaskHint.vue) 和 [OnboardingCard](OnboardingCard.vue)；直接开局只自动展开一次，不拦交易。侧栏 [反馈](TipJar.vue) 的发现标记独立存储，打开即消除。[反馈面板](FeedbackReport.vue)只在本机服务声明了接收方式时显示提交入口；未配置时显示原邮件表单。
