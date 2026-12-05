# M9-RESUME-01：隐藏时间的公式跨周期分组

日期：2026-11-30。工作树 `task/M9-ACCEPT-HOLD`；HEAD / v1.3.9 基线 `9215b88b5172cd829e76e4ca8d59ab7335932833`，包含未提交的 M9 恢复改动，不是该公开版本的产物。没有用户验收，也没有合并或发布。

## 当前状态与原型口径

直接周/月 K 先按真实日历聚合，再遮蔽。旧引擎直接将遮蔽后的日期当成自然日历，导致 `#WEEK` / `#MONTH` 的成员和直接周/月 K 不同。这不是未来行情问题。

**原型已撤回。** 逐根相对分组号与遮蔽日期配对后，仍可能反推出真实日历特征。当前日 K 的跨周期引用仍按遮蔽日历分组，和先按真实日历聚合的直接周/月 K 可能不一致。隐藏态直接月 K 仍禁用公式。`formula-resume` 当前严格检查为 17 covered、2 `needs_user_decision`、0 RED（exit 3）。以下台架和通过数只归属于已撤回原型。

原型曾在同一已披露日线输入上，用和直接图表相同的分组键得到相对周/月序号，以本局起始所在组为零。浏览器初始载入和分页都使用这些序号；服务端试算也用同一构建链。序号只用于分组，不作为 `DATE` 等日期函数的输入，不含真实日期或偏移，也不写入录像。周月 K 行情、历史游标、遮蔽及揭晓未改。旧 `YYYY-MM` 标签可能与原月相同，运行中隐藏时间的直接月 K 仍禁用公式；日 K 仍可使用 `#MONTH`，但其当前分组不保证与直接月 K 一致。录像仍按各步已录行情还原，辅助公式不是现场结果的冻结版。

## 台架对照

Windows / Node 24.15.0 / 系统 Edge；合成 A/B 台架使用内存 SQLite、同股快照 A 和切换后的源 B。A 含 70 根固定工作日日线，范围自 2026-06-29 起，按 `snapshot-bench.ts` 的 canonical JSON 算得 SHA-256 `7096168e0a04ad141c903a741c3855eb064ec998639f63731c067b58fb945c16`。浏览器使用独立运行库、端口和同一冻结 TDX 样本，样本清单 SHA-256 `6258729b56a7ed0091c17c2de64250bf8c4ff59623920cf39fa3790e32a8d699`；测试只修改本次运行的数据库设定固定偏移，不改真实通达信或个人数据。

| 训练 | 时点 | 直接 K 与日线引用的预期量 | 修前日线引用量 |
|---|---|---:|---:|
| 固定 −1 天的 random_time，`#WEEK` | 2026-07-07 开 / 收 | 60 / 130 | 200（开盘首断言失败） |
| 固定 +4 天的 random_both，`#MONTH` | 2026-08-03 开 / 收 | 3,220 / 260 | 940（开盘首断言失败） |

同时核对开、高、低、收、金额、遮蔽 `DATE` / 时间戳、前一日与末日量、分页重叠区相对组号；浏览器从生产图表链读取实际公式指标数值，不以接口返回或截图代替图表断言。Edge 的同窗末值在修前周/月分别为 5,002,870 / 11,451,297，直接图表为 11,451,297 / 5,002,870。

## 已撤回原型的门禁记录

原始日志：工作区 `.control/tmp/M9-MASKED-CALENDAR-20261130/`。本切片 14 个实现/测试文件的指纹 `calendar-slice-files.sha256`：SHA-256 `5bcbd21d94357057cb1af0ed960cf3190e3e2a8bb68ae01dabb0350f21738a9f`。这是切片指纹，不是完整候选包指纹。

| 门禁 | 命令／结果 |
|---|---|
| RED 服务端 | `vitest run --config server/vitest.config.ts server/test/formula-masked-calendar.test.ts --reporter=dot`，`01` exit `1`，两条首断言均因真实量不一致失败；`03` 修后 2/2、exit `0`。 |
| RED Edge | `npm run journey -- e2e/formula-chart.spec.ts --grep 隐藏时间的跨周期引用 --retries=0`，`02` 初次是 fixture 响应解包错误，保留；`02b` 校正后在 `run-1282f169-b36d-4123-93da-5e416bc434b7` 确认两条挂图值不符，exit `1`；`05` 修后 `run-bef14b7b-c88b-4e6d-8170-3b97f871d404` 1/1、exit `0`。 |
| 专项单测 | `vitest run --config server/vitest.config.ts formula random-training-mode random-reveal-trading-day recording-chart-capture recording-chart-actions frontend-contract drawing-persistence-contract chart-pane-layout --reporter=dot`，`09` exit `0`，49 文件 957 项（`04` 为补强边界断言之前的 956 项，不累加）。 |
| 构建 | `npm run build && npm run build:desktop:main`，`06` exit `0`；Vite 大块提示仍在，生产浏览器包不含 Journey 只读探针。非安装器验证。 |
| Edge 关联旅程 | `npm run journey -- e2e/formula-chart.spec.ts e2e/random-mask-axis.spec.ts e2e/replay-period.spec.ts e2e/replay-facts-acceptance.spec.ts --retries=0`，`08` exit `0`，18/18（`run-2857e403-070e-43d9-942f-3dec25fb123e`）。补强历史首值断言后，`10` 单独复跑 `run-6e865f42-4e56-46df-8395-fa52115a077e`，1/1、exit `0`；不与 18 项合并计数。 |
| 全量单测（未过） | `npm test`（`11`）exit `1`，服务端 2773/2774；`runtime-isolation` 再次没能确认测试子进程退出，npm 未进入桌面套件。独立 `npm run test:desktop`（`13`）exit `1`，369/371：真实 `taskkill` 未杀净两级树、旧录像迁移测试触发 `fetch failed: bad port`。迁移套件 `14` 单跑 9/9、exit `0`，不改变全量结果。 |
| 全量浏览器 / Windows 安装 | 本轮未重跑全量 Journey，未构建或真机运行 NSIS；上一轮失败记录仍在[总证据](README.md)。 |
| 文档 | `docs:check` exit `0`（221 条仓库提示）；`docs:impact -- --base 9215b88b5172cd829e76e4ca8d59ab7335932833 --task M9-RESUME-01` 与 `docs:status -- --check` 均 exit `0`（分支独立控制状态视图）。初次 `docs:impact` 漏参数 exit `1`，`12b` 为补参数后的预检。 |
| 静态绑定 | `check-binding.mjs --strict --include-untracked`，`07` 的 5 张受影响矩阵各 exit `0`；`formula-resume` 19/19，open=0、RED=0。语义抽检：退回日期重分组由两个服务用例及 Edge 末值对拍捕获；前插若丢分组，新增窗口首个周/月公式值不能与独立日历汇总匹配。 |

视觉：在 Edge `1440×900` 实际查看 `05` 的 `formula-masked-calendar-daily.png`（`10` 也保存同名截图），日期栏和时间轴按既有规则遮蔽，K 线、成交量、MACD 与周/月引用副图共轴可见。这是合成/冻结样本的开发检查，不是人工整批验收。

后续：待确认「隐藏时图表和公式使用同一套遮蔽日历；揭晓后再用真实日历」的提案，再设计周/月 K、补历史与揭晓回归。直接月 K 的月键兼容与公式限制单独验。
