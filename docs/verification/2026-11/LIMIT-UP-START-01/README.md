# LIMIT-UP-START-01 随机模式涨停起点可选条件

基线：main `8955525`。分支 `task/LIMIT-UP-START-01`，工作树 `D:/Superlinear_Academy/Stock_WorkSpace/.control/worktrees/LIMIT-UP-START-01`。用户 2026-11-28 拍板：不新增独立模式，在随机模式创建页加一个可选复选框；涨停定义按所在板，筛选排除北交所与 ST/*ST/退。

候选提交：`82f3c84`（固定 20 根初版）、`4131259`、`d3a0823`（测试补强）、`d46fa4719f3a9b7ed24559b8856cf61b3d33252f`（按 m06420 改为用户训练周期）、`f1bcef0`（门禁回填）、`a0c0948`（预览与真实创建证据）；均签名提交；未推送、未合并 main、未打包。

## 交付内容

| 用户口径 | 实现 | 测试 |
|---|---|---|
| 随机模式可选，不新增模式 | 创建页复选框「涨停起点（从涨停次日收盘开始）」；`limitUpStart:true` 复用 `POST /api/trainings/random` | `e2e/limit-up-start.spec.ts` 2 条 |
| 涨停定义按板 | 主板 10%；创业板 2020-08-24 前 10%、之后 20%；科创板 20%；北交所排除 | `server/test/limit-up-start.test.ts` 纯函数 8 条 |
| 起点与时长 | E 收盘封板，S=E 下一交易日收盘为第 1 根；时长按用户选择的月档/根数，不设固定 20 根 | 单测与 e2e 断言 6 个月窗口 >20 根、`window_bars=60` 得 60 根 |
| 筛选 | 最近 5 年、排除北交所与 ST/*ST/退、E 前至少 20 根、S 非停牌/非权息/收盘未封板 | 单测覆盖连续板、一字板、S 封板、停牌、权息、历史不足 |
| 可解释与可诊断 | 训练页「涨停起点」徽标；空池 422 `LIMIT_UP_POOL_EMPTY`；非法组合 400 | 集成 7 条 |

## 验证记录

| 检查 | 结果 |
|---|---|
| 定向单测 `npx vitest run --config server/vitest.config.ts server/test/limit-up-start.test.ts --reporter=verbose` | 16/16 通过，exit 0（4.38s；含用户所选 6 个月窗口、`window_bars=60`、放不下则 422、`start_date/end_date` 拒绝、`window_months` 接受） |
| 构建 `npm run build` | exit 0（typecheck:web、build:server、build:web；chunk >500 kB 仅警告；最终 JS 797.37 kB、CSS 133.17 kB） |
| 浏览器 `TDX_ROOT=<冻结快照> npm run journey -- e2e/limit-up-start.spec.ts --retries=0` | 2/2 通过，0 skipped / 0 unexpected / 0 flaky，run `run-296d09ab-fd02-47a1-8192-51d7ad551d3d`，端口 1593；创建响应 201，POST body 带 `window_months:6`、无起止字段，训练窗口 >20 根 |
| 复用验收门禁 `npm run acceptance:gate -- --worktree <LIMIT-UP-START-01> --branch task/LIMIT-UP-START-01 --tdx-root <冻结快照> --spec e2e/limit-up-start.spec.ts --build journey` | 通过：`gate-20261128T091856Z-ad7b75d2`，目标 `task/LIMIT-UP-START-01 @ d46fa47`，run `run-fa238e9b-6d39-4bf9-aec7-cf2e470b93ce`，端口 2872；14 项全过，browser 2/2（14.8s，0 skipped/unexpected/flaky） |
| 截图 | [创建页](limit-up-start-panel.png)、[训练页](limit-up-start-training.png)（1440×900） |
| 首轮真实失败 | run `run-0f5a3ef0-79e3-4169-878c-413f52cda899`：random_stock 勾选后仍显示「起始日」，已修复为独立占位分支；复跑 2/2 通过 |
| 视觉复验 | 首版复选框继承 `.launcher-form .form-field input` 的 `width:100%`，渲染成横条；已加专用选择器收紧为 16×16；e2e 直接断言 boundingBox 16×16，截图复核正常 |
| 代码审查返修 | 三条空转的 `not.toBe` 起点断言改为用会话偏移反推，必须等于 S；补「最近 5 年」服务端接线用例；互斥用例补 `window_bars` 与 `end_date`；清理 `limit-up.ts` 冗余边界检查 |
| 用户反馈改造（m06420） | 「只能推进 20 根」被用户否决；改为只筛选起点，时长复用创建页训练周期；服务端接 `window_months/window_bars`（random_stock 仅月档，缺省 3 个月），事件放不下所选窗口则跳过；单测 16/16、e2e 2/2、门禁 14 项通过 |
| 真实创建（random_stock，默认 3 个自然月） | 预览 9007 上 POST /api/trainings/random 返回 201：code/name 为 null（遮蔽）、limitUpStart=true、`range.barCount=66`、`range.startDate=2024-10-09`、`range.endDate=2025-01-09`，notes 写「训练周期 3 个自然月」 |
| 真实创建（random_time 300857，6 个月） | 预览 9007 上返回 201：`limitUpStart=true`、`range.barCount=119`、`range.startDate=2026-02-27`、`range.endDate=2026-08-28`，notes 写「训练周期 6 个自然月」；两次创建均已放弃，预览无活动训练 |
| 空池（random_time 固定 600519） | 独立预览 10160 上返回 422 `LIMIT_UP_POOL_EMPTY`，提示「最近 5 年（2021-11-28 起）没有找到满足涨停起点定义的可用事件（已排除北交所、ST/*ST 与退市整理股票）」 |

## 预览

验收端口由 root 在独立冻结快照与独立 SQLite 上启动，启动命令：

```powershell
$env:TDX_ROOT='C:/Users/Stark_Du666/.codex/headroom-cache/trainer-20261124-next/CHART-FILL-MARKS-01/.runs/run-61a3197a-cbac-4302-afc4-abef0c74e4d1/tdx-snapshot'
$env:OPEN_BROWSER='0'
npm run agent:dev
```

验收路径：创建训练 → 随机模式 → 勾选「涨停起点」→ 选择训练周期（随机股票只用自然月档，默认 3 个月；随机时间段/全随机可再选自定义根数）→ 选 300857 或留空让服务器选 → 开始训练 → 标题旁「涨停起点」徽标、剩余未推进根数与所选周期一致。本次验收预览：http://127.0.0.1:9007（run `run-0872ca9e-461c-4f7b-acaa-bb9685770850`）；旧 10160 是固定 20 根版本，已停止。

## 边界

- 取样按“候选股票等概率，命中后随机取一个事件”，未实现 proposal 中的事件均匀、单股上限 2、独立事件索引与规则版本列；这些属于后续排行/索引改造，本支不声称完成。
- 成绩按标签字段区分，但排行页尚未按涨停标签过滤；普通随机与涨停起点当前仍可能同列，留待排行改造。
- 未在完整安装包与全市场数据上测首次创建耗时；本地冻结快照只有 2 只股票，e2e 依赖 300857 的涨停样本。
- 未改动随机模式既有遮蔽、时钟、费用、录像语义；未推送、未合并 main、未打包。
