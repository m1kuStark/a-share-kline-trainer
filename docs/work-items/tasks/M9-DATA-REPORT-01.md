# M9-DATA-REPORT-01 · 编辑器公式数据依赖报告

```json
{
  "id": "M9-DATA-REPORT-01",
  "title": "编辑器公式数据依赖报告",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "依赖报告已区分本步数据、静态提及与实际首缺；名称占位、草稿身份、迟到响应和固定实参/周轴反例均已独立复核。",
  "next_action": "凡拓数创两端普通行业不同；11-16 交易所门类和 11-30 研究行业不能补证，匿名日期查询被拒。取得带版本的 880422/880493 当日成员档案再核对生效/披露；此前训练报缺。可独立推进 FROMOPEN 开盘/午休样本，整版红灯另案。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-DATA-REPORT-01.md",
    "docs/verification/2026-12/M9-DATA-REPORT-01/**",
    "web/src/formula-engine/capabilities.ts",
    "web/src/formula-engine/FormulaEngine.ts",
    "web/src/formula-engine/marketContext.ts",
    "web/src/formula-engine/crossPeriod.ts",
    "web/src/formula-engine/interpreter/Interpreter.ts",
    "web/src/formulaIndicators.ts",
    "web/src/api.ts",
    "web/src/components/FormulaSettings.vue",
    "web/src/views/SessionReplay.vue",
    "web/src/views/Training.vue",
    "server/src/formulas/engine.ts",
    "server/src/formulas/api.ts",
    "server/src/formulas/data.ts",
    "server/src/formulas/types.ts",
    "server/src/formulas/evaluate.ts",
    "server/test/formula-capabilities.test.ts",
    "e2e/formula-capabilities.spec.ts",
    "server/src/formulas/README.md",
    "docs/engineering/formula-agent-api.md",
    "docs/specs/formulas.md",
    "docs/work-items/milestones/M9.md",
    "docs/work-items/README.md",
    "docs/status.md",
    "web/src/formula-engine/builtinIndicators.ts",
    "server/src/formulas/storage.ts",
    "server/test/formula-preview-race.test.ts"
  ],
  "docs_impact": {
    "reason": "递归区分源码提到、当前来源、首个运行缺项；无日期目录不作为历史归属。",
    "update": [
      "docs/specs/formulas.md",
      "docs/engineering/formula-agent-api.md",
      "server/src/formulas/README.md"
    ]
  },
  "depends_on": [
    "M9-LANGUAGE-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-DATA-REPORT-01/README.md",
    "docs/verification/2026-12/M9-DATA-REPORT-01/industry-observations/dated-sources/README.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

复用候选树已验证的未提交变更；不改私人原式、旧门禁及用户库。未授权合入、打包、推送或发布。

审查补验的范围只增加指标目录路由、草稿身份共用名称校验及真实 Vue 预览竞态夹具。
