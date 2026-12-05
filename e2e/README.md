# 真实用户旅程

从仓库根运行 `npm run journey -- --retries=0`。运行器创建独立run、复制固定真实样本、分别构建并启动专属服务，Playwright按该manifest连接；结束后关闭自有服务，证据保留在 `.runs/run-*/artifacts/`。不覆盖生产dist或docs历史截图。

需要核对整版清单时，用 `npm run journey -- --list --retries=0` 创建独立 manifest。直接调用 Playwright 的 `--list` 也会加载套件，依赖 manifest 的套件可能收集失败；清单没有执行任何断言。整版须提供同一批冻结行情、已核验的旧包和本机原表目录，并按测试 ID 与项目名逐项比对，不能靠总数或 skip 数判断是否漏项。使用 `npm run journey -- e2e/pane-resize.spec.ts --retries=0`定向运行。

| 套件 | 覆盖 |
|---|---|
| [formula-studio](formula-studio.spec.ts) | 工作台编辑、试算与缺项。三份授权原件只进[独立 Edge 进程](support/studio-witness.ts)，不进测试报告页；人工核对可看预览裁图。成功和强制失败的报告/日志复查见[脱敏门禁](../docs/verification/2026-12/M9-STUDIO-PRIVACY-01/README.md)。 |
| [formula-enable](formula-enable.spec.ts) | 自定义启停持久化、三个内置按预设位置挂载/刷新/停用、保存失败清除旧成功提示；真实设置事件与只读图表核验 |
| [chart-analysis](chart-analysis.spec.ts) | 常驻行情、右键区间统计；Shift两点测量五字段、双向/同根价格与数量、取消/边界/绘图多选优先、无写请求和视窗画线保持；只读回放、随机日期遮蔽及双主题桌面截图 |
| [report-narrow](report-narrow.spec.ts) | 真实买入后固定本局报告，390/1024/1440 深浅主题无对话框横向溢出，成交全部列支持键盘与鼠标滚动查看 |
| [local-origin](local-origin.spec.ts) | 应用同源读写成功；独立高端口外站夹具确认页面与来源后，真实浏览器读取和写入被拒，偏好保持不变 |
| [chart-space](chart-space.spec.ts)、[chart-space-visibility](chart-space-visibility.spec.ts) | 从常显 B2/S 徽标进入，按实际成交序号验证笔记、遮蔽和窄屏图例；平移到裁剪边界后核对列表顺序并逐笔切换；离屏解除固定，再仅靠键盘把徽标移回来，断言面板不会自行重开。运行成绩见[回归证据](../docs/verification/2026-12/M9-JOURNEY-REGRESSION-01/README.md)。 |
| [chart-space-note-races](chart-space-note-races.spec.ts)、[trade-marker-details](trade-marker-details.spec.ts) | 笔记 GET/PUT 乱序、缓存回退与重试；离线回放撤回未来成交和固定面板，且不产生业务写请求。 |
| [backup-restore](backup-restore.spec.ts) | 已结算训练：仅恢复主库保留成交/画线、历史 K 线返回 503；同时恢复 `history-versions/history.sqlite` 后逐项核对训练、成交、画线、报告与 K 线。新浏览器另行导入录像并只读回放；不覆盖桌面安装或自动归档 |
| [formula-resume](formula-resume.spec.ts) | 恢复公式库入口、保留应用偏好入口；确认成交后刷图期间结束按钮不可用，刷新后仍经确认弹窗 |
| [formula-manager](formula-manager.spec.ts) | 设置「公式指标」分栏：列表/新建/编辑/保存持久化、校验中文错误与未来函数/全角告警、单行粘贴、只读预览曲线、二次确认删除；内置示例可见且不可删除（M9-04B/D） |
| [formula-chart](formula-chart.spec.ts) | 公式图表挂载、推进/周K/补历史重算、迟到证券上下文隔离、随机信息隐藏、隐藏时间的直接月K不绘制公式、行业指数仅在日K挂载（切周/月有提示，普通公式仍在）；扣住新周期与旧补历史响应核对同轴与丢弃，覆盖旧 loader 重入；只读回放不请求公式库，同页辅助公式标为非录像，冷开同一录像仍可用；密集副图覆盖深浅主题与窗口尺寸、主K线及全部窗格可见、缩放窗恢复首选高度、真实分隔条拖动松手不回弹及主边界往返、全停用后恢复普通布局 |
| [ma-settings](ma-settings.spec.ts) | 八条MA参数、草稿/取消/校验、颜色和持久化、周期共用、1000周期预热、视窗画线保留及双主题尺寸 |
| [acceptance-feedback](acceptance-feedback.spec.ts) | 录像入口、活动训练往返、快捷键与顶部空间 |
| [drawing-basis](drawing-basis.spec.ts) | 除权推进/轴缩放/撤销刷新时画线锚点对齐 |
| [recording](recording.spec.ts) | 默认录制、交易拒单、周期/绘图、暂停刷新、导出与只读回放 |
| [recording-long](recording-long.spec.ts) | v2 gzip、两年真实推进/交易/画线/周期/刷新、离线回放与体积/耗时 |
| [recording-migration](recording-migration.spec.ts) | v1存储保留及迁移、损坏导入、旧JSON、复制标签页独立录制 |
| [replay-phase-gap](replay-phase-gap.spec.ts) | 先验证导入控件可用，再点击并通过浏览器文件选择器递交录像。盲训录像从开盘推进到收盘、再回到开盘；分别核对可见成交与遮蔽日期。导入未进入回放与事实断言失败分开记录；[整版失败与独立单跑](../docs/verification/2026-12/M9-JOURNEY-REGRESSION-01/phase-gap-pair.json) 不拼接计分。 |
| [recording-orders](recording-orders.spec.ts) | 条件单挂单/撤单录制进录像、结算后回放业务列表可见（RF-02） |
| [recording-bulk](recording-bulk.spec.ts) | 录像库全部导出为合并包、新环境批量导入恢复与回放、多选容错/去重（REC-BULK-01） |
| [archive-recording](archive-recording.spec.ts) | 训练结束自动归档：浏览器环境降级控制台提示＋结算面板手动导出零回归；Electron IPC 写入由 desktop/test/archive-ipc.test.ts 覆盖（DATA-ARCH-01） |
| [migration-v127](migration-v127.spec.ts) | v1.2.7→v1.3.0 迁移真实链路：真实老包（`MIG_V127_PACKAGE` 环境变量注入，无包 skip）隔离起服→旧格式播种→导出工具同源页导出→新版录像库导入回放（MIG-01） |
| [journey](journey.spec.ts) | 创建、交易、画线、手势、多选、周期、主题 |
| [m3-tools](m3-tools.spec.ts) | 23工具、保存恢复、跨窗格、故障注入 |
| [m3-feedback](m3-feedback.spec.ts) | 收藏拖拽、自定义隔离、保存栏布局 |
| [m3-round3](m3-round3.spec.ts) | 等待录制准备完成、训练页解除inert后，核验840根、周期快捷键及输入/自定义/画线隔离、纯黑、成交带、诅咒线 |
| [compact-chart](compact-chart.spec.ts) | 紧凑布局、实际日期、刷新与回到最新 |
| [layout-fill](layout-fill.spec.ts) | 训练页图表铺满可用高度：三尺寸（1024×680/1366×705/1440×900）深浅主题无空行、host=frame−成交标记带、主副图+时间轴填满 host；指标开关/最大化/resize 后不变量成立；回放页行情条内联形态兼容（CHART-LAYOUT-01） |
| [cost-basis](cost-basis.spec.ts) | 权息成本、清仓后GET失败、周期恢复 |
| [pane-resize](pane-resize.spec.ts) | 原生分隔条所有权、对角拖动、组合模式 |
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

旧候选 [M9-ENABLE-01](../docs/verification/2026-11/M9-ENABLE-01/README.md) 的记录只证明相应提交；本分支的全量/定向实测及用户验收边界见 [M9-RESUME-01](../docs/verification/2026-11/M9-RESUME-01/README.md)。
