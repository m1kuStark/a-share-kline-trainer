# THEME-CUSTOM-01 自定义主题配色与预设主题

```json
{
  "id": "THEME-CUSTOM-01",
  "title": "自定义主题配色与预设主题",
  "owner": "integrator",
  "state": "review",
  "milestone": "GH-202612",
  "base_commit": "70dec3d",
  "summary": "把 PR #71（ac-xy，LOCAL-THEME-PRESETS）的三套预设接手改造为完整的自定义主题配色功能：提供五套预设主题（经典深色、经典浅色、柔和深色、高对比深色、暖调浅色），并允许用户逐项自定义界面强调色与图表配色（方向色、背景、网格、坐标轴文字、十字光标、MA/MACD/KDJ 线、画线默认色），实时预览、单项恢复预设、全局恢复默认。按用户 2026-12-06 拍板：涨跌方向色锁死红涨绿跌（只允许在红系/绿系色相带内调整），K 线锁死阳空阴实，主题只存本机浏览器且不写入录像契约。实现采用覆盖层：未自定义且使用经典预设时，图表样式输出与 1.4.0 逐值一致。均线线色与既有「MA 设置」共用一份数据（`trainer_ma_settings`）：主题页取色器直接写 MA 设置的线色并标记为已自定义，预设色只套到未自定义的线；公式预览图的涨跌色改读主题令牌。",
  "next_action": "PR #75 已开出（base main，正文保留 ac-xy 署名），#71 已留言说明接手与三处口径差异后关闭。修后两路独立复审裁决均为「修后可合」、无 Critical，其 Important/Minor 已在 2bff49d 整改；门禁、四处变异抽检、6 条 e2e（最终绿跑 run-7a35ffed）与画布像素实测已齐。下一步：等 required checks（docs / verify / pr-policy）通过后合入 main，合入后回填 integration_ref。",
  "verification_refs": [
    "docs/verification/2026-12/THEME-CUSTOM-01/README.md"
  ],
  "acceptance_ref": null,
  "allowed_paths": [
    "docs/work-items/tasks/THEME-CUSTOM-01.md",
    "docs/work-items/milestones/GH-202612.md",
    "docs/work-items/README.md",
    "docs/status.md",
    "docs/verification/2026-12/THEME-CUSTOM-01/**",
    "docs/specs/chart/display.md",
    "docs/user/chart-analysis.md",
    "web/src/themeTokens.ts",
    "web/src/theme.ts",
    "web/src/maSettings.ts",
    "web/src/indicators.ts",
    "web/src/phasePrice.ts",
    "web/src/drawingOverlays.ts",
    "web/src/components/KlineChart.vue",
    "web/src/components/TrainingSettings.vue",
    "web/src/components/MaSettingsDialog.vue",
    "web/src/components/FormulaPlotPreview.vue",
    "web/src/components/RangeStatisticsDialog.vue",
    "web/src/styles.css",
    "server/test/theme-customization.test.ts",
    "e2e/theme-customization.spec.ts"
  ],
  "depends_on": [],
  "docs_impact": {
    "update": [
      "docs/work-items/tasks/THEME-CUSTOM-01.md",
      "docs/work-items/milestones/GH-202612.md",
      "docs/work-items/README.md",
      "docs/status.md",
      "docs/verification/2026-12/THEME-CUSTOM-01/README.md",
      "docs/specs/chart/display.md",
      "docs/user/chart-analysis.md"
    ],
    "reason": "新增用户可见的主题预设与逐项自定义功能，需同步图表显示规格、用户图表说明、任务索引、里程碑、状态页与验证记录。"
  },
  "integration_ref": null
}
```

## 边界（用户 2026-12-06 拍板）

- **方向色锁死红涨绿跌**：涨只能在红系色相带内调整，跌只能在绿系色相带内调整；不允许反转成绿涨红跌，也不允许涨跌同色系。
- **K 线锁死阳空阴实**：任何预设与自定义下 `candle.type` 恒为 `candle_up_stroke`；PR #71 浅色预设的实心 K 线改回。
- **只存本机浏览器**：沿用 localStorage，不写服务端应用设置，不写入录像契约，回放不还原录制时主题。
- **接手 PR #71**：在其预设基础上扩展，合并时保留 ac-xy 署名并关闭 #71。
- **MA 线色与「MA 设置」共用一份数据（用户 2026-12-06 拍板，回应审查 C1）**：主题页的 MA 取色器直接改 `trainer_ma_settings` 里的线色并标记为已自定义；预设色只套到未自定义的线，周期由 MA 设置独占、主题不触碰。为此 `allowed_paths` 扩到 `web/src/maSettings.ts` 与 `web/src/components/MaSettingsDialog.vue`。
- **公式预览图并入本任务（用户 2026-12-06 拍板）**：`web/src/components/FormulaPlotPreview.vue` 的涨跌色改读 `chartPalette()`，使公式工作台与导出对比的预览图跟随当前预设与逐项覆盖。

## 与 PR #71 的差异（必须如实记录）

- #71 的「柔和深色」用柔蓝 `#7e9fc4` 表示下跌，违反红涨绿跌硬口径，本任务改为绿系柔和色。
- #71 的「经典浅色」把 K 线改为实心（`candle_solid`），违反阳空阴实硬口径，本任务改回 `candle_up_stroke`。
- #71 把浅色主题整体换成白底柔红/墨绿，会改变所有浅色用户的既有观感；本任务保留 1.4.0 的经典浅色为默认，把新观感放进独立预设。
- #71 的 `chartDirectionColor()` 靠比对硬编码色值做映射，易漏；本任务改为方向语义（up/down/flat）直接取令牌。
