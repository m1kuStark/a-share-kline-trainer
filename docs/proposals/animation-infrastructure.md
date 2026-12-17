# 动画基础设施：内核、图表宿主与角色宿主

> 状态：图表基础设施与小花猫角色宿主均已实现；角色效果清单为 `kitten-companion`。本文保留内核硬规则，并记录实际接入方式。

## 1. 为什么要先有这一层

第一个效果（训练推进时的「新 K 线」Q 弹与开盘→收盘演进）已经合入本地 main：`web/src/klinePop.ts` 自带时钟对齐、单槽取消、图层拼装与像素投影；`KlineChart.vue` 负责准入判定与挂载；`Training.vue` 只发一次性推进票据；开关是应用偏好 `trainer_kline_pop_motion`。它单独跑没问题，但第二个效果（陪伴小花猫）落地时也需要共同遵守这些共享边界：

- **时钟**：每个效果各建一套 `requestAnimationFrame`、各算一次起跑时间，同一次推进里两个效果会错帧，且都容易把等待合成帧的时间算进总时长。
- **取消**：图表层、角色层、气泡各有各的「撤层」入口时，关闭开关只能撤掉一半；连推时旧层可能挂在新柱上继续播。
- **开关**：再写一次「读系统减少动态效果」就必然踩到既有取舍——用户唯一真实环境的 `prefers-reduced-motion` 恒为开（M6-05R 已因此把数字动效改为应用开关），任何依赖系统信号的效果在该环境里等于永久关闭。
- **层管理**：图表上挂的是 DOM 层（不是 klinecharts 图元），谁负责 z 序、`pointer-events`、`aria-hidden`、撤层时机必须只有一个答案，否则第二个效果会盖住蜡烛、吞掉鼠标事件或进到录像截图里。

因此由内核与两宿主统一管理共享生命周期，具体效果只描述「画什么」。

## 2. 已验证的现状（基线 `52da93cf`）

| 能力 | 现在的位置 | 已验证方式 |
|---|---|---|
| 460ms、六帧缩放曲线（0.18→1.16→0.94→1.06→0.98→1） | `klinePop.ts` 的 `KLINE_POP_Q_FRAMES` | `server/test/kline-pop.test.ts`；`e2e/kline-pop.spec.ts` 逐帧量 `DOMMatrix` |
| 水滴与细雾颗粒（按实体大小分级、封板拉满） | `klinePop.ts` 的 `burstPlan` / `burstStrength` / `closedLimitSide` | 单测逐值；e2e 数 `kline-pop-drop` / `kline-pop-mist` 节点数 |
| 开盘＋收盘走价格演进（实体 `scaleY`、影线分段生长、头部短横条移动与末 10% 淡出） | `klinePop.ts` 的 `evolveKeyframes` | 单测锁定 origin/几何/时序；e2e 量真实矩形 |
| 只画刚新增的一根、连推撤旧层不排队 | `shouldPopKline` ＋ `feedData()` 先 `pop.cancel()` | 单测 12 组反例；e2e「第二次空格到达未结束的动画」 |
| 回放/录像/独立预览不播，效果层不进录像 | `shouldPopKline` 的 `readOnly/replayView/standalone` 门；层只挂 DOM | e2e 导出录制后断言无 `kline-pop-*` 类名；回放逐日不弹 |
| 关开关立即撤层、设置面板开着不播 | `KlineChart.vue` 的 `watch` 撤层 ＋ `animate` 门 | e2e 两次开关往返 |

这些行为是本轮抽取的验收底线：抽取只搬位置，不改数值、不改 DOM 类名、不改时序。

## 3. 分层与职责边界

总原则：**效果只描述「画什么、什么时候算完」；时钟、开关、层容器、取消语义由宿主与内核拥有。**

| 层 | 目录 | 职责 | 明确不负责 |
|---|---|---|---|
| 内核 | `web/src/fx/` | 统一时钟、单槽与稳定锚、层工厂、应用内开关/遮挡门、效果清单 | 不知道蜡烛、不知道猫、不读训练状态 |
| 图表宿主 | `web/src/chartfx/` | 把「某根 K 线」投影成像素盒、确认布局稳定、挂层与撤层、给出蜡烛配色与空心判定 | 不决定该不该播（准入谓词属于效果）、不持久化 |
| 角色宿主 | `web/src/characterfx/` | 小花猫 WAAPI 表情动作；使用内核单槽、时钟与取消 | 不触碰图表状态；不负责气泡文案、场景识别和触发频率 |

### 3.1 内核 `web/src/fx/`

