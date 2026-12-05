# M9-IDE-02 验证记录

任务：[M9-IDE-02](../../../work-items/tasks/M9-IDE-02.md)（公式工作台八项验收返修与通达信兼容性）。

## 1. 范围与环境

- 分支 `task/M9-IDE-02`，工作树 `D:/Superlinear_Academy/Stock_WorkSpace/.control/worktrees/M9-IDE-02`，基线 `70dec3d16b9c30ced839cf3af78e716642569599`。
- 冻结行情：`D:/MySoftWares/TDX` 的六文件样本，`snapshotTdx` 截止 2026-09-16 后复制到独立 run；不读个人训练库、不写 TDX 目录。
- 浏览器：系统 Edge，Playwright 真实鼠标/键盘；每 run 单 worker、独立端口/SQLite/构建/manifest。
- 证据截图：[`screenshots/`](screenshots/README.md)。用户原式（骑牛成交量、六龙连山、知行多空）只在隔离 run 中读取，截图 09 含原文，**未提交**。

## 2. 引擎与兼容预览

三条真实公式在 `tdx-a-share-v1`、独立预览、400 根合成日线台架上直接求值，均返回 `ok`：

| 公式 | outputs | drawings | 警告数 | 主要缺项 |
|---|---:|---:|---:|---|
| 骑牛成交量 | 3 | 7 | 7 | FROMOPEN（VVOL 跳过）、DYBLOCK 及 Z21/Z31/Z41/Z51 级联 |
| 六龙连山 | 10 | 0 | 38 | DYBLOCK、FINANCE(40/41/33/20)、INBLOCK×4、HY_INDEXC/O/L/H、HY_INDEXADV/DEC、`999999$CLOSE` |
| 知行多空 | 6 | 1 | 4 | DYBLOCK、Z2、生命诅咒线只有绘制结果、TXT_POS |

台账手算警告数对应：骑牛 2＋5 级联＝7，六龙 38，知行 4。固定文字 `DRAWTEXT_FIX` 与 `DRAWNUMBER_FIX` 为纯绘制 no-op，不阻断；缺行业宽度、外部指数和未实现 FINANCE 编号按缺项处理，不用 0 或系统时钟伪造。知行多空仍提示「暂未绘制 DRAWLINE 图元」：`formulaPlot.ts` 只实现 STICKLINE/DRAWTEXT/DRAWNUMBER/DRAWICON，DRAWLINE 事件尚未有画法，本批不扩展。

兼容预览只放开 `MissingFormulaDependency` 的逐句跳过；解析错误、语法错误、运行时结构性错误仍整体失败。跳过变量后引用它的语句降级为警告；只有绘制结果的变量被数值引用也降级为警告。训练、挂图、保存仍走严格校验。

`FROMOPEN` 仍按基线在 `tdx-a-share-v1` 报盘中时钟缺失，不以 240 分钟或系统时间伪造；兼容预览因此跳过 VVOL，其余输出照常。`FILTERX` 新增反向过滤：信号成立时把其前 N 根输出清零，信号自身保留。`TR` 补为三差取最大。`VAR2STR` 的逐柱字符串序列未实现，独立预览按缺项跳过该句；`CON2STR` 取末值格式化。字符串辅助公式仍按未声明方言求值，对象辅助公式使用自身方言。

## 3. 测试

定向单测（改前 RED 18 失败，改后）：

```
npx vitest run --config server/vitest.config.ts server/test/formula-quick-fix.test.ts server/test/formula-studio-ma-quickfix.test.ts server/test/formula-capabilities.test.ts server/test/formula-engine/interpreter/functions/logical.test.ts
```

结果：**95/95 通过**（quick-fix 31、studio 8、capabilities 16、logical 32、editor-language 8），退出码 0。连同契约回归 `formula-dialect` 17、`formula-export-compare` 14、`formula-finance-type` 8，共 **134/134 通过**，退出码 0。审查返修后复跑。

类型检查：

- `npm run typecheck:web`：退出码 0。
- `npx tsc -p server/tsconfig.json --noEmit`：退出码 0。

