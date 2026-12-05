# 固定成交组的离屏逐笔访问

[任务卡](../../../work-items/tasks/M9-PINNED-FILL-01.md) · [原始失败和几何](../M9-JOURNEY-REGRESSION-01/wave3-clipped-red-geometry.json) · [Edge 现场](../M9-JOURNEY-REGRESSION-01/wave3-clipped-red.png)。对照[图表规格](../../../specs/chart/display.md)，只验证已经打开并固定的组。

## 同一裁剪边界的对照

| 条件不变：绘图区 972px，柱心 x=964px，28px 徽标放不下 | 修前 | 修后 |
|---|---|---|
| 徽标数、固定状态 | 0 枚，已固定 | 0 枚，已固定 |
| 列表 | 0 行，只能看已选 #1 | 2 行，可点击 #2 再切回 #1，两次均核对了序号和详情 |
| 相同五项 Edge 用例，不重试 | 4 过 1 败，退出 1 | 5/5，退出 0 |

[修后截图](clipped-green.png) · [修前几何与实际行](../M9-JOURNEY-REGRESSION-01/wave3-clipped-red-geometry.json) · [修后几何与实际行](clipped-green-geometry.json) · [相同测试 ID、报告和源码 SHA](edge-green.json)。测试使用隔离训练的实际序号，不按证券或日期在产品里补数据。

`npm run journey -- e2e/chart-space.spec.ts e2e/chart-space-visibility.spec.ts --retries=0` 实际点击固定、用键盘把徽标平移到边界、在徽标仍不绘制时切换组内两笔。恢复原先「只取可绘徽标的行」会使此用例的期望 2 行重新变成 0 行。

另一个反例把已固定的周组切为不可绘制的日组：旧实现还保留周组键 `buy:11`，应为日组 `buy:17`。先保留[原失败](unit-red.log)，再核同日卖出不混入、已撤回的同组交易不保留、选中交易本身撤回即关闭。成交详情、徽标布局和定位三个完整单测文件[32/32](unit-green.log)；[两行专项行为矩阵](matrix.json)的[严格绑定](binding-green.log)退出 0。L1 引用可解析不替代上述业务断言。

[整版生产构建与全量单测](candidate-unit-build.json)：两条命令分别退出 0，服务端 2,892/2,892，桌面端 371/371。浏览器整版由[旅程回归卡](../M9-JOURNEY-REGRESSION-01/README.md)单列；不代表原生指标逐格一致、安装包通过或用户验收。

## 解除固定后移回屏内

固定 B2、用键盘平移直到徽标被裁掉，此时还能按成交快照顺序逐笔选择。随后点击解除固定，把鼠标移开，不按 Esc、不在图表上点击；只用键盘把同一枚徽标移回屏内。修前没有再次点击，面板却重新出现；修后徽标保持收起，主动点击才打开。两次都是柱心从 964px 回到 958px，区别不来自视窗或证券特判。

[修前画面](unpin-return-red.png)和[修后画面](unpin-return-green.png)对应[同一测试身份的失败及复跑收据](unpin-review-gates.json)。原例退出 1；修后成交笔记、可见性、图表布局与成交详情四套共 19 项、一次通过，零重试和跳过。三个专项行为行的[严格绑定](unpin-review-binding.log)单列。这里不是整版成绩、独立审查裁决或用户验收。

[返修后的独立复审](independent-recheck.md)已逐条销掉首审的两个 Important 和一个 Minor，本项可合入；未实际合并。复审读证据并重跑绑定，未重开浏览器。整版结果仍以旅程回归卡为准。
