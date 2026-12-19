# 真实用户旅程

从仓库根运行 `npm run journey -- --retries=0`。运行器创建独立run、复制固定真实样本、分别构建并启动专属服务，Playwright按该manifest连接；结束后关闭自有服务，证据保留在 `.runs/run-*/artifacts/`。不覆盖生产dist或docs历史截图。

需要核对整版清单时，用 `npm run journey -- --list --retries=0` 创建独立 manifest。直接调用 Playwright 的 `--list` 也会加载套件，依赖 manifest 的套件可能收集失败；清单没有执行任何断言。整版须提供同一批冻结行情、已核验的旧包和本机原表目录，并按测试 ID 与项目名逐项比对，不能靠总数或 skip 数判断是否漏项。使用 `npm run journey -- e2e/pane-resize.spec.ts --retries=0`定向运行。

普通旅程使用独立站点，默认已领养盯盯并看过引导。`exit-session-race`、`update-settings` 自建随机端口，域名相同也不共用站点存储，须在各自的新上下文标记已看过引导、关闭宠物。首次接入、引导与领养仍用空档单独覆盖。升级说明同时用 v1.3.9 没有已读键的档案和已有旧版标记的档案；通道与版本由用例提供，不连接线上更新服务。

| 套件 | 覆盖 |
|---|---|
| [frame-acceptance](frame-acceptance.spec.ts) | 主图和两个副图同时启用，空格逐阶段推进；延迟来源或资料，逐帧核对图例、指标、窗格、末根、下单阶段及失联恢复。 |
| [first-acceptance](first-acceptance.spec.ts) | 桌面更新优先、选猫和引导日期、两日自然到期、浮窗锚点和命中、离线反馈与延时星光。 |
| [release-notes](release-notes.spec.ts) | 从上一版打开桌面更新提示、刷新不重弹、无更新时由侧栏进入关于页、重看两版并打开使用说明，覆盖明暗主题和小窗口。 |
| [formula-render-fidelity](formula-render-fidelity.spec.ts) | 主副图联挂、诊断与固定文字分区、数字标注、开盘缩放与收盘灰带、指针不动平移及补历史的读数，实际按钮、键盘、滚轮与当前帧画布指令核验。 |
| [onboarding-handoff](onboarding-handoff.spec.ts) | 用空白档覆盖日常档（普通测试默认已选伙伴并看过引导）。两章真实操作、双尺寸选股命中、开局失败不记已读、真实推进、跳过与重看、手动校验/预览、切章不丢草稿。 |
| [formula-refresh](formula-refresh.spec.ts) | 开盘与收盘两阶段各取一次数据源，分辨外部值；迟到不覆盖、副图等待仍可切换。 |
| [companion-pick](companion-pick.spec.ts) | 首开、升级、断连与其他页面退出请求的避让、选择与暂不领养、切换和关闭、三张卡及真实训练窗口的瞳孔朝向、离窗归中、重载偏好；真实鼠标长按、折返时闭眼与双向歪头、拖出、失焦及关动画后单击气泡。覆盖无交易、盲训、关闭语录和持续抚摸节奏。 |
| [kline-pop](kline-pop.spec.ts) | 两种时钟下连续空格、未播完的两根投影与独立归位、自然按住重复键的各轨完成时间；切换与取消不残留。 |
| [tdx-live](tdx-live.spec.ts) | 修改路径后重新校验；模拟首次保存即时连接、自动扫描、手工更新与截止日，不请求重启；设置页选择器等待态不可重复提交，更新已选标的末日保留手填日期。桌面同进程和切换目录的真实 HTTP 对照见 [服务测试](../server/test/tdx-live.test.ts)。 |
| [feedback-report](feedback-report.spec.ts) | 只用虚构文本。正式入口只读本机配置，拦截提交；核对隐私短句、说明展开、键盘焦点和邮件切换。投递测试转给隔离 Fastify 和收件箱，核对回执、重试、草稿与深浅主题。 |
| [tip-jar](tip-jar.spec.ts) | 角色尺寸与动作、摸猫不收费、气泡计时和透传、交易场景、独立反馈、首见红点、短动效与减弱动态效果、复制失败和窄屏赞助页。原单一花猫造型、悬停邀赞和离开致谢已随交互退役。 |
| [formula-migration-prompt](formula-migration-prompt.spec.ts) | 工作台直接复制和拒绝时手动全选，检查草稿与请求、同股独立版、异常日期逐字复核、内置 KDJ 和跨品种示例、深浅主题、键盘退出及回焦。剪贴板在浏览器边界隔离，不动系统剪贴板。 |
| [formula-diagnostic-regression](formula-diagnostic-regression.spec.ts) | 深浅主题下输入条件公式、检查预览有效值与提示，逐个点击多行和同语句问题，核对兼容写法之后的参数、词法错误，并在两种执行路径下逐个定位未定义名称。 |
| [formula-native](formula-native.spec.ts) | 深浅主题下检查 IDE 诊断分级和点击定位、独立预览留空与数值提示、挂图窗格和状态行。 |
| [theme-customization](theme-customization.spec.ts) | 配色与均线草稿：验证训练中入口锁定，结算后留在图表打开工作台，未保存的草稿不影响预设色。 |
| [formula-no-dialect](formula-no-dialect.spec.ts) | 工作台不显示方言选择或提示。验证新公式可校验并按默认值保存，旧公式只改说明时 PUT 请求、响应与重新读取的公式库均保留原方言。 |
| [formula-preview-window](formula-preview-window.spec.ts) | 独立预览窗是唯一预览：钉住「行情只取一次完整日线且显式前复权（`scope=independent`、`tf=1D`、`adjust=forward`）」与「切周K 不再回行情接口（周/月窗内聚合）」。不断言任何数值（本机缺冻结行情时不写没有依据的期望值）。 |
| ~~formula-studio~~（V14-PREVIEW-MERGE-01 退役，文件已删） | 原「工作台编辑、试算与缺项」整套：试算画布、「本步行情」观察柱与依赖面板已随小窗试算摘除，断言对象不存在，整批退役（逐条清单见该任务验证记录）。工作台的保存/校验/挂图覆盖并入 [formula-workbench-entry](formula-workbench-entry.spec.ts)，独立预览窗的数据路由见上一行。逐条清单见 `docs/verification/2026-12/V14-PREVIEW-MERGE-01-e2e-retire.md`（本机）。 |
| [formula-enable](formula-enable.spec.ts) | 工作台保存自定义及三个内置示例的库标记；用训练图窗格菜单手动挂载、移除并核对刷新。保存失败不得留下成功提示。另测启用时自动挂图与停用后移除，不手动干预（V14-FORMULA-AUTO-01）。 |
| [chart-analysis](chart-analysis.spec.ts) | 常驻行情、右键区间统计；Shift两点测量五字段、双向/同根价格与数量、取消/边界/绘图多选优先、无写请求和视窗画线保持；只读回放、随机日期遮蔽及双主题桌面截图；线段由常用条取；涉及多选或结算层命中时显式展开矩形面板 |
| [report-narrow](report-narrow.spec.ts) | 真实买入后固定本局报告，390/1024/1440 深浅主题无对话框横向溢出，成交全部列支持键盘与鼠标滚动查看 |
| [local-origin](local-origin.spec.ts) | 应用同源读写成功；独立高端口外站夹具确认页面与来源后，真实浏览器读取和写入被拒，偏好保持不变 |
| [exit-flow](exit-flow.spec.ts) | 模拟生命周期回包验证退出界面：其他页面拒绝时显示拒绝原因，区分已保存与可放弃的内容，取消后能回到创建训练页。真实多窗口登记与停服另见下一套件。 |
| [exit-session-race](exit-session-race.spec.ts) | 退出登记竞态：真实服务＋浏览器收包处扣住真实登记回包，刷新后退出不得等待幽灵会话；含不刷新、登记后刷新两条对照、多窗口协调确认、复制标签页继承存储各自独立会话 |
| [update-settings](update-settings.spec.ts) | 在独立服务内验证版本、更新源与未打包保护，不访问线上更新服务。 |
| [training-defaults](training-defaults.spec.ts)、[training-fees](training-fees.spec.ts)、[training-rules](training-rules.spec.ts) | 每次成功保存都要有本次 PUT 和新的全局提示；拒绝时检查错误与无成功提示。仍核对持久化、迟到响应、键盘和新旧训练边界。 |
| [chart-invert](chart-invert.spec.ts)、[indicator-contrast](indicator-contrast.spec.ts) | 周期行反转按钮的双主题计算色与零水印；主题配色可在训练中改均线色，副图重挂、回放均核对实际绘制。 |
| [formula-figures](formula-figures.spec.ts)、[formula-ide-ux](formula-ide-ux.spec.ts) | 曲线与柱体查画布；图例查实际读数、裁剪和遮挡。独立预览错误返回编辑器时核对出错符号的行、列和落点。 |
| [chart-toggles](chart-toggles.spec.ts) | 按 [v1.4 三槽规格](../docs/specs/formulas.md) 核对各窗格左上菜单、选中项、留空、再添加和刷新；逐次同时核对图上窗格和 `trainer_chart_panes_v1.sub` 的三个位置。首例名称沿用旧矩阵 ID，不再把已移除的周期行开关和三个旧存储键当验收依据。 |
| [kdj-indicator](kdj-indicator.spec.ts) | 独立 RSV 序列用窗格菜单移除/恢复 KDJ；副图绘图从常用条取线段，划线显示状态以顶栏开关为准。 |
| [chart-space](chart-space.spec.ts)、[chart-space-visibility](chart-space-visibility.spec.ts) | 从常显 B2/S 徽标进入，按实际成交序号验证笔记、遮蔽和窄屏图例；平移到裁剪边界后核对列表顺序并逐笔切换；离屏解除固定，再仅靠键盘把徽标移回来，断言面板不会自行重开。1440 宽时先展开完整面板再验证折叠。运行成绩见回归证据。 |
| [chart-space-note-races](chart-space-note-races.spec.ts)、[trade-marker-details](trade-marker-details.spec.ts) | 笔记 GET/PUT 乱序、缓存回退与重试；离线回放撤回未来成交和固定面板，且不产生业务写请求。 |
| [backup-restore](backup-restore.spec.ts) | 已结算训练：仅恢复主库保留成交/画线、历史 K 线返回 503；同时恢复 `history-versions/history.sqlite` 后逐项核对训练、成交、画线、报告与 K 线。新浏览器另行导入录像并只读回放；不覆盖桌面安装或自动归档；备份前从常用条取线段，恢复后核对回放中的画线 |
| [formula-resume](formula-resume.spec.ts) | 普通设置与应用偏好仍在；公式库从侧边栏单独打开；确认成交后刷图期间结束按钮不可用，刷新后仍经确认弹窗 |
| [formula-manager](formula-manager.spec.ts) | 侧边栏工作台：多行草稿与中文名单行源码、语法错误/未来函数/全角提示、独立前复权预览与输出图例、保存重开、确认删除；内置示例可见但不可删除。 |
| [formula-chart](formula-chart.spec.ts) | 公式图表挂载、推进/周K/补历史重算、迟到证券上下文隔离、随机信息隐藏、隐藏时间的直接月K不绘制公式、行业指数仅日K有数值（周/月的诊断占位没有有限值，普通公式仍有结果）；扣住新周期与旧补历史响应核对同轴与丢弃，覆盖旧 loader 重入；只读回放不请求公式库，同页辅助公式标为非录像，冷开同一录像仍可用；训练图三个槽位手动换指标并保留拖动高度。七窗格只读回放照跑；旧训练图的七窗格密集布局保留为 `fixme`（V14-PANE-DENSITY-01）。 |
| [formula-parameters](formula-parameters.spec.ts) | 工作台「说明与参数」的试算值随独立预览 POST 到达服务端；区分试算、保存缺省与训练图的实际 MA，覆盖非法试算和删除仍被引用的参数。 |
| [ma-settings](ma-settings.spec.ts) | 训练中工作台锁定；画线后结算并留在原图，进公式工作台验证八组控件名称、Tab 顺序、草稿与保存、跨周期与重开持久化、长周期补历史失败重试、视窗与画线、双主题尺寸。 |
| [acceptance-feedback](acceptance-feedback.spec.ts) | 录像入口、活动训练往返、快捷键与顶部空间；从默认常用工具条绘制价位线，放弃并丢弃录像后等首页「创建训练」标题出现，核对训练与画线仍在，再刷新确认本机库为空；结算默认保存且可从录像库回放 |
| [drawing-basis](drawing-basis.spec.ts) | 除权推进/轴缩放/撤销刷新时画线锚点对齐；吸附与价位线用展开后的完整工具面板 |
| [recording](recording.spec.ts) | 默认录制、交易拒单、周期/绘图、暂停刷新、导出与只读回放；从常用条取线段；存储故障的人工重试仍独立验证 |
| [recording-long](recording-long.spec.ts) | v2 gzip、两年真实推进/交易/画线/周期/刷新、离线回放与体积/耗时；日线取点使用默认常用条 |
| [recording-migration](recording-migration.spec.ts) | v1存储保留及迁移、损坏导入、旧JSON、复制标签页独立录制 |
| [replay-phase-gap](replay-phase-gap.spec.ts) | 先验证导入控件可用，再点击并通过浏览器文件选择器递交录像。盲训录像从开盘推进到收盘、再回到开盘；分别核对可见成交与遮蔽日期。导入未进入回放与事实断言失败分开记录；整版失败与独立单跑 不拼接计分。 |
| [recording-orders](recording-orders.spec.ts) | 条件单挂单/撤单录制进录像、结算后回放业务列表可见（RF-02） |
| [recording-bulk](recording-bulk.spec.ts) | 录像库全部导出为合并包、新环境批量导入恢复与回放、多选容错/去重（REC-BULK-01） |
| [archive-recording](archive-recording.spec.ts) | 训练结束自动归档：浏览器环境降级控制台提示＋结算面板手动导出零回归；Electron IPC 写入由 desktop/test/archive-ipc.test.ts 覆盖（DATA-ARCH-01） |
| [migration-v127](migration-v127.spec.ts) | v1.2.7→v1.3.0 迁移真实链路：真实老包（`MIG_V127_PACKAGE` 环境变量注入，无包 skip）隔离起服→旧格式播种→导出工具同源页导出→新版录像库导入回放（MIG-01） |
| [journey](journey.spec.ts) | 创建、交易、画线、手势、多选、周期、主题；从常用条展开再核对绘图和多选入口 |
| [m3-tools](m3-tools.spec.ts) | 23工具、保存恢复、跨窗格、故障注入 |
| [m3-feedback](m3-feedback.spec.ts) | 收藏拖拽、自定义隔离、保存栏布局；用显式展开的矩形面板核验收藏、吸附和保存反馈 |
| [m3-round3](m3-round3.spec.ts) | 等待录制准备完成、训练页解除inert后，核验840根、周期快捷键及输入/自定义/画线隔离、纯黑、成交带、诅咒线；需要自定义、吸附时从常用条展开 |
| [compact-chart](compact-chart.spec.ts) | 紧凑布局、实际日期、刷新与回到最新 |
| [layout-fill](layout-fill.spec.ts) | 训练页图表铺满可用高度：三尺寸（1024×680/1366×705/1440×900）深浅主题无空行、host=frame−成交标记带、主副图+时间轴填满 host；指标开关/最大化/resize 后不变量成立；回放页行情条内联形态兼容（CHART-LAYOUT-01）；通过 MACD 窗格菜单留空、再添加副图，核对同一布局不变量 |
| [cost-basis](cost-basis.spec.ts) | 权息成本、清仓后GET失败、周期恢复 |
| [m4-history](m4-history.spec.ts) | 从常用条画线，结算后按本局 ID 进入历史成绩单，再回到历史列表。 |
| [toolbar-floating](toolbar-floating.spec.ts) | 从常用条展开完整面板，检查 23 个工具、固定、拖动、尺寸、刷新记忆及深浅主题。 |
| [uiux-training](uiux-training.spec.ts) | 验证交易和绘图共存；完整面板的控件命中与局部滚轮可达性在展开后检查。 |
| [pane-resize](pane-resize.spec.ts) | 展开完整面板设置吸附；验证原生分隔条在绘图及多选模式下仍独占对角拖动 |
| [data-update](data-update.spec.ts) | 更新入口、建议弹窗双路径、失败/409状态 |
| [replay-period](replay-period.spec.ts) | 开盘段回放可切周K/月K且不再误报缺日线（RF-03） |
| [random-mode](random-mode.spec.ts) | 经典/随机标签与维度面板、载荷与 422 提示、星号遮蔽＋眼睛确认揭示、剩余根数替代日期、结算揭晓、随机录像库/回放 tag；三个月窗口独立逐条对照原始日线，允许停牌缺口（RF-04/RF-05） |
| [random-mask-axis](random-mask-axis.spec.ts) | 随机时间模式时间轴日期隐藏＋眼睛揭示常量差换算＋悬浮卡联动、结算面板披露训练标的、random_stock 轴正常护栏（RF2-02/03） |
| [order-panel](order-panel.spec.ts) | 统一下单面板标签页、多条件单挂单/撤单、悬停信息主题一致、开盘阶段唯一价位线 |
| [phase-price-line](phase-price-line.spec.ts) | 开盘/收盘一致虚线与唯一价格轴标签、实际日线前收配色、跳空价格范围 |
| [data-update-feedback](data-update-feedback.spec.ts) | 训练页休市误报隔离、扫描未变时完成与下一步提示、失败/409可见反馈 |
| [rankings-navigation](rankings-navigation.spec.ts) | 训练周期下固定周期/自定义区间子列表、五档切换、迟到请求隔离 |

