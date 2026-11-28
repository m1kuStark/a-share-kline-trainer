# Issue #8 剩余项对账与涨停起点训练方案：工程验证

基线 `e22fc55`（`feat(chart): 合入 CHART-UX-04 成交点、右拖统计与价格尺`），分支 `task/ISSUE8-REMAINING`，2026-11-28。本支为 docs-only：只做 Issue #8 评论对账、规则提案、任务卡、静态审阅页，并启动现有产品的隔离预览；不改产品代码，不实现未冻结行为。

## 结论

Issue #8 共 17 条评论，其中 9 条独立功能/缺陷诉求：7 条已在基线实现（#0/#1/#2/#3/#5/#6/#14），1 条部分实现（#13 只完成固定对比度，自定义颜色未做），1 条规则未冻结（#12 涨停起点训练）；其余 8 条为讨论与维护者回应。

- **R1 随机模式的「涨停起点」可选条件**：基线无任何 `limitUp|limit-up|涨停` 产品实现；用户 2026-11-28 决定不新增独立模式、不额外限制事件前可见 K 线数量，改为随机模式创建页的一个可选复选框。交付[`docs/proposals/limit-up-start-training.md`](../../../proposals/limit-up-start-training.md)，现只需确认方案的 A（涨停定义）与 B（筛选范围）两组；确认前不写产品码、不建实施卡。
- **R2 指标逐项颜色**：浅色 DIF/K 的固定对比度修复已由 CHART-CONTRAST-01 交付并经用户确认；逐指标自定义颜色仍未冻结。
- **R3 解压即便携**：当前只有 NSIS 安装形态，默认数据目录 `~/.a-share-kline-trainer`；不能承诺与旧便携版等价。属发布形态边界，未在本支改代码。
- **R4 CHART-FILL-MARKS-01 卡状态**：代码 `4ffd45a` 与文档 `f589b12` 均为 `e22fc55` 祖先，`web/src/overlays.ts:6` 已注册 `bsMark`；卡仍为 `review`/`integration_ref:null`，属文档回填滞后，不是功能缺失。由 root/卡主回填，本支不改他人任务卡。
- **R5 Issue 对外回复**：由 root 统一处理；本支未回复、未合并、未推送。
- **R6 侧边栏/菜单栏布局**：悬浮面板已由 v1.3.7 验收（UI-TOOLBAR-01/02/03）；若仍要侧边栏，应另立 UX 任务。

逐条评论、证据链接和范围边界见任务卡 [`ISSUE8-REMAINING.md`](../../../work-items/tasks/ISSUE8-REMAINING.md)。

## 交付文件

| 文件 | 说明 |
|---|---|
| [`docs/proposals/limit-up-start-training.md`](../../../proposals/limit-up-start-training.md) | 随机模式可选条件、收盘封板定义、板块/ST 日期表、起点/推进、采样/遮蔽、API/DB、验收矩阵 LU-01–LU-17、待确认 A/B |
| [`docs/work-items/tasks/ISSUE8-REMAINING.md`](../../../work-items/tasks/ISSUE8-REMAINING.md) | 17 条评论逐条对账、剩余项 R1–R6、回归证据、门禁与边界 |
| [`docs/proposals/README.md`](../../../proposals/README.md) | 提案索引新增一行，明确“未实现、未验收” |
| [`preview.html`](preview.html) | 自包含静态审阅页，不启动产品服务 |
| 本记录 | 已验证命令、结果、未跑项与限制 |

## 2026-11-28 方案改版（按用户反馈）

用户 m05102 指出：不应限制涨停事件前可见 K 线的数量；涨停模式可以直接做成现有随机模式下的一个条件，用户自行决定是否打开，只确认涨停定义和筛选条件，其余按推荐默认。

据此，方案从“独立模式 + 60 根观察 + 200 根预热 + D1–D11”改为：

- 不新增独立入口，随机模式创建页增加复选框“涨停起点（从涨停次日收盘开始）”；
- 删除事件前 60 根观察区和 200 根预热的数量上限，图表历史沿用随机模式现有窗口，指标沿用既有预热；
- 起点仍为 `S = E 的下一交易日`，训练推进默认 20 根；
- 成绩仍是 `range_mode='random'`，另记 `limit_up_start=1` 标签，默认不与普通随机混排；这不是独立模式；
- 待用户确认的只剩 A 涨停定义（收盘封板、E 一字板、S 可交易性、涨停价）与 B 筛选范围（板块、ST/退、前 20 根、复权日、连续板、日期范围、采样），见方案第 9 节。

本次改版只动 docs 与静态预览，未改产品代码；此前 51 项定向回归仍针对基线既有能力，与改版后的方案不构成实现证明。

## 回归证据

本轮未改产品代码，只对与 #8 已实现项直接相关的既有测试做定向回归。使用独立数据库，未接触个人训练库：

```powershell
New-Item -ItemType Directory -Force -Path '.runs'
$env:TRAINER_DB=(Join-Path (Get-Location) '.runs\issue8-test.sqlite')
npx --no-install vitest run --config server/vitest.config.ts server/test/training-fees.test.ts server/test/fill-marker.test.ts server/test/chart-space-layout.test.ts server/test/frontend-contract.test.ts
```

结果：**4 个测试文件、51 个用例全部通过，exit 0**（首轮 3.32s；补完文档后最终树复跑 3.22s）。明细：

