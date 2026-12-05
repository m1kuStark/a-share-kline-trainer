# M9-IDE-02 · 公式工作台八项验收返修

```json
{
  "id": "M9-IDE-02",
  "title": "公式工作台八项验收返修与通达信兼容性",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "70dec3d16b9c30ced839cf3af78e716642569599",
  "summary": "按 2026-12-06 用户验收反馈返修公式工作台：去掉重复入口，修正长行/批量修复、文件边界撤销与中文搜索；补齐可证实的 FILTERX/TR 语义与兼容诊断，FROMOPEN 仍按缺项跳过，不伪造缺失数据。",
  "next_action": "PR #76 已推送；按只读审查补完 VAR2STR 缺项、FILTERX/TR 补全与文档口径后复跑门禁，等待新 CI 与用户验收；合并后回填 integration_ref。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-IDE-02.md",
    "web/src/components/FormulaStudio.vue",
    "web/src/components/FormulaCodeEditor.vue",
    "web/src/App.vue",
    "web/src/formulaEditorLanguage.ts",
    "web/src/components/FormulaPlotPreview.vue",
    "web/src/formulaQuickFix.ts",
    "web/src/formulaStudio.ts",
    "web/src/formula-engine/capabilities.ts",
    "web/src/formula-engine/FormulaEngine.ts",
    "web/src/formula-engine/crossPeriod.ts",
    "web/src/formula-engine/types/FormulaResult.ts",
    "web/src/formula-engine/interpreter/Interpreter.ts",
    "web/src/formula-engine/interpreter/functions/index.ts",
    "web/src/formula-engine/interpreter/functions/logical.ts",
    "server/src/formulas/api.ts",
    "server/src/formulas/evaluate.ts",
    "server/test/formula-quick-fix.test.ts",
    "server/test/formula-studio-ma-quickfix.test.ts",
    "server/test/formula-capabilities.test.ts",
    "server/test/formula-editor-language.test.ts",
    "server/test/formula-engine/interpreter/functions/logical.test.ts",
    "server/test/formula-engine/patches.test.ts",
    "server/test/formula-engine/marketContext.test.ts",
    "e2e/formula-studio.spec.ts",
    "e2e/formula-ide.spec.ts",
    "docs/specs/formulas.md",
    "web/README.md",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/status.md",
    "docs/verification/2026-12/M9-IDE-02/**",
    ".zcode/skills/ai-harness/matrix/formula-ui.yaml",
    ".zcode/skills/ai-harness/matrix/formula-engine.yaml",
    ".zcode/skills/ai-harness/matrix/formula-language.yaml"
  ],
  "docs_impact": {
    "reason": "公式工作台入口、编辑器交互、快捷修复与通达信兼容边界变化，需同步公式规格和工作台说明。",
    "update": [
      "docs/specs/formulas.md",
      "web/README.md"
    ]
  },
  "depends_on": [
    "M9-IDE-01",
    "M9-FIGURES-01",
    "M9-ACCEPT-HOLD"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-IDE-02/README.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

本卡只处理 2026-12-06 用户列出的八项工作台反馈及其直接回归。删除两个重复入口；长行必须可横向滚动；快捷修复必须理解跨行语句并支持批量应用与悬停预览；切换公式必须切开撤销历史；Ctrl+F 改为中文、显眼位置。引擎只补可证实的语义（FILTERX、TR、固定文字图元），FROMOPEN 仍按基线报盘中时钟缺失；缺失的行业/财务/固定文字数据仍如实报缺，不以 0 或系统时间伪造。真实 UI 视觉检查由主代理完成。