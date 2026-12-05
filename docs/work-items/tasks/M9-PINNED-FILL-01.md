# M9-PINNED-FILL-01 · 固定面板在徽标裁剪后仍能逐笔查看

```json
{
  "id": "M9-PINNED-FILL-01",
  "title": "徽标裁剪后保留已固定成交组的逐笔选择",
  "milestone": "M9",
  "owner": "integrator",
  "state": "active",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "候选图表五项同跑四过一败。两笔买入的徽标被裁剪后，固定面板仍显示选中一笔，却不再列出组内交易。",
  "next_action": "离屏选择与解除固定已由独立复审核准，首审问题全部销项；四套 Edge 19/19。等待同一候选的完整浏览器回归，不代表已合并或用户验收。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-PINNED-FILL-01.md",
    "web/src/TradeMarkers.vue",
    "web/src/tradeMarkerDetails.ts",
    "server/test/trade-marker-details.test.ts",
    "web/src/components/docs/interaction.md",
    "docs/verification/2026-12/M9-PINNED-FILL-01/**",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/status.md"
  ],
  "docs_impact": {
    "update": [
      "web/src/components/docs/interaction.md"
    ],
    "reason": "说明已固定组裁剪后的数据来源，不新增入口或改变交易、公式和图形价格口径。"
  },
  "depends_on": [
    "M9-RESUME-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-JOURNEY-REGRESSION-01/wave3-edge.json",
    "docs/verification/2026-12/M9-PINNED-FILL-01/README.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

独立于测试入口回归卡。现行图表规格及候选矩阵 CHART-SPACE-02-EDGE / SPACE-VISIBILITY 明确要求裁掉徽标但仍可逐笔访问。只修已打开并固定的组；不新增查找入口，不改交易、公式、遮蔽与录像事实。不动共享活动卡，不提交或发布。
