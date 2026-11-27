# ENG-ACCEPT-01 可复用验收门禁与已知红灯盘点

```json
{
  "id": "ENG-ACCEPT-01",
  "title": "可复用验收门禁运行器、最小 spec 模板与已知红灯盘点",
  "owner": "acceptance",
  "state": "review",
  "milestone": "ENG",
  "base_commit": "e22fc554766982b1189994e228de4e795b2bb120",
  "summary": "新增 scripts/acceptance/gate.ts 可复用最小验收运行器：参数化 worktree/分支/TDX_ROOT/spec/输出目录，独立 run 与 SQLite、显式冻结样本、个人库前后指纹、manifest 所有权、生产构建、health 与 effectiveDir 校验、可选最小 Playwright 冒烟，失败也保留证据并始终清理。配套最小 spec 模板、纯函数单测、独立报告页（默认 127.0.0.1:4789）与 red-lights.json。补 6 个条件单/范围创建快照测试并显式绑定 1 个既有覆盖，剩余 3 个订单语义行与 proposed_default 留待产品确认。runtime-isolation 取消用例的 Windows 进程树清理红灯记录为环境性已知失败，未改产品语义或削弱断言。门禁 --spec 的 Windows 路径缺陷也已修复（playwrightFilterPath 回归单测），候选提交 88d4c13。",
  "next_action": "候选提交 88d4c13 已修复 --spec 路径并复验：acceptance:test 6/6，最小门禁 gate-20261127T213618Z-ebddff38 14 项全过。待用户按报告页验收后合入 main；合入时回填矩阵 6 个创建行 test_ids（docs/status 已在本分支生成），剩余 3 个订单行与 ORDER-TPLUS1-SELL 需用户确认 oracle 后另开任务。",
  "allowed_paths": [
    "package.json",
    "scripts/README.md",
    "scripts/acceptance/**",
    "server/test/conditional-orders.test.ts",
    "server/test/train-range-preview.test.ts",
    "docs/engineering/README.md",
    "docs/engineering/acceptance-gates.md",
    "docs/verification/README.md",
    "docs/verification/2026-11/ENG-ACCEPT-01/**",
    "docs/work-items/tasks/ENG-ACCEPT-01.md",
    "docs/status.md",
    "docs/work-items/README.md"
  ],
  "depends_on": [],
  "docs_impact": {
    "update": [
      "package.json",
      "scripts/README.md",
      "scripts/acceptance/README.md",
      "scripts/acceptance/templates/minimal-smoke.spec.ts",
      "docs/engineering/README.md",
      "docs/engineering/acceptance-gates.md",
      "docs/verification/README.md",
      "docs/verification/2026-11/ENG-ACCEPT-01/README.md",
      "docs/verification/2026-11/ENG-ACCEPT-01/result.json",
      "docs/work-items/tasks/ENG-ACCEPT-01.md",
      "docs/status.md",
      "docs/work-items/README.md"
    ],
    "reason": "新增验收入口与运行规则，必须让后续分支知道如何写最小 spec、证据在哪、哪些红灯仍开放；不改变产品规格或用户验收边界。"
  },
  "verification_refs": ["docs/verification/2026-11/ENG-ACCEPT-01/README.md"],
  "integration_ref": "88d4c133830d87089324d36762452109fb62205c",
  "acceptance_ref": null
}
```

## 交付范围

1. **可复用运行器**：`scripts/acceptance/gate.ts` + `gate-lib.ts` + `gate-browser.ts`，复用 runtime 层的 `createRun/buildRun/startServer/runEnv` 与冻结快照，不另造启动栈。
2. **最小 spec 模板**：`scripts/acceptance/templates/minimal-smoke.spec.ts`，只断言 manifest、health、`data-dir` 隔离、`#app` 挂载与无页面异常，不 1:1 复刻用户操作。
3. **已知红灯盘点**：`server/test/runtime-isolation.test.ts` 取消用例、条件单矩阵 11 open、E2E 基线存量失败；可安全补测的创建/范围快照已补，其余列证据、影响与下一步。
4. **独立报告页**：`scripts/acceptance/report.ts` + `red-lights.json`，独立端口只读展示当前门禁和红灯，不占 trainer 端口。

## 验证事实

- 纯函数单测：`npm run acceptance:test`，6 pass / 0 fail（约 339ms）。
- 门禁 `--spec` 路径修复：`gate-lib.ts` 新增 `playwrightFilterPath()`，`gate.ts` 调用并保留 worktree 内校验；回归单测在 `gate-lib.test.ts`，候选提交 88d4c13。旧行情绑定 spec 3/3、REPLAY spec 2/2 均在新门禁内通过（REPLAY 需 `--build journey`）。
- 干净提交门禁：`gate-20261127T175054Z-ba88ccff`，commit `0f10d9b08f45de7a5f65b796d987c5365cb131a3`，dirty=false，status=passed，production 构建 7s，run `run-feba6594-5c26-4e0c-a97a-93e4f48f00b1`，URL `http://127.0.0.1:1084`，15 项检查全过，清理确认 pid/health/ready/lock 全部退出，个人库前后指纹一致。提交前门禁 `gate-20261127T174046Z-966e59b4` 同样通过（target-clean warning，保留为首次证据）。命令与逐项结果见[验证报告](../../verification/2026-11/ENG-ACCEPT-01/README.md)。
- 条件单矩阵补测：`conditional-orders.test.ts` 3 个 tier 创建快照、`train-range-preview.test.ts` 4 个 range/bars 创建快照；定向 vitest 退出码 0。
- 浏览器最小门禁由 root 串行通过：gate-20261127T213618Z-ebddff38，commit 88d4c13，14 项含 browser/cleanup/personal-db，run-aeb13437，端口 9240；此前 gate-20261127T175525Z-9b4f62f6（c368a51）同样 14 项通过。

## 边界

- 不编辑共享矩阵 `.zcode/skills/ai-harness/matrix/**`、`docs/status.md`、`docs/work-items/README.md`，由集成人回填。
- 不合并 main、不推送、不发布；提交签名并带 `Task: ENG-ACCEPT-01` trailer。
- 测试只用独立 `TRAINER_DB`；运行器本身也拒绝个人训练库路径。
- runtime-isolation 红灯未修：本机 taskkill/进程查询延迟 35–108s，超出 20s 树杀与 45s 取消预算；放宽会突破取消预算，降低断言会削弱门禁，留作环境治理/Job Object 后续任务。
