# DATA-HISTORY-BINDING 训练行情快照绑定

```json
{
  "id": "DATA-HISTORY-BINDING",
  "title": "训练行情快照绑定",
  "owner": "history-binding",
  "state": "review",
  "milestone": "R2",
  "summary": "创建训练时对选中股票定格日线原始数据＋权息事件的不可变快照，训练持久化快照 ID，全部行情读取按快照；缺版只展示持久事实并阻断行情派生操作，旧局标创建版本不可证。",
  "next_action": "root 已复跑快照测试 24/24、浏览器 Journey 3/3 与独立 preview；待用户按端口验收，验收后合入 main。",
  "base_commit": "e22fc55",
  "allowed_paths": [
    "server/src/data/**",
    "server/src/train/**",
    "server/src/api.ts",
    "server/src/db.ts",
    "server/test/**",
    "web/src/**",
    "e2e/**",
    "docs/specs/**",
    "docs/engineering/testing.md",
    "AGENTS.md",
    "docs/verification/**",
    "docs/work-items/tasks/DATA-HISTORY-BINDING.md",
    "docs/status.md",
    "docs/work-items/README.md"
  ],
  "depends_on": [
    "DATA-03",
    "DATA-04"
  ],
  "docs_impact": {
    "update": [
      "AGENTS.md",
      "docs/engineering/testing.md",
      "docs/specs/market-data/requirements.md",
      "docs/specs/training/rules.md"
    ],
    "reason": "新增“不可复现类需求必须自建确定性台架、先 RED 后 GREEN、以证据包合入”的硬规则（AGENTS.md、testing.md）；数据要求补训练快照绑定与缺版阻断口径，训练规则补旧局创建版本不可证与不自动延长口径。"
  },
  "verification_refs": [
    "docs/verification/2026-11/DATA-HISTORY-BINDING/README.md"
  ],
  "integration_ref": "bfdd9e3be9fb3f794c4701cd4f5e9f6f057abe04",
  "acceptance_ref": null
}
```

## 用户已拍板口径

- 旧局不参与新行情：创建训练时对选中股票定格“日线原始数据＋权息事件”的不可变快照，训练记录持久化快照 ID，所有读取按快照。
- 不做新旧一致性比对、不做自动接续、不做漂移审批；缺版只展示持久事实并阻断行情派生操作。
- 改造前的旧训练标“创建版本不可证”，不补绑当前行情。
- 只存单只股票、按内容哈希去重，不冻结整个 TDX 目录。

## 范围与设计

- 侧车历史库 `history-versions/history.sqlite` 升 schema v2，新增内容口径训练快照表：`id`、`market`、`code`、`created_at`、`source_kind`、`source_version`、`rows`、`events`、`sha256`、`payload_json`（规范化 bars/events 原文，读取时校验哈希与股本身份）；`UNIQUE(market, code, sha256)` 即按内容哈希去重（同股同内容复用同一快照 ID）。
- 创建绑定：tier 创建、范围创建、随机创建、重练四条创建链在同一处定格“日线原始数据＋本股权息事件”，落盘后把快照 ID 写进本次创建事务；采样或落盘失败不建局。
- 读取按快照：K 线构建、推进、画线价格基准、结算资格等行情派生读取都按快照 ID；快照缺失、损坏或身份不符时给出持久事实并阻断派生操作，绝不回落现势 TDX。
- 旧局（无快照 ID）：标“创建版本不可证”，保留成交/权益点/日期与既有读取行为，不补绑当前行情。
- 迁移：迁移前核对主库快照引用与侧车快照配对，缺件给数量与预览；迁移后旧局仍按原快照读。

## 实现与证据

- 数据层：新增 `server/src/data/history/training-snapshot.ts`（规范化 payload、内容哈希、校验）与 `binding.ts`（目录记忆、绑定/读取/配对审计）；`store.ts` 升 schema v2 并支持增量迁移、内存库与只读连接。训练行新增 `snapshot_id`（`server/src/db.ts` 兼容迁移）。
- 训练链：`engine.ts` 的 tier/范围/重练与 `random-mode.ts` 的随机创建均在提交前落盘快照并同事务写 ID；读取改走 `snapshot-access.ts`，缺版分别返回 409 `TRAINING_SNAPSHOT_MISSING|CORRUPT|MISMATCH` 或 503 `TRAINING_SNAPSHOT_UNAVAILABLE`，带持久事实，绝不回落现势；旧局 `creationVerification=unverifiable`。
- API/前端：训练创建、active、详情、bars、next、结算与重练响应带 `snapshot` 视图；`web/src/api.ts` 与 `Training.vue` 展示“创建版本不可证”和缺版阻断横幅，缺版时禁用推进。
- 规格：`docs/specs/market-data/requirements.md` 与 `docs/specs/training/rules.md` 增加 TRAIN-HISTORY-SNAPSHOT。

测试 ID 与矩阵行对应：HIST-BIND-CREATE/READ（train-snapshot-read 5）、HIST-BIND-FROZEN（train-snapshot-frozen 8）、HIST-BIND-MISSING（train-snapshot-missing 5）、HIST-BIND-LEGACY（train-snapshot-legacy 3）、HIST-BIND-MIGRATE（train-snapshot-migrate 3）。

RED：`npx vitest run --config server/vitest.config.ts train-snapshot-read` 改实现前 exit 1、5/5 失败；切源后 bars 变 90，meta 无 snapshot，跨权息日 cash_delta 实际 30、期望 10，范围 snapshot.state undefined，文件库重启用例另因测试未关连接报 EBUSY（已修测试清理，未降断言）。

GREEN：同命令 exit 0、5 文件 24 用例全过；`build:server`、`typecheck:web`、`build:web` 均 exit 0；受影响 18 文件 271 用例 exit 0；全量 server 套件 158/160 文件、1867/1870 用例通过（仅 3 个既有环境失败：端口保留 2、运行器清理 1）；`docs:impact --base e22fc55 --task DATA-HISTORY-BINDING` 0 error/0 warning；`docs:check` 仅 `docs/status.md` 生成区过期待集成人回填。夹具内容哈希：A `a46e621b...450f64`、B `17954b0b...7d20ec`。完整命令、退出码、失败样本与 preview 证据见[验证记录](../../verification/2026-11/DATA-HISTORY-BINDING/README.md)。

交互 preview：`TDX_ROOT=.runs/tdx-snapshot npm run agent:dev`，root 复核当前 `http://127.0.0.1:4725`（run-b4df8861，功能代码 `bfdd9e3`；创建 1M 训练 snapshot ok、rows 6006、events 30）；截图采集时用 7157（run-4ec992b4），同一代码。浏览器 Journey（root 串行）`npm run journey -- e2e/training-snapshot.spec.ts --retries=0` → 0，3/3，run-f0a59d0d，端口 1986。

## 边界（如实）

- 浏览器 Journey 由集成人串行执行：本任务提供可复用 spec 与启动命令，不与其他分支并行拉起浏览器。
- 主库与侧车分属两个 SQLite 文件，跨文件无两阶段提交：快照按内容哈希幂等先落盘，训练行与快照 ID 在同一创建事务提交，创建失败只会留下可复用的孤儿快照，不会留下指向缺件的训练行。
- 迁移工具（desktop）为共享文件，本任务只提供服务端配对审计与演练测试；工具接线归集成人。
