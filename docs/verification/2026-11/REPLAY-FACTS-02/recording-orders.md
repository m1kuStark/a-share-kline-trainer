# D：逐检查点订单状态

2026-11-24，工作树 `.control/worktrees/REPLAY-FACTS-02`，分支 `task/REPLAY-FACTS-02`，基线及当轮 HEAD `f242a4836202ba56bc73c468239f83a7972c25ff`。以下只证明 D 的源码候选，不代表 UI、整包或用户验收。

## 给视图 writer

`import { checkpointOrders } from '../recording/checkpointOrders'`；签名 `checkpointOrders(snapshot: TrainingSnapshot | null): readonly OrderView[] | null`。传当前步解码的 `state.training`。`null` 表示无快照或未录订单，`[]` 表示录到零条。不要直接用 `.orders.length` 分辨旧片；已有调用者仍能从旧快照读到兼容的 `orders: []`。

逐行按 `order.id` 关联；`reason` 是用户提交原话，`statusReason` 是系统结果。`filledTradeId` 是数据库成交行 ID，不是录像成交 `seq`。侧栏展示仍须遵循当前步／沿用快照与盲态边界；此模块不查行情、笔记或未来步骤。

## 存储合同

- `training.orderSnapshot` **缺字段**表示未录；数组（含空数组）是当时观察到的整表；`{ checkpoint: i }` 只允许引用更早检查点中、同一 `metaRef` 下的实体数组。拒绝自引用、未来、悬空、非整数、引用链、跨元数据。解码复制给调用者，不能反向修改原片。只从当前训练快照取数，不通过挂撤事件补单。
- 同元数据下连续相同的非空整表只写一跳引用；一旦订单有变化就写一份新整表。取舍：大量订单同时变化时不做逐单差量。订单属于原有 **checkpoint 记录行**，由 `counts.checkpoints` 计数。`save` 校验追加后缀，事务不改旧行；`load` 重组校验；`restore` 从尾检查点恢复去重锚点。DB 仍为 v2、无新 store。
- 新 v2/v3 校验订单字段、同训练 ID、订单 ID 唯一、日期/阶段、成交字段。已知当前时间时拒绝尚未发生的创建/成交；预先确定的到期日可以在未来；盲态没有截止日时不猜日期。暂停缺口不合成订单事件。RANGE 保持 v3，不新增 `order.fill`。
- 旧 v2 无该字段时不补事实。旧 v1 保持原校验口径：可核实的显式整表（含 `[]`）迁移保留；缺字段或无法验证的历史订单扩展标未录，不据此拒绝整支旧录像。新片的坏表／坏引用则拒绝。

## 机器收据

环境：Windows / Node 24.15.0、Vitest 4.1.12；所有订单和行情均合成。录制回归使用临时 `TRAINER_DB`，上下文测试另建自己的临时 SQLite；原生浏览器验证使用全新非持久上下文和随机命名的 IndexedDB，不访问训练服务或用户库。

