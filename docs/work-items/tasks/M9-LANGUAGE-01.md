# M9-LANGUAGE-01 · 语句布局与参数化指标引用

```json
{
  "id":"M9-LANGUAGE-01", "title":"语句布局与参数化指标引用", "milestone":"M9", "owner":"integrator", "state":"review",
  "base_commit":"d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary":"公共语句布局与带参引用已验证；三份客户端原式均可解析，一份当前可求值。历史数据缺口与整仓门禁另列，不是终端对齐或用户验收。",
  "next_action":"复核公式与整仓收据，下一卡按数据来源和训练观察时点列依赖；先取本机公式A同版本具名输出对首柱与变色。不得补造盘中或历史财务数据。",
  "allowed_paths":["docs/work-items/tasks/M9-LANGUAGE-01.md","docs/verification/2026-12/M9-LANGUAGE-01/**","docs/work-items/milestones/M9.md","docs/work-items/README.md","docs/status.md","docs/specs/formulas.md","web/src/formula-engine/README.md","server/src/formulas/README.md","docs/engineering/formula-agent-api.md","web/src/formula-engine/parser/Parser.ts","web/src/formula-engine/parser/ast/nodes.ts","web/src/formula-engine/lexer/Token.ts","web/src/formula-engine/lexer/Lexer.ts","web/src/formula-engine/FormulaEngine.ts","web/src/formula-engine/crossPeriod.ts","web/src/formula-engine/builtinIndicators.ts","web/src/formula-engine/colors.ts","web/src/formulaPlot.ts","web/src/formula-engine/parameters.ts","web/src/formula-engine/futureFunctions.ts","web/src/formula-engine/interpreter/Interpreter.ts","web/src/formula-engine/interpreter/functions/reference.ts","server/test/formula-language.test.ts","e2e/formula-language.spec.ts","docs/work-items/tasks/M9-DIALECT-01.md","docs/verification/2026-12/M9-DIALECT-01/**"],
  "docs_impact":{"reason":"公共语言规则及指标调用约定改变，记录兼容边界、试算和图表共用入口。","update":["docs/specs/formulas.md","web/src/formula-engine/README.md","server/src/formulas/README.md","docs/engineering/formula-agent-api.md"]},
  "depends_on":["M9-DIALECT-01","M9-FIGURES-01","M9-PARAMETERS-01"],"verification_refs":["docs/verification/2026-12/M9-LANGUAGE-01/README.md"],"integration_ref":null,"acceptance_ref":null
}
```

本轮只在 M9 候选树继续。上一轮 M9-DIALECT-01 的未提交材料列为影响检查的继承范围，不重写历史收据。基线和新行为矩阵分开，故障以非私人短例先红后绿，原件只在本机探针读取。主线、数据源、原生客户端、安装包与发布面不写。

- 布局：整个 token 保留词法位置；换行不是分号，完整语句之间允许空语句。单/多行、注释、缺失语法要分别检查。
- 组合：同周期带括号的 `指标.线(位置参数)` 与 `"指标.线"(位置参数)` 进入通用 AST。被调公式按声明顺序绑定，固定数值而非行情序列，声明范围有效、单次绑定不持久化；既有显式跨周期语义、普通文本和局部作用域不偷换。跨周期引用不接受位置参数。
- 收尾：核对原式下一处真错误、检查预览/挂图共用引擎、真实编辑器组合和门禁，列出数据时点、绘图和重放仍需验证之处。未授权合并、安装、发布。
原式首次复跑把主图定位到语句尾已有样式 token 前没有逗号，把副图定位到有括号形式已经实现、裸标识符尚未绑定的当前柱倒数。追加 LANG-DECOR / LANG-PERIOD 两条明确回归，只改既有样式与柱数字段入口，不把财务或盘中快照纳入本轮。

二次复跑的 REF 暖机错误另补 LANG-OFFSET。仅在显式通达信方言逐柱读 REF 的偏移；等待首个事件时保持空值，历史引用不允许负数或非整数。动态 REFV 缺平滑实测，提示不支持，不猜。旧方言不迁移。

接续补验：固定实参资格必须沿实际取值优先级判定，不能因为只有一根或行情碰巧横盘就改变；固定的非法偏移与尚未等到历史事件的缺值分开处理。

审查补验（LANG-ROUTE/PROVIDER/CACHE/NAMESTYLE/SCALAR）：位置参数不依赖行情首根；内置与辅助取线按实际输出区分，保留旧提供器。颜色目录是 LANG-NAMESTYLE 的关联范围，只共享已有画笔识别的名字和色值，不改画法。Edge 增加对末柱、日期和所在窗格的独立观察。

复跑索引：[专项收据及实图](../../verification/2026-12/M9-LANGUAGE-01/README.md)，[时点与数据任务边界](../../verification/2026-12/M9-LANGUAGE-01/next-data.md)。`review` 是工程复核状态，不是产品发布或用户验收。
