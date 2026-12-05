# LOCAL-THEME-PRESETS 图表主题预设

```json
{
  "id": "LOCAL-THEME-PRESETS",
  "title": "设置页增加图表主题预设",
  "owner": "integrator",
  "state": "review",
  "milestone": "M6",
  "base_commit": "9215b88",
  "summary": "主题设置提供经典深色、经典浅色、柔和深色；浅色红绿实心，深色阳空阴实；不包含卖出盈亏着色。",
  "next_action": "整理为单提交 PR，提交实际验证结果，等待维护者评审。",
  "allowed_paths": ["web/src/theme.ts", "web/src/styles.css", "web/src/indicators.ts", "web/src/components/TrainingSettings.vue", "web/src/components/KlineChart.vue", "server/test/theme-presets.test.ts", "server/test/frontend-contract.test.ts", "server/test/kdj-indicator.test.ts", "e2e/theme-presets.spec.ts", "docs/work-items/**", "docs/status.md", "docs/specs/chart/display.md", "docs/user/chart-analysis.md", "web/src/components/docs/library-adapter.md"],
  "depends_on": [],
  "docs_impact": {"update": ["docs/specs/chart/display.md", "docs/user/chart-analysis.md", "web/src/components/docs/library-adapter.md"], "reason": "说明主题入口、持久化、配色及蜡烛实体约定。"},
  "verification_refs": [],
  "integration_ref": null,
  "acceptance_ref": null
}
```

## 范围与实现

在训练默认设置增加主题分栏，提供经典深色、经典浅色、柔和深色三个预设，选择立即生效并保存本机浏览器偏好，训练与回放共用。经典浅色为白底、浅灰绿网格、柔红上涨与墨绿下跌，红绿 K 线均为实心；两个深色预设沿用阳空阴实，柔和深色采用柔红/柔蓝。

K 线、VOL/MACD 柱体、阶段价位线与方向文字使用同一主题方向色；MACD/KDJ 线色按深浅背景适配。自定义 MA、画线颜色和交易规则保持原值；无自定义主题编辑器。S 徽标保持主线蓝色，本 PR 不包含盈亏着色及其账户/录像字段。

## 验证

整理基线为 `9215b88`，从原本地提交中提取主题源码与测试，浅色实心调整一并纳入；保留原历史备份和独立 B/S 分支。未操作个人库与通达信目录。

此前定向主题、前端契约、KDJ、阶段价格测试通过；Edge 实际检查覆盖 1440/1024 两种宽度、三个预设、即时切换、刷新恢复及无横向溢出，独立运行 `run-db4e9d93-31a9-4747-9606-3c664977afec`。浅色实心后续实图由主代理检查，运行 `run-6a171dc8-acb2-4336-9c73-f055c9a1176a`（该次运行同时含独立的 B/S 行为，不作为纯主题完整门禁证明）。原日志与截图留在本机 `.runs`，不提交行情、数据库或截图。

重组后 `npm run build` exit 0；docs:check exit 0（216 条既有长度提示）、docs:status -- --check exit 0。生成摘要纳入本次提交以满足文档 CI。docs:impact 的 10 项越界均为根目录既有未跟踪个人预览图及 start.txt，它们不纳入提交。

`npm test` exit 0：服务端 167 文件 / 1922 项通过（720.35s），桌面端 35 文件 / 371 项通过（44.74s），共 2293 项通过。日志 `.runs/theme-pr-tests.log`，测试对象为重组后的主题源码（提交 `b36be6c`；随后仅回填本验证正文）。桌面夹具已有重复 `maxTries` 键警告不影响退出码，不在主题范围内修改。构建日志 `.runs/theme-pr-build.log`。未执行发布候选全量 Journey/M2 门禁，测试不代替用户验收。
