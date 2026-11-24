# CHART-SPACE-02｜逐笔笔记的迟到响应

2026-11-25，基线 `f589b12`，在含未提交改动的候选工作树验证。**两处竞态均已复现并修复。** 本轮只改 `TradeMarkerDetails.vue` 的笔记状态、新增 `e2e/chart-space-note-races.spec.ts` 和本收据。详情模板与样式按文本对比不变；未改服务端、回放数据、日期展示或图表布局。

## 修了什么

| 响应到达时的操作 | 修前真实 Edge（RED） | 修后真实 Edge（GREEN） |
|---|---|---|
| 第 1 笔 GET 未返回，在同笔输入新稿 | 新稿变回「已保存的旧稿」；GET 失败回退时变回「断网时的旧缓存」 | 两条路径都保留新稿；没有点保存，服务端仍是旧稿 |
| 保存第 1 笔，收到成功响应前切到第 2 笔并编辑 | 本地两键实际为 `[null, 第二笔未提交草稿]`，第 2 笔的固定状态从 true 变 false | 缓存为 `[第一笔已提交, null]`；第 2 笔仍选中、仍固定，草稿可见，没有错误提示 |
| 第 1 笔 PUT 失败时已在第 2 笔编辑 | 第 2 笔出现不属于它的保存错误 | 第 2 笔不报错、不解固定；两笔均未新增缓存或服务端笔记 |

加载、用户编辑和保存各自推进笔记版本；只有版本仍有效的响应能更新草稿、错误提示或面板固定状态。成功保存即使晚到，仍把**点击时的文本**缓存到**点击时的笔**。失败不写缓存。另设正对照：同笔提交 4001 字由真实服务端拒绝，仍显示错误、保留草稿和固定状态；改短后重试成功，缓存和服务端一致，正常解除固定。

## 实跑收据

三轮均使用系统 Edge（`msedge`）、一个 worker、零重试；每轮独立服务、动态端口和 `.runs/run-…/trainer.sqlite`。`TDX_ROOT` 使用冻结的 `CHART-FILL-MARKS-01/.runs/run-61a3197a-cbac-4302-afc4-abef0c74e4d1/tdx-snapshot`；三轮运行快照的 `snapshot.json` SHA-256 一致：`45944E051EDA6CB2D004D2213797D59966D21FE1A7C30DA728C8CDE64E5D72A6`。

| 运行 | 命令（候选根目录） | 结果 |
|---|---|---|
| [RED，11662](../../../../.runs/run-86484491-632f-450a-b7f5-a7a920cfd0cf/artifacts/journey.log) | `npm run journey -- e2e/chart-space-note-races.spec.ts --retries=0` | 改产品码前，四个反例 4 败，exit 1。失败值见上表，不是环境超时。 |
| [GREEN 与相邻回归，7632](../../../../.runs/run-62fba1d4-e3d5-4f63-b855-d6efd5a8af3f/artifacts/journey.log) | `npm run journey -- e2e/chart-space-note-races.spec.ts e2e/chart-space.spec.ts e2e/fill-marker.spec.ts --retries=0` | 9/9，exit 0（原四个反例、两档尺寸下笔记保存／重开／刷新、三个既有成交标记与回放用例）。 |
| [最终笔记文件与只读回放，12786](../../../../.runs/run-0b78fcc3-7265-461f-b04e-d4063bc278ce/artifacts/journey.log) | `npm run journey -- e2e/chart-space-note-races.spec.ts e2e/trade-marker-details.spec.ts --grep 'note GET\|note PUT\|note save\|DETAILS-replay-no-future' --retries=0` | 6/6，exit 0。再次执行四个反例，新增本笔失败／重试正对照，既有离线回放退步无未来、无业务写请求也通过。 |

成功响应通过 `route.fetch()` 访问真实隔离服务，再控制交付顺序；仅离线回退及异笔失败分支使用定向 503。各笔服务端结果经独立 HTTP GET 核对，另外只读查询三轮 SQLite：异笔延迟成功用例的 `training_id=3` 均只有 `(seq=1, 第一笔已提交)` 一条，`seq=2` 无行。修前的问题是客户端草稿、缓存和反馈错归，不是数据库串笔。

- `npm run typecheck:web`：exit 0。`node node_modules/vitest/vitest.mjs run server/test/trade-marker-details.test.ts server/test/trade-notes.test.ts`：14/14，exit 0。
- 产品文件修前／修后 SHA-256 前缀：`0A4BE1E531D53899` → `6EC66A6C3F9FF4BB`；最终 E2E 文件：`ABB229495CC9FF33`。原四个断言未弱化；正对照是追加用例。
- 共享 `chart-fill-marks` strict binding 开工时仍报三个旧测试名悬空（exit 1）；本轮不写共享矩阵或台账。可绑定本文件的前四个竞态用例及第五个正对照，测试名见最终日志。
- 未验：多窗口对同一笔同时写入、全仓 Journey、桌面安装和人工验收。遮挡、盲态日期和视口边缘由另一写集处理，不在本轮裁决中。未提交。