- `training-fees.test.ts`：10/10（可配置佣金/最低佣金/印花税、快照与兼容）
- `fill-marker.test.ts`：3/3（主图 B/S 标记）
- `chart-space-layout.test.ts`：1/1（底部成交带与图表空间）
- `frontend-contract.test.ts`：37/37（既有前端契约，含相关选择器/文案/结构）

环境：Windows，Node `v24.15.0`，npm `11.12.1`，工作树 `D:\Superlinear_Academy\Stock_WorkSpace\.control\worktrees\ISSUE8-REMAINING`。测试数据库 `.runs\issue8-test.sqlite`（最终树复跑为 `.runs\issue8-final.sqlite`）。

## 对账证据

| 评论 | 现状 | 基线锚点 |
|---|---|---|
| #0 目录可粘贴 | 已实现 | `web/src/App.vue:792-793`（`connect-path-input`）、`e2e/setup-paste.spec.ts` |
| #1 工具栏溢出/悬浮 | 已实现 | `web/src/styles.css:503-529`、`web/src/views/Training.vue:76-79,1280`、`e2e/toolbar-floating.spec.ts` |
| #2 平移/缩放 | 已实现 | `web/src/components/KlineChart.vue:1420,1822,1161`、`e2e/chart-pan-zoom.spec.ts`、`e2e/chart-time-axis-pan.spec.ts` |
| #3 显示星期 | 已实现 | `web/src/dateLabels.ts:7`、`e2e/weekday-display.spec.ts` |
| #5 浮动面板可固定/缩放 | 已实现 | UI-TOOLBAR-03、`e2e/toolbar-floating.spec.ts` |
| #6 底部空白 | 已实现 | CHART-LAYOUT-01、`e2e/layout-fill.spec.ts` |
| #13 浅色白线 | 部分实现 | `web/src/theme.ts:30`（浅色 `#000000`）、`e2e/indicator-contrast.spec.ts`；逐项颜色未做 |
| #14 主图买卖标记 | 已实现 | `web/src/overlays.ts:6`、`web/src/components/KlineChart.vue:947-952`、`e2e/fill-marker.spec.ts` |
| #12 涨停起点 | 待确认 A/B | 基线无实现；用户已定改为随机模式可选条件、不限制事件前可见 K 线；方案见 proposal |

## 门禁结果

- `npm run docs:check`：**首次**在写本 README 前执行，exit 1，3 个错误（任务卡两次引用本文件不存在、一处 Markdown 链接目标不存在）；补写本文件后重跑 exit 1，唯一错误为 `docs/status.md: 生成区已过期；运行 npm run docs:status 后审查差异`。该生成区由 root 合入时统一回填，本支按分工不编辑 `docs/status.md`；任务卡引用、Markdown 链接及其他文档检查均通过（仅有仓库既有长度告警）。
- `npm run docs:impact -- --base e22fc55 --task ISSUE8-REMAINING`：**首次** exit 1，唯一错误为未跟踪快照 `.control-issue8.json` 超出任务卡 `allowed_paths`；删除该审阅快照后重跑 exit 0，检查 5 个变更路径，0 个运行代码/配置/测试路径，0 errors / 0 warnings。
- `npm run docs:status -- --check`：**写 README 前** exit 1（本文件缺失）；补写后重跑 exit 1，唯一错误为 `docs/status.md` 生成区过期，与上条同源，由 root 回填。首次失败保留在此，不隐藏。

最终收据（提交前工作树）：

```text
docs:check            exit 1 — 1 error: docs/status.md 生成区过期（root 回填）
docs:impact           exit 0 — 0 errors, 0 warnings；5 paths，0 runtime
docs:status --check   exit 1 — 1 error: docs/status.md 生成区过期（root 回填）
```

## 未运行项

- 未跑全量 `npm test`、`npm run build`、`verify:m1`、`verify:m2`：本支无产品代码变更。
- 未跑浏览器/Journey：按分工由 root 串行执行；本支不与其他分支并行启动浏览器测试，也未占用 Journey 端口。
- 未做真实 UI/UX 视觉验收：docs-only，且必须由主代理执行。
- 未打包、未发布、未合并、未推送。

## 静态预览

`preview.html` 是自包含静态页，只展示对账与方案摘要，包含 R1–R6、A/B 待确认项、回归证据和验收口径；页脚明确“未实现、未验收”。本地静态服务只暴露仓库 `docs` 子树（不暴露 `.git`、源码或数据库），地址：

`http://127.0.0.1:6318/verification/2026-11/ISSUE8-REMAINING/preview.html`

该页不占用产品服务或 Journey 端口。

## 现有产品隔离预览（已停止）

代理曾按 [并行开发约定](../../../engineering/parallel-development.md) 启动基线隔离预览，用于确认现有能力；代理退出后该端口已停止，不再作为审阅入口。本支没有改动产品，也没有新增涨停模式；静态方案页是唯一审阅入口。该预览当时使用独立数据库，未接触个人训练库。

## 边界

本记录证明的是：Issue #8 评论已被逐条对账，已实现项的相关既有测试在独立数据库上通过，未冻结的涨停规则形成了可确认方案，且本支没有把未冻结行为写进产品。它**不**证明涨停起点训练已实现、性能达标、浏览器交互通过或用户已验收。方案中的 E/S、推进 20 根、遮蔽、标签口径等均为推荐默认；用户只需确认 A（涨停定义）与 B（筛选范围），确认后才能另立实施任务。**不再限制事件前可见 K 线数量**：图表历史沿用随机模式现有窗口，指标沿用既有预热逻辑。