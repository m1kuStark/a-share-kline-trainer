# 训练生命周期与可见行情

现行产品口径见 [训练规则](../../../../docs/specs/training/rules.md)。本页映射 [engine.ts](../engine.ts) 的实际调用，不承诺尚未实现的数据版本或规则快照。

## 命令与状态

新建时校验训练周期、初始资金、代码、日期与复权方式，只允许一个 running 训练。先刷新权息及股票目录，再读该股日线；起始日落到所选日期之前最近的交易日，plannedEnd 按 1/3/6/12/24 个月计算并钳制月末。默认资金 100 万、forward 复权；创建当前收盘价与初始权益记录。这条 tier 路径的行为对旧客户端完全保留，训练记录保持 `range_version=0`/`range_mode='tier'`。

TRAIN-02 起新增范围模式：`POST /api/training-ranges/preview` 先返回日期元信息预览，创建时用新 body（`range` + `previewId`，与 `tier` 互斥）重新读取同一快照复核后落库。详见下节「训练范围预览与创建复核」。

V1 页面不启用盲测；引擎仍接受 blind 并保留遮蔽逻辑供存量兼容。不能据此把真盲测列为当前 V1 已开放功能。

| 命令 | 前置状态 | 当前效果 |
|---|---|---|
| `advanceTraining` | running | 取 currentDate 后、plannedEnd 内第一条日线；处理权息后写推进日、原始收盘和权益点 |
| `tradeTraining` | running | 以缓存的当前收盘计算并记录成交，更新当天权益点 |
| `settleTraining` | running | 在当前日标 settled、early_settle=1；不自动平仓 |
| `abandonTraining` | running | 标 abandoned 并保留历史记录 |

训练结束后推进和交易返回 409。查询已结束训练不重开记录，更新行情也不延长原 plannedEnd。当前多条业务 SQL 并未统一包在命令事务中；文档不把一次命令描述为已具备完整原子提交。

## 随机候选与确认

[随机服务](../random-mode.ts)按 Fastify 实例保存内存草稿。以下相对路径均在 `/api/trainings/random` 下。

| 请求 | 结果 |
|---|---|
| POST 根路径 | 指定股票的 `random_time` 直接创建并返回 201 `{ training }`。另两维度含涨停起点返回 201 `{ pending }`，没有训练行、初始权益或持久行情快照。 |
| GET `/:draftId/bars` | `{ bars, hasMore }`。与训练共用 `visibleTrainingBars`，严格截断到 `date < startDate`，按截断后末根前复权，再聚合为日线，默认最多 1040 根。 |
| POST `/:draftId/reroll` | 200 `{ pending }`。保留草稿 ID、设置、逐股核实过的股票池与本轮已抽集合。当前可用股票都抽过才整轮放回。 |
| POST `/:draftId/confirm` | 201 `{ training }`。沿用展示候选的选窗、原始日线、权息与来源版本，成功后立即消费草稿。响应经 `maskedMetaOf` 处理一次。 |
| DELETE `/:draftId` | 200 `{ discarded: true }`，丢弃草稿。 |

`pending` 提供 `draftId/dimension/hideStock/hideTime/code/name/market/marketLabel/board/boardLabel/industryName/startDate/plannedEnd/tierLabel/limitUpStart/notices`。待确认也按维度遮蔽：`hideStock=true` 时 `code/name` 为 null，`hideTime=true` 时 `startDate/plannedEnd` 为 null；确认后的训练沿用运行中遮蔽和显式揭示。草稿自抽取或上次成功重抽起有效 30 分钟，服务重启、过期、已消费、被丢弃或行情目录已切换时返回 404 `RANDOM_DRAFT_NOT_FOUND`。重抽期间并发操作返回 409 `RANDOM_DRAFT_BUSY`。存在进行中训练时抽取、读候选行情与确认返回 409 `TRAINING_ACTIVE`，最终创建仍由 `commitTrainingCreation` 在写锁内复核。

[抽取逻辑](../random-selection.ts)只对可行股票应用当前冷却场数。异步加载后在 `BEGIN IMMEDIATE` 内复核选择并删除超限的最早记录，选股结果已改变时返回 409 `RANDOM_POOL_CHANGED`。两种放回提示均写入 `notices`。自然到期、提前结算和放弃由 [SQLite 迁移](../../db.ts) 中的状态触发器统一记账，只有 `running` 转入终态且有成交的服务器随机选股局才更新 `random_session_counter` 和 `random_stock_cooldowns`。同一 SQL 语句失败一起回滚，不追溯旧终态。

## 训练范围预览与创建复核（TRAIN-02 第一片）

`previewTrainingRange` 以 Asia/Shanghai 当前完整数据日期作为 today（当日 15:00 前视为未完整，回退前一日），对目标股票日线与权息基准做单次字节读取：剔除未完整日线、计算 `sourceFingerprint`（SHA-256，覆盖完整日线与权息事件）、并用 [RANGE-01 纯规划器](../range.ts)生成请求/实际起止、根数与 notes。预览只返回元信息，不含任何OHLC、收益或账户结果；预览有效期 10 分钟（`RANGE_PREVIEW_TTL_MS`），`previewId` 存进程内存。

