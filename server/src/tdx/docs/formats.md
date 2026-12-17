# TDX 目录与行情格式

本页描述解析与目录缓存。权息格式见 [adjustment](./adjustment.md)，刷新过程见 [数据发布](../../data/docs/publication.md)。

## 路径和代码

[discover.ts](../discover.ts) 要求至少一个 `vipdoc/{sh,sz,bj}/lday` 含 .day 文件，且 `T0002/hq_cache` 存在。[config.ts](../../config.ts) 优先用 `TDX_ROOT`，否则查默认候选目录；发现安装目录不等于 gbbq 文件可读或数据完整。

日线为 `vipdoc/<market>/lday/<market><code>.day`；权息为 `T0002/hq_cache/gbbq`。`symbol.ts` 接受显式市场前缀或六位代码；裸 6 开头归 sh，4/8/92 开头归 bj，其余归 sz。0003 开头的基准指数必须显式指定市场，避免与股票混淆。A 股目录筛选由 `stocks.ts` 的 `isAShareCode` 决定，代码解析本身不证明标的是 A 股。

## .day 二进制记录

[dayfile.ts](../dayfile.ts) 按小端读取，每条 32 字节；空文件返回空序列，非整条长度报错。

| 字节偏移 | 类型 | 含义 |
|---|---|---|
| 0 | int32 | YYYYMMDD；解析校验真实日期及 1990～2100 范围 |
| 4/8/12/16 | int32 | 开/高/低/收，除以 100 得价格 |
| 20 | float32 | 成交额 amount |
| 24 | uint32 | 成交量 volume，保留原始整数股数（0～4,294,967,295）；不在读取层换手或取单精度 |
| 28 | 4 字节 | 当前忽略 |

`readDayFileRange` 先读整文件并解析，再按日期二分切片，from/to 均包含边界；它不是按字节范围只读取所选日期。二分查找依赖源记录日期有序，当前解析不校验排序、重复日期、OHLC 关系或区间完整性。`readLastDayDate` 只读末条记录日期，不能证明中间无漏数。

## base.dbf 财务字段

`T0002/hq_cache/base.dbf` 是通达信证券信息表（DBF 格式，只读）：每条记录一个证券，字段是定宽文本。
[names.ts](../names.ts) 的 `parseBaseDbfTable` 解析字段描述（字段名、类型、长度、小数位）与全部字段值，按 6 位证券代码索引；
`parseBaseDbf` 仍只返回代码与简称两列，既有语义不变。

字段名是拼音缩写，且与通达信 FINANCE 编号并不同位（按实测值对齐）：
ZGB 总股本(万股)、LTAG 流通A股(万股)、BG B股(万股)、HG H股(万股)、CQTZ 股东人数(户)、
ZZC 资产总额(千元)、LDZC 流动资产、GDZC 固定资产、WXZC 无形资产、LDFZ 流动负债、CQFZ 长期负债、
ZBGJJ 资本公积金、JZC 净资产、ZYSY 主营业务收入、ZYLY 营业成本、QTLY 应收账款、YYLY 营业利润、
TZSY 投资收益、BTSY 经营活动现金流量净额、YYWSZ 现金流量净额、SNSYTZ 存货、LYZE 利润总额、
SHLY 税后利润、JLY 净利润、WFPLY 未分配利润、TZMGJZ 每股净资产(元)、ZGG 每股收益(报告期累计)、
ZBNB 财报月份(3/6/9/12)、SC 市场(0 深/1 沪/2 京)、HY 行业本地序号、DY 地域本地序号、SSDATE 上市日期。
GDRS、MODIDATE、ZPG 在本机文件里恒为空。

