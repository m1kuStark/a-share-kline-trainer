# M9-STUDIO-PRIVACY-01 · 公式工作台报告脱敏

```json
{
  "id": "M9-STUDIO-PRIVACY-01",
  "title": "公式工作台原件不进入可分享报告或操作日志",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "本地修复已复核：公式请求不记正文，工作台原件独立试算。成功和三种故障均查报告；未集成、未验收。",
  "next_action": "保留本卡审查与同候选收据；下一份获授权的独立终端导出按既有取样卡核对，不复用旧窗口签证。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-STUDIO-PRIVACY-01.md",
    "server/src/diagnostics/api.ts",
    "server/test/formula-library-api.test.ts",
    "e2e/formula-studio.spec.ts",
    "e2e/support/studio-witness.ts",
    "docs/user/diagnostics.md",
    "e2e/README.md",
    "docs/work-items/README.md",
    "docs/verification/2026-12/M9-STUDIO-PRIVACY-01/**"
  ],
  "docs_impact": {
    "reason": "公式诊断只记请求元信息；记录原件工作台测试的报告边界与复跑方式。",
    "update": [
      "docs/user/diagnostics.md",
      "e2e/README.md"
    ]
  },
  "depends_on": [
    "M9-IDE-01",
    "DIAG-OPLOG-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-STUDIO-PRIVACY-01/README.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

只保护工作台的验证报告和公式接口操作日志；不改公式语言、算法、行情或个人库。不清洗旧报告来代替修复，不登记成共享活动卡。
