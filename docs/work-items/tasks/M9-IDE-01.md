# M9-IDE-01 · 当前训练步的公式工作台

```json
{
  "id": "M9-IDE-01",
  "title": "当前训练步的通达信公式工作台",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "训练栏工作台已可同屏编辑、逐柱预览和分别诊断，老局无快照或无可证日历时保守拒绝。六行严格绑定；未集成或验收。",
  "next_action": "查看工作台真机截图与门禁；通达信导出逐柱差异定位另立任务，历史行业与盘中时钟继续独立取证。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-IDE-01.md",
    "web/src/components/FormulaSettings.vue",
    "web/src/components/FormulaSourceEditor.vue",
    "web/src/components/FormulaPlotPreview.vue",
    "web/src/components/TrainingSettings.vue",
    "web/src/formulaStudio.ts",
    "web/src/chartMacd.ts",
    "web/src/indicators.ts",
    "web/src/api.ts",
    "web/src/views/Training.vue",
    "server/test/formula-studio.test.ts",
    "e2e/formula-studio.spec.ts",
    "docs/specs/formulas.md",
    "web/README.md",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/verification/2026-12/M9-IDE-01/**"
  ],
  "docs_impact": {
    "reason": "训练工作台与既有设置入口的差异，已披露数据与临时预览边界。",
    "update": [
      "docs/specs/formulas.md",
      "web/README.md"
    ]
  },
  "depends_on": [
    "M9-WORKBENCH-01",
    "M9-FIGURES-01",
    "M9-DATA-REPORT-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-IDE-01/README.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

在已恢复的 M9 工作树就地接续；不按 HEAD 覆盖未提交的其它卡。用户确认的设计样例是起点，不是成品或对视觉的验收。保留公式管理按钮、草稿与保存语义、独立设置和回放；不引入 Python、远端编辑器或新的行情接口。只把已装载且与试算同轴的行情显示给本步。没有历史行业/盘中时钟就如实报缺；不替换共享的数据取证活动卡。
