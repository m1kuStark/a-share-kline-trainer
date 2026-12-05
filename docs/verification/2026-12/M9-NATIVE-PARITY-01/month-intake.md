# 第二批月线原表怎么核验

适用立讯精密 `002475` 和华生科技 `605180` 的不复权月线，内置 KDJ(9,3,3)。只认终端原表。算法、精度容差、股票库和安装目录均不改。

1. 原件按 `[代码]-monthly-raw-KDJ-9-3-3.txt` 保存到本机批次的 `originals/`，保留题头、原始制表符、空白及来源尾注。不要在 Excel 里重存。只对 `KDJ.K`、`.D`、`.J` 三个具名列核验，不复制其他指标列与私人公式。
2. 另存同名前缀的 `.basis.json`：记录 `originalSha256`、实际 `code`、`market`、`period`、`adjustment`、`parameters`、`terminal`、`calculationFirstDay`、`capturedDate` 和 `displayedLastDate`。`calculationFirstDay` 是证实的参与计算的首个交易日，不是月末行的日期，不能仅抄上市日。另以 `proof` 的 `identity`、`adjustment`、`parameters`、`start` 分别指向同一目录中自己核实过的界面依据或采样记录（`file`、`sha256` 和布尔值 `reviewed: true`）。终端字段只填实际看到的规范名称和版本，例如 `通达信金融终端V7.71`，备注另存；`parameters` 用参数页上三个实际数值，不凭显示近似值推定相等。不含账号，不抄默认参数。**哈希能识别证据文件，不能证明截图内容或采样者的判断正确**；经核对前仍记缺证。一张独立截图可支持多项，逐项明确认领；原表和元数据的大小写别名、改名、改换行或重编码副本不能证明自己。附件用独立 PNG/JPEG 截图或文字采样记录。
3. [核验程序](replay-month-intake.mjs)先核两份预登记输出的原始字节、两份成功收据和采样前留存的文件指纹，再检查冻结行情副本，按最后交易日和开高低收逐月对账。对不齐先查输入，不用价格替换、截窗或把数值四舍五入来消除差异。通过后才送入实际公式引擎与离线 Edge 注册的月 KDJ 副图，两条路径各自核对三列。已与冻结输入对齐的历史月、冻结后未独立证实收完的月、采样当月分别统计。周末可以采集，但周六、周日不能计作这批沪深股票的行情行。日历缺月单列，不据此推断停牌或补行；不凭自然月或文件尾行断言已经收完。
4. 原印两位小数用既有 `printedDifference`（半个末位），不改边界。暖机空白不等于 0；同时为空、单边缺值和数值超界分别计数。`002475` 预登记的 2019-03-29 K 只作判别点，不能代替全段或直接决定算法。`605180` 留首两月原印，首月平价本身不能证明 KDJ 值。

```powershell
$v = 'docs/verification/2026-12/M9-NATIVE-PARITY-01'
$b = Join-Path $env:LOCALAPPDATA 'KLineTrainer/FormulaSamples/2026-12-03-M9-parity-02'
node --import tsx "$v/replay-month-intake.mjs" $b 002475
node --import tsx "$v/replay-month-intake.mjs" $b 605180
```

退出 `0` = 该次可比较输入的两条产品路径在指定打印精度内相符；`1` = 已发现指标差异；`2` = 缺原件、元数据/价格不齐，任一有数据的组有一条线只见空值但无差异，或核验工具未能运行，读 `state`（工具错误另见 `phase`），不能换算成“通过”。原始文件和可能含私列的异常不入仓。

**本轮已知的结果各归其位。** 合成控制与真实 Edge 窗格（`logs/month-intake-controls.out`）验证列序、空值、改价/改日期、暖机与冻结边界；上一批 688825 不复权真原表（`logs/month-intake-prior-native-control.out`）的 5 个已收完月与冻结日线聚合四价全同，公式和注册副图分别为 5/5，12 月 2 日截面两条各 1/1。它不是第二批，也不能区分分项单精度模型。002475（`logs/month-intake-002475-awaiting.out`） 和 605180（`logs/month-intake-605180-awaiting.out`） 的实际入件检查均未见原表，退出 2。三个短历史日表仍按[采样清单](capture-next.md)取证。

