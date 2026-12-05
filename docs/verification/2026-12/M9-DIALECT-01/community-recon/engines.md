# 能否复用开源通达信公式系统？

2026-12-01，针对 M9 `d7cf295`。这里的「系统」要求能读用户粘贴的源码、接受行情和参数、执行并返回输出或图元。不把现成指标数量当语言覆盖率。

| 候选与固定源码 | 核对结果 | 在训练器中的角色 |
|---|---|---|
| [DTrader formula-ts](https://github.com/DTrader-store/formula-ts/tree/c149cb603ad0df7ea1acb259e6be6af06263bc6f)（v1.0.0，MIT） | 真正的 TS 解析器、求值器及绘图事件。M9 已 vendor 并[维护独立补丁](../../../../../web/src/formula-engine/README.md)：训练时点、A 股方言、引用、预览/实图等不是裸上游承诺。包元数据有 `@dtrader/formula-ts` 名称，本次 npm 公共注册表请求为 404；可复现来源是 Git 固定版本，不建议 `npm install` 猜包。 | **留作主引擎**，避免改写已存定义及旧录像。 |
| [HQChart](https://github.com/jones2000/HQChart/tree/14b1ce9166d91578d8bdda42ec103d81e23c767c)（H5） | 不只是图表库：[公式编译／执行器](https://github.com/jones2000/HQChart/blob/14b1ce9166d91578d8bdda42ec103d81e23c767c/webhqchart/umychart.complier.js)、指标脚本库及[编辑器示例](https://github.com/jones2000/HQChart/blob/14b1ce9166d91578d8bdda42ec103d81e23c767c/webhqchart.demo/samples/kline_index_edit.html)俱在。H5 的输出、行情单位和子公式取数依赖其图表对象。本轮只测试这条 H5 路径，没有推断 Node 或 Python 发行物等同。仓库 [LICENSE](https://github.com/jones2000/HQChart/blob/14b1ce9166d91578d8bdda42ec103d81e23c767c/LICENSE) 是 Apache-2.0，作者另列[商用与水印说明](https://blog.csdn.net/jones2000/article/details/123170153)，分发前需分别厘清前端、插件与素材，不把它们都算作同一授权。 | **作为第二实现作差分，优先借鉴图元和依赖取数接口**；不替换 klinecharts，不接在线计算服务。 |
| [DTrader formula-python](https://github.com/DTrader-store/formula-python/tree/3e4c871b2e9bb5fe9e160f5cc986286c53fcb36a) | 纯 Python 解析、求值和绘图事件；`pyproject.toml` 声明 MIT／Python ≥3.9，此提交未见独立 LICENSE 文件。直接从固定源码 ZIP 导入：中文 MA、量柱＋隐藏输出、中文文字可执行；显式参数 KDJ 解析失败，周线 MACD 外部引用未定义。把股数直接喂给它时，VOL 原样返回（10000，不是 100 手）。[探针结果](python.json)。 | 可作离线复核，但与现内核同作者；没有理由给桌面安装包再带一套 Python。 |
| [Elohia/pytdx-formula-interpreter](https://github.com/Elohia/pytdx-formula-interpreter/tree/8c4bf3903755ae921405f612976b0b2a8792f1f3) | 是 Python/DataFrame 公式解释器，不是 MyTT 的同义词。仅审源码、依赖及[非商业许可 CC BY-NC 4.0](https://github.com/Elohia/pytdx-formula-interpreter/blob/8c4bf3903755ae921405f612976b0b2a8792f1f3/LICENSE)，未安装、未执行。 | 不作为可自由商用或分发的产品依赖。 |
| [MyTT](https://github.com/mpquant/MyTT/tree/7cd36ae13cae56657284badc8d5a6b7b8ed62a37) | NumPy/Pandas 指标函数库；函数可供手写 Python 算 MA、MACD，不是把 TDX 源码粘贴进来的编译器。 | 可按函数复核，不计作替代引擎。 |

## 两个引擎吃同一份合成行情

[完整读数、报错和请求轨迹](engines.json)。175 根合成工作日日线，无真实证券数据、无交易所日历；两边喂原始股数，M9 明确选 `tdx-a-share-v1`。HQChart 加载固定版本的图表基础类、编译器和内置指标脚本；没有替换其 MA/KDJ 等算法。子公式只从本地提供同一个已披露前缀；其他请求被拒，底层 HTTP 调用为 0。

| 原样输入 | M9 与 HQChart 得到了什么 |
|---|---|
| 中文 `MA(CLOSE,N)`，N=3 | 两根暖机空值一致，之后 173 根数值一致。 |
| `VOLSTICK`、`NODRAW`、条件柱和中文 `DRAWTEXT` | 175 个量值一致；两种图元各在同样的 133 根触发。两边都隐藏数值线；简单 `VOL/REF(VOL,1)` 首柱一边空、一边 1。比较的是数据和图元位置，不是字体、像素或整张副图。 |
| `EMA(C,3)`、`"KDJ.K"(5,2,3)` | EMA 首柱 M9 空、HQChart 为 10。K 首柱 M9 为 50、HQChart 空；共同有值的 173 根中最大差约 16.67。即便主行情已注入，HQChart 的 KDJ 子公式仍请求行情，只拒绝会失败；供应同一前缀才会返回数字。不能凭两个开源实现裁定哪边与通达信相同。 |
| `"MACD.DIF#WEEK"` | M9 返回有暖机区的数值序列；本次 H5 对这条**带引号且不带括号**的原文返回字面字符串。对照组裸写 `MACD.DIF#WEEK`，两边都有数值，但首个有效柱和结果不同。不能用改写后可算来证明原样兼容。 |
| `FROMOPEN`、`BACKSET` | 前者 M9 明确拒绝缺盘中时钟；H5 请求额外数据，被离线适配层拒绝。后者两边都能回画：同一历史柱在 3 根前缀为 0，披露第 4 根后才变 1。把最后一帧回填到每一步都会在训练中提前泄露信号。 |

**通达信才是对照基准。** 若指定客户端具有[官方本地量化接口](https://help.tdx.com.cn/quant/docs/markdown/mindoc-1h3hrvkp4sc0g/mindoc-1hnijf27a2irc.html)，可另外核对 `formula_get_info`、`formula_zb` / `formula_by_src` 及其 `xsflag`；公式描述和参数不等于源码，指标输出不等于图元。本机安装根目录未见 `PYPlugins/`，未尝试安装或调用。这是日后独立对照候选，不是必须在线或绑定通达信的产品依赖。

## 复跑

从 M9 候选根目录运行。`$e` 为 `docs/verification/2026-12/M9-DIALECT-01/community-recon`；`$hq` 指上述提交的 `webhqchart` 目录（只需三个 JS 文件），`$pyZip` 指上述 formula-python 提交的源码 ZIP。本次 Node 24.15.0 / Python 3.9。没有安装第三方依赖或上传公式。

```powershell
node --import tsx "$e/probe-engines.mjs" $hq
py -3.9 -I -X utf8 "$e/probe-python.py" $pyZip
node --import tsx "$e/compare-volume-ratio.mjs"
```

前两条锁定外部输入 SHA，第三条锁定仓内行情输入 SHA。输出分别对应 [双引擎](engines.json)、[Python](python.json)、[通达信量比](volume-ratio.json)。三条都不是独立 Windows 安装验收。[样本名称和下一批工作](README.md)。