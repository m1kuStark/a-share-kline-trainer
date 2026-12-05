# M9-FIGURES-01 · 公式图元、同周期试算与挂图

```json
{
  "id": "M9-FIGURES-01",
  "title": "公式图元、同周期试算与挂图",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "4f50f5a4d7a88e6d43cab5edbbc3bb7e3a243873",
  "summary": "候选接入主、副图和预览共用画笔、同周期带参 KDJ、暖机与训练观察守卫。",
  "next_action": "从历史周/月导出的成交量单位差异起步，按方言版本对齐 VOL、PERIOD、DATE；锁定目标主/副图完整源码与客户端逐柱数据。整批和用户验收另列。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-FIGURES-01.md",
    "docs/verification/2026-12/M9-FIGURES-01/**",
    "docs/work-items/milestones/M9.md",
    "docs/work-items/README.md",
    "docs/specs/formulas.md",
    "web/README.md",
    "web/src/formulaPlot.ts",
    "web/src/formulaIndicators.ts",
    "web/src/components/FormulaSettings.vue",
    "web/src/components/FormulaPlotPreview.vue",
    "web/src/components/KlineChart.vue",
    "web/src/components/TrainingSettings.vue",
    "web/src/views/Training.vue",
    "web/src/App.vue",
    "web/src/api.ts",
    "web/src/formula-engine/parser/Parser.ts",
    "web/src/formula-engine/interpreter/Interpreter.ts",
    "web/src/formula-engine/interpreter/functions/kdjReference.ts",
    "web/src/formula-engine/FormulaEngine.ts",
    "server/src/formulas/api.ts",
    "server/src/formulas/types.ts",
    "server/src/formulas/engine.ts",
    "server/src/formulas/evaluate.ts",
    "server/src/formulas/data.ts",
    "server/src/train/engine.ts",
    "server/test/formula-figures.test.ts",
    "e2e/formula-figures.spec.ts"
  ],
  "docs_impact": {
    "reason": "限定公式试算输入、绘图与不支持项。",
    "update": [
      "docs/specs/formulas.md",
      "web/README.md"
    ]
  },
  "depends_on": [
    "M9-WORKBENCH-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-FIGURES-01/README.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

在留存分支推进，不改正式版，不重算旧录像成交。实际客户端完整私有源码与逐柱输出缺失时，不把同族样例称为已验证原式。

FIG-CLOCK 复核补充范围：训练元数据的既有投影 toMeta 为运行中盲训发放不透明步号，两个预览入口回传。只增只读字段，不修改推进、成交、行情或数据库。

旧客户端导出补充：复用 docs/verification/tdx-export 已归档的 600519 周/月 KDJ 列，校正本轮新加的带参引用首值，不动原有窗格；并记录原始成交量字段差异，不改变存量公式的单位。
