# 回放侧栏怎样读取原始事实

入口：[SessionReplay.vue](SessionReplay.vue)，只读展示：[ReplayCheckpointFacts.vue](ReplayCheckpointFacts.vue)。这不是训练表单，也不是事后笔记编辑器。

- **推进单位**：不重新分段。`open_close` 的开盘和收盘各占一步，可能日期相同。阶段只取本步训练检查点的 `currentPhase`，不用事件的 started/finished，也不从前一步猜。没有本步训练快照时，侧栏注明沿用此前检查点；若连此前快照也没有，则不显示成交或订单事实。
- **成交与提交是两份证据**：成交选择器按当前检查点的 `TradeView.seq` 取 `tradePhase`、`executionType`、`reason` 和已知 `orderId`。业务列表的挂单展开项按 `opId` 取同一次 `started.params.reason`，不是服务端拒单消息。事件 `seq` 不是成交 `seq`；点击某个事件只跳到它所在的步，不猜成交编号。条件单自动成交不新增用户事件。
- **逐步订单**：`checkpointOrders(state.training)` 返回 `null` 是未录，`[]` 是录到零条。只在返回的当步表里按 `id` 取行；不查后续检查点，不用 `filledTradeId` 对成交 `seq`。`reason` 是用户提交原话，`statusReason` 是系统原因，二者分列。盲态不展示单子的绝对日期。
- **事件导航**：未来操作保留序位和跳转入口，不预览那一步的价格、理由和结局。退回前一步时重新以该步的检查点解释，不把已看过的成交或订单行保留在页面上。
- **历史缺字段**：单个可选值缺失、类型非法、理由空白或超出生产端的 500 字符上限，都不当作已知理由；不按“缺字段＝买入／限价／收盘／市价”补值。理由通过文本插值显示。该组件不调训练 API、不读写本机笔记，也不把笔记混入录像。
