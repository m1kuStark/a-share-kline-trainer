# M9-FINANCE-TYPE-01 · 品种编号不能改变公式条件真假

```json
{
  "id": "M9-FINANCE-TYPE-01",
  "title": "通达信方言 FINANCE(3) 品种编号与证券身份",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "四类官方编号及条件通过；错市场、错证券不落图，新旧辅助式可同时说明依据。修后相关单测 960/960、Edge 30/30，独立技术复核三项关闭。仅本地候选，V7.71 原生实测和整版验收仍待。",
  "next_action": "保留独立实机取样项；整批提验前须处理候选旧状态卡漂移、全树范围与旧录像分诊。",
  "allowed_paths": [
    "web/src/formula-engine/marketContext.ts",
    "web/src/formula-engine/capabilities.ts",
    "web/src/formula-engine/interpreter/Interpreter.ts",
    "server/src/formulas/data.ts",
    "server/src/api.ts",
    "web/src/api.ts",
    "web/src/formulaIndicators.ts",
    "web/src/views/Training.vue",
    "server/test/formula-finance-type.test.ts",
    "e2e/formula-studio.spec.ts",
    "docs/specs/formulas.md",
    "docs/engineering/formula-agent-api.md",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/status.md",
    "docs/work-items/tasks/M9-FINANCE-TYPE-01.md",
    "docs/verification/2026-12/M9-FINANCE-TYPE-01/**"
  ],
  "docs_impact": {
    "reason": "TDX 数值及可用条件不同于历史训练器约定，披露市场来源与目标终端证据边界。",
    "update": [
      "docs/specs/formulas.md",
      "docs/engineering/formula-agent-api.md"
    ]
  },
  "depends_on": [
    "M9-DIALECT-01",
    "M9-DATA-REPORT-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-FINANCE-TYPE-01/README.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

只调整显式通达信方言的 FINANCE(3)。旧公式保留原枚举；非 A 股、证据不足的旧北证代码、未披露身份不以默认值冒充。官方编号核对与 V7.71 终端取样分开，不改 MA 对照、共享活动卡、旧卡与公开版本。
