# 日表验证工具与证据链审查

2026-12-03（上海）。候选 `task/M9-ACCEPT-HOLD`，HEAD/base `d7cf295990f27df273f2514382bb40a838c9db1c` 加未提交工作树。审查范围仅限本轮日表 intake、gate、证据侧车说明与相关任务文档；不代表整版验收或发布授权。

## 首轮

裁决：修后可合；Critical 0 / Important 5 / Minor 3。

Important 项与处置：

1. `optional()` 的 `realpathSync` ENOENT 捕获不可达 → 已把 realpath/stat 均纳入捕获，补缺失/存在/越界正反例。
2. 终端版本只校验格式 → 主流程绑定归档 manifest 的 V7.71，report 记录实际 terminal，补 V8.12 负控。
3. 日线源码指纹闭包不完整 → gate 与 `sourceHashes()` 扩展至 formula engine 全树、绘图/指标依赖、月线 intake、probe 与归档清单。
4. Windows 正斜杠 `%LOCALAPPDATA%` 脱敏失效 → 新增 `gate-utils.mjs`，统一 resolve/relative，补正反斜杠与外部路径测试。
5. 部分列无数值证据仍可判绿 → `dayVerdict` 要求十条线各有 finite pair，补部分空列与全空列负控。

Minor 同步处置：清除“日表仍待取”等状态矛盾；binding 用当前 gate 与 `--strict --include-untracked` 重跑；NaN 测试标题限定到 `scoreDay`，不扩大为产品暖机语义结论。

## 复审

首轮修复后复审：I1/I2/I4/I5 关闭，I3 部分关闭；新增 1 个 Important——`gate-utils.mjs` 未进入所有 gate 的全局指纹。已把它移入 gate 初始 `files`，四条 binding 新收据均包含该文件且 `sourceStable=true`。

终审：N1 关闭，无 Critical / Important；裁决为可合入。终审另指出 1 个非阻塞文档措辞 Minor，已按建议修正。

## 最终机器收据

| 项目 | 结果 |
|---|---|
| `day-intake-controls-run4` | 13/13，exit 0，sourceStable=true |
| `day-intake-601091-native-run4` | exit 0，冻结 47/47、冻结后 3/3 |
| `day-intake-001246-native-run3` | exit 0，冻结 39/39、冻结后 3/3 |
| `day-intake-920285-native-run3` | exit 0，冻结 27/27、冻结后 3/3 |
| `day-intake-final-unit-run2` | 47/47，exit 0 |
| 四条 binding 当前收据 | 均 exit 0，sourceStable=true，含 gate-utils 指纹 |
| `npm run build` | 直接运行 exit 0 |
| `docs:check` / `docs:status` | 均 exit 1，仅既有 CHART-ANALYSIS-01 状态漂移 |
| `docs:impact` | exit 1，整个脏工作树存在 711 个本任务范围外路径；未修改无关文件 |

`day-intake-final-build` 的 gate 包装尝试因本机没有 `node_modules/npm/bin/npm-cli.js` 在 preflight 阶段退出 2；它不是构建失败，实际 `npm run build` 已直接执行成功。
