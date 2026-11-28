# 验收门禁运行器

本页说明 `scripts/acceptance/gate.ts` 的边界、用法和最小 spec 写法。它是**工程自验**的复用工具：在独立 run 目录里构建、启动、执行最小断言并留下证据，不替代用户验收，也不替代完整 Journey。

## 定位与边界

- 一个 gate 只回答一个问题：目标 worktree 的提交，在独立数据库、冻结行情样本和真实构建上，健康检查、数据目录隔离与一条最小浏览器冒烟是否成立。
- 运行器绝不读取个人训练库（`<home>/.a-share-kline-trainer/trainer.sqlite`），也不做默认通达信发现；`--tdx-root` 必须显式给出。
- 每次运行使用 `.runs/<runId>` 下独立的 SQLite、构建产物、端口和 Playwright 证据；失败也保留证据。
- 浏览器门禁由主代理串行执行；子代理可以准备 spec 与 server 级验证，不并行启动多个 Playwright。
- 结果是工程证据，不生成用户 `accepted`，不写共享矩阵、`docs/status.md` 或任务索引。

## 快速开始

在目标 worktree 根目录：

```powershell
# 只看服务端：生产构建 + 独立库 + 冻结样本 + health/effectiveDir + 清理
npm run acceptance:gate -- --branch task/ENG-ACCEPT-01 --tdx-root D:\MySoftWares\TDX --title "ENG-ACCEPT-01 server gate" --no-browser

# 追加最小浏览器冒烟（由主代理串行执行）
npm run acceptance:gate -- --branch task/ENG-ACCEPT-01 --tdx-root D:\MySoftWares\TDX --title "ENG-ACCEPT-01 browser gate"

# 查看当前门禁与红灯（独立端口，默认 4789）
npm run acceptance:report
```

运行器打印实际 gate 证据目录和浏览器 URL；退出码 0 表示所有检查通过，1 表示失败（证据仍保留），2 表示参数/目标错误。

## 参数

| 参数 | 说明 |
|---|---|
| `--worktree <dir>` | 目标 worktree，默认当前目录；必须是 Git 工作树根 |
| `--branch <name>` | 期望分支；与实际分支不一致直接失败，防止跑错树 |
| `--tdx-root <dir>` | 通达信只读目录；也可用 `TDX_ROOT`。必须显式，缺失即失败 |
| `--spec <path>` | 追加仓库内 Playwright spec（相对 worktree），与 `--no-browser` 互斥 |
| `--grep <pattern>` | 只跑匹配标题的浏览器用例 |
| `--out <dir>` | 证据目录，默认 `<worktree>/.runs/acceptance/<gateId>` |
| `--title <text>` | gate 标题；PowerShell 中文参数可能乱码，建议 ASCII |
| `--build journey\|production` | 构建模式，默认 `production` |
| `--skip-build` | 跳过构建（仅限已有同提交构建产物时排障） |
| `--no-browser` | 只做服务端门禁，不启动 Playwright |
| `--help` | 用法 |

## 运行器检查链

1. **目标绑定**：`git rev-parse --show-toplevel` 必须等于 worktree，记录分支、提交和 dirty 状态；分支不匹配直接失败。dirty 工作树记为 warning 并在证据中保留，不冒充干净提交。
2. **环境清理**：`sanitizeRuntimeEnv` 移除父进程可能继承的 `TRAINER_*`、`TDX_*`、`LAUNCHER_CONFIG_PATH`、`HOST`/`PORT` 等键，避免个人库或外部服务被带进 run；不修改调用者进程。
3. **独立 run**：`createRun(worktree, 'verify', { tdxRoot })` 生成 `run-<uuid>`，固定 `trainer.sqlite`、`web/`、`server/`、`artifacts/`。
4. **个人库防线**：`assertDatabaseIsolation` 先拒绝个人库根内路径，再要求数据库位于 run 目录，最后要求路径恰为 `<runDir>/trainer.sqlite`。运行前后各取个人库指纹（不存在也记录），不一致即失败。
5. **冻结样本**：`prepareJourneySnapshot` 只用显式 TDX 源生成 `tdx-snapshot/`（截断至 2026-09-16，6 个文件）；`verifyFrozenSnapshot` 校验 schema、kind、cutoff、文件名唯一、越界、大小与逐文件 SHA-256，任何未登记文件也失败。
6. **manifest 所有者**：回读 `run.json`，要求 `tdxRoot` 指向本次快照、路径全在 run 目录内，避免 junction/别名把证据写到别处。
7. **构建与服务**：按 `--build` 重新构建前后端，启动服务并等待 ready + `/api/health`（status/runId/pid）。随后请求 `/api/settings/data-dir`，要求 `effectiveDir` 等于 run 目录、`databaseFile` 等于 `trainer.sqlite`，证明服务端实际生效目录而非仅环境变量。
8. **浏览器（可选）**：默认把 [最小 spec 模板](../../scripts/acceptance/templates/minimal-smoke.spec.ts) 复制到 run 的 `acceptance/`，用自包含 Playwright 配置启动；`--spec` 才使用仓库现有 `playwright.config.ts`。spec 先校验位于 worktree 内，再把 Windows 反斜杠规范为 `/` 后交给 Playwright 过滤，避免绝对路径被当成不匹配的正则。截图与 HTML/JSON 报告留在 run 的 `artifacts/`。
9. **清理**：无论成败停止服务、确认 pid 退出、health 关闭、`ready.json`/`server.lock` 移除，并复核个人库指纹。清理失败会写进证据并让 gate 失败，不静默放过。

