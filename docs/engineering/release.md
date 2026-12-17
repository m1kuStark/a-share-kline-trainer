# 发布与版本

版本与更新通道是"对外承诺"；源码 push 不是发布。发布规则与 [Git 工作流](git-workflow.md)、[CI 门禁](ci.md) 配套。

## v1.4.0 的反馈发布条件

一键反馈是本版发布前置项。[本机流程](../specs/feedback.md)通过不能替代[真实联调](../../services/feedback/README.md)。1.4.0 候选已配置独立收件地址。构建前后都要复核开关与回执；服务可用不代表已发布客户端。

1. 先确认可正式使用的 HTTPS 地址、接收主体与告知、保存和删除规则、限频、费用与应急停用。不要把开发测试域名当正式地址，不改旧安装版所用的更新源。若选境外平台，先确认数据处理和平台恢复副本的告知。
2. 使用 Pages 时按[双包核对步骤](../../services/feedback/worker-lab/README.md)检查两个文件的摘要、生产与预览绑定、实际运行版本和收件开关。控制台显示成功或 GET 返回预期状态都不能代替真实收件。独立测试环境只提交虚构信息。验证实际落库、重启重试、断网与限流、受理编号、转交及通知、删除与停用。确认不附加私人材料，原文不进入诊断副本、运维日志和 GitHub。
3. 在服务端 `feedback.ts` 的 `releaseFeedback` 中填写获批的公开地址与告知，核对正文保存天数与云端清理策略一致。禁止将数据库或 GitHub 授权放入训练器。确认后更新发布摘要，重新打包；在安装版和 ZIP 实测反馈、邮件退路、离线练盘与旧版更新。正式部署、上传和发布分别需要授权。

## 版本

- 语义化版本 `MAJOR.MINOR.PATCH`；`package.json`、CHANGELOG、tag、GitHub Release 必须一致。
- 版本号在任务分支上修改；**只有包含该版本提交的 main 才能打 tag**。
- 不修改已发布 tag；发现错误时发新 patch。

## 稳定 / 预览双通道

| 通道 | 来源 | 行为 |
|---|---|---|
| 稳定 | GitHub Release latest + 稳定更新 feed | 默认用户可见；只在用户验收通过后移动 |
| 预览 | 预览 feed / GitHub pre-release（可选） | 需显式加入或明确标注；**不得写稳定 latest 指针** |

预览版不得再次"检查更新即被普通用户看到"。发布脚本与 feed 同步必须分开处理两个通道；切换通道前先完成对应治理任务。

## tag 与 Release

- 从干净 main 打 **annotated + signed tag**：`git tag -a vX.Y.Z -m "vX.Y.Z"`，签名配置后自动签名。
- 发布资产至少：NSIS 安装包、ZIP 免安装包、`SHA256SUMS`；按发布手册逐项核对并记录 SHA256。
- Windows ZIP 的服务端除编译后的 JS 外，只允许一个 ESM 入口：`server/dist/formulas/engine-bundle/index.mjs`。解压后核对该文件及清单摘要，用随包 Node 和隔离数据库离线校验一个自写公式；不能用桌面包运行结果代替。
- GitHub Release 说明写用户可见行为变化；预览版标 pre-release，不写"latest 稳定"。
- 追溯：任务卡 `integration_ref` → 版本提交 → tag → Release → 验证记录。

## tag-release 脚本（2026-11-11 起）

`npm run release:tag -- --version X.Y.Z` 默认 **dry-run**，只打印计划；加 `--execute` 才创建签名 annotated tag。校验项：

- 当前分支必须是 `main`，工作树干净；`--version` 与 `package.json` 一致。
- `CHANGELOG.md` 必须有对应版本小节，且 `web/src/whats-new/<版本>.json` 必须存在。脚本只检查存在性，不核实文案。
- 本地/远端 tag 不存在；最新 main CI run 必须 success 且覆盖当前 HEAD（可用 `--skip-ci-check` 仅用于离线演练）。
- `--push` 推送 tag；`--release --notes <文件> [--asset <文件>...] [--prerelease]` 创建 GitHub Release。实际发布仍须按下面检查清单人工核对资产与通道。

## 更新说明只维护一份摘要

