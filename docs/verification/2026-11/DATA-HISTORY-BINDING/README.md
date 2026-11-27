# DATA-HISTORY-BINDING 验证记录

任务 [DATA-HISTORY-BINDING](../../../work-items/tasks/DATA-HISTORY-BINDING.md)；基线 `e22fc55`；分支 `task/DATA-HISTORY-BINDING`，工作树 `D:\Superlinear_Academy\Stock_WorkSpace\.control\worktrees\DATA-HISTORY-BINDING`。代码、测试与规格见功能提交 `bfdd9e3` 与审查返修提交 `050db8f`；本文（含 preview 地址修订）随其后签名 docs 提交，提交指纹取 `git log -1 --format=%H -- docs/verification/2026-11/DATA-HISTORY-BINDING/README.md`。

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

## 审查返修（2026-11-28）

只读审查裁决“需返修、无阻断”，五项均已修并有回归：

1. 随机创建链同读：`random-mode.ts` 的选窗、指纹与快照改为复用同一次 bars/actions 读取，不再二次读源；`PickedWindow` 携带 `sourceBars/sourceEvents`。
2. 只读打开：`HistoryStore.openReadOnlySync` 用 SQLite `readOnly` 连接，读路径不建目录、不建表、不写 `user_version`；v1 侧车读取明确报“低于当前支持”，由写路径迁移。
3. 重练事务：`engine.ts` 提交后组装快照视图移出 `try`，`ROLLBACK` 自身失败不再吞原错或跳过释放。
4. 落盘失败可诊断：`retainTrainingSnapshot` 抛 `HttpError(500, ..., 'TRAINING_SNAPSHOT_RETAIN_FAILED')`，不建半份训练。
5. 缺版门禁一致：服务端 `tradeTraining`/`placeOrder` 在读价前校验快照；`Training.vue` 禁用买入/卖出/提交条件单并在 `trade()`/`placeOrder()` 内守卫，横幅文案改为“已阻断 K 线、推进、交易与条件单”。

新增 `server/test/train-snapshot-binding-fixes.test.ts` 6 用例（随机同读、重练新快照、落盘失败、真 v1 主库迁移、真 v1 侧车迁移、只读打开）；`train-snapshot-missing.test.ts` 的四个缺版场景补买卖与条件单 409、trades 仍为 0 的断言。

## GREEN（后通过）

`npx vitest run --config server/vitest.config.ts server/test/train-snapshot-{read,frozen,missing,legacy,migrate,binding-fixes}.test.ts` → exit 0，6 文件 / 30 用例全过（2.41s）：

| 文件 | 用例 | 矩阵行 |
|---|---|---|
| train-snapshot-read.test.ts | 5 | HIST-BIND-CREATE、HIST-BIND-READ |
| train-snapshot-frozen.test.ts | 8 | HIST-BIND-CREATE、HIST-BIND-FROZEN（纯追加/边追加改历史/只改权息/缩短/离线与重启） |
| train-snapshot-missing.test.ts | 5 | HIST-BIND-MISSING（删快照/哈希损坏/ID 指错股/侧车库不可用） |
| train-snapshot-legacy.test.ts | 3 | HIST-BIND-LEGACY（running/settled、有/无权益点） |
| train-snapshot-migrate.test.ts | 3 | HIST-BIND-MIGRATE（主库单迁/侧车错配/恢复配对） |
| train-snapshot-binding-fixes.test.ts | 6 | HIST-BIND-CREATE/READ/MIGRATE（随机同读、重练、落盘失败、真 v1 主库/侧车、只读打开） |

关键断言：推进跨权息日 cash_delta 序列为 10、10（非 30）；缺版 409 `TRAINING_SNAPSHOT_MISSING|CORRUPT|MISMATCH`、库不可用 503 `TRAINING_SNAPSHOT_UNAVAILABLE`，均带持久事实；缺版时 bars/next/trade/placeOrder 全被拒且 trades 为 0；advance 后 currentDate 不变；旧局 `snapshot_id` 始终 NULL；真 v1 主库/侧车迁移后旧局仍可读，读路径不改侧车文件哈希。

