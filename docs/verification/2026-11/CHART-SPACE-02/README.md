# CHART-SPACE-02 · 影线外成交标记、笔记和图表空间

未提交的独立候选，`task/CHART-SPACE-02`，基线 `f589b12d741567b45b242d98ff760379a578564a`。只改 Web 图表与相关说明/测试。未写共享矩阵、台账或任务卡；未使用个人训练库、未推送/发布。其他 writer 的工作树文件不作为本任务收据。

## 11 月 25 日独立审复验（当前候选）

同一冻结 TDX 样本、系统 Edge 154.0.4258.37。下表的空间数据和所有 `final/` 产品图取自同一次正常产品套件 `run-148712a6-65f4-42ca-a011-6ef2e030a44a`；[冻结改前文件哈希](final/frozen-before-sha256.txt) 已逐一复核，未替换旧图或基线。随机时间两张图是同一冻结行情源的不同随机会话，不作同日像素对照。

| 独立审反例 | RED（旧候选） | GREEN（最终 Edge） |
|---|---|---|
| 随机时间暴露偏移日期 | [偏移日期出现在列表和详情](final/review-before-random-time.png)；无障碍名称也含 ISO 日期 | [同柱第二笔仍可选中、定位](final/random-time-masked.png)。名称、列表和日期字段均遮蔽；明确揭示后换算真日期，恢复遮蔽后列表再次不出现日历文本。保留已有双盲相对标签，不新增原生 title。 |
| 1024 下按钮盖 MA144 | [旧候选](final/review-before-controls-1024.png)：按钮底边 y=121，画布从 y=93 开始 | [移到既有顶栏](final/space-1024.png)，MA144 的 1,467.53 完整可见。没有新增图表行，宿主仍为 580 px。 |
| 右边露出半个 B2 | [实测](final/badge-edge-red.json)：972 px 绘图区，柱心 964，旧 B2 右端 972.51，仍被渲染 | [实测](final/badge-edge.json)：同一宽度、同一柱心；完整 B2 需到 973，实际不渲染。列表仍有两笔，能选中 #2。单测另锁左界、恰好容纳和 B99+。 |

**本次命令与 native exit**（不含用户验收）：

- 先 RED：[日期/图例](final/review-visibility-red-journey.txt)、[边缘](final/review-visibility-edge-red-journey.txt)、[几何单测](final/visibility-unit-red.txt)，均为 1。首次边缘用例用了主图拖拽，未把柱心移到边缘；改用产品的 Shift+← 平移后，确认越界不到 1 px 且残标仍存在，才修产品。
- `npm run journey -- e2e/chart-space-visibility.spec.ts e2e/chart-space.spec.ts e2e/chart-space-panes.spec.ts e2e/fill-marker.spec.ts e2e/trade-marker-details.spec.ts e2e/layout-fill.spec.ts e2e/m3-round3.spec.ts --retries=0`：[26/26](final/review-product-journey.txt)，[native 0](final/review-product.txt)。相邻交易/画线四项[4/4](final/review-related-journey.txt)、[native 0](final/review-related.txt)。附加 MA 设置与随机时间轴[2/2](final/review-date-ma-journey.txt)、[native 0](final/review-date-ma-serial.txt)；前两次在快照目录 rename 返回 EPERM，未进入浏览器，两个启动 native 1 均留档：[首次](final/review-date-ma.txt)、[第二次](final/review-date-ma-rerun.txt)。
- 七个相关 Vitest 文件 [101/101，native 0](final/review-unit.txt)；[Web 类型检查，native 0](final/review-typecheck.txt)。本地候选矩阵 [9/9 行可索引，native 0](final/review-binding-candidate-final.txt)。真实共享成交矩阵 [native 1](final/review-binding-chart-fill-marks.txt)（三个旧名）；共享 UIUX 矩阵 [native 0](final/review-binding-uiux-workbench.txt) 仅指 L1。`docs:check` / `docs:impact` 均因受保护的共享状态未刷新而为 [1](final/review-docs-check.txt) / [1](final/review-docs-impact.txt)。
- 本轮没有写 Euclid 的详情组件或它的笔记竞态用例；日期视图只补展示用标签，不改 `date`、`seq`、定位输入或笔记缓存键。[Euclid 的独立收据](note-races.md) 不并入上述数量。未跑全仓 Journey、安装包、读屏器或任意价域；没有提交、推送或发布。

## 看图与操作

| Edge CSS 视窗 | 同样本旧版 | 同样本候选 | 关闭成交点后重开第二笔笔记 |
|---|---|---|---|
| 1440 × 900 | [改前](frozen-before/space-1440.png) | [改后](final/space-1440.png) | [已修改并重开](final/notes-1440.png) |
| 1024 × 680 | [改前](frozen-before/space-1024.png) | [改后](final/space-1024.png) | [已修改并重开](final/notes-1024.png) |

