# 独立复核与处置 · M9-IDE-COMPARE-01

第一次裁决为「修后可合」，1 Critical、4 Important、2 Minor。评审没有读取私人原式或改动候选。复核之后按可复现的反例补了产品、测试和证据范围；不改引擎的全局语义，不给现有设置增加通用的文件访问权限。

| 发现 | 独立反例 / 修法 |
|---|---|
| 私人原式写入测试步骤 HTML（Critical） | 打开真实浏览器的 `fill` 被测试报告序列化。对已知五次**本任务**历史原件运行定点扫描，确有匹配；按预先核实的绝对路径，将 HTML、JSON 和 test-results 移至本机 `%LOCALAPPDATA%\KLineTrainer\PrivateEvidence\M9-IDE-COMPARE-01`，未删除，未上传。[移存清单](privacy-quarantine.json)和[移存后的扫描](privacy-after-move.log)。不要分发私人存档。 |
| 测试报告隔离反例 | 仅换到同一 worker 中的另一个浏览器还不够。合成标记在[成功报告](canary-success-artifacts.log)和[故意失败报告](canary-failure-artifacts.log)均可检出。现在 Playwright Test 只调用独立 Node 进程，浏览器自动化在子进程内使用 Playwright library；不启用 trace、HTML 步骤、自动失败截图/DOM。父进程仅接受允许的行数与日期或检查点，禁止把原生异常传回。合成样本测了成功和输入仍在浏览器里的失败；[成功产物](canary-isolated-success-artifacts.log)、[失败产物](canary-isolated-failure-artifacts.log)均解包检查、0 匹配，且失败确在 `failure-probe`，不是环境错误。生产实现不写测试报告。 |
| 外部开训时，不再点击或读文件迟到后仍能看到旧数据 | [两个动作 RED](review-ui-red-detail.log)。本机普通/随机创建成功后发同页事件和同源不含标的和行情的状态通知（不含证券或日期）。面板打开时订阅、每秒复核，聚焦/返回时复核；判定有训练或状态不可证即清文件、结果和旧读取。读完文件在接纳前再查；活动许可用独立窗口代号，不被参数变化的试算代号覆盖。 |
| 日线时钟 / 数值溢出 / 草稿重名 | 明确拒绝无日内时间证据的 `TIME`、`HOUR`、`MINUTE`、`TIMESTAMP` 等；本地日期仍可算日历字段。先检查原引擎输出无正负无穷，再投影画图，既不将溢出算空也不废弃暖机空值。求值前从语法树看具名声明、拒绝重名，不等引擎合并后再查。 |
| 日期列重复 / 十进制假等值 | 要求时间列唯一且在第一位。条件 0/1 与原生参数使用规范十进制文本比身份，不让 `0.99999999999999999` 当作 1，也不把参数 1.00000000000000001 当作草稿 1。 |

数值类三个 [RED](review-unit-red.log) → [10/10（含原件）](review-unit-green.log)。[八行矩阵](postreview-binding.log)分别绑定原始精度、活动许可和私件报告；真实运行收据见[任务证据](README.md)。安全扫描只针对本次明确的路径与标记，不宣称审计过整台机器或此前其它任务的报告。

第二轮独立裁决关闭 5 项，还保留 1 Important、1 Minor：没有广播时挂起的活动 GET 会延续旧许可；数值很小而数学上完全相同的参数会被科学计数法误拒。新增 [挂起且完全不放行的 RED](r3-liveness-red-detail.log) 和 [tiny 参数 RED](r3-parameter-red.log)。当前把专用状态 GET 设为 2.5 秒超时并 Abort；失去可验证的许可即关闭外部数据，不等下一次点击。参数先比较规范十进制有效数与指数；短表示不相同时用 binary64 的整数比核实精确十进制值，不允许「刚好舍入相等」的邻值通过。测试同时覆盖 2⁻²³、2⁻³⁵ 的精确十进制、0.10 的常用写法和逐一微调的负控：[参数专项](r3-parameter-green.log)。范围之外的训练查询保留原调用口径，不强加超时。

**最终技术裁决：本卡可合入，不等于实际合入或用户验收。** 第三次独立只读复核关闭剩余两项：不再点击、不解除挂起的 GET 也会撤销对照；同值小参数与仅舍入相等的邻值判定不同。最终 [同一次 Edge 29/29](r3-edge-detail.log)、[单测 105/105](r3-unit.log)、[生产构建](r3-build.log)、[绑定 8/8](r3-binding.log)。无开放 Critical/Important/Minor 的本卡问题；图标/像素、全版回归与用户验收不在此裁决内。
