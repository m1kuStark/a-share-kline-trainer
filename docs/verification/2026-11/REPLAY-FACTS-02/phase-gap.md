# P1｜暂停期间由开盘推进到收盘

候选：`task/REPLAY-FACTS-02`，基线 `f242a4836202ba56bc73c468239f83a7972c25ff`；在已有 A/C/D 改动上修 P1，不提交。未改 `compactValidation`、既有测试、共享矩阵或任务状态。P2 由 root 单独处理。

**原故障。** 生产 `CompactRecorder` 用内存存储，先 `start(open) → pause(open)`，暂停中 `begin('training.advance')` 返回 `null`，再 `resume(close)`。真实 gzip 出入后只有四个暂停/恢复事件；缺口起于 seq 2、恢复始于 seq 3。开收两端的成交、订单和 K 线是合成输入，不冒充真实用户成交。修前第一步就显示收盘、成交 #2 的理由、已成交订单和收盘末根 K 线；缺失当步日期的盲态还从 K 线回填了日期。

**修法。** 仅当同一训练已闭合的缺口两端确有 `open → close`，且已有推进边界没有解释这次变化时，在恢复观察处分步。不查后续成交或 K 线推断阶段；不补缺口里不可见的中间步骤。非盲要求元数据日期相同；两端都盲且日期为空，只断言两次阶段观察不同，不声称同一自然日。已录阶段或开收时钟的盲态日期为空时，步标签用相对序号，不拿 K 线末日当当步日期。无阶段字段的旧录像不推断开/收；原有非分时钟旧录像的日线观察合同未改。

**为什么原门禁没拦住。** 既有 A/C 用例保留了显式 `advance`，或删掉末检查点后验证沿用状态；没同时保留真实暂停两端且吞掉推进事件。这是矩阵第 1、3 行的组合断言缺口。建议 root 将 `server/test/replay-phase-gap.test.ts::phase-gap: recorded pause/open and resume/close stay independently seekable on the same date` 并入绑定；本 worker 的范围不含矩阵编辑。

## 命令和原生退出码

从候选工作树根执行；Windows、Node 24.15.0、Vitest 4.1.12。每次 `node` 返回即取 `$LASTEXITCODE`，浏览器不自动重试。

```powershell
$env:TRAINER_DB=':memory:'
$v=@('node_modules/vitest/vitest.mjs','run','--config','server/vitest.config.ts','--configLoader','runner','--no-cache')
$p='server/test/replay-phase-gap.test.ts'
node @v $p
$t=(Get-ChildItem server/test/recording*.test.ts).FullName
node @v --maxWorkers=2 --reporter=dot $p server/test/replay-facts-ac.test.ts server/test/replay-facts-order-checkpoints.test.ts @t
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit -p web/tsconfig.json
node ../../../.zcode/skills/ai-harness/scripts/check-binding.mjs --repo . --matrix docs/verification/2026-11/REPLAY-FACTS-02/candidate-matrix.json --strict --include-untracked
$env:TDX_ROOT=(Resolve-Path '.runs/run-f0e1b14e-6e0f-4ab9-aaff-9be257438ed1/tdx-snapshot').Path
node ./node_modules/tsx/dist/cli.mjs scripts/runtime.ts journey e2e/replay-phase-gap.spec.ts --retries=0
```

| 收据 | 结果 |
|---|---|
| 首轮专属 RED | **exit 1**，2 败 / 5 过；普通开盘误得 `close / filled / 成交 #2`，盲态步日期误得 `2026-01-05`。均为事实断言失败。 |
| 新增旧片边界的独立 RED | **exit 1**，1 败 / 8 过；去掉 `clockMode` 但保留明确开收阶段的盲态，仍错误显示 `2026-01-03`、`2026-01-05`。 |
| 最终专属 / 扩大录制回归 | **9/9，exit 0**；**28 文件 454/454，exit 0**（含专属 9，不相加）。覆盖往返、旧阶段缺失、无暂停时迟到、恢复仍开盘但后来才录到收盘；收藏故障注入的 stderr 属预期。 |
| Web 类型检查 / 候选 strict | 均 **exit 0**。strict 3 行、open 0、RED 0，仅代表现有 ID 可解析，不代表新用例已经写入矩阵。 |
| Edge 首次准备 | `run-134e6b1d-5105-4ce3-847c-db5617d2cfd5`，冻结行情目录 rename `EPERM`，**exit 1**；浏览器未开始，不算行为 RED。原命令新 run 成功，未改环境门禁。 |
| Edge 最终候选 | `run-e4559d7b-bba5-4d99-808a-d71111a20b27`，**1/1，exit 0**。独立 SQLite、冻结 TDX，导入真实录制器产出的 gzip，在系统 Edge 点击下一步及回跳；验证盲态步标签、阶段、成交选项及理由。截图在该 run 的 `artifacts/screenshots/phase-gap-{close,back-open}.png`。 |

工作树文件 SHA-256：

```text
E95D760FDAB1093612165D945DDCBEA729E074070FC09BA4A61612432B068707  web/src/recording/dailyReplay.ts
2ECB10765922312A097F1F17439BAB780D639F4CBA15B0E85477C50E5C87BFBA  server/test/replay-phase-gap.test.ts
6EEEC341CACC015D23708011972EF11981583026522A0D7D9350C0F9B329F1D5  e2e/replay-phase-gap.spec.ts
```

这是 P1 定向修复与相关回归，不是全产品、安装包、真实旧用户库或人工验收结论。
