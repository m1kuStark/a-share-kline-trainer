# M9 两项任务的工程门禁

基线与候选 HEAD 同为 `d7cf295990f27df273f2514382bb40a838c9db1c`，有未提交改动；不能用这个 HEAD 替代候选内容指纹。`main@9215b88` 的 v1.3.9 不含可执行公式系统。用户未授权合并、打包、推送或发布。

- **测试先红。** [审查反例](review-red.log)中六个测试失败，覆盖名称占位、草稿身份、路由、日期/编号归因、真实挂起的 Vue 请求和 EMA 固定表达式等。比较器的真实负控见[改前](../M9-NATIVE-EMA-01/mutation-before.log)和[改后](../M9-NATIVE-EMA-01/mutation-after.log)。[路由反例](route-contract-red.log)另锁住内置拒绝不能被同名辅助式的周线保护抢走、插件的负所有权声明不是“必回退”。[名称反例](name-display-red.log)和[旧 GET 契约回归](context-check.log)证明必须保留代码显示标签，同时在计算边界排除它。
- **专项。** [基础专项](review-green.log)13/13，[含旧 GET、语言与方言的回归](context-green.log)52/52。新矩阵严格绑定：[EMA 5/5](../M9-NATIVE-EMA-01/binding-reviewed.log)、[数据报告 9/9](binding-reviewed.log)，均 `--strict --include-untracked`，open=0、RED=0；名字解析和语义断言分别报告。Vue 竞态测试通过实际组件 setup、API 与共享库发布，延迟的响应体和拒绝两种情况均不能更新界面状态；Edge 实跑覆盖实际呈现。
- **真实样本。** [原生逐柱](../M9-NATIVE-EMA-01/after.json)按原表打印精度通过；[三份原式](samples-review.json)使用另一份固定归档，只披露字段、状态和计数，不入库私人源码。
- **不拼接结果。** [第一次全仓](unit-first.log)2840 项中 2839 过、目录清理 `EBUSY`；[审查期间重跑](unit-review.log)有两项名称相关失败，均未执行后面的桌面门禁。两份失败日志保留，不能与后续结果拼成绿灯。首轮浏览器在路由和名称修正前构建，不作为最终候选成绩。

## 复跑入口

从该候选工作树执行。原式与原生表只读；M2、浏览器用隔离数据库、临时浏览器上下文和冻结行情副本。`journey:parallel` 每片一个 worker，零重试。数值门禁的负控故意以 1 退出。

```powershell
$q = 'docs/verification/2026-12/M9-DATA-REPORT-01'
$sample = "$env:LOCALAPPDATA\KLineTrainer\FormulaSamples\2026-12-01-M9"
node --import tsx "$q/samples.mjs" $sample
node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts server/test/formula-capabilities.test.ts server/test/formula-native-ema.test.ts server/test/formula-preview-race.test.ts server/test/formula-context-api.test.ts server/test/formula-language.test.ts server/test/formula-dialect.test.ts
npm run build
npm test
$env:TRAINER_VERIFY_DIR = (Resolve-Path $q).Path
node --import tsx scripts/verify-m2.ts
npm run journey -- e2e/formula-capabilities.spec.ts --retries=0
```

## 第二轮只读复核后的修正

原有单柱、默认提供器与 `MAX` 绿灯没有覆盖五个不同输入。保留[五项先红](recheck-red.log)，[六文件 57/57 后绿](recheck-green.log)，包括原存量 GET 显示契约、方言、语言和 Vue 竞态。`FINANCE(C)` 的 `[3,41]`、反序和扩窗不再改变首柱：一律作为动态编号拒绝；`FROMOPEN(1)` 是错参；能回退的裸 `DIF` / `DEA` / `MACD` 必须展开辅助式且不能绕过周轴保护；没有 `callLine` 的插件不能给默认参数调用设签名；固定 `IF` 可作 EMA 周期，但死分支里的价格并不变成常量。

第二轮候选的 18 个专项单测名见[实名清单](test-ids-rc.log)。两卡 [EMA 5 行](../M9-NATIVE-EMA-01/binding-rc.log)、[报告 9 行](binding-rc.log)严格绑定通过。另查工作区已有 13 张公式表：[12 张通过](related-bindings.json)，旧 `formula-resume` 仍有两个需用户裁决的隐藏日期分组项，未改其语义或状态。

[第二轮具名对照](../M9-NATIVE-EMA-01/rc-positive.log)退出 0，[同一对照的负控](../M9-NATIVE-EMA-01/rc-negative.log)为第二柱 DIFF 偏移而退出 1；[三原式](samples-rc.json)、[生产构建](build-rc.log)及[隔离 M2](m2-rc.log)均退出 0。第二轮[定向 Edge](edge-rc.json) 1 过，无重试、失败或跳过；[浅色](dep-light-rc.png)和[小窗深色](dep-dark-compact-rc.png)是同一次截图。