- `clock.ts`：`documentFxClock(doc)` 给出 `{ now(), startAll(animations) }`。一次排演的所有轨道取同一文档时间起跑，避免 Edge 默认等到下一次合成帧才开始，把等待时间加到总时长上。时钟不可用时返回 `null`，交回 Web Animations 自行起跑（与现状一致）。
- `slot.ts`：`createFxSlot()` 是**单槽**：占不到槽位就撤旧、不排队；`cancel()` 幂等，取消待确认帧、撤层、清槽位；`busy` / `playing` 区分「已占位」与「已挂层」。`sameAnchor()` 用「窗格元素＋锚串」判断两次投影是否同一位置，供宿主决定能否起播。
- `layers.ts`：`fxLayers(prefix)` 造层。层一律绝对定位、`pointer-events: none`、`aria-hidden="true"`、`box-sizing: border-box`，类名固定 `前缀-名字`（现有图表层因此仍是 `kline-pop-*`）。
- `gates.ts`：`fxGateAllows({ enabled, panelOpen })`。`enabled` 只取应用内偏好（`appSettings` 的开关），`panelOpen` 覆盖训练默认设置面板与公式 IDE。**不读系统「减少动态效果」信号。**
- `registry.ts`：`createFxRegistry(entries)` 存效果清单（id、宿主、范围、开关键、摘要），重复 id 直接抛错；宿主与实验台都从这份清单读，避免两处各写一份名单。实验台不是独立页面：它就是「清单 ＋ 宿主的 `start/cancel`」，单独试播不得进产品入口。

### 3.2 图表宿主 `web/src/chartfx/`

- `adapter.ts`：`projectCandle(chart, date)` 读 `getDom('candle_pane','main')`、`getDataList()`、`getBarSpace()`、`convertToPixel()`，返回 `{ pane, anchor, box, y, bar, prevClose }`；锚串是「窗格矩形＋x＋四价＋格宽」的快照，用来发现布局漂移。越界（左/右/上/下超出主图）直接判不可播。`candleBox()` 负责「实体宽按 `gapBar` 奇偶取整、影线锚在 x、十字星至少一像素」；`paneBackground()` 沿祖先找第一个不透明背景；`candlePaint()` 读 `getStyles().candle` 给出方向色、边框色与空心判定（`candle_*` 类型映射阳空阴实）。这些是 klinecharts 10.0.3 的实际行为，改动要同步[依赖登记](../../web/src/components/docs/library-adapter.md)。
- `host.ts`：`createChartFxHost(effect)`。流程固定：占槽 → 微任务 → 两帧 → 重投影；两次锚一致才起播，允许一次重锚，再漂移就撤层、直显真柱（不在动画期间逐帧读布局）。起播时把 `{ clock, finish }` 交给效果，`finish` 由动画的自然结束/取消回调触发，保证槽位归还。
- 效果自己仍拥有：准入谓词（`shouldPopKline` 那类「这一次算不算新增」）、时长与曲线、颗粒与颜色用法。

### 3.3 角色宿主 `web/src/characterfx/`（小花猫已实现）

- 清单登记 `kitten-companion`，宿主 `character`、范围 `session-overlay`，开关键 `trainer_kitten_motion`。
- `CharacterFxStage.mount()` 指向侧栏咖啡按钮，`rect()` 提供该舞台的实际矩形；挂载点不可用时本次直接不播。
- `KittenFace.vue` 用 `fxGateAllows({ enabled: appKittenMotion, panelOpen: settings/formula/dialog })` 管入口。面板/弹窗打开、动画开关关闭、切换视图/训练 key、卸载时都调用同一个 host `cancel()`；忙时新启动先撤旧、不排队；重新开启不补播。
- `createCharacterFxHost` 复用 `createFxSlot` 单槽与 `documentFxClock(mount.ownerDocument)`；每段的头、双眼、耳、胸、爪、尾轨道通过 `context.clock.startAll()` 对齐起点。只由一条轨道通知自然结束，释放旧槽后再续播；取消先清回调和轨道，同时撤下活动标记，过期回调不能启动下一段。
- 小花猫共用 52 × 52 SVG 画布，气泡或悬停时以 64 px 呈现；[六表情与八段动作](../specs/companion.md)由组件与效果实现，角色宿主只负责动作生命周期，不接管气泡、场景与频率。
- `kitten-companion` / `trainer_kitten_motion` 及场景语录由陪伴功能定义；技术边界仍由五条硬规则约束。
## 4. 五条硬规则

