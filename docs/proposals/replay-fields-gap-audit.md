# 本人训练录像字段审计

`REPLAY-FIELDS-AUDIT-01` · 基线 `6e5387a1fa10a1f0c943756c54122235f03d6743` · 2026-11-24。仅查本人训练、录像及离线回放，不含社区 #62。**不重做阶段时钟，不补挂撤事件。** 手动成交缺的是理由输入；条件单缺的是检查点里的订单状态。最小的可独立修正项，是回放把未知撤单误标为「买入限价」。

## 逐字段：存储 → 采集 → 还原 → 用户可见

| 裁定 | 训练事实与采集入口 | 录像还原与可见边界 |
|---|---|---|
| 手动成交理由：后端已有，前端缺输入 | `POST /api/trainings/:id/trade` 接可选字符串，服务端限 500；省略写 `trades.reason=NULL`。训练页 `trade` 只传 side 加 shares 或 weightPct；`training.trade` 的 started 同此负载，accepted 的 result 是 plan。 | 检查点能逐笔保留服务端返回的 `TradeView.reason`；没提交的理由无从还原。业务列表只列方向/股数/价格；B/S 详情列日期、方向、序号、价、量、金额、费用，不显示原始理由。 |
| 阶段：已录、已还原；标签不完整 | `trainings` 存时钟、当前阶段和开收盘价；`trades` 存成交阶段/类型/理由/订单 ID。旧库默认 `close_only/close`、`close/market`。手动买卖按当阶段价格；快照带 `clockMode/currentPhase/currentOpen/currentClose`（盲态可脱敏）和逐笔 `tradePhase/executionType/orderId`。 | meta 与 trade 整对象入资源表并还原。`training.advance` started 无阶段参数，finished 仅 `{settled}`，阶段在对应快照；事件的 `started/finished` 不是开/收盘。回放开盘段只用当日前已见日线。训练页标开/收；回放按成功的非结算推进分段，同日开→收也占一步，却标「第 n / N 日」，无明确阶段标签。 |
| 用户挂/撤：事件已实现；只显示摘要 | `orders.reason` 存挂单原话。`training.order.create` started 带 side/orderType/triggerPrice/shares 及非空 reason；`training.order.cancel` started 只有 orderId。成功两者的 `result.order` 均只带 id/side/orderType/triggerPrice/shares/expiresDate（可空）；失败走 `result.message`，begin 前的拦截不入流。 | 以 opId 配对，只计 finished；拒单保留，cancelled/interrupted 不计。**撤单成功是 accepted**。训练面板显示挂单理由；回放显示方向/类型/股数/触发价，不列理由、有效期或订单全态。拒撤仅有 ID 和错误消息时，`orderLabel` 仍输出「撤条件单 买入限价」，把未知值写成了事实。 |
| `orders[]`：真正的检查点缺口 | `ordersOf` 返回方向、触发方向/价、创建日/阶段、成交日/阶段、状态、filledTradeId、statusReason 等；`trainingSnapshot` 和 bars 接口带订单列表。录制入口拿到完整快照。 | `CompactBuilder.capture` 仅存 metaRef/accountRef/tradeRefs；存储资源表无 orders，`CompactReader.checkpointAt` 固定 `orders: []`。回放图表接 trades，不接 orders，也无逐时点订单列表。旧片的空数组不证明当时没挂单；事件摘要不能还原过期、引擎拒绝或暂停期间的变动。 |
| 自动触发：事实已实现；`order.fill` 有意排除 | `processPendingOrders` 将挂单理由、orderId、`executionType='conditional'` 传给 `tradeTraining`，成交写实际阶段，订单回写结果。filledTradeId 是数据库行 ID，不是成交 seq；statusReason 是系统原因，不是用户理由。 | 推进后的账户及成交检查点可呈现持仓和 B/S 成交；这不等于能看订单全生命周期。不要新增用户动作、重复计数或在回放重跑撮合。 |

