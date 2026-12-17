# 后端

Fastify 提供行情、训练和画线 API，SQLite 保存业务记录及数据缓存。当前仍由 `api.ts` 直接编排多个模块，尚未实施服务层拆分。

| 要做什么 | 入口 | 何时继续读 |
|---|---|---|
| 修改接口或错误响应 | [api.ts](./src/api.ts) | 涉及训练读 [train](./src/train/README.md)，刷新读 [data](./src/data/README.md) |
| 修改日线刷新、失败恢复或来源选择 | [data](./src/data/README.md) | 涉及文件格式、目录或权息缓存时读 [tdx](./src/tdx/README.md) |
| 修改推进、交易、结算或账户 | [train](./src/train/README.md) | 产品口径以 [训练规则](../docs/specs/training/rules.md) 为准 |
| 修改 TDX 解析、聚合或复权 | [tdx](./src/tdx/README.md) | 涉及训练可见区间时补读 train 生命周期 |
| 修改画线保存或旧库兼容 | [drawings.ts](./src/drawings.ts)、[db.ts](./src/db.ts) | 同时核对 [图表交互规格](../docs/specs/chart/interaction.md) 与前端保存调用 |
| 修改公式库/公式校验/只读求值 | [formulas](./src/formulas/api.ts) | M9-04A：SQLite 公式库、通达信文本导入、只读 validate/evaluate；引擎 bundle 构建见 [scripts/build/formula-engine-bundle.mjs](../scripts/build/formula-engine-bundle.mjs)，引擎唯一来源 web/src/formula-engine |
| 读取录制版本/规则/权息 | [recording-context.ts](./src/recording-context.ts) | 只读GET，权息截止训练可见日，禁止返回TDX路径；[合同](../docs/engineering/recording-contract.md)、[便携版元数据](../docs/engineering/public-source.md) |
| 修改启动或配置 | [index.ts](./src/index.ts)、[config.ts](./src/config.ts) | 环境变量为 `TDX_ROOT`、`TRAINER_DB`、`HOST`、`PORT`；启动可通过 `OPEN_BROWSER=0` 关闭自动打开浏览器 |
| 选择验证范围 | [验证协议](../docs/engineering/testing.md) | 真实数据验证命令见 [scripts](../scripts/README.md) |

所有 npm 命令在仓库根执行：开发 `npm run dev:server`，测试 `npm test`，编译 `npm run build:server`。`server/` 没有独立 package.json。

## 退出协调会话登记（EXIT-SESSION-RACE-01）

`/api/lifecycle/session` 按**窗口维度幂等**：客户端每次登记带 `windowKey`（顶层窗口身份）与 `instanceId`（本次文档），服务端以 `windowKey` 为主键维护 `windowKey → sessionId` 索引。

- 持有租约的窗口用同一 `windowKey` 重复登记 → **返回同一会话 ID**，并换发会话令牌（旧文档的令牌随即失效）。刷新竞态（服务端已登记、页面还没收到回包）因此不会再在活跃集合里留下"幽灵页面"，退出协调不会一直等一个永远不会来确认的页面。
- 幂等键只标识窗口，**不承载权限**：会话令牌始终由服务端随机签发。
- 同时登记在不同 `windowKey` 下的是不同会话：多窗口退出协调语义（每个窗口各自确认）不被幂等键破坏。
- 租约争用时客户端把原键作为 `reclaimWindowKey` 上报。原会话从未心跳（`confirmed !== true`）或持有者已声明离开（`released === true`），就回收并复用其 ID；原会话已心跳且未离开，则保留其 ID 和窗口索引，为复制页新建会话。新建和回收都先检查目标键：若它已指向另一个仍存在的会话，就签发未占用的新键，不覆盖原索引。响应的 `windowKey` 是实际登记键；客户端通过 `applyEffectiveWindowKey` 存下换发的键，之后刷新沿用它。
- `POST /api/lifecycle/unregister` 是页面卸载时的**尽力注销**（辅助手段）：必须能证明"我仍是持有者"（`instanceId` 存在且等于会话当前持有实例），否则一律不动——旧文档的注销可能早于继任文档的登记到达，删掉会话会让继任文档另建会话，同窗口复用同一会话 ID 的保证就失效了。即使满足条件也只**标记离开**（`released`）而不删除：会话 ID 与窗口索引都保留，继任文档登记时仍能接管同一会话 ID。已声明离开的会话不再计入活跃页面，不会阻塞退出协调；兜底仍是活跃窗 GC。

登记协议版本 `LIFECYCLE_CLIENT_PROTOCOL = 3`：旧代际页面不带 `windowKey`/`instanceId`，一律 426 拒绝并提示刷新（沿用 PORT-GHOST-SESSION-QUIT 的处置）。

回归：`server/test/api.test.ts` 的 lifecycle 组（幂等登记与卸载注销），浏览器侧见 [exit-session-race.spec.ts](../e2e/exit-session-race.spec.ts)。

## 本机 HTTP 边界

[index.ts](src/index.ts) 在路由执行前检查 Host、Origin 和 Fetch Metadata：仅接受明确的回环 Host；存在 Origin 时必须与请求地址同源；存在 `Sec-Fetch-Site` 时仅接受 `same-origin` 或 `none`。外站读取、写入和预检返回 403，不授予 CORS 权限。无这些浏览器头的本地脚本仍可调用，setup/control 的令牌检查保留。

Vite 的普通 `/api` 同源代理保留原 Host/Origin，因此可用；受控重启等 setup/control 路径继续遵守其独立守卫，调试时从服务端同源页面操作。此边界不是用户登录，也不授权把服务部署到公网。真实服务回归见 [local-request-guard.test.ts](test/local-request-guard.test.ts)，浏览器证据见 [local-origin.spec.ts](../e2e/local-origin.spec.ts)。

