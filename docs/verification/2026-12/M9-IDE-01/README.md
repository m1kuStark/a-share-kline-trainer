# M9-IDE-01 · 当前训练步的公式工作台

这一轮把训练页「公式管理」变成可编辑、可诊断的行情工作台。不是移植 QuantDinger，也没有引入 CodeMirror、云端或 Python。用户可以粘贴原式、看同一根柱上的价格 / 量 / 参考 MACD / 草稿，决定是否保存。不能取到的历史行业、盘中时钟仍然不能取到。

源码候选基于 `task/M9-ACCEPT-HOLD` 的 `d7cf295990f27df273f2514382bb40a838c9db1c` 加工作树中已有的 M9 改动；不是这个 SHA 的干净构建。未合并、未打包、未发布。共享活动卡仍是 `M9-DATA-REPORT-01`。用户尚未验收界面；[整版遗留项](../M9-DATA-REPORT-01/gates.md)不因本卡变绿而清零。

[独立复核和三项修正](review.md)另外锁定了存量盲训的公式输出、无快照旧局与参数声明诊断。不能将只隐藏日期标签的第一轮结果当结束状态。

## 复核后：本卡最终结果

| 检查 | 最终行为证据 |
|---|---|
| [真实 Edge A 组（含三原式专项）](r3-a-details.log) | **27/27**，exit 0，0 重试。其中 **9 项**工作台常规行为、**1 项**本机三原式专项；其余覆盖原入口、图元、参数和依赖报告。独立不带私人文件的 [A 组](r2-a.log) **26/26**。 |
| [真实 Edge B 组](r2-b-details.log) | **28/29**，exit 1，0 重试，0 跳过。两组常规 `formula-*.spec.ts` 一共 **54/55**；本机三原式专项 **1/1 另计**，不把两份相同的专项运行重复累加。 |
| [相邻单测](r2-unit.log)、[生产构建](r2-build.log)、[绑定](binding-final.log) | **11 文件 94/94**；构建 exit 0；**6/6**，open=0，RED=0，[具名测试](test-ids-final.log)。 |

唯一常规失败仍是第二份老录像导入到“正在处理录像…”时超时，[最终失败现场](replay-current.md)未走到该份录像的月线公式断言。用户没有验收；未合并、打包、推送或发布，不改变共享活动卡。现行源码与每场实际运行资产的指纹见[复核后收据](receipts.json)，第一轮见[原收据](receipts-first.json)。目录选择请求计数为 0。本卡能给出的是训练栏作者工作台的证据，不是旧接口或全平台盲训的认证。

## 可重复的反例

- 在真实 Edge、真实本地服务的隔离 Journey（每运行一份 SQLite 和只读行情快照）上，对旧界面跑新增四项断言，exit **1**：[启动收据](edge-red.log)、[首次失败](edge-red-details.log)。没有源码定位按钮；试算前画不出本步量价；试算返回中间一根绘图键故意改错而未被拒绝；双隐藏训练中仍有预览证券输入框。不是缺模块或测试夹具失败。
- 主流程首轮跑通后，实图发现深色语法色偏暗；同时补查公开日期为 `null` 的存量盲训。两条[实测先红](edge-red-addendum-details.log)，exit **1**。深色最差文字对比 2.22:1，原因是 scoped CSS 编译后的规则误落在 `body` 而不是源码 token；盲训不报真实日期的规则只检查了随机时间模式。更正后用深浅主题四类 token 的实际计算样式、82 行中文原式末行跳转和双盲/存量盲训锁定。
- 抽取共用 MACD 第一版破坏了既有 KDJ 注册测试：[原三项失败](unit-adjacent.log)，exit **1**。KDJ 的原测试执行真实 `indicators.ts`，只允许依赖 `klinecharts`。未改这个夹具或放松断言；递推保留在注册模块内作为导出函数，工作台在算图时传入该函数。[最终相邻单测](unit-final.log) exit **0**，8 文件 75 项全过。

## 检查的口径

[任务矩阵](matrix.yaml)现有六行；首轮[4 行绑定](binding.log)，复核后[6 行全部绑定](binding-final.log)，open 0、RED 0，[绑定测试实名](test-ids.log)。绑定能解析不代表一定测到了语义：`IDE-AXIS` 用常量前缀＋阶跃价格独立推导 EMA，在第 121 根检查 DIF/DEA/柱体，先切窗再算的首柱 0 会失败；篡改尾窗中间一项绘图键，会在真实浏览器被拒绝。`IDE-PREVIEW` 从原训练图的只读探针取独立逐柱量价，核对同一横列实际 K 线/量柱像素、观察读数和草稿，回到训练图检查保存前后的不同均线缺省值。仅图例和绘图事件沿用既有画法。

## 工作台里的三份原式

