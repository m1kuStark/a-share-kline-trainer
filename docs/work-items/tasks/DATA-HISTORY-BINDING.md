# DATA-HISTORY-BINDING 训练行情快照绑定

```json
{
  "id": "DATA-HISTORY-BINDING",
  "title": "训练行情快照绑定",
  "owner": "history-binding",
  "state": "review",
  "milestone": "R2",
  "summary": "创建训练时对选中股票定格日线原始数据＋权息事件的不可变快照，训练持久化快照 ID，全部行情读取按快照；缺版只展示持久事实并阻断行情派生操作，旧局标创建版本不可证。",
  "next_action": "实现与证据见正文；浏览器 Journey 由集成人串行执行（命令见验证记录）。",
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
    "docs/work-items/tasks/DATA-HISTORY-BINDING.md"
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
  "verification_refs": [],
  "integration_ref": null,
  "acceptance_ref": null
}
```

## 用户已拍板口径

- 旧局不参与新行情：创建训练时对选中股票定格“日线原始数据＋权息事件”的不可变快照，训练记录持久化快照 ID，所有读取按快照。
- 不做新旧一致性比对、不做自动接续、不做漂移审批；缺版只展示持久事实并阻断行情派生操作。
- 改造前的旧训练标“创建版本不可证”，不补绑当前行情。
- 只存单只股票、按内容哈希去重，不冻结整个 TDX 目录。

## 范围与设计

- 侧车历史库 `history-versions/history.sqlite` 升 schema v2，新增内容口径训练快照表：`id`、`market`、`code`、`created_at`、`source_kind`、`source_version`、`rows`、`sha256`、`bars_json`、`events_json`；`UNIQUE(market, code, sha256)` 即按内容哈希去重（同股同内容复用同一快照 ID）。
- 创建绑定：tier 创建、范围创建、重练三条创建链在同一处定格“日线原始数据＋本股权息事件”，落盘后把快照 ID 写进本次创建事务；采样或落盘失败不建局。
- 读取按快照：K 线构建、推进、画线价格基准、结算资格等行情派生读取都按快照 ID；快照缺失、损坏或身份不符时给出持久事实并阻断派生操作，绝不回落现势 TDX。
- 旧局（无快照 ID）：标“创建版本不可证”，保留成交/权益点/日期与既有读取行为，不补绑当前行情。
- 迁移：迁移前核对主库快照引用与侧车快照配对，缺件给数量与预览；迁移后旧局仍按原快照读。

## 实现与证据

（实现提交后回填：改动文件、测试 ID、命令与退出码、夹具哈希、失败样本、边界。）

## 边界（如实）

- 浏览器 Journey 由集成人串行执行：本任务提供可复用 spec 与启动命令，不与其他分支并行拉起浏览器。
- 主库与侧车分属两个 SQLite 文件，跨文件无两阶段提交：快照按内容哈希幂等先落盘，训练行与快照 ID 在同一创建事务提交，创建失败只会留下可复用的孤儿快照，不会留下指向缺件的训练行。
- 迁移工具（desktop）为共享文件，本任务只提供服务端配对审计与演练测试；工具接线归集成人。