全量单测、生产构建与门禁结果见第 6 节。

## 4. 浏览器用户旅程

新增 [`e2e/formula-ide.spec.ts`](../../../../e2e/formula-ide.spec.ts)，覆盖：独立工作台顶栏仅「校验/保存」、无返回按钮、唯一预览入口；全角标点分组修复、悬停改前/改后与高亮、全部应用、Ctrl+Z 整批撤销；长行编辑区内部横滚且不撑宽页面；中文 Ctrl+F；切换公式后 Ctrl+Z 不跨文件；兼容公式运行预览出现兼容警告与 canvas。

```
$env:TDX_ROOT='D:/MySoftWares/TDX'; npm run journey -- e2e/formula-ide.spec.ts --retries=0
```

- 首跑 `run-31503951-71e3-4d33-86f5-893055d3d71e`：失败。新建草稿后等不到悬停，页面被迟到的公式库加载重新选回内置公式。修法：先等 `.library-row` 为 6 且名称非空，再点新建，并等名称为空。
- 复跑 `run-0f8d48c2-b8a7-4028-ae49-550c84fea55c`：失败。兼容预览同时有「行业目录不可读」与「兼容预览」两条提示，严格模式拒绝多元素文本断言。修法：按 `hasText: '兼容预览'` 定位具体提示行。行业目录提示来自旅程六文件快照没有 `T0002` 行业文件，不是本次回归。
- 终跑 `run-14b41ea5-164e-445d-9ac6-09dcbbe23f79`：**1 passed（6.0s）**，退出码 0；日志在 `artifacts/journey.log`。本轮只跑该 spec，不代表全量 Journey。
- 回退 FROMOPEN 宽语义后复跑 `run-97b7c6ec-f2cc-4abf-b6c1-79f58d450c48`：**1 passed（6.1s）**，退出码 0，`browser-results.json` 与 `.last-run.json` 均 passed。
- 审查返修后复跑 `run-948f96b2-704e-43a4-ab84-f3ad9ec40cc1`：**1 passed（5.8s）**，退出码 0，`journey.log` 记录通过。

## 5. 真实 UI 视觉检查

主代理在独立预览服务（1600×1000、1440×900、1024×700；深/浅主题）完成检查：

- [`10-quickfix-hover-final.png`](screenshots/10-quickfix-hover-final.png)：快捷修复分组与「改前/改后」预览卡可见，高亮落在差异字符。
- [`11-long-line-final.png`](screenshots/11-long-line-final.png)：长行只让编辑区内部横滚（`.cm-scroller` client 962 / scroll 2268），页面无横向溢出。
- [`12-search-final.png`](screenshots/12-search-final.png)：Ctrl+F 中文面板、位置在顶部，含「全部替换/区分大小写/正则表达式/整词」。
- [`13-studio-light-final.png`](screenshots/13-studio-light-final.png)、[`14-studio-1024-final.png`](screenshots/14-studio-1024-final.png)：浅色与 1024 宽下工作台重排，检查器纵向堆叠，无横向溢出。
- [`15-quickfix-preview-final.png`](screenshots/15-quickfix-preview-final.png)：预览卡已移到组行之前，长列表滚动时仍可见。
- [`16-compat-synthetic-final.png`](screenshots/16-compat-synthetic-final.png)：合成公式 `Z:STRCAT(DYBLOCK,''); A:CLOSE; B:MA(CLOSE,2);` 在独立预览成功，无 inspector-error，问题栏只列 DYBLOCK 兼容提示。

1024 宽下检查器宽 968 且纵向堆叠，body 的 scrollWidth 与 clientWidth 同为 1024。真实三公式的 09 截图含用户原式，不提交；只保留合成公式证据。

## 6. 门禁

