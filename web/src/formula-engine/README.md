# formula-engine（通达信公式引擎 · vendor 冻结基线）

## 来源与许可

- 上游：[DTrader-store/formula-ts](https://github.com/DTrader-store/formula-ts) `@dtrader/formula-ts` **v1.0.0**（MIT，见本目录 [LICENSE](./LICENSE)）。
- 入仓依据：TECH-FORMULA-RECON 侦察（`ai-harness-lab/formula-recon/REPORT.md`，2026-10-26）——717/717 自测绿、`tsc` 构建绿、内核可用；用户 2026-10-26 拍板「在已有开源基础上二次开发补足」。
- 拷贝范围：上游 `src/` 全量 → 本目录（`src/index.ts` 对应本目录 `index.ts`），入仓时与上游字节一致（diff 验证）。

## 冻结基线（同步策略）

**冻结 v1.0.0，不跟进上游**；缺口以本仓库自有补丁层维护，补丁逐条列在下方。上游若发布新版本，不自动合并；若未来需要吸收上游修复，按「补丁清单为 diff 基准的显式合并」流程单独立卡。
（该同步策略为 root proposed_default，待用户追认。）

## 原生前端（P1，独立于 vendor）

[入口](native/index.ts) `analyzeFormula(source: string, config?: NativeConfig): NativeAnalysis` 是无 DOM 的纯函数。例：`analyzeFormula('A:MA(C,5);', { axis: 'DAY', adjustment: 'forward', parameters: [] })`。`blocked` 表示静态阻断，不能把部分图当成可运行程序。

- [词法](native/lexer.ts)和[语法](native/parser.ts)保留原始 token 与 AST 范围，断句失败按分号恢复；[模型](native/model.ts)定义配置、来源和诊断去重。
- [语义](native/sema.ts)按作用域绑定符号、版本化辅助目标与实际参数；[数据读取](native/reads.ts)检查轴与注入能力，不接触行情。[算子](native/operations.ts)和[量纲](native/units.ts)检查类型、编码、常量、单位与因果性。
- [IR](native/ir.ts)按输入编号和类型等信息复用节点；`outputs`、`symbols`、`bindings` 通过 `nodeId` 回查 `ir.nodes`。`span.source` 区分 `main` 和辅助目标 `名称@版本`。
- [影子适配](native/shadow.ts)只在 `FormulaEngine` 顶层 `parse/evaluate` 旁路运行，`getNativeShadow(engine)` 只读最近一次记录。开关、缺配置时的行为和 P2 边界见[公式规格](../../../docs/specs/formulas.md)。回归见 [静态拦截](../../../server/test/formula-native/guards.test.ts)、[IR](../../../server/test/formula-native/ir.test.ts)、[基线和开关](../../../server/test/formula-native/shadow.test.ts)。

## P2 执行与诊断

- [FormulaEngine.evaluate](FormulaEngine.ts) 为每次顶层求值创建独立记录 `lastRun`。`TRAINER_FORMULA_NATIVE_ENGINE=0` 使用旧解释器；[配置读取](native/shadow.ts)与影子分析、编辑开关相互独立。`parse`、参数校验及增量接口不是第二套产品语义。
- [编译](native/compile.ts)把原生语法绑定为有序的 `ExecutableIR`（`native-ir/1`），用已有语法契约校对操作符、字面量、目标、样式与语句。仅共享纯节点，动态读取和绘图保留出现顺序。同次求值内可复用辅助程序结构，参数值只从当前上下文读取。无法无损绑定时返回原因和原文范围，不执行部分图。
- [求值器](native/evaluator.ts)按节点编号取操作数、处理标量实参、记录失败节点和数值问题。[FormulaKernels](interpreter/Interpreter.ts)共享函数算法、读取、引用、逐句留空与回滚策略；原生路径不调用旧的 `Interpreter.visitProgram`。运行错误按原语义处理，不切换路径重试。
- [语句回执](interpreter/Context.ts)记录语句位置、是否保留有效结果，以及必要的错误标记。共享执行层在语句结束、同名变量被覆盖前检查一次，不重算、不读取新数据，不改变 `unsupported`。一个调用的范围与整条语句的锚点分开；只有运行时异常才采用抛错节点。发生可留空的运行期错误时，仅检查同一算式中的直接名称是否有绑定，不执行其余操作数，不进入函数实参。辅助公式按来源、版本、语句和调用位置汇总多个前缀的有效性。见[诊断交叉回归](../../../server/test/formula-native/diagnostic-regression.test.ts)。
- [诊断服务](native/diagnostics.ts)：`diagnoseSource` 给校验用，已有首个真实错误时，额外的语法错误只在兼容语法按语句复核对应位置后列出（不求值），`RunDiagnostics` 汇集父子求值与回退，`draftDiagnostics` 将主稿位置还原到提交文本。字段及界面位置见[规格](../../../docs/specs/formulas.md)。回归：[冻结逐柱结果及路径](../../../server/test/formula-native/execution.test.ts)、[诊断](../../../server/test/formula-native/diagnostics.test.ts)、[接口](../../../server/test/formula-native/routes.test.ts)。

## 补丁层清单（M9-01，均在本目录内以最小改动实现）

| # | 缺口 | 侦察实证 | 改动位置 |
|---|---|---|---|
| 1 | `!=` 不等运算符（语料块C 严格版在用） | lexer 在 `!` 处报 Unexpected character | `lexer/Lexer.ts`（`!` + `=` → NEQ，与既有 `<>` 同 token） |
| 2 | 语句级颜色/线型修饰：`X:=expr,COLORRED;`、`表达式,COLORRED;`、`STICKLINE(...),COLORxxx;` | 输出行 `A:MA(...),COLORRED` 已支持，其余语句形态 parse fail | `parser/Parser.ts`＋`parser/ast/nodes.ts`（VariableDeclaration/ExpressionStatement 增可选 style）＋`interpreter/Interpreter.ts`（画线事件挂样式元数据，数值语义不变） |
| 3 | `DRAWNUMBER(cond,price,number,小数位)` 四参（三参兼容） | 上游仅三参 | `interpreter/Interpreter.ts` |
| 4 | `BACKSET(X,N)`（条件成立周期起向前 N 周期置 1；未来函数族） | Unknown function | `interpreter/functions/reference.ts`＋注册（interpreter switch / registry / 函数清单） |
| 5 | `VARCAT(A,B)` 字符串拼接（DRAWTEXT 文本参数可用拼接）；`STRCAT` 同语义别名 | Unknown function | `interpreter/Interpreter.ts` |
| 6 | 未来函数静态标记 API：`scanFutureFunctions(formula): string[]` ＋ `FUTURE_FUNCTIONS` 常量（支持＋显式标记，不禁止；标记不改变执行结果） | 上游零相关机制 | 新增 `futureFunctions.ts`，自 `index.ts` 导出 |

不在本层（另立卡）：跨周期/跨公式引用 `#WEEK/#MONTH`（M9-02）、板块/市场上下文函数族 FINANCE/HYBLOCK 等（M9-03）、产品 UI（M9-04）。

## 补丁层清单（M9-02：跨周期/跨公式引用，任务卡 M9-02 语义冻结）

新增 `crossPeriod.ts`（纯函数层：重采样/广播/内置指标表/注册表类型，零引擎反向依赖），并最小改动 lexer/parser/Interpreter/FormulaEngine：

| # | 能力 | 语义（冻结） | 改动位置 |
|---|---|---|---|
| 7 | 跨周期引用 `"MACD.DEA#WEEK"`（带引号）与 `MACD.DIF#MONTH`（裸写） | 两种形态都解析为 `PeriodReference` 节点并参与数值比较；字符串仅当严格匹配 `名.线#周期` 模式才升级（DRAWTEXT 文本等正当字符串用途零回归）；未知周期后缀（如 `#MIN60`）＝人话 ParserError | `lexer/TokenType.ts`＋`lexer/Lexer.ts`（`.`/`#` 两个 token）＋`parser/ast/nodes.ts`（PeriodReference）＋`parser/Parser.ts` |
| 8 | 周线/月线重采样与广播 | 自然周（周一始，节假日周＝实际交易日聚合）/自然月；每完整周单值广播到该周全部日 bar；**当周（数据末组）未走完按截至当日的部分周聚合、组内随日线推进**（周内重绘属设计内语义；证据＝语料块A 注释「WEEKDAY…确保取的是上周五数据」）；`#DAY` 恒等 | `crossPeriod.ts`（`resampleBars`/`broadcastReferenceLine`/`aggregateBars`）＋`interpreter/Interpreter.ts` |
| 9 | 内置指标引用＝通达信口径 | `MACD.DIF/DEA/MACD`：DIF=EMA(C,12)−EMA(C,26)、DEA=EMA(DIF,9)、柱=2×(DIF−DEA)（复用 vendored `functions/indicators.ts`，其柱体本就 ×2）；裸 `MACD`/`DIF`/`DEA` 标识符＝当前周期内置线（本机公式D形态），**公式局部 `MACD:=` 定义优先**；可经 `options.builtinIndicators` 注入替换 | `crossPeriod.ts`（默认 provider）＋`interpreter/Interpreter.ts`（visitIdentifier 兜底） |
| 10 | 跨公式引用 `"AUX.UP#WEEK"` | 注入式注册表：`evaluate(formula, bars, { auxiliaryFormulas: { 名: 源码 } })`；被引公式先在**重采样后的高周期 bar 序列**上求值、取其输出线再广播；递归依赖共享同一引用栈（环＝人话报错、深度上限 8）；未注册/无输出线＝人话错误；缺省 options 时内置指标仍可用系统定义、辅助公式引用报人话错 | `FormulaEngine.ts`（evaluate 第三可选参数＋引用栈递归）＋`interpreter/Context.ts`（resolver 注入与 `getMarketData()`） |

边界与披露（M9-02 实现口径）：
- 复权属数据层职责，引擎收到的行情序列原样参与重采样（root 预判定）。
- 数据末组恒按「当周未走完」处理（即便末日恰为周五——无法从数据本身判定周已走完，as-of 语义）。
- 跨周期引用在 `evaluateIncremental` 路径未注入注册表：内置指标引用可用，辅助公式引用报人话错误。
- 带引号字符串若恰为 `A.B#C` 形状（ASCII 标识符）即视为引用（通达信同款语义）；DRAWTEXT 想显示这类文本属病用例，不保证。
- 引用求值为无前视（no-lookahead）口径：完整周的值只依赖其前序周；这也使 EMA 族指标在历史周上稳定不重绘，重绘只发生在当周。

## 补丁层清单（M9-03：市场上下文函数族，任务卡 M9-03 语义冻结）

新增 `marketContext.ts`（纯函数层：StockContext 类型＋前缀/品种/日期对齐纯函数，零引擎反向依赖），并最小改动 Interpreter/Context/FormulaEngine/crossPeriod：

| # | 能力 | 语义（冻结） | 改动位置 |
|---|---|---|---|
| 11 | StockContext 注入 | `evaluate(formula, bars, { stockContext })` 注入被评估证券上下文（code/name/industry/industryIndexBars/regionName/conceptName/styleName）；未注入而调上下文函数＝该语句按行留空并标出（V14-FORMULA-CTX-01；引擎独立使用可测） | `crossPeriod.ts`（options 增字段）＋`FormulaEngine.ts`（接线）＋`interpreter/Context.ts`（注入） |
| 12 | `FINANCE(3)` 品种类型 | 按代码前缀派生常数序列：60/00→1 沪深主板（工作区既有口径）；688/689→3 科创板、300/301→2 创业板、4/8/92 前缀→4 北交所（非主板值＝proposed_default，速查表无记载，可经 `<>1` 剔除）；**本机财务快照已核对的编号按注入的数据源取值（已实现集见 `financeIds.ts`）；其余 FINANCE 编号＝按行提示并整行留空，不返回假值**；无法识别前缀同样按行留空（V14-FORMULA-CTX-01） | `marketContext.ts`（`boardTypeOfCode`）＋`interpreter/Interpreter.ts` |
| 13 | `NAMELIKE(s)`/`CODELIKE(s)` | 名称/代码**前缀**匹配布尔常数序列（通达信语义）；参数须字符串字面量；`NOT(NAMELIKE('ST'))` 组合可用（语料块I 公式语义） | `marketContext.ts`（`prefixMatchSeries`）＋`interpreter/Interpreter.ts` |
| 14 | `HYBLOCK` 行业名 | 返回所属行业名字符串常数（`industry.name`）；无行业数据＝该语句按行留空并标出。同族 `DYBLOCK`/`GNBLOCK`/`FGBLOCK`（地域/概念/风格，取上下文可选字段 `regionName`/`conceptName`/`styleName`，缺失＝该语句按行留空；现势闸门与 `INBLOCK` 同口径）——本机公式B-3 语料依赖 | `marketContext.ts`（`marketBlockName`）＋`interpreter/Interpreter.ts` |
| 15 | `HY_INDEXC/O/H/L/V/A` | 行业指数收/开/高/低/量/额序列，**按股票日线日历日对齐**（本地日历日键，与跨周期周/月分组同约定）：指数缺该日→NaN（比较为假不崩溃，与 warmup NaN 同语义）；股票轴外的指数日被忽略；**对齐错位＝缺陷**（变异必杀）；未注入 industryIndexBars＝人话错误 | `marketContext.ts`（`alignIndexField`/`localDateKey`）＋`interpreter/Interpreter.ts` |
| 16 | 裸标识符形态 | `CCC:=HY_INDEXC;`、`STRCAT('行业',HYBLOCK)` 等无括号用法＝Identifier 兜底解析（用户变量优先，规则同 M9-02 裸 MACD 线） | `interpreter/Interpreter.ts`（visitIdentifier） |
| 17 | 字符串变量中间态 | `Z10:=STRCAT(' 行业： ',HYBLOCK);` 允许字符串存入变量并在后续 STRCAT/DRAWTEXT 消费（本机公式B-3 形态）；`FormulaResult.variables` 保持纯数值形状（字符串中间态不出现在结果里） | `interpreter/Context.ts`（变量类型放宽）＋`FormulaEngine.ts`（结果收集过滤） |

边界与披露（M9-03 实现口径）：
- 上下文函数在 `evaluateIncremental` 路径未注入 StockContext：调用＝该语句按行留空并标出（与 M9-02 注册表同边界）。
- `HY_INDEX` 对齐约定：bars 时间戳的**本地日历日**须等于交易日（服务端 `/api/formulas/context` 产出本地午夜毫秒时间戳，与此约定配套）。
- `HYBLOCK` 返回字符串（非数值序列）：输出行 `X:HYBLOCK;`（数值输出位）会报 must be numeric——字符串仅作为 STRCAT/DRAWTEXT 文本路径的中间态，通达信同款用法。
- 上下文函数未注册进 FunctionRegistry（其 execute 签名无法承载字符串/上下文），分发在 Interpreter switch＋Identifier 兜底，与 marketData 函数族（OPEN/CLOSE…）同模式。

## 语句级按行降级（V14-FORMULA-CTX-01）

`visitProgram` 逐句求值：某一句抛错时按**错误类型**决定降级还是整条报错（`statementFailures.ts` 零依赖叶模块；`runtimeFailures.ts` 负责判定与原因人话化）。

- `BlankableStatementError`（本机/上下文数据缺项、未注入 StockContext、身份无法核实、pending 能力、缺已披露日历、未定义标识符或变量）：该语句整段留空（NaN）、已产生的绘图回滚（`truncateDrawings`）、记一条 `kind:'runtime'` 诊断；声明名进「已留空」表，引用它的下游语句按 `kind:'downstream'`（带 `upstreamLine`）同样留空。其余语句照常求值。
- `FormulaUsageError`（如行业指数用在周/月轴）与其余一切失败（语法错、未知函数、参数个数错、类型错、固定实参口径错、辅助公式引用结构错、零行情）：整条报错，错误对象补上语句行列（`attachStatementPosition`）。
- 分类按类型而不是消息正则：新增抛错点忘记分类时默认整条报错，不会静默留空。`readDependency` 对已分类错误原样上抛，不再二次包装。

诊断按内容去重（`appendUniqueDiagnostics`）：跨周期广播会把辅助公式按组重算多次，位置与原因都相同的条目只保留第一条——界面把条数当作出错行数，重复条目会把一行报成多行。

新增函数：`FILTERX`（`functions/logical.ts`，官方口径「信号出现后把前 N 周期置 0」，登记为未来函数）与 `TR`（`Interpreter.trueRange()`，三者绝对值取最大，首根无昨收留空；裸标识符与 `TR()` 同值）。`REF` 的周期不是非负整数时整段留空，不再产生 `undefined` 元素。口径与待确认项见[产品规格](../../../docs/specs/formulas.md)。

## 公共 EMA 暖机（M9-EMA-WARMUP-01 批准例外）

用户于 2026-11-18 明确批准公共 `interpreter/functions/math.ts::EMA` 的前导 NaN 修复，作为冻结基线的独立例外。本次契约适用于正整数周期 N；非法周期未新增数值校验。EMA 跳过前导 NaN，从首个非 NaN 位置起使用原数组连续 N 个位置的 SMA 播种；播种前仍为 NaN。全空或余下长度不足 N 时全为 NaN，N=1 同样遵循此规则。

SMA 的逆序求和、`2/(N+1)` 系数及后续递推保持原运算，因此没有前导 NaN 的连续有效输入逐项保持原数值。内部 NaN 不被跨过或重启；Infinity 不被过滤，其后仍按原生算术传播。此补丁不定义空洞恢复策略，不修改其他 EMA helper、内置 MACD、CROSS/IF 或示例源码。

嵌套 `EMA(EMA(CLOSE,3),3)` 在 CLOSE=1..7 时前四项为空，随后为 3/4/5。实际内置示例种子因此可以完成 DIF→DEA 的两次暖机；产品整批、图表视觉及包验收仍由 M9 后继验证负责。批准来源和验证事实见任务卡及其 verification 入口。

## 独立数值参数（M9-PARAMETERS-01）

`FormulaEngine.parse(source, parameters?)` 可静态检查参数定义；普通 `evaluate(source, bars, { parameters, parameterOverrides })` 为一次调用绑定缺省或临时数值。参数独立于源码，名称在求值上下文内按不区分大小写匹配，不写入 `FormulaResult.variables`，不改变旧的源码变量规则。参数名、保留字、同名声明、有限闭区间、重复与未知覆盖由 `parameters.ts` 校验；直接传给 `MA` 作周期的参数另外要求正整数。保存旧定义的更新可给 `parse` 提供先前声明：引擎按语句顺序拒绝遗留引用，产出绘图事件的声明不算变量绑定；声明删除不影响旧公式不传选项时的语义。增量引擎不接参数。

跨公式注册表兼容 `{ 名称: '源码' }`，也接受 `{ 名称: { source, parameters } }`。子求值不继承父级 `parameterOverrides`：`#周期` 用自身缺省值，同周期显式调用按被调定义的声明顺序绑定固定实参；引用深度、循环检测、原轴及遮蔽口径不变。见[产品规格](../../../docs/specs/formulas.md)。

## 语句布局与同周期引用

解析器忽略换行 token、保留原坐标；空语句不会进入 AST。同周期带括号的指标引用生成 `PeriodReference`（`period:null`、`arguments`）；带 `#` 的引用则保有明确的目标周期。固定实参和实际取值使用相同的保留字段优先级，不按行情恰好相等推断常量。参数范围、调用间隔离和循环深度复用辅助定义机制。

内置指标的参数、输出线和数值算法登记在 `builtinIndicators.ts`；解析器不认识私人公式名或 KDJ 特殊拼法。未来函数扫描与参数改名检查都会遍历调用的实参；源码标记不是外部依赖的完整能力清单。新增用户指标只需保存定义，不改解析器。

注入的提供器可以只实现旧的 `getLine`（无参）；带实参的调用不会偷偷退回 `getLine` 丢掉参数。`ownsLine(指标, 输出线, 是否带参)` 是周期判定可相信的精确承诺，不能用“支持这个指标家族”替代；宣称负责某条线却不返回值时，报错而不换数据来源。内置缓存只在一次求值内共享；公开提供器可复用，但不能拿同一数组对象的上次收盘价回答这次求值。空行情上的固定参数按标量处理，合法参数仍可获得空输出线。

`colors.ts` 共用于词法与画笔：点号前的合法色名也可以是指标家族名，错误的独立尾饰不会吞掉；识别既有色名、语料中的浅青/浅紫红/粉色和六位 BGR。候选画笔配色不等于已经和通达信像素对齐。

## 导出面

沿用上游 `index.ts` 结构（FormulaEngine、错误类、AST、核心组件、内置函数全量导出），另导出补丁层 `scanFutureFunctions` / `FUTURE_FUNCTIONS`（M9-01）、`crossPeriod.ts` 全部类型与纯函数（`resampleBars`/`broadcastReferenceLine`/`aggregateBars`/`FormulaEvaluationOptions` 等，M9-02）与 `marketContext.ts` 全部类型与纯函数（`StockContext`/`boardTypeOfCode`/`alignIndexField`/`prefixMatchSeries` 等，M9-03）。

## 测试

- 上游 22 套件（jest，717 用例）移植为 vitest：`server/test/formula-engine/`（import 改指本目录；jest 特有 API 替换为 vitest 等价物）。
- 补丁用例与语料回放（corpus smoke）同目录；语料只读引用 `ai-harness-lab/formula-recon/corpus-*.txt`。
