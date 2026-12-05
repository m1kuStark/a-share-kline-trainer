# 任务与阶段

- [THEME-CUSTOM-01](tasks/THEME-CUSTOM-01.md)：自定义主题配色与五套预设主题（接手 PR #71 改造，保留 ac-xy 署名）；方向色锁死红涨绿跌、K 线锁死阳空阴实、主题只存本机浏览器。 工作树候选，门禁通过后开 PR；未推送、未发布。

- [PACK-SMOKE-01](tasks/PACK-SMOKE-01.md)：修正 1.3.8 NSIS 冒烟安装/卸载命令与环境，真实安装/启动/退出/卸载通过（`SMOKE_PASS` 388.1s，exit 0）；安装包未重建，待集成人提交与主线验收，未推送、未发布。

- [PORT-FALLBACK-01](tasks/PORT-FALLBACK-01.md)：发布启动器与桌面端端口回退预算 40→200，跨过 WinNAT 整段 40 口保留区。 已提交候选 `a57a354`，14 项门禁通过；待合入 main；未推送、未发布。
- [LIMIT-UP-START-01](tasks/LIMIT-UP-START-01.md)：随机模式可选「涨停起点」条件，训练从涨停日 E 收盘开始，E+1 只做可交易性校验；训练时长仍按用户选择的周期（月档或根数），不新增独立模式。 已合入 main 410dd54；待主线整体验收与打包授权；未推送、未发布。
- [DATA-HISTORY-BINDING](tasks/DATA-HISTORY-BINDING.md)：训练创建时定格选中股票日线＋权息快照，行情派生按快照读取；缺版展示持久事实并阻断，旧局不补绑。 用户已验收，已合入 main `5775e86`（本地）；未推送、未发布。
- [ENG-ACCEPT-01](tasks/ENG-ACCEPT-01.md)：可复用验收门禁、最小 spec 模板与已知红灯盘点；`--spec` 路径修复已入候选。 用户已验收，已合入 main `5775e86`（本地）；未推送、未发布。

- [CHART-UX-04](tasks/CHART-UX-04.md)：四项返修：结算层压住画线工具栏、Web 端点目录热切换与更新日线、价格尺整柱吸附与 B−A 涨跌色、画线端点收小。 本地候选，待维护者验收；未合并、未发布。

- [CHART-UX-03](tasks/CHART-UX-03.md)：合成成交点、右拖统计与价格尺；B/S 常显并点击开详情，右拖松手直出统计。 本地候选，待维护者验收；未合并、未发布。

- [CHART-RULER-02](tasks/CHART-RULER-02.md)：区间统计仅右拖，自由价格尺可吸附、拖动、精确编辑。 独立候选，未合入。

- [CHART-RULER-DESIGN-01](tasks/CHART-RULER-DESIGN-01.md)：#41 确认价格尺不替代区间统计；新交互方案与已实现范围分开。

- [CHART-SPACE-02](tasks/CHART-SPACE-02.md)：迁移成交与逐笔笔记，回收底轨和纵轴空间。 独立候选，未合入。

- [REPLAY-FACTS-02](tasks/REPLAY-FACTS-02.md)：市价理由、拒撤标注、当步阶段与订单检查点。 用户已验收，已合入 main `fd53ae5`（本地）；未推送、未发布。

- [REPLAY-FIELDS-AUDIT-01](tasks/REPLAY-FIELDS-AUDIT-01.md)：成交理由与录像字段缺口清单。交维护者按分支审核，未合入。
- [CHART-CONTRAST-01](tasks/CHART-CONTRAST-01.md)：#8 浅色模式只把 DIF/K 白线换成黑线；保留黄、紫和线宽。 #64 已合入，用户已确认。
- [ENG-RECON-03](tasks/ENG-RECON-03.md)：回填本项验收及主线提交，不代表整版验收。

> 2026-12-04：用户定位为公式系统后端开发已完成、前端待改；`task/M9-ACCEPT-HOLD` 上的改动已全部本地提交（未推送、未合入主线），首板范围冻结、整版回归与整批验收暂缓，下一步先对齐前端改法。阶段全貌见 [M9 阶段卡](milestones/M9.md)，以下为 2026-11-30 以来的逐卡记录。

