# CHART-CATALOG-01 北交所股票名称

```json
{
  "id": "CHART-CATALOG-01",
  "title": "修复 92 开头北交所股票名称解析",
  "owner": "integrator",
  "state": "review",
  "milestone": "M6",
  "base_commit": "70dec3d",
  "summary": "补齐名称解析的 92 北交所前缀；不包含工具栏、价格尺、主题或 B/S 改动。",
  "next_action": "完成定向检查后提交 PR，等待仓库 CI 与维护者审查。",
  "allowed_paths": [
    "server/src/tdx/names.ts",
    "server/src/tdx/docs/formats.md",
    "server/test/names.test.ts",
    "server/test/catalog.test.ts",
    "server/test/helpers/stock-name-fixtures.ts",
    "docs/work-items/tasks/CHART-CATALOG-01.md",
    "docs/work-items/README.md",
    "docs/status.md",
    "docs/verification/2026-12/CHART-CATALOG-01/**"
  ],
  "depends_on": [],
  "docs_impact": {
    "update": [
      "server/src/tdx/docs/formats.md"
    ],
    "reason": "说明 92 名称归属、来源优先级及缓存与历史训练边界。"
  },
  "verification_refs": [
    "docs/verification/2026-12/CHART-CATALOG-01/README.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

代码解析已支持 92，但名称解析只认 4/8，导致 TNF 名称被过滤、DBF/PTTAB 误归 sz。仅补齐名称前缀；复用现有目录名称刷新，不修改个人训练库、通达信源目录或历史训练元信息。合成 GBK 名称与同股同日日线构成确定性台架。
