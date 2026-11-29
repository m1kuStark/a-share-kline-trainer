# CHART-RULER-02 · 候选验证

基线 `88a315f`。原产品 Shift 两击是两根收盘价的区间测量，右拖松手开菜单，静止右击亦可启动左拖统计。以下为本轮先行矩阵，不更改共享矩阵。

| ID | WHEN → SHALL | 初始状态 |
|---|---|---|
| RULER-ENTRY | 主图右拖跨柱松手立即显示含首尾区间；静止右击、Shift 两击不选区；命中画线由原菜单处理 | planned |
| RULER-FREE | 显式启用后左击 A/B，以真实纵轴映射价格；同柱、任意空白、反向均可；只显示两价、差额、百分比 | planned |
| RULER-SNAP | 自由/吸附可切换；候选在本柱按屏幕距离选择，邻近 OHLC 不强吸；镜像还原真实价 | planned |
| RULER-EDIT | 小点有独立大命中区域；两端均可拖动，也可输入位置和真实价格 | planned |
| RULER-OWNER | 原绘图、轴、多选、平移优先；Esc、失焦、换周期退出；不改视窗、画线或训练数据 | planned |

## 运行身份和数据

- 基线 / 父工作：#63，`88a315fd890492c28f90c63c1d571a1268825037`；本工作树未提交、未推送。下列哈希为本轮候选代码与专测（SHA-256，按本机实际字节）。
- `web/src/components/KlineChart.vue`：`2f3ef0b3f1e02a46181483cdd1cdc779373becf9f94d27f6e3c3d0928cbf430c`
- `web/src/components/RangeMeasurement.vue`：`f7fe26970555fdba9f676896dec89ac9c1e4fd920c1df6a246cd87359ae8f4de`
- `web/src/components/RangeStatisticsDialog.vue`：`9a60d3c195b05e25cee538b9070fd7562fd3143a9a925739936625f506ec462e`
- `web/src/components/PriceRuler.vue`：`10be47c8f454cd9deffd5ac341411a51f3b43cc3cbe19a7abbf9647cd46df88c`
- `web/src/priceRuler.ts`：`7ca1f91954fae9c4a72a0b7ec07f603d29620c874df89788bd356ba445214728`
- `e2e/chart-analysis.spec.ts`：`24d10a7561a1c20bd2827240a108518b79f36b614f4900849bb292ba76415c2a`
- `server/test/price-ruler.test.ts`：`533ee55782557953a8d8766c305aedceebae9a2ae1353089cdff9d218eea195f`
- Node 24.15.0、klinecharts 10.0.3、系统 Microsoft Edge 154.0.4258.37（Playwright `channel: msedge`、独立上下文、workers=1）。候选从 root 指定的 `run-61a3197a-cbac-4302-afc4-abef0c74e4d1/tdx-snapshot` 再复制冻结样本；只读 TDX，所有训练请求指向本次 manifest 的本地服务。训练、随机、回放使用独立 `.runs/<runId>/trainer.sqlite` 和浏览器上下文，未使用个人训练库。最终样本清单 SHA-256：`45944e051eda6cb2d004d2213797d59966d21fe1a7c30da728c8cde64e5d72a6`。

## RED、返修与口径迁移

| 运行 | 可复核事实 |
|---|---|
| `run-c139d45a` | 首次未指定 TDX_ROOT，准备失败（1）；不是行为 RED。 |
| `run-a583f97d` | 基线 Edge 2/2 按预期失败（1）：右拖松手仍是菜单，没有 13 根统计；图中没有价格尺。见下方旧版截图。几何专测初次亦因新模块尚不存在失败。 |
| `run-d92905b1` | 候选 11/12 通过（1）。所有权测试刚画了线，又在同一线段上起拖，正确让位于画线，没有统计选框。把线画在错开的高度，新增对真实线端点右击可见编辑菜单的正断言，统计只从空白处启动。未放宽选框断言。 |
| `run-d9c22cd6` | 快照路径拼写错误，准备失败（1），没有跑产品。 |
| `run-2d6d09d4` | 15 条浏览器测试通过（0）；真实截图仍发现 1280×720 统计框压到成交量窗格。 |
| `run-8235c548` | 将该截图问题转成 RED：面板底边 424px，主图底边加容差 345px。改成留在主图内、列表滚动，不删字段。 |
| `run-a121c011` | 从价格尺小点起右拖未进入区间（RED）。改为仅在主图统一左键分支做端点命中；可见点不拦截原生指针。 |

