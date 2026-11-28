# ENG-ACCEPT-01 可复用验收门禁与红灯盘点

日期：2026-11-28（Asia/Shanghai）；任务：[ENG-ACCEPT-01](../../../work-items/tasks/ENG-ACCEPT-01.md)。工作树 `D:\Superlinear_Academy\Stock_WorkSpace\.control\worktrees\ENG-ACCEPT-01`，分支 `task/ENG-ACCEPT-01`，代码提交 `88d4c133830d87089324d36762452109fb62205c`（功能 `0f10d9b08f45de7a5f65b796d987c5365cb131a3`、浏览器证据 `1cedc5bd4505110861ca4df946b44c816fa5a84f`、门禁修复 `88d4c133830d87089324d36762452109fb62205c`；基线 `e22fc55`）；Windows 10.0.26200 / Node v24.15.0。

## 结论

- 可复用最小验收运行器、最小 Playwright spec 模板、独立报告页与红灯清单已落盘。
- 门禁 `--spec` 的 Windows 路径缺陷已修复：绝对路径只规范分隔符后交给 Playwright，仍先校验 spec 位于 worktree 内；新增回归单测，`npm run acceptance:test` 6/6。
- 服务端门禁在干净提交上通过：生产构建、独立 SQLite、冻结样本逐文件 SHA-256、manifest 所有权、health、`data-dir` 生效目录、进程清理全部确认，个人库前后指纹一致。
- 条件单矩阵补了 6 个创建/范围快照测试和 1 个既有覆盖的显式绑定；剩余 3 个订单语义行与 1 个 proposed_default 未擅自实现。
- runtime-isolation 取消用例仍是本机红灯：Windows 进程树清理延迟超过 20s 树杀与 45s 取消预算。未改产品语义、未删断言、未降低门禁。
- 浏览器最小门禁已由 root 串行执行并通过：最新 `gate-20261127T213618Z-ebddff38`，commit 88d4c13，14 项检查全过（含 browser、cleanup、personal-db），run-aeb13437，端口 9240；此前 `gate-20261127T175525Z-9b4f62f6`（commit c368a51）同样 14 项通过。整轮 Journey 仍未复验。

## 命令与结果

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run acceptance:test` | 0 | 6 pass / 0 fail，约 339ms |
| `npm run acceptance:gate -- --branch task/ENG-ACCEPT-01 --tdx-root <冻结样本> --title "ENG-ACCEPT-01 browser gate"` | 0 | `gate-20261127T175525Z-9b4f62f6`，passed，14 项检查全过，run-38491dea，端口 3453 |
| `npm run acceptance:gate -- --branch task/ENG-ACCEPT-01 --tdx-root <冻结样本> --title "ENG-ACCEPT-01 gate after --spec fix"` | 0 | `gate-20261127T213618Z-ebddff38`，passed，14 项检查全过，run-aeb13437，端口 9240 |
| `node node_modules/tsx/dist/cli.mjs scripts/acceptance/gate.ts --branch task/ENG-ACCEPT-01 --tdx-root D:\MySoftWares\TDX --title "ENG-ACCEPT-01 clean commit gate" --no-browser` | 0 | `gate-20261127T175054Z-ba88ccff`，干净提交，passed，8956ms |
| `$env:TRAINER_DB='<worktree>\.runs\acceptance\test-trainer.sqlite'; node node_modules/vitest/vitest.mjs run server/test/conditional-orders.test.ts server/test/train-range-preview.test.ts --config server/vitest.config.ts --reporter=verbose` | 0 | 2 files / 35 tests passed，11.69s |
| `node node_modules/vitest/vitest.mjs run server/test/runtime-isolation.test.ts --config server/vitest.config.ts --reporter=verbose` | 1 | 18 tests，1 failed / 17 passed，48.61s |
| `npm run docs:impact -- --base e22fc55 --task ENG-ACCEPT-01` | 0 | 18 个变更路径，0 errors / 0 warnings |
| `npm run docs:check` / `npm run docs:status -- --check` | 1 | `docs/status.md` 生成区已过期；按边界由集成人回填 |
| `node node_modules/tsx/dist/cli.mjs scripts/acceptance/report.ts --root .` | 运行中 | 报告页 `http://127.0.0.1:4789/`，`/health` 返回 ok |

