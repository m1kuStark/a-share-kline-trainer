# LIMIT-UP-START-01 随机模式涨停起点可选条件

基线：main `8955525`。分支 `task/LIMIT-UP-START-01`，工作树 `D:/Superlinear_Academy/Stock_WorkSpace/.control/worktrees/LIMIT-UP-START-01`。用户 2026-11-28 拍板：不新增独立模式，在随机模式创建页加一个可选复选框；涨停定义按所在板，筛选排除北交所与 ST/*ST/退。2026-11-29 用户 m06890 要求把起点从“涨停次日收盘”提前到“涨停日收盘”，并授权完成后合入主线。该返修已合入 main `410dd54`（签名合并提交，父 `8955525` 与 `e6bd140`）。

候选提交：`82f3c84`（固定 20 根初版）、`4131259`、`d3a0823`（测试补强）、`d46fa4719f3a9b7ed24559b8856cf61b3d33252f`（按 m06420 改为用户训练周期）、`f1bcef0`（门禁回填）、`a0c0948`（预览与真实创建证据）、`7f7a8b0b06e4c13dd2462dc396ef8f110f579527`（按 m06890 改为 E 收盘起点）；均签名提交；未推送、未打包。

## 交付内容

| 用户口径 | 实现 | 测试 |
|---|---|---|
| 随机模式可选，不新增模式 | 创建页复选框「涨停起点（从涨停日收盘开始）」；`limitUpStart:true` 复用 `POST /api/trainings/random` | `e2e/limit-up-start.spec.ts` 2 条 |
| 涨停定义按板 | 主板 10%；创业板 2020-08-24 前 10%、之后 20%；科创板 20%；北交所排除 | `server/test/limit-up-start.test.ts` 纯函数 8 条 |
| 起点 | 涨停日 E 收盘为训练第 1 根；E+1 的 S 只做可交易性校验（有成交、非权息、收盘未封板），不是起点 | 单测与 e2e 断言 `range.startDate=E`、首屏 `currentPhase=close` |
| 训练时长 | 复用创建页训练周期（自然月档或自定义根数），不设固定 20 根 | 单测覆盖 3 个月默认、6 个月、`window_bars=60`、放不下则 422 |
| 开盘+收盘时钟 | 初始阶段固定 E 收盘：`current_phase='close'`、`current_close=E.close`、`current_open=NULL`；下一次推进才进入 S 开盘 | 单测覆盖初始 close；预览实测首屏“收盘阶段”，推进后“开盘阶段” |
| 筛选 | 最近 5 年、排除北交所与 ST/*ST/退、E 前至少 20 根、S 非停牌/非权息/收盘未封板 | 单测覆盖连续板、一字板、S 封板、停牌、权息、历史不足 |
| 可解释与可诊断 | 训练页「涨停起点」徽标；空池 422 `LIMIT_UP_POOL_EMPTY`；非法组合 400 | 集成 7 条 |

## 验证记录

| 检查 | 结果 |
|---|---|
| 定向单测 `npx vitest run --config server/vitest.config.ts server/test/limit-up-start.test.ts --reporter=dot` | 17/17 通过，exit 0（4.39s；RED 阶段 6 条失败，均为“仍返回 E+1”或“初始阶段不是 close”） |
| 构建 `npm run build` | exit 0（typecheck:web、build:server、build:web；chunk >500 kB 仅警告；最终 JS 797.41 kB、CSS 133.17 kB） |
| 浏览器 `TDX_ROOT=<冻结快照> npm run journey -- e2e/limit-up-start.spec.ts --retries=0` | 2/2 通过，0 skipped / 0 unexpected / 0 flaky，run `run-10042502-69dd-439d-8aac-c23909b35c39`，端口 1302，15.8s |
| 复用验收门禁（最终，干净提交） | 通过：`gate-20261128T173347Z-37ed8822`，目标 `task/LIMIT-UP-START-01 @ 7f7a8b0`，run `run-e5440a3f-f46a-46de-9f7b-4eba4035e3fc`，端口 14429；14 项全过，browser 2/2（16.3s），`dirty=false` |
| 合入 main 后复跑 | main `410dd54` 上 `npm run build` exit 0；单测 17/17 exit 0；浏览器 2/2，run `run-618fb383-2a6f-4d02-8883-7e59816ff12f`，端口 2682，0 skipped/unexpected/flaky |
| 复用验收门禁（过程） | 通过：`gate-20261128T172501Z-bf428a54`，目标 `@ 48a5f1d`，run `run-43edbd42-ffd3-442b-a85b-4a4f6ad049c3`；14 项全过；该次工作树 dirty，不计最终绑定 |
| 截图 | [创建页](limit-up-start-panel.png)、[收盘起点](limit-up-start-training.png)、[开盘+收盘首屏](limit-up-start-open-close.png)、[推进后次日开盘](limit-up-start-open-close-next.png)（均 1440×900） |
| 首轮真实失败 | run `run-0f5a3ef0-79e3-4169-878c-413f52cda899`：random_stock 勾选后仍显示「起始日」，已修复为独立占位分支；复跑 2/2 通过 |
| 视觉复验 | 首版复选框继承 `.launcher-form .form-field input` 的 `width:100%`，渲染成横条；已加专用选择器收紧为 16×16；e2e 直接断言 boundingBox 16×16 |
| 代码审查返修 | 三条空转的 `not.toBe` 起点断言改为用会话偏移反推；补「最近 5 年」服务端接线用例；互斥用例补 `window_bars` 与 `end_date`；清理 `limit-up.ts` 冗余边界检查 |
| 真实创建（random_stock，close_only） | 预览 8007 上 POST /api/trainings/random 返回 201：`startDate=2024-10-08`（E，不再是 2024-10-09）、`currentPhase=close`、`currentClose=82.74`、`barCount=66`、notes 写“从涨停日 2024-10-08 收盘开始（次一交易日 2024-10-09 收盘通过可交易性校验）” |
| 真实创建（random_stock，open_close） | 预览 8007 返回 201：`startDate=2026-04-14`、`currentPhase=close`、`currentOpen=null`、`currentClose=249.60`；点一次推进后进入 2026-04-15 开盘 280.19、`currentClose=null`，未提前露出 S 收盘 |
| 最新 e2e 视觉证据 | 预览 8007 的 `limit-up-start-training.png` 显示 2026-04-14 涨停日、收盘 249.60、涨幅 +20.00%、徽标「涨停起点」；`limit-up-start-open-close.png` 显示“2023-11-16 收盘阶段 41.34”，`limit-up-start-open-close-next.png` 显示“2023-11-17 开盘阶段 39.00” |

## 预览

验收端口由 root 在独立冻结快照与独立 SQLite 上启动：

```powershell
$env:TDX_ROOT='C:/Users/Stark_Du666/.codex/headroom-cache/trainer-20261124-next/CHART-FILL-MARKS-01/.runs/run-61a3197a-cbac-4302-afc4-abef0c74e4d1/tdx-snapshot'
$env:OPEN_BROWSER='0'
npm run agent:dev
```

本次验收预览：http://127.0.0.1:8007（run `run-f215fed0-451b-47e8-9c6f-65ea13b75e30`，manifest commit 为 `48a5f1d`，工作树含未提交的 E 收盘改动；构建内容与 `7f7a8b0` 一致）。旧 9007 是“从涨停次日收盘开始”的上一版，已停止。

验收路径：创建训练 → 随机模式 → 勾选「涨停起点（从涨停日收盘开始）」→ 选择训练周期（随机股票只用自然月档，默认 3 个月；随机时间段/全随机可再选自定义根数）→ 选 300857 或留空让服务器选 → 开始训练 → 标题旁「涨停起点」徽标、首屏日期为涨停日 E；若选“开盘 + 收盘”，首屏是 E 收盘，点一次推进才到 E+1 开盘。

## 边界

- 取样按“候选股票等概率，命中后随机取一个事件”，未实现 proposal 中的事件均匀、单股上限 2、独立事件索引与规则版本列；这些属于后续排行/索引改造，本支不声称完成。
- 成绩按标签字段区分，但排行页尚未按涨停标签过滤；普通随机与涨停起点当前仍可能同列，留待排行改造。
- 未在完整安装包与全市场数据上测首次创建耗时；本地冻结快照只有 2 只股票，e2e 依赖 300857 的涨停样本。
- 未改动随机模式既有遮蔽、时钟、费用、录像语义；未推送、未打包。
