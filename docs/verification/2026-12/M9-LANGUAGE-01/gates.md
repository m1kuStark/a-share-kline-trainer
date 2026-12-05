# M9-LANGUAGE-01 · 工程门禁

- **新语言行为**：[17 行矩阵](matrix.yaml)（16 个单元测试名和 1 个 Edge 旅程）；[strict 绑定](spelling-binding.log)退出 0，open=0、RED=0。绑定证明名字可解析，不代替实际运行。13 张公式相关表有 12 张 strict 通过，旧 `formula-resume` 有两项隐藏时间分组待裁定，退出 3，未改旧矩阵语义。[明细](related-bindings.json)
- **数值与范围**：[公式相关回归](spelling-formula.log) 45 个文件、908/908；[全仓单测](spelling-unit.log)服务端 2833/2833、桌面端 371/371，`npm test` 退出 0；[生产构建](spelling-build.log)退出 0，Vite 的大块提示仍在；[冻结快照 M2](spelling-m2.log) 24/24，退出 0。M2 衡量训练核心，不是通达信指标验收。
- **失败反例**：上一轮 RED（[布局](red-layout.log)、[引用](red-refs.log)、[历史偏移](red-offset.log)）留档。本次[固定来源与非法偏移](red-origin.log)及[审查反例](red-review.log)先红；[修正后的源码检查](green-review.log)、[单元名字清单](vitest-list.log)保留。四个不落盘的定向变异均被识别：[脚本](mutations.cjs) / [结果](final-mutations.json)。从序列首值改为标量绑定后，撤去保留字段保护的错误值从 5 变为 15（`7×2+1`）；[第一次旧反例预期失败](review-mutation-first.log)也保留。正确程序在两版均必须拒绝，未改正向断言。
- **整批门禁另算**：[审查修复前的全量 Journey](full-journey-attempt.json) 315 通过、15 失败、1 跳过；两次整批运行以及专项运行互不拼接。第二轮的整版结果及最后一次拼写修正的验证范围见下节。文档影响检查和派生状态分开记：[文档命令与退出码](docs-gates.json)。旧卡 `CHART-ANALYSIS-01` 为 review、共享台账为 closed，阻断状态生成，未越界修改旧卡或手写生成摘要。

### 全量浏览器与最后一次拼写修正

| 运行批次（全量、每片 1 worker、无重试） | 通过 | 失败 | 跳过 | 公式命名套件 |
|---|---:|---:|---:|---:|
| [第一轮，审查修补前](full-journey-attempt.json) | 315 | 15 | 1 | 45/45 |
| [第二轮，跨周期和提供器修补后](final-full-journey.json) | 316 | 14 | 1 | 45/45 |

第二轮 14 项在首次运行也失败：主图成交标记与笔记交互 10 项，备份恢复、数据更新、随机面板、成交明细回放各 1 项。首轮另有一次周线指标像素比对失败，第二轮该用例通过。两次都跳过了缺旧版实包的 v1.2.7 迁移。日志和完整失败信息按分片保留；没有基线 A/B 来断言所有失败的根因，不越界改这些测试。

第二轮启动后，只读复核又找到一个大小写反例：外部提供器收到的 `ColorRed` 会因裸写变成 `COLORRED`，而且可能静默取同名辅助式的值。词法 token 现保留原拼写，样式照常归一，点号引用把原拼写交给提供器；[确切 RED](red-spelling.log)及最终 [公式回归](spelling-formula.log)保留。最后这个改动跑过源码全量单测、构建、M2、17 行绑定、三份原式及定向 Edge，但**没有再跑第三次整版 Journey**。不能把第二轮当成最终补丁全量通过，也不能把三轮的局部结果相加。详见[独立审查跟踪](review.md)。

[专项实图与三份原式](README.md) · [复跑命令](reproduce.md)
