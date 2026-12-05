# 两张有日期的表，为什么都不能给凡拓数创回填行业

对象是深市 `301313`，目标是通达信**普通 56 行业**的文教休闲 `880422` 和软件服务 `880493`。本轮找到同一证券的两条带日期的其他分类，仍没有取得目标行业的逐日成员表。最后一天旧归属、第一天新归属、生效时点、首次公开时点均未确认。

## 哪条记录能回答哪个问题

| 来源 | 找到了什么 | 可以用到哪里 |
|---|---|---|
| 10 月 11 日选股工作台的行业核查 | 当时的普通行业成员文件有 SHA-256，目录与本轮目录散列相同，但成员文件散列不同；这份核查没有 `301313` 的行 | 若找到旧成员文件，可以核对其字节。目录相同不代表成分相同。 |
| 10 月 18 日 14:44:43 生成的排行 | 凡拓数创在文教休闲。排行用的是 10 月 16 日行情 | 已核对同次 CSV 的全部目标记录与 Markdown 各行业的代表股；保留为一次旧归属观察，不能倒填至周五收盘。代表股名单只作阳性证据。 |
| 11 月 2 日选股研究输入 | 有凡拓数创、日线及权息文件的散列，无行业字段 | 能查行情来源，不能查成员。 |
| 11 月 16 日 10:45:12（上海）保存的深交所股票列表 | 原始 CSV 散列与同次清单一致，`301313` 的“所属行业”为 `I 信息技术` | 能证明当时下载的交易所表写了什么；不是上述两只通达信指数的成员表。 |
| 标有 11 月 30 日的 `tdxstat2.cfg` | 凡拓数创对应 `881376`；同版 `tdxzs3.cfg` 是 `数字媒体 / type 12 / X4304`，而两只普通行业是 `type 2 / T0603、T1205` | 不能把 X 分类翻译成 T 分类。该记录是在之后读取的，也不是 11 月 30 日某个盘中时刻的披露凭证。 |
| 12 月 1 日 23:26:57 的本机普通行业目录 | `0 / 301313 / T1205`，即软件服务 | 保留为一次新归属观察。该文件的修改时间不能当生效时间。 |