**源码定位**：[migrateDatabase](../../server/src/db.ts)；[训练引擎](../../server/src/train/engine.ts) `toMeta / trainingSnapshot / advanceTraining / processPendingOrders`；[路由](../../server/src/api.ts)与[客户端 DTO](../../web/src/api.ts) `TradeView / OrderView`；[训练页](../../web/src/views/Training.vue) `trade / placeOrder / cancelOrder / orderRecordingView`。从 [useRecording](../../web/src/recording/useRecording.ts) 的 `checkpoint/finish` → [CompactRecorder.finish](../../web/src/recording/compactRecorder.ts) → [CompactBuilder / CompactReader](../../web/src/recording/compactCodec.ts) → [businessEvents](../../web/src/recording/businessEvents.ts)、[DailyReplaySession](../../web/src/recording/dailyReplay.ts) → [SessionReplay](../../web/src/views/SessionReplay.vue) 的 `dayLabel/businessItems`，可逐层复查。

**别把笔记当理由。** 成交后的[笔记接口](../../server/src/train/trade-notes.ts)按 `(training_id,trade_seq)` 单独存储，可改、上限 4000。[详情面板](../../web/src/TradeMarkerDetails.vue)的 `loadNote/saveNote` 使用 note API 或 localStorage；[buildTradeFacts](../../web/src/tradeMarkerDetails.ts)是另一条展示路径。笔记页签里的本机文字不是下单理由，也不是随录像导出的证据。

## 版本、合同与证据

SQLite 存训练事实及库命名空间，本人录像正文在 [IndexedDB](../../web/src/recording/compactStorage.ts)（`RESOURCE_KINDS`）。[loadLocalRecording](../../web/src/recording/recordingRepository.ts) 优先读紧凑记录，旧 v1 按需转换另存，不删原行。[文件入口](../../web/src/recording/recordingFile.ts) `readRecordingFile/writeRecordingFile` 支持旧 JSON，默认导出 gzip。v1 校验后紧凑化再校验，直接打开 v1 回放也先转换；v2 直接校验。已有事件原样保留；旧片缺阶段按收盘口径判日线，不等于它明确记录“收盘成交”。不以今天的 SQLite 回填旧片。RANGE 的 v3 路由只作非回归边界。

[v1 校验](../../web/src/recording/validation.ts) `assertEvent/assertTrade/assertTrainingMeta` 与 [紧凑校验](../../web/src/recording/compactValidation.ts)检查 JSON、动作配对、资源引用和未来检查点；不等于对可选理由类型/长度、交易阶段枚举或订单关联都做了领域校验。

[RF-02](../work-items/tasks/RF-02.md)冻结用户挂/撤与向后兼容，排除自动 fill。[TRAIN-03](../work-items/tasks/TRAIN-03.md)的 planned 不代表时钟未做；卡上按阶段的权益曲线也不是当前 schema（主键仍是 `training_id,date`，收盘按日更新）。[REC-04](../work-items/tasks/REC-04.md)的 `order.place/cancel/fill` 和 advance 转场参数是旧设想，不据此改白名单、撮合或数据库。

**本轮实际核对**（Node 24.15.0，只用内存 Blob，exit 0）：构造 v1，两笔不同事实分别是含 `理由甲/open/conditional/orderId=9` 的成交和 ID 10 的 pending 卖出限价单，另有仅带 ID 的拒撤事件对。经 `readRecordingFile(v1) → writeRecordingFile(v2 gzip) → readRecordingFile → checkpointAt(0)`，四个成交字段、`open_close/open`、事件对原值保留；**订单 1 → 0**。`DailyReplaySession.businessItems` 给出「撤条件单 买入限价」。把成交资源的 reason 换成 JSON 对象后紧凑校验仍接受。这证明编解码和标签行为，不证明任一真实老文件的内容。

