# PACK-SMOKE-01 NSIS 冒烟安装/卸载与 Electron 环境修正

```json
{
  "id": "PACK-SMOKE-01",
  "title": "NSIS 冒烟安装/卸载与 Electron 环境修正",
  "owner": "integrator",
  "state": "closed",
  "milestone": "M5",
  "base_commit": "54f9dfa",
  "summary": "1.3.8 安装包本身可安装、启动、关窗退出、卸载干净；冒烟失败来自测试自身的四处问题：自定义 /D= 静默安装未带 /currentuser；卸载侧中途只补 /currentuser 又丢了原有的 _?=<installDir>，卸载器 initMultiUser 找不到临时目录登记就按默认目录卸载（仍退出 0），19 项全留；卸载器父进程先退出、清理子进程异步完成，固定等 2s 会把 19 项→9 项→0 项的中间态误判为残留；宿主若继承 ELECTRON_RUN_AS_NODE=1，安装版 Electron 会当作 node 运行，永不创建 server/窗口。修正冒烟：安装 /S /currentuser /D=、卸载 /S /currentuser _?=、残留轮询最多 60s、启动前移除 ELECTRON_RUN_AS_NODE；最终 SMOKE_PASS 388.1s、exit 0。",
  "next_action": "已签名提交并合入 main；在最终主线门禁通过后交付 1.3.8 安装包与 SHA-256 给用户验收；安装包不重建、不推送、不发布。",
  "allowed_paths": [
    "desktop/scripts/smoke-desktop.mjs",
    "docs/work-items/tasks/PACK-SMOKE-01.md",
    "docs/verification/2026-11/PACK-SMOKE-01/**",
    "docs/status.md",
    "docs/work-items/README.md"
  ],
  "depends_on": [],
  "docs_impact": {
    "update": [
      "docs/work-items/tasks/PACK-SMOKE-01.md",
      "docs/verification/2026-11/PACK-SMOKE-01/README.md",
      "docs/status.md",
      "docs/work-items/README.md"
    ],
    "reason": "这是发布冒烟测试脚本的修正，产品安装包与运行时代码不变；只需任务卡、验证记录、生成状态和任务索引。"
  },
  "verification_refs": [
    "docs/verification/2026-11/PACK-SMOKE-01/README.md"
  ],
  "integration_ref": "main@51da7d2aa539304303d23577bff3ba6758f10794",
  "acceptance_ref": null
}
```

## 背景

1.3.8 安装包冒烟在 `nsis-uninstall` 阶段失败：卸载器退出 -1，临时安装目录 19 项文件全部保留。复核发现安装包本身没有坏：按正常 per-user 路径静默安装（`/S /currentuser`）后，HKCU 卸载键写成 `%LOCALAPPDATA%\Programs\a-share-kline-trainer`，同一卸载器 `/S /currentuser` 退出 0、目录与注册表键都被清掉。

冒烟原命令有四个错误假设：

1. 自定义目录静默安装只传 `/S /D=<installDir>`，没有 `/currentuser`。安装器把文件落到目标目录，卸载器 `un.onInit` 的 `initMultiUser` 仍可能按注册表/默认目录重写 `$INSTDIR`。
2. 卸载需要同时带 `/S /currentuser` 与 `_?=<installDir>`。中途修正只补了 `/currentuser`、丢了原有的 `_?=`；临时安装目录没有可用登记时，卸载器按默认目录卸载并退出 0，临时目录原样留下。最终两者都显式传。
3. 卸载器父进程先退出，真正删文件/清注册表的子进程还在跑。冒烟固定等 2s 就断言，实测看到“19 项→9 项→0 项”的中间态，误报残留。
4. 冒烟继承宿主环境。本次宿主带有 `ELECTRON_RUN_AS_NODE=1`，安装版 exe 被 Electron 当作 node 执行，`--version` 输出 `v24.22.2`，health/窗口永远不出现。

## 改动

- `desktop/scripts/smoke-desktop.mjs`：静默安装改为 `/S /currentuser /D=<installDir>`；静默卸载保留原有 `_?=<installDir>` 并补 `/currentuser`（安装器升级旧版也显式传 `_?=`）；启动安装版前从子进程环境删除 `ELECTRON_RUN_AS_NODE`；残留断言改为轮询“应用文件为空且卸载键消失”，最多 60s。
- 最终冒烟：`SMOKE_PASS total=388.1s`、exit 0；安装/健康检查/窗口/优雅退出/无孤儿/文件清理/快捷方式清理全过。
- 新增本任务卡与验证记录；`docs/status.md`、`docs/work-items/README.md` 由生成器/集成人回填。

## 边界

- 不重建安装包，不改变产品代码；1.3.8 产物哈希不变。
- 冒烟仍是本机真实 NSIS 安装/卸载，会瞬态创建并清理 HKCU 卸载键与快捷方式；不触碰个人训练库。
- 这不是用户对安装包的最终验收；打包、推送、发布仍需用户明确授权。
