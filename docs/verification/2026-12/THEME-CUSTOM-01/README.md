# THEME-CUSTOM-01 验证记录

## 范围

- 任务卡：`docs/work-items/tasks/THEME-CUSTOM-01.md`
- 分支 / 工作树：`task/THEME-CUSTOM-01` / `.control/worktrees/THEME-CUSTOM-01`
- 基线：`70dec3d`（main，1.4.0 + 补记）
- 硬口径（用户 2026-12-06 拍板）：涨跌方向色锁死红涨绿跌、K 线锁死阳空阴实、主题只存本机浏览器、接手 PR #71 并保留 ac-xy 署名
- 本轮追加两项拍板（用户 2026-12-06，回应首轮审查 C1 与 I2）：
  - **MA 线色与「MA 设置」共用一份数据**：主题页取色直接写 `trainer_ma_settings` 并标记为已自定义；预设色只套到未自定义的线；周期仍由 MA 设置独占。
  - **公式预览图并入本任务**：`FormulaPlotPreview.vue` 的涨跌色改读 `chartPalette()`。
- 均线设置的现行入口是**公式工作台「均线设置」页签**（`FormulaStudio.vue:89`：2026-12-05 用户拍板，训练页不再提供 MA 设置按钮）；`MaSettingsDialog.vue` 当前未被任何视图挂载。

## 门禁命令与退出码（修后复审整改之后，本机实测 2026-12-06）

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck:web` | exit 0 |
| `npm run build` | exit 0（typecheck + build:server + vite build） |
| `npx vitest run server/test/theme-customization.test.ts server/test/ma-settings.test.ts server/test/formula-studio-ma-quickfix.test.ts --config server/vitest.config.ts` | 27 passed（主题 17 + 基线 ma-settings 9 + 公式管理器 1 组） |
| `node <skill>/scripts/check-binding.mjs --repo <工作树> --matrix <skill>/matrix/theme-customization.yaml --strict --include-untracked` | exit 0；12 行 covered=12 / open=0 / RED=0 |
| `npm run docs:check` | exit 0（0 errors，251 warnings 均为存量长度提示） |
| `npm run docs:status` → `npm run docs:status -- --check` | exit 0 / exit 0（统一状态已把本任务置为 review） |
| `npm run journey -- e2e/theme-customization.spec.ts`（`TDX_ROOT` 指向工作树内归档样本副本） | **最终绿跑**（变异定点还原之后重跑）：exit 0；expected 6 / unexpected 0 / skipped 0 / flaky 0（40.7 秒，run `run-7a35ffed-93bd-4b37-b467-52a91a541b4b`）。上一轮同命令为 exit 0、6 passed（41.8 秒，run `run-5f5c3982-8ac4-41d8-80ef-4cd3a308d45b`） |
| 变异后同一命令（`applyMaSettings` 不再写 `styles.lines`） | exit 1；4 passed / **2 failed**（第 5、6 条），变异被拦 |
| `node scripts/ci/run-tests-with-retry.mjs`（全量） | 整改**前**实跑：exit 1；227 文件 / 2973 通过 / 2 失败（见「已知限制」）。整改后只跑了上表的定向单测，**未重跑全量** |

`server/test/ma-settings.test.ts` 是基线测试，本轮**未改动**：自定义标记放在与 `lines` 等长的平行数组 `custom?: boolean[]` 上，持久化行仍是 `{ period, color }`，基线断言原样通过。

## 变异抽检（确认测试真能拦住回归）

| 变异 | 位置 | 结果 |
| --- | --- | --- |
| 方向色夹取失效（越界色相原样返回） | `web/src/themeTokens.ts` `clampDirectionColor` | 「方向色锁死红涨绿跌」失败 |
| 非经典预设 K 线改实心 | `web/src/theme.ts` `applyTokens` 的 `candle.type` | 「K 线恒为阳空阴实」与「经典预设下只改一项」失败 |
| 均线预设覆盖已自定义的线（C1 修复失效） | `web/src/maSettings.ts` `applyMaPresetColors` | 「均线线色与 MA 设置共用一份数据」与「旧数据按出厂默认推断」失败 |
| **主图 MA 实例不再写入 MA 设置的线色**（新增） | `web/src/components/KlineChart.vue` `applyMaSettings` 去掉 `styles.lines` | e2e 第 5 条（主图实例真实线色）与第 6 条（换预设后图表跟随）失败 |

四处变异均用定点编辑逐处还原（未用 `git checkout` 整文件还原）。

## 视觉检查（主代理实跑，隔离实例）

隔离实例：后端 `PORT=8791`，`TRAINER_DB` / `TRAINER_DATA_DIR` 指向工作树 `.runs/theme-visual-check`，`TDX_ROOT` 指向工作区内归档样本的副本（600519 / 000300 / 300857 + hq_cache）；前端 vite dev 在 5199。全程未触碰用户正在验收的 8787 实例（PID 31700）。

**真实图表画布像素实测**（`getImageData` 逐像素计数，容差 ±8）：

| 场景 | 主图 MA25 | 主图 MA60 | 主图 MA144 | 备注 |
| --- | --- | --- | --- | --- |
| 主题页选「柔和深色」 | 4612 | 4439 | 4545 | 经典 MA25 像素 0 |
| 主题页把 MA25 改成 `#ff00ff` | 洋红 2853 | 4439（不变） | 4545（不变） | 主图舒适色 MA25 像素 0 |
| 「恢复默认主题」 | 经典 4612 | — | — | 洋红 0；`trainer_ma_settings` 的 `custom` 全 false |