同run保持单worker与单活动训练；每例清理活动训练，不依赖前例选中状态。不同run的数据库、端口、构建和报告独立，允许不同工作副本并行。证据路径统一由[runtime helper](runtime.ts)提供；新测试不得硬编码端口或写docs截图目录。

夹具须在页面挂载读取默认值前完成准备：`recording-long` 先保存足以成交一手的训练资金，再打开 Launcher。`local-origin` 直接绑定 20000–60000 范围的独立随机端口，最多仅对 `EADDRINUSE` 重选，避免操作系统分配浏览器禁用端口；不预探测再释放端口，也不修改浏览器安全选项或产品来源校验。

冻结样本有日期及文件哈希；复制不等于历史全版本保护，DATA-03仍是业务待办。测试快照不提交私人源数据；正式报告可提交指纹和必要截图。来源缺失报错，不自动安装数据源或下载。

真实鼠标/键盘与只读hooks纪律见[断言](docs/assertions.md)、[AGENTS](AGENTS.md)。主代理视觉检查后将选定证据归档，不能只凭浏览器命令通过替代人工阅读截图或用户验收。

历史候选记录仅证明对应构建，当前覆盖范围以本次运行清单、报告及包身份为准。

## 断言对象变更时的处置

- e2e 入口改名或语义变更后，**不要直接删断言**：先核对断言对象是否还存在。
- 断言对象被整体删除时，「迁移」等于重新设计需求——按**退役**处理：不做等值改写、不猜期望值，把该套件退役并在上报里写明理由。
- 只钉代码事实的断言（请求参数形状、切周期后是否再出现某个请求）最稳，优先用这种断言替代对 UI 细节的断言。

### 收藏与图表练习

- [历史分组](collection.spec.ts)、[开局配置](training-favorites.spec.ts)、[历史明细](m4-history.spec.ts) 覆盖拖放、点选、活动局保护、旧局结算后开新局。
- [主图隐藏与恢复](main-pane.spec.ts)、[成交徽标](fill-marker.spec.ts)、[笔记时序](chart-space-note-races.spec.ts) 覆盖布局、实际投影、主题对比和异步保存。

[周推进动画](week-pop.spec.ts) 用真实按钮与 F，检查日线同时入场、周线补全与跨周、时间遮蔽、开盘停止和动效开关；与 [单步动画](kline-pop.spec.ts) 和 [周推进](advance-week.spec.ts) 一同运行。
