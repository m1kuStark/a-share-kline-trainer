# M9-IDE-COMPARE-01 · 通达信屏幕导出逐柱对照

这是本机候选的独立日线对照，不是训练步预览、通达信全方言认证、原生绘图验收或版本发布。操作口径见[公式规格](../../../specs/formulas.md)，前次独立数值基准见[原生收据](../M9-NATIVE-EMA-01/README.md)。原始导出和私人原式不入库。
## 续作 · 原表身份与每条输出的证据

[本轮记录与复跑入口](output-evidence/README.md)：补充可核对的市场与版本、逐列全表结果。以下是续作前的历史收据；不与本轮相加。

## 续作前的候选 · 2026-12-02

**独立复核通过，仍是本地未合入候选。** [单测 105/105](r3-unit.log)（12 个文件）；[真实 Edge 29/29](r3-edge-detail.log)（7 个无私件的对照用例 + 1 个隔离原件用例 + 21 个原设置/直达/工作台用例，1 worker、零重试）；[八行严格绑定](r3-binding.log) open=0、RED=0；[生产构建](r3-build.log) exit 0。[独立审查与全部修正](review.md) · [最终 run、实际前端资产和截图指纹](r3-run.json) · [私式标记检查](r3-private-check.log)。开工时已有 68 条待提交路径；[本卡指纹](source-fingerprints.json)只标明本轮内容，不代表干净提交；本卡未打包、未发布、未做产品整版验收。

## 上一轮复核收据（历史）

与[复核记录](review.md)一起阅读。当时门禁使用[单测](postreview-unit.log)、[生产构建](postreview-build.log)、[八行矩阵](postreview-binding.log)和隔离原件运行；首轮门禁单独保留，不作为最终签字。

复核后生产构建 exit 0，单测 **104/104**（12 个文件，含原件）；不依赖私人文件的 [Edge 设置、直达入口、工作台和对照](postreview-public-detail.log) **27/27**；含本机原件的 [Edge 对照专项](postreview-edge-detail.log) **7/7**、零重试。工作台打开时，后台开训不再要求用户点一次比较：同源 UI 发通知，直接 API 开训也由状态复核捕捉。测试中等待中的文件晚返回不能覆盖撤销。[最终原件报告检查](postreview-private-report-check.log)包含 HTML ZIP、日志及可分享证据；没有匹配的私式行。旧原件报告已移到本机私区。[复核后 run/资产/目录请求计数](postreview-runs.json)。文档门禁仍是既有[状态冲突](postreview-docs-check.log)与[整棵脏树的影响报告](postreview-docs-impact.log)，没有扩大范围把它们变绿。门禁仅对应本卡与相邻模块，不替代整版验收。

## 如何操作

1. **回到没有活动训练的首页**，打开设置的「公式指标」，选中原式或新建草稿。名称要和导出列的前缀相同。选「通达信 A 股 v1」。有参数时，填与终端相同的值；不用先保存。
2. 点「通达信导出对照」，选含行情和本指标列的**同次屏幕导出文本**。在原终端核对六位证券代码、日线、前复权/不复权、起算日、参数、输出小数位及量单位；没有早于表首日的暖机行情时才能勾选确认。四个无名列在本次本机公式A样本已核对为四条 STICKLINE 的条件；别的导出不知道映射就保持「不判断」。
3. 点「开始逐柱对照」。默认读尾窗；**「首个差异」**会跳到全表最早不同的柱，表格显示通达信打印值和未被打印位数截断的草稿值。还可以分别跳到第一格数值/空值差异或第一个条件日期差异。修改草稿或换文件即撤销旧结果。文件选择器只在用户要选**导出文件**时使用，不是安装目录选择器。

## 原生样本与反例

| 同次导出 · 600519 · 日线前复权 · 无参数 · 2 位小数 | 机器实测 |
|---|---|
| 未改的 420 根：2025-03-12 至 2026-12-01 | DIFF、DEA、MACD 三线逐柱同时符合打印精度 **420/420**，半个末位为 0.005；STICKLINE 有触发的日期集合相同，双方均为 **21 天**。不是以往 520 根窗口，也不是训练本日的 120 根尾窗。 |
| 只在内存把 2025-03-13 的 DIFF 打印值从 −0.38 改成 −0.37 | **419/420**；只有一个数值格不同，无空值错位、无条件日期差异。首差跳到第 2 根；草稿原值 **−0.3836669921875**。[真实 Edge 读数和同轴图](native-first.png)。 |
| 另一个 145 根的合成量价表 | 首差也在第 2 根，跳出默认尾窗。[浅色主题、证券行情与逐格读数](printed-first.png)。另有全空掩码、无名列未核对、两边触发天数一样却错日等单测。 |

两个原件的 SHA-256 只在[本机专项测试](../../../../server/test/formula-export-compare.test.ts)里校对，不在产品中识别公式名、源码散列或样本行数。[未修改原表的尾柱](native-match.png)和[单点负控](native-first.png)仅显示行情与读数；图中不含整份文件、私人源码或其它指标页签。早期测试工具在本机 HTML 写入了原式，处理经过见[复核与隐私记录](review.md)，不能说早期原件运行从未留下源码。

## 可复跑

