# 训练引擎与账户

`engine.ts` 直接编排数据库、TDX 行情、权息及账户计算；`account.ts` 提供不访问数据库的账户运算。命令、查询尚未拆成独立服务。

| 任务 | 先读 | 实现入口 |
|---|---|---|
| 新建、推进、结算、放弃训练 | [生命周期](./docs/lifecycle.md) | `createTraining/advanceTraining/settleTraining/abandonTraining`，位于 [engine.ts](./engine.ts) |
| 随机选股、待确认、重新随机与冷却 | [随机候选与确认](./docs/lifecycle.md#随机候选与确认) | [random-mode.ts](./random-mode.ts)、[random-selection.ts](./random-selection.ts)、[终态触发器](../db.ts)、[冷却场数](../settings/training.ts) |
| 查询快照或分批行情 | [生命周期](./docs/lifecycle.md) | `trainingSnapshot/trainingBars/trainingBarsBefore/buildChartSpace` |
| 查询结算历史或只读成绩单 | [历史成绩单](./docs/history-report.md) | `historyList/historyReport`，位于 [history-report.ts](./history-report.ts) |
| 五档排行、指标口径或基准超额 | [排行与复盘规格](../../../docs/specs/training/rankings.md) | `rankingGroups/rankingsPayload`，位于 [rankings.ts](./rankings.ts)；指标纯函数 [metrics.ts](./metrics.ts)、基准读取 [benchmark.ts](./benchmark.ts) |
| 调整股数、费用、现金或成本 | [账户与成本](./docs/accounting.md) | [account.ts](./account.ts)、engine 中账户重放与权息入账 |
| 修改规则或判定完成范围 | [训练规格](../../../docs/specs/training/rules.md) | 规则冻结及 raw 权息缺口见 TRAIN-01 |
| 调查数据尾或刷新后异常 | [数据发布](../data/docs/publication.md) | [TDX](../tdx/README.md)、DATA-02 |

HTTP 参数、响应和错误映射在 [api.ts](../api.ts)，表结构与迁移在 [db.ts](../db.ts)。相关回归分布在 train-account、train-engine、rights-cost-basis、chart-cost-basis 和 full-acceptance 测试；执行要求见 [验证协议](../../../docs/engineering/testing.md)。
