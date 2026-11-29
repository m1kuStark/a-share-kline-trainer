# REPLAY-FACTS-02 用户验收

- 日期：2026-11-28
- 验收人：维护者（用户）
- 验收对象：独立端口 <http://127.0.0.1:14944> 上的候选（分支 `task/REPLAY-FACTS-02`，产品代码 `c8b1db4`，交付 HEAD `42de0a6`）。
- 用户结论：**「REPLAY-FACTS-02 验收通过」**（2026-11-28 在 DSH 会话确认）。
- 合入主线：`fd53ae5`（签名合并提交，`Task: REPLAY-FACTS-02`）。
- 合入后验证：`npm run build` 退出 0；相关服务端 10 个文件 50/50；浏览器 `e2e/replay-facts-acceptance.spec.ts`、`e2e/training-snapshot.spec.ts`、`e2e/fill-marker.spec.ts` 合计 8 expected / 0 unexpected / 0 skipped / 0 flaky（run `run-8b4b8c6f-75e7-4f65-9e07-52110a209d57`）。
- 边界：验收的是本次候选 A-D 与只读回放；旧条件单总矩阵仍有 11 条 open，不支持外部交割单，旧录像未记录字段保持未知。未推送、未发布。
