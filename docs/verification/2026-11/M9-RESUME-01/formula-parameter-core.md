# M9-PARAMETERS-01：首次引擎切片

本页记录在 `task/M9-ACCEPT-HOLD` 的 `v1.3.9@9215b88b5172cd829e76e4ca8d59ab7335932833` 基线上做的引擎切片。此次仅接普通 `evaluate`：未接 SQLite、API、CLI 或设置与图表。产品链路的后续独立证据见 [参数首版验证](../../2026-12/M9-PARAMETERS-01/README.md)。

Windows、Node v24.15.0，无行情文件或 SQLite 参与。`parameters.test.ts` 用收盘 `10,14,22,30` 的四根合成 K 线。预期来自手算：`N=3` 得 `[空,空,46/3,22]`；覆盖 `n=2` 得 `[空,12,18,26]`。重复求值不改变缺省值；普通无参数源码仍执行且与缺省结果相同。拒绝不合法的名称、来源和范围，校验失败前解释器 spy 未触发。调用者有 `N` 时，未声明 `N` 的被引用公式仍失败，引用固定值的公式不受影响。

| 命令 | 字面退出码与结果 | 原始收据 |
|---|---|---|
| `node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts server/test/formula-engine/parameters.test.ts --reporter=dot` | RED `1`，4 项均因参数未绑定失败；GREEN `0`，4/4 | `.control/tmp/M9-PARAMETERS-01-20261130/01-parameters-red.log`，`02-parameters-green.log` |
| `node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts server/test/formula-engine --reporter=dot` | `0`，27 文件、796/796；次日接续在实现产品前复跑同数，不累加 | 同目录 `03-engine-full.log`，`05-engine-recheck.log` |
| `npm run build && npm run build:desktop:main` | `0`；Web / Server / Electron 主进程源码构建，不是 Windows 安装包验证 | 同目录 `04-engine-build.log` |

绑定与人工复核以 [参数首版验证](../../2026-12/M9-PARAMETERS-01/README.md)为准；本页不是当前整批候选的通过证明。
