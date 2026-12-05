# M9-ACCEPT-HOLD · 集成与 1.4.0 验收记录

本记录随任务卡 M9-ACCEPT-HOLD 维护，收据以命令与退出码为准。

## 1. 推送前隐私脱敏（2026-12-05）

- 词表：本机私有公式文稿名 5 个（映射为本机公式A–E）、带前缀的输出列名 36 个（映射为本机公式X.私列A–私列AJ）。第二遍补齐私有公式的片段与裸输出名（私列AK、私列N、私列S、私列AH）。
- 处理范围：仅本分支新增或修改的文件；已在 main（GitHub 已公开）的文件按用户决定保持原样，不改写历史。
- 结果：第一遍 89 个文件 458 处，第二遍 11 个文件 18 处；复扫显示本分支新增/修改文件中的私有词条与片段为 0。
- 本机还原：占位符与原名的对照表只留在本机，不入库。

## 2. 按文件名读本机原件的代码改为按 sha256 定位

- 原因：脱敏把文件名也换成了占位符，本机原件文件名未改，原代码在本机找不到文件。
- 改动：corpus-smoke 测试、对照测试、e2e 见证脚本与图表用例，以及 docs/verification/2026-12 下 14 个证据脚本，改为在目录内按内容 sha256 扫描定位；未命中即报错，不静默跳过。
- 对照测试里私有公式名改为从导出表头推导，仓库不再写该名字。
- 仍需本机还原的部分：按表头列名解析本机数据的证据脚本与断言，需先用本机对照表还原占位符才能复跑。

## 3. 门禁收据（2026-12-05，本机）

| 命令 | 结果 |
|---|---|
| npm run build（typecheck:web + build:server + build:web） | exit 0 |
| npm run test:desktop | 35 文件 / 371 项，exit 0 |
| npm run docs:check | 0 errors（245 条长度告警为存量），exit 0 |
| npm run docs:status -- --check | 0 errors，exit 0 |
| check-binding --strict --include-untracked（formula-ui） | 11/11 covered，exit 0 |
| check-binding --strict --include-untracked（formula-language） | 17/17 covered，exit 0 |
| check-binding --strict --include-untracked（ma-settings） | RED 0；2 行 planned 未闭合，exit 3 |
| check-binding --strict --include-untracked（uiux-workbench） | RED 0；1 行 planned 未闭合，exit 3 |
| npx vitest run --config server/vitest.config.ts | 见第 5 节 |

三个未闭合行是已登记的计划项，不是本轮回归：MA-UI-APPLY-KEEP-VIEWPORT（公式管理器均线设置保存后保留视口，尚未补测试）、MA-REPLAY-COMPAT（录像不含 MA 配置，存量计划项）、UIUX-ACCOUNT-PANEL-DENSITY（训练账户栏密度，用户决定先合入并写入验收清单）。

## 4. 已知项与未验证项

- 训练账户栏下方仍有空白：实测 373px，约占面板 46%。用户决定先合入，写进验收清单。
- 公式工作台未做整套编辑器视觉重排，只做尺寸统一与一键修复。
- 本机未运行浏览器 e2e；ma-settings.spec.ts、indicator-contrast.spec.ts、chart-space-visibility.spec.ts 依赖旧界面，已失效，跟进卡未执行。
- 对照测试（formula-export-compare）由环境变量门控，本机没有对应见证件，改动后未实测。
- 14 个证据脚本只做了语法自检，未实际运行；按表头列名解析本机数据的断言未验证。
- 本机全量服务端测试出现过两次进程崩溃（退出码 0xC0000409），均发生在与其他构建/检查并发时；独占重跑结果见第 5 节。

## 5. 全量服务端测试与合入方式

- 全量服务端测试（npx vitest run --config server/vitest.config.ts）在最终树上独占复跑：226 文件 / 2959 项，exit 0。
- 同日三次全量跑中，一次在与其他构建/检查并发时进程崩溃（退出码 0xC0000409），一次有 1 项失败（release-launcher.test.ts 的启动就绪用例，20 秒未就绪）。该文件单独复跑 53/53 通过；git 历史中 4861d72 即为同一处满载就绪超时的预算修正。本轮未改断言、未放宽预算。
- 合入方式（用户 2026-12-05 拍板）：把分支改动压成**一个提交**（父提交＝main，内容＝脱敏后的最终树），沿用 task/M9-ACCEPT-HOLD 推送；原 23 个本地提交改名留在本机不推送，避免把历史对象里的私有公式名带到 GitHub。远端同名分支此前的提交全部已在 main 中，覆盖它不会丢内容。
- 提交前修复：pre-commit 的空白检查拦下 `web/src/components/KlineChart.vue:2651` 的行尾空白（4 个空格），已删除该行空格，文件字节 189430 → 189426，其余零改动；未改钩子、未放宽检查。
- 提交后复跑：提交 8dbfa26 之后在**已提交树**上重跑 `npm run build`（exit 0）、全量服务端测试（226 文件 / 2959 项，exit 0，用时 387.60s）、`npm run test:desktop`（35 文件 / 371 项，exit 0）、`npm run docs:check`（0 errors / 245 warnings）、`npm run docs:status -- --check`（0 errors）。本节收据写入后只增加文档改动，`docs:check` 与 `docs:status -- --check` 在写入后复跑。
- 推送与合入（2026-12-05）：启动 Clash Verge 后系统代理 `127.0.0.1:17897` 生效，`github.com` 恢复可达。强推同名分支（`--force-with-lease` 锁定旧值 `fe09897`）后开 PR #72，三项检查全部通过（docs 45s、pr-policy 27s、verify 3m54s），squash 合入 main：合并提交 `7484656a3e3610c3c3ab613c4712b2c0105026e7`，其树 `97fec3d892d4e263ce3299c98fa15690e9096ffc` 与本轮打包所用树逐字节一致；主检出已快进到该提交。
- 合入提交正文的 `Task: M9-ACCEPT-HOLD` 未落在行首（换行被吞成字面量 `` `n`n ``），不满足仓库 trailer 的行首格式；main 历史不可改写，由本记录与任务卡 `integration_ref` 以补记方式承接追溯关系。
- 远端同名分支 `task/M9-ACCEPT-HOLD` 在 PR 合并后被 GitHub 自动删除（仓库开启了合并后自动删除头分支）；本地 `task/M9-ACCEPT-HOLD` 与 `archive/M9-ACCEPT-HOLD-local-20261205` 保留。