> 2026-11-30：在 `task/M9-ACCEPT-HOLD` 以 `v1.3.9@9215b88` 为基线恢复公式开发；公开的 v1.3.9 不含公式功能，原 C2 候选不是本轮验收包。 当前在 [M9-RESUME-01](tasks/M9-RESUME-01.md) 收口整批门禁，[M9-PARAMETERS-01](tasks/M9-PARAMETERS-01.md) 已接入独立参数与只读试算，[M9-WORKBENCH-01](tasks/M9-WORKBENCH-01.md) 接续训练页直达和公式保存联动。本轮 [M9-FIGURES-01](tasks/M9-FIGURES-01.md) 接入主副图绘图、同周期 KDJ 与先算后裁剪；[实图、失败反例与复跑](../verification/2026-12/M9-FIGURES-01/README.md)。[M9-DIALECT-01](tasks/M9-DIALECT-01.md) 新增逐公式 A 股方言，已有[股/手、周期、日期对照](../verification/2026-12/M9-DIALECT-01/README.md)。[M9-LANGUAGE-01](tasks/M9-LANGUAGE-01.md) 将同周期调用移到公共语言层；三份本机原式已取得并原样复跑。[M9-NATIVE-EMA-01 原生对照](../verification/2026-12/M9-NATIVE-EMA-01/README.md)：本机公式A 在 420 根同表日线上三线、条件柱日期一致；[M9-DATA-REPORT-01 依赖报告](../verification/2026-12/M9-DATA-REPORT-01/README.md)：另两份原式的首缺项分别是 `HYBLOCK`、`FROMOPEN`。已找到[凡拓数创两端归属不同的本地记录](../verification/2026-12/M9-DATA-REPORT-01/industry-observations/README.md)，缺生效/公开日期，暂不回填。Windows 验证不再依赖用户选择目录，见[M9-JOURNEY-TDX-01](tasks/M9-JOURNEY-TDX-01.md)。原撤回记录见 [M9-DEFER-01](tasks/M9-DEFER-01.md)。
- [M9-FINANCE-TYPE-01](tasks/M9-FINANCE-TYPE-01.md)：修正通达信品种编号，保留旧方言；见[原探针与市场边界验证](../verification/2026-12/M9-FINANCE-TYPE-01/README.md)。
- [M9-NATIVE-MA-01](tasks/M9-NATIVE-MA-01.md)：两份原式中的三个独立均线输出逐格核对，附[收据及外部参数取样件](../verification/2026-12/M9-NATIVE-MA-01/README.md)。
- [M9-JOURNEY-REGRESSION-01](tasks/M9-JOURNEY-REGRESSION-01.md)：最新同清单整版 361/361，含真实旧包迁移；历次失败和定向单跑分别存证。
- [M9-REPLAY-IMPORT-READY-01](tasks/M9-REPLAY-IMPORT-READY-01.md)：盲训录像改走实际文件选择器，独立复审与整版开盘、收盘、回退核验已记录。
- [M9-PINNED-FILL-01](tasks/M9-PINNED-FILL-01.md)：只修徽标裁剪后的固定组内逐笔查看，不恢复旧入口。
- [M9-NATIVE-PARITY-01](tasks/M9-NATIVE-PARITY-01.md)：按日线解码、公式成交量与月 KDJ 原生口径（平价首段空白、首个有价差月起算、单精度）消除已证实的原表差异；两批原表修后逐格相符，三份沪深主板与北交所短历史日表十列回放通过，月 KDJ 改动经只读审查并修复；已提交到候选分支（未推送），不替代整版验收。
- [M9-IDE-COMPARE-01](tasks/M9-IDE-COMPARE-01.md)：首页公式设置对照同次通达信日线导出，可定位首个差异；[实测与入口](../verification/2026-12/M9-IDE-COMPARE-01/README.md)。独立于训练、回放及数据取证。
- [M9-STUDIO-PRIVACY-01](tasks/M9-STUDIO-PRIVACY-01.md)：工作台原件测试报告与公式操作日志脱敏，[取证与复跑](../verification/2026-12/M9-STUDIO-PRIVACY-01/README.md)；不改变公式试算口径。
- [M9-ACCEPT-HOLD](tasks/M9-ACCEPT-HOLD.md)：公式系统与 2026-12-05 界面重构集成为 1.4.0；推送前已把本机私有公式名换成占位符并改为按 sha256 定位本机原件，[集成与验收记录](../verification/2026-12/M9-ACCEPT-HOLD/README.md)；推送方式与本地安装验收待用户拍板。
- [M9-IDE-01](tasks/M9-IDE-01.md)：训练页公式工作台，编辑与已披露行情同屏；[实现、自测和截图](../verification/2026-12/M9-IDE-01/README.md)。数据取证仍由 M9-DATA-REPORT-01 负责，未合并或发布。
- [PACK-ZIP-COMPAT-01](tasks/PACK-ZIP-COMPAT-01.md)：PR #59 已合入，Windows 解压修复未混入依赖升级。
- [ENG-RECON-02](tasks/ENG-RECON-02.md)：#59/#60 的集成与验证收据。