指纹中的权息事件直接从捕获的 gbbq 字节解码（[parseGbbqBuffer](../../tdx/gbbq.ts)），不经过 stat 缓存的 `adj_factors`：gbbq 字节已变而 size/mtime 未变时 DB 缓存保持陈旧，用它算指纹会让"数据已变"的预览永远复用旧指纹。`ensureAdjustmentCache` 仍照常执行以维护缓存本身；训练引擎随后的复权行为是否与缓存一致属全局复权规则，不在本修复范围。

失败复用 RANGE-01 错误码及中文原因：`INVALID_INPUT` 返回 400，`NO_DATA` 返回 404，`BEFORE_HISTORY`/`AFTER_DATA`/`INSUFFICIENT_DATA`/`UNCONFIRMED_COVERAGE` 返回 409；错误体附带 `code` 字段（沿全局错误处理器下发）。本片没有节假日日历来源，`knownClosedDates` 未注入，尾段未证实工作日一律 `UNCONFIRMED_COVERAGE`。

范围创建复用 `POST /api/trainings`：新 body 传 `range` 与 `previewId`（可与旧字段 `code`/`initial_cash`/`blind`/`adjust_mode` 组合），不能同时传 `tier`。创建时重新执行与预览相同的单次快照读取，`previewId`、`sourceFingerprint`、请求与 adjustMode 任一不匹配，或预览过期/不存在/复核规划失败，均返回 409 `RANGE_PREVIEW_STALE` 并提示重新预览。复核通过后把元数据冻结到训练记录：`range_version=1`、`range_mode`、`requested_start/requested_end`、`range_start/range_end`、`range_bar_count`、`range_source_fingerprint`、`range_notes`（JSON）；`tier` 列写 `RANGE` 哨兵，`start_date/planned_end` 取已复核的 `range_start/range_end`，不再套用 `TIER_MONTHS`。查询响应的训练对象附带可选 `range` 对象；旧 tier 训练不返回该字段。推进、T+1、权息、防未来与结算规则不变。

数据库迁移沿 [db.ts](../../db.ts) `addColumnIfMissing` 兼容增列，不重建表、不清理旧训练；旧行默认 `range_version=0`/`range_mode='tier'`，其余范围列为 NULL。

创建的并发与原子性（GPT-WAKE-02 修复）：`commitTrainingCreation` 在全部异步读取完成后以 `BEGIN IMMEDIATE` 取写锁，同步段内重查"单活动训练"再落库，训练行与初始权益同事务提交，任一失败整体回滚。旧tier与范围模式路径共用该边界；随机抽取也会提前检查 running，提交边界仍独立复核。

## 数据尾与结算缺口

找不到下一根时，自然结算只认两种可证明的完整覆盖：推进日已到 plannedEnd（待覆盖区间为空），或剩余日期逐日核对全部为周六/周日（A 股周末从无日线）。其余情况返回 409“等待日线数据”，保持 running：个股日线止于尾日但区间含工作日时，等待原因列出尾日与计划结束，并注明其间可能为节假日、停牌或数据缺口；结束日之后有记录但区间内无日线时，明确无法区分长期停牌与区间数据缺口。用户可更新数据后继续推进，或提前结算。

全市场尾与他股更新不参与判定。停牌复牌发生在区间内部时，推进按下一根落在复牌日静默跳过停牌日，不算缺失也不等待。上述覆盖证明由 DATA-02 引入；旧“全市场尾推断停牌”行为已移除，train-engine 回归覆盖他股更新但目标漏数、结束日后有记录但区间有缺口、停牌复牌与周末桥样例。

## 查询与防未来

`buildTrainingSeries` 当前读取整份本地日线，再按推进日截断 → 仅纳入推进日及以前权息的前复权 → 日/周/月聚合。截断顺序同样适用于形成中的周月 K 线。这里保证的是返回的可见行情无未来价格，不代表底层没有读取完整文件。

`trainingBars` 首次默认最多1040根，含840根可见上限与200根暖机余量。bars接口可传 `warmup=0..999`，初始上限为840+warmup；训练页面按已启用的最大MA周期申请max(200,周期-1)，默认1040根，MA1000最多1839根；修改成长周期后通过before/count按缺口补历史，保留图表与画线。`trainingBarsBefore` 返回严格早于before的最近count根及hasMore；840限制同屏显示，不限制全部历史载入量。API默认历史批量300、允许1～1000。warmup不改变截断/复权/聚合口径，不足历史不补造数据。

`trainingSnapshot` 从流水重建账户；bars 响应另经 `buildChartSpace` 补图表成交价与成本。running 时 [api.ts](../../api.ts) 关闭 `/api/kline/:code`，避免前端旁路取得普通行情。

读查询仍可能刷新权息，且日线直接读 TDX 文件；历史修订隔离见 DATA-03，统一读取合约见 DATA-04，刷新副作用见 [数据发布](../../data/docs/publication.md)。

## 验证入口

[train-engine.test.ts](../../../test/train-engine.test.ts) 覆盖日期、状态、推进、分批加载与防未来；[train-range-preview.test.ts](../../../test/train-range-preview.test.ts) 覆盖预览元信息/无OHLC、指纹与创建复核、旧tier兼容及旧库迁移；[full-acceptance.test.ts](../../../test/full-acceptance.test.ts) 覆盖接口旁路限制。账户对账继续读 [accounting](./accounting.md)，整体交付按 [验证协议](../../../../docs/engineering/testing.md)。