旧测试替代说明：只替换已被推翻的 Shift 两击、右拖后二次点菜单、空白菜单启用左拖三种触发方式。顶栏无重复「测量」仍有断言；单根从跨柱区间缩窄得到。旧两点数据窗与右键统计并成一窗，12 个固定行数不能再当上限，改为字段语义、数量下限与缺股本项断言。收盘差/涨跌幅、前收基准、量额、极值、中心对齐、可调边界、非法手势、冷热键隔离、镜像/日周月/随机/只读、视窗不变与无写请求均有保留或补强。

## 交给 root 的共享矩阵冲突（本树未改共享 YAML）

| 矩阵/行 | 所需更新 |
|---|---|
| chart-analysis / STATS-RANGE-CORE、STATS-READONLY-NO-PERSIST | 去掉菜单选区；将旧 `right drag and menu selection calculate…` 绑定改为 `right drag alone calculates inclusive ranges without requests or viewport/drawing changes`。 |
| chart-measurement / MEASURE-BAR-RANGE-FIELDS、MEASURE-EDGE-DRAG-LIVE | 原 Shift 用例改名为「右键拖动 K 线形成区间统计：起止收盘/K线数/区间高低，拖动边界实时更新」；保留字段/边界语义。 |
| chart-measurement / MEASURE-REVERSE-NORMALIZE | 时间归一只属于整柱统计；触发改右拖。自由尺 A→B 不按时间排序。 |
| chart-measurement / MEASURE-ENTRY-REMOVED | 原「只保留 Shift」和两条旧测试引用已失效；改绑 RULER-ENTRY。显式价格尺不是重复统计入口。 |
| chart-measurement / MEASURE-PRECEDENCE-CLEANUP、MEASURE-REAL-PRICE-MIRROR、MEASURE-REPLAY-READONLY | 保留仲裁/镜像/只读保证；描述分清整柱收盘与自由点两价。镜像下应基于当前周期库数据反镜像，不按原始日线索引。 |
| chart-gestures / PAN-GESTURE-ARBITRATION | 仍保留轴/多选/分隔条优先，但 EARS 提到的「Shift 测量」已不存在；键盘 Shift+←/→ 平移不变。 |

基线三表 strict 均为 0；改后 `check-binding.mjs --repo . --matrix <表> --strict --include-untracked`：chart-analysis＝1（2 条旧引用），chart-measurement＝1（4 条旧引用），chart-gestures＝0（仅文字冲突）。这些不是新行为 e2e 失败。显示规格、交互规格、价格尺提案与组件事件说明均已按补充要求同步；root 另需同步共享索引/卡片（含 e2e 与提案索引）；`docs:check` 报共享 status 生成区过期；`docs:impact -- --base 88a315f --task CHART-RULER-02` 报卡片漏列本轮用户明确授权的 `docs/user/chart-analysis.md`。此处不代改。

## 独立复核前的 16 例回归

- **完整定向旅程**：`npm run journey -- chart-analysis.spec.ts chart-pan-zoom.spec.ts chart-time-axis-pan.spec.ts --retries=0`，`run-b2c91909-f286-4d92-a431-5585837ee184`，退出 **0，16/16，无重试**。端口 11747；manifest、browser-results.json、journey.log 和截图保留在本树该 run 下。不是全仓 E2E、安装包或用户验收。
- **专测和相邻契约**：`node node_modules/vitest/vitest.mjs run server/test/price-ruler.test.ts server/test/chart-statistics.test.ts server/test/frontend-contract.test.ts server/test/chart-invert.test.ts server/test/drawing-geometry.test.ts`，退出 **0，121/121**。`node node_modules/vue-tsc/bin/vue-tsc.js --noEmit -p web/tsconfig.json` 退出 **0**。
- **矩阵与反例**：`CHART-RULER-02-1` 可绑 `e2e/chart-analysis.spec.ts` 的 `RULER-ENTRY`、`RULER-HANDOFF`、右拖边界与画线菜单用例；`CHART-RULER-02-2` 可绑同文件 `RULER-FREE`、`RULER-SNAP` 和 `server/test/price-ruler.test.ts` 两条算法用例。README 首表 planned 指开工时状态；五组行为现均有测试。候选矩阵 JSON 与共享 YAML 留 root 回填。若恢复菜单，ENTRY 找不到直接结果；若返回收盘而非真实纵坐标，FREE 的同柱异价失败；若取第一项而非最近 OHLC，SNAP 的同柱高/收和镜像真实值断言失败；若端点层重新拦截右键，HANDOFF 失败（已实测 RED）。
- **资料对账**：已逐段核对 `docs/specs/chart/display.md` 第 5 行、`docs/specs/chart/interaction.md` 第 3 行及两页提案/组件仲裁说明。右键跨柱松手是唯一整柱入口，显式工具左击 A/B 是价格尺入口。四页仅在明确标为废弃/历史之处提旧入口；未改历史验收。索引、任务卡和共享矩阵仍由 root 管理。

