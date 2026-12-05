# M9-NATIVE-EMA-01 · 通达信方言 EMA 首值与原生逐柱对照

```json
{
  "id": "M9-NATIVE-EMA-01",
  "title": "通达信方言 EMA 首值与原生逐柱对照",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "限定 TDX 显式 EMA 的原生对照：420/420，条件触发 21 日一致；单点负控有效，独立复核通过。",
  "next_action": "与 M9 数据报告共同复核整仓收据；不以数值逐柱一致代替配色或整版验收。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-NATIVE-EMA-01.md",
    "docs/verification/2026-12/M9-NATIVE-EMA-01/**",
    "web/src/formula-engine/interpreter/functions/math.ts",
    "web/src/formula-engine/interpreter/Interpreter.ts",
    "server/test/formula-native-ema.test.ts",
    "docs/specs/formulas.md",
    "docs/work-items/milestones/M9.md",
    "docs/work-items/README.md",
    "docs/status.md"
  ],
  "docs_impact": {
    "reason": "同次 420 根前复权日线对拍；旧方言与内置指标不改。",
    "update": [
      "docs/specs/formulas.md"
    ]
  },
  "depends_on": [
    "M9-LANGUAGE-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-NATIVE-EMA-01/README.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

复用候选树已验证的未提交变更；不改私人原式、旧门禁及用户库。未授权合入、打包、推送或发布。
