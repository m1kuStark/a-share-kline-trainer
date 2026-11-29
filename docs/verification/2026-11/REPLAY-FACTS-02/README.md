# REPLAY-FACTS-02：本人训练录像的事实还原

基线 `f242a48`。此候选针对本人在训练器里执行的订单，不支持外部交割单导入。A：拒绝撤单不补方向；B：[市价成交理由](market-reason.md)；C：当前步骤的阶段、成交和理由；D：[订单检查点](recording-orders.md)。旧录像里没有记录的字段保持未知，回放不查实盘、未来日期或后续步骤。本分支已于 2026-11-28 把 main `e22fc55`（含 CHART-UX-04）合入；候选 A-D 已经用户验收并合入 main `fd53ae5`（2026-11-28），本分支未推送、未发布。用户验收记录见 [user-acceptance.md](user-acceptance.md)。

### 集成人的独立复跑

- `node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts --maxWorkers=2 --reporter=dot server/test/replay-facts-ac.test.ts server/test/replay-facts-order-checkpoints.test.ts`：2 个文件，10/10，退出 0。
- 独立 SQLite、冻结 TDX、系统 Edge：`scripts/runtime.ts journey e2e/replay-facts-ac.spec.ts e2e/market-trade-reason.spec.ts e2e/recording-orders.spec.ts --retries=0`：5/5，退出 0，`run-f0e1b14e-6e0f-4ab9-aaff-9be257438ed1`。包括按钮/快捷键真实写入后解码 gzip，以及同日开/收盘建的真实训练进入离线回放。
- 截图：[开盘步](edge/ac-open-light.png) · [收盘步](edge/ac-close-dark.png) · [旧录像的缺口](edge/ac-legacy-gap.png)。其中演示录像不是用户个人录像。
- 本候选 strict 绑定 3 行，退出 0；旧条件单总矩阵仍有 11 条 open，退出 3。上述为相关回归，并非全产品回归、安装版或人工验收。

### 只读审查后的修正

审查发现两种「未到收盘却看到收盘事实」的缺口：暂停期间同日开→收没有 advance 事件，以及导入录像的开盘检查点引用收盘成交。前者单独回归；后者 `server/test/replay-future-trade.test.ts` 首跑退出 1（未抛错）。导入校验和按步解码现在都拒绝日期确实更晚或同日明确收盘的成交，未知阶段不杜撰；随后 28 文件、446/446，退出 0。D 专项文件哈希是先前录制域版本的校验记录，三处源文件随后因这个审查项更新。

先前 `e2e/recording-daily.spec.ts` 的旧断言要求在第一日预告次日成交价，和防前视合同冲突。保留第二日的精确价格断言，并新增第一日连 title 都不得透露价量的断言。相邻场景与三项新场景一次跑 8/8，退出 0（`run-73604a7a-8cdd-437f-9144-deaf97c64844`；不作为后续修正完成的证据）。一次快照 EPERM 在浏览器启动前失败，另存日志，不计为产品失败或覆盖。

[暂停期间跨开收盘的修复及 9 个专用用例](phase-gap.md)；[逐步浏览与真实 API 收据](replay-view.md)。

最终复核：录制域 29 个文件 455/455、系统 Edge 9/9（run-ff9666ac-003f-4a69-b22d-2041cba3b799），均退出 0，无跳过或重试。两次原 runner 在快照目录改名时 EPERM，尚未运行测试；最终跑在全新 run/库/端口，逐个核对既有冻结样本 6 个文件的 SHA-256 和截止日后，用原 buildRun/startServer/Playwright 执行。

2026-11-28 已把 main `e22fc55`（含 CHART-UX-04）合入本分支；以下为合入后的交叉验收，候选 A-D 行为未改。

### 合入 main 后的交叉验收与新增门禁

