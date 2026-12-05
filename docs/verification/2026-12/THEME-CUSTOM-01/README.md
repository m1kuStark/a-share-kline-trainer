# THEME-CUSTOM-01 验证记录

## 范围

- 任务卡：`docs/work-items/tasks/THEME-CUSTOM-01.md`
- 分支 / 工作树：`task/THEME-CUSTOM-01` / `.control/worktrees/THEME-CUSTOM-01`
- 基线：`70dec3d`（main，1.4.0 + 补记）
- 硬口径（用户 2026-12-06 拍板）：涨跌方向色锁死红涨绿跌、K 线锁死阳空阴实、主题只存本机浏览器、接手 PR #71 并保留 ac-xy 署名
- 本轮追加两项拍板（用户 2026-12-06，回应首轮审查 C1 与 I2）：
  - **MA 线色与「MA 设置」共用一份数据**：主题页取色直接写 `trainer_ma_settings` 并标记为已自定义；预设色只套到未自定义的线；周期仍由 MA 设置独占。
  - **公式预览图并入本任务**：`FormulaPlotPreview.vue` 的涨跌色改读 `chartPalette()`。

## 门禁命令与退出码（本机实测，2026-12-06 修后）

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck:web` | exit 0 |
| `npm run build` | exit 0（typecheck + build:server + vite build，1927 modules） |
| `npx vitest run server/test/theme-customization.test.ts server/test/ma-settings.test.ts server/test/formula-studio-ma-quickfix.test.ts --config server/vitest.config.ts` | 26 passed（主题 16 + 基线 ma-settings 9 + 公式管理器 1 组） |
| `node scripts/ci/run-tests-with-retry.mjs`（全量） | exit 1；227 文件 / 2973 通过 / **2 失败**（见「已知限制」） |
| `node <skill>/scripts/check-binding.mjs --repo <工作树> --matrix <skill>/matrix/theme-customization.yaml --strict --include-untracked` | exit 0；12 行 covered=12 / open=0 / RED=0 |
| `npm run docs:check` | exit 0（0 errors，251 warnings 均为存量长度提示） |
| `npm run docs:status` → `npm run docs:status -- --check` | exit 0 / exit 0 |
| `npm run journey -- e2e/theme-customization.spec.ts`（`TDX_ROOT` 指向工作树内归档样本副本） | exit 0；4 passed / 0 failed / 0 flaky（23.5 秒，隔离端口 12292） |

`server/test/ma-settings.test.ts` 是基线测试，本轮**未改动**：自定义标记放在与 `lines` 等长的平行数组 `custom?: boolean[]` 上，持久化行仍是 `{ period, color }`，基线断言原样通过。

## 变异抽检（确认测试真能拦住回归）

| 变异 | 位置 | 结果 |
| --- | --- | --- |
| 方向色夹取失效（越界色相原样返回） | `web/src/themeTokens.ts` `clampDirectionColor` | 「方向色锁死红涨绿跌」失败 |
| 非经典预设 K 线改实心 | `web/src/theme.ts` `applyTokens` 的 `candle.type` | 「K 线恒为阳空阴实」与「经典预设下只改一项」失败 |
| 均线预设覆盖已自定义的线（C1 修复失效） | `web/src/maSettings.ts` `applyMaPresetColors` | 「均线线色与 MA 设置共用一份数据」与「旧均线数据按出厂默认推断」失败 |

三处变异均用定点编辑逐处还原（未用 `git checkout` 整文件还原），还原后 `server/test/theme-customization.test.ts` 16/16 通过。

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

## 与原卡片预期不一致的两处（如实披露）

1. **公式预览图在经典深/浅下的涨跌色改变了**。原实现按深浅写死两套色（深 `#f36c6c`/`#37b894`、浅 `#c43a42`/`#087e60`）；改读 `chartPalette()` 后，经典深/浅下取值为 `#ef4444`/`#16a34a`，与主图方向色一致。已启动卡片的 Expected result 写「经典深/浅下取值与改动前逐值相同」，但其 Objective 要求改读 `chartPalette()`，而经典令牌本身就是 `#ef4444`/`#16a34a`——两条不可同时成立，本轮按 Objective 执行。
2. **成交量副图的 MA5/MA10/MA20 线色不再跟随主题页的均线逐线自定义**。这三条线用全局 `styles.indicator.lines`（即预设均线色）。改动前主题页的均线覆盖会连带改到它们（当时用全局 `indicator.lines` 承载均线色，而主图 MA 被「MA 设置」逐实例覆盖）；改动后均线色只经 `applyMaSettings` 作用于主图 MA。这三条线仍随预设切换。

## 证据

- e2e 截图（1280×800）：`theme-preset-comfort-dark.png`、`theme-custom-direction-clamped.png`、`theme-reset-classic-dark.png`
- 桌面 1920×1080：`desktop-theme-page.png`、`desktop-theme-ma-custom.png`、`desktop-chart-comfort-ma.png`、`desktop-chart-ma-custom.png`、`desktop-chart-ma-custom-inspected.png`、`desktop-chart-reset.png`
- 窄屏 420×860：`narrow-420-theme-top.png`、`narrow-420-theme-bottom.png`

## 已知限制（如实披露）

- **全量测试本机未全绿**：2 项 `release-launcher` 失败因端口 8787 被用户实例 PID 31700 占用（错误文案相同），在 main 基线上同样失败，与本轮改动无关。
- e2e 只跑了本任务的 4 条用例，未跑全量 journey。
- 公式绘图柱（`web/src/formulaPlot.ts:65` 的 volstick/colorstick 涨跌色）仍未接主题，属首轮审查 I2 的另一半；已存为独立建议卡片，未在本任务执行。
- 预设 `tokens.accent` 仍是死配置：各预设 accent 恰等于该模式 CSS 默认值，接线会写出与样式表派生值不同的 `--color-accent-text/tint/fill`，造成经典预设下的真实漂移，故不接线。
- 本机曾缺 codemirror 系列依赖（阻断 build 与真实 UI 检查），按用户拍板用 `npm install --no-save` 补装进共享 `node_modules`；`package.json` 与 `package-lock.json` 未改动。
- 本轮不发布：1.4.0 未打 tag、未发布，本功能属下一版本。

## 独立审查

### 第一轮（提验前）

verifier 只读审查，裁决 **修后可合**：Critical 1（C1 MA 线色未接真实图表）、Important 5（I1 未暴露键连带改写、I2 公式绘图硬编码、I3 `setAccent` 不校验、I4 文档与行为相反、I5 无实例级断言）、Minor 6。

### 第二轮（修后复审）——**未完成**

修完 C1 与预览图后，按纪律应再做一次独立只读复审。本会话先后两次派发 verifier 子代理（一次全量、一次聚焦四点），均**运行二十到三十多分钟没有任何输出**，已手动停止，**未取得裁决**。因此本轮**没有**第二份独立审查结论。

首轮裁决「修后可合」的各条目均已逐项修复，并由下列本轮实测复核：C1（画布像素实测 MA 线色随预设与主题页取色变化、恢复默认后回到经典三色）、I1（经典预设只改一项的用例）、I3（主题色非法值用例）、I4（用户文档表述）、I2 的一半（预览图改读令牌）。开 PR 前是否需要补做这轮复审，由用户决定。
