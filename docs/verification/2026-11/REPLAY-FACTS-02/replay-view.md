# REPLAY-FACTS-02 · A/C 与 D 的只读接线

基线 `f242a4836202ba56bc73c468239f83a7972c25ff`，2026-11-24，Windows / Node 24.15.0 / 系统 Edge 154.0.4258.37。**A/C 专测通过；邻接 journey 有一条旧断言与“不读未来”冲突。不是整版通过或用户验收。**

## 先看画面

| 开盘 · 浅色 | 同一日期收盘 · 深色 |
|---|---|
| ![开盘，拒撤只显示 ID 和结局；选中的挂单显示自己的提交理由](replay-view-images/ac-open-light.png) | ![收盘，成交二对应订单 21；提交理由与系统原因分列](replay-view-images/ac-close-dark.png) |

[真实 API 快照：收盘两笔市价成交、原订单已撤](replay-view-images/ac-api-close.png) · [旧片：日期遮蔽、阶段未知、沿用此前检查点](replay-view-images/ac-legacy-gap.png)。四张均来自下述最终 Edge run，归档时逐文件核对 SHA-256。

## 还原口径

- 未知拒撤保留 `#88（拒单）`；方向、类型分别识别，不从未知值补「买入限价」。成功挂、撤明确标结局。事件数未增加。
- 当前步开/收只取步内训练检查点。`open_close` 标成「第 n / N 步」，同日两步不合并。没有本步训练快照就标阶段未记录；沿用的成交和订单注明来自此前检查点。
- 成交按 `TradeView.seq` 选择，挂单事件只按 `opId` 配对 started 的原话。条件成交按成交记录中的 `orderId` 提示关联；没有 `order.fill`。回放事实不读取或写回事后笔记。未知类型与无效理由不冒充有效内容；`<b>原话</b>` 原样显示为文本。
- D 的 `checkpointOrders(state.training)` 直接传给视图；`null` 显示「原订单未记录」，`[]` 显示「已记录：0 笔订单」。行选择按订单 ID，不按数组位置。提交理由与引擎的系统原因分别展示；不把未来的成交、撤销或过期提前标在当前订单上。
- 业务时间轴仍可跨步跳转。未来行只有步号和入口，不展开价格、结局或理由。本轮未重做图表时钟、历史随机模式标的揭晓或图表轴。

## 机器收据

| 门禁 | 命令 / 收据 | 结果 |
|---|---|---|
| 基线 RED | `node node_modules/vitest/vitest.mjs run server/test/replay-facts-ac.test.ts` | exit 1，4/4 红：ID-only 拒撤实际是 `撤条件单 买入限价`；未知类型被写作限价；倒序完成无提交理由；两步均无 phase。 |
| 单元 GREEN | `node node_modules/vitest/vitest.mjs run server/test/replay-facts-ac.test.ts server/test/recording-order-actions.test.ts server/test/recording-daily-replay.test.ts server/test/recording-business-events.test.ts` | exit 0，4 文件、45/45。含 4 个新增测试。 |
| 真实页 RED | `npm run journey -- e2e/replay-facts-ac.spec.ts --retries=0`，run `4373de92-a59d-4e77-8288-88da4a5c0428` | exit 1，两次均已进入回放，缺 `.replay-phase`。后续加强结局/盲态文案，run `a4cd2473-26de-404f-9885-cade6d03b09d` exit 1：成功撤单未标结局；盲态拿上一根 K 日期代替本步日期。 |
| 最终真实页 GREEN | `npm run journey -- e2e/replay-facts-ac.spec.ts --retries=0`，run `c2a239f5-aaf2-4aa9-8978-df4cafd733da` | exit 0，3/3，跳过 0、重试 0，40.3 秒。独立端口 7478，`.runs/run-c2a239f5-aaf2-4aa9-8978-df4cafd733da/trainer.sqlite`；构建、浏览器产物、服务日志及行情副本均在该 run。 |
| 类型与既有绑定 | `npm run typecheck:web`；`check-binding.mjs --repo . --matrix <yaml> --strict --include-untracked` | exit 0。`recording-order-actions` 3/3、`replay-period` 4/4，open 0、RED 0。这是既有引用可解析，不是候选矩阵已覆盖的证明；候选第 1、3 行由 root 绑定。 |
| 邻接浏览器回归 | `npm run journey -- e2e/recording-daily.spec.ts e2e/replay-period.spec.ts e2e/recording-orders.spec.ts --retries=0`，run `ff2f6a17-3903-4968-8c7b-93de1f4bd68c` | exit 1，3/4。旧片缺日线回落、实录挂撤、开盘周/月均绿。旧 `recording-daily.spec.ts:153` 要求第 1 步展示第 2 步 `买入 500股 @10.00`；现在展示「第 2 步操作 · 跳转查看」。**旧测试未改，请 root 对账。** |