[finance.ts](../finance.ts) 按实测比对给出 FINANCE 编号映射：股本类 × 10000（万股→股）、金额类 × 1000（千元→元）、
每股类 × 1。base.dbf 的数值字段是定宽十进制文本，换算值与通达信显示值之间必然带量化残差
（股本 2 位小数＝100 股、金额 1 位小数＝100 元），映射表只收录逐位核对通过的编号，未核对的一律不映射（返回 undefined）。
未映射的编号：3（品种类型由号段派生，引擎自行计算）、4（沪深京行业代码是行业 T 码，不是 base.dbf 字段）、
14（通达信编号表无此含义）、16（少数股东权益在 base.dbf 里没有对应字段）、99、102。
FINANCE(39)/FINANCE(40) 的市值＝股本×最新价，价格基准由调用方通过 `price` 传入，缺省返回 undefined。

## 板块文件

板块归属（INBLOCK 口径）来自 `T0002/hq_cache` 四个文件，由 [blocks.ts](../blocks.ts) 解析：

| 文件 | 结构 | 用途 |
|---|---|---|
| `infoharbor_block.dat` | 块头 `#GN_名称,成员数,指数代码,起始日,更新日,,`（GN 概念 / FG 风格 / ZS 指数），成员行是逗号分隔的「市场前缀#6 位代码」 | 概念、风格、指数类板块；块头顺序即板块顺序 |
| `spblock.dat` | 块头 `#名称`，成员行是 7 位「市场前缀 + 6 位代码」 | 成分与交易类板块（融资融券、中证500、沪港通SH…） |
| `tdxbk.cfg` | `类型|短名|全名|标记` | 把 .dat 块头里的短名还原成通达信展示用的全名 |
| `tdxzs.cfg` | `名称|指数代码|类型|…|序号`，type=3 行是地域板块 | 地域板块目录；成员来自 base.dbf 的 DY 字段（地域序号） |

行业板块名沿用 [industry.ts](../industry.ts) 的目录（tdxhy.cfg 成员 + tdxzs3.cfg 目录）。
交易板块（深证A股、上证A股、创业板、科创板、北交所）是客户端内置块，本机 hq_cache 没有成员表，
按「市场 + 代码段」推导；「全部A股」「沪深A股」「沪深300」「上证指数」「指数」没有本机成员来源，一律不产出。

## 跨品种取数口径

[cross-symbol.ts](../cross-symbol.ts) 引用另一个品种时走与主证券相同的链路：
原始日线（同一 MarketDataReader）→ 按推进日/截止日截断（open 阶段不含当日，close 阶段含当日）→
前复权（基准＝截断日）→ 按周期聚合（与 [kline.ts](../kline.ts) 的 aggregateBars 一致）。
返回的 bar 与引擎的 FormulaBar 同形（open/high/low/close/volume/amount/timestamp），
成交量沿用 .day 的原始整数股数；品种不存在或截断后无数据时抛 CrossSymbolUnavailableError，不用空数组冒充。

## 名称与目录缓存

名称读取在 [names.ts](../names.ts)，目录缓存由 [catalog.ts](../catalog.ts) 写 stocks。目录扫描失败会重试一次；ENOENT 且该市场没有旧缓存时记 absentMarkets，其余目录故障记 failures 并保留该市场缓存。文件级失败丢弃该市场本次待写集合；成功市场可更新。

成功扫描的市场变更与删除集中在 catalog 自己的事务中提交。既有调用方有的只使用 stocks 而忽略 failures，因此返回旧股票集合不代表刷新完整成功。整批一致性缺口见 DATA-01。

## 聚合

[kline.ts](../kline.ts) 支持 1D/1W/1M。周键为周一日期，月键为 YYYY-MM；开盘取首根、收盘取末根、高低取极值、量额求和。聚合只处理输入记录，不补停牌或缺失交易日。

训练先截断再复权再聚合，形成中周/月线只包含推进日之前的已知日线；周键不等于该周最后数据日期。显示与查询口径见 [训练生命周期](../../train/docs/lifecycle.md)。

验证入口：[dayfile.test.ts](../../../test/dayfile.test.ts)、[discover.test.ts](../../../test/discover.test.ts)、[symbol.test.ts](../../../test/symbol.test.ts)、[names.test.ts](../../../test/names.test.ts)、[catalog-protection.test.ts](../../../test/catalog-protection.test.ts)、[kline.test.ts](../../../test/kline.test.ts)。
