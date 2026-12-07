# 复跑方法与门禁记录

原件目录在本机，不进仓库。以下从候选仓根运行；不调用通达信 UI，没有安装路径选择器。`TDX_ROOT` 仅用于隔离 Edge 造工装，420 根来自原表。

```powershell
$v = 'docs/verification/2026-12/M9-NATIVE-MA-01'
$d = "$env:LOCALAPPDATA\KLineTrainer\FormulaSamples\2026-12-01-M9"
node --import tsx "$v/native.mjs" $d       # 0，三条独立原生列
node --import tsx "$v/native.mjs" $d cent  # 1，内存候选第 10 根 MA2 +0.01
node --import tsx "$v/native.mjs" $d mask  # 1，内存候选第 1 根私列AH 把空值换成 0
py "$v/report.py" "$d/600519-private-daily.txt" "$v/reviewed-after.json" "$v/native-ma.png"  # Windows / Pillow；本机原件按内容哈希定位，仓库不记录其真实文件名
$env:M9_NATIVE_MA_DIR = $d; $env:M9_COMPARE_WITNESS_DIR = $d
node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts server/test/formula-native-ma.test.ts server/test/formula-dialect.test.ts
node ../../../.zcode/skills/ai-harness/scripts/check-binding.mjs --repo . --matrix "$v/matrix.yaml" --include-untracked --strict
$env:TDX_ROOT = 'D:\MySoftWares\TDX'
npm run journey -- 'e2e/formula-(export-compare|studio|manager|workbench-entry)\.spec\.ts' --retries=0
```

[四项逻辑 RED](unit-red.log)，[真实 Edge RED](edge-red-detail.log)：`3/4`，第 4 根均量工装旧值 `100000.02666666667` 对原期望 `100000.02`；这是公开手算工装。原件负控：[一分钱差异](reviewed-cent.json)和[空值被写为 0](reviewed-mask.json)分别只错一格。相邻测试首次发现单根 `MA(VOL,1)` 不应把 `2.15` 改成 `2.1500000953674316`：[当时宽组红灯](neighbor-first-red.log)、[本卡初版测试存档](first-oracle.txt)、[确认失败](identity-red.log)、[修回恒等 21/21](identity-green.log)。没有改老测试或降低精度判定；对多根输入单精度另用不可整表示的 `2^24+1` 加反号锁定。

## 独立检查新旧方言，保留真实失败

- 首次用工作台宽组测试 TDX 精度修正：[29/30](edge-final-detail.log)，唯一失败是旧工作台用双精度无误差地估算三根收盘均线。另有老单根恒等断言先前已拦下过 `2.15` 被改为 `2.1500000953674316`。这两个问题不同：单根修产品，多根修已有终端实证推翻的测试期望，不能全局将误差阈值调宽。
- 接续 [IDE 卡的范围](ide-neighbor-manifest.log) 后才动对应测试；[改前原用例及完整文件散列](studio-before.txt)。保留所有原有预览、坏草稿、保存才生效、鼠标及主题断言，四处多根 TDX 精度判断由 7 位近似收紧为精确等值；旧方言单独走真实挂图、预览、保存，保留原双精度断言。TDX 短窗期望使用独立寄存器，并校验从只读日线结构与 Python `struct` 得出的[四根固定行情及三组真值](studio-oracle.json)，不是从训练图倒算。真实 420 根原表也能区分“只改累计不舍入商”：仍有 6 格价均线和 31 格均量打印不同。调整后[同次 31/31](current-edge-detail.log)是**短轴复核修正前**的工程收据。
- 独立审查提到 `COUNT` 暖机比已披露数据长：1、2、3 根输入时，`MA(COUNT(C>0,5),2)` 本应留空，却会把多出的临时数组槽位误判成非法周期。[实跑复现](review-repro.log) → [新增回归退出 1](review-axis-full-red.log) → [收紧真实行情轴，6/6](review-axis-green.log)。既未改 COUNT 来迁就 MA，也不从轴外取值。[复核意见和处理](review.md)。
- 复杂度：为复现逐项舍入不能替换成滚动双精度和。多根 MA 的工作量是各有效窗口长度之和，动态增长窗口最坏为二次；这轮记录了单式、至多 6,500 根的[合成实测](window-cost.json)，不是多式叠加或 UI 帧率保证。
- [源码单行版自检](capture-check.json)核对 UTF-8 无 BOM、无换行注释、与多行 AST 相同；N=3/5 的公开六柱样本分别从第 3/4、5/6 根给出价均线/昨均量。它不替代另一份原生参数面板和导出。

## 最终候选，不拼接阶段结果

| 检查 | 最终收据 |
|---|---|
| 跨层公式回归 | [53 个文件 952/952](reviewed-formula-suite.log)，退出 0；同次运行包含引擎 vendor、API/预览/挂图、比较器、原件及相邻 KDJ。不是整仓 npm test。 |
| 真实 Edge | [31/31](reviewed-edge-detail.log)，同次、1 worker、无重试。隔离 run 与 SQLite，[构建资产和报告指纹](reviewed-run.json)；1037 条请求中 `/api/setup/select-directory` 为 0。这里没有新打开通达信。 |
| 原件与负控 | [三列逐格核对退出 0](reviewed-after.json)；[一格相差 0.01，退出 1](reviewed-cent.json) / [一个空格变零退出 1](reviewed-mask.json)，原件不变。上一份 MACD 未改原表用例也在最终单测和真实 Edge 中运行。 |
| 矩阵/构建 | [6 covered、open=0、RED=0](binding-reviewed.log)；[源码构建](reviewed-build.log)退出 0，[只读复核](review.md)无遗留阻断。 |
| 文档/状态 | [文档门禁的实际退出码和错误](docs-gates.json)：check/status/status-check 因既有 CHART-ANALYSIS-01 `review`/`closed` 冲突退出 1；impact 对整棵脏树报越出本卡路径，退出 1。[本卡自查范围](scope-identity.json)不替代整棵树通过。未改生成的 `docs/status.md`、未抢共享 rev 341 的 `M9-DATA-REPORT-01`。 |

任务留在本地候选；未合并、打包、推送或发布，没有整版验收。`.log` 在本仓默认被忽略，关键输入散列、逐列统计、运行身份与文件指纹同时留 JSON；以后组装候选应按卡带证据，不提交整棵脏树。
