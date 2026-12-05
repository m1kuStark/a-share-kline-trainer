# M9-NATIVE-MA-01 · 用通达信原表核对价格与成交量均线

```json
{
  "id": "M9-NATIVE-MA-01",
  "title": "通达信显式 MA 的打印值、参数和暖机空值",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "三条独立均线的 1242 个打印值、18 个空格对齐；短前缀复核关闭。相关单测 952/952，真实 Edge 31/31；本地候选未集成。",
  "next_action": "用另一次带实际 N 参数和已确认起算日的原生导出复验；裸成交量另用并排探针判断显示/运算阶段，不代替完整私式和整版验收。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-NATIVE-MA-01.md",
    "docs/verification/2026-12/M9-NATIVE-MA-01/**",
    "web/src/formula-engine/interpreter/Interpreter.ts",
    "web/src/formula-engine/interpreter/functions/math.ts",
    "server/test/formula-native-ma.test.ts",
    "e2e/formula-export-compare.spec.ts",
    "e2e/formula-studio.spec.ts",
    "docs/specs/formulas.md",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/status.md"
  ],
  "docs_impact": {"reason":"限定通达信方言显式 MA；单列实证、外部参数工装与整式依赖分开。","update":["docs/specs/formulas.md"]},
  "depends_on": ["M9-NATIVE-EMA-01", "M9-IDE-COMPARE-01"],
  "verification_refs": ["docs/verification/2026-12/M9-NATIVE-MA-01/README.md"],
  "integration_ref": null,
  "acceptance_ref": null
}
```

只修 `tdx-a-share-v1` 显式 MA 的取样窗口和数值；不改原始成交量、裸 VOL 的股/手契约、旧方言、内置图线或导出比较器。取原件散列并核对输出声明；不拷贝私人源文，不裁线上报表、不修改当前共享活动卡。本轮仅本地工作树，未授权合入、打包或发布。
