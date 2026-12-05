# M9-ACCEPT-HOLD · 公式系统与界面重构集成为 1.4.0

```json
{
  "id": "M9-ACCEPT-HOLD",
  "title": "M9 公式系统与训练页/公式工作台界面重构集成为 1.4.0",
  "milestone": "M9",
  "owner": "integrator",
  "state": "active",
  "base_commit": "9215b88b5172cd829e76e4ca8d59ab7335932833",
  "summary": "把 task/M9-ACCEPT-HOLD 上以 v1.3.9 为基线的 M9 可执行公式系统，与 2026-12-05 的训练页/公式工作台界面重构集成进主线并出 1.4.0 本地安装包。推送前已把本机私有公式名与输出列名换成占位符，按文件名读本机原件的测试与证据脚本改为按 sha256 定位。",
  "next_action": "已通过 PR #72 squash 合入 main（合并提交 7484656a3e3610c3c3ab613c4712b2c0105026e7）；1.4.0 本地安装包与 SHA256SUMS 已按同一棵树打包交用户本地安装验收。等待用户验收：验收通过前不打 tag、不发布、不移动稳定更新源。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-ACCEPT-HOLD.md",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/status.md",
    "CHANGELOG.md",
    "package.json",
    "package-lock.json",
    "web/src/**",
    "server/src/**",
    "server/test/**",
    "e2e/**",
    "docs/verification/2026-12/**"
  ],
  "docs_impact": {
    "reason": "本卡是分支集成与版本口径：需要更新变更记录、任务索引、阶段卡与自动生成的状态页。",
    "update": [
      "CHANGELOG.md",
      "docs/work-items/README.md",
      "docs/work-items/milestones/M9.md",
      "docs/status.md"
    ]
  },
  "depends_on": [
    "M9-RESUME-01",
    "M9-PARAMETERS-01",
    "M9-WORKBENCH-01",
    "M9-FIGURES-01",
    "M9-DIALECT-01",
    "M9-LANGUAGE-01",
    "M9-NATIVE-EMA-01",
    "M9-DATA-REPORT-01",
    "M9-IDE-01",
    "M9-NATIVE-PARITY-01",
    "M9-NATIVE-MA-01",
    "M9-FINANCE-TYPE-01",
    "M9-IDE-COMPARE-01",
    "M9-STUDIO-PRIVACY-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-ACCEPT-HOLD/README.md"
  ],
  "integration_ref": "7484656a3e3610c3c3ab613c4712b2c0105026e7 (PR #72)",
  "acceptance_ref": null
}
```

本卡只管集成与版本口径，不改各 M9 子卡已记录的结论。范围包含：分支上全部 M9 公式系统改动、2026-12-05 的界面重构、推送前隐私脱敏与哈希定位改造、版本号与变更记录。

不在本卡范围：滚动交易日历 CAL-ROLLING-02、数据历史契约 DATA-HISTORY-CONTRACT-01、工程健康 ENG-HEALTH-03 三条未推送分支；发布到腾讯云属验收通过后的另行授权。