[拉近 B2/S 看影线：工具面板已折叠](final/wicks-zoom-1440.png)。这是额外的真实操作视图，不用它量前后空间；没有改变工具面板的产品默认值。

- 常态：B/橙色上三角在下影线外，S/蓝色下三角在上影线外。同周期同柱同向合并；不同柱即使落到同一像素也不误并。悬停或聚焦预览，点击或 Enter/Space 打开，逐笔选中后可固定、Esc 关闭。
- 原始成交价在详情；主动点「定位成交价」才临时用该笔复权/镜像图表价定位。没有对应的已披露 K 线就不定位。关闭或换笔清除定位。
- 关闭「成交点」或滚离成交日：从「成交与笔记」选具体笔次。真实旅程先新增第 2 笔笔记，关闭标记、从逐笔入口读回，修改并刷新重开；未触发推进。盲训沿用相对日期；回放只展示当帧已知成交，笔记无写入口，不从本地训练库取笔记。

## 同屏测量（CSS px；11 月 25 日正常套件重测）

| 尺寸 | 图表宿主高 | 主图高 | VOL / MACD / KDJ（各自高度） | 各图绘图区宽 | 右轴宽 | 末柱中心到绘图区右边 |
|---|---:|---:|---:|---:|---:|---:|
| 1440 × 900 | 760 → 800 | 431 → 447 **(+16)** | 100 → 108 **(各 +8)** | 964 → 972 **(+8)** | 66 → 58 | 83 → 27 |
| 1024 × 680 | 540 → 580 | 211 → 233 **(+22)** | 100 → 106 **(各 +6)** | 578 → 586 **(+8)** | 66 → 58 | 82 → 26 |

「释放 40px」是宿主整体，并非每图增加 40px。右轴省 8px；末柱空隔另减 56px，不把两者混报成画布变宽 64px。保留原字体和价格/MACD 小数位，收窄 tick、文字边距和横向价格/十字线标签 padding。原生自动测宽以实际各窗格刻度取最大值；不是固定 58px。两档同屏所需宽度：主图价签 53.00px，MACD 最宽刻度含边距 57.15px，实际可用 58px；刻度文本与字体测量均在下方原件。

新训练只在首挂、行情条移入状态条后分配；副图最多共分 24px，单副图默认不扩，短窗以 230px 主图为优先（副图仍有最小可用高度，物理空间不足时不能承诺 230px）。不会在 resize、切换其他副图、手工拖动或回放时套用这组新训练默认值。日快照录像按既有协议导出 `paneHeights: {}`，不声称可从空字段恢复训练中的 142px；回放拥有自己的视窗，既有有值的重挂恢复路径未改。

测量原件：[1440 基线](frozen-before/size-1440.json) / [候选](final/size-1440.json)，[1024 基线](frozen-before/size-1024.json) / [候选](final/size-1024.json)。Edge 154.0.4258.37；600519，2025-01-02 买 100、200 股，推进一次、2025-01-03 卖 100 股。每 run 单 worker、独立前后端、随机端口、SQLite。官方快照（用户指定）的 6 个文件逐一核实；前后 `snapshot.json` SHA-256 均为 `45944E051EDA6CB2D004D2213797D59966D21FE1A7C30DA728C8CDE64E5D72A6`。[基线快照](frozen-before/snapshot.json) / [候选快照](final/snapshot.json)。`before/` 是未指定冻结根时的首次复现，`after/` 是主图独占 40px 的中间版本，都不用于本表。

## Root 专属：应变更的共享矩阵行

1. `chart-fill-marks / FILL-ANCHOR`：以真实存在的周期柱作横锚；B 下影线外、S 上影线外，按柱+方向聚合，禁止吸到邻柱。仅主动定位画图表成交价，详情仍是原始价。绑定 `e2e/fill-marker.spec.ts::places visible markers outside confirmed wicks and retains details with markers off`、`e2e/fill-marker.spec.ts::uses the adjusted chart price after a dividend on demand and keeps the raw fill price in details`，保留现有精确价 overlay 单测作为按需定位守卫。另绑 `server/test/trade-marker-layout.test.ts::never groups distinct bars merely because they share a pixel`。
2. `chart-fill-marks / FILL-VIEW-ONLY`：隐藏只移除图上小标，所有已披露成交仍可从独立逐笔入口读写训练笔记；开关临时，Space 不推进，回放退日前不见未来成交、不可写笔记。用上条首个 Edge 绑定替换旧名字，保留 `e2e/fill-marker.spec.ts::replay paints only fills already present in the current frame`。新增 `e2e/chart-space.spec.ts::shares recovered chart space and reopens the selected note at 1440` 及同名 `at 1024`（两个静态 test）。
3. `uiux-workbench / UIUX-TRAINING-FILL-HEIGHT`：移除「除成交标记带外」和 40px 行；训练宿主 = frame，回放宿主 = frame − 内联行情条。窗格/主题/切换/还原等旧约束与三个 `layout-fill` 绑定保留。建议附上述两条同屏测量及 `e2e/chart-space-panes.spec.ts::protects the candle on short windows and leaves a single subchart at its default`。