- [CHART-FILL-MARKS-01 主图成交点](tasks/CHART-FILL-MARKS-01.md)：#8 的独立任务；底部逐笔详情和区间统计均保留，不涉及 M9。
- [M9-ENABLE-01 公式启停与整批候选](tasks/M9-ENABLE-01.md)：review；C2完整候选、同提交Windows ZIP/CMD/实包及主代理UI检查通过，PR55已合入；[工程交接](../verification/2026-11/M9-ENABLE-01/engineering-handoff.md)，待用户整批验收。
- [M9-EMA-WARMUP-01 公共 EMA 暖机](tasks/M9-EMA-WARMUP-01.md)：PR54已合入58ba0ffc，独立数值与兼容性证据保留；后继M9统一候选及Windows包工程检查通过，用户验收待完成。

- [ENG-PLAN-01 首批计划与任务对账](tasks/ENG-PLAN-01.md)：[批准记录](../verification/2026-11/ENG-PLAN-01/approval.md)、[22卡事实与旧E2E静态对账](../verification/2026-11/ENG-PLAN-01/README.md)；产品当前动态结果和新增用户验收未验证。

- [ENG-HEALTH-02 工程健康检查](tasks/ENG-HEALTH-02.md)：2026-11-17 本地/GitHub 对账、过时跟踪引用与文档整理；[检查记录和后续清单](../verification/2026-11/ENG-HEALTH-02/README.md)。
- [DEP-SEC-MINIMATCH-01 构建依赖安全维护](tasks/DEP-SEC-MINIMATCH-01.md)：PR52已合入df6cedd，必需检查通过、告警48已fixed；定向依赖维护及Windows包检查收据见[集成记录](../verification/2026-11/DEP-SEC-MINIMATCH-01/integration.md)，M9后继统一验收。
- [RUNTIME-CANCEL-02 取消测试生命周期](tasks/RUNTIME-CANCEL-02.md)：PR51已合入f4bbc6a；修正测试预算与夹具生命周期，生产字节不变。首轮CI设置用例超时及同提交第二轮完整通过均保留，M9后继统一整批验收。

- [ENG 工程基础设施](milestones/ENG.md)：Git/PR/发布规范与操作门禁基线（ENG-GOV-01）＋迁移用例测试预算（TEST-BUDGET-02）。

- [TEST-BUDGET-02 迁移测试预算](tasks/TEST-BUDGET-02.md)：desktop mig-inline/mig-import 真实文件 I/O 用例 5s→30s（断言不变，修 CI flake）。

- [CI-STABILITY-01 verify 崩溃重试](tasks/CI-STABILITY-01.md)：仅在无 Vitest 失败摘要时重试一次，真实断言失败不重试。

- [ENG-GOV-03 发布 tag 与追溯](tasks/ENG-GOV-03.md)：v1.3.4–v1.3.6 补签名 tag；v1.3.6 GitHub pre-release（latest 稳定仍 v1.3.3）。

- [TEST-BUDGET-03 CI desktop 预算](tasks/TEST-BUDGET-03.md)：CI verify 的 desktop 命令显式 30s testTimeout，消除 5s 超时误拦。

- [GOV-CLOSE-01 治理收尾](tasks/GOV-CLOSE-01.md)：关闭五张治理任务、记录 Dependabot 处置并固化忽略规则；产品开发交接。

- [DEP-POLICY-01 Dependabot 大版本策略](tasks/DEP-POLICY-01.md)：全局忽略 major、klinecharts 钉定忽略；major 需专项任务。

