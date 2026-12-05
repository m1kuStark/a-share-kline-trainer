# 浏览器失败分诊：录像导入尚未到公式断言

在两次中间全量运行中，`formula-dialect.spec.ts` 的 `DIA-PROVENANCE incomplete random disclosure refuses the month while random stock still plots it` 未能打开回放。为区分该失败和另一个公式管理器的视觉超时，在最终 R3 源码上另开隔离 Edge，零重试只跑这两条。

[诊断收据](edge-history-diagnostic.json)：1 过、1 败。深浅主题布局用例通过；DIA-PROVENANCE 仍停在同一入口。`setInputFiles` 提交了合成 gzip 录像，等待“关闭回放”15 秒未找到。Playwright 的失败页面显示 **“正在处理录像…”、导入按钮禁用、导入录像数为 0**。夹具先通过了 `validateCompactRecording`，但还没有执行月线字段或公式边界的断言。不能将其记为公式算错，也不能把“还在处理”认定为浏览器太慢。

复现：`npm run journey -- e2e/formula-dialect.spec.ts e2e/formula-manager.spec.ts --grep 'incomplete random disclosure|无横向溢出' --retries=0`。完整失败快照在此候选树 `.runs/run-ba540450-a7bb-471a-a51c-a099a9404f64/artifacts/test-results/`。下一步单独分诊录像导入：同一夹具标记解压完成、IndexedDB 写入确认、列表刷新、打开回放四步的到达时点，并比较先后两次导入的状态。不宜直接延长等待、跳过断言或修改训练器的日期披露规则。

这次只做定位，没有修改录像库或测试超时。诊断结果不补入任何一次全量总数；最终候选全量见 [工程门禁](gates.md)。
