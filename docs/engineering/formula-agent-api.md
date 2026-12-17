# 公式校验/求值 agent 接口（本地只读）

> 2026-11-30：在 `task/M9-ACCEPT-HOLD` 以 `v1.3.9@9215b88` 为基线恢复公式开发；公开的 v1.3.9 不含公式功能，原 C2 候选不是本轮验收包。 见 M9-RESUME-01。

> 适用：M9-04A 服务端契约（M9-04D 文档化）；供 DeepSeek/codex 等本机工具在生成通达信公式后校验与试算。
> **只读边界**：这些接口不写训练、成交、画线、录像、账户，也不下单；公式库 CRUD 只改公式库本身。
> 服务只监听本机回环地址（Host/Origin 校验见 server README「本机 HTTP 边界」），不是远程 API。

启动：正常启动训练器（默认 `http://127.0.0.1:8787`；端口被占用时启动器会回退，`GET /api/health` 的 `launcher.port` 可确认）。CI/隔离环境请用实际端口或 `--base`。

## 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /api/formulas | 公式库列表（含 builtin/futureFunctions/enabled/parameters/dialect） |
| GET | /api/formulas/context | 图表证券上下文：`trainingId` 或 `code` 二选一；不缓存 |
| POST | /api/formulas/validate | 校验源码和独立参数定义，静态标记未来函数，不执行、不写库 |
| POST | /api/formulas/evaluate | 只读求值：训练上下文（trainingId）或 TDX 日线（code）二选一 |

### POST /api/formulas/validate

请求例：`{"source":"MID:MA(CLOSE,N);","parameters":[{"name":"N","min":2,"max":60,"defaultValue":3}]}`。`source` 是不超过 20000 字符的非空字符串，`parameters`、`dialect` 可选。`dialect` 是旧库兼容字段，界面不再提供选择，省略时使用默认方言。版本未知返回 400，校验本身不需要行情。用参数时不需要把缺省值写进源码。只读校验不替代保存时的旧参数引用检查。换行只是布局，报错位置仍指原文；`ok:true` 不证明库里存在被点名的辅助定义，也不证明训练已披露所需数据。

- 成功返回 `200`。以上请求的响应示例：

```json
{
  "ok": true,
  "futureFunctions": [],
  "warnings": []
}
```

- 语法/词法错误：`200 {"ok":false,"error":{"kind":"lexer|parser","message":"语法错误（第 1 行第 12 列）：…","line":1,"column":12},"warnings":[]}`
- 参数定义的值或语义非法：`200`，`ok:false`，`error.kind: "runtime"`；不读取行情。
- 空源码/请求形状错误/超长：`400 {"error":"..."}`

### POST /api/formulas/evaluate

请求字段（至少一组数据来源）：

| 字段 | 需求 | 说明 |
|---|---|---|
| source | source/formulaId 二选一 | 直接给源码（≤20000 字符） |
| formulaId | 同上 | 用公式库中已保存的源码、参数和方言；此模式传 `parameters` 或 `dialect` 会返回 400 |
| dialect | 仅源码模式可选 | 旧库兼容字段，界面不再提供选择，省略时使用默认方言 `trainer-legacy`。兼容 `tdx-a-share-v1`；未知版本、显式 null 均返回 400。不同辅助式按各自保存的方言。混合引用保留真实输入轴：只有月柱不能通过旧式包装取日明细；求值返回 `ok:false` 及具体原因，不返回假数值。 |
| draftId / draftName | 仅源码模式可选 | 草稿身份。`draftId` 指被编辑行，`draftName` 指这次试算名称；给 ID 未给名称则沿用保存名。新建具名草稿只传名称。试算从临时辅助库移除旧 ID 并放入草稿，不写库；名称碰撞 409、ID 不存在 404、与 `formulaId` 混用 400。两项都省略是匿名源码模式。 |
| parameters | 仅源码模式可选 | 声明数组，每项 `name`、`min`、`max`、`defaultValue` |
| parameterOverrides | 可选 | 本次试算值，例如 `{"n":2}`；不区分参数名大小写，不允许未知或重复参数、越界或非法值。不更新公式库 |
| trainingId | trainingId/code 二选一 | 训练上下文：按推进日截断→复权→聚合（`trainingBars` 唯一链路） |
| code | 同上 | 独立证券：读 TDX 日线最近 N 根，**不复权**（dataSource.note 显式声明） |
| timeframe | 可选，默认 1D | 1D/1W/1M；独立证券仅 1D（非 1D 返回 400） |
| limit / bars | 可选，默认 500，范围 10~2000 | 返回最近 N 根；训练上下文受既有 840 可见+250 暖机上限约束，超额时 warnings 说明 |

