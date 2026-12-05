# M9-PARAMETERS-01 工程收据

## 当前候选的工程收据

运行时、构建与测试差异见 [117 路径清单](runtime-files.sha256)，含删除标记，SHA-256 `6097655afbb785ab3634cc1aeaa5a19ff1f291b93f71c1c02e552a86874d18e4`。原始日志保存在工作区 `.control/tmp/M9-PARAMETERS-01-20261201/`，下列编号均为该处日志前缀。浏览器由运行器另建库和端口；冻结行情截止 2026-09-16，快照清单 SHA-256 `6258729b56a7ed0091c17c2de64250bf8c4ff59623920cf39fa3790e32a8d699`。

| 验证 | 命令和结果 |
|---|---|
| 审查反例 | `vitest … server/test/formula-parameters-product.test.ts -t 'rejects removal or rename'` → `1`，同名 `DRAWICON` 赋值实际 `200`、应为 `400`（24）。参数缺省与迁移定向三文件复跑 → `0`，11/11（25）。保存检查复用现有绘图函数分类，`:=` 有画图、`:` 无画图都拒绝，错误文本匹配、SQLite 整行不变；受命名数值声明替代则允许。只读复核关闭审查项；不等于整批批准。 |
| 服务端/引擎专项 | `node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts server/test/formula server/test/m9- server/test/frontend-contract.test.ts server/test/drawing-persistence-contract.test.ts server/test/recording-chart-capture.test.ts server/test/chart-pane-layout.test.ts --reporter=dot` → `0`，47 文件、911/911（27）。训练开盘/收盘用同一 `query_only` 连接验证披露边界及试算不写库。 |
| 构建 / 桌面契约 | `npm run build`、`npm run build:desktop:main` 均 → `0`（26）；保留 Vite 包体提示。`vitest … --config desktop/vitest.config.ts desktop/test/m9-package-resume.test.ts` → `0`，1/1（30）；不是实际安装。 |
| Edge | `npm run journey -- e2e/formula-parameters.spec.ts e2e/formula-manager.spec.ts --retries=0` → `0`，5/5（28，`run-53c0301c-809f-4d47-87df-2785cd5b6bc0`）。保留早轮失败：参数保存错误提示未出现，五套合跑为 23 通过/1 失败（12）；补保存保护后同范围复跑 24/24（23，`run-1888a343-9884-484e-a579-649bd419c22b`，早于同名绘图修补）。两次绿灯范围重叠，不相加；不是全量 Journey。 |
| 训练闭环 | `node --import tsx scripts/verify-m2.ts` → `0`，24/24（34）；`TRAINER_VERIFY_DIR` 定向临时目录，内存 SQLite 和冻结行情，未覆盖历史全市场。 |
| 绑定 | `check-binding.mjs --strict --include-untracked`：参数 9 covered / 0 open / 0 RED，exit `0`；引擎、跨周期、公式库、UI、Agent、图表均 exit `0`。恢复矩阵 17 covered / 2 open / 0 RED，exit `3`，两行待裁定隐藏时间分组（37）。L1 只证明引用可解析；L2 见上述行为断言和下方人工核对。 |

## 未闭合门禁

- 文档范围检查 `npm run docs:impact -- --base 9215b88 --task M9-RESUME-01` → `0`（42）；`npm run docs:check`、`npm run docs:status -- --check` → `1`（43、40）。发布底座的 `CHART-ANALYSIS-01` 任务卡为 `review`，共享控制台账已为 `closed`，与公式资料无关但阻断状态页重生成。未跨任务改旧卡或手填生成摘要。
- 更早的全服务端启动/运行一轮以 Windows 原生进程退出码 `-1073740791` 结束，无完整测试摘要（11）。随后全量运行（21）在中途新增同名绘图回归，混入 RED，当次不作为同一候选的证明；仍保留原始失败和日志，不与最终专项拼接。
- 本轮未完成整批浏览器 Journey。先前全量失败及 Windows 打包依赖下载超时见[恢复任务的收据](../../2026-11/M9-RESUME-01/README.md)，没有可交人工验收的新安装器。隐藏时间跨周期引用与图表对齐另待裁定，不启用已撤回的逐根分组原型。

- 当前候选完整运行 `npm test` → `1`，服务端 2780/2781（208/209 文件，35），唯一失败为 `runtime-isolation` 的进程树取消未确认终止；该命令按 `&&` 没进入桌面。随后独立 `npm run test:desktop` → `1`，370/371（34/35 文件，36），唯一失败为 `port-tree-kill` 的 Windows `taskkill` 两级进程树断言。这两个用例在未改的 v1.3.9 上已有复现记录；这轮未改测试断言或超时。原始退出码分别在 `35-current-npm-test.exit`、`36-current-desktop.exit`。