## 独立预览取数（V14-PREVIEW-02）

独立预览是与训练完全解耦的只读路径：不读训练状态、不用训练快照、不回落训练已披露行情，训练进行中（含盲训与随机模式）同样可用。行情取该证券全部历史日线并**前复权**（V14-PREVIEW-MERGE-01：基准日＝本机该品种最后一根日线；权息缓存不可读时不阻断，按库里已有事件复权，无事件即恒等），周/月由同一份日线经 [kline.ts](src/tdx/kline.ts) 的 `aggregateBars` 聚合，不另建聚合实现；训练页预览与挂图仍只用当前训练已披露行情，行为不变。

| 入口 | 口径 |
|---|---|
| `POST /api/formulas/preview` | [formulas/api.ts](src/formulas/api.ts)。`code` 必填，公式由 `source`/`formulaId` 给出，`timeframe` 取 1D/1W/1M，省略 `limit` 即全部历史；传 `trainingId` 或 `observation` 一律拒绝。响应是 `axis{dates,count,totalBars,truncated,firstDate,lastDate}`＋`outputs[].data` 数值数组＋`dataSource{kind:'tdx-independent',timeframe,totalBars,returnedBars,truncated,windowed}`，另带 `dependencies` 与 `warnings`；不含 `bars`，不夹带 OHLCV。 |
| `GET /api/kline/:code?scope=independent` | [api.ts](src/api.ts)。独立预览画 K 线用的 OHLCV，复用既有接口，未新增第二条读本机日线的路径。默认前复权（V14-PREVIEW-MERGE-01），与公式预览同一价格基准；返回 `independent:true`＋`totalBars`/`returnedBars`/`windowTruncated`。不带 `scope` 的既有口径不变，训练进行中仍按原规则返回 409。 |

`limit` 必须是 1~100000 的整数，给出时取最近 N 根并自报 `truncated:true`，不得静默截断。`dataSource.windowed` 只在显式 `limit` 小于该周期全量根数时为 `true`：窗口重算会改变指标暖机起点，同一日期同一公式的数值与全历史口径不可直接比较；`limit` 不小于全量根数时窗口等于全历史，`windowed=false`。求值失败时 `axis.dates` 为空数组、`firstDate`/`lastDate` 为 `null`，`count`/`totalBars`/`truncated` 仍如实自报数据侧的根数与截断状态。独立口径下 `from`/`to` 只支持日线：周/月带 `from`/`to` 返回 400，因为按日期截日线再聚合会得到只剩部分交易日的半根柱，与全历史口径不可比。

两个入口的日期轴按同一日期键一一对应、周期聚合口径一致，悬浮窗依赖这个不变量。客户端函数在 [web/src/api.ts](../web/src/api.ts)：`evaluateFormulaPreview` 与 `fetchIndependentKline`。口径与用户拍板依据见[公式规格](../docs/specs/formulas.md)。

**公式定位诊断**：[路由](src/formulas/api.ts)的 `POST /api/formulas/validate`、`POST /api/formulas/preview` 与 `POST /api/formulas/evaluate` 在[校验或计算结果](src/formulas/evaluate.ts)上附加 `diagnostics[]`，不替代 `ok/error/warnings`、`unsupported` 或依赖报告。取数失败等无源码诊断的情形不能凭空标记某一行。服务进程可用 `TRAINER_FORMULA_NATIVE_ENGINE=0` 回到旧执行路径。

[类型](src/formulas/types.ts)包含 `code/severity/stage/revision/span/nodeId/related/message/fix`，含义见[公式规格](../docs/specs/formulas.md)。`span.source=main` 的坐标以请求 `source` 原文为准，保留前导空白、BOM 和 CRLF；`formulaId` 对应存储文本，辅助目标用自己的源码。行列一基，UTF-16 偏移零基，结束位置不含在范围内。见[接口回归](test/formula-native/routes.test.ts)。

**证券上下文里的板块名与按行诊断（V14-FORMULA-CTX-01）**：[formulas/data.ts](src/formulas/data.ts) 的 `buildStockContext` 除行业外还填 `regionName`／`conceptName`／`styleName`（读本机板块成员表，与 `INBLOCK` 同源；行业目录不可读时这三项照常提供）。板块成员表按「市场＋代码」建索引，调用点必须传本次实际读到日线的市场（训练行 `row.market`、独立取数 `parsed.market`）；未确认市场归属时概念／风格如实报缺并告警，地域名不依赖市场；一只证券属于多个概念／风格板块时取定义顺序第一个并告警。求值响应里的 `unsupported[]` 带 `kind`（`unsupported` 本机取不到／`runtime` 该行运行期出错／`downstream` 受上游影响并带 `upstreamLine`），人话文案并入 `warnings`；按行留空后求值成功，`dependencies.firstMissing` 为 `null`。

跨模块依赖见 [架构入口](../docs/architecture/README.md)；任务与阶段进度统一查 状态页。

训练图的 [公式数据源](src/formulas/api.ts) 可在日线请求中提供 `chartFrom`。它是已披露日轴首个 ISO 日期；仅用于响应投影，不改变训练截止日、复权或偏移。前端按市场和品种读取整根记录，同一品种多字段只返回一次；省略时保持原接口。见[接口回归](test/formula-chart-sources-contract.test.ts)。

新图表客户端同时发送 `observation`，沿用独立校验中的时点约束；取数前后分别核对，过期返回 409。遮蔽训练只回显已披露日期或不透明步号，不回传真实身份与日期偏移。
