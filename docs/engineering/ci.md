# CI 与门禁

本文回答"什么检查在什么时候证明什么"。产品行为规则在 [specs](../specs/README.md)，测试细节在[测试门禁](testing.md)，Git/PR 流程在[Git 工作流](git-workflow.md)。

## 分层

| 层 | 触发 | 命令 | 证明范围 |
|---|---|---|---|
| L1 本地 pre-commit | 每次 `git commit` | `git diff --cached --check`、`scripts/git/check-staged-secrets.mjs` | 空白错误、高置信密钥 |
| L1 本地 commit-msg | 每次 `git commit` | `scripts/git/check-commit-msg.mjs` | Conventional Commits + Task trailer |
| L1 本地 pre-push | `git push` | `scripts/git/check-push.mjs` | 禁止从当前分支直推 main；分支命名提示 |
| L2 PR `docs` | PR / push main | `npm run docs:check`、`npm run docs:status -- --check` | 链接、任务卡元信息、状态生成区 |
| L2 PR `verify` | PR / push main | `npm run build`、`npm test` | 类型/构建/单测/契约/launcher |
| L2 PR `verify`（隐私门禁） | PR / push main | `TRAINER_PRIVACY_ALLOW_MISSING=1 node scripts/git/check-privacy.mjs --tree HEAD`、`npm run privacy:selftest` | 整树内置规则扫描＋门禁自测；**不注入本机词表** |
| L2 PR `pr-policy` | PR | `node scripts/ci/check-pr-policy.mjs` | PR 标题、Task 卡、分支名 |
| L3 发布候选（本地/手动） | 发布前 | `npm run verify:baseline`、`journey:parallel` | 全量单测 + 全量 journey + 文档/构建/M2 |
| L4 发布 | tag | 发布检查清单 + 资产 SHA256 + 用户验收 | 可发布性（见 [发布](release.md)） |

`verify:baseline` 和 journey 需要本机 TDX 样本与 Edge，**不放进每个 PR**；PR 只跑快速门禁，发布前再跑一次全量并保留收据。

## 本地安装

```powershell
npm ci
npm run hooks:install   # 设置 core.hooksPath=.githooks；npm install 的 prepare 也会执行
```

hooks 是本地提示与快速拦截，**不是唯一防线**；main Ruleset 与 required checks 才是强制边界。可在 `.git/hooks` 之外用 `npm run hooks:install` 复装。

## CI jobs 与 required checks

`.github/workflows/check.yml` 在 Windows 上运行：

- `docs`：`npm ci` → `docs:check` → `docs:status -- --check`。统一状态在仓库外（`.control/trainer-state.json`），CI/独立仓库没有该文件时状态生成区新鲜度只能告警（docs job 显式设置 `TRAINER_DOCS_ALLOW_MISSING_STATE=1`）；在带状态的工作区（本地/verify:baseline）仍按 ERROR 强制，交付前必须跑。
- `verify`：隐私门禁两步（`--tree HEAD` 仅内置规则＋自测，零依赖，先于 `npm ci`）→ `npm ci` → `npm run build` → `npm test`，保留 test-results.json artifact。门禁细节见[隐私门禁扫描细则](privacy-gate-scanning.md)。
- `pr-policy`：仅 PR；校验标题 conventional、同仓 `task/<ID>` 分支的 `Task: <ID>` 与任务卡存在；fork PR 只要求标题规范。

main Ruleset 的 required checks 使用这三个 job 名（`docs`、`verify`、`pr-policy`）。修改 job 名时必须同步更新 Ruleset，否则 PR 会永远等待旧检查。

## 基础设施失败重试（verify 专用）

scripts/ci/run-tests-with-retry.mjs 是 verify job 的测试执行器：

- 真实断言失败：输出含 Failed Tests / FAIL 摘要 → **直接失败，不重试**。
- 基础设施崩溃：测试进程非 0 退出但没有任何失败摘要（worker 退出、加载期崩溃、进程被杀）→ 输出 GitHub warning，**重试一次**；第二次仍失败则红灯。
- 不改变断言、用例集合、数据范围；不重试 npm ci / build / docs。
- desktop 套件在 desktop/vitest.config.ts 设 testTimeout: 30_000（TEST-BUDGET-04）：mig-inline/mig-import 等真实 fs+SQLite/子进程用例在 CI 满载时 5s 默认预算不足；server 默认契约不变。TEST-BUDGET-03 的 CLI --testTimeout 追加到嵌套 npm run 未生效，已撤销。
- 失败诊断仍看原始输出；重试只用于消除“无失败摘要”的进程级 flake，不能拿来掩盖断言失败。

## 依赖更新策略

- minor / patch 由 Dependabot 分组；PR 通过 docs/verify/pr-policy 后可合入。
- **klinecharts 钉定 10.0.3**（图表适配层要求）：Dependabot 忽略全部更新；升级须专项任务 + 图表/视觉回归。
- **所有 major 升级（npm 与 GitHub Actions）由 Dependabot 全局忽略**；需要升级时立专项任务、临时移除对应忽略并评估兼容性，不能混入日常依赖分组。
- 不把 major 升级与安全补丁夹在同一组 PR；关闭/暂缓的 PR 在汇报中记录理由。

## 失败处理

- 新失败 → 修；不能删断言、加 skip、放宽验收来自证通过。
- 已知环境 flaky → 只复跑失败项，保留隔离收据，并在验证记录写清；不得把 flaky 当通过。
- docs 失败 → 先修链接/任务卡/生成区；不要手改 `docs/status.md` 生成区。
- CI 红时 main 不再接收新变更，优先修红（见 `gh-fix-ci` 流程）。

## 证据

PR 描述附命令、退出码、CI run 链接；发布候选的完整收据写入 `docs/verification/YYYY-MM/<ID>/README.md`，包含 testedCommit、环境、失败与复跑。CI 通过不等于用户验收。