首次门禁尝试 `gate-20261127T174017Z-3dcbe5fb` 因 `verifyFrozenSnapshot is not defined` 失败；补 import 后重跑通过，失败与复跑证据均保留。提交前门禁 `gate-20261127T174046Z-966e59b4` 因改动未提交而把 `target-clean` 记为 warning；提交后在干净树复跑得到 `ba88ccff`。字面命令、环境与退出码另见 [result.json](result.json)。

## 干净提交门禁证据

`gate-20261127T175054Z-ba88ccff`：

- branch/commit：`task/ENG-ACCEPT-01` @ `0f10d9b08f45de7a5f65b796d987c5365cb131a3`，dirty=false
- run：`run-feba6594-5c26-4e0c-a97a-93e4f48f00b1`，URL `http://127.0.0.1:1084`，pid 20416
- 构建：production，7s
- 冻结快照：cutoff 2026-09-16，6 个文件，24.07 MB，逐文件 SHA-256 复核
- 检查：15 项全部通过（tdx-source、target-branch、environment、run-manifest、database-isolated、snapshot-frozen、manifest-owner、build、server-healthy、effective-dir、manifest-roundtrip、browser skipped、personal-db、cleanup；无 target-clean warning）
- 清理：serverStopped / pidReaped / healthClosed / readyFileRemoved / lockRemoved 均为 true，error=null
- 个人库：运行前后指纹一致

改动前门禁 `gate-20261127T174046Z-966e59b4`（commit `e22fc55` + 未提交改动，target-clean warning）同样 15 项通过，保留为首次通过证据。证据目录 `.runs/acceptance/gate-*` 不入 Git。

## 集成人串行浏览器门禁

- 最新门禁：`gate-20261127T213618Z-ebddff38`，目标 `task/ENG-ACCEPT-01` @ `88d4c133830d87089324d36762452109fb62205c`，dirty=false。
- 结果：passed；production 构建 7s；run `run-aeb13437-5572-4acb-8c5d-01f1b3a5bb4a`，URL `http://127.0.0.1:9240`（已清理）。
- 14 项检查全部通过，含 `browser`（`gate-browser.json`，3s）、`cleanup`、`personal-db` 前后指纹一致；冻结样本 6 个文件逐文件 SHA-256 一致。
- 此前门禁：`gate-20261127T175525Z-9b4f62f6`，目标 `c368a51f1c1d018eb46743ad2befce54695e123e`，同样 14 项通过，run-38491dea，端口 3453。
- 该门禁使用冻结样本，不触碰个人训练库；仍不替代整轮 `npm run journey -- --retries=0`。

## 门禁 --spec 修复与复验

