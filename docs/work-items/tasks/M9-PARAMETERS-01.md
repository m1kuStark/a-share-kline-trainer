# M9-PARAMETERS-01 · 独立公式参数与只读试算

```json
{
  "id": "M9-PARAMETERS-01",
  "title": "独立公式参数与只读试算",
  "milestone": "M9",
  "owner": "integrator",
  "state": "active",
  "base_commit": "9215b88b5172cd829e76e4ca8d59ab7335932833",
  "summary": "缺省参数、只读试算、旧库迁移、CLI 和设置页挂图已接入 M9 候选；拒绝删除仍被引用的参数。",
  "next_action": "按 M9-RESUME-01 对账全量门禁，验证 Windows 安装与升级，再整理整批验收候选。",
  "allowed_paths": [
    "web/src/formula-engine/FormulaEngine.ts",
    "web/src/formula-engine/parameters.ts",
    "web/src/formula-engine/crossPeriod.ts",
    "web/src/formula-engine/interpreter/Context.ts",
    "web/src/formula-engine/interpreter/Interpreter.ts",
    "web/src/formula-engine/README.md",
    "server/test/formula-engine/parameters.test.ts",
    "docs/specs/formulas.md",
    "docs/work-items/milestones/M9.md",
    "docs/status.md",
    "docs/work-items/tasks/M9-PARAMETERS-01.md",
    "docs/verification/2026-11/M9-RESUME-01/formula-product-research.md",
    "docs/verification/2026-11/M9-RESUME-01/formula-parameter-core.md",
    "server/src/db.ts",
    "server/src/formulas/types.ts",
    "server/src/formulas/storage.ts",
    "server/src/formulas/engine.ts",
    "server/src/formulas/evaluate.ts",
    "server/src/formulas/api.ts",
    "server/src/formulas/README.md",
    "server/test/formula-parameters-product.test.ts",
    "server/test/m9-formula-migration.test.ts",
    "scripts/formula-agent.mjs",
    "web/src/api.ts",
    "web/src/components/FormulaSettings.vue",
    "web/src/formulaIndicators.ts",
    "e2e/formula-parameters.spec.ts",
    "web/src/formula-engine/interpreter/functions/index.ts",
    "docs/engineering/formula-agent-api.md",
    "docs/verification/2026-11/M9-RESUME-01/masked-period-groups.md",
    "docs/verification/2026-12/M9-PARAMETERS-01/**"
  ],
  "docs_impact": {
    "update": [
      "docs/specs/formulas.md",
      "docs/work-items/tasks/M9-PARAMETERS-01.md",
      "web/src/formula-engine/README.md",
      "server/src/formulas/README.md",
      "docs/engineering/formula-agent-api.md"
    ],
    "reason": "源码、参数声明、单次覆盖分开；同步迁移、求值、API/CLI 与挂图边界。"
  },
  "depends_on": [
    "M9-RESUME-01"
  ],
  "verification_refs": [
    "docs/verification/2026-11/M9-RESUME-01/formula-parameter-core.md",
    "docs/verification/2026-12/M9-PARAMETERS-01/README.md"
  ],
  "acceptance_ref": null,
  "integration_ref": null
}
```

## 切片边界

- 依据[参数首版对照](../../verification/2026-11/M9-RESUME-01/formula-product-research.md)，运行一个公式时从声明（名称、最小、最大、缺省）解析局部数值；只读覆盖只在本次求值中生效。参数名按不区分大小写比对，不改变旧的变量名行为。
- 用正常标识符，不得重名、占用系统名称或覆盖源码中的局部变量/输出。拒绝缺省或覆盖值越界、非有限值及未知覆盖名；不自动猜参数，不替换源码。辅助公式使用自己保存的定义和缺省值，不继承调用者的试算值。
- 仅普通 `evaluate`；兼容旧公式，不把参数写进结果、录像或交易状态。MA 正整数的产品级校验、旧库迁移、API/CLI、设置表格与挂图属于本任务的产品切片。


## 产品切片与验证顺序

1. SQLite 只新增参数列，旧公式、启停和时间戳保留；修改源码或参数时按合并后的内容校验，拒绝移除仍被源码引用的已保存参数；同名绘图语句不能替代缺失变量。只读校验不运行行情；直接用参数作 `MA` 周期时，缺省、试算值必须是正整数。辅助公式只用自己的缺省值。
2. 公式 ID 试算取已保存的参数定义，草稿试算带自己的定义；单次覆盖不回写公式库、训练、图表配置或录像。CLI 沿用既有只读接口。
3. 设置增加参数行和可留空的试算值。显式保存才写参数定义，重开和挂图按缺省值；不改遮蔽、回放和行情授权口径。
4. 四根 K 线台架核对手算与旧库；用隔离库、快照、端口和 Edge 验证挂图。