### Edge 实际画面

| 基线 / 候选 | 观察 |
|---|---|
| [基线：右拖仍出菜单](baseline-menu.png) → [候选：松手直接统计](right-release.png) | 同一 600519 日线训练，含首尾 13 根。可调边界，不再菜单再选区。 |
| [浅色 1280×720 统计](chart-analysis-light-1280.png) | 收盘比较和区间字段共用一个窗口；底边留在主图内，字段列表可滚动。 |
| [两端精确编辑](price-ruler-edit.png) / [右侧留白、反向](ruler-blank-normal.png) | 连续柱序可带小数，价格可输入；无量额；空白没有伪造日期或 K 线。 |
| [深色正常轴](ruler-snap-normal.png) / [浅色镜像轴](ruler-snap-mirror.png) | 第 922 柱附近的高、收逐一取点；A/B 靠近时以面板两个独立字段辨认，镜像不改两价差值。 |

![右拖松手后的区间统计](chart-analysis-light-1280.png)
![镜像主图上同柱取高和收](ruler-snap-mirror.png)

## 2026-11-25 独立复核返修

1. `RULER-CANCEL` 在旧候选取得行为 RED（`run-86ace9d6`）：先看见右拖选框，滚轮确实改变可视范围，松开后预期 0 个统计窗，实际 1 个。修复同时取消在途起点和选框；面板内滚动例外。`onVisibleRangeChange`、resize、图表滚轮、`loadEarlierBars` 在有效旧数据前插**之前**都走同一清理入口。后续松手无结果，新右拖有效。
2. `RULER-ABS` 独立绝对数值 oracle：冻结真实序列，选择同一根可见 K 上方的两个非 OHLC 价 `high + 43.17`、`high + 79.53`（保留分）；先在同柱取 A/B，再在最末已知柱右侧留白反向取 A/B。镜像在测试内按 `2×真实首收−目标真实价` 换成显示坐标，通过只读库投影定位鼠标。分别将 UI 实测 A、B 与目标实价比较：每端容差为一 CSS 像素的轴价跨度加 0.005；两端差额容差为两者之和，同时读数差额须与显示的 B−A 在分位上一致。四组都保持吸附关闭；同柱/留白和镜像都不是仅比较单调性。该增强断言在改产品前也已通过。
3. `RULER-PREPEND` 对真实补历史响应只延时不改数据。原夹具滚至最左留白后不足两根可见 K，`run-d726ccfd`（旧构建 17/19）与 `run-78f0ac0a`（修复构建 18/19）均报告准备失败。修正：先用 Home 回到已知柱并断言可见柱数充足，再按住右键、建立选框、释放真实响应并证明 bars 数增加，最后松键；不能把准备失败记作历史前插已验证。`run-a92537f9`、`run-f3ab8107`、`run-d398092b` 在 Windows 快照临时目录 rename 时 EPERM，未执行产品测试，未改快照或共享运行器。

**最终整组复跑**：`run-4667b52a-14e4-460d-9112-abfde256a146`，2026-11-25，端口 5942，上述同一条三文件 journey 命令，`--retries=0`。退出 **0，19/19**（原 16 条 + CANCEL、ABS、PREPEND；0 跳过、0 重试、0 意外失败）。本页候选截图已从这次完整运行重新复制并逐图比对 SHA-256。数据库为该 run 内的 `trainer.sqlite`；样本、构建、日志、Edge 截图均是同一 manifest 所属产物。返修后的 vue-tsc 退出 0，五文件 Vitest 121/121、退出 0。共享 strict 矩阵及 docs 门禁遗留项仍如上，不据此宣称全仓验收。

集成人已补用法文档作用域、同步当前规格/任务索引，并将本候选新语义及替代的十条旧口径绑到真实用例。候选 strict：12/12，退出 0；原工作区的历史矩阵保留给 main，不冒称已同步。只读审查新增的右键按住后滚轮/前插、自由实价两项已返修并纳入最后一轮。
