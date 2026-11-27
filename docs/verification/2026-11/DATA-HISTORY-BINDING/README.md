# DATA-HISTORY-BINDING 验证记录

任务 [DATA-HISTORY-BINDING](../../../work-items/tasks/DATA-HISTORY-BINDING.md)；基线 `e22fc55`；分支 `task/DATA-HISTORY-BINDING`，工作树 `D:\Superlinear_Academy\Stock_WorkSpace\.control\worktrees\DATA-HISTORY-BINDING`。代码、测试与规格见功能提交 `bfdd9e3`；本文（含 preview 地址修订）随其后签名 docs 提交，提交指纹取 `git log -1 --format=%H -- docs/verification/2026-11/DATA-HISTORY-BINDING/README.md`。

## 口径

创建训练时对选中股票定格“日线原始数据＋权息事件”的不可变快照（规范化 JSON，内容哈希去重），训练行持久化快照 ID；首屏/分页/推进/开收盘/权息/画线基准全部按快照。来源追加、改写、缩短、离线与重启不改变旧局；缺版只返回持久事实并阻断行情派生，不回落现势。改造前旧局标“创建版本不可证”，不补绑当前行情。

## 确定性台架

`server/test/helpers/snapshot-bench.ts` 为合成 A/B 源：同股 `sh600000` 同 40 个工作日；A 收盘 10、每 10 股分红 1；B 收盘 90、每 10 股分红 3。测试夹具哈希（内容哈希，含 bars/events 与 version）：

- DATASET_A `a46e621b754a6b67142716130d51b837006e66d87fbdb121414848252a450f64`
- DATASET_B `17954b0ba6281f600f8a8e2980c09c6add0235e2ee44381005fd786a1b7d20ec`

TDX 真样本仅用于交互 preview（7 个文件、25,197,777 字节），复制在 `.runs/tdx-snapshot`；所有回归只用合成源，不读写个人训练库。

## RED（先失败）

命令 `npx vitest run --config server/vitest.config.ts train-snapshot-read`；改实现前 exit 1，5/5 失败。样本：

- 建局 A 后切源 B，`trainingBars` 返回收盘 90（期望仍为 A 的 10）。
- 训练 meta 无 `snapshot` 视图（`undefined`）。
- 买入 100 股推进跨分红日，`position_events` 2026-07-29 `cash_delta=30`（新源 3 元/10 股），期望 10。
- 范围创建后 `snapshot.state` 为 undefined。
- 文件库重启用例另遇 Windows `EBUSY: unlink ...trainer.sqlite`：测试自身未关闭第二个连接；已改为两个连接 `try/finally` 关闭 + `removeDirectoryWithRetry`（10×200ms），未降低断言。

## GREEN（后通过）

`npx vitest run --config server/vitest.config.ts train-snapshot` → exit 0，5 文件 / 24 用例全过（2.49s）：

| 文件 | 用例 | 矩阵行 |
|---|---|---|
| train-snapshot-read.test.ts | 5 | HIST-BIND-CREATE、HIST-BIND-READ |
| train-snapshot-frozen.test.ts | 8 | HIST-BIND-CREATE、HIST-BIND-FROZEN（纯追加/边追加改历史/只改权息/缩短/离线与重启） |
| train-snapshot-missing.test.ts | 5 | HIST-BIND-MISSING（删快照/哈希损坏/ID 指错股/侧车库不可用） |
| train-snapshot-legacy.test.ts | 3 | HIST-BIND-LEGACY（running/settled、有/无权益点） |
| train-snapshot-migrate.test.ts | 3 | HIST-BIND-MIGRATE（主库单迁/侧车错配/恢复配对） |

关键断言：推进跨权息日 cash_delta 序列为 10、10（非 30）；缺版 409 `TRAINING_SNAPSHOT_MISSING|CORRUPT|MISMATCH`、库不可用 503 `TRAINING_SNAPSHOT_UNAVAILABLE`，均带持久事实；advance 后 currentDate 不变；旧局 `snapshot_id` 始终 NULL。

## 命令与退出码

- `npm run build:server` → 0；`npm run typecheck:web` → 0；`npm run build:web` → 0。
- 受既有夹具时序影响的 18 文件批跑 → exit 0，18/271 通过（改创建前写入权息，见 diff）。
- 全量 server 套件 `npx vitest run --config server/vitest.config.ts` → exit 1，158/160 文件、1867/1870 用例通过；仅 3 个既有环境失败：release-launcher 2 个（8787 及上方 40 个邻近端口被系统保留）、runtime-isolation 1 个（子进程清理超时），与本次改动无关。
- 浏览器 Journey（root 串行）：`TDX_ROOT=.runs/tdx-snapshot npm run journey -- e2e/training-snapshot.spec.ts --retries=0` → 0，3/3 expected，0 skipped/flaky，run `run-f0a59d0d-d8a2-49a2-adbe-b44ea0f7f472`，端口 1986。
- `npm run docs:impact -- --base e22fc55 --task DATA-HISTORY-BINDING` → 0（27 路径，0 error/0 warning）。
- `npm run docs:check` → 1，仅 `docs/status.md` 生成区过期（集成人回填；本代理不得改共享状态），另 203 条既有长度 WARN。

## 交互 preview

命令：`TDX_ROOT=.runs/tdx-snapshot npm run agent:dev`。当前 URL `http://127.0.0.1:4725`，run manifest `.runs/run-b4df8861-5a93-4499-96bd-b764978fa98c/manifest.json`（功能代码为 `bfdd9e3`，数据库在该 run 目录）。截图采集时用 `http://127.0.0.1:7157`（run-4ec992b4），同一份代码；当前进程为证据提交后的重启。冒烟：GET / 200；`/api/env` 连接 saved-choice、2 只股票；创建 1M 训练后 snapshot `state=ok`、rows 6006、events 30；`/api/trainings/:id/bars` 正常返回。验证后已 abandon 并恢复为无活动训练。此前 `http://127.0.0.1:6611` 随代理退出停止。

## 迁移演练

①仅迁主库：`sidecarPresent=false`、`unavailable=1`、预览原因“历史版本侧车库不存在”，bars 503。②拷错侧车：`missing=1`、`snapshotRows=1`、orphans 含 B 快照 ID，bars 409 MISSING。③恢复 A 侧车：`ok=1`、`snapshotRows=1`、missingPreview 与 orphans 空，meta 仍为 A 的 contentSha256。

## root 独立复验（2026-11-28）

- 快照测试复跑：5 文件 24/24，exit 0。构建 `npm run build` → 0（typecheck:web、build:server、build:web）。
- 浏览器 Journey 3/3：创建后无缺版横幅、缺失时持久事实与推进禁用、旧局“创建版本不可证”且读取保留；未跳过、未重试。
- 隔离 preview `http://127.0.0.1:7157` 实测：正常局无横幅；删快照后横幅显示快照 ID 与“已阻断 K 线与推进等行情派生操作”，推进按钮禁用；清空 `snapshot_id` 后横幅显示“创建版本不可证”“不会补绑当前行情”，行情恢复。截图 `preview-normal.png`、`preview-missing.png`、`preview-legacy.png`（1440×900）。

## 边界

- 主库与侧车两个 SQLite 文件无跨文件事务；快照先按内容哈希幂等落盘，训练行与快照 ID 同事务提交，失败只留可复用孤儿快照。
- 共享矩阵升 covered、docs/status 与任务 README 回填由集成人执行。
- desktop 迁移工具接线归集成人；本任务只提供服务端配对审计与演练。