## 证据

证据写在 `--out`（默认 `.runs/acceptance/<gateId>/`）：

| 文件 | 内容 |
|---|---|
| `gate.json` | 状态、分支/提交、run id、URL/端口、逐项检查、浏览器统计、清理结果、个人库前后指纹 |
| `gate.md` | 同一事实的人类可读摘要，含命令、退出码和检查表 |
| `gate-browser.log` | Playwright 原生日志（跑浏览器时） |
| `browser-results.json` / `gate-browser.json` | Playwright JSON 统计与失败标题 |
| `gate-smoke.png` 等 | run `artifacts/` 下的截图，最多收集 12 张 |

`gate.md` 是提交到验证目录的短报告正文来源；原始 `.runs/` 不入 Git。

## 给新分支写最小门禁 spec

目标不是复刻用户点击路径，而是用最少断言证明「这个提交的核心不变量没有被破坏」：

1. 从 [templates/minimal-smoke.spec.ts](../../scripts/acceptance/templates/minimal-smoke.spec.ts) 复制到 `e2e/<branch>-smoke.spec.ts`，保留 manifest、health、`data-dir` 校验和 `#app` 挂载。
2. 只加 1–3 条与本分支改动直接相关的断言。优先服务端不变量（状态字段、拒绝原因、快照/范围元数据）；UI 只做入口可见、关键控件存在、无 `pageerror`。
3. 端口、baseURL、数据库和截图目录都从 `TRAINER_RUN_MANIFEST` 读取；禁止硬编码 `localhost:5173`、`.runs/run-...` 或个人库。
4. 选择稳定的选择器/角色，不用像素或 sleep 等布局；临时框选层、菜单、编辑面板要断言 DOM 可见。
5. 跑法：`npm run acceptance:gate -- --branch <branch> --tdx-root <TDX> --spec e2e/<branch>-smoke.spec.ts --title "<branch> smoke"`；spec 若要写截图，使用 run 的 `artifacts/`，不要写生产 `web/dist`。
6. 若 spec 需要训练创建，先清理活动训练，再走真实 API/UI；禁止直接改 SQLite 或复用个人库。

`--spec` 模式依赖仓库的 `e2e/global-setup.ts` 与 `e2e/runtime.ts`，因此只接受本 worktree 内的相对路径。

## 报告页与已知红灯

`npm run acceptance:report` 在 `127.0.0.1:4789` 启动独立只读页面（端口被占用时自动 +1，实际 URL 打印并写入 `.runs/acceptance/report-url.txt`），汇总：

- 当前 worktree 最近的 `gate.json`：状态、分支/提交、run/URL、浏览器结果、检查表；
- [已知红灯清单](../../scripts/acceptance/red-lights.json)：现象、命令、证据、影响和下一步。

红灯数据是人工维护的 JSON，不是自动推断；矩阵与 `docs/status.md` 由集成人维护，本页只读。

## 自测与已知限制

- 纯函数单测：`npm run acceptance:test`，覆盖环境清理、路径归属、个人库拒绝、快照篡改/越界/未登记文件和指纹比较。
- `--skip-build` 只用于排障；正式证据必须重新构建。
- 运行器不会自动修复 Windows 进程树清理红灯；该现象与命令见 [testing.md](testing.md) 的已知失败说明。
- 浏览器 e2e 必须串行；多个 worktree 同时启动 Journey/Playwright 会互相拖慢并放大进程清理问题。

相关规则：[测试门禁](testing.md)、[Git 工作流](git-workflow.md)、[并行开发](parallel-development.md)。