- [TEST-BUDGET-04 desktop 套件 30s](tasks/TEST-BUDGET-04.md)：desktop config testTimeout 30s，修正 TEST-BUDGET-03 CLI flag 未生效。

- [GH-202611 GitHub 反馈批次（2026-11）](milestones/GH-202611.md)：按 Issue #8 与本批 PR 处理顺序推进的批次阶段卡。
- [M9 公式系统](milestones/M9.md)：通达信兼容公式引擎，当前恢复、参数试算与挂图在 M9 本地候选上验证。

- [M9-04A 公式库与校验/只读求值服务](tasks/M9-04A.md)：SQLite formula 库、validate/evaluate 只读 API、通达信文本导入（M9-04 首卡；PR #44 已合入 main）。

- [M9-04B 公式管理 UI](tasks/M9-04B.md)：设置面板「公式指标」分栏（列表/编辑/校验反馈/粘贴导入/预览/删除；PR #45 已合入 main）。

- [M9-04C 图表挂载](tasks/M9-04C.md)：公式主图叠加与副图窗格（周期/推进/补历史/录像回放兼容；PR #46 已合入 main）。

- [M9-04D 内置示例与 agent 接口](tasks/M9-04D.md)：3 个内置示例公式幂等 seed、本地只读 validate/evaluate/list CLI 与接口文档。

- [CHART-LAYOUT-01 图表铺满高度](tasks/CHART-LAYOUT-01.md)：修复行情条 Teleport 后图表容器残留空行导致的底部空白，图表宿主铺满面板可用高度（v1.3.7）。

- [UI-TOOLBAR-03 面板固定与尺寸](tasks/UI-TOOLBAR-03.md)：悬浮工具面板固定（pin）与可调宽高（resize），持久化、双击复位、默认 6 列不变（v1.3.7）。

- [CHART-MEASURE-04 测量工具（已回退）](tasks/CHART-MEASURE-04.md)：顶栏「测量」入口与模式已按用户 2026-11-13 验收反馈取消（保留 Shift 两点测量），记录保留为 v1.3.7 历史。

- [CHART-MEASURE-05 移除顶栏测量入口](tasks/CHART-MEASURE-05.md)：回退重复的测量按钮/模式，保留既有 Shift 两点测量；v1.3.8（未发布）。

- [REL-137 v1.3.7 集成与人工验收包](tasks/REL-137.md)：三项合入后的版本集成分发与 NSIS 候选包，用户人工验收节点（v1.3.7）。

- [V137 v1.3.7 验收阶段](milestones/V137.md)：布局铺满＋悬浮面板形态＋测量工具的 v1.3.7 阶段与人工验收节点。


- [TRAIN-FEE-01 个性化佣金费率](tasks/TRAIN-FEE-01.md)：训练默认设置可配佣金率/最低佣金（0＝免 5）/卖出印花税率，新训练冻结快照。

- [SETUP-PASTE-01 目录粘贴](tasks/SETUP-PASTE-01.md)：连接通达信弹层支持手动输入/粘贴路径，保留原生选择器。

- [CHART-WEEKDAY-01 星期显示](tasks/CHART-WEEKDAY-01.md)：日K 悬浮卡/时间轴/状态条显示中文星期，周月K不加。

- [CHART-ZOOM-01 缩放与平移](tasks/CHART-ZOOM-01.md)：Ctrl+滚轮缩放、Shift+←/→ 平移快捷键，设置可改键。

- [CHART-PAN-01 时间轴拖动平移](tasks/CHART-PAN-01.md)：底部时间轴左键拖动平移，独占时间轴手势，回放可用。

- [UI-TOOLBAR-01 悬浮划线工具栏](tasks/UI-TOOLBAR-01.md)：顶栏「划线」开关＋可拖拽图形化浮层，hover 显示名称/描述。

- [UI-TOOLBAR-02 紧凑工具面板](tasks/UI-TOOLBAR-02.md)：紧凑图标优先、默认展开全部工具、常用数量任意时无纵向滚动（用户 2026-11-11 反馈）。

- [F7-DEPS-01 依赖安全升级](tasks/F7-DEPS-01.md)：vite 7.3.7、fast-uri 3.1.9/4.2.3、undici 6.29.1/7.30.1 本地等价 chore。

