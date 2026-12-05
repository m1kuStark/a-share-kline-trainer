# FINANCE(3)：通达信品种编号与旧公式分开

2026-12-02，`task/M9-ACCEPT-HOLD` 的本地候选。本卡改的是四类 A 股的编号与身份来源，不是行情本身。未改旧方言枚举，[生产增量核对](source-literal-audit.json)未发现取证样本的证券或日期常量；未与目标终端 V7.71 导出作逐行核对。

| 公开身份 | 原候选 TDX 方言 | 修复后 | `FINANCE(3)=3` |
|---|---:|---:|---|
| 主板 `sh600036` | 1 | 1 | 假 |
| 北证 `bj920002` | 4 | 2 | 假 |
| 创业板 `sz300750` | 2 | 3 | 真 |
| 科创板 `sh688981` | 3 | 4 | 假 |

[未改动的原探针](../M9-NATIVE-MA-01/audit-20261202/board-oracle.mjs)在修改前 [exit 1](board-red.json)，修改后 [exit 0](board-final.json)。探针用四个无市场歧义的代码，真值来自[通达信函数表](https://help.tdx.com.cn/gspt/docs/markdown/redword/functionlist.html)，不是从实现反推。交易所号段来源见[出处及原件指纹](public-sources.json)。不是完整 `FINANCE(3)` 产品目录：指数、基金、存托凭证以及旧北证与新三板共用号段等，在新方言报缺，不拿主板或零填空。旧方言及未注明方言按原规则；跨公式引用按被引用定义自己的方言。

## 从文件到页面

- [隔离生产构建读取真实日线](local-days-final.json)：六份本机 `.day`，七种请求（含故意去掉市场的 `000001`）。每次比对末 10 根日期与原始收盘价，再比品种和四个等值条件；所有文件最后一根都是 **2026-11-30**。`sz000001` 为 1，`sh000001` 和歧义裸码报缺。真实 `.day` 证明行情输入和市场路径，不包含原生终端计算的品种编号。
- 工作台通过真实 HTTP 试算，训练挂图在浏览器求值。协创数据 `300857` 的 2025-01-02 日线上，两处的「品种」「创业」分别是 **3、1**；只在故障注入阶段把挂图返回的市场改成 `sh`，随即报错并移除两条线，未改行情或工作台。真实鼠标检查了深浅主题。[浅色工作台原图](finance-type-studio-light-final.png) 同轴显示 K 线、成交量、MACD 和两条草稿线；[深色训练挂图](finance-type-chart-dark-final.png) 中左下既有画线面板遮住部分图例，右侧两条水平线仍可读。截图不是用户验收。
- 披露控制不变：公开训练可传市场，不借机开放历史行业。盲训和录像不能获取证券身份。独立行情对裸码仍走原文件路由；这个路由不构成有歧义证券的市场证据。

## 本轮机器门禁

以下都是本轮实跑，不与历史成绩拼接。浏览器由 `npm run journey` 创建独立数据库、端口、浏览器上下文及行情快照，父数据源 `D:\MySoftWares\TDX` 只读。没有运行或操作通达信客户端。

| 命令/检查 | 结果 | 收据 |
|---|---|---|
| 原公式探针；专项 Vitest；Edge 单用例，均先 RED | `1`、`1`、`1`；修前 Edge 实际 2，预期 3；专项 5 败 1 过，旧方言保持绿 | [单位 RED](unit-red-confirmed.txt)、[浏览器 RED](browser-red-details.txt) |
| `vitest run --config server/vitest.config.ts` 按[文件清单](unit-selection-final.json)，启用本地原件 | `0`；54 个文件、960/960 | [完整运行日志](related-unit-final.txt) |
| `npm run journey -- e2e/formula-studio.spec.ts e2e/formula-chart.spec.ts e2e/formula-dialect.spec.ts --retries=0` | `0`；30/30，涵盖正常、错代码/市场、混合方言来源和回放路径，不是全量 Journey | [逐项结果](browser-final-details.txt)、[运行身份](journey-final.txt) |
| `npm run typecheck:web`；隔离 `createRun('verify')` + `buildRun('production')` | 均 `0`；编译后端、引擎 bundle、生产前端，不是安装包 | [构建清单位置](production-build-final.txt) |
| 本卡 `check-binding --strict --include-untracked` | `0`；10 covered、0 open、0 RED。五张相关既有矩阵也各自 `0` | [本卡矩阵](matrix.yaml)、[绑定结果](binding-task-final.txt) |
| 原始脏树增量核验 | `0`；[范围收据](scope-check.json)；原探针、依赖与只读输入未改，450 个范围外既有脏文件全部保留 | [开工冻结](baseline.json)、[本卡代码/测试/规格差异](scoped.diff) |

复核断言不是只看测试名：环境若改回旧编号，北证、创业板、科创板的真值和条件断言会失败，修前浏览器和原探针均留了反例。若误用根公式方言判断辅助式，`uses the callee dialect for both its value and dependency item` 会把两个方向区分出来；若丢掉已披露的市场，`sz000001` 的训练正例或错误市场挂图反例会失败。这里没有声称做过全项目变异测试。

工装错误未覆写：第一次辅助式用带引号但不带 `#DAY` 的串，实际上读成字符串，见 [首轮单位日志](unit-red.txt)；改成真正的辅助引用后，RED 直接显示错误数字。第一次真实文件探针用 `limit=4`，被现有 HTTP 合约拒绝；改为合法的 10 根并核对全部 10 根，未动产品接口。最初的矩阵生成未成功，随后 7 行 `planned` 的严格检查 exit 3，两种失败均留档。

## 独立审查发现与第二轮修正

[初审](review-round1.md)给出两项必须修复和一项静态说明问题。未改公式样本或放宽断言：

- 挂图之前会接受**同市场的另一只股票**。现在同时核对当前训练公开的证券代码和市场；不符时，依赖身份的公式报缺，真实 K 线和单独的收盘价公式保持不变。未向页面曝光错误响应里的证券代码。
- 同一草稿引用新旧两个 `FINANCE(3)` 辅助式，相同可用状态不能覆盖彼此的依据。现在工作台仍显示一个依赖项，但同时列出两个来源与说明；交换声明顺序、重复引用均不改变该项。创业板条件仍可区分旧值 2 与新值 3。旧方言报缺时不再把实际代码写入静态原因。
- 两个新单位用例都先失败；[红灯](review-unit-red.txt)与[绿灯](review-unit-green.txt)保留。两条真实 UI 路径[先失败](review-browser-red-details.txt)、[再通过](review-browser-green-details.txt)。**定向 2/2 不加到整组上**；全组另起隔离运行。首轮 958/958 与 28/28 的记录仅作回溯，不能替代修后门禁。

[第二轮独立复核](review-final.md)已关闭三条发现，局部裁决为可合入；没有执行合并。修后 30 项 Edge 是在同一产品候选上的独立整组复跑，不是 28 + 2 拼接。

## 为何不是整批验收

开工时 HEAD `d7cf295990f27df273f2514382bb40a838c9db1c`，80 个 Git 状态项展开为 462 个文件。[开工清单](baseline.json)指向工作树外的原始字节备份（包括原暂存/未暂存补丁），不拿 HEAD 代替候选身份。生产输入、回归选择与[候选代码/构建指纹](candidate-identity.json)均另列。共享活动卡仍是 `M9-DATA-REPORT-01`，rev 341。

- [docs:check](docs-check-final.txt)、[docs:status](docs-status-final.txt)、[docs:status --check](docs-status-check-final.txt) 退出 1：候选树 `CHART-ANALYSIS-01=review`，共享台账为 `closed`。本机 `v1.3.9` 指向 `9215b88...`，`git merge-base --is-ancestor 7e36136a... v1.3.9` 退出 0；主检出有**未提交**的已对账卡，而主分支提交里的旧卡仍是 `review`，无验收记录。[对账事实](old-card-reconciliation.json)已留档。本卡未抄过来、未自行关旧卡；生成器拒绝后没有手改摘要。
- [docs:impact](docs-impact-final.txt) 退出 1。检查器对整树相对 HEAD 扫描，450 个范围外路径均在开工冻结清单中；[逐字节增量检查](scope-check.json)证实本轮未改这些文件。这不是把仓库门禁转为通过的豁免。未合并、推送、打标签、打包或发布。
- 已备好 [M9FNCHECK 单行取样件与说明](capture/M9FNCHECK说明.md)。本地已检查无 BOM、无换行、五列与四类逻辑；没有启动终端或声称已原生验证。下一份原生样本应记客户端版本、证券/市场、窗口起算日、实际参数和复权；先核对 `FINANCE(3)` 与 `=3`，再走清单 P1 的显式 `N=3`、裸量舍入和独立月 KDJ。缺少外部证据就标待证，不用 IDE 展示或本地算式代替。

## 复跑入口

在候选仓库根执行（`$v` 为本目录），四类探针与范围核验不需要 GUI。真实行情核对使用 `production-build-final.txt` 里的本轮 manifest，或在另一隔离目录重新构建产品。

```powershell
$env:TDX_ROOT = 'D:\MySoftWares\TDX'
$v = 'docs/verification/2026-12/M9-FINANCE-TYPE-01'
node --import tsx docs/verification/2026-12/M9-NATIVE-MA-01/audit-20261202/board-oracle.mjs
node "$v/local-days.mjs" <隔离生产构建的manifest.json> $env:TDX_ROOT
py -3 "$v/scope-check.py"
node ../../../.zcode/skills/ai-harness/scripts/check-binding.mjs --repo . --matrix "$v/matrix.yaml" --strict --include-untracked
```