- 主题页 MA 分组的三行标签按实际周期显示为 `MA25` / `MA60` / `MA144`。
- 截图目视（`desktop-chart-ma-custom-inspected.png`）：主图 MA25 为洋红、MA60/MA144 为柔和深色预设色；MACD/KDJ 线与柱、图表背景、买卖按钮均跟随主题；K 线保持阳线空心、阴线实心。
- 窄屏 420×860：设置面板 `scrollWidth - clientWidth = 0`，无横向溢出。

## 与原卡片预期不一致之处（如实披露）

1. **公式预览图在经典深/浅下的涨跌色改变了**。原实现按深浅写死两套色（深 `#f36c6c`/`#37b894`、浅 `#c43a42`/`#087e60`）；改读 `chartPalette()` 后，经典深/浅下取值为 `#ef4444`/`#16a34a`，与主图方向色一致。已启动卡片的 Expected result 写「经典深/浅下取值与改动前逐值相同」，但其 Objective 要求改读 `chartPalette()`，而经典令牌本身就是 `#ef4444`/`#16a34a`——两条不可同时成立，本轮按 Objective 执行。
2. **成交量副图的 MA5/MA10/MA20 线色不再跟随主题页的均线逐线自定义**。这三条线用全局 `styles.indicator.lines`（即预设均线色）；改动后均线色只经 `applyMaSettings` 作用于主图 MA。这三条线仍随预设切换，已在用户文档写明。

## 独立审查

### 第一轮（提验前）

verifier 只读审查，裁决 **修后可合**：Critical 1（C1 MA 线色未接真实图表）、Important 5（I1 未暴露键连带改写、I2 公式绘图硬编码、I3 `setAccent` 不校验、I4 文档与行为相反、I5 无实例级断言）、Minor 6。

### 第二轮（修后，两路只读 verifier）

本地签名提交 `73fe552` 后按干净区间 `70dec3d..73fe552` 派发两路只读复审，**均裁决「修后可合」，无 Critical**；两路都确认 diff 中无删断言、无加 skip、无放宽验收，基线 `ma-settings.test.ts` 零改动。

- **A（核心语义与测试真实性）**：Important 3、Minor 5。要点：C1/I1/I3/I4 成立；三条硬口径在令牌层无反例；I5 只修一半（无实例级断言）。
- **B（集成面与文档）**：Important 2、Minor 5。要点：C1 在组件层真接通、文档与行为一致、预设与 MA 双 watch 无时序漏洞。

### 第二轮整改

