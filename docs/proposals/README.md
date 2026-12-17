# 提案与实施计划

- [K 线训练器自有公式架构（单一口径）](formula-native-architecture.md)：产品只保留一套公式语义，不再支持通达信口径、不提供切换；通达信写法由仓库开源的规则文件（`skills/formula-migration/`）加用户自己的聊天 AI 改写后再粘回训练器。P0 已冻结，P1 保留影子分析，P2 默认执行原生求值并提供可定位诊断，P3 存量迁移与退役仍是提案。

- [动画基础设施](animation-infrastructure.md)：时钟、取消与宿主设计。当前实现见[图表显示](../specs/chart/display.md)与[陪伴规格](../specs/companion.md)。

- [新手引导：分章实操](onboarding-tour.md)：开始训练、公式 IDE 可切章，使用真实按钮与成功状态。旧七步稿的[落点](onboarding-tour-rollout.md)和[风险](onboarding-tour-acceptance.md)仅供追溯。

- [两点价格尺与区间统计并存](two-point-price-ruler.md)：保留区间统计是现行要求；独立价格尺入口及吸附方案待验证，尚未实现。

- [涨停起点训练](limit-up-start-training.md)：不新增独立模式，作为随机模式创建页的可选条件；训练从涨停日 E 收盘开始，E+1 只做次日可交易性校验，训练时长复用随机模式周期，不额外限制事件前可见 K 线；已在 `task/LIMIT-UP-START-01` 实现，待合入、未发布。

- [2026-11 后续开发计划](development-plan-2026-11.md)与[首批步骤](development-batch-2026-11.md)：历史批次，非当前任务清单。

- [主图均线参数设置](ma-settings.md)：固定八条周期/颜色、日周月共用配置；实施及验证见 MA-01。

- [自适应强弱模型协作](adaptive-model-routing.md)：先交付合同与影子路由，再接独立验证、派发和分类审查。

- [首次接入与首页反馈批次计划](first-use-batch.md)：历史拆分计划；首批模块与运行接线已进入 V1 候选，后续用户反馈改为起止日期及主动目录选择，不能按旧清单重复派发。
- [v0.4 训练时钟、条件单与成交理由设计](v0.4-training-clock-orders-notes.md)：历史目标；阶段时钟和价格条件单已有实现，录制/理由的实际残项按[后续计划](development-plan-2026-11.md)及现行规格重新切分，不按旧清单从零派发。
- [首次接入与通达信发现](tdx-onboarding.md)：历史方案。当前由用户粘贴路径或浏览确认，见[安装指南](../user/install.md)。
- [操作录像机与自动验收](session-recorder/README.md)：历史设计；录制与只读回放已交付，自动业务重放等后续目标须区分。现行规则见[录制规格](../specs/recording.md)。

- [工程架构及并行开发建议](engineering-parallel.md)：工作副本和候选集成已实施（DEV-01）；共享合约、图表适配层及来源版本等仍有未落地部分。现行协作步骤见[并行开发协议](../engineering/parallel-development.md)。
- [并行实施细节](parallel-development.md)：目标运行隔离、任务所有权与候选集成步骤。
- [GPT 与 GLM 协作框架改进](zcode-orchestration-v2.md)：目标架构与落地顺序；统一文件状态、CLI 与适配已有候选实现，余下边界和验收以ORCH-STATE-01及[控制循环](../engineering/controller-loop.md)为准，不代表公开发布。

- [M9-04 公式系统产品化](M9-04-formula-product-ui.md)：公式库、只读 API、挂图与内置示例的早期设计；当前启停、独立预览和诊断见[公式规格](../specs/formulas.md)。

文档治理设计已接受并实施，现行规则见[工程协议](../engineering/README.md)，原稿移入历史。提案描述目标，不代表当前实现或用户已验收。
