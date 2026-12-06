# M9-STUDIO-PRIVACY-01 · 公式工作台私式不进报告

复核工作树 `task/M9-ACCEPT-HOLD`，基线 `d7cf2959`；开工已有 554 条脏路径。只改工作台原件测试与公式接口的操作日志，不改指标计算、通达信输入或个人训练库。本任务不生成安装包，也不代表整版验收。

## 两个不同的出口

旧版试算即使成功，Playwright 报告也能看见 `fill` 参数；开启跟踪时还会记录页面/网络，失败时错误附件可以包含源码。服务端另有一处：`onResponse` 把 `body.source` 送进通用参数预览；截短不等于脱敏。旧原件命中的报告已在上轮[本机隔离](../M9-IDE-COMPARE-01/output-evidence/private-receipts.json)，本轮没有用原件重跑旧实现。

本轮用不同的公开随机标记验证这两个出口：[旧成功](edge-red-success.json)虽通过试算，却在 4 个文件命中；[旧失败](edge-red-failure.json)有 8 个文件命中。路径含 HTML 内嵌 ZIP、trace 和操作日志；失败时还含 JSON、错误 DOM 等。服务层[先红](unit-red.txt)的原因是日志仍含标记，未把正文写入该单测输出。

公式请求现在只记方法、模板路由、状态和耗时。不构造请求体或查询的“脱敏预览”，不影响保存和试算，其他业务继续按原政策记诊断参数。原件在无测试报告器的独立 Edge 中输入，报告测试没有该页面或网络夹具；独立进程只传一个成功标识或固定检查点。保留实名原件的指纹校验、真实请求、结果/缺项、只截预览的图及不含源码的收据；不是禁用整个报告或跳过测试。

## 复跑

在候选仓根用 PowerShell；每个收据取新名字。`synthetic` 和 `failure` 不读取原件，脚本生成每次独立的 256 位公开标记。`failure` 只有在真实浏览器故意失败、报告含约定检查点且脱敏检查通过时，**外层门禁**才返回 0；浏览器的退出码仍为 1。

```powershell
$v='docs/verification/2026-12/M9-STUDIO-PRIVACY-01'
$env:TDX_ROOT='D:\MySoftWares\TDX'
py -3 -B "$v/test-audit.py"
py -3 -B "$v/audit-run.py" synthetic new-success.json
py -3 -B "$v/audit-run.py" failure new-failure.json
$env:M9_STUDIO_WITNESS_DIR="$env:LOCALAPPDATA\KLineTrainer\FormulaSamples\2026-12-01-M9"
py -3 -B "$v/audit-run.py" original new-original.json
py -3 -B "$v/audit-run.py" group new-group.json
```

使用与 `npm run journey` 相同的仓库运行器，为每次运行建自己的服务器、端口、SQLite 和行情快照。不能把本机原件、整个 `.runs` 目录或旧的含源码日志拿去分享。字符串扫描不证明任意短片段都不可恢复，也不做图片 OCR；原件的预览裁图另由人查看。

本机公式A MACD 工作台预览（只含行情与指标）：该截图因含私有公式信息已删除，原始证据保留在本机收据。

图上计算 1,040 根，显示 120 根；端点三条草稿线为 `0.879 / 3.133 / -4.509`。这是此次训练工作台的可见读数，不是一次新的通达信数值证明。[三份收据](studio-witness.json)对本机公式B报告 `HYBLOCK`，对本机公式C报告 `FROMOPEN`。不编造缺失的历史行业或盘中时钟。

## 审查增加的反例

| 情形 | 修前 | 修后 |
| --- | --- | --- |
| 无具体业务模板（含静态回退） | [临时服务日志](unit-review-wildcard-red.txt)留下公开标记 | [同组 12/12](unit-review-service.txt)，未知请求只留通用路由元信息，相邻已注册接口仍保留普通查询。 |
| 公开试算后关闭该测试页面 | [旧判断](edge-review-red-closed.json)把关闭报成预期超时 | [关闭页复核](reviewed-closed.json)：浏览器测试退出 1，报告只标 `page-closed`。健康页面上[真实预期超时](reviewed-failure.json)才标 `failure-control`。 |
| 面板和数据还在，只隐藏一个显示读数 | [旧判断](edge-review-red-hidden.json)仍通过 | [隐藏行复核](reviewed-hidden.json)：浏览器测试退出 1，只标 `hidden-line`。正常原件要求每个实际读数元素、缺项提示及其具体名称都可见。 |