| 项 | 处置 |
| --- | --- |
| B-I1 `MaSettingsDialog` 草稿与已发布状态共享 `custom` 引用，取消编辑会污染标记 | 已修（深拷贝 + 非原地改）。**核实该组件当前未被任何视图挂载**，故产品内不可触发，保留为防御性修复 |
| B-I2 C1 没有可重复的自动化断言 | 已补 e2e 第 5 条（用 `__trainerChart.ma()` 探针锁主图实例真实线色）与第 6 条（公式工作台草稿不保存不改已发布标记），并用变异抽检验证 |
| B-M1 文档写「MA25/60/144」而实现是「前三条、标签按实际周期」 | 文档改为前三条均线并写明第 4~8 条不在主题页改 |
| B-M2 对话框「恢复默认」清不掉已标记的线 | 对话框 `preset()` 显式清空标记 |
| B-M3 成交量副图 MA 线色只在验证记录披露 | 用户文档补一句 |
| B-M4 `KlineChart.vue` 残留未用导入 `DRAW_DEFAULT_COLOR` | 已删 |
| B-M5 `docs/status.md` 写 active、任务卡写 review | 统一状态置 review 并重生成状态页 |
| A-I1 `resolveCustomFlags` 把「手动改回出厂默认色」判为未自定义 | **不采纳**：若改成「颜色变了就算自定义」，公式工作台「常用 5/10/20/60」等预设按钮会把颜色冻在出厂色、主题预设色再也套不上。显式标记优先已由新增用例锁住（主题页取色即使取成出厂默认色也保留标记） |
| A-I2 `resetMaCustomColors` 清掉第 4~8 条标记却保留其颜色 | 已修：只管主题接管的前三条，第 4~8 条颜色与标记一律不动 |
| A-I3 矩阵 oracle 缺「主题状态不含均线字段」断言 | 已补断言（`overrides` 不含 `ma` 键） |
| 顺手修：`currentFlags()` 直接返回已发布 `custom` 数组 | 改为返回副本，避免保存失败时把已发布标记改脏 |
| A-M1 旧键 `trainer_theme` 双写 / A-M2 公式绘图柱色 / A-M3 预设 accent 死配置 / A-M5 公式预览图源码文本断言 | 不改，记入已知限制或已有建议卡片 |

## PR 与 #71 处置

- 本任务 PR：[#75](https://github.com/m1kuStark/a-share-kline-trainer/pull/75)（base `main`，head `task/THEME-CUSTOM-01`；两笔签名提交 `73fe552`、`2bff49d`）。
- #71：已留言说明接手范围与三处口径差异（保留 ac-xy 署名）后显式关闭（[留言](https://github.com/m1kuStark/a-share-kline-trainer/pull/71#issuecomment-7444278358)）。未使用「Closes #71」自动关闭，按用户要求在 PR 开出后关闭。

## 证据

- e2e 截图（1280×800）：`theme-preset-comfort-dark.png`、`theme-custom-direction-clamped.png`、`theme-reset-classic-dark.png`
- 桌面 1920×1080：`desktop-theme-page.png`、`desktop-theme-ma-custom.png`、`desktop-chart-comfort-ma.png`、`desktop-chart-ma-custom.png`、`desktop-chart-ma-custom-inspected.png`、`desktop-chart-reset.png`
- 窄屏 420×860：`narrow-420-theme-top.png`、`narrow-420-theme-bottom.png`

## 已知限制（如实披露）

- **全量测试本机未全绿**：2 项 `release-launcher` 失败因端口 8787 被用户实例 PID 31700 占用（错误文案相同），在 main 基线上同样失败，与本轮改动无关；整改后未重跑全量。
- e2e 只跑了本任务的 6 条用例，未跑全量 journey。实跑中发现 `e2e/ma-settings.spec.ts`、`e2e/indicator-contrast.spec.ts`、`e2e/formula-manager.spec.ts` 仍指向 2026-12-05 已移除的入口（训练页「设置均线」按钮、设置面板「公式指标」分栏），已存为独立建议卡片，未在本任务执行。
- 公式绘图柱（`web/src/formulaPlot.ts:65` 的 volstick/colorstick 涨跌色）仍未接主题，属首轮审查 I2 的另一半；已存为独立建议卡片。
- 公式工作台「均线设置」的草稿会被外部改色整体重置（`FormulaStudio.vue:93` 的深度 watch），用户未保存的周期编辑会丢；已存为独立建议卡片。
- 预设 `tokens.accent` 仍是死配置：各预设 accent 恰等于该模式 CSS 默认值，接线会写出与样式表派生值不同的 `--color-accent-text/tint/fill`，造成经典预设下的真实漂移，故不接线。
- 旧键 `trainer_theme` 与新键 `trainer_theme_state` 并行写入（迁移兼容），只有一处写一处读。
- 本机曾缺 codemirror 系列依赖（阻断 build 与真实 UI 检查），按用户拍板用 `npm install --no-save` 补装进共享 `node_modules`；`package.json` 与 `package-lock.json` 未改动。
- 本轮不发布：1.4.0 未打 tag、未发布，本功能属下一版本。
