# 回归与未结项

- 三条杀手测试先失败再通过：解码用例集合 8/8，方言和 MA 22/22，KDJ 6/6；恢复任一旧行为会分别触发负股数、不同的裸量/余数、或把月 RSV=75 错算成 K=58.33。首轮三张矩阵严格绑定 1/1、13/13、7/7；审查补测后，日线记录、方言、KDJ 副图分别为 1/1（`logs/strict-tdx-day-record.out`）、13/13（`logs/strict-formula-dialect.out`）、8/8（`logs/review-kdj-binding.out`），三表未闭合行均为 0。绑定存在与真实运行是两种证据。
- 原先有些测试把双精度十进制手数当精确期望：七项旧期望（`logs/s2-regression-inventory.err`）与披露时钟的邻接失败（`logs/all-formula-and-neighbors.err`）分别保留。改为单精度精确期望，不改日期、遮蔽、均线空值或容差；同一 56 文件从头复跑，982/982（`logs/all-formula-and-neighbors-rerun.out`），含已授权的旧 600519 均线原表。前端类型检查退出 0。独立 Edge 真实旅程覆盖公式编辑、对照和 KDJ：真实点击日/月/周、关开副图、读注册指标结果；两次独立运行均为 21/21（零重试）；末次同时核验深、浅主题。训练页样例是贵州茅台，不是两只取样股的原表，也不是用户验收。
- **审查补测已收尾。** 首审 0 Critical / 1 Important / 1 Minor。补了月线前插（原首根 K 从 25 递推到 75）、页面重载、无逐柱周期标记的录像冷开，以及 `[9,4,3]` 时首 K 为 56.25 的回退反例；没有再改生产算法。只读复审裁决「切片技术可合入」，剩余三级均 0。主代理复核断言和独立进程终态：同组 56 个文件 982/982（`logs/review-complete-units.out`）；三套 Edge 从头 23/23（`logs/review-complete-journey.log`），`--retries=0`，无跳过。后者不是把旧的 21 项和定向 2 项拼起来。运行 `run-55f05d25-7045-45e7-b38a-7084b8f356da`，旅程日志 SHA-256 `c366309070868aae7b4d47e1a6245ce2eaba26048aac307ac59e7bdac82196db`。四表的最终严格复验（`logs/final-native-parity.out`）退出 0。
- **旧证据没有被洗绿。** 原归档的贵州茅台 KDJ 公式引用另外复跑（`logs/old-kdj-archive.out`）：周线 420/420，月线 294/301，仍有 7 根超界。[七根差异的精度诊断](archive-precision.md)已按日期、列和运算步骤拆开；旧表缺终端版本、实际参数页和未舍入价格，不能把拟合结果写成原生算法已证实。另跑 M1 行情对照（`logs/m1-data.err`），当时报 `Cannot compare 6053 actual bars with 5996 TDX bars`。本机 600519 `.day` 截至 2026-11-30，归档日表截至 2026-09-02，起点同为 2001-08-27；这一错误发生在日期根数检查，不能算数值不合，也不能裁掉多出来的 57 根冒充通过。
- 尚未覆盖沪深主板、北交所的等规格原表，或平价首月、其他参数和其他终端版本。本轮只验证候选源码，没有整版构建证明、用户验收、合入、打包、推送或发布。保持共享活动任务 `M9-DATA-REPORT-01`。

**文档门禁单列。** `docs:check` 与 `docs:status -- --check` 命中既有 `CHART-ANALYSIS-01` 状态冲突（任务卡 `review`、统一状态 `closed`）；`docs:impact` 比较整个混合工作树与单卡允许范围，退出 1。不将这些退出码计入数值对照，也不修改其他活动任务。

训练页面实图（已检查图例未被工具面板遮挡）：[深色月 KDJ](kdj-native-month-pane.png) · [浅色月 KDJ](kdj-native-month-light.png)。
