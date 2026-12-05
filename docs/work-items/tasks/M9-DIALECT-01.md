# M9-DIALECT-01 · 逐公式保存通达信 A 股方言

```json
{
  "id": "M9-DIALECT-01",
  "title": "逐公式保存通达信 A 股方言",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "90a5b70cfac6eca4f4bfcc62f9844dd45f0ef683",
  "summary": "逐定义选择原口径或通达信 A 股 v1；试算、挂图、辅助式和旧库重开沿用各自方言。保留训练披露与旧录像边界。",
  "next_action": "在本机公式管理器用户→其他类型核对本机公式B、本机公式C的整式、参数和具体 MACD 名称；先对 K/D 暖机、量比首柱与条件柱，再做训练时点及 Windows 整批验收。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-DIALECT-01.md",
    "docs/verification/2026-12/M9-DIALECT-01/**",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/specs/formulas.md",
    "docs/engineering/formula-agent-api.md",
    "server/src/formulas/README.md",
    "docs/status.md",
    "server/src/db.ts",
    "server/src/formulas/types.ts",
    "server/src/formulas/storage.ts",
    "server/src/formulas/api.ts",
    "server/src/formulas/evaluate.ts",
    "server/src/formulas/data.ts",
    "server/src/tdx/kline.ts",
    "server/src/train/engine.ts",
    "web/src/api.ts",
    "web/src/formulaIndicators.ts",
    "web/src/components/FormulaSettings.vue",
    "web/src/formula-engine/crossPeriod.ts",
    "web/src/formula-engine/FormulaEngine.ts",
    "web/src/formula-engine/interpreter/Context.ts",
    "web/src/formula-engine/parameters.ts",
    "web/src/formula-engine/interpreter/Interpreter.ts",
    "web/src/formula-engine/types/MarketData.ts",
    "web/src/formula-engine/types/FormulaResult.ts",
    "web/src/recording/dailyReplay.ts",
    "scripts/formula-agent.mjs",
    "server/test/formula-dialect.test.ts",
    "server/test/formula-resume-clock.test.ts",
    "e2e/formula-dialect.spec.ts",
    "web/src/components/KlineChart.vue",
    "web/src/recording/chartCapture.ts",
    "web/src/views/SessionReplay.vue",
    "web/src/views/Training.vue"
  ],
  "docs_impact": {
    "reason": "持久化与字段语义改变，保留旧版本。",
    "update": [
      "docs/specs/formulas.md",
      "docs/engineering/formula-agent-api.md",
      "server/src/formulas/README.md"
    ]
  },
  "depends_on": [
    "M9-FIGURES-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-DIALECT-01/README.md",
    "docs/verification/2026-12/M9-DIALECT-01/community-recon/README.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

在公式候选树续作，不合并、不发布。先锁定旧表重开、两种单位、周/月已披露末日、混合引用、旧录像不猜日期、拒绝盘中时钟；后做构建、专项和 Edge 真入口试算/保存/重开/挂图。保留失败收据及直接隐藏月线限制，不决定未决日历语义。

Edge 首轮定位到 toK → barsExtended 的行情投影丢失了末日；补入三个实际消费者。用于实图和只读回放的扩展不得进入录像写入。旧库精确整行回归保留，方言改用独立关联表和原子写。

披露复核：真实周组末日即使平移后也不新增给隐藏时间用户。直接隐藏周线 DATE 编码原已披露周标签，明确提示不是周末交易日；日线跨周期仍由遮蔽日历分组，直接隐藏月线仍拒绝。已披露日线 DATE 正常平移；时间遮蔽偏移缺失时行情和试算均拒绝。

首轮复核追加四行行为：只有一个部分周/月时的辅助式、经旧式包装的真实输入轴、逐检查点的回放披露以及报错与日期提示并存。普通录像只有周/月分组键时仍不可猜日期；新方言不改写原始成交量或旧录像。整式取样及名称勘误见[客户端与社区复核](../../verification/2026-12/M9-DIALECT-01/community-recon/README.md)。

二次复核追加 DIA-PROVENANCE：本步只有行情或随机元数据残缺，不能授权周/月披露；保留随机股票时间公开的正例。共 12 条专项行为。
