# M9-RESUME-01 验证记录

## 范围

- 日期：2026-11-30。候选在 `task/M9-ACCEPT-HOLD` 工作树，基线 `v1.3.9@9215b88b5172cd829e76e4ca8d59ab7335932833`。历史候选锚定 `codex/m9-before-v1.3.9@fe09897`；公开版、历史 C2 和本轮验证互不继承。
- 公式由撤出补丁的反向变更恢复；v1.3.9 原始撤出行为及其三套专项测试仍可在发布标签查看。M9 分支以实际 Fastify、SQLite 迁移、Electron 文件匹配器、Edge 设置入口的正向合同接替；普通设置和历史公式保留，原撤出测试不是改为跳过。
- 训练服务器仅对本轮独立 SQLite、进程、端口及固定 TDX 数据快照运行，不改个人训练库或通达信数据。合成 A/B 试验验证冻结快照；行业 `880301` 数据为合成样本，实际训练的辅助指数不是绑定快照的一部分。

## 通达信 Windows 客户端（现场观察）

用户手动登录后，用当前安装的通达信 V7.71 打开「公式 → 公式管理器 V6.06 → 均线型 → 新建」。临时草稿 `M9MADEMO`，未保存：

| 操作 | 观察 |
|---|---|
| 测试 `MID:MA(CLOSE,);` | 未通过，结果区提示出错语句及错误信息 |
| 测试 `MID:MA(CLOSE,3);` | 显示「测试通过! 代码长度:16,输出线个数:1」 |
| 检查编辑器字段 | 参数名/最小/最大/缺省独立于代码；默认副图，可选主图叠加 |
| 检查管理入口 | 有预览、导入、导出、临时导入入口；没有执行导入或保存 |

本轮未核对参数边界、导出文件内容、挂图数值或 MA 暖机；「测试通过」不能当数值一致证明。没有采集账户或登录界面证据，也未改用户公式。首个产品增量宜复用「独立参数表＋语法校验＋用已披露行情预览」这一分工，不直接仿做拖入或导入通达信二进制文件。

另见[同类产品调研与参数首版建议](formula-product-research.md)。

## 早期验证收据（11 月 30 日 18:03 后汇总）

- 运行：Windows、Node 24.15.0、系统 Edge，无自动重试。Journey 只使用独立 SQLite/端口/浏览器配置和截至 2026-09-16 的三支日 K 夹具；冻结清单 SHA-256 为 `6258729b56a7ed0091c17c2de64250bf8c4ff59623920cf39fa3790e32a8d699`。训练时点与乱序行业边界另用合成数据。
- 识别：候选仍是 `v1.3.9@9215b88` 上的本地未提交差异；按路径排序的源码/配置/测试指纹为 `6e7eaeedd5b8738a79fa2bbf04144b1d9fde328f55e04ab566573965e41aaea5`（清单 `candidate-runtime-files.sha256`，未包含文档或运行产物）。日志在工作区 `.control/tmp/M9-RESUME-01-20261130/`，页面结果见候选工作树 `.runs/`。

