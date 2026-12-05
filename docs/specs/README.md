# 产品规格

| 主题 | 何时读 |
|---|---|
| [公式指标](formulas.md) | 公式启停、快照诊断、行业指数日线范围、隐藏时间跨周期引用、公共 EMA 暖机与 M9 验收边界 |
| [训练与账户](training/rules.md) | 创建、推进、交易、权息、结算 |
| [结算历史与成绩单](training/history.md) | 历史列表、只读事实成绩单与防未来守卫；已交付 |
| [五档排行与成绩单入口](training/rankings.md) | 排行分组、冻结指标口径与成绩单入口；K 线复盘展示暂缓 |
| [图表与工具](chart/interaction.md) | 显示、周期、手势、画线与保存 |
| [行情与更新](market-data/requirements.md) | 来源、覆盖、历史修订和更新入口 |
| [后续范围](roadmap.md) | M4/M5/R2与V2 |
| [操作录制](recording.md) | 默认开启、开关、状态提示、导出分享与回放；已交付并验收 |
| [v0.4 设计提案](../proposals/v0.4-training-clock-orders-notes.md) | 开盘/收盘训练时钟与价格型条件单已在 v1.2.7 部分交付；成交理由和完整回放兼容仍待实现 |

规则定义应有行为；实现缺口见[任务](../work-items/README.md)。既有M0/M1/M2验收见[基线阶段](../work-items/milestones/BASE.md)。

2026-11-30：在 `task/M9-ACCEPT-HOLD` 以 `v1.3.9@9215b88` 为基线恢复公式开发；公开的 v1.3.9 不含公式功能，原 C2 候选不是本轮验收包。 当前范围见[公式规格](formulas.md)与[接续任务](../work-items/tasks/M9-RESUME-01.md)；旧候选及首次失败继续由[历史工程交接](../verification/2026-11/M9-ENABLE-01/engineering-handoff.md)留档。