上述三个故障收据的外层门禁为 0，含义是**预期的故障得到正确区分，且没有正文进入产物**。它们不计入联合套件的通过数。额外两个故障可用 `audit-run.py closed <新收据.json>` 与 `hidden <新收据.json>` 复跑。目录选择请求由真实服务器请求记录计数，不以“没见到窗口”代替。

## 测试与证据的边界

- [相关单测](unit-reviewed.txt)：按[文件清单](unit-files.json)一次执行，56 个文件、975/975，含本机旧原件；不是仓库全量单测。命令：`node ./node_modules/vitest/vitest.mjs run --config server/vitest.config.ts` 后跟清单中的全部路径。
- [本轮行为矩阵](binding-reviewed.txt)四行均能解析到实名测试，无未闭合行；相邻的[工作台](binding-studio-reviewed.txt) 6 行和[操作日志](binding-oplog-reviewed.txt) 8 行仍通过。操作日志的既有桌面条目为组名级绑定，不能因此认定全部交互已验收。
- [公开成功](reviewed-success.json)、[受控失败](reviewed-failure.json)、[授权原件](reviewed-original.json)分别在系统 Edge 加上 `--trace on`；确认 trace 是真 ZIP、失败附件真的在磁盘上。独立 worker 不生成全页截图或 trace，父测试仍生成正常的 HTML/JSON/trace/失败上下文。
- [扫描器自测](audit-controls-reviewed.txt)覆盖嵌套 ZIP、HTML 实体和 JSON 转义、轮转日志，以及“附件名存在但文件没有”的反例。原件交叉跑既有三原式扫描器及不限扩展名的扫描。包含整条长文本、UTF-16 编码及报告编码形式的命中只返回文件名。
- [机器环境和命令退出码](reviewed-local-gates.json)：Web 项目的类型检查与隔离生产构建为 0。额外对浏览器测试文件做独立 strict 检查仍为 2：[诊断](strict-after-review.txt)与[单独对既有运行器的基线](typecheck-runtime-baseline.txt)相同，只在 `scripts/runtime/run.ts:184`，没有本任务文件报错。不把它报告为全仓绿。
- [开工证据](opening.json)与[本轮服务端增量](producer-delta.json)：生产者没有新增个股代码、样本日期、哈希、缺项名称或某条公式特判。固定的原件哈希只用于测试中辨认输入，不参与计算或处理日志。

后续仍须独立原终端数据：V7.71 的 `FINANCE(3)`、实际 N=3 日均线、裸量舍入和月 KDJ。按[取样要求](../M9-IDE-COMPARE-01/output-evidence/README.md)保留终端版本、证券与市场、周期、复权、单位、打印位数、实际参数和计算首日；无原件不调整算法去配样本。本轮[只读检查](sampling-boundary.json)未发现新导出。

## 终验 · 2026-12-02

[审查后的六套件联合运行](reviewed-group.json)一次通过 **50/50**，零重试、零跳过、零 flaky。图表 11、方言 5、导出对照 14、公式库 4、工作台 15、操作日志 1。三份工作台原件和导出对照的原件用例均启用。联合运行的 1,680 条服务器请求中，目录选择接口调用为 **0**；309 条公式 API 操作记录均无请求数据字段。扫描该运行 59 个报告/日志文件（含 HTML 内嵌 ZIP），公开长标记及三原式长片段均为 **0 命中**。专项成功、三种故障和三原件的运行不拼入这 50 项。

[独立只读审查](review.md)三项意见已关闭。[同候选核验](evidence-final.json)把六次独立运行的源码指纹、审计脚本和实际编译的服务日志模块与隔离生产构建对齐。[本轮范围](scope-final.json)开工的 554 条脏路径中，552 条位于任务范围外且字节未变；4 份私人输入与开工指纹一致。没有修改交易、报价或指标引擎算法。

[全仓文档检查](docs-check.txt)和[状态核对](docs-status-check.txt)仍因 `CHART-ANALYSIS-01` 的任务卡为 `review`、共享状态为 `closed` 而失败；[整分支影响检查](docs-impact.txt)还会计入开工前的既有改动。这与本轮局部严格绑定及逐字节范围是不同检查。共享活动卡保持 `M9-DATA-REPORT-01`、rev 341；没有改别的任务卡或手改生成区。本轮未合并、推送、打包或发布，也没有请求用户给整版签字。