[本次实测收据](studio-witness.json) · [本机公式A的共轴实图](studio-zhixing-chart.png)。原件按已有 SHA-256 检查后，用 GB18030 解码，直接填入工作台；没有保存、改写或把私人源码收进仓库。在 `600519` 的历史训练步（截至 2025-01-02），已披露 1,040 根、显示最后 120 根（2024-07-09 至 2025-01-02）：

| 原式 | 语法 | 本步结果 |
|---|---|---|
| 本机公式A | 通过 | 工作台画出 DIFF、DEA、MACD 三线和尾窗 3 个图元。参考 MACD 是另一层。 |
| 本机公式B | 通过 | 首缺 `HYBLOCK`；保留本步行情，无草稿层。 |
| 本机公式C | 通过 | 首缺 `FROMOPEN`；保留本步行情，无草稿层。 |

这是工作台上同一步的观察，不是另一次通达信数值对照。原生同次导出的 420 根/21 个条件日期属于[原生对照卡](../M9-NATIVE-EMA-01/README.md)，不能与这里的尾窗图元合计。现场复跑只需本机给 `M9_STUDIO_WITNESS_DIR` 设置该原件目录，再运行 `npm run journey -- e2e/formula-studio.spec.ts --grep '本机三份未改原式' --retries=0`。收据不含源码；图片只截取图表。

## 界面证据

[桌面深色](studio-dark.png) · [桌面浅色](studio-light.png)（1440×900）· 紧凑窗口（620×800）的[编辑区](studio-compact-editor.png)、[量价和草稿](studio-compact-chart.png) · [缺时钟后保留基础行情](studio-missing-clock.png) · [隐藏时间的观察柱](studio-hidden.png)。均来自真实系统 Edge，不是设计稿。按实图检查桌面两栏、小窗同一内容滚动区、核对读数，以及源文本的深色对比；机器测试不等于人对使用体验的验收。

## 第一轮工程门禁（复核前，不是最终汇总）

| 第一轮候选实跑（各运行独立，均零重试） | 结果 |
|---|---|
| [工作台、训练直达、图元、参数和数据依赖](edge-final-a-details.log) | 23/23，exit 0；其中 6 项为本卡新工作台回归。 |
| [其余公式套件](edge-final-b-details.log) | 28 过、1 败，exit 1；未跳过。两组覆盖所有 `formula-*.spec.ts` 的常规用例，合计 51/52。 |
| [本机三原式专项](edge-witness-details.log) | 1/1，exit 0；独立于常规 52 项。 |
| [单测](unit-final.log) / [生产构建](build.log) / [矩阵](binding.log) | 75/75、exit 0；`npm run build` exit 0（Vite 大块提示仍在）；矩阵 4/4、exit 0。没有打包安装程序。 |

B 组唯一失败是 `DIA-PROVENANCE incomplete random disclosure refuses the month while random stock still plots it`。[现场](replay-import-failure.md)仍在「正在处理录像…」，当次 30 秒测试预算到期，没能打开第二份录像，后面的月线公式断言没有执行。同名症状在[本卡以前](../M9-DATA-REPORT-01/replay-import-triage.md)和本轮两场独立运行都有记录，不据此猜定根因，没有放宽超时或改变原测试。

[首轮收据](receipts-first.json)保留原始 RED、开发中间轮和最终轮；不把局部复跑拼成一次全量绿灯。原候选的整版 314 过、17 败、1 跳过没有在此重跑。[docs:check](docs-check.log)、[docs:status](docs-status.log)、[docs:status --check](docs-status-check.log)均 exit 1，旧卡 `CHART-ANALYSIS-01` 状态冲突仍在。[docs:impact](docs-impact.log) exit 1：从共享 HEAD 看整个未提交工作树会报既有其它卡的白名单外路径；没有覆盖老工作、扩白名单或伪造一次通过。已更新本卡要求的公式规格和前端说明，只索引本卡，不接管共享 `active_task`。

## 复跑

在候选工作树根目录执行。Windows Journey 的默认只读源是 `D:\MySoftWares\TDX`；不用启动通达信或点选目录，不使用个人 SQLite。 最终两组回归及三份原式专项的[服务端日志计数](journey-directory.json)中，目录选择请求均为 0。

```powershell
node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts server/test/formula-studio.test.ts server/test/frontend-contract.test.ts server/test/kdj-indicator.test.ts server/test/formula-figures.test.ts server/test/formula-context-api.test.ts server/test/formula-library-api.test.ts server/test/formula-parameters-product.test.ts server/test/formulas/formula-data.test.ts server/test/formula-preview-race.test.ts server/test/formula-capabilities.test.ts server/test/formula-native-ema.test.ts
npm run journey -- 'e2e/formula-(studio|figures|capabilities|parameters|workbench-entry)\.spec\.ts' --retries=0
npm run journey -- 'e2e/formula-(dialect|chart|manager|language|enable|resume)\.spec\.ts' --retries=0
npm run build
node ../../../.zcode/skills/ai-harness/scripts/check-binding.mjs --repo . --matrix docs/verification/2026-12/M9-IDE-01/matrix.yaml --strict --include-untracked
```