## 命令与退出码

- `npm run build` → 0（typecheck:web、build:server、build:web；仅 chunk >500kB 警告）。
- 受既有夹具时序影响的 18 文件批跑 → exit 0，18/271 通过（改创建前写入权息，见 diff）。
- 全量 server 套件 `npx vitest run --config server/vitest.config.ts`（返修后，日志 `.runs/full-server-fixes.log`）→ exit 1，159/161 文件、1873/1876 用例通过（425.53s）；仅 3 个既有环境失败：release-launcher 2 个（8787 及上方 40 个邻近端口被系统保留）、runtime-isolation 1 个（子进程清理超时），与本次改动无关。
- 浏览器 Journey（root 串行，返修后）：`TDX_ROOT=.runs/tdx-snapshot npm run journey -- e2e/training-snapshot.spec.ts --retries=0` → 0，3/3 expected，0 skipped/flaky，run `run-f542c3e1-72ee-438b-8e96-3453074879ab`，端口 1941；缺版页同时断言推进/买入/卖出禁用。
- `npm run docs:status` → 0；`npm run docs:check` → 0（0 error/205 条既有长度 WARN）；`npm run docs:impact -- --base e22fc55 --task DATA-HISTORY-BINDING` → 0（35 路径，0 error/0 warning）。

## 交互 preview

命令：`TDX_ROOT=.runs/tdx-snapshot npm run agent:dev`。返修后当前 URL `http://127.0.0.1:4858`，run manifest `.runs/run-4d5c4baa-d827-4be0-8f70-a3026c932fef/manifest.json`（数据库在该 run 目录）。冒烟：GET / 200；`/api/env` 连接 saved-choice、2 只股票；创建 1M 训练后 snapshot `state=ok`；删快照后横幅显示新文案，推进/买入/卖出均禁用，截图 `preview-normal.png`、`preview-missing.png`、`preview-legacy.png`（1440×900）。验证后已 abandon 并恢复为无活动训练。此前的 4725（run-b4df8861，`bfdd9e3`）与截图采集用 7157（run-4ec992b4）均为返修前构建。

## 迁移演练

①仅迁主库：`sidecarPresent=false`、`unavailable=1`、预览原因“历史版本侧车库不存在”，bars 503。②拷错侧车：`missing=1`、`snapshotRows=1`、orphans 含 B 快照 ID，bars 409 MISSING。③恢复 A 侧车：`ok=1`、`snapshotRows=1`、missingPreview 与 orphans 空，meta 仍为 A 的 contentSha256。

## root 独立复验（2026-11-28）

- 快照测试复跑：6 文件 30/30，exit 0。构建 `npm run build` → 0（typecheck:web、build:server、build:web）。
- 浏览器 Journey 3/3：创建后无缺版横幅、缺失时持久事实与推进禁用、旧局“创建版本不可证”且读取保留；未跳过、未重试。
- 隔离 preview `http://127.0.0.1:4858`（返修后）实测：正常局无横幅；删快照后横幅显示快照 ID 与“已阻断 K 线、推进、交易与条件单等行情派生操作”，推进/买入/卖出禁用；清空 `snapshot_id` 后横幅显示“创建版本不可证”“不会补绑当前行情”，行情恢复。截图 `preview-normal.png`、`preview-missing.png`、`preview-legacy.png`（1440×900）。

## 边界

- 主库与侧车两个 SQLite 文件无跨文件事务；快照先按内容哈希幂等落盘，训练行与快照 ID 同事务提交，失败只留可复用孤儿快照。
- 侧车 schema 只升不降：v2 被旧版程序打开会按版本过高拒绝，回滚前须用当前程序迁移；v1 侧车只读读取明确不可用，由写路径迁移。
- 缺版口径为 K 线/推进/买卖/条件单全阻断，提前结算与放弃仍可用；改造前旧局保留既有现势读取，不补绑当前行情（与合同的严格口径差异已在规格写明）。
- 共享矩阵升 covered、docs/status 与任务 README 回填由集成人执行。
- desktop 迁移工具接线归集成人；本任务只提供服务端配对审计与演练。