# ISSUE8-REMAINING · Issue #8 剩余项对账与随机模式涨停起点条件方案

```json
{
  "id": "ISSUE8-REMAINING",
  "title": "Issue #8 剩余项对账、随机模式涨停起点条件方案与已实现项回归",
  "state": "review",
  "summary": "对账 Issue #8 全部 17 条评论与 e22fc55 基线实现：已实现项给出代码/测试/验收证据，可直接做项给出范围，规则未冻结项单列。唯一实质未实现的产品建议改为随机模式的可选“涨停起点”条件，只待确认涨停定义与筛选范围；本轮 docs-only，不写产品码、不改共享状态、不回复 Issue、不合并/推送。",
  "next_action": "交 root 集成审阅本支 docs 提交。用户只需确认方案 A（涨停定义）与 B（筛选范围），确认后另立随机模式涨停起点实施卡；root 负责 docs/status.md、docs/work-items/README.md 回填、Issue 回复和浏览器串行验收。",
  "verification_refs": [
    "docs/verification/2026-11/ISSUE8-REMAINING/README.md"
  ],
  "acceptance_ref": null,
  "owner": "integrator",
  "milestone": "GH-202611",
  "allowed_paths": [
    "docs/work-items/tasks/ISSUE8-REMAINING.md",
    "docs/proposals/limit-up-start-training.md",
    "docs/proposals/README.md",
    "docs/verification/2026-11/ISSUE8-REMAINING/**"
  ],
  "depends_on": [],
  "docs_impact": {
    "update": [
      "docs/proposals/limit-up-start-training.md",
      "docs/proposals/README.md",
      "docs/work-items/tasks/ISSUE8-REMAINING.md",
      "docs/verification/2026-11/ISSUE8-REMAINING/README.md",
      "docs/verification/2026-11/ISSUE8-REMAINING/preview.html"
    ],
    "reason": "本支只新增/更新 Issue #8 对账、待拍板方案、任务卡与验证记录，不改变产品、接口、数据或共享状态；共享任务索引与状态页由 root 回填。"
  },
  "integration_ref": null,
  "base_commit": "e22fc55"
}
```

## 结论（先看这里）

- 基线 `e22fc55`；本支为 **docs-only**，没有修改产品代码、接口、数据库、测试夹具或共享状态。
- Issue #8 的 17 条评论已逐条对账：**9 条独立功能/缺陷诉求中，7 条已实现（#0/#1/#2/#3/#5/#6/#14），1 条部分实现（#13 只完成固定对比度，自定义颜色未做），1 条规则未冻结（#12 涨停起点训练）；其余 8 条为讨论/维护者回应。**
- 涨停起点训练不写产品码，交付[待确认方案](../../proposals/limit-up-start-training.md)：不新增独立模式，改为随机模式创建页的一个可选复选框；不再限制事件前可见 K 线数量，只需确认 A（涨停定义）与 B（筛选范围）。
- 本轮回归未发现可复现的低风险缺陷，因此没有 bug-loop 修复；不用改产品来凑交付。
- 已实现项的具体证据、命令和结果见[验证记录](../../verification/2026-11/ISSUE8-REMAINING/README.md)。审阅入口为**方案静态页** `http://127.0.0.1:6318/verification/2026-11/ISSUE8-REMAINING/preview.html`；现有产品隔离预览是基线能力展示，不是本方案实现，代理退出后已停止。

## 1. 范围与基线