响应成功：

```json
{
  "ok": true,
  "outputs": [{ "name": "MA5", "style": {}, "data": [null, null, 12.3, 12.5] }],
  "bars": [{ "date": "2026-01-05", "timestamp": 1767571200000 }],
  "futureFunctions": [],
  "warnings": [],
  "dataSource": { "kind": "training|tdx", "note": "训练上下文：已按推进日截断→复权→聚合（trainingBars 唯一链路）" }
}
```

- 运行期错误：`200 {"ok":false,"error":{"kind":"runtime","message":"运行错误：…"},"warnings":[],"dataSource":{...}}`

成功或求值错误的响应均有 `dependencies: { items, firstMissing, complete }`；单纯 `/validate` 不求值，没有这个报告。每个 item 包含 `field`、`axis`、`origin`（`root`/`helper`）、`kind`（`data`/`drawing`）、`state`、`purpose`、`source` 和 `reason`。`available` 是本步有来源；`unavailable` 是本步缺少；`unsupported` 是本引擎未接入；`unverified` 是默认方言能读取但不能证明历史归属；`undetermined` 是静态信息不足。`complete` 说明已知依赖图能否完整展开，不说明公式已算出、也不是全通达信覆盖率。遇到无法静态判定的提供器、未注册辅助式或循环会为 `false`，不把同名库里猜出的字段列为事实。只绑定固定实参的位置会列出源码字面提及，但不会展开实参里的辅助公式。例如 `FINANCE(HLP.X())` 是非法编号；若先写 `N0:=HLP.X();`，赋值会实际执行辅助式，两者不是同一条求值路径。

普通训练的 `/context` 携带训练观察记录中的 `market`；独立证券用 `sh/sz/bj` 加六位代码显式指定市场。裸码仍可定位原有行情路径，但响应不把自动选择的市场当作证券身份凭据。例如 `sz000001` 可求主板类型；`sh000001` 和无市场的 `000001` 在旧库兼容方言中均报缺 `FINANCE(3)`。独立证券目录名称只匹配同代码、同市场。依赖项目的 `available` 表示可按官方号段求值，并不等于目标客户端已出具对照值。同轴、同来源层级且同可用状态的辅助式仍显示一行；若两种方言的判定依据不同，同一行同时列出两项，不随声明顺序覆盖，重复引用不重复列出。不可用项的静态原因不回显实际证券代码。

`firstMissing` 为求值现场的数据/未接入能力标识，或 `null`。例如 `P0:=41; X:FINANCE(P0);` 的静态项是 `FINANCE(表达式)`，实际阻断是 `FINANCE(41)`；`FINANCE(C)` 和 `FINANCE(REF(C,1))` 的编号来自行情，无论序列是否横盘都报参数错误，不把第一个非空值套到全窗。`FROMOPEN(1)` 是错参，合法的 `FROMOPEN` / `FROMOPEN()` 才会报缺时钟。非法固定实参或只有指数某日为空不伪造首缺项。客户端不可用请求体指定身份可见性或给历史行情补行业、证券名或时钟。
- 业务错误：`400/403/404/409/422/503` + `{"error":"中文人话"}`；快照失败另带下述 `code`。
- 输出线与 bars 等长；NaN/Infinity → null。`#周期` 用被调定义自己的缺省值；`"ScaleLine.值"(2)` 或 `ScaleLine.值(2)` 在当前轴上按声明顺序绑定位置参数，不修改保存值。父级的试算参数不会自动传给子公式，调用者可以显式传入。

### 训练时点与遮蔽