独立审追加的绑定（不删旧的非轨道行为）：`e2e/chart-space-visibility.spec.ts` 的三条行首静态测试，`hides a partially offscreen candle badge but retains every execution in the ledger` → FILL-ANCHOR，`random time masks marker names and trade rows without losing selection or price projection` → FILL-VIEW-ONLY，`chart actions clear the candle legend at 1024 without reserving a new chart row` → UIUX-TRAINING-FILL-HEIGHT。root 负责共享矩阵；本任务未代写。

## 前轮验证记录（不作为本轮套件计数）

RED 归档：旧真实布局两档各少 40px（冻结前置 `frozen-before/journey.log`，native 1）；跨柱错并单测 `red-unit.log`（1）；第一轮鼠标被库 canvas 拦截 `hit-interception.log`（1）；840 根旧宽度算法只铺 803 `zoom-red-journey.log`（1）；初版三副图仍 100px `pane-red-journey.log`（1）；过早读取首挂高度导致 1024 下仅 96px、从空录像布局推断 142px 及画线编辑按钮命中错误均未当作通过。最终从绘图区而非含纵轴的面板计算柱距，图表库 canvas 限制在自身层叠上下文，不阻挡标记、菜单或编辑弹层。

机器自检 ≠ 用户验收。未跑全仓 Journey、NSIS、桌面安装、全市场价域及屏幕阅读器。密度极高时不同柱的短标可能视觉接近；逐笔入口仍可区分全部已披露成交。没有拿 mock、组件截图或只读探针代替用户鼠标和键盘交互。

### 命令与 native exit（不得和人工验收混用）

- `npm run typecheck:web`：0。[输出](reported-logs/typecheck-final.txt)。7 个相关 Vitest 文件（chart-space-layout / chart-navigation / trade-marker-layout / trade-marker-details / fill-marker / recording-replay / frontend-contract），100/100，native 0：[输出](reported-logs/unit-final.txt)。
- `npm run journey -- e2e/journey.spec.ts e2e/m3-tools.spec.ts --grep 'Act5 买入|D26-D29|D14 取消|D23 文本' --retries=0`：4/4，native 0。包括编辑面板的真实鼠标取消、删除/撤销后仍能打开成交标记。
- `check-binding --strict --include-untracked`：当前实际共享 `chart-fill-marks` native 1（两行中三个旧引用悬空）；`uiux-workbench` native 0（16 行引用可解析，旧高度语义仍待 root 更新）。不能把 L1 引用解析说成新 L2 已签收。`docs:check` native 1（共享 status 生成区过期）；`docs:impact -- --base f589b12 --task CHART-SPACE-02` native 1（声明的共享 status 未更新）。保留边界，未自行重写共享文件。`git diff --check`（本任务涉及的源码/测试/规格）native 0。
- 变异抽检（纸面）：恢复 40px 轨道，两个 `shares recovered chart space ...` 高度等式立即失败（真实 RED 已有）；改回按像素合并，`never groups distinct bars merely because they share a pixel` 失败（真实 RED 已有）；将新训练高度分配放在 resize，拖到 142px 的 VOL 会被重置，`keeps manual heights on training resize and across day changes in read-only replay` 不能通过。
- 独立审之前的真实 Edge 产品套件：`npm run journey -- e2e/chart-space.spec.ts e2e/chart-space-panes.spec.ts e2e/fill-marker.spec.ts e2e/trade-marker-details.spec.ts e2e/layout-fill.spec.ts e2e/m3-round3.spec.ts --retries=0`，**23/23、native 0**，[完整日志](reported-logs/final-product-journey.txt)，run `run-e7a1aa47-7f20-4bef-8519-8ba68ee49628`；上述相邻 4 项为单独运行 `run-16e0fc85-93c1-485e-9c94-d6f2b941a6ae`，[日志](reported-logs/final-related-journey.txt)。真实验证短窗、单副图、拖动后 resize、回放自己的窗格高度跨日不变、三周期影线外定位、除息复权、840 根真实视窗、旧划线编辑、盲训与离线回退。
- 逐笔、笔记和隐私实图：[同柱逐笔](final/details-single-cluster.png) / [盲训](final/details-blind.png) / [只读回放](final/details-replay-details.png)。旧版前后证据中的 `frozen-before` 文件未更新；主对照沿用相同视窗、交易、日期和数据指纹。

### 集成人收口

[慢读取／跨笔保存的专项收据](note-races.md)。逐笔笔记专项最终 Edge 6/6；界面返修后的完整定向 UI 套件 26/26。候选 strict 9/9，包括 FILL-ANCHOR、FILL-VIEW-ONLY、UIUX-TRAINING-FILL-HEIGHT 的新口径与三类可见性反例。共享工作区历史矩阵未覆盖重写，待候选合入时同步。