- [DIAG-OPLOG-01 本地操作日志](tasks/DIAG-OPLOG-01.md)：v1.3.4 验收埋点（点击/错误/API→本机 JSONL，诊断页可打开目录；不联网）。

- [CHART-MEASURE-02 两点区间测量](tasks/CHART-MEASURE-02.md)：Shift 两次点击 K 线＋Select Box 可拖边界＋区间统计窗口（v1.3.5）。

- [CHART-MEASURE-03 周/月K 区间修正](tasks/CHART-MEASURE-03.md)：统计源改当前周期＋边界对齐 K 线中心（v1.3.6）。

- [TEST-SPEED-01 测试提速](tasks/TEST-SPEED-01.md)：verify:fast／并行 journey／失败项复跑纪律。

- [TEST-BUDGET-01 测试预算收敛](tasks/TEST-BUDGET-01.md)：review-profile 真实 git I/O 用例 30s→90s（断言不变）。

- [REVIEW-FIX-01 整批审查整改](tasks/REVIEW-FIX-01.md)：创建态费率损坏阻断＋证据收据补实＋并发配置真改＋回归细节。

- [CHART-MEASURE-01 Shift两点测量](tasks/CHART-MEASURE-01.md)：主图Shift左键拖动，精简显示涨跌幅、起终点价格、价差和K线数量。

- [CHART-ANALYSIS-01 行情条与区间统计](tasks/CHART-ANALYSIS-01.md)：常驻OHLC、周期涨幅和主图右键拖选统计。

- [MA-01 自定义主图均线](tasks/MA-01.md)：设计与实现固定八条 MA 参数面板，日周月共用配置。

协作工具入口：[ORCH阶段](milestones/ORCH.md) → [影子路由](tasks/ORCH-01.md)、[独立验证](tasks/ORCH-02.md)、[动态派发](tasks/ORCH-03.md)、[分类审查](tasks/ORCH-04.md)。

v0.3.2执行入口：[REL-03](tasks/REL-03.md)，首批[FRESH-01](tasks/FRESH-01.md)、[TDX-CHECK-01](tasks/TDX-CHECK-01.md)、[RANGE-01](tasks/RANGE-01.md)；基线取消问题见[RUN-CANCEL-01](tasks/RUN-CANCEL-01.md)。

后续训练时钟执行入口：[V4-01](tasks/V4-01.md)，阶段时钟、条件单、成交理由和 B/S 笔记按[V4阶段](milestones/V4.md)的依赖顺序推进；“v0.4”保留历史提案名称，实际后续版本号未定。通达信用户确认式接入由[SETUP-01](tasks/SETUP-01.md)接续。

当前活动清单见[status](../status.md)，由工作空间 `.control/trainer-state.json` 的统一当前状态与任务卡生成。卡片保留静态契约和证据索引，不独立维护另一套结论；单任务路径稳定，状态变化不搬文件。先按 ID 查卡片，再读相关规格和证据。

- [GITHUB-HEALTH-01](tasks/GITHUB-HEALTH-01.md)：自动检查双平台失败修复与 GitHub 个人主页、仓库展示整理。

- [UI-FEEDBACK-04](tasks/UI-FEEDBACK-04.md)：v1.2.3 后续用户反馈，统一阶段价位线、训练页更新结果和排行层级。