- 仓库：`m1kuStark/a-share-kline-trainer`；Issue [#8](https://github.com/m1kuStark/a-share-kline-trainer/issues/8)，状态 OPEN。
- 基线：`e22fc55`（`feat(chart): 合入 CHART-UX-04 成交点、右拖统计与价格尺`）。
- 分支/工作树：`task/ISSUE8-REMAINING`，`.control/worktrees/ISSUE8-REMAINING`。
- 任务板：`task-2`；本卡只写上述 `allowed_paths`，不碰 `docs/status.md`、`docs/work-items/README.md`、共享矩阵及其它任务卡。
- 证据边界：本支的代码事实来自基线源码、既有验证记录和定向回归；**未跑浏览器 e2e/Journey**，按并行开发约定留给 root 串行执行。**本卡不是用户验收，也不是发布证明。**

## 2. #8 全量评论对账

评论按 Issue 时间顺序编号；“已实现”指基线已有代码与回归，“已回退”指按用户后续反馈移除入口但保留能力，“未冻结”指规则/取舍未拍板，不能写产品。

| # | 评论 | 诉求摘要 | 分诊 | 基线证据 / 说明 |
|---|---|---|---|---|
| 0 | [#issuecomment-6569707693](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6569707693) | 目录选择器支持直接粘贴路径 | **已实现** | `SETUP-PASTE-01`；`web/src/App.vue:792-793` 文本输入 `connect-path-input`；`e2e/setup-paste.spec.ts`；验证 `docs/verification/2026-11/SETUP-PASTE-01/README.md` |
| 1 | [#issuecomment-6570015810](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6570015810) | 工具按钮在笔记本上显示不全，希望菜单栏/侧边栏/悬浮工具栏 | **已实现（按悬浮面板方案）** | `UI-TOOLBAR-01/02/03`；`web/src/styles.css:503-529`，`web/src/views/Training.vue:76-79,1280`；`e2e/toolbar-floating.spec.ts`；v1.3.7 用户验收见 `docs/verification/2026-11/V137-user-acceptance/README.md`。侧边栏/菜单栏替代布局未实现，属可讨论的形态选择，不是缺陷 |
| 2 | [#issuecomment-6570480127](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6570480127) | 平移体验差，希望时间条拖动/小手拖动，Ctrl+滚轮缩放 | **已实现** | `CHART-ZOOM-01` + `CHART-PAN-01`；`web/src/components/KlineChart.vue:1420,1822,1161`；`e2e/chart-pan-zoom.spec.ts`、`e2e/chart-time-axis-pan.spec.ts` |
| 3 | [#issuecomment-6571268235](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6571268235) | 模拟训练显示星期几 | **已实现** | `CHART-WEEKDAY-01`；`web/src/dateLabels.ts:7`；`e2e/weekday-display.spec.ts`；随机时间遮蔽仍显示星号，不泄漏 |
| 4 | [#issuecomment-6702403372](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6702403372) | 维护者回复收到 | **讨论** | 无实现项 |
| 5 | [#issuecomment-6768354337](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6768354337) | 悬浮面板要能固定、可调宽高；另提测量工具 | **已实现** | `UI-TOOLBAR-03` 固定/拖拽/尺寸持久化；`CHART-MEASURE-05` 保留 Shift 两点测量；`e2e/toolbar-floating.spec.ts`、`e2e/chart-analysis.spec.ts`；v1.3.7 验收 |
| 6 | [#issuecomment-6768815660](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6768815660) | 底部大块空白浪费，副图无法拉大覆盖 | **已实现（布局）** | `CHART-LAYOUT-01`；图表铺满可用高度并保留底部成交带；`e2e/layout-fill.spec.ts`；v1.3.7 用户验收。更多副图/公式占用属 #7 的后续讨论 |
| 7 | [#issuecomment-6768941903](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6768941903) | 维护者说空白处未来可放公式/更多副图 | **讨论/未来方向** | 不把公式系统或新副图当成本轮实现；M9 当前在 main 撤出，不能据此承诺 |
| 8 | [#issuecomment-6769069002](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6769069002) | 维护者承诺优化遮挡/面板尺寸，测量工具可做 | **讨论，已兑现** | 对应 #5/#6 的实现；测量入口后按用户要求由 `CHART-MEASURE-05` 移除顶栏重复入口，保留 Shift 两点测量 |
| 9 | [#issuecomment-6772476500](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6772476500) | 用户回复空白区/公式设想 | **讨论** | 无独立实现项 |
| 10 | [#issuecomment-6772654661](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6772654661) | 用户继续回复 | **讨论** | 无独立实现项 |
| 11 | [#issuecomment-6773723607](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6773723607) | 维护者回复 | **讨论** | 无独立实现项 |
| 12 | [#issuecomment-6873197756](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6873197756) | 从随机个股中调出涨停板及之前行情开始训练 | **规则待确认（唯一实质未实现项）** | 用户已定不新增独立模式、不限制事件前可见 K 线数量，改为随机模式可选条件；方案见[涨停起点训练](../../proposals/limit-up-start-training.md)，待确认 A/B；未写产品码、未建实施卡、未回复 Issue |
| 13 | [#issuecomment-6877573300](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-6877573300) | 浅色主题白线不可见，且无法改颜色 | **部分已实现，自定义颜色未冻结** | `CHART-CONTRAST-01` 已把浅色 DIF/K 从 `#f2f2f2` 改为 `#000000`，用户确认；`web/src/theme.ts:30`；`e2e/indicator-contrast.spec.ts`。逐指标自定义颜色没有实现，需要产品取舍（见 §4） |
| 14 | [#issuecomment-7127289312](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-7127289312) | 在 K 线图上显示买卖点，不只底部 B/S 列表 | **基线已实现** | `CHART-FILL-MARKS-01` 代码 `4ffd45a` + 文档 `f589b12` 均为 `e22fc55` 祖先；`web/src/overlays.ts:6`，`web/src/components/KlineChart.vue:947-952`；`e2e/fill-marker.spec.ts`、`e2e/trade-marker-details.spec.ts`。该任务卡仍写 `review`/`integration_ref:null`，是**文档卡滞后**，不是功能缺失（见 §5） |
| 15 | [#issuecomment-7127874420](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-7127874420) | 维护者回复会处理 | **讨论** | 无独立实现项 |
| 16 | [#issuecomment-7130070375](https://github.com/m1kuStark/a-share-kline-trainer/issues/8#issuecomment-7130070375) | 用户鼓励继续维护 | **讨论** | 无独立实现项 |

### 2.1 剩余项清单

| 编号 | 剩余项 | 类型 | 处理 |
|---|---|---|---|
| R1 | 随机模式“涨停起点”条件规则待确认 | 产品规则 | 本支只交方案；用户确认 A 涨停定义与 B 筛选范围后，再立实施卡 |
| R2 | 指标颜色不能逐项自定义 | 产品增量/未冻结 | 用户已接受固定对比度修复；若要做自定义，需确定可配置范围、主题联动与持久化，不能静默改 |
| R3 | 解压安装包当“便携版”的语义 | 发布/支持边界 | 当前只有 NSIS 安装包；不能承诺与旧便携版等价。需发布形态拍板，不是代码 bug |
| R4 | `CHART-FILL-MARKS-01` 任务卡状态滞后 | 文档对账 | 代码/验证已在基线；由 root 或卡主更新 `integration_ref` 与状态，本支不改他人任务卡 |
| R5 | Issue #8 尚未对外回复 | 沟通 | root 统一回复；本支不直接回 GitHub |
| R6 | 侧边栏/菜单栏替代工具布局 | 形态选择 | 当前悬浮面板已被 v1.3.7 验收；若仍要侧边栏，另立 UX 任务，不与本轮混做 |

## 3. 已实现项回归

本支不修改产品，因此不做“先 RED 再修”的 bug-loop；只对最相关的既有实现做定向回归，确认基线能力没有因本支文档改动而失效。

| 范围 | 测试 | 结果 |
|---|---|---|
| 佣金费率可配（#8 标题诉求） | `server/test/training-fees.test.ts` | 10/10，exit 0 |
| 主图 B/S 标记 | `server/test/fill-marker.test.ts` | 通过，exit 0 |
| 图表空间/成交带布局 | `server/test/chart-space-layout.test.ts` | 通过，exit 0 |
| 前端契约 | `server/test/frontend-contract.test.ts` | 37/37，exit 0 |
| 浅色对比度源码 | `web/src/theme.ts:30`：light `#000000` / dark `#f2f2f2` | 与 CHART-CONTRAST-01 记录一致 |
| B/S 标记源码 | `web/src/overlays.ts:6`、`web/src/components/KlineChart.vue:947-952` | 与 CHART-FILL-MARKS-01 记录一致 |

完整命令、独立 `TRAINER_DB`、退出码见[验证记录](../../verification/2026-11/ISSUE8-REMAINING/README.md)。**未跑整套 `npm test`、`npm run build`、M1/M2 或 Journey**；本支无运行代码变更，完整门禁由 root 在集成时按 `docs/engineering/testing.md` 决定并执行。

## 4. 需要拍板的产品项

### 4.1 涨停起点训练（R1）

按用户 2026-11-28 反馈改版：**不新增独立模式**，在随机模式创建页增加复选框“涨停起点（从涨停次日收盘开始）”；**不再限制涨停事件前可见 K 线的数量**，删除原 60 根观察区与 200 根预热的数量上限，图表历史沿用随机模式现有窗口，指标沿用 `MA_WARMUP_BARS` 与既有预热。

推荐默认：E 收盘封板；S=E 的下一交易日收盘；E 一字板可标记保留；S 收盘封板、停牌、复权日排除；沪深主板/创业板/科创板，排除当前 ST/*ST/退、北交所、前 20 根本地 K；连续板取首板；事件均匀、单股≤2、近 5 年、固定种子、有限换样记录 attempt；成绩 `range_mode` 仍为 `random`，另记 `limit_up_start=1`，默认不与普通随机混排。

**只需确认 A（涨停定义）与 B（筛选范围）**，完整选项见方案 §9；确认前不写产品码。

### 4.2 指标颜色自定义（R2）

用户原话是“无法修改颜色，如果不支持自定义的话，请优化一下颜色”。当前已按后者修复固定对比度并被用户确认；若改为前者，需要先定：

- 可配置的是内置指标线/图例，还是也包括 MA、画线、成交标记；
- 自定义颜色如何与深浅主题共存，是否提供高对比预设；
- 配置存本地设置还是训练快照，回放/录像是否复现；
- 色盲/低对比校验是否作为验收门禁。

在这些确定前，不把“颜色设置面板”写成产品行为。

## 5. 文档对账说明（R4）

`CHART-FILL-MARKS-01` 卡当前 `state=review`、`integration_ref=null`，但：

- `git merge-base --is-ancestor 4ffd45a e22fc55` exit 0（代码已在基线）；
- `git merge-base --is-ancestor f589b12 e22fc55` exit 0（文档已在基线）；
- 基线 `web/src/overlays.ts` 已注册 `bsMark`，`e2e/fill-marker.spec.ts` 已存在。

结论：功能已在基线，卡的状态与集成引用滞后。**本支不改他人任务卡**；建议卡主/root 在集成时回填 `integration_ref`（4ffd45a 或实际合并提交）并更新状态。该滞后不影响本轮用户可见能力。

## 6. 本支文件与验证

| 文件 | 作用 |
|---|---|
| `docs/proposals/limit-up-start-training.md` | 涨停起点训练待拍板方案（规则、默认、验收矩阵、决策表） |
| `docs/proposals/README.md` | 提案索引增加本方案入口 |
| `docs/work-items/tasks/ISSUE8-REMAINING.md` | 本卡：全量对账、剩余项、回归、边界 |
| `docs/verification/2026-11/ISSUE8-REMAINING/README.md` | 命令、退出码、证据范围与边界 |
| `docs/verification/2026-11/ISSUE8-REMAINING/preview.html` | 方案静态页；产品预览另由 `npm run agent:dev` 启动，使用独立构建、数据库与动态端口 |

门禁记录：

- `npm run docs:check`：任务卡引用、Markdown 链接与文档规则通过；整体 exit 1，唯一错误为 `docs/status.md` 生成区过期，由 root 合入时回填。
- `npm run docs:impact -- --base e22fc55 --task ISSUE8-REMAINING`：exit 0，0 errors / 0 warnings，5 个变更路径、0 个运行代码/配置/测试路径。
- `npm run docs:status -- --check`：exit 1，唯一错误同为 `docs/status.md` 生成区过期；状态页由 root 统一回填，本支不手改。

## 7. 边界与非目标

- 不实现涨停起点训练、不建其数据库/API/UI、不改现有随机/预设模式语义。
- 不改产品代码、测试断言或夹具；不做 bug-loop 修复（本轮无可复现缺陷）。
- 不编辑 `docs/status.md`、`docs/work-items/README.md`、共享矩阵、其它任务卡。
- 不合并、不推送、不打包、不发布、不回复 GitHub Issue。
- 不跑浏览器 e2e/Journey，不与其他分支并行占用浏览器；需要时由 root 串行执行。
- 方案不代表用户已批准或已实现；静态方案页和现有产品预览都不是新功能交付或用户验收。

## 8. 下一步

1. root 审阅本支 docs 提交并运行串行浏览器/整批门禁（若需要）。
2. 用户确认 A（涨停定义）与 B（筛选范围）；确认后另立随机模式涨停起点实施卡，按方案 P1→P5 推进。
3. root 回填 `docs/status.md`、`docs/work-items/README.md`，统一回复 Issue #8，并按发布授权处理 v1.3.8。
4. 卡主更新 `CHART-FILL-MARKS-01` 的集成引用与状态，关闭 R4。