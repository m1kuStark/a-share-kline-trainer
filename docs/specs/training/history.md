# 结算历史与只读事实成绩单

已结算训练的历史查询与单局事实展示（M4-HISTORY-01 已交付）。只读持久事实：`trainings/trades/equity_curve/drawings`；不读行情、不做 TDX 扫描、不按今日规则重算已结束训练。

## 统一入口与复盘分组

侧栏「收藏」默认打开整理分组。左侧分页历史可查名称、代码，点击书签或拖到右侧分组建立引用；「历史明细」和结算页直达原全量列表。「开局配置」管理经典训练参数，录像库继续管理本地和导入录像，三者不共用删除动作。
- GET /api/trainings/collections 一次读取本机分组及已结算局的 ID。POST 同路径按 create / rename / delete / add / remove 更新，名称非空、上限 80，拒绝重名。关联以分组、训练 ID 为唯一键，同一局允许多个组，重复添加幂等。进行中局存在时按历史读取规则拒绝读写。
- GET /api/trainings/history 可按 folderId 及 q（代码、名称的字面子串）取交集后分页。移出和删除分组不删训练；删除训练则在同一事务清除引用。
- 录像关联等待应用确认隔离环境就绪，再按训练 ID 关联本机录像；未就绪和读取失败不得当作无录像。

## 历史列表

- `GET /api/trainings/history`：只返回 `status='settled'` 的训练，abandoned 与 running 不出现。
- 列表在计数和分页前排除零成交的随机训练，包含 `random_stock`、`random_both`、`random_time` 和涨停起点，提前结算与自然到期一致。经典训练即使没有成交仍显示。有成交的随机训练照常列出。只影响 `total` 与 `items`，不删除事实、不改变按 ID 查询、成绩单或排行。
- 待确认、重新随机及丢弃的候选不会产生训练记录。只有已成交的服务器随机选股训练结束才计入[冷却场次](rules.md)，放弃也计入冷却但不进列表。
- `classification` 只描述**结算方式**：`complete`（到期结算）/`early-settled`（提前结算）；它不认证历史数据完整性——完整性由 `integrity` 表达。
- 排序：`settle_date DESC, id DESC` 稳定排序；分页 `limit` 默认 20（正整数 1..100）、`offset` 默认 0（非负整数），非法返回 400；响应含 `total/items/limit/offset`。
- 每行：id、代码/名称、tier、`rangeMode`（RANGE 训练如实标注 preset/latest/bars；旧五档训练为 tier，不并入五档）、classification、起止日期、初始资金、`finalEquity`、`returnRate`、成交笔数、`integrity`。
- `finalEquity` 唯一取 `equity_curve` 中 `date === settle_date` 的持久点；不从末笔 `cash_after`、最新价格或今日规则重算，不以 0/前一日代补。结算日点缺失/非有限、`settle_date` 缺失、初始资金非正有限 → 该行 `integrity=unavailable`（`finalEquity/returnRate=null`＋中文原因）。一行损坏只影响该行；坏 `rules_json` 与 legacy-raw 行仅标不可用，不影响其他行。

## 只读事实成绩单

- `GET /api/trainings/:id/report`：非法 ID 400；无此 ID 404；未 settled（含 abandoned）409 `HISTORY_NOT_SETTLED`。前端以固定尺寸悬浮窗展示，右上角关闭、背景点击和 Escape 均可退出；历史页与排行页共用同一组件。
- 内容：事实元信息（含结算方式、训练区间、复权方式）、冻结规则、初始资金、最终权益、收益率（比率，UI 转百分比）、逐笔成交（序号/日期/买卖/价格/股数/金额/费用，seq 升序）、持久权益曲线（date 升序）。规则在 UI 中用 `T+1/T+0`、费用、收盘成交、复权方式和规则来源 Tag 展示，不把 capturedAt 或账户核算说明铺成段落。独立的“画线标注”清单不再展示；画线事实和只读接口保留，K 线复盘展示待重新设计。

- 收益率图是单一共享坐标系：训练收益率使用红色，上证指数和国证 2000 使用蓝/橙色；底部为日期轴，右侧为百分比轴，选中的基准曲线与训练曲线按同一日期索引叠加。鼠标/指针移动到图上显示日期、横轴日期值、训练收益率和已加载基准值；基准缺失逐项显示原因，不绘制伪造线。取消基准后只移除该基准线，训练收益率线保持可见。

- `DELETE /api/trainings/:id` 与 `DELETE /api/trainings/history`：仅允许用户确认后删除 settled 记录；运行中、放弃或不存在的记录拒绝。批量最多 100 条，先逐项校验再在一个事务中清理 `drawings`、`trades`、`trade_notes`、`equity_curve`、`position_events` 和 `trainings`，任何一项失败都不部分删除。
- 范围限定：曲线与成交限定 `start_date..settle_date`，范围外数据不输出。零成交训练如实呈现 0 笔；未卖完持仓按已记账权益展示，不虚构平仓。费用已含在权益里，逐笔费用仅为展示，不重复扣减。
- 错误契约：坏/缺规则快照 409 `TRAIN_RULES_UNREADABLE`；`legacy-raw-unverified` 409 `LEGACY_RAW_ACCOUNTING_UNVERIFIED`（成绩未经验证，不提供成绩单；不否定合法新 raw）；结算权益缺失 409 `HISTORY_EQUITY_UNAVAILABLE`；均无写入/回填。
- 画线：无行=未保存（空数组）；行 JSON 不可读 → `drawingsStatus=unavailable`＋中文原因，绝不伪装成空成功，其余账户事实照常呈现。成绩单目前不展示画线清单或 K 线复盘；既有画线事实仍由接口保留，待新的复盘方案确认后再设计展示边界。

## 防未来守卫

- 存在任何 running 训练时，历史列表与成绩单（含直接 ID 访问）先返回 409 `HISTORY_ACTIVE_TRAINING`，零历史内容；UI 说明"结束当前训练后可查看历史"，可经侧栏返回当前训练。守卫检查与查询在服务端同一同步调用内完成。
- 无 running 后，接口只查持久数据；TDX 离线状态下历史与成绩单照常可用。

## 明确不做

排行（`GET /api/rankings`）、最大回撤、胜率、盈亏比、沪深300超额/基准接入由 M4-01 交付；成绩单 K 线复盘已暂停，待重新设计后再恢复。本片仍不做训练时钟、成交理由、条件单；历史列表不重建/清空既有表，不改变账户算法、录像 schema 与结算/放弃语义。

回归与证据：M4-HISTORY-01 验证记录、Journey 记录。
