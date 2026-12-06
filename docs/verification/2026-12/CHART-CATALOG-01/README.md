# CHART-CATALOG-01 北交所名称修复核验

2026-12-06，Windows / Node 24.21.0，基础提交 70dec3d，分支 task/CHART-CATALOG-01。最终源码及回归指纹见 [source-sha256.json](source-sha256.json)。不含价格尺、工具栏、主题或 B/S 改动。

## 原因与边界

名称解析遗漏 92 前缀：TNF 过滤掉北交所名称，DBF/PTTAB 误归 sz。仅在 names.ts 补齐 92；沿用现有名称来源优先级与目录缓存更新。不迁移数据库，不重写历史训练名称，不修改通达信源目录或个人训练库。

## 确定性台架

`server/test/helpers/stock-name-fixtures.ts` 构造 GBK 名称「北交样例」、代码 `920002` 的 TNF/DBF/PTTAB；覆盖来源优先级、沪深隔离、旧北交所前缀和非 92 的 9 前缀。内存 SQLite 目录场景从无名称源的代码回退，切换到具名 TNF，再改为第二个名称，始终复用同一份合成日线，断言只更新名称、日线根数和 mtime 不变。

| 合成名称源 | SHA-256 |
|---|---|
| TNF | `df59d1a6a52d1fd2dfd8976977979eff4fbfc41f0196cf41aba487cb5939a8dd` |
| DBF | `5a68d856b80a5914bd717de7353ffd7e16a6bfa4d1e2948aba1cf28cd035c0f5` |
| PTTAB | `5ab4fd05c10b7d4013640c77b6d1de983650c27ea5ac95d96f34d6ed1b91ab60` |
| 第二个名称的 TNF | `e049c93eb8dbaea72b255ca3ff9cc2c9401f28ce59a66e3a8feedb91e6f37b0b` |

只读抽查本机名称文件：同一文件哈希前后均为 `41022543b27602c7c48c6f58aa071faa1c802ed080e1ce8b0fe16f66383018fe`，其中 359 条 92 名称从解析 0 条变为 359 条。此项只补充本机现象，不代替合成回归，也不代表全市场数值核验。未复制真实名称文件入 Git，未访问个人训练库。

## 命令与结果

- RED：最终回归对基础 names.ts 执行 names、catalog 定向 Vitest，5 失败 / 6 通过；测试进程 exit 1。日志 .runs/bj-name-only-red.log。
- GREEN：修复后执行 names、catalog、catalog-protection、stocks、symbol，5 文件 / 19 项通过，exit 0，3.36 秒。命令：npx --no-install vitest run --config server/vitest.config.ts server/test/names.test.ts server/test/catalog.test.ts server/test/catalog-protection.test.ts server/test/stocks.test.ts server/test/symbol.test.ts。日志 .runs/bj-name-only-green-final.log。
- 整理时一轮 catalog 回归误用了不存在的 mtimeMs 字段，1 失败 / 18 通过；纠正为实际 mtime 后获得上述 GREEN，保留 .runs/bj-name-only-green.log。
- 主代理真实 UI：独立库与合成名称源，代码/名称搜索、BJ 筛选 API、点击回填均通过，深色 1440 与浅色 1024 截图已检查。run-69ef833d-9b71-411b-85e9-7da4edcfbeec，exit 0。该次所用 names.ts 与最终修复一致；初轮健康检查超时 run-d1ac79ad-d8c4-46bf-9bd1-4ed8822ee38c 保留。
- npm run build：exit 0，前后端类型与生产构建通过，现有大 chunk 警告保留；日志 .runs/bj-name-only-build.log。
- docs:check：exit 0，0 errors / 249 warnings；docs:status 与 docs:status -- --check：exit 0。
- docs:impact：exit 1，仅 10 个原有个人截图/start.txt 未跟踪文件超出范围；本次 10 个路径全部匹配，未将个人文件加入提交。日志 .runs/bj-name-only-docs-impact.log。

未运行全量单测、完整 Journey 或发布级门禁。PR 的 docs、verify、pr-policy 由 GitHub CI 继续执行；本记录不代表发布验收。