- 合并：`git merge e22fc55` 仅 `docs/work-items/README.md` 冲突，按 union 保留两侧行；合并提交 `c8b1db4`（签名，含 `Task: REPLAY-FACTS-02`）。
- 录制域回归（合并后，独立库）：29 个文件（25 个 `recording-*.test.ts` + 4 个 `replay-*.test.ts`）455/455，退出 0。命令：
  `$files=@(Get-ChildItem server/test/recording-*.test.ts).FullName + @(Get-ChildItem server/test/replay-*.test.ts).FullName; $env:TRAINER_DB='.runs/verify-REPLAY-FACTS-02/recording-domain.sqlite'; node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts --maxWorkers=2 --reporter=dot @files`。
- 历史系统 Edge 回归：run `run-ff9666ac-003f-4a69-b22d-2041cba3b799` 的 9/9（6 个既有 spec，录制域文件基线 `f242a48`），退出 0，无跳过/重试。该 run 早于本次 main 合并，是历史证据，**不与下列新 spec 的 2/2 相加**。
- 新增可复用验收门禁 `e2e/replay-facts-acceptance.spec.ts`（2 个用例）与合成演示录像 `e2e/fixtures/replay-facts-acceptance-demo.gz`（生成器 `e2e/fixtures/build-replay-acceptance-demo.ts`，SHA-256 `5F109B88F1F33DDE23B14864F861B2C3E9254E021674937143A3B67F9AC18BDF`）。它不使用个人训练库，覆盖：同日开/收两步的成交理由与原订单状态；回退不泄漏后续步骤事实；关闭后重复导入幂等；只读、无 `order.fill`。
- 新门禁单跑：`TDX_ROOT=<冻结快照> npm run journey -- e2e/replay-facts-acceptance.spec.ts --retries=0`；run `run-472663d7-1f83-486c-a994-c74025842c79`，端口 12267，退出 0，expected 2 / unexpected 0 / skipped 0 / flaky 0。截图：[开盘步](acceptance/acceptance-demo-open.png) · [收盘步](acceptance/acceptance-demo-close.png) · [回退步](acceptance/acceptance-demo-stepback.png)；[同一 run 的 Playwright 统计](acceptance/browser-results.json)。
- root 独立复跑同一 spec：run `run-21d43661-85b7-4e17-b567-39500fc31c24`，端口 11895，退出 0，expected 2 / unexpected 0 / skipped 0 / flaky 0。
- 独立 preview（production 构建、独立 SQLite/run、冻结 TDX）：<http://127.0.0.1:14944>（端口 14944，run `run-6916d958-3138-4a36-a4e8-df433c4c306c`，2026-11-28 晚重启；manifest.commit `7808599`，仅文档与 e2e 文件，产品代码仍 `c8b1db4`）。截图：[开盘步](acceptance/preview-open.png) · [收盘步](acceptance/preview-close.png)。
- 演示导入步骤：打开 <http://127.0.0.1:14944> → 左侧「录像」/「训练录像」→「导入录制」→ 选择 `e2e/fixtures/replay-facts-acceptance-demo.gz` → 进入录制回放；`PageDown`/`PageUp` 切换步骤，成交/订单下拉查看逐步事实。演示为合成数据，不是用户个人录像。
- 证据提交：`f317c0116baf8bad3e24b90ea4ef29bbd5708732`（新 spec、生成器、演示文件；签名，含 Task trailer）。本 README 与截图随后归档，最终 HEAD 由交付报告给出。
- 主线门禁复跑（main 合并后）：`gate-20261128T071708Z-5189a52c`，目标 `task/REPLAY-FACTS-02@42de0a6`，14 项全过，浏览器 `e2e/replay-facts-acceptance.spec.ts` 2/2；合入 main `fd53ae5` 后，构建退出 0，相关服务端 10 文件 50/50，浏览器三套 spec 8 expected / 0 unexpected / 0 skipped / 0 flaky。
- 已知边界：旧条件单总矩阵仍有 11 条 open（退出 3）；不支持外部交割单；旧录像未记录字段保持未知、不推断；回放只读且不写 `order.fill`；本分支未推送、未发布。
