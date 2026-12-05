# 本机导出对照：证券身份和逐列证据

这轮续做 `M9-IDE-COMPARE-01`，不改公式引擎或行情。约定取样目录只有 12 月 1 日的一批原件；本轮没有新终端导出。行情目录 `D:\MySoftWares\TDX` 只读，未启动客户端、未使用个人训练库。测试工装、既有原件重放和未来独立取样是三种不同来源。

## 现在如何判断一条线

在没有活动训练的首页，打开「训练默认设置 → 公式指标 → 通达信导出对照」。选**同次屏幕导出文本**，不是安装目录。「证券市场」没有默认值，只有 `FINANCE(3)`、`CODELIKE` 等身份计算需要；按原终端确认市场，不能凭题头的六位代码猜。名称、历史行业、盘中时钟与财务项不会从标题、电脑时间或别的行情补进来。终端版本与构建号为选填的人工记录；不填不归到 V7.71。换文件撤销确认、清空市场与版本，训练和录像仍不能导入。

- **本表打印精度内一致**：至少一对有限数值，所有数值和空值位置在该列均无差异；不是所有版本、窗口或参数都已证实。`0` 是有效数值。
- **有差异**：数值超出原打印精度，或只有一侧为空。点该列「定位首差」可看那根的两侧读数。
- **仅空值位置相同**：全列两侧均为空，例如暖机期长于导出窗口。不是数值经过验证。条件日期单列，颜色、图标与像素没有因此通过。

## 原件重放与反例

[旧原件重放](archive-replay.json)先验两份原件 SHA-256，只读既有样本。600519 同次日线 2025-03-12 至 2026-12-01：DIFF、DEA、MACD **各有 420 个成对数值**，各列数值差和空值差均为零，条件触发日期无差异（双方各 21 天）。在内存副本上把 DIFF 一格改动 0.02、清空另一日的 DEA 一格：DIFF 报 1 个数值差，DEA 报 1 个空值差，MACD 仍无差异；第三次读原件结果不变。该原表没有 `M9FNCHECK/M9MACHECK/M9VOLCHECK` 列。

[开工身份](opening.json)和[任务 manifest](manifest.txt)分别记录脏工作树快照与任务边界。[单位红灯](unit-red.txt)、[浏览器红灯](edge-red-detail.txt)保留旧实现：有明确市场仍报证券上下文缺失，纯空两根也显示「2 / 2 根一致」。[第一条浏览器启动命令错误](edge-red.txt)是 Windows 对筛选字符串里的竖线转义失败；这不是行为红灯，改用两条测试的行号后才得到上述反例。

## 独立审查拦下了一处假一致

有一条新结论叫「本表打印精度内一致」，不能只把旧汇总换个标签。第一轮[独立审查](review-round1.md)找到了反例：打印 `9.05`，草稿 `9.055000000000001`。两位小数容许 `0.005`，旧比较先用浮点加减构造边界，竟把超出的数也判为通过；大数同样能复现。[单测红灯](precision-red.txt)、[界面红灯](precision-edge-red-detail.txt)均保留。

现在按打印文本构造十进制半单位区间，将真实 binary64 草稿值还原成分数再比较。恰在边界仍通过，多出一个可表示的步长就报差异；未降低打印精度，不改变公式值。用独立 Python `Fraction.from_float` 核对 **720** 个正负、边界及相邻 double 工装，[修前 110 个假一致](precision-oracle-red.json)，[修后 0 个误判](precision-oracle-final.json)。这组有意挑选边界，是反例检查，不是行情误差率。修后的[旧原件逐列结果](archive-after-review.json)不变。另补「价格都对、触发天数一样却不是同两天」的界面回归，具名列标题与条件日期仍分开。

## 复跑范围与未通过项

[相关单位门禁](unit-after-review.txt)：54 个文件 964/964，开启本机原件；[类型检查](typecheck-reviewed.txt)、[隔离生产构建](production-reviewed.txt)均 exit 0。不是完整安装包或整仓验收。 [本轮七行严格绑定](binding-reviewed.txt)全部能解析到实名测试，无未闭合行；相邻两张矩阵为 [8 行](binding-neighbor-compare.txt) 和 [10 行](binding-neighbor-finance.txt)。[独立精度、条件日期、旧原件和合成隐私标记四场景](edge-privacy-detail.txt)无重试，通过；[原件片段扫描](privacy-original.json)和[独立长标记扫描](privacy-sentinel.json)在本卡与专项报告中无命中。

首次四文件 Edge 为 [40/41，exit 1](edge-detail.txt)。旧 race 用例在真实后台轮询已撤销控件后仍试图勾选。第一次调整又把状态 GET 等在整个真实开训 POST 后面，[3 次创建耗时](race-held-posts.json)均超过保护时限 2500ms；页面正确报失联，而非已知开训。最终用例分别校验「挂起的提交遇到改口径」和「先建立可见结果，再由另一请求真实开训，不再点击就自动撤销」。[连续三次定向复跑](race-confirm-detail.txt)通过，未扩大超时、关闭轮询或删减撤销断言；定向数不加进整组。

