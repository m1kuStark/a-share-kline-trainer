# M9-NATIVE-PARITY-01 · 原表差异修复：日线解码、方言成交量与月 KDJ 副图

```json
{
  "id": "M9-NATIVE-PARITY-01",
  "title": "原表差异修复：日线解码、方言成交量与月 KDJ 副图",
  "milestone": "M9",
  "owner": "integrator",
  "state": "review",
  "base_commit": "d7cf295990f27df273f2514382bb40a838c9db1c",
  "summary": "三项修复已按原打印精度通过两股四表。第二批两张 V7.71 月表入件后，月 KDJ 在显式月轴 9/3/3 上改走终端原生口径（平价首段空白、首个有价差月起算、单精度），两张新表与归档 600519 月表两条路线逐格相符。三份短历史日表（601091、001246、920285）亦已完成十列回放：冻结重叠 47/47、39/39、27/27，冻结后各 3/3；终端成交量与冻结文件的差异全部为 float32 表示，验证工具分类记录且不放宽其他差异；换手后独立复验结论一致，以冻结精确股数替换终端导出量后十列输出不变。月 KDJ 改动经只读代码审查（修后可合，Critical 0 / Important 2 / Minor 4），四处已修复并重跑通过。整版 Edge 已跑但未通过（347 过、13 败、1 跳过）。2026-12-03 用户确认月 KDJ 原生口径的改动、D 线写法的未区分项、范围补记与矩阵措辞，并授权提交一笔；本卡改动已提交到候选分支（服务端 KDJ 用例因依赖未入库的对照器暂留工作树），未集成、未验收。2026-12-04 用户决定本机私人公式只在本地保存、不随训练器发布，且不改写历史；归档导出件表头里的私人指标名换成占位符，读取方与两处文字同步，连同 M9-DIALECT-01 复算脚本的两处断言更正提交到候选分支（本地提交，未推送）。终端日表（001246，42 根）判定日线 KDJ 从首根 RSV 起算；副图修复已在工作树实施并验证（原表由 45/126 到 126/126，单测、相关服务端用例、浏览器用例、绑定检查通过），经只读代码审查（可合入，Critical 0 / Important 0 / Minor 3，三条 Minor 已修并重跑通过）。2026-12-04 用户同意按建议路线先完成提交，副图修复已提交到候选分支（本地提交，未推送）。",
  "next_action": "副图日线 KDJ 起算修复已提交到候选分支（显式日轴 9/3/3 首根有价差时以 RSV 起算，原表 126/126；本地提交，未推送），周线不动。周线 KDJ 的起算差异待终端周线原表（需在通达信点开「选项」→「数据导出」），取样按用户 2026-12-04 的要求暂停。公式文稿名与零散短句的清理范围、提交前的私人名称检查待用户定；其余任务卡的未提交改动已按用户同日「先完成提交」的意见分组入库，带私人名字的文件原样入库、没有改名，推送前怎么处理待用户定。M1 同截止日基线、整版回归、集成与验收另案，用户明确不急；推送与发布须另行授权。",
  "allowed_paths": [
    "docs/work-items/tasks/M9-NATIVE-PARITY-01.md",
    "server/src/tdx/dayfile.ts",
    "server/src/tdx/docs/formats.md",
    "server/test/dayfile.test.ts",
    "web/src/formula-engine/interpreter/Context.ts",
    "web/src/formula-engine/interpreter/functions/kdjReference.ts",
    "server/test/formula-dialect.test.ts",
    "server/test/formula-resume-clock.test.ts",
    "server/test/formula-native-ma.test.ts",
    "e2e/formula-dialect.spec.ts",
    "web/src/indicators.ts",
    "web/src/components/KlineChart.vue",
    "web/src/formulaIndicators.ts",
    "server/test/kdj-indicator.test.ts",
    "e2e/kdj-indicator.spec.ts",
    "docs/specs/chart/display.md",
    "docs/specs/formulas.md",
    "docs/work-items/README.md",
    "docs/work-items/milestones/M9.md",
    "docs/verification/tdx-export/tdx_weekly_600519.xls",
    "docs/verification/tdx-export/tdx_monthly_600519.xls",
    "docs/verification/2026-12/M9-DIALECT-01/README.md",
    "docs/verification/2026-12/M9-DIALECT-01/compare-archive.mjs",
    "docs/verification/2026-12/M9-DIALECT-01/result.json",
    "docs/verification/2026-12/M9-FIGURES-01/compare-archived-tdx.cjs",
    "docs/verification/2026-12/M9-FIGURES-01/tdx-historical-columns.json",
    ".gitattributes",
    "docs/verification/2026-12/M9-NATIVE-PARITY-01/**"
  ],
  "docs_impact": {
    "reason": "日线二进制格式、公式量读取和内置图表首窗分别归对应正文。",
    "update": [
      "server/src/tdx/docs/formats.md",
      "docs/specs/formulas.md",
      "docs/specs/chart/display.md"
    ]
  },
  "depends_on": [
    "M9-IDE-COMPARE-01"
  ],
  "verification_refs": [
    "docs/verification/2026-12/M9-IDE-COMPARE-01/output-evidence/native-capture/batch-01-report.md",
    "docs/verification/2026-12/M9-NATIVE-PARITY-01/README.md",
    "docs/verification/2026-12/M9-NATIVE-PARITY-01/capture-next.md"
  ],
  "integration_ref": null,
  "acceptance_ref": null
}
```

