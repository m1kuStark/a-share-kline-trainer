# M9-WORKBENCH-01 · 训练页公式管理入口

```json
{
  "id": "M9-WORKBENCH-01",
  "title": "训练页公式管理入口",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "0989c7684ddb66be7db19272e0fac6d38e851479",
  "summary": "训练工具栏与设置复用公式管理器；公式库成功写入后通知本局图表重算。",
  "next_action": "仅交付本地入口切片；全量门禁及 Windows 安装验收另做。下一切片定义预览与实图共用的绘图输出契约。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-WORKBENCH-01.md",
    "web/src/App.vue",
    "web/src/views/Training.vue",
    "web/src/components/TrainingSettings.vue",
    "web/src/components/FormulaSettings.vue",
    "web/src/formulaLibraryChanges.ts",
    "e2e/formula-workbench-entry.spec.ts",
    "docs/specs/formulas.md",
    "web/README.md",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/verification/2026-12/M9-WORKBENCH-01/**",
    "web/src/api.ts",
    "web/src/components/KlineChart.vue",
    "server/test/formula-page-library.test.ts"
  ],
  "docs_impact": {
    "update": ["docs/specs/formulas.md", "web/README.md"],
    "reason": "记录训练页直达、设置入口复用与写入成功时刷新图表的规则及实现入口。"
  },
  "depends_on": ["M9-RESUME-01", "M9-PARAMETERS-01"],
  "verification_refs": ["docs/verification/2026-12/M9-WORKBENCH-01/README.md"],
  "integration_ref": null,
  "acceptance_ref": null
}
```

- 股票名称同栏增加「公式管理」，直达现有编辑器，不必先打开设置。设置仍保留「公式指标」分栏，使用同一库和同一编辑器。
- 不离开训练页，不重挂图表；打开时隔离训练快捷键，关闭还焦点。取消不推进、不更改周期或可视范围、不写公式库。
- 创建、修改、删除成功后立即通知图表，失败与只读预览不通知。成功回执晚于弹层关闭时仍须通知。
- 复核补充：弹层接管 Esc 以及鼠标操作，顶栏入口不取消背景画线或文本草稿；以真实保存/删除回执同步本页公式库，不能由晚到或失败的列表读取回退已确认结果。相同列表不重建已调高的副图；同 ID 修改和删除按提交顺序，迟到的创建回执不覆盖后续已确认的修改/删除。同 ID 有修改或删除未回执时，重开不能从旧列表起草；启动页预热公式库不跳过首次训练的证券上下文。
- 本切片不改引擎、行情时钟、内置指标、回放合同或打包；下一切片再处理主副图绘图样式。