[开工身份](opening.json)展开为 554 个已有脏文件。除声明的工作路径外，按开工字节指纹核对，没有替换其他任务的 546 个文件；代码不读取本轮样本的日期、代码、散列或结果来决定输出。文档全仓仍被 `CHART-ANALYSIS-01` 卡片 `review` 对共享 `closed` 的冲突及此分支的既有越界路径挡住；没有改旧卡、手改生成区或挤掉共享活动卡。未合并、推送、打包、发布或请求用户签字。

### 修后同一候选的最终浏览器结果

四个完整公式套件重新从头执行，[44/44](edge-after-review-detail.txt)，零跳过、零重试。窗口或本机原件开关不同的旧运行不拼进来。`npm run journey -- e2e/formula-export-compare.spec.ts e2e/formula-studio.spec.ts e2e/formula-chart.spec.ts e2e/formula-dialect.spec.ts --retries=0`；开启旧原件专项、工作台原件用例与对照隐私用例。运行器建了独立 SQLite、日线快照与 Edge 上下文。[运行身份](run-final.json)核对开跑到结束产品和测试文件指纹未变，完整服务日志的 1,426 次请求中安装路径选择接口为 **0**。没有运行通达信客户端。相关单测运行命令是 `node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts` 加[明确文件清单](unit-reviewed-selection.json)；不是全仓单测。

[真实导出：第 420 根，K 线、量、MACD 同轴](native-match.png)。[浅色：四条合成示例逐列核对](column-evidence-light.png)，[深色：打印值为 0 而草稿空值](column-evidence-dark.png)。两张样式示例的读数和故意扰动是公开工装；不能冒称新终端取证。主代理查看了三图：标题、列状态、首差和观察柱可读；组件截屏的底边受滚动容器裁切，不是完整窗口的用户验收。[独立复核](review-final.md)两项均关闭。

**不要转发原始运行目录。** 纯导出对照专项的原件与长标记扫描均无命中；四套件联合运行还启用了旧工作台的私式试算。检查到它的 Playwright HTML 和本次隔离服务操作日志含私式文本；两份生成物已按[字节指纹移至本机私区](private-receipts.json)，没有改私人输入、个人训练库或提交原报告。[公开候选与剩余报告复查](share-scan-final.json)对三份私式的长片段无命中。不将「已隔离本次产物」说成「旧工作台报告已修好」；该套件的报告脱敏须由其属主另做。

[整仓文档门禁](docs-reviewed-exits.json)仍为 exit 1：[卡的真实冲突](docs-reviewed-check.txt)、[分支全树的影响报告](docs-reviewed-impact.txt)。[本轮逐字节范围](scope-final.json)没有越界、四份旧取样输入未变；这个局部结果不盖过仓库红灯。

## 下一份独立样本

要实际取样，请从[一页手动导出清单](native-capture/README.md)开始。先交一份日线也可以；原表和截图都留在本机。

本机的 [TdxW.exe 文件属性与指纹](installed-file.json) 用只读方式取得。Windows 版本资源写的是 `1, 0, 0, 1`，并非终端界面的版本号；历史窗口证据见[原客户端记录](../../M9-DIALECT-01/terminal-library/README.md)。因此不把文件属性或上次看到的 V7.71 自动写进新表。

保留原终端版本、明确交易所的证券、周期、复权、成交量单位、打印位数、**实际参与计算的首日**和参数面板；截一段显示窗口不能充当重新起算。换证券或真正独立的窗口，原件留在本机新目录，不覆盖已有文件。

- [品种编号](../../M9-FINANCE-TYPE-01/capture/M9FNCHECK说明.md)：记录能对应市场、证券、日期及五列读数的原件。对照器支持输入经核实的身份，不等于目标版本已经取样。
- [带参均线](../../M9-NATIVE-MA-01/capture/M9MACHECK说明.md)和[裸量精度](../../M9-NATIVE-MA-01/capture/M9VOLCHECK说明.md)：可同屏导出后分别按公式名核对。均线取实际 N=3（声明缺省 5）；`LOTS/ONE/FRACT` 的观察用于区分运算前量化与仅打印舍入。新文件若不能区分这两种解释就保留未知。月 KDJ 还需要带参数、明确起算点的月线原件，此日线入口不代验。

复跑旧原件只需在候选仓根运行 `node --import tsx docs/verification/2026-12/M9-IDE-COMPARE-01/output-evidence/archive-probe.mjs <本机旧样本目录>`。普通开发不需要留着终端或守着弹窗。
