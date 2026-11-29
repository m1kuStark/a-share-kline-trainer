# PORT-FALLBACK-01 验证记录

- 日期：2026-11-29
- 工作树：`D:/Superlinear_Academy/Stock_WorkSpace/.control/worktrees/PORT-FALLBACK-01`
- 分支：`task/PORT-FALLBACK-01`
- 基线：main `2703c39`
- 环境：Windows；`netsh int ipv4 show excludedportrange protocol=tcp` 含 8762–8861、8874–8973 等保留段

## 结论

默认 8787 上方 40 个候选 8788–8827 在本机全部落入 WinNAT 保留段，发布启动器与桌面端两套回退都会零配置启动失败。两套预算同步放宽到 200 后，真实 `findFallbackPort(8787)` 返回 8862，定向与整文件测试通过。

## RED

`npx vitest run --config server/vitest.config.ts server/test/release-launcher.test.ts -t "PORT-01" --reporter=verbose`

- exit 1；3 failed / 3 passed / 47 skipped
- 失败 1–2：`auto-falls back…` 与 `reuses the fallback port…` 均抛 `默认端口 8787 与其上方 40 个邻近端口都不可用（系统保留或被占用），无法自动选择端口；请在 trainer.config.json 显式设置一个可用 port 后重新启动`（`scripts/release/launcher.cjs:1141`）
- 失败 3：纯函数用例 `expected null to be 8828`

桌面侧先改测试，尚未单独跑 RED；默认预算用例在 40 次实现下同样会停在 8787+40 之前。

## 实现

- `scripts/release/launcher.cjs`：`PORT_FALLBACK_ATTEMPTS` 40→200，补 WinNAT 整段保留注释。
- `desktop/src/port-conflict.ts`：`FALLBACK_ATTEMPTS` 40→200，注释同步。
- `server/test/release-launcher.test.ts`：PORT-01 夹具把 8788–8827 全标 EACCES；首条回退断言 `first.port > DEFAULT_PORT + 40`；新增纯函数用例，默认预算期望 8828、probed 长度 41；`LauncherModule` 补 `findFallbackPort` 类型。
- `desktop/test/port-conflict.test.ts`：新增整段 40 口保留区用例，`resolvePortPlan(8787)` 期望 start 8828、fallback reserved、boundPorts 中 >8787 共 41 个。

## GREEN

| 命令 | 结果 |
| --- | --- |
| `npx vitest run --config server/vitest.config.ts server/test/release-launcher.test.ts -t "PORT-01" --reporter=dot` | exit 0；6 passed / 47 skipped |
| `npx vitest run --config server/vitest.config.ts server/test/release-launcher.test.ts --maxWorkers=1 --reporter=dot` | exit 0；53 passed / 53，31.19s，日志 `.runs/launcher-full.log` |
| `npx vitest run --config desktop/vitest.config.ts desktop/test/port-conflict.test.ts --reporter=dot` | exit 0；20 passed / 20 |
| `npm run build` | exit 0；typecheck:web、build:server、build:web |
| `npm run build:desktop:main` | exit 0 |
| 真实探测 `require('./scripts/release/launcher.cjs').findFallbackPort(8787)` | `picked=8862` |

说明：同一整文件测试在未重定向输出、默认并发的两次捕获运行中，一次出现 `refuses to replace a live recorded server it cannot verify…` 的 20s 就绪超时（该用例使用显式 `freePort()`，不经过回退路径），一次在 12 个用例后无摘要退出；单跑该用例 1/1 通过（1.74s）。改用 `--maxWorkers=1` 并写日志后整文件 53/53。该不稳定属于既有测试进程/管道环境问题，未改动相关代码，也未据此宣称整表稳定。

## 复用验收门禁

`npm run acceptance:gate -- --branch task/PORT-FALLBACK-01 --tdx-root <冻结快照> --title "PORT-FALLBACK-01 candidate gate"`

- exit 0；`gate-20261129T045821Z-8b6b26f2`，目标 `task/PORT-FALLBACK-01 @ a57a3542a5dcbd9f601ea18290845dcd9ee92d58`，`dirty=false`
- `run-b47c536d-4997-441c-bce5-665ee417494a`，http://127.0.0.1:3204，production
- 14 项全过：tdx-source、target-branch、environment、run-manifest、database-isolated、snapshot-frozen、manifest-owner、build、server-healthy、effective-dir、manifest-roundtrip、browser、personal-db、cleanup
- 证据：`.runs/acceptance/gate-20261129T045821Z-8b6b26f2/gate.json`
- 文档回填后最终 HEAD `d2e517672e30d75831f4e34218e3373721c023a8` 复跑：`gate-20261129T050042Z-b8f2f0b8`，run-6fc67bae-8e0f-46c3-81f1-a6c18e1596de，http://127.0.0.1:12123，同样 14 项全过

## 矩阵绑定

- `.zcode/skills/ai-harness/matrix/desktop-app.yaml`：`DESKTOP-PORT-CONFLICT-FOREIGN-AUTOPICK` 的 EARS/oracle/binding_note 改 200，并绑定新增桌面用例。
- `.zcode/skills/ai-harness/matrix/launcher-lifecycle.yaml`：`START-CONFLICT-NONTRAINER` 绑定新增启动器纯函数用例，注明 2026-11-29 预算 40→200。

## 边界

- 不改显式端口语义：显式端口 bind 失败仍报“系统保留/被占用”并给出 netsh 与配置指引，不自动换端口。
- 不引入随机端口或 `listen(0)`；仍从 preferred+1 起向上就近选首个可 bind 端口。
- 没有起 Web 验收端口；这是发布启动器/桌面端行为，最终以打包后的安装包启动与用户最终验收为准。
- 未推送、未发布；打包仍需用户明确授权。