| 检查 | 结果 |
|---|---|
| 基线 RED：`node node_modules/vitest/vitest.mjs run server/test/replay-facts-order-checkpoints.test.ts --reporter=dot` | exit 1，5 失败：实际 gzip 读回空表、展示 helper 不存在、引用缺失、坏单未拒；IDB 夹具最初只泵一次事务而超时。修正夹具驱动与暂停/恢复成对事件的预期后，独立 RED 得到 `[[],[],[]]` 而非 filled/pending/pending（exit 1），不是超时。另一次准备命令误用本机不存在的 `python`，未改文件；改用 PowerShell 完成。 |
| 旧 v1 宽容性 RED：专属用例 `-t 'legacy v1'` | exit 1，旧可读片因非法可选 `side` 被整片拒绝；迁移只排除该检查点的不可信订单表后通过。 |
| D 定向：`node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts server/test/replay-facts-order-checkpoints.test.ts --reporter=dot` | exit 0，6/6。实际 gzip 魔数 `1f 8b`；损坏引用亦以真实 gzip 送进口；源字段正反跳读与复制隔离、明确零与未录、五状态、已知开盘时排除同日收盘事实、盲态、恢复和 RANGE 均有断言。 |
| 录制回归：`$t=(Get-ChildItem server/test/recording*.test.ts).FullName; node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts --maxWorkers=3 --reporter=dot server/test/replay-facts-order-checkpoints.test.ts @t` | exit 0，26 文件、441/441（含定向 6，不叠加）。覆盖增量 storage/removal、recorder/restore、文件/资源校验、v1/v2/v3、挂撤、回放、集合与临时库上下文；收藏清理的故障注入产生预期 stderr。 |
| 原生浏览器：`node server/test/helpers/replay-facts-orders-edge.mjs` | exit 0，Edge `154.0.4258.37`。用生产 recorder/storage 关闭旧连接，换实例恢复并保存；两个重复检查点都只引用实体 #1；再开连接，浏览器压缩/解压，按 #4→#1→#0 实读 cancelled→pending→空。直接破坏持久行 #1 让其指向 #4 后，原生库 load 拒绝：`checkpoints[1].training.orderSnapshot 必须只引用更早的检查点`。仅有 pause/resume 两对事件。 |
| `npm.cmd run typecheck:web`；`git diff --check -- <D 的已跟踪文件>` | 各 exit 0；类型检查是共享工作树当时的状态。 |
| `check-binding.mjs --repo . --matrix <harness>/matrix/recording-order-actions.yaml --strict --include-untracked` | exit 0；现有 CAPTURE/BUSINESS-VIEW/BACKCOMPAT 共 3 行可解析，open=0、RED=0。旧行不是新状态表的 L2 证明。D 新用例在 `replay-facts-order-checkpoints.test.ts`，共享矩阵绑定留 root。 |

`npm.cmd run docs:check`：exit 1，1 error / 197 warnings；唯一 ERROR 是共享 `docs/status.md` 生成区已过期，不是 D 收据断链。按分工未执行 `docs:status`、未修改共享状态。

**语义抽检**：若解码改回固定 `orders: []`，实际 gzip 的反向跳转、IDB 续录和原生浏览器的 pending/cancelled 检查均失败。若去掉引用时间边界，定向用例的 self/future 及原生损坏行应被接受，拒绝断言失败。未改撮合、训练页、回放页、`dailyReplay.ts`、共享卡/矩阵、台账/状态；没有提交、推送或发布。没有使用私人历史片、没有做 UI 人工签字。

D 文件 SHA-256（不含本收据与其他 worker 文件）：

```text
18e6126e23e5e4f355d27bad9dc907982521fcb23ca12e4db2a10b166feda77f  web/src/recording/checkpointOrders.ts
81960ae4b2d25fa3599239366456aa44a0123d7fc03c5753844043a271ed409d  web/src/recording/compactCodec.ts
284dba5cdf92ebde2c2f90b1a052bbf3482d3159118da8465864dc9fcfc9ed42  web/src/recording/compactRecorder.ts
e7ca69805f86f2c08ec7032097e09dc9b50a929c2f02a936b8b173fbcdcde5a4  web/src/recording/compactStorage.ts
92e89079ed48b5173c3b9e0b616ace880a5562bed8b6ccad582fe075a936c64b  web/src/recording/compactTypes.ts
bc751696139d6022734071e5ef31d487fa0f136d5346496d45fe694d05fcdf86  web/src/recording/compactValidation.ts
a56641f65f3a975f54051d8304a5191bfeb331946be5d0adf5f5cec52cce2ac6  web/src/recording/validation.ts
e5947bfbd124cebc1d7a5721e105f33d289ab938b11ddd190f74e28bb6d7d84c  server/test/replay-facts-order-checkpoints.test.ts
9137aacfc9a678468941a8c81b773582b8c809c0548d5992ac9e62ebabdf2934  server/test/helpers/replay-facts-orders-edge.mjs
```