| 既有测试（阅读断言，未运行） | 已覆盖什么；不能外推什么 |
|---|---|
| [full-acceptance](../../server/test/full-acceptance.test.ts) 的 `open_close training exposes phase prices…` | API 开盘价成交、推进收盘、限价触发、conditional/close；没有验证录像理由。 |
| [recording-order-actions](../../server/test/recording-order-actions.test.ts)、[recording-orders](../../e2e/recording-orders.spec.ts) | 单测核 params 和配对/迁移；浏览器用例填「回踩支撑」、查 gzip 事件及回放挂撤标签，没有断言回放理由或非空订单表。 |
| [daily-replay](../../server/test/recording-daily-replay.test.ts)、[replay-period](../../e2e/replay-period.spec.ts) | 两日四步、开盘只用已见日线、旧片收盘门控；不是阶段文案的验收。 |
| [codec](../../server/test/recording-compact-codec.test.ts)、[旧夹具](../../server/test/helpers/legacy-recording.ts)、[文件读写](../../server/test/recording-file.test.ts) | 深等、gzip/旧 JSON、损坏引用等断言；旧夹具无 orders 时预期 `[]`，不能证明非空订单无损。 |

`check-binding.mjs --strict` 只核引用与未闭合行：`recording-order-actions` 三行 CAPTURE / BUSINESS-VIEW / BACKCOMPAT（前缀 `REC-ORDER-`）3/3、exit 0；`replay-period` 4/4、exit 0（本题关乎开盘、收盘、旧片）。`conditional-orders` 9 covered、11 open、RED=0，**exit 3**。不把引擎矩阵的未闭合项列成录像缺陷，不改行语义。

## 后续最小切片（建议分卡，不是实施授权）

| 顺序 / 独立写面 | 验收与非回归 |
|---|---|
| **A 先修误标**：仅 `dailyReplay.orderLabel` 和专用测试。未知方向/类型不显示，只给动作、已知 ID 和结局。 | 用上述拒撤先做 RED；成功卖出止损、拒挂有提交参数仍显示正确，业务计数不变。不动页面或格式。 |
| **B 手动输入**：训练页单一 owner 为市价操作加可选 reason，按钮/快捷键共用 payload，同时进请求和 started。 | 用实际 `/trade` 快照录一开一收、不同理由，gzip 读回按 seq 核对；空、500/501、拒单无新增成交；价量、T+1 不变。不借用笔记表。 |
| **C 展示已有事实**：回放侧栏独立组件，加一处页面接线；显示当前检查点阶段、已见逐笔成交理由/类型、配对挂单事件的提交理由。 | 同日两步标签不同，步数不变；成交按 seq、动作按 opId，不拿日末最后一笔冒充选中笔。旧字段标「未记录」，非法值不直接显示，理由按纯文本；暂停/盲态/无快照/离线只读，不读未来价格或本机笔记。 |
| **D 完整订单表，待拍板**：如需逐时点看单，新增可选订单版本引用；缺失（没录）区别于空表（录到零笔）。在录像域统一处理 builder/reader、资源计数、IndexedDB 增量/续录和校验，再接只读侧栏。 | 逐检查点前后跳转验证 pending→cancelled、pending→filled、rejected/expired；不串理由和系统原因，按 orderId 关联。暂停恢复不造事件；旧 v1/v2、新片 gzip/续录、悬空及未来引用、RANGE v3 不降级，不加 fill。 |

待确认：是否需要 D；是否要求 advance 脱离检查点也能说明 from/to；旧文件有非法可选值时是否要整片拒绝。三者都不阻塞 A。事后笔记编辑/导出另议。

**并行边界与局限**：B、C 如与图表分支同写 Training/SessionReplay，由集成人串行接线；不改 KlineChart、B/S 轨或图表样式。D 不占 DATA 的历史绑定、行情、权息、recording-context 或 db.ts；共享类型、合同、矩阵由单一 owner 协调。本轮未运行 Vitest、Playwright、构建、真机或真实历史库迁移，未做用户验收。后续用隔离训练库和浏览器展示同日开/收、挂撤与旧片缺字段，不以探针代替实际画面。
