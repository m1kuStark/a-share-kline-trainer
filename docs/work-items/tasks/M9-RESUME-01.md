# M9-RESUME-01 在 v1.3.9 上恢复与续接公式指标

```json
{
  "id": "M9-RESUME-01",
  "title": "以 v1.3.9 为基线恢复公式指标并核对训练时点",
  "milestone": "M9",
  "owner": "integrator",
  "state": "active",
  "base_commit": "9215b88b5172cd829e76e4ca8d59ab7335932833",
  "summary": "在 task/M9-ACCEPT-HOLD 对齐 v1.3.9，恢复公式库与图表；校正训练时点、切周期和只读回放；隐藏时间日线跨周期分组已验证原型，但因隐私问题撤回。",
  "next_action": "参数首版已接入；核对全量门禁与 Windows 安装，隐藏时间周/月 K 分组保留为待裁定项。",
  "allowed_paths": [
    "desktop/electron-builder.yml",
    "desktop/test/m9-*.test.ts",
    "package.json",
    "scripts/build/formula-engine-bundle.mjs",
    "scripts/formula-agent.mjs",
    "scripts/runtime/run.ts",
    "server/README.md",
    "server/src/api.ts",
    "server/src/db.ts",
    "server/src/index.ts",
    "server/src/tdx/industry.ts",
    "server/src/formulas/**",
    "server/test/formula*",
    "server/test/formulas/**",
    "server/test/formula-engine/**",
    "server/test/m9-*.test.ts",
    "server/test/chart-pane-layout.test.ts",
    "server/test/frontend-contract.test.ts",
    "server/test/drawing-persistence-contract.test.ts",
    "server/test/recording-chart-capture.test.ts",
    "web/README.md",
    "web/src/api.ts",
    "web/src/chartPaneLayout.ts",
    "web/src/formulaIndicators.ts",
    "web/src/formula-engine/**",
    "web/src/components/FormulaSettings.vue",
    "web/src/components/TrainingSettings.vue",
    "web/src/components/KlineChart.vue",
    "web/src/components/docs/**",
    "web/src/views/Training.vue",
    "web/src/views/SessionReplay.vue",
    "e2e/README.md",
    "e2e/drawing-basis.spec.ts",
    "e2e/formula-*.spec.ts",
    "e2e/m9-deferred.spec.ts",
    "docs/specs/README.md",
    "docs/specs/formulas.md",
    "docs/engineering/formula-agent-api.md",
    "docs/work-items/milestones/M9.md",
    "docs/work-items/README.md",
    "docs/work-items/tasks/M9-RESUME-01.md",
    "docs/work-items/tasks/M9-PARAMETERS-01.md",
    "docs/status.md",
    "docs/verification/2026-11/M9-RESUME-01/**",
    "docs/verification/2026-12/M9-PARAMETERS-01/**"
  ],
  "docs_impact": {
    "update": [
      "docs/specs/formulas.md",
      "docs/work-items/tasks/M9-RESUME-01.md",
      "docs/engineering/formula-agent-api.md",
      "docs/specs/README.md",
      "e2e/README.md"
    ],
    "reason": "重开分支开发，不改变 v1.3.9 的已发布范围、原撤出记录或 C2 人工验收状态。"
  },
  "depends_on": [
    "M9-DEFER-01"
  ],
  "verification_refs": [
    "docs/verification/2026-11/M9-RESUME-01/README.md",
    "docs/verification/2026-11/M9-RESUME-01/formula-data-boundaries.md",
    "docs/verification/2026-11/M9-RESUME-01/masked-period-groups.md"
  ],
  "acceptance_ref": null,
  "integration_ref": null
}
```

## 本轮约束与验法

- 只同步已存在的 `task/M9-ACCEPT-HOLD`。历史候选保留在 `codex/m9-before-v1.3.9@fe09897`，发布标签和 `main` 不移动。
- 逆向恢复 PR #60 中的公式变更；先跑真实 Fastify + SQLite/行情夹具的回归，再处理共享图表和运行器冲突。撤出专用反断言在 `v1.3.9` 保留，M9 工作树用恢复后的契约替代。
- 训练求值沿用 v1.3.9 绑定快照：开盘不读取当日日线终值，跨周期计算只看已披露日线。行业辅助序列逐条按同一推进时点截断。运行中隐藏时间的月 K 可查看，但暂不挂载或试算公式。独立行情语义与训练语义明确分开。
- 不改动用户通达信公式、交易设置、行情目录和训练库。只读回放不主动访问公式库，只能把本页已加载的公式作为辅助叠加，并明确标成非录像数据；公式版本冻结留待独立任务。
- 门禁：公式矩阵、绑定快照/API 测试、构建、隔离浏览器粘贴/校验/主副图/推进/回放，以及 docs 校验。工程结果不等同于人工验收；不推送、不合并、不发布。
## 公式数据边界续接

- 快照故障已统一到图表业务码；公式错误不附持久事实，盲训/随机局仅得到通用诊断且不能取证券上下文。旧局无快照 ID 时仍按原路径读取。
- 行业指数在日线按日期对齐；周/月轴直接或经辅助公式读取均提示仅支持日线。聚合口径在补足行业自身交易日、停牌错位和开收盘分组的对拍之前不开放。
- 切周期未返回时，图表与公式保留已显示周期；历史窗口用同一周期和游标。组件重置时旧加载器及响应均作废；复权与切周期重合时，目标周期画线只读恢复，不覆盖持久化数据。
- [上一轮数据边界回归](../../verification/2026-11/M9-RESUME-01/formula-data-boundaries.md)；[隐藏时间的周/月引用验证](../../verification/2026-11/M9-RESUME-01/masked-period-groups.md)。相对分组原型在开收盘及补历史对拍通过，复核发现逐根映射可辅助反推真实日期，已从活动源码撤回。旧月键、开眼揭晓及历史游标未改。

## 余项（仍阻断整批提验）

1. [参数首版](M9-PARAMETERS-01.md)已按[产品调研](../../verification/2026-11/M9-RESUME-01/formula-product-research.md)接入设置、临时试算、保存和挂图。试算覆盖不会回写缺省值；结果见[专项记录](../../verification/2026-12/M9-PARAMETERS-01/README.md)。
2. 隐藏时间的对齐口径待用户确认。建议隐藏态直接周/月 K 和公式都用遮蔽日历、揭晓后用真实日历；需锁住补历史、画线、录像与揭晓切换。直接月 K 的旧 `YYYY-MM` 标签问题仍在，运行中隐藏时间的直接月 K 继续禁用公式。
3. 重跑全量门禁，保留并单列基线失败；修复 Windows 安装器依赖下载后，在隔离环境验证安装、运行与卸载。不拼接定向通过数。人工验收不继承历史 C2，本候选未合入、未发布。
