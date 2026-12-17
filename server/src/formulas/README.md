# 公式库与求值（服务端）

本模块实现本机 SQLite 公式库、通达信文本导入、只读校验和求值。产品规则见[公式规格](../../../docs/specs/formulas.md)；外部调用见[只读接口](../../../docs/engineering/formula-agent-api.md)。

`formula_dialects` 只记录历史公式的兼容方言：关联行保存 `tdx-a-share-v1`，没有关联行即 `trainer-legacy`。界面不再提供选择，新建公式使用默认方言，编辑已有公式保留原值。定义和方言在同一个 SQLite savepoint 内写入，失败一并回滚；删除定义时级联删除关联行。辅助引用按被引用公式的方言求值，按保存 ID 试算不可覆盖。本次不改表结构，也不迁移已有定义。

`formulas.parameters_json` 存数组，旧库通过新增列取得 `[]`，不重建表。写接口在保存前把源码和有效参数定义一起交给同源引擎校验（部分更新保留未传字段），拒绝删除仍被源码引用的既有参数；同名绘图语句不提供变量绑定。只持久化每项 `name/min/max/defaultValue`。按 ID 试算不能换定义，只能传当次 `parameterOverrides`；以源码试算可传草稿定义。`#周期` 引用取被调公式自己的缺省值；同周期 `ScaleLine.值(2)` 按声明顺序绑定这次调用的数值，不修改其定义或父级试算值。试算不触发保存，不改变行情权限或时点。

`/validate` 与保存源码或参数共用 `validateSource`，检查语法与参数声明。校验成功返回 `ok`、`futureFunctions` 和 `warnings`。校验和保存不推断公式来源；求值后仍提示可见的恒定输出。

| 要做什么 | 入口 | 注意 |
|---|---|---|
| 增改校验/求值契约 | [api.ts](./api.ts) | 响应形状/状态码属调用合约；只读接口不得写训练/画线/录像/账户 |
| 改公式表或字段 | [storage.ts](./storage.ts)、[db.ts](../db.ts) | 走 `db.ts` 兼容迁移，不重建既有表；名称大小写不敏感唯一 |
| 改取数/上下文 | [data.ts](./data.ts) | 训练上下文必须先截断至推进日再复权聚合（复用 `trainingBars` 唯一链路）；独立证券走 TDX 日线只读并标注不复权；随机训练按 M7-01 遮蔽 |
| 改引擎加载 | [engine.ts](./engine.ts) | 唯一来源 `web/src/formula-engine`；生产加载构建期 bundle（`scripts/build/formula-engine-bundle.mjs`），dev/测试回退纯值入口；不得复制引擎实现 |
| 改文本导入 | [text.ts](./text.ts) | 只做 BOM/CRLF/首尾空白与全角告警，不改写用户公式语义 |

定向测试：`npm test -- server/test/formulas server/test/formula-library-api.test.ts server/test/formula-random-guard.test.ts`（仓库根执行）。

计算身份由服务端观察决定；`/context` 展示用的代码占位不是股票名称。`evaluateOnBars` 与挂图将同一末柱交给同源引擎的依赖检查：缺行业数据、某日缺成交额与非法参数是三种不同结果。`dependencies.firstMissing` 只从运行期结构化异常取得，不从人话错误倒推。运行编号须为固定非负整数，不把行情的首个非空值当作全窗 `FINANCE` 编号。裸指标别名与显式取线共用目录，静态展开与周期保护都尊重之前的局部定义。独立预览用当前目录，TDX 历史训练不冒用现势成员，随机/盲训与回放不披露身份。

`/evaluate` 的 `draftId`/`draftName` 仅构造本次辅助注册表：移除被编辑的旧行，再按草稿名称挂入当前源码和声明；改名不保留旧别名，自引用得到与挂图同样的环错误。未经保存不会写 SQLite。按 ID 读取的存量定义也可以发现自引用。见[接口与状态码](../../../docs/engineering/formula-agent-api.md)。

语法校验不读行情；缺线、辅助公式未注册或当前训练缺少数据，要在试算中区分。辅助公式没有启用挂图，仍可以作为依赖。

跨公式的字段单位由被引用定义决定，能不能拆周期由可用的行情决定。只有一周的部分行情也能求 `MA(VOL,1)`；只有已聚合月 K 则不能借默认方言包装取 `#DAY`。