| 门禁 | 命令与原始结果 |
|---|---|
| 公式服务与引擎 | `node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts formula chart-pane-layout recording-chart-capture frontend-contract --reporter=dot` → `0`，42 文件/891 项全过（实际提供本地语料目录）。`35-server-formula-final.log`。 |
| M9 相关 Edge | `npm run journey -- e2e/formula-manager.spec.ts e2e/formula-enable.spec.ts e2e/formula-chart.spec.ts e2e/formula-resume.spec.ts e2e/archive-recording.spec.ts e2e/replay-period.spec.ts --retries=0` → `0`，22/22。`39-journey-m9-recheck.log`；运行 `run-c9dbdf22-8c37-40d4-b0db-5ccf5e133a65`。首次 20/22（`36`）由新增公式夹具未注册清理引起；保留 3 个公式副图/7 个窗格等原断言，只修夹具后重跑同一组。 |
| 类型与构建 | `npm run build`、`npm run build:desktop:main` → `0`，服务器产出引擎 ESM bundle；Vite 有大 chunk 提示。`37-build-final.log`。 |
| 绑定 | `check-binding.mjs --strict --include-untracked`：M9 续接矩阵 9/9，0 open / 0 RED；同跑相关 12 张矩阵；在原发布标签独立跑 `m9-deferred` 2/2。`45-binding-final.log`。只证明引用存在；语义锁定见下文。 |
| 全量浏览器（早先） | `npm run journey -- --retries=0` → `1`，计划 303 项，日志只到第 124 项（110 通过、14 失败），不是完整验收。切到未改的 `v1.3.9` 用同版快照分别对跑（`19`、`26`）复现其中 13 项：历史/备份、成交备注和图表收纳、无行情来源接入。第 14 项的录像归档用例在候选中复现，经结束按钮在刷新中禁用的回归修复后转绿（`27`–`29`、`39`），不能把定向 22 项并入旧全量。 |
| 全量单测（早先） | `npm test` 的服务端复跑 `25-unit-final.log` → `1`，2762/2763；`runtime-isolation` 清理进程树同样在发布标签复现（`34`）。另跑 `npm run test:desktop` → `1`，370/371，唯一失败是真实 `taskkill` 两级进程树；发布标签在先构建服务端后也复现（`40`、`44`）。不把这些环境或基线问题计为 M9 定向失败，也不宣称全量通过。 |
| 文档与范围 | `npm run docs:check`、`npm run docs:status -- --check`、`npm run docs:impact -- --base 9215b88 --task M9-RESUME-01` → `0`；check 有 221 条提示，未做全库压缩；impact 与生成状态无警告。`46`–`48`。 |
| 实际 Windows 包 | Electron 文件选择匹配器用例通过（`06`、`40` 包含该用例）。`electron-builder --config desktop/electron-builder.yml --win --x64 --dir --publish never` 写入独立输出目录，遇 `connect ETIMEDOUT`，exit `1`（`38-package-dir.log`）。源码、打包入口、安装及运行是不同门禁；没有本轮可提交验收的安装包。 |

### 语义锁定与人工查看

- 训练时点：同一训练的快照 A 切换到现势 B 后，周二开盘仍只见周一，收盘才见周二；回到旧行为会被 `restores validation and evaluates only bars disclosed by the training snapshot` 拦住。真实接口、行业未来片段、随机 `DATE` 均有对应测试，不代表所有周期口径已一致。
- 行业乱序：旧版 RED 在收盘收到不应披露的星期五值 199（`30`）；逐条过滤后 `bounds every auxiliary index record even when the day file is not date ordered` 通过。夹具锁定的是时间上界，不是排序算法。
- 隐藏时间小偏移：旧版用实际 Fastify 返回月线结果 `200`（`32`），图表缺月线限制提示（`33`）；当前只拒绝直接月线公式求值，保留常规月 K。浏览器真实切月再切日，公式退出后恢复；没有验证日线 `#MONTH` 已与直接聚合统一。
- 结束按钮：故意挂起成交后的实际行情请求，旧版按钮仍启用（`28`）；现在结算/放弃按钮反映同一刷新状态，释放请求后正常进入确认，原录像归档用例也重新通过。
- 主代理查看了 Edge 训练深色 1440×900 与浅色密集窗格、1008×641 内容区和公式编辑画面。训练截图 `formula-chart-training.png` 展示同轴 K 线、成交量、MACD 及自定义主副图；小窗仍显拥挤，不能据此替代桌面和用户验收。
- 独立只读复核确认直接月线公式和行业截断两个阻断已在本轮限定范围解除；周期对齐、绑定快照错误响应及图表原有月键未下通过结论。余项见 [M9-RESUME-01](../../../work-items/tasks/M9-RESUME-01.md)。

## 11 月 30 日晚间复跑

候选仍是同一 v1.3.9 基线上的未提交差异。最后一次代码改动是回放公式库并发读取修复；其源码/配置/测试路径清单 `candidate-runtime-files-after-cache.sha256` 含 113 条，SHA-256 `21d092213befd2689ccb3553e7750deec201f6f415d616db80bc28100071ff98`。此前 112 条路径的清单 `candidate-runtime-files.sha256` 为 `c30857a16a87e92da29123fc8c89bbc552aa0f44d10d5bb872359f6a28a18ee6`。下表日志编号在工作区 `.control/tmp/M9-RESUME-01-followup-20261130/`，详见[数据、图表和回放回归](formula-data-boundaries.md)。