- 缺陷：`scripts/acceptance/gate.ts` 把 `--spec` 解析为绝对 Windows 路径后原样传给 Playwright；反斜杠被当作过滤器正则，browser 报 `Error: No tests found...`（`gate-20261127T212137Z-29b4dcbf`，run-baa91551，端口 9531）。
- 修复：`gate-lib.ts` 新增 `playwrightFilterPath()`，只把 `\` 规范为 `/`；`gate.ts` 在传入前调用，仍先校验 spec 位于 worktree 内。新增回归单测，`docs/engineering/acceptance-gates.md` 记录。
- 候选提交：`88d4c133830d87089324d36762452109fb62205c`（父 `1cedc5bd4505110861ca4df946b44c816fa5a84f`，签名 G，`Task: ENG-ACCEPT-01`），4 files +14/−4。
- 复验：`acceptance:test` 6/6；候选最小门禁 14 项通过；旧行情绑定 spec 3/3（`gate-20261127T212755Z-f615a1a4`，run-9d6099e7，端口 2445）；REPLAY spec 2/2（`gate-20261127T213022Z-2d0bc4e9`，run-d79ecc9d，端口 5211，需 `--build journey`，因为该 spec 使用只在 journey 模式注入的 `window.__trainerChart`）。

## 条件单矩阵

共享矩阵 24 行：13 covered / 10 uncovered / 1 proposed_default，即 11 open。本轮新增：

- `server/test/conditional-orders.test.ts`：3 个 tier 创建快照（close-only off、open_close off、open_close on）。
- `server/test/train-range-preview.test.ts`：4 个 range/bars 创建快照（preset close-only off/on、preset open_close off、bars count5 open_close on）。

剩余 open：`ORDER-DOWN-LIMIT-REACHED`、`ORDER-RESOURCE-REJECT`、`ORDER-RAW-ADJUST` 需要更细的成交/资源/复权夹具，可能暴露产品缺陷，未在本任务实现；`ORDER-TPLUS1-SELL` 为 proposed_default，需用户确认。矩阵文件未编辑，test_ids 由集成人回填。

## 已知红灯

1. **RUNTIME-ISOLATION-CANCEL（open，环境）**：取消用例 exit 1，`AssertionError: expected [Function] to throw error matching /abort/i but got 'cleanup incomplete...'`；`cleanupError: Process tree for 70804 was not confirmed terminated; cleanup incomplete`（`scripts/runtime/run.ts:169`）。独立探针：`taskkill /T /F` 108181ms、单独 taskkill 35.6–39.5s、`Get-CimInstance` 38.2s。放宽预算突破 45s 取消预算，降低断言削弱门禁，均未采用；下一步是环境治理或 Windows Job Object，需独立任务。
2. **CONDITIONAL-MATRIX-OPEN（open，产品 oracle）**：见上节；open 行不得作为 oracle。
3. **E2E-BASELINE-RESIDUAL（open，E2E）**：最近整轮 2026-10-19 `6533196` / `run-9db67e72`：191 项，171 过 / 18 败 / 2 跳过，exit 1；2026-11-18 已静态对账，相关修复为 HEAD 祖先，但未动态复验。整轮命令：`npm run journey -- --retries=0`。
4. **BROWSER-GATE-PASSED（passed）**：最小浏览器门禁已通过（见上节）；整轮 Journey 仍未复验。历史 pending 记录保留在 git 历史。命令：

```powershell
npm run acceptance:gate -- --branch task/ENG-ACCEPT-01 --tdx-root D:\MySoftWares\TDX --title "ENG-ACCEPT-01 browser gate"
```

报告页 `http://127.0.0.1:4789/` 汇总以上门禁与红灯，数据源为 `.runs/acceptance/*/gate.json` 与 [red-lights.json](../../../../scripts/acceptance/red-lights.json)。

## 文档与类型检查

- `docs:impact`：0 errors / 0 warnings，20 个变更路径（10 个运行代码/配置/测试路径）。
- `docs:status`：0 errors / 0 warnings；`docs:check`：0 errors / 206 warnings（既有长度提示）。`docs/status.md` 已按任务卡与索引重新生成，任务索引已加入本卡。最初两条验收文档链接错误已修复。
- 对 acceptance 脚本的 `tsc --noEmit`：仅 `scripts/runtime/run.ts:177` 的既有 `number|undefined` 类型错误；本任务新增/修改文件无类型错误，该文件未改动。

## 未执行与边界

- 已启动最小浏览器门禁并通过；未启动整轮 Journey，不能据此宣称整轮 E2E 通过。
- 未执行完整 `npm test`、`npm run build`、桌面与打包测试；本轮只覆盖门禁运行器与定向条件单测试。
- 共享矩阵未修改；`docs/status.md` 与 `docs/work-items/README.md` 已由本分支按生成器/索引格式回填。未合并/推送/发布。
- 门禁证据绑定代码提交 `88d4c13`（功能 `0f10d9b`、浏览器证据 `1cedc5b`）；本验证 README 与 `result.json` 由后续文档提交收录，不改写测试事实。
