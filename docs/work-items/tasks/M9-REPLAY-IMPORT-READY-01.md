# M9-REPLAY-IMPORT-READY-01 · 盲训录像导入旅程

```json
{
  "id": "M9-REPLAY-IMPORT-READY-01",
  "title": "盲训录像回放：通过已就绪的文件选择器导入",
  "milestone": "M9",
  "state": "review",
  "owner": "integrator",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "修正原旅程能往禁用文件框送入文件的问题。只验证真实用户入口，不预设整版绿，不改变回放产品语义。",
  "next_action": "专项 1/1；改后同清单整版 361/361，每项只运行一次。已独立复审测试入口并核验三份原报告。这处改动留在候选分支待整批集成，不再重复启动整版来替代通达信取样。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-REPLAY-IMPORT-READY-01.md",
    "e2e/replay-phase-gap.spec.ts",
    "e2e/README.md",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/verification/2026-12/M9-REPLAY-IMPORT-READY-01/**"
  ],
  "docs_impact": {
    "update": [
      "e2e/README.md"
    ],
    "reason": "说明真实文件选择器和盲训回放不变的事实断言；不改变产品行为。"
  },
  "depends_on": [
    "M9-RESUME-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-JOURNEY-REGRESSION-01/phase-gap-pair.json",
    "docs/verification/2026-12/M9-JOURNEY-REGRESSION-01/phase-gap-stages-evidence.json",
    "docs/verification/2026-12/M9-REPLAY-IMPORT-READY-01/README.md", "docs/verification/2026-12/M9-REPLAY-IMPORT-READY-01/full-readback.json"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

入口必须真实点击可用的导入控件，由浏览器文件选择器提交同一份录制器产物。保留原测试标题和身份、两步日期遮蔽、开盘／收盘、成交可见性、回退及截图；不增加重试、睡眠或超时，不调整基准输入。验收看本次独立运行，不用上次单跑填整版。
