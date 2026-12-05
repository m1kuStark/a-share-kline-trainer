# M9-JOURNEY-TDX-01 · 本机候选无人值守读行情，不弹原生选目录框

```json
{
  "id": "M9-JOURNEY-TDX-01",
  "title": "M9 本地验证默认行情源及无人值守目录选择",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "本机默认源与冻结根隔离通过真实预览/Edge；两项独立复核反例已修，未改产品向导。",
  "next_action": "工程 review 通过：保持本机候选工具边界；整仓旅程及安装验收另计，不发布。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-JOURNEY-TDX-01.md", "docs/verification/2026-12/M9-JOURNEY-TDX-01/**",
    "scripts/runtime.ts", "scripts/runtime/snapshot.ts", "scripts/runtime/run.ts", "server/test/journey-snapshot.test.ts",
    "e2e/data-update.spec.ts", "scripts/README.md", "docs/work-items/milestones/M9.md", "docs/work-items/README.md", "docs/status.md"
  ],
  "docs_impact": {"reason":"候选树开发入口和自动验证变动，产品安装、向导和公式语义不变。", "update":["scripts/README.md"]},
  "depends_on": [],
  "verification_refs": ["docs/verification/2026-12/M9-JOURNEY-TDX-01/README.md"],
  "integration_ref": null,
  "acceptance_ref": null
}
```

授权限 `task/M9-ACCEPT-HOLD`：本机安装目录只读，显式夹具优先，浏览器仅获得本次冻结副本。不写个人训练库或全局偏好，不改手动“浏览文件夹”。受影响的旧测试保留真实点击、原有断言与等待预算；新断言核对选择及实际目录检查。发布、合入与整体用户验收不在此卡范围。
