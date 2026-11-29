# PORT-FALLBACK-01 发布与桌面端口回退窗口放宽

```json
{
  "id": "PORT-FALLBACK-01",
  "title": "发布与桌面端口回退窗口放宽",
  "owner": "integrator",
  "state": "review",
  "milestone": "M5",
  "base_commit": "2703c39",
  "summary": "本机 WinNAT 排除段 8762–8861、8874–8973 把默认端口 8787 上方连续 40 个候选全部覆盖，发布启动器与桌面端两套邻近端口回退都在 40 次内找不到可用端口，导致零配置启动失败。把两套回退预算同步放宽到 200 次，保持 preferred+1 起向上就近选端口语义；本机真实探测从 8787 落到 8862。",
  "next_action": "候选代码 a57a354（最终 HEAD d2e5176）已过 14 项复用门禁（gate-20261129T050042Z-b8f2f0b8）；用户已要求继续打包，下一步合入 main，再按 1.3.8 打包交最终验收。未推送、未发布。",
  "allowed_paths": [
    "scripts/release/launcher.cjs",
    "server/test/release-launcher.test.ts",
    "desktop/src/port-conflict.ts",
    "desktop/test/port-conflict.test.ts",
    "docs/work-items/tasks/PORT-FALLBACK-01.md",
    "docs/verification/2026-11/PORT-FALLBACK-01/**",
    "docs/status.md",
    "docs/work-items/README.md"
  ],
  "depends_on": [],
  "docs_impact": {
    "update": [
      "docs/work-items/tasks/PORT-FALLBACK-01.md",
      "docs/verification/2026-11/PORT-FALLBACK-01/README.md",
      "docs/status.md",
      "docs/work-items/README.md"
    ],
    "reason": "这是发布/桌面端口回退预算的实现修复，产品规则仍是既有的自动改用邻近可用端口；只更新任务卡、验证记录、生成状态与任务索引，不改已归档的历史验证结论。"
  },
  "verification_refs": [
    "docs/verification/2026-11/PORT-FALLBACK-01/README.md"
  ],
  "integration_ref": "a57a3542a5dcbd9f601ea18290845dcd9ee92d58",
  "acceptance_ref": null
}
```

## 背景

用户在主线最终验收时追问四个基线失败的严重度。复核发现 `server/test/release-launcher.test.ts` 的两个 PORT-01 失败不是纯测试噪声：本机 `netsh int ipv4 show excludedportrange protocol=tcp` 的保留段包含 8762–8861 与 8874–8973，默认 8787 上方 40 个候选 8788–8827 全部落在保留段。发布启动器 `findFallbackPort` 与桌面 `pickFallbackPort` 都只扫 40 次，零配置启动会报“默认端口 8787 与其上方 40 个邻近端口都不可用”。

## 改动

- `scripts/release/launcher.cjs`：`PORT_FALLBACK_ATTEMPTS` 40→200，并补充 WinNAT 整段保留的注释。
- `desktop/src/port-conflict.ts`：`FALLBACK_ATTEMPTS` 40→200，注释同步。
- `server/test/release-launcher.test.ts`：PORT-01 夹具把 8788–8827 全标为 EACCES，首条回退断言必须越过 +40；新增纯函数用例，默认预算下第 41 个候选 8828 必须被选中，probed 长度 41。
- `desktop/test/port-conflict.test.ts`：新增默认预算跨过整段 40 口保留区的用例，期望 start 8828，boundPorts 中 >8787 共 41 个。

## 边界

- 仍不引入随机端口或 `listen(0)`；显式配置端口的语义不变（失败报因，不自动换端口）。
- 本机真实探测 `findFallbackPort(8787)` 返回 8862，证明 200 次预算能跨过整段保留区。
- 这不是用户新功能验收，也不改变主线整体验收结论；打包、推送、发布仍需用户授权。
