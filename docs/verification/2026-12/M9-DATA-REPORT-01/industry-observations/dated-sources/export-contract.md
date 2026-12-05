# 两板导出的证据清单

这不是 Tushare API 自带的格式，而是**本项目在复核外部导出时要求的证据**。缺独立的版本材料时不要自行造清单；把两份 CSV 直接交给核对器，结果为 `unknown`。供应方回溯表即使齐全，仍不能证明当时已披露。

| 层 | 字段与口径 |
|---|---|
| 导出清单 | `schema=ordinary-board-export/1`、`provider=Tushare Pro`、非空 `sourceVersion`、`versionEvidence`（指向独立的供应方版本材料或采集时的归档清单）、原始文件的 `indexCsvSha256`、`membersCsvSha256` 与数组 `pages`。不收账户、token 或交易记录。 |
| 每日期、每板块的一页 | `trade_date` 和 `ts_code` 标识导出行；`nativeTradeDate` 和 `nativeBoard` 是来源原生值。`taxonomy=TDX-ordinary-56/type2/T`、`dateBasis=provider-native-trade_date`、`population=full_board`、`sourceVersion` 与总清单一致。逐页 `indexPageSha256` 与 `membersPageSha256` 必须都能从导出的原始行值重算。这里的“页”是完整板块日名单，不是网络返回的某一个分页片段。 |
| CSV | `tdx_index` 限 `trade_date,ts_code,idx_type,name,idx_count`；`tdx_member` 限 `trade_date,ts_code,con_code`。可附上述明确的 `nativeTradeDate,nativeBoard,taxonomy,dateBasis,sourceVersion,population` 作逐行对照，有矛盾或未知列则不作该日归属判断。各板完整名单的唯一、带市场后缀的代码数须等于同版本的 `idx_count`。 |

原文件 SHA-256 对原始字节计算，包括 BOM 和换行。页散列对当前 `trade_date / ts_code` 的所有 CSV 行计算：每行按键名排序、UTF-8、JSON 字符串保留原值、紧凑分隔符；对这些 JSON 行按字典序排序，用 LF 连接（不补末尾换行），再算 SHA-256。实现见 [page_hash](member_export.py)，命令行的同版、删页、无清单和换文件例见 [CSV 例程](test_cli_flow.py)。

**信任边界。** 清单若是按今天的文件自行补签，两个 SHA 仍可完全匹配；事后生成的标签不构成独立来源。核对器不验证发布者身份及数字签名、不联网打开 `versionEvidence`、不生成生效日或首次披露时间。独立证明须由取证者另行核验。缺清单不是查不到证券；双阳性在日期与分类身份核对后记冲突，计数异常单列。
