# 开发协议

- [Git 工作流](git-workflow.md)：main 不变量、分支/worktree、PR、合并与每周体检。
- [提交规范](commit-convention.md)：Conventional Commits、Task trailer、示例与豁免。
- [CI 门禁](ci.md)：本地 hooks、PR 必需检查、发布门禁与失败处理。
- [隐私门禁](privacy-gate.md)：私有公式内容不入库/不推送的边界、忽略规则、推送前扫描与截图纪律。
- [隐私门禁扫描细则](privacy-gate-scanning.md)：路径级增量检查、二进制内容扫描、指纹边界、CI 接线与自测。
- [发布与版本](release.md)：稳定/预览通道、签名 tag、发布检查清单与回滚。
- [渐进读取](reading.md)：规则继承、模块索引、上下文预算。
- [文档更新](documentation.md)：任务、证据与状态的责任和命令。

- [公式 agent 接口](formula-agent-api.md)：本地只读 validate/evaluate/list 契约、错误码、随机训练遮蔽、curl 与 scripts/formula-agent.mjs 示例。
- [测试门禁](testing.md)：什么检查证明什么，何时必须浏览器和视觉验收。
- [验收门禁运行器](acceptance-gates.md)：新分支如何跑独立最小门禁、写最小 spec、读证据与已知红灯。
- [并行开发](parallel-development.md)：当前约束、任务所有权和集成方式。
- [模型协作](model-delegation.md)：四路策略、强模型介入边界和GLM配置核验。
- [GLM失败模式账本](glm-failure-patterns.md)：回调触发重读、反例沉淀、修复预算和下一次合同教学输入。
- [产品开发分工](product-development.md)：ORCH关闭后的产品主线、任务基线核对与GLM完整接线职责。
- [Worker Contract](worker-contract.md)：v1合同、压缩证据报告和控制层历史；[实施计划](../proposals/adaptive-model-routing.md)。
- [Z code CLI经验](zcode-cli.md)：实际参数、完成通知、限流与输出预算。
- [Codex CLI经验](codex-cli.md)：GPT 会话中枢桥的实测契约（会话续接、写入者锁、缓存命中、Windows 沙箱的 Git 元数据 Deny、强制安全口径与风险功能判定）与 run_codex.py 用法。
- [GLM任务看板](glm-observability.md)：用户可见的后台任务、实时活动与独立验收状态。
- [派发工具用量与能力改进](../proposals/delegate-usage-and-capacity.md)：原生会话统计、官方额度与桌面快照已交付；自动会话策略和多模态接线仍属后续候选。
- [录制实施](recording-delivery.md)与[共享合同](recording-contract.md)：本批分工、接口和验收边界。
- [录制v2合同](recording-v2-contract.md)：已获用户实施授权的紧凑版本、校验与增量持久化接口。
- [v2并行调度](recording-v2-dispatch.md)：独占文件、依赖顺序、并发槽位与统一验收。

此处为现行工作规则；未落地的源码重构放[提案](../proposals/README.md)。

- [阶段验收返修合同](stage-feedback-20260919.md)：价格基准、保存、操作筛选与按日回放。

- [Zcode官方能力核对](zcode-official-capabilities.md)：附件、事件流、上下文与Hook边界。
- [M3发布合同](release-m3-contract.md)与[公开源码边界](public-source.md)：便携包、独立公开历史及许可证检查。
- [Windows打包](release-build.md)：运行时校验、隔离构建及发布文件结构。
