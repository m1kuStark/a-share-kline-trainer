# REPLAY-FACTS-02：本人训练录像的事实还原

基线 `f242a48`。此候选针对本人在训练器里执行的订单，不支持外部交割单导入。A：拒绝撤单不补方向；B：[市价成交理由](market-reason.md)；C：当前步骤的阶段、成交和理由；D：[订单检查点](recording-orders.md)。旧录像里没有记录的字段保持未知，回放不查实盘、未来日期或后续步骤。未合并、未发布，人工验收未发生。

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