在本卡候选根目录运行，Windows Journey 默认只读 `D:\MySoftWares\TDX` 生成工装行情快照、使用 run 自己的 SQLite。**文件导入对照本身不调用行情查询或 `/api/formulas/evaluate`。** 需要查是否有进行中训练时只读状态，不发送样本。使用本机原件才额外设置环境变量 `M9_COMPARE_WITNESS_DIR` 为两份原文件所在目录；常规回归不要求这个目录。

```powershell
$v = 'docs/verification/2026-12/M9-IDE-COMPARE-01'
node ../../../.zcode/skills/ai-harness/scripts/check-binding.mjs --repo . --matrix "$v/matrix.yaml" --strict --include-untracked
npm run journey -- 'e2e/formula-(export-compare|manager|studio|workbench-entry)\.spec\.ts' --retries=0
$env:M9_COMPARE_WITNESS_DIR = "$env:LOCALAPPDATA\KLineTrainer\FormulaSamples\2026-12-01-M9"
node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts server/test/formula-export-compare.test.ts --reporter=verbose
npm run journey -- e2e/formula-export-compare.spec.ts --retries=0
npm run build
```

## 首次失败与变异抽查

- [首次单测](unit-red.log)缺生产比较器，exit 1；[旧界面的真实 Edge](edge-red-detail.log)在首页公式设置没有对照按钮，exit 1。首次不是实际 0.01 算错的证据；实际行为由原件、单点负控与独立手算夹具核对。
- [首次接线](edge-first-detail.log)为 2 过 1 败：草稿 13.3 和原表 13.31 均能定位，草稿读数字面未显示约定的最少打印位数。现将它显示为 13.30，不舍去 −0.3836669921875 等更精细的数值。不能拿最初有裁切的截图作最终可视证据。
- [空掩码与过大打印数 RED](null-precision-red.log) → [GREEN](null-precision-green.log)；双方均空不累计为有效数值，无力区分声明精度的超大数拒绝比较。[最初绑定](binding-first.log)有两条专项引用不可解析；只把条件注册块的测试声明另起一行，保留“必须给原件目录才运行”的规则。[最终绑定](binding.log)、[Vitest 实名](test-ids.log)。
- 桌面宽度专项首次在[首页启动未就绪](viewport-setup-detail.log)时查找入口，没走到视觉断言。补等真实的「创建训练」标题，不扩大超时。之后[宽度 RED](viewport-size-red-detail.log)：1440 像素桌面上结果实际只有 513 像素宽；只扩展已打开对照的设置对话框。关闭对照后其它设置仍用原布局。
- 两个[内存变异](mutant.config.ts)不更改源码或原件。把打印容差放大十倍，[0.01 杀手用例](mutant-wide.log)错误得到 2 根而非 1 根一致，exit 1；不记录错日时，[等数量错日期用例](mutant-dates.log)错误得到 0 而非 2 天差异，exit 1。
## 首轮工程门禁（独立复核之前，最终结果见文首）

| 收据 | 结果 |
|---|---|
| [公式单测及相邻契约](unit.log) | 12 个文件 **101/101**、exit 0，其中 1 项需要本机原件；[本卡组实名专项](witness.log) 7/7，已经包含在 101 项中，不重复相加。 |
| [不依赖私人文件的 Edge](edge-public-detail.log) | **25/25**，0 重试、exit 0：4 项公开对照用例 + 21 项原公式设置、训练工作台与直达入口。 |
| [含原件的 Edge](edge-final-detail.log) | **5/5**，0 重试、exit 0：4 个公开用例 + 1 个原件专项；该 4 项与上一行重叠。运行包含真实保留的本次录像回放、失去活动状态确认、改稿和另一窗口开训后的拒绝。 |
| [矩阵](matrix.yaml) / [严格绑定](binding.log) | 5/5，open=0、RED=0，exit 0。绑定存在不等于行为，首差、空值、相同总数但错日的负控见上。 |
| [生产构建](build-final.log) | `npm run build` exit 0。仍有 Vite 大于 500 kB 分块提示；没有打包安装程序。 |
| [文档检查](docs-check.log) / [派生状态](docs-status.log) / [状态一致性](docs-status-check.log) | 均 exit 1：存量 `CHART-ANALYSIS-01` 任务卡 review 与共享 closed 冲突。 |
| [文档影响](docs-impact.log) | exit 1：检查器按整棵脏树与 HEAD 比，包含本卡开始前其它任务的大量改动；不扩白名单消红。 |

分支 `task/M9-ACCEPT-HOLD`，基准 `d7cf295990f27df273f2514382bb40a838c9db1c` 加工作树；开卡前已有 68 条待提交路径。[本卡代码与文档改前/改后指纹](source-fingerprints.json) · [每次隔离 run、实际构建资产与目录请求计数](runs.json)。Windows Journey 在本机只读默认 TDX 路径制作截止 2026-09-16 的工装快照；**420 根对照来自用户选的那份导出，不来自工装快照**。对照专项服务日志安装目录选择、公式后端试算请求均为 0；相邻设置用例本来就会走公式后端预览。

没有重跑或宣称整版通过。此前[M9 整版](../M9-DATA-REPORT-01/gates.md) 314 过、17 败、1 跳；[第二份旧录像导入](../M9-IDE-01/README.md)停在「正在处理录像…」，不是本卡回放入口隔离测试，也不能以本次 25/25 宣称已修。未合并、打包、推送、发布或获得用户验收；没有覆盖共享的 `M9-DATA-REPORT-01`、没有解决历史行业或盘中时钟数据。
