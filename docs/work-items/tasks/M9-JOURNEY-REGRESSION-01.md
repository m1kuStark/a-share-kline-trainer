# M9-JOURNEY-REGRESSION-01 · 整版浏览器回归修复

```json
{
  "id": "M9-JOURNEY-REGRESSION-01",
  "title": "整版旅程：恢复历史快照、随机面板与成交徽标回归",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "承接 12 月 3 日整版 13 败 1 跳过。保留原运行；按当前规格分别验证旧入口、备份边界和宿主依赖。",
  "next_action": "同一清单从头执行 361/361，零失败、跳过和重试；上次唯一失败的盲训录像此次首次执行通过。保留 360/361 和更早失败，仅将浏览器门禁交回 M9；生产构建、单测、原表一致性与人工验收分别记录。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-JOURNEY-REGRESSION-01.md",
    "e2e/random-panel-stability.spec.ts",
    "e2e/backup-restore.spec.ts",
    "e2e/chart-space-note-races.spec.ts",
    "e2e/chart-space-visibility.spec.ts",
    "e2e/chart-space.spec.ts",
    "e2e/trade-marker-details.spec.ts",
    "e2e/README.md",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/verification/2026-12/M9-JOURNEY-REGRESSION-01/**",
    "docs/status.md"
  ],
  "docs_impact": {"update": ["e2e/README.md"], "reason": "说明备份恢复必需文件与浏览器交互的证据边界，不修改产品规格或公式语义。"},
  "depends_on": ["M9-RESUME-01"],
  "verification_refs": ["docs/verification/2026-12/M9-NATIVE-PARITY-01/full-journey-20261203.md", "docs/verification/2026-12/M9-JOURNEY-REGRESSION-01/README.md", "docs/verification/2026-12/M9-REPLAY-IMPORT-READY-01/full-cohort.json"],
  "integration_ref": null,
  "acceptance_ref": null
}
```

仅更新失效的测试入口或夹具并加强约束，不删断言、不增加重试、不改变既定容差。产品实际达不到现行规格时保留 RED、单列缺口，不能修改期望值换绿。原表的输入、比较器、KDJ 算法与证据不在本任务写入范围。测试使用每次运行自己的数据库、历史快照和浏览器；不移动共享活动任务，不提交、推送或发布。
