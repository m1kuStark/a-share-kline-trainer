# 脚本入口

| 命令 | 用途/副作用 |
|---|---|
| py scripts/agent-routing/route.py --repo ROOT --contract JSON --out 外部新JSON | [影子路由](agent-routing/README.md)，只读Git与证据，不调用模型或合入 |
| task -- create/list/prepare/verify/promote/cleanup | [工作副本与候选集成](../docs/engineering/parallel-development.md)，不push、不reset |
| agent:dev | 独立构建预览、数据库和动态端口；Ctrl+C结束服务 |
| journey -- 参数 | 冻结真实样本、独立构建/服务、浏览器与独立证据 |
| acceptance:gate -- --branch ID --tdx-root 目录 [--spec spec] [--no-browser] | [验收入口](acceptance/README.md)：独立构建/库/冻结样本，health与最小浏览器冒烟，证据JSON+MD，始终清理 |
| acceptance:report | 只读报告页，默认127.0.0.1:4789，汇总门禁与已知红灯 |
| acceptance:test | 门禁纯函数单测（环境清理、个人库拒绝、快照校验） |
| build:journey | 仅生成独立journey构建及manifest，不启动服务 |
| verify:baseline | 文档、单测、类型、隔离生产构建、样本M2、完整Journey；不写个人库/生产dist |
| verify:candidate -- --base SHA --task ID | 增加范围影响检查，干净精确提交通过才生成候选证明 |
| docs:check / docs:impact | 链接/任务结构与基础SHA差异检查 |
| docs:status / -- --check | 生成或验证派生状态，禁止手改生成区 |
| release:source -- --out 新目录 | [公开源码导出](../docs/engineering/public-source.md)，仅允许干净提交与仓库外新目录；不上传 |
| release:windows -- --node-archive ZIP --node-checksums TXT --out 新目录 | [Windows打包](../docs/engineering/release-build.md)，独立构建与不可覆盖产物 |
| node scripts/release/verify.mjs --package 解压目录 --report 包外JSON | 只读核对实际文件、散列和文档链接；不替代启动和浏览器验收 |
| tsx scripts/assess-recording-size.ts 冻结day文件 [结果json] | 只读样本测算录制表示大小；无个人库或TDX写入，不是浏览器性能验收 |
| tsx scripts/assess-recording-compression.ts 冻结day 同批gbbq 结果json [codec模块路径] | 比较表示/gzip，逐步还原相等；可选载入开发者指定codec固定版本与实验结果对照 |
| verify:m1 / verify:m2 | 既有全量实源核验；可设TRAINER_VERIFY_DIR指定输出目录，默认保留原路径兼容 |

运行结果在`.runs/run-*/artifacts`，manifest记录版本/路径，snapshot.json记录实际样本内容。工具退出后保留诊断；正式证据复制到verification再清理该run。不要盲删运行中的目录，不按端口杀未知进程。完整候选命令保留单测、构建、M2和全量浏览器闸门，M1另按数据变更范围运行。

本 M9 候选树的 Windows 本机预览、Journey 在未指定 `TDX_ROOT` 时读 `TRAINER_TDX_LOCAL_DEFAULT`（本机 TDX 根目录，不写进仓库）；两者都未设置则退回标准安装位置探测。显式 `TDX_ROOT`（包括自备夹具）优先，不会回退到别的目录。Journey 遇到缺源即报错；交互预览保留原有未连接状态。Journey 先冻结样本，浏览按钮回归只选择当次副本，不弹系统目录框、不保存个人配置。手动预览仍可换目录；安装包和要求显式 `--tdx-root` 的验收门禁不受此约定影响。

源码入口：[运行层](runtime.ts)、[Git层](worktree.ts)、[候选验证](verify-candidate.ts)、[文档工具](docs.ts)。配置不覆盖用户全局设置、真实TDX或个人训练数据库。

用户提供的一键诊断工具原包与展开源码见[诊断工具](../tools/diagnostics/README.md)；实际生成的用户报告需脱敏并留在本地。

Z code小任务委派遵循[模型协作规则](../docs/engineering/model-delegation.md)；通过[GLM任务看板与后台派发](agent-monitor/README.md)查看Prompt、最近活动、完成答复和独立复核状态。