1. **不注册图元**：效果只挂宿主 DOM 层，不调用 `createOverlay` 之类接口、不往图表实例写状态。理由是图元会进 `capture`、进入画线坐标系，并跟着图表一起缩放/重绘，肉眼不易发现；DOM 层在撤层时能被一次性清干净。检查：效果模块不出现 `createOverlay`/`overrideIndicator`/`setStyles`；录像与回放回归不需要为效果加豁免。
2. **不进录像与持久化**：效果层不带业务数据、不写训练库、不进 `capture`；本地只允许写应用偏好的开关键（`trainer_kline_pop_motion` 一类）。检查：导出录制后断言无效果层类名；`capture()` 的 bars/drawings 与无动画时逐值相同。
3. **独立预览（standalone）不播**：独立预览实例没有推进票据、不注册常驻全局监听，也不该出现效果层。检查：`shouldPopKline` 的 `standalone` 分支；预览窗内无效果层。
4. **公式 IDE 打开时不播**：门在宿主入口，`formulaStudioOpen` 为真即不播并撤层。训练中公式 IDE 本身锁定，所以这条门对当前训练推进不产生可见差异；它约束的是将来任何非训练宿主，不能因为「现在碰不到」就省掉。
5. **只认应用内开关**：不读 `prefers-reduced-motion`、不看 `matchMedia`、不加系统级逃生阀。用户环境的系统信号恒为开，读它等于把效果永久关掉；关掉的唯一入口是设置页开关，且必须立即撤层。检查：内核与两个宿主目录的源码里不出现 `prefers-reduced-motion`/`matchMedia`；开关往返的浏览器回归。

## 5. 新效果接入清单

1. **定 id 与清单**：在 `createFxRegistry` 的清单里登记 `{ id, host, scope, switchKey, summary }`；id 全局唯一，重复直接抛错。
2. **选宿主**：图表上的效果进 `chartfx`，人物/气泡类进 `characterfx`；不允许第三个宿主自己造时钟或自己挂 `position: fixed` 层。
3. **写准入谓词**：什么算「这次该播」由效果自己判断（图表侧参照 `shouldPopKline`：票据、会话、周期、镜像、只读/回放/预览/恢复/卸载）。谓词失败一律直显最终状态。
4. **实现 `play`**：图表效果拿 `(chart, projection, payload, context)`；角色效果拿 `(stage, payload, context)`。只返回一个拆除函数，不返回 Promise、不自行 `setTimeout` 收尾。
5. **层命名**：用 `fxLayers(前缀)`；同一效果的所有层共用一个前缀，撤层按前缀整组撤，不要留下孤儿节点。
6. **时钟**：所有 `element.animate()` 的轨道交给 `context.clock.startAll()` 统一起跑；不要各自 `play()` 后靠 `delay` 对齐。
7. **门**：开关与遮挡统一走 `fxGateAllows`；不要在效果内部再读一次开关或面板状态。
8. **回归**：纯函数（几何、时序、强度）进 `server/test`；真实播放、连推、开关往返、录像洁净度进 `e2e`。没有浏览器回归的新效果视为未交付。
9. **文档**：产品行为写 `docs/specs/`，实现约束写在代码附近或本文；任务卡记录 `docs_impact`。

## 6. 本次抽取的范围

- 新增 `web/src/fx/`（时钟、单槽＋稳定锚、层工厂、门、清单）与 `web/src/chartfx/`（投影适配、宿主）。
- `web/src/klinePop.ts` 改为消费这两个目录，**保留全部对外导出**（常量、几何、强度、准入谓词、`createKlinePop`）——单测与 e2e 直接 import 这些名字，改名等于改契约。
- `KlineChart.vue` 只改两处：准入条件改用 `fxGateAllows`（并入 `formulaStudioOpen`），撤层 `watch` 加入 `formulaStudioOpen`。
- 新增 `web/src/characterfx/`：角色舞台与宿主、`kitten-companion` 清单及小花猫 WAAPI 表情动作；复用内核单槽、统一时钟和应用开关，不接触图表。
- 不引入 GSAP/Rive/Lottie 或任何动画依赖；不动打赏/陪伴/问题反馈三功能、公式 IDE、新手引导。

## 7. 验证与已知缺口

- 本轮验收：460ms、六帧曲线、水滴、开盘＋收盘演进、连推只建一个层、回放/录像/独立预览不播、关开关立即撤层、设置面板开着不播；`typecheck:web`、`build`、`npm test`、`docs:check`、`docs:impact` 全绿。
- 小花猫宿主以 `server/test/companion.test.ts` 覆盖共享时钟、单槽、取消/自然结束与无挂载点；`server/test/chartfx.test.ts` 锁定宿主接线。`e2e/tip-jar.spec.ts` 和 `e2e/animation-settings.spec.ts` 覆盖真实悬停、设置关闭立即撤层、重载持久化及场景气泡；需在 Journey 环境实际运行。
- 实验台没有独立 UI；需要单独试播时用宿主 `start/cancel` 配合既有 e2e 探针，不新增产品入口。

## 8. 文档影响

- 产品行为不变，`docs/specs/chart/display.md` 的「新 K 线弹出动画」一节不改；本文只补实现分层，不替代规格。
- 目录变化同步到 `web/README.md`（原先写着「尚无独立 chart adapter 目录」）。