可以直接检验“数字媒体是否对应一个普通行业”：11 月 30 日统计表上有 **4** 只在 `881376` 的证券，本次读取的普通行业目录把它们分在**互联网 2、软件服务 1、传媒娱乐 1**。这是两份具体输入的比对，不是那四只股票的历史归属证明。本机 `zhb.zip` 中的统计表和行业目录与散文件逐字节相同；这个包没有 `tdxhy.cfg`。另外 45 个条目只列了名称，没有逐项判读；不是对整个 ZIP 作“零历史记录”鉴定。通达信[公式函数表](https://help.tdx.com.cn/gspt/docs/markdown/redword/functionlist.html)也区分普通行业与研究行业，不能只凭名称或 `88` 前缀匹配。

[本地读数、每份输入的 SHA-256、两端观察时间](local-sources.json) · [只读探针](local_sources.py)。`sz399001.day` 与 `sz301313.day` 在 10 月 16 日至 11 月 30 日都有相同的 32 个交易日，并逐日核对[深交所 2026 休市表](https://investor.szse.cn/English/services/trading/calendar/index.html)和[国庆休市公告](https://www.szse.cn/www/disclosure/notice/general/t20260917_622911.html)。日历检查限于这段区间，不依赖两份行情恰好相同。例如 11 月 13、16、17 日各有价格柱。**32 是待核对日期数，不是 32 次成功的历史成员查询。**

## 实际查过什么接口

- **Tushare Pro。** `tdx_index` 可按日期取板块类型、名称和成分总数，`tdx_member` 可按日期、板块代码和证券取成员。官方标明成员数据起于 2025-03-28、单次最多 3,000 条、需 6,000 积分；公开返回字段没有首次披露时间或修订版本。见[板块信息](https://tushare.pro/document/2?doc_id=376)、[板块成员](https://tushare.pro/document/2?doc_id=377)、[官方 HTTPS 调用说明](https://tushare.pro/document/1?doc_id=130)。
- **2026-12-02 实际只读请求。** 对 `20261116 / 880422.TDX / 301313.SZ` 发送一次不带凭据的正常请求。HTTP `200`，业务码 `40101`，`data: null`。这是**没有获得数据**，不是“不在文教休闲”；收到凭据要求后即停止，未重复请求另一个板块、寻找 token 或登录。可核对[原响应与散列](anonymous-query.json)。
- **通达信 Lambda。** [成员函数说明](https://help.tdx.com.cn/quant/docs/markdown/mindoc-1hho7blr2j340/mindoc-1hhoaleti08f0/mindoc-1hhob9ldbiqak.html)列有按日期取行业成员的函数；[官方环境说明](https://help.tdx.com.cn/quant/docs/markdown/mindoc-1hq3peddqssd0.html)区分本地客户端、云回测和带 token 的后台数据通道。在指定安装目录未找到文档所用的 `PYPlugins/user/tqcenter.py`；未启动客户端、安装 SDK、提交云策略或操作交易，未取得 Lambda 成员回包。文档示例不能代替本样本或版本契约。

## 有了合法导出，怎么复核

优先使用留存在当日的原始目录及采集清单。另一条路是取得**同一次、同版本**的脱敏导出：`tdx_index` 要有 `trade_date,ts_code,name,idx_type,idx_count`，`tdx_member` 要有 `trade_date,ts_code,con_code`。仅需以上两个板块，但成员必须是各板块的**完整名单**，不能只导出凡拓数创。另附独立的归档或提供方清单，以及能证明归档时间和修订/披露时间的材料。只有两份 CSV、或事后自行重算的清单，不够证明版本；无需提供账户或 token。

[离线核对器](member_export.py)读取两个 UTF-8 CSV 和[同版证据清单](export-contract.md)。清单缺失或来源、原生日期、分类、页散列不合，相关日期不出唯一归属；两表行数都对也不例外。随后才核对名称、类型、市场后缀、唯一成员数与 `idx_count`。两边都出现则记冲突；缺页、缺表、错误类别或计数不合则不作唯一归属判断；只有两张完整表都没找到时，才记“未列于这两张表”，不推断无行业。只列相邻交易日观测到的旧→新，不跨缺日插值。**即使两端齐全，输出也只供研究**；散列能绑定字节，不能替提供方证明首次公开时点。脚本不写 DB、不接引擎、不联网。

在候选树根目录：

```powershell
$ev = 'docs/verification/2026-12/M9-DATA-REPORT-01/industry-observations'
$d = "$ev/dated-sources"
$env:PYTHONUTF8 = '1'
py -B "$d/local_sources.py" --workspace 'D:\Superlinear_Academy\Stock_WorkSpace' --tdx-root 'D:\MySoftWares\TDX'
py -B -m unittest discover -s "$d" -p "test_*.py" -v
# 仅在已有授权的真实导出时运行；不覆盖旧收据。
py -B "$d/member_export.py" --index $indexCsv --members $memberCsv --manifest $sourceManifest
node --import tsx "$ev/guard.mjs" 'D:\MySoftWares\TDX'
```

[专项、反例和文档门禁](verification.md)。独立证券的当前目录显示不变，历史训练依旧报缺；盲训和录像不补真实身份。另一份原式的首缺 `FROMOPEN` 与行业无关：本机沪/深/京的分钟、五分钟目录本轮都为空，尚无原生盘中时钟对照。通达信[函数表](https://help.tdx.com.cn/gspt/docs/markdown/redword/functionlist.html)把它定义为当前交易时刻已开盘的分钟数，不是历史日线自带的值；下一步可独立按[取证表](clock-next.md)核对开盘、午休及复市样本，不取系统时间或硬塞 240。
