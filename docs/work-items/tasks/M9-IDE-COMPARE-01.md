# M9-IDE-COMPARE-01 · 通达信屏幕导出逐柱对照

```json
{
  "id": "M9-IDE-COMPARE-01",
  "title": "通达信屏幕导出逐柱对照",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "首页具名线和触发日期逐柱对照；续作支持核实市场、区分逐列空值证据。各轮独立收据见验证记录；未集成或验收。",
  "next_action": "本批四份原表在后继 M9-NATIVE-PARITY-01 达到零差。保留修前收据，另取原表核对旧月线七根、平价首窗及主板/北交所；不以本批代替整版验收。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-IDE-COMPARE-01.md",
    "web/src/nativeExportComparison.ts",
    "web/src/components/FormulaExportCompare.vue",
    "web/src/components/FormulaPlotPreview.vue",
    "web/src/components/FormulaSettings.vue",
    "web/src/components/TrainingSettings.vue",
    "web/src/App.vue",
    "web/src/api.ts",
    "web/src/trainingActivity.ts",
    "web/src/components/docs/interaction.md",
    "server/test/formula-export-compare.test.ts",
    "e2e/formula-export-compare.spec.ts",
    "web/README.md",
    "docs/specs/formulas.md",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/verification/2026-12/M9-IDE-COMPARE-01/**"
  ],
  "docs_impact": {
    "reason": "新增本机导出诊断入口、比对边界与未覆盖项。",
    "update": [
      "docs/specs/formulas.md",
      "web/README.md"
    ]
  },
  "depends_on": [
    "M9-IDE-01",
    "M9-NATIVE-EMA-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-IDE-COMPARE-01/README.md",
    "docs/verification/2026-12/M9-IDE-COMPARE-01/output-evidence/README.md",
    "docs/verification/2026-12/M9-IDE-COMPARE-01/output-evidence/native-capture/batch-01-report.md",
    "docs/verification/2026-12/M9-NATIVE-PARITY-01/README.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

从首页设置的公式草稿进入，仅在确认无活动训练时读用户手选的文件。不把导出混进训练轴或回放。股票代码核对题头；周期、复权、原生参数、暖机首日、打印位数由用户从终端独立核对。只用同份导出的 OHLCV 重算；仅对具名输出与明确对应的 STICKLINE 条件日期作结论，不判断像素。任务顺序：矩阵 → 0.01 单点与缺项反例 → 比较器与交互 → 隔离 Edge、原件、审查与证据。不要替换共享活动卡、修改私人原件或使用个人训练库。