最终 run 使用指定冻结源 `CHART-FILL-MARKS-01/.runs/run-61a3197a-cbac-4302-afc4-abef0c74e4d1/tdx-snapshot`，复制后截止日 2026-09-16，快照清单 SHA-256 `45944e051eda6cb2d004d2213797d59966d21fe1a7c30da728c8cde64e5d72a6`。正式训练库、生产 web/dist、包和远端均未使用。

三条旅程的数据来源不同：①合成已校验 gzip，两笔同日成交、挂单交错完成、前后检查点顺序不同的订单（pending→filled/cancelled，另含 expired/rejected 展示样本）；②旧 v1 gzip 缺字段、非法可选理由、暂停缺口，以及新片零订单、无任何检查点；③隔离库实际创建 300857 开收训练，调用 `/trade`、`/orders`、`/next`、`/cancel`，由 Recorder 采集真实快照，再 gzip 导入真实页。第三条证明消费了生产者返回形状，不代替 B 的训练页输入测试。第 1、3 条在打开录像前封锁页面 API；回放过程观察到 0 次业务 API 请求。成交笔记哨兵未被显示或覆盖。

**失败保留**：首次冻结源路径录入错误（run `7294a5f6…`）；首次导入未等库就绪（`2a3bbe23…`），后改为等待文件输入可用；真实 API 夹具一度把创建返回的 meta 当账户快照（`c27dae5f…`），改为 GET 训练快照，未改产品或放宽断言。Windows 在 `tdx-snapshot.partial-*` 同目录 rename 时多次 EPERM（`c84bc2cb…`、`ed02385c…`、`abb59445…`、`d4db6315…`、`622dec65…`、`9a375dac…`），这些 run 未开始浏览器验证。后续使用进程内有界重试：只重试同目录本次行情临时目录发布时的 EPERM，最多五次；不改运行器文件、数据库、断言或浏览器重试设置。日志与首次失败未覆盖。

**可区分的回归**：若把未知 orderType 默认为 limit，`AC-A: side and order type are independently optional…` 当场失败；若按完成顺序捡临近 started、按数组位置找订单，倒序提交理由的单测和订单 19/21 的 Edge 断言会失败。若把 absent 当 `[]`，旧 v1 与新片零单的互斥断言会失败。

工作树 SHA-256 前 16 位：`dailyReplay.ts C444A236AF4049F4`、`SessionReplay.vue DEE32330E5295BBC`、`ReplayCheckpointFacts.vue 9BBCDCEE67C7513C`、`replay-facts-ac.spec.ts 75C8F2435EE7031C`、`replay-facts-ac.test.ts 9025BA656CA4656F`、`replay-facts-ac.fixture.ts EDE294C53C1B5CF2`。只写 A/C 和只读接线资产；根卡、共享矩阵、索引和提交不属本 worker。

## 未验与交接

未做全量 journey、真实旧用户录像库迁移、RANGE v3 全链路、安装包、发布或人工验收。未用真实撮合产生 expired/rejected，这两种状态只查显示；D 的校验、续录和编解码收据独立。深浅主题截图是复核材料，不代表用户验收。文档门禁与候选矩阵、共享契约及索引由 root 收口。

文档只读复核：首次 docs:check 因共享 status 过期 exit 1；本报告落盘后重跑 npm run docs:check＝exit 0（197 条建议性 warning），npm run docs:impact -- --base f242a48 --task REPLAY-FACTS-02＝exit 0，A/C 两个既有源码文件 git diff --check＝exit 0。本 worker 未重生成 status。
