# PACK-SMOKE-01 验证记录

日期：2026-11-29。范围：修正后的 NSIS 冒烟脚本在 1.3.8 安装包上的真实安装/启动/卸载。产品代码与安装包未改动。

## 候选与产物

- 工作树：`.control/worktrees/PACK-SMOKE-01`，分支 `task/PACK-SMOKE-01`，基点 `54f9dfa`（main）。
- 改动文件：`desktop/scripts/smoke-desktop.mjs`、本任务卡、本目录、`docs/status.md`、`docs/work-items/README.md`。运行时工作树为未提交修改；提交哈希见任务卡 `integration_ref`。
- 安装包：`a-share-kline-trainer/desktop/release/kline-trainer-desktop-setup-v1.3.8-windows-x64.exe`，126,487,090 字节，SHA-256 `be6e68843dbfd7a2026fb6c9c8e70cc4fcab04c2ebbff18e6bd62c10393d4e43`。
- 环境：Windows，Electron 安装版经 NSIS 落盘；测试场景 `%TEMP%\pack05-nsis-VUvSja`，安装端口 9720；宿主 `ELECTRON_RUN_AS_NODE` 在启动安装版前移除。

## 最终运行

命令（工作树根）：

```
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
node desktop/scripts/smoke-desktop.mjs --target nsis --installer "D:/Superlinear_Academy/Stock_WorkSpace/a-share-kline-trainer/desktop/release/kline-trainer-desktop-setup-v1.3.8-windows-x64.exe"
```

结果：exit 0，`SMOKE_PASS total=388.1s`。阶段摘要：

- `nsis-install`：静默安装完成；`K线训练器.exe` 与 `resources/app-update.yml` 存在；两个快捷方式创建。
- `nsis-run`：health 200 / status=ok / currentVersion=1.3.8；homepage HTML；窗口标题出现；关窗优雅退出 0；端口可重绑且 health 拒绝，无孤儿。
- `nsis-uninstall`：卸载器启动器退出 0；随后异步清理。
- `nsis-residue`：应用文件清空（仅 `Uninstall K线训练器.exe` 可留）；两个快捷方式全部移除；窗口数回到 0。
- 最终日志：`smoke-fixed3.log`（本目录）。

## 失败与返修

1. 原始冒烟：`nsis-uninstall` 退出 `4294967295`，19 项文件残留。根因：自定义目录安装未带 `/currentuser`，卸载器找不到安装登记，按默认目录卸载。
2. 第一次修正后：卸载器启动器退出 0，但固定等 2s 断言仍报 19 项残留。复查为 NSIS 卸载器父进程先退出、清理子进程异步完成，2s 内看到“19 项→9 项→0 项”中间态。改为轮询最多 60s。
3. 第二次修正后（fixed2）：`nsis-uninstall` 启动器退出 0，但 60s 后目录、HKCU 键、快捷方式仍在。根因：卸载命令未传 `_?=<installDir>`；临时目录没有可用 `InstallLocation` 时，卸载器按默认目录卸载并退出 0。补 `_?=` 后通过。
4. 环境问题：首次冒烟安装版 exe 不健康，`--version` 输出 `v24.22.2`；宿主 `ELECTRON_RUN_AS_NODE=1` 使 Electron 以 Node 运行。启动前删除该变量后恢复。

## 环境限制

- 本次最终运行的安装阶段记录 `no new HKCU uninstall key detected (recorded, not asserted)`。测试机残留一条旧的 per-machine HKLM 卸载登记（指向早期探索的临时目录 `%TEMP%\pack05-nsis-us1uAk\installed`），当前会话非管理员无法删除，可能干扰 per-user 登记；因此本轮只断言文件与快捷方式清理，没有断言注册表键。先前正常 per-user 默认路径安装已实测写入 HKCU 卸载键（`UninstallString` 含 `/currentuser`），卸载器可清目录与键。
- 本机真实 NSIS 冒烟会瞬态创建/清理快捷方式与卸载键；不触碰个人训练库。
- 这不是用户对安装包的最终验收；未重建安装包、未推送、未发布。

## 判定

冒烟脚本修正有效：1.3.8 安装包在本机完成真实静默安装、启动、关窗退出、无孤儿与文件/快捷方式清理，最终 `SMOKE_PASS`、exit 0。注册表键断言受测试机旧 HKLM 残留限制，已在上面披露；不据此宣称安装包发布验收通过。