## 固定实参中不执行的引用

只读复核再次给出三定义的周轴反例：已有一根周柱，legacy 根式 `WRAP.V#DAY`，辅助 `WRAP` 以 `FINANCE(HLP.X())` 取编号，TDX 辅助 `HLP` 含 `FROMOPEN`。添加 `HLP` 的旧结果错误地把固定编号错误换成了周轴错误。[先红](bind-scope-red.log)后改为分别跟踪语法提及与可展开引用；两种库、日周两轴、预览挂图均拒绝非法编号而不访问 `HLP`。先单独赋值再调用 `FINANCE` 的对照仍能遇到 `FROMOPEN`。[最后专项](bind-scope-green.log)为六文件 58/58，均为同一候选树；[19 个核心单测名](test-ids-r3.log)。

## 文档、范围和工作流（不作为发布批准）

- 精确项目身份：[两卡最终只读复核](review.md)、[EMA 任务状态](../M9-NATIVE-EMA-01/state-review.json)、[DATA 任务状态](state-review.json)。验收和合入引用都为空；未提交、推送、打包或发布。
- `docs:check`、`docs:status`、`docs:status -- --check` 均退出 1：[命令与错误](docs-gates.json)。唯一状态冲突来自旧卡 `CHART-ANALYSIS-01`（卡为 `review`、共享状态为 `closed`），本轮未动旧卡，也没有手写派生 `docs/status.md`。请从 M9 阶段卡和两张新卡接续。最初两个日志的命令形状不对，重跑后的退出原因才是该冲突。
- 相对 `d7cf295` 的两次单卡 `docs:impact` 也都退出 1：工具把旧候选和另一张卡的未提交文件一起拿来比一个白名单。没有扩白名单来消除红灯。[补充路径归属](scope-audit.json)单独列出当前改动所属的 M9 任务；上一切片的 15 个已指纹产品文件中有 4 个内容变化，均在本次两卡范围内。这不是单卡官方门禁通过，也不是对所有未提交内容的历史重建。
- 两份核心场景复跑收据：[同表 420 根](../M9-NATIVE-EMA-01/r3-positive.log) / [不可放宽的失配](../M9-NATIVE-EMA-01/r3-negative.log) / [520 根三原式](samples-r3.json)。最后[生产构建](build-r3.log)与 [M2 24/24](m2-r3.log)均退出 0；最后[聚焦 Edge](edge-r3.json) 1/1，深浅两种截图人工看过，未代表用户验收。

## 最终结论（R3，2026-12-01）

**两张任务卡可以进入工程 review，不能据此提整版验收或发布。** [最终候选指纹](candidate-receipt.json)覆盖 254 个产品源码与构建输入，以及两卡相关源码/测试/收据；产品 SHA-256 `0c87b67043712ed05e4bdee1d2a2fd2b6877cdd5fee6078e3b0e9561860a20e6`，与启动门禁后的检查一致。基线 HEAD 没有变，没有安装包指纹。

| R3 同一候选 | 本次实际结果 |
|---|---|
| [全仓单测](unit-r3.log) | `npm test` exit 0：服务端 2,852/2,852、桌面端 371/371 |
| [生产构建](build-r3.log) / [隔离 M2](m2-r3.log) | 均 exit 0；M2 24/24。Vite 的大块提示保留 |
| 两卡 [EMA](../M9-NATIVE-EMA-01/binding-r3.log) / [报告](binding-r3.log) 严格绑定 | 5/5 与 9/9，open=0、RED=0；不是用户验收 |
| [定向真实 Edge](edge-r3.json) | 1/1，零重试；报告的默认/辅助字段和两主题截图已查 |
| [全量 Edge](journey-r3.json) | 三个隔离分片，各 1 worker，零重试，exit 1。332 项中 **314 过、17 败、1 跳过**；其中以 `formula` 开头的套件 **46/46** |

[四次全量记录逐次分列](journey-comparison.json)，由每片报告逐测试 ID 去重并回查 Playwright 汇总。最终的 17 项失败中 14 项在前一张语言卡的全量也失败；另 3 项是录像存储恢复后重试、盲训录像寻回开盘事实、浮动工具栏调尺寸。同名复现不等于已经证明原因。唯一跳过为缺旧版实包的 v1.2.7 迁移。

**仍需分诊的一次公式入口失败。** R3 全量的 46 个公式套件用例全部通过，但同一源码的另一场独立诊断里，旧录像导入在显示“正在处理录像…”时未打开回放，月线公式断言还没执行。[独立复现与失败现场](replay-import-triage.md)。两次结果都保留，不能用全量的那一次绿灯撤销这条失败。

下一步：产品兼容继续查有生效/披露日期的[历史行业成员来源](next-industry.md)；发布准备另开范围分诊全量与录像入口红灯，不扩这两卡白名单或放宽测试。未经用户验收的候选不合入、不打包、不上传。