- 全量 server 套件（排除 `release-launcher.test.ts`）：`npx vitest run --config server/vitest.config.ts --exclude server/test/release-launcher.test.ts`，**225 个文件、2922 项通过**，退出码 0，469.8s。回退 FROMOPEN 宽语义后重跑，四方契约回归均恢复。
- `release-launcher.test.ts` 的 7 项未纳入本机全量：用户正在运行的 `D:\MySoftWares\a-share-kline-trainer\K线训练器.exe`（PID 31700）占用 127.0.0.1:8787，测试把 8787–8827 当作保留段并拒绝该现场。未终止用户进程；该文件不属本任务变更，CI 干净环境可跑。
- 桌面端：`npm run test:desktop`，**35 个文件、371 项通过**，退出码 0。
- 生产构建：`npm run build`（typecheck:web、build:server、build:web），退出码 0。
- 文档门禁：`npm run docs:check` 0 errors / 250 warnings（历史文长提示）；`npm run docs:status -- --check` 0/0；`npm run docs:impact -- --base 70dec3d… --task M9-IDE-02` 0 errors，32 个路径。
- 浏览器：`e2e/formula-ide.spec.ts` 1 passed（`run-97b7c6ec…`），只覆盖本任务新增用例，不代表全量 Journey。
- 候选证明（`npm run verify:candidate` / 整批 Journey）尚未跑；未通过前不宣称整批验收。用户验收仍以实际安装包/界面操作为准，机器绿灯不等于用户验收。

## 7. 已知边界

- 兼容预览在独立预览（`contextMode=standalone`）下生效，不限方言；训练、挂图、保存依旧严格。
- 行业目录缺文件时会出现附加提示，不影响兼容预览本身。
- `DRAWLINE` 仍未绘制；外部指数、未实现 FINANCE 编号、行业宽度只报缺，不补造。
- 全角字符覆盖 ；，（）＝＋－＊／％＜＞［］；其余全角符号仍走语法错误与人工修改。
- 撤销历史按文件重建；未保存草稿切走即丢弃（既有行为），本批未改。
- 快捷修复的组件级回归读取 `.vue` 源码文本，真实交互由 `e2e/formula-ide.spec.ts` 覆盖；该 spec 当前不在 CI `verify` 内，合入前需单独跑。

## 8. 远端候选

- 2026-12-06 只读审查后追加修复：`VAR2STR` 改为逐柱序列缺项（不再把末值当逐柱文本），`CON2STR` 保留末值格式化；补 `FILTERX`/`TR` 编辑器补全；清掉 `FormulaStudio` 的死 `close` emit、`.studio-back` CSS 与 `App.vue` 的死监听；修正本文 FILTERX 方向与兼容预览方言口径；`DRAWNUMBER_FIX` 的 4/5 参宽容与 e2e 不在 CI 的边界已写入规格/已知边界。修复后定向 **134/134**、typecheck 0、e2e `run-948f96b2` 1 passed。

- 分支 `task/M9-IDE-02` 已推送，候选提交 `4411cecf9f6b50d905e90d0f295b6a4e4999eec3`（签名 `G`），base 为 `70dec3d16b9c30ced839cf3af78e716642569599`。
- PR [#76](https://github.com/m1kuStark/a-share-kline-trainer/pull/76)（ready for review），标题 `fix(formula): 修复公式工作台八项验收反馈`。
- CI run [47575619228](https://github.com/m1kuStark/a-share-kline-trainer/actions/runs/47575619228) 对 `4411cec`：`docs` pass 42s、`pr-policy` pass 25s、`verify` pass 5m10s（2026-12-06）。
- 补记提交 `9c4eba5` 的 CI run [47576342471](https://github.com/m1kuStark/a-share-kline-trainer/actions/runs/47576342471)：`docs` pass 48s、`pr-policy` pass 21s、`verify` pass 5m45s。
- 审查返修提交 `960b992`（签名 `G`）的 CI run [47580974123](https://github.com/m1kuStark/a-share-kline-trainer/actions/runs/47580974123)：`docs` pass 50s、`pr-policy` pass 33s、`verify` pass 5m22s。
- 本机未生成 `candidate-proof.json`：`verify:candidate` 会包含 `release-launcher` 与整批 Journey，而本机 8787 被用户正在运行的训练器占用；CI 的 `verify` 已覆盖生产构建与全量 server 单测，候选证明留待集成/合并环节在干净环境补跑。
