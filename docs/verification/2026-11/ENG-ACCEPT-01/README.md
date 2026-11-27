# ENG-ACCEPT-01 可复用验收门禁与红灯盘点

日期：2026-11-28（Asia/Shanghai）；任务：[ENG-ACCEPT-01](../../../work-items/tasks/ENG-ACCEPT-01.md)。工作树 `D:\Superlinear_Academy\Stock_WorkSpace\.control\worktrees\ENG-ACCEPT-01`，分支 `task/ENG-ACCEPT-01`，基线 `e22fc554766982b1189994e228de4e795b2bb120`；Windows 10.0.26200 / Node v24.15.0。

## 结论

- 可复用最小验收运行器、最小 Playwright spec 模板、独立报告页与红灯清单已落盘。
- 服务端门禁在本工作树通过：生产构建、独立 SQLite、冻结样本逐文件 SHA-256、manifest 所有权、health、`data-dir` 生效目录、进程清理全部确认，个人库前后指纹一致。
- 条件单矩阵补了 6 个创建/范围快照测试和 1 个既有覆盖的显式绑定；剩余 3 个订单语义行与 1 个 proposed_default 未擅自实现。
- runtime-isolation 取消用例仍是本机红灯：Windows 进程树清理延迟超过 20s 树杀与 45s 取消预算。未改产品语义、未删断言、未降低门禁。
- 浏览器最小门禁未由本任务启动，按边界留给主代理串行执行。

## 命令与结果

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run acceptance:test` | 0 | 5 pass / 0 fail，约 392ms |
| `node node_modules/tsx/dist/cli.mjs scripts/acceptance/gate.ts --branch task/ENG-ACCEPT-01 --tdx-root D:\MySoftWares\TDX --title "ENG-ACCEPT-01 server gate" --no-browser` | 0 | `gate-20261127T174046Z-966e59b4`，passed，10015ms |
| `$env:TRAINER_DB='<worktree>\.runs\acceptance\test-trainer.sqlite'; node node_modules/vitest/vitest.mjs run server/test/conditional-orders.test.ts server/test/train-range-preview.test.ts --config server/vitest.config.ts --reporter=verbose` | 0 | 2 files / 35 tests passed，11.69s |
| `node node_modules/vitest/vitest.mjs run server/test/runtime-isolation.test.ts --config server/vitest.config.ts --reporter=verbose` | 1 | 18 tests，1 failed / 17 passed，48.61s |
| `node node_modules/tsx/dist/cli.mjs scripts/acceptance/report.ts --root .` | 运行中 | 报告页 `http://127.0.0.1:4789/`，`/health` 返回 ok |

首次门禁尝试 `gate-20261127T174017Z-3dcbe5fb` 因 `verifyFrozenSnapshot is not defined` 失败；补 import 后重跑通过，失败与复跑证据均保留。字面命令、环境与退出码另见 [result.json](result.json)。

## 服务端门禁证据

`gate-20261127T174046Z-966e59b4`：

- branch/commit：`task/ENG-ACCEPT-01` @ `e22fc554766982b1189994e228de4e795b2bb120`
- run：`run-3677f184-7d9c-4ff5-9ac8-a7c98a26187e`，URL `http://127.0.0.1:14333`，pid 65812
- 构建：production，约 8s
- 冻结快照：cutoff 2026-09-16，6 个文件，25,236,656 bytes，逐文件 SHA-256 复核
- 检查：15 项全部通过（tdx-source、target-branch、target-clean warning、environment、run-manifest、database-isolated、snapshot-frozen、manifest-owner、build、server-healthy、effective-dir、manifest-roundtrip、browser skipped、personal-db、cleanup）
- 清理：serverStopped / pidReaped / healthClosed / readyFileRemoved / lockRemoved 均为 true，error=null
- 个人库：运行前后指纹一致

证据目录 `.runs/acceptance/gate-20261127T174046Z-966e59b4/`（gate.json、gate.md；不入 Git）。

## 条件单矩阵

共享矩阵 24 行：13 covered / 10 uncovered / 1 proposed_default，即 11 open。本轮新增：

- `server/test/conditional-orders.test.ts`：3 个 tier 创建快照（close-only off、open_close off、open_close on）。
- `server/test/train-range-preview.test.ts`：4 个 range/bars 创建快照（preset close-only off/on、preset open_close off、bars count5 open_close on）。

剩余 open：CREATE-* 中除已补的 7 行外无；`ORDER-DOWN-LIMIT-REACHED`、`ORDER-RESOURCE-REJECT`、`ORDER-RAW-ADJUST` 需要更细的成交/资源/复权夹具，可能暴露产品缺陷，未在本任务实现；`ORDER-TPLUS1-SELL` 为 proposed_default，需用户确认。矩阵文件未编辑，test_ids 由集成人回填。

## 已知红灯

1. **RUNTIME-ISOLATION-CANCEL（open，环境）**：取消用例 exit 1，`AssertionError: expected [Function] to throw error matching /abort/i but got 'cleanup incomplete...'`；`cleanupError: Process tree for 70804 was not confirmed terminated; cleanup incomplete`（`scripts/runtime/run.ts:169`）。独立探针：`taskkill /T /F` 108181ms、单独 taskkill 35.6–39.5s、`Get-CimInstance` 38.2s。放宽预算突破 45s 取消预算，降低断言削弱门禁，均未采用；下一步是环境治理或 Windows Job Object，需独立任务。
2. **CONDITIONAL-MATRIX-OPEN（open，产品 oracle）**：见上节；open 行不得作为 oracle。
3. **E2E-BASELINE-RESIDUAL（open，E2E）**：最近整轮 2026-10-19 `6533196` / `run-9db67e72`：191 项，171 过 / 18 败 / 2 跳过，exit 1；2026-11-18 已静态对账，相关修复为 HEAD 祖先，但未动态复验。整轮命令：`npm run journey -- --retries=0`。
4. **BROWSER-GATE-PENDING（pending）**：最小 spec 与运行器就绪，浏览器由主代理串行执行。命令：

```powershell
npm run acceptance:gate -- --branch task/ENG-ACCEPT-01 --tdx-root D:\MySoftWares\TDX --title "ENG-ACCEPT-01 browser gate"
```

报告页 `http://127.0.0.1:4789/` 汇总以上门禁与红灯，数据源为 `.runs/acceptance/*/gate.json` 与 [red-lights.json](../../../../scripts/acceptance/red-lights.json)。

## 未执行与边界

- 未启动浏览器 Journey；不能据此宣称用户可见流程或整轮 E2E 通过。
- 未执行完整 `npm test`、`npm run build`、桌面与打包测试；本轮只覆盖门禁运行器与定向条件单测试。
- 未修改共享矩阵、`docs/status.md`、`docs/work-items/README.md`，未合并/推送/发布。
- 门禁证据绑定基线提交，但运行时工作树含本任务改动（target-clean 为 warning）；提交后应以最终提交复跑一次，消除 dirty 歧义。