1. 核对上一个公开包和要发布的**实际源码树**，列出用户现在能点到的入口及使用限制。测试数字、任务号、临时目录、未上线的联网功能、私有公式和验收判断不写进摘要。
2. 编辑 `web/src/whats-new/<版本>.json`，在 [索引](../../web/src/whats-new/index.ts) 收录。`date` 是说明最后维护日，不推定发布日期。每版一至四条，每条一句，不用分号、链接或路径。版本变化同步首页、用户指南和安装页。
3. 在仓库根运行 `node scripts/release/notes.mjs`。把输出原样放在 [CHANGELOG](../../CHANGELOG.md) 第一节 `## 版本号（说明更新于 YYYY-MM-DD）` 后的第一个段落，也用作 GitHub Release 摘要。另起段落补充操作变化和限制。国内镜像请用 `node scripts/release/notes.mjs --mirror` 输出的单行文本，见[发布手册](../release/desktop-release-manual.md)。两条命令均只打印，不上传。
4. 在标准测试中运行 [摘要一致性检查](../../server/test/release-notes-alignment.test.ts)，再跑 `npm run journey -- e2e/release-notes.spec.ts --retries=0`。检查的是本机索引、文档、生成结果和弹窗，不证明真实镜像已同步，也无法自动判断所有功能是否已被写全。冻结前仍要逐条手验。摘要有改动就重建候选包；同版本已读用户通过「关于与更新 → 更新日志」重看，不清本机记录。

源码版本、安装包验收、授权发布、线上可下载是四个不同事实。稳定版发布须另获明确授权，完成腾讯云安装包与清单部署，并核对 GitHub、镜像和实际升级链路；不能根据 tag 或该文件的日期宣布发布。

## 发布前检查清单

1. `git status` 干净；main 与 origin/main 一致或已推送。
2. `npm run verify:baseline` 通过并保存收据；journey 失败项已定性。
3. 主代理真实 UI/视觉检查通过（产品行为改动时）。
4. 用户验收记录已写（发布物验收，不是源码 push）。
5. 版本号/CHANGELOG/README 口径一致；`docs:check`、`docs:status -- --check` 0 error。
6. `npm run release:tag -- --version X.Y.Z` dry-run 通过 → `--execute --push`；Release 资产按需用 `gh release create` 上传 → 核对 SHA256SUMS。
7. 只移动对应通道的指针；稳定 feed 不指向预览。

## 历史发布快照

> 历史（2026-11-29）**v1.3.9** 已按用户验收授权发布：内容为用户验收的 1.3.8 安装包同源代码（成交点与图表空间、右拖区间统计与自由价格尺、历史行情快照绑定、成交理由与录像回放、随机训练涨停起点等）加版本号与发布文档变更；NSIS 向导版与 ZIP 兜底版同批发布，稳定 feed 与国内镜像同步。该次发布不包含 M9 可执行公式系统；滚动交易日历 CAL-ROLLING-02 未合入。v1.3.8 当时未单独发布，除已撤出的 M9 模块外，其内容已并入本版。v1.3.7 为已验收未发布的验收候选（安装包与收据见 docs/verification/2026-11/REL-137）。

> 历史（2026-11-12）**v1.3.7 候选**（CHART-LAYOUT-01 / UI-TOOLBAR-03 / CHART-MEASURE-04）已在本地打包交用户人工验收：未打 tag、未发 GitHub Release、未移动稳定更新 feed、未上传国内镜像；用户验收通过后才执行发布步骤。

> 历史（2026-11-11）v1.3.4 / v1.3.5 / v1.3.6 已补**签名 annotated tag**（分别指向 100f5c8 / 3ef59fe / 527ab29）；GitHub 仅 **v1.3.6 为 pre-release**（setup / blockmap / ZIP / SHA256SUMS），latest 稳定版仍为 **v1.3.3**。v1.3.4/v1.3.5 无 GitHub Release；正式稳定版等 v1.4.0。

## 回滚

- 代码：`git revert` 新提交回滚，不 reset 共享历史。
- 发布：先恢复 feed/tag 指向可用的稳定版本，再发 patch；已安装用户的数据迁移保持兼容。
- 任何回滚写验证记录与任务卡，不静默处理。
