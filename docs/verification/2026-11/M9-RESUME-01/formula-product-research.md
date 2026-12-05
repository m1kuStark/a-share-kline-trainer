# 自定义指标调研：从粘贴源码到挂图

2026-11-30。通达信以本机实际操作为准，其余产品以厂商文档为准。本次比的是用户怎样写、导入和调用指标，不推断厂商未公开的内部实现，也不把语法通过当作数值一致。

| 产品 | 编辑、导入与调参 | 对训练器的启发 |
|---|---|---|
| 通达信 Windows | 实机「公式 → 公式管理器 → 新建」把名称、参数名/最小/最大/缺省、主副图位置和源码分开；能先测试再保存，有预览和导入/导出入口。[公式系统](https://help.tdx.com.cn/gspt/docs/markdown/tdxgs-1d1k7b2r1ihug/)以 `.tn6` 作为导出示例；本机未实际导入或读取文件。 | 最接近目标用户：支持整段粘贴，同时把调参做成独立表格。 |
| 富途桌面 | [编写指标](https://support.futunn.com/topic541)把指标库、函数库、编辑区、指标属性和参数设置分开，流程是编写 → 测试 → 应用；[指标管理](https://support.futunn.com/topic74)记载 `.ftindex` 导入。 | 解释函数和指出未配置的参数，比首版模仿文件格式更实用。 |
| TradingView | Pine 脚本在源码内用 [`input.*`](https://www.tradingview.com/pine-script-docs/concepts/inputs/)声明默认值、约束等，图表设置生成编辑控件；[`overlay` / `force_overlay`](https://www.tradingview.com/pine-script-docs/visuals/overview/)控制脚本或图元显示位置。另有[重绘](https://www.tradingview.com/pine-script-docs/concepts/repainting/)和[多周期取数](https://www.tradingview.com/pine-script-docs/concepts/other-timeframes-and-data/)的独立规则。 | 使用者调参不必改脚本；计算时点、跨周期和重绘是产品规则，不该由绘图库隐式决定。 |
| FX Replay | [官方说明](https://support.fxreplay.com/articles/can-i-add-my-own-custom-indicators-from-tradingview)区分 Pine 和 FXR Script：Pine 不能原样运行，在新图表的编辑器中转换后再应用；也可直接编写 FXR Script。 | 最接近训练场景。将来可做显式转译和诊断，不能把复制语法称作执行兼容。 |
| MetaTrader 5 | [MQL5 指标](https://www.mql5.com/en/docs/customind)定义计算及绘图接口；[MetaEditor](https://www.metatrader5.com/en/metaeditor/help/development/compile)将源码编译成 `.ex5`，可不附源文件分发。 | 属于加载编译产物的扩展体系，不适合用作训练器第一版的本地导入模型。 |
| NinjaTrader | 支持 [NinjaScript 导入](https://static.ninjatrader.com/support/helpGuides/nt8/importing.htm)、[归档导出](https://static.ninjatrader.com/support/helpGuides/nt8/export.htm)（可包含源码或编译 DLL），[IsOverlay](https://static.ninjatrader.com/support/helpGuides/nt8/isoverlay.htm)决定指标绘制层。 | 共享的载体与求值运行时是两回事，暂不引入 DLL 或插件市场。 |

## 共同点、差异和取舍

- **共同点：**用户定义一份指标，选择它如何挂图，再按需调参数；编辑、检查与应用是不同动作。主图、副图是同一指标的显示选择，不是把指标公式和条件选股混为一谈。
- **关键差异：**通达信/富途偏向「公式源码 + 独立参数表」，Pine 在代码里申明但把值交给图表设置，MT5/NinjaTrader 则有编译扩展和独立分发。不同产品的参数元数据、时间序列语义和导入文件不可互换。
- **M9 先做：**保留通达信风格文本和现有解析器；先支持有限个数的普通数值参数（名称、最小、最大、默认值），分离定义与本次试算值。用 `MID:MA(CLOSE,N);` 验证「改试算值 → 可比对的图表 → 显式保存」，旧公式无参数仍能加载；类型、名称冲突、范围错误在进入求值前说明。不要靠文本替换把参数拼进公式；预览、挂图和 CLI 读同一份校验规则。细节在独立参数任务定稿前仍是提案。
- **训练器独有边界：**校验检查代码；试算只读已披露行情；保存只改本地公式库。开盘和收盘使用不同的披露上界。冻结后的录像不得被误标为当前公式试算的原始证据；回放参数/版本不可从界面能画线反推已被冻结。
- **后做：**带版本的可读文本交换、公式实例与录像版本；跨周期和行业函数须有自有 Oracle 及通达信数值对拍。`.tn6`、`.ftindex`、`.ex5` 或 DLL 导入、外部语言直跑、指标市场和自动交易不进入参数首版。
## 参数首版的试验样例

原调研提出的样例已用于 [M9 参数任务](../../../work-items/tasks/M9-PARAMETERS-01.md)，此处保留原始比较口径，不代替候选验证记录。

在现有公式管理器走完整路径，不另做一套脚本编辑器：粘贴 `MID:MA(CLOSE,N);` → 定义 `N` 的范围 `2–60`、缺省值 `3` → 测试 → 用本局已披露的 K 线试算 → 保存到公式库 → 开启后挂主图。像通达信/富途一样把参数放在源码之外；像 TradingView 一样允许用户不改源码就输入值。训练器仍按本局时点截断数据，不借用通用行情软件的实时预览口径。

- **数值对照**：合成收盘价 `10,14,22,30`，缺省 `N=3` 的输出为 `空、空、46/3、22`。临时试算 `N=2` 的输出为 `空、12、18、26`；它不改公式库、已挂图或录制。保存缺省 `3` 后重开，末值仍为 `22`。此处用手算验本项目均线，不宣称已与通达信逐点对拍。
- **拒绝对照**：未声明的 `N`、重名或系统名 `CLOSE`、缺省值超出范围、非有限值；预览 `N=61` 不执行。老公式不填参数仍按原结果执行。首条均线样例的周期只收正整数；其他运算对小数参数的约束由对应函数决定。
- **实现顺序**：先锁共享校验和求值（服务端、浏览器和 CLI），再加本地存储及旧库迁移，最后做参数表、预览与保存后挂图的 Edge 回归。暂不做每张图单独保存覆盖值、不读厂商二进制文件，也不把试算写进录像。