按 ① 数据读取 → ② 方言 → ③ 图表执行，每步保留 RED / GREEN 与同一批原表的独立结果。验收比较器与输入清单只读，保留两位打印精度；旧方言、存量快照、已有日周 KDJ、无证据的平价首窗和非默认参数不改。工作区矩阵单独登记，不移动共享活动卡；提交已获用户授权（2026-12-03，一笔），不推送、不发布。

邻接回归发现披露时钟用例仍以双精度小数作新方言期望。该测试亦在 M9-DIALECT-01 允许路径内；只核准更正手数的精确期望，不改日期、截止时点、隐藏规则或运行代码。

范围补记（2026-12-03，ZCode 接手轮；用户不在场，由 root 扩卡并在收尾报告披露，用户已于同日确认）：第二批两份 V7.71 不复权月表（002475 196 行、605180 69 行）与归档 600519 月表共同判定显式月轴 9/3/3 的两处产品差异——平价首段应为空白并在首个有价差柱起算、运算应为单精度分项平滑。公式路线的 KDJ 内核 `web/src/formula-engine/interpreter/functions/kdjReference.ts`（M9-FIGURES-01 引入）是该行为的属主文件，原卡漏列，现补入 allowed_paths。改动只限带显式月轴标记且参数 9/3/3 的分支；日周、其他参数、跨周期重采样柱、未标周期的行情与旧方言不变。

提交范围补记（2026-12-03 晚）：本卡的产品改动、方言与解码测试、浏览器用例、规格与本卡文档入库。`server/test/kdj-indicator.test.ts`（月轴原生口径的服务端用例）引用依赖卡 M9-IDE-COMPARE-01 的对照器 `web/src/nativeExportComparison.ts`，对照器又依赖 M9-DATA-REPORT-01 等卡尚未入库的引擎接口，所以对照器与这份测试本次不入库，留在工作树，等那两张卡入库后再提交；原生月 KDJ 由浏览器用例覆盖。同一文件里其他任务卡的改动不带入。本卡对 `server/test/formula-native-ma.test.ts` 的一处期望更正写在 M9-NATIVE-MA-01 尚未提交的文件里，随那张卡提交。提交版任务卡的 `depends_on` 与一条 `verification_refs` 暂不含尚未入库的 M9-IDE-COMPARE-01（文档门禁在提交树上会报未知 ID 与文件不存在），工作树版本保留，等那张卡入库后补回。详见核验目录 README 的「用户确认与提交范围」。

提交后连带处理补记（2026-12-03 深夜）：本卡的成交量单精度修正使 M9-DIALECT-01 的 `compare-archive.mjs` 两处断言过时（干净检出：d7cf295 退出 0，d85c675 退出 1）。已在工作树里更正那两处并重跑通过；该文件不在本卡允许路径内，不随本卡提交，随哪张卡入库待用户定，已登记的结果件不改写。归档导出件表头脱敏已在隔离工作树试通（只改表头、同步三处读取方、用例 29 项全过），但名字与哈希钉分布在他卡的已跟踪与未入库文件里，范围待用户拍板，候选树的归档件没有动。通达信日线 KDJ 原表本轮未取（通达信不在前台）。详见核验目录 README 的「提交后的连带处理」。

范围补记（2026-12-04；用户当日决定，由 root 扩卡）：用户明确本机私人公式只在本地保存、不随训练器发布，且不改写历史记录。据此把两份归档导出件（`docs/verification/tdx-export/` 下的 600519 周表与月表）表头里的私人指标名换成占位符，只动表头一行、数据行不变；同步四处读取方（`server/test/formula-dialect.test.ts` 的哈希钉与列名、M9-FIGURES-01 的 `compare-archived-tdx.cjs` 与其记录件 `tdx-historical-columns.json`、M9-DIALECT-01 的 `compare-archive.mjs`），并把 M9-DIALECT-01 的 README 一行与 `result.json` 一条说明里的私人公式名改成不点名的说法（结果数值不动）。这七个文件属 M9-DIALECT-01 与 M9-FIGURES-01，原卡未列，现补入 allowed_paths；两个任务卡各自的其余改动不带入。M9-DIALECT-01 复算脚本因本卡成交量单精度修正而过时的两处断言，按用户意见随本笔一并提交。提交前的私人名称自动检查、公式文稿名与零散短句在全仓的清理范围、其他任务卡未入库文件里的私人表头，没有做，待用户定。另在 `.gitattributes` 加一条规则：`docs/verification/tdx-export/*.xls` 按原始字节保存、不查行尾空白（提交前的空白检查是 2026-11-11 才引入的，归档件表头行尾的空格是终端导出格式的一部分，原件不去掉）；该文件原卡未列，一并补入。详见核验目录 README 的「归档导出件脱敏与第二笔提交」。

整理记录（2026-12-04）：用户要求先整理工作树与分支、完成提交。本卡副图日线 KDJ 修复的六个文件单独成一笔；候选树里其余任务卡的未提交改动按「非公式各卡」「公式各卡」分组入库；运行日志（`.out`、`.err`、各卡 `logs/` 目录、`gates.jsonl`）补了忽略规则。这些提交只在本地，没有推送；整版回归、集成与验收按用户意见暂缓。