| 门禁 | 命令及结果 |
|---|---|
| 生产构建 | `npm run build`、`npm run build:desktop:main` 均 exit `0`（`49`，并发修复后复跑）；Vite 大包警告仍在，生产浏览器 bundle 搜不到 Journey hook。 |
| 专项单测 | `vitest run --config server/vitest.config.ts formula chart-pane-layout recording-chart-capture recording-chart-actions drawing-persistence-contract frontend-contract --reporter=dot`，exit `0`，46 文件/916 项（`50`）。前版 45 文件/914 项（`34b`）；早先 `34` 中两条字面契约指向旧接口，按新接口锁住相同的撤销史/补历史语义后原组复跑。原快照冻结和坏快照两套另跑 13/13（`40`）。Electron 文件选择专项 1/1，exit `0`（`35`），不是实际安装。 |
| 训练闭环 | `node --import tsx scripts/verify-m2.ts`，独立内存 SQLite、同一 TDX 冻结样本，24/24、exit `0`（`36`）；`npm run verify:m2` 整体还受全量单测前置阻断。 |
| Edge 专项 | 合跑公式管理、启停、公式图表、画线、原生图表开关与平移、归档及离线回放等 11 套 `npm run journey -- … --retries=0`，38/38、exit `0`（`37`，`run-03244959-a017-4f94-9e80-38be5a64d916`）。并发缓存修复后回放范围再跑 6/6、exit `0`（`48`，`run-51e9fe20-04b7-4505-b13b-9910a6698be9`）。两次均无重试、跳过或 flaky；6 项与 38 项范围有交集，不相加。 |
| 矩阵 | `check-binding.mjs --strict --include-untracked`：公式八张矩阵 exit `0`，回放周期矩阵 exit `0`（`38`）；补入缓存测试后续接矩阵 17/17、exit `0`（`51`）。快照绑定旧矩阵仍有 5 个静态引用未解析，v1.3.9 同样复现（`39`）；该门禁不算绿，原快照测试的实际结果单列。 |
| 全量浏览器与单测 | 修复离线回放前的四分片 Journey 为 285 通过、20 失败、1 跳过、0 flaky，exit `1`（`07`）。原录像四条的公式请求已按本轮专项回归锁住；随机面板双提示定位和成交回放按钮超时在裸 v1.3.9 单跑也重现（`17`、`26`）；工具栏尺寸专项复跑通过（`23`），不改原全量结果。候选最新全量尚未重跑。较早全量服务端 2768/2769、桌面 370/371，分别卡在子进程取消与真实 `taskkill`（`08`、`08b`），不能合并为通过。 |
| Windows 安装 | 使用独立输出目录再次构建 NSIS，Electron 下载显示完成，随后打包依赖请求 600000ms 超时，exit `1`（`10`）。没有可供整批验收的新安装器，未执行安装/启动/卸载。 |
| 文档 | 使用 M9 分支的独立控制状态视图跑 `docs:check`、`docs:impact`、`docs:status -- --check`，均 exit `0`，check 保留 221 条仓库提示（`52`）。共享状态的 `CHART-ANALYSIS-01` 与本分支历史卡状态有差异，未改其他任务来消除漂移（`42`）。 |

检查 `32` 的训练与回放截图：训练 1440×900 保持 K 线、成交量、MACD 与自定义公式同轴；回放在 1008×641 深浅主题仍能显示「辅助公式（非录像）」。副图很多时原生指标窗格较紧，截图和机器检查不能替代真机或用户判断。

续接：[隐藏时间分组验证](masked-period-groups.md)记录日 K 跨周期对拍原型为何撤回、仍保留的直接月 K 限制；上表保留上一轮验证结果，不拼接成最新全量。

状态：`active`。实现仍在本地工作树；未提交、未推送，未改变 v1.3.9 标签或 `main`，未合入、未发布，无用户验收记录。

[2026-12-03 全量单测及生产构建](20261203-full-unit-build.json)：本地候选同次运行，服务端 2890/2890、桌面 371/371，不含 Edge 总数、通达信第二批新原表或 Windows 安装验收。

[电脑重启后的无过滤单测收据](20261203-postboot-unfiltered-readback.json)：同一候选、779 项输入前后相同。生产构建退出 0，字面 `npm.cmd test` 退出 1：服务端 2892/2894，两个 PORT-01 启动器用例失败，`&&` 后的桌面套件未执行。本机 Windows 排除段覆盖 8787 及随后全部 200 个候选；三点真实绑定返回 EACCES，动态端口对照成功。没有改系统、测试或启动器，没有拼接前轮成绩。