- [DOC-01](tasks/DOC-01.md)：本轮文档治理及基线冻结。
- [DOC-02](tasks/DOC-02.md)：GLM文档清理复核与Mimosa基线诊断。
- [DIAG-01](tasks/DIAG-01.md)：诊断工具原件收录、使用边界及启动生命周期分析；朋友具体故障仍待实际报告。
- [SETUP-01](tasks/SETUP-01.md)：用户确认式原生目录选择、校验、保存和受控重启已进入 V1 候选；自动发现与扫描关闭，v1.2.7 首配流程已完成用户验收。
- [REC-01](tasks/REC-01.md)／[REC阶段](milestones/REC.md)：默认紧凑录制、可暂停、压缩分享和离线回放，验收状态以卡片为准。
- [REC-LIBRARY-FIX-01](tasks/REC-LIBRARY-FIX-01.md)：按安装实例隔离录像库、本机/导入分栏、删除保护与退出页深色主题修复；已随 v1.2.7 完成用户验收。
- [START-01](tasks/START-01.md)：历史诊断规划已完成；[原批次计划](../proposals/first-use-batch.md)的纯模块与运行接线均已有候选实现，接续以当前任务、源码提交和对应证据为准，不重复派发旧清单。
- 数据保护：[DATA-01](tasks/DATA-01.md)、[DATA-02](tasks/DATA-02.md)、[DATA-03](tasks/DATA-03.md)、[DATA-04](tasks/DATA-04.md)。
- 后续：[TRAIN-01](tasks/TRAIN-01.md)、[DEV-01](tasks/DEV-01.md)、[UI-01](tasks/UI-01.md)、[REL-LAUNCH-UX-01](tasks/REL-LAUNCH-UX-01.md)、[M4-01](tasks/M4-01.md)、[M5-01](tasks/M5-01.md)、[R2-01](tasks/R2-01.md)。
- [M4-HISTORY-01](tasks/M4-HISTORY-01.md)：结算历史与事实成绩单已进入 V1 集成候选；后续浮窗、记录删除与共享指数比较图按[历史规格](../specs/training/history.md)说明，用户验收单独记录。
- 阶段：[BASE](milestones/BASE.md)、[M3](milestones/M3.md)、[R1](milestones/R1.md)、[M4](milestones/M4.md)、[M5](milestones/M5.md)、[R2](milestones/R2.md)、[DOC](milestones/DOC.md)、[DEV](milestones/DEV.md)。
- v0.4任务：[TRAIN-03](tasks/TRAIN-03.md)、[REC-04](tasks/REC-04.md)、[ORDER-00](tasks/ORDER-00.md)、[ORDER-01](tasks/ORDER-01.md)、[NOTE-01](tasks/NOTE-01.md)、[V4-01](tasks/V4-01.md)；阶段：[V4](milestones/V4.md)。

本轮用户返修：[ACCEPT-01](tasks/ACCEPT-01.md)、[DRAW-02](tasks/DRAW-02.md)、[REC-02](tasks/REC-02.md)、[REC-03](tasks/REC-03.md)。

## 卡片格式

首个json代码块为结构化元信息，后面只写必要验收条件和接续信息。任务含id/title/owner/state/milestone/summary/next_action/allowed_paths/depends_on/docs_impact/verification_refs/integration_ref/acceptance_ref；阶段用task_ids关联任务。

state 取 planned、active、blocked、review、closed 或 cancelled，表示工作流位置，不等于用户验收。当前结论由统一状态文件持有，卡片兼容字段须与其对账；verification_refs 记录证据来源，acceptance_ref 指向用户决定，integration_ref 记录已核实提交。对账后运行 docs:status，再 docs:check。

复制相近任务卡后改ID、范围、基础和验收要求；不要复制他人的通过证据。无影响正文也要有docs_impact.reason；有影响时列确实要更新的现行正文。owner代表职责，不代表文件访问权限。

- [ACCEPT-E2E](tasks/ACCEPT-E2E.md)：本轮交互变化的既有浏览器回归适配。

- [MON-02](tasks/MON-02.md): current versus superseded dashboard attempts.
- [GLM-MONITOR-02](tasks/GLM-MONITOR-02.md)：原生用量、官方额度与会话信息，已安装并完成工程验收；ORCH保持关闭。


## 历史候选 C2（2026-11-18）

C2=35729e4的本机完整候选通过，unit直接运行Vitest server配置，189文件/2670项通过；M2 24/24、Journey262/262，零跳过/异常/flaky；同提交v1.3.8 ZIP、实际CMD入口、实包录制回放及主代理UI检查通过。远端CI的desktop369单列于工程交接，不并入本机同轮。PR55集成I=2e3704f；本次报告E仅补证据/任务元信息并继承C2工程结果，最终SHA/PR另记仓外交付回执，测试proof仍绑定C2。旧候选及C2首轮失败保留，当前收据与限制见[M9工程交接](../verification/2026-11/M9-ENABLE-01/engineering-handoff.md)。C2 的用户验收未记录；本轮的下一步与证据见 [M9-RESUME-01](tasks/M9-RESUME-01.md)，不继承这份收据。
