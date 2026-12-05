# 自动验证不再等人选择通达信目录

候选 `task/M9-ACCEPT-HOLD`，未提交，基线 `d7cf295990f27df273f2514382bb40a838c9db1c`。仅改开发脚本和测试，不改产品源码、安装配置、训练库或市场目录。

- **为什么会弹。** [R3 全量失败记录](../M9-DATA-REPORT-01/journey-r3.json)中的 `data-update.spec.ts` f 项模拟“无来源”，点击原生浏览按钮；原测试没有替身，POST 到真实 `/api/setup/select-directory`。宿主用 PowerShell `FolderBrowserDialog.ShowDialog` 等选择，5 分钟超时；浏览器只愿意等 10 秒，可能早已失败，后台窗口还在。四场历史全量都有这项失败；未重新调起原生框打扰用户。仅设置 `TDX_ROOT` 并不能消除这次主动点击。
- **怎么改。** Windows 开发预览与 Journey 的只读源默认 `D:\MySoftWares\TDX`；显式 run 源和 `TDX_ROOT` 优先，不用别的源掩盖错误。每次 Journey 仍独立冻结样本。测试中只代替宿主选择动作，照常点按钮，并用真实服务检查所选目录；保存另行截断，人工安装、向导和已有独立端点测试不变。
- **证据。** [来源先红](source-red.log) exit 1，选中的候选竟是空白字符串而不是本机路径。[定向单测](target-unit.log) exit 0，4 文件 42/42，包含真实快照截断/源文件不变、错误显式源不得回退、设置 API 及运行隔离。[真实 Edge](edge-receipt.json) exit 0，11/11、零重试/跳过。未设置父进程 `TDX_ROOT`。原失败用例 465ms；服务端 access log 的真实选择 POST 为 0、真实检查 POST 为 1；[逐测试记录](edge-results.log)。[矩阵](matrix.yaml)三行[严格绑定](binding.log)，新单测[实名](test-ids.log)。这不是对原生窗口外观或用户签字的证明。
- **变异核对。** 把实际快照入口改回未经处理的空白/默认候选，第一条新增单测必死（见 RED）；把快照路径换成真实目录或在收到选择后不检查，真实按钮用例的 POST body、服务器检查结果或后续保存目标断言必死。自动化不对原生窗口作视觉验收，手动粘贴路径、失败反馈另有专项覆盖。

复跑（在候选根目录；会话内不提供 `TDX_ROOT`，不可设置为个人训练数据库）：

```powershell
$env:TDX_ROOT = $null
node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts server/test/journey-snapshot.test.ts server/test/e2e-runtime.test.ts server/test/setup-onboarding.test.ts server/test/runtime-isolation.test.ts
npm run journey -- e2e/data-update.spec.ts e2e/setup-paste.spec.ts e2e/formula-capabilities.spec.ts --retries=0
```

## 最终复核：隔开父进程的保存目录

首轮复核在干净环境之外找到两个反例：[两项先红](isolation-red.log)。一是受管运行继承了另一个预览的热切换开关和保存目录，服务即使收到快照路径也会去读别的选择；二是候选验证入口把三个空格当路径，先 `resolve` 成工作树，后续不能再用本机默认源。现在在 **创建 manifest 之前**去掉空白，并且只把本次运行拥有的目录和切换模式送进子进程。人工预览的保存目录仍在本 run 中。独立子进程实际调用服务的 `loadConfig`，锁住快照、SQLite、保存目录和来源标签；另测预览入口实际写入自己的选择，未用 mock 返回配置。证据的原始 `.log` 由本目录的 `.gitignore` 显式保留，不改变仓库通用忽略规则。

- [最终单测](unit-final.log) 5 文件 **57/57**；[具名列表](test-ids-final.log)。[严格绑定](binding-final.log) **5/5**，open=0，RED=0。
- [最终 Edge](edge-final.json) **11/11**，零重试、零跳过。父进程故意带错误热切换标记和目录：不存在的目录始终没有创建，选择按钮 **471ms**，服务端选择、保存、应用请求均为 0，真实目录检查恰为 1。这次运行及其 [逐条结果](edge-final-results.log) 与首轮区分。
- [最终源码指纹](scope.json)只覆盖 6 个工具、说明及测试文件，不覆盖整版、不代表用户验收。[命令及原生退出码](commands.json)。本轮不为原生系统框的外观背书，也不将专项绿灯抵消其他全量失败。
另用[独立真实预览](preview.json)验证：父进程未设 `TDX_ROOT`，通过当前 dev 服务 HTTP 读取的有效根确为 `D:\MySoftWares\TDX`，选择记录和 SQLite 都在该 run 内，服务已停止；没有靠检查代码常量代替启动。
同一冻结样本通过 [M2 训练闭环的 24 个检查](M2-e2e-report.md)，退出 0；本轮未重跑全仓 Edge，不改写 R3 的 314/17/1 记录。
[独立工程复核](review.md)：两项 Important 均已关闭。
文档门禁另列：[四个原始退出码](doc-gates.json)。`check`、`status`、`status --check` 均因旧卡 `CHART-ANALYSIS-01` 状态冲突而退出 1；单卡 `impact` 对整个既有 M9 未提交工作树比较，计入了其他公式卡的文件，退出 1。未更改旧卡、扩大白名单消警或手写派生摘要。这些失败不作为整版绿色收据。