- 运行中只接受活动训练的 `trainingId`。独立 `code` 求值/上下文和其他训练返回 `409`，不可绕过当前进度。读取期间训练日期或开收盘阶段已变更时返回 `409`，请按新时点重试。
- 绑定快照不可用时，试算与训练证券上下文不读现势行情，沿用图表的状态和业务码：`409 TRAINING_SNAPSHOT_MISSING` / `TRAINING_SNAPSHOT_CORRUPT` / `TRAINING_SNAPSHOT_MISMATCH`，侧车不可读为 `503 TRAINING_SNAPSHOT_UNAVAILABLE`。公式接口不附 `facts`；遮蔽局的试算只返回通用中文原因与业务码，证券上下文仍是 `403`。旧局没有快照 ID 时保留既有读取路径，不补绑。
- 训练上下文响应携带 `observation: {trainingId, currentDate, currentPhase}`；行业指数日线逐条限制：开盘排除当天、收盘允许当天，文件乱序时也不返回后续记录。独立模式继续返回未截断的最近可读行业日线；行业数据不可读时指数为 `null`，附原因。`HY_INDEX*` 只认日线轴：直接在周/月线试算，或经 `#WEEK` / `#MONTH` 进入辅助公式调用，会得到 `200`、`ok:false` 的运行期提示。`#DAY` 是原轴引用，不会把周/月轴变回日线。
- 运行中的盲训及任一随机模式不返回证券上下文（context `403`）；求值不注入证券名称、代码、行业等。隐藏时间的运行局，日/周线在求值前平移日历，`DATE` 与返回 bars 都使用同一套遮蔽日期；`timeframe: 1M` 暂返回 `403`，不返回月线公式输出或 bars。已结束且无其他活动训练时，按揭晓态正常求值。
- 隐藏时间时，`timeframe: 1D` 中的 `#WEEK`、`#MONTH` 仍按遮蔽日历计算，可能与直接周/月 K 不同。训练图表 API 不返回实际分组映射；直接 `1M` 求值的 `403` 不变。

## CLI：scripts/formula-agent.mjs

```bash
node scripts/formula-agent.mjs list [--base URL]
node scripts/formula-agent.mjs validate --source "MA5:MA(CLOSE,5);" [--base URL]
node scripts/formula-agent.mjs evaluate --source "..." --code 600519 --limit 120 [--base URL]
node scripts/formula-agent.mjs evaluate --formula-id 12 --training-id 3 --base http://127.0.0.1:8787
```

- 默认 base=`http://127.0.0.1:8787`，可用 `--base` 或 `TRAINER_BASE_URL` 覆盖；只读（无写接口）。
- stdout 为 JSON；`ok:false` 或请求失败时退出码非 0，stderr 打一行人话（如「公式校验失败：语法错误（第 1 行第 12 列）：…」）。
- `--timeframe 1D|1W|1M`、`--limit 10..2000`；`--source` 与 `--formula-id`、`--code` 与 `--training-id` 分别互斥。

CLI 的 `validate` 和以源码 `evaluate` 支持 `--parameters JSON`；`evaluate` 支持 `--overrides JSON`，例如 `--overrides '{"n":2}'`（PowerShell 单引号），不会保存试算值。以 `--formula-id` 试算时只能传 `--overrides`。没有参数的调用无需改动。为兼容旧库，源码模式的 `validate` / `evaluate` 仍接受 `--dialect tdx-a-share-v1`，省略时使用默认方言；`list` 和 `--formula-id` 不接受方言覆盖。

例如 `node scripts/formula-agent.mjs evaluate --code 600519 --source "手数:VOL;日期码:DATE;" --dialect tdx-a-share-v1`。试算独立证券只用本地日线；训练运行中仍必须改用该局 `--training-id`。

## curl 示例

```bash
curl -s http://127.0.0.1:8787/api/formulas
curl -s -X POST http://127.0.0.1:8787/api/formulas/validate \
  -H "Content-Type: application/json" -d '{"source":"MA5:MA(CLOSE,5);"}'
curl -s -X POST http://127.0.0.1:8787/api/formulas/evaluate \
  -H "Content-Type: application/json" -d '{"source":"MA5:MA(CLOSE,5);","code":"600519","limit":120}'
```

## 内置示例

启动时幂等写入 3 个内置示例（builtin=1，UI 显示「内置」徽标，禁止改名/改源码/删除）：`WEEK_MACD_SUB`（周线 MACD 跨周期）、`MA_BULL_MAIN`（MA5/10/20/60 主图）、`MACD_CROSS_SUB`（DIF/DEA 金叉 B1）。默认 `enabled=false`，避免开箱改变既有图表布局；可在设置 → 公式指标中查看、预览并保存启停状态；接口为 `PUT /api/formulas/:id {"enabled":true}`（停用传 `false`）。
