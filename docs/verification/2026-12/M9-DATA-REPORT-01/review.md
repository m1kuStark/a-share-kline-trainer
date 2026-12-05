# 只读复核 · M9-NATIVE-EMA-01 / M9-DATA-REPORT-01

复核对象是 `task/M9-ACCEPT-HOLD` 的未提交候选树，不是干净的 HEAD。由与实现分开的只读审查人复算，未重新导出私人公式、未代替用户验收。

| 审查问题 | 实际验证 | 局部裁决 |
|---|---|---|
| 名称来源与草稿身份 | 缺记录/代码占位/真名、请求体假名、改名引用旧名/新名、同名环及保存行未变。GET 可保留显示标签，但计算不把它当真名。 | 关闭 |
| 取线与数据归因 | 内置拒绝、未声明的插件、明确回退、无 `callLine` 的插件、裸名遮蔽/展开及实际周轴。指数末日无值/有零值，运行阻断与单柱空洞分开。 | 关闭 |
| 编辑竞态 | 实际 Vue setup 挂起请求；替换辅助定义、改草稿名或观察后，迟到成功或失败均不得更新结果。无变更的正例仍显示。 | 关闭 |
| EMA 首值和比较门禁 | 独立短式重算 420 根：TDX 420/420，旧方言 270/420；首值与 21 个触发日一致。单点、首柱和触发日变异均被拒绝。固定 `IF` 可用，价格参与固定周期则被拒绝。 | EMA 卡可转 review |
| 固定实参内的辅助调用 | 一根周柱，legacy 根 `WRAP.V#DAY`，`WRAP` 含 `FINANCE(HLP.X())`：有无 TDX `HLP` 都只报固定编号错误；`firstMissing=null`，不展开它的 `FROMOPEN`。先单独赋值再取编号，日线依然首缺 `FROMOPEN`，周轴依然受保护。预览/挂图一致。 | DATA 卡的最后 Important 关闭，可转 review |

先后保留的反例见 [初轮](review-red.log)、[路由](route-contract-red.log)、[名称](name-display-red.log)、[五项交叉反例](recheck-red.log)、[最后三定义反例](bind-scope-red.log)。修后 [58/58 专项](bind-scope-green.log) 与 [EMA](../M9-NATIVE-EMA-01/binding-r3.log) / [报告](binding-r3.log) 的严格绑定分别核验。没有删断言、加 skip 或放宽打印容差。审查人未裁决旧 Journey 失败根因、数据版权、像素同色、安装包或发布。

公开引擎 `parse` 直接传原始插件作为第四参数，不等于产品 `evaluate` / `inspectDependencies` 的适配器路径；未把该旁路登记成产品验收。两卡进入 review，不是整版通过。