**复审修正后重新运行（2026-12-03）**：修前反例（`logs/month-intake-review-red.out`） 5 过 6 败；修后同套（`logs/month-intake-review-r1-controls.out`） 11/11，其中两项实际启动离线 Edge。价格先按原文核整数分价，不能用浮点四舍五入遮掉改价；计算异常不会被记成暖机空白。浏览器只收到日期、OHLCV 与证券代码/参数。上一批 688825 重放（`logs/month-intake-review-r1-archive.out`）的 5 个历史月、1 个采样月分别相符；002475（`logs/month-intake-review-r1-002475.out`） 和 605180（`logs/month-intake-review-r1-605180.out`） 两次实查均为 `awaiting-original`，产品结果为空、退出 2。工具和输出指纹见本次新收据（`gates.jsonl`）；此前收据不改写。

**第二轮复审反例（R2）**：修前（`logs/month-intake-review-r2-red.out`） 11 过、6 败；修后同套（`logs/month-intake-review-r2-controls.out`） 17/17、零跳过。该套验证工具，不是终端采样。旧 688825（`logs/month-intake-review-r2-archive.out`）仍是两条产品路径各 5/5 个冻结历史月、1/1 个采样月；002475（`logs/month-intake-review-r2-002475.out`）、605180（`logs/month-intake-review-r2-605180.out`） 仍是缺原件、产品结果为 `null`。收据里的 `exit` 是子进程实际退出码，`effectiveExit` 是来源稳定性检查后的退出码。四次启动前后相关文件哈希均相同；改动期间的探针子进程退出 0，但门禁按设计拒绝将其计作通过。固化的是文件身份，不是价格、K/D/J 或上市日期。

**R2 独立复审裁决：** 第 19 项月线取证工具通过定向复核。复审者独立串行重跑上一轮的六组合成反例，6/6、退出 0；Critical / Important / Minor 均为 0。只放行核验工具，不代表第二批已采样、整版可合入或用户已验收。

**两份原表入件与判定（2026-12-03 下午，ZCode 接手轮）。** 原件、`.basis.json` 与采样说明都在本机 `originals/`，不入仓。

| 原表 | 行数 | 修前回放 | 修后回放 |
|---|---:|---|---|
| 002475（`logs/month-intake-002475-native-run1.out`） → 修后（`logs/month-intake-002475-native-run2.out`） | 196 | 两条路线各 194/195，差 2019-03-29 的 K（原印 54.53，产品 54.5350008…）；退出 1 | 两条路线已收完月 195/195、当月 1/1；退出 0 |
| 605180（`logs/month-intake-605180-native-run1.out`） → 修后（`logs/month-intake-605180-native-run3.out`） | 69 | 两条路线各 37/68；首月 2021/04/30 三格空白而产品给了数值；退出 1 | 两条路线 68/68、当月 1/1；退出 0 |

判定与产品改动见 [README](README.md)。核验程序本身只动了一处：产品在平价首段给空白时，副图路线是 null，公式路线是 NaN（它的 MA 暖机约定，绘图层会映成 null）。[适配器](month-chart-entry.mjs)原先把一切非有限值都当计算异常，现在只许公式路线的 NaN 作为空白出现并映成 null；非有限输入与非空白处的 NaN 仍抛异常，`scoreRoute` 与 `printedDifference` 未改。修改前的拦截留在 run2（`logs/month-intake-605180-native-run2.out`）（退出 2）。合成控制（`logs/month-intake-controls-native.out`）因此加了一例「平价首月在两条路线都是空白、首个有价差月起算、在空白处放一个原印即判缺值」，18/18、零跳过；上一批 688825 真原表（`logs/month-intake-archive-control-native.out`）重放不回退。
