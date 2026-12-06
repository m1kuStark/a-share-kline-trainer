# PRIVACY-REMOVE-01 私人公式与私有语料标识前向脱敏与防再泄露门禁

```json
{
  "id": "PRIVACY-REMOVE-01",
  "title": "私人公式与私有语料标识前向脱敏与防再泄露门禁",
  "owner": "integrator",
  "state": "review",
  "milestone": "M9",
  "base_commit": "70dec3d1",
  "summary": "公开仓库曾携带本机私有通达信公式与私有语料目录的标识（公式名称、语料文件名、源码片段、输出列名、语料块 sha256 指纹、指向私有目录的本机路径），并有验证截图把私有公式名暴露在图上。本卡做前向删除/脱敏并落地防再泄露机制：docs 侧原地改写为中性占位；server/e2e/web 侧把私有名字改为中性占位名并保持可运行，私有指纹与私有文件名改由本机配置提供；泄露截图删除；新增 .gitignore/.git/info/exclude 规则与推送前隐私门禁脚本并接入 .githooks/pre-push；复核另发现证据产物里的 base64/gzip/ZIP 容器内部同样夹带私有标识与本机私有目录绝对路径，已解码后原地脱敏并重建容器，压缩包内 135 张截图逐张复核、3 张泄露图从包内剔除，门禁同步升级为可解码扫描并对短标识符做边界匹配。按用户 2026-12-06 拍板保留函数参数与内部变量名、仓库既有占位词与通达信标准函数名；本机用户名与普通绝对路径本次不处理，另立任务。不改写历史、不 force-push、不删 tag、不改仓库可见性。",
  "next_action": "门禁（含容器解码扫描）与自测已在本分支跑通；docs/status.md 仍被仓库外工作区级 .control/trainer-state.json 里的私有体系名污染，需用户批准后脱敏该状态源并重新生成；随后提交、推送 task/PRIVACY-REMOVE-01 并开 PR（只开不合并）。推送后由用户以 owner 身份决定是否提交 GitHub 敏感数据清理工单（清单见本卡「历史可达性」）。",
  "allowed_paths": [
    "docs/work-items/**",
    "docs/proposals/**",
    "docs/archive/**",
    "docs/engineering/**",
    "docs/specs/**",
    "docs/user/**",
    "docs/verification/**",
    "docs/status.md",
    "server/src/formulas/**",
    "server/test/**",
    "e2e/**",
    "web/src/formula-engine/**",
    "scripts/git/**",
    ".githooks/**",
    ".gitignore"
  ],
  "depends_on": ["M9-ACCEPT-HOLD"],
  "docs_impact": {
    "update": [
      "docs/engineering/privacy-gate.md",
      "docs/engineering/README.md",
      "docs/engineering/git-workflow.md",
      "docs/engineering/testing.md",
      "docs/engineering/formula-agent-api.md",
      "docs/specs/formulas.md",
      "docs/work-items/README.md",
      "docs/work-items/milestones/M9.md",
      "docs/work-items/tasks/M9-01.md",
      "docs/work-items/tasks/M9-02.md",
      "docs/work-items/tasks/M9-03.md",
      "docs/work-items/tasks/M9-04B.md",
      "docs/work-items/tasks/M9-04C.md",
      "docs/work-items/tasks/M9-04D.md",
      "docs/work-items/tasks/M9-EMA-WARMUP-01.md",
      "docs/proposals/M9-04-formula-product-ui.md",
      "docs/proposals/development-batch-2026-11.md",
      "docs/proposals/development-plan-2026-11.md",
      "docs/proposals/后续四功能-方案细化讨论-20261026.md",
      "docs/archive/2026-09/调研与架构讨论稿.md"
    ],
    "reason": "本卡直接改写上述文档中的私有公式名、私有语料名、私有路径与源码片段，改为中性占位；新增隐私门禁文档并从工程索引与 Git 工作流反向链接；同时保留各卡原有结论、失败记录与适用范围。"
  },
  "verification_refs": [],
  "integration_ref": null,
  "acceptance_ref": null
}
```

## 范围

- 前向删除/脱敏，不改写历史、不 force-push、不删 tag/分支、不改仓库可见性、不处理外部 fork。
- 脱敏面：私人公式名、私有语料文件名、私有公式源码片段、私有输出列名、私有语料块 sha256 指纹、指向私有公式/语料目录的路径串，以及把私有公式名暴露在图上的验证截图。
- 不处理：本机用户名与普通本机绝对路径（另立任务）；通达信标准函数名与标准相对路径。

## 语料块别名（中性占位）

原语料块名不入库；下表只给语义与用途，别名↔原名对照表留在本机（沿用 [M9-ACCEPT-HOLD](../../verification/2026-12/M9-ACCEPT-HOLD/README.md) 的做法）。

| 别名 | 语义 | 出现位置 |
|---|---|---|
| 语料块A | 跨周期 MACD 主样本（含严格版/宽松版） | M9-01、M9-02 |
| 语料块B | 跨周期样本二 | M9-02 |
| 语料块C | 跨周期样本三 | M9-01、M9-02 |
| 语料块D | GBK 编码伪影块（语料文件损坏） | M9-01 |
| 语料块E | MACD 引用组装样本（需参数前奏＋块1 前置） | M9-02 |
| 语料块F | 板块/行业样本（行业名字符串族、行业指数序列族、跨块用户变量） | M9-01、M9-03 |
| 语料块G | 单行粘贴版样本一 | M9-01 |
| 语料块H | 单行粘贴版样本二 | M9-01 |
| 语料块I | FINANCE(3) 品种类型样本 | M9-03 |
| 语料块J | 周线跨公式引用样本 | M9-02 |

## 代码侧改动

| 位置 | 原来泄露 | 处理 |
|---|---|---|
| `server/src/formulas/seed.ts` | 内置示例名含私有体系名，描述含私有体系名 | 改中性名 `MACD_CROSS_SUB` 与中性描述；新增**按源码识别**的就地改名迁移（保留 id 与用户启用选择），旧名不写进代码 |
| `server/test/formula-seed.test.ts` 等 | 用例引用旧内置名、标题含私有体系名 | 改中性名与中性标题；新增两条改名迁移回归（就地改名保留 id/enabled；源码相同的用户自建公式不被改名不被动） |
| `server/test/formula-engine/crossPeriod.test.ts` | 私有辅助公式名硬编码 | 辅助公式名改由本机配置 `weeklyFiles.helperAuxName` 提供；未注册报错用例改中性名 `AUX` |
| `server/test/recording-*.test.ts`、`e2e/recording-collections.spec.ts` | 录像目录夹具名用了私有公式名 | 改中性夹具名 |
| `e2e/support/studio-witness.ts` | 三份私有原件 sha256 硬编码；截图文件名含私有体系拼音 | 指纹/标题/缺项改由本机配置 `studioWitness` 提供；缺配置时 original 模式**直接失败**不产出空收据；截图改中性文件名 |
| `e2e/formula-figures.spec.ts` | 私有文稿 sha256、私有语料子目录与文件名、私有公式名硬编码 | 全部改由本机配置（`figuresWitness`、`singleLineFiles.sub`）提供 |
| `web/src/formula-engine/README.md`、`crossPeriod.ts`、`parser/Parser.ts` | 注释与示例引用私有公式名/私有辅助公式名 | 改语料块别名与中性名 `AUX` |
| `scripts/git/check-privacy.mjs` | 内置绝对路径规则里写了私有子目录名 | 移除该字面量，交由本机词表 `tokens` 覆盖 |

## 防再泄露机制

见 [隐私门禁](../../engineering/privacy-gate.md)：忽略规则、推送前扫描、词表不入库、截图纪律与自测方法。

## 保留项（后续清理不得再动）

- 函数参数与内部变量名：`N:=144;M:=144;BIG_RATIO:=0.75;MID_RATIO:=0.3;` 及 BIG_RATIO、MID_RATIO、RED_MAX_144、GRE_MIN_144、分层窗、周DIF、INDEC（公式 IDE 兼容性测试依赖这些名字）。
- 仓库既有中性占位词：`本机公式A/B/C/D`、`私列XX`。
- 通用词「选股公式」「单行粘贴版」；通达信标准函数名与标准相对路径。
- 内置示例的输出线名 `B1`（代码既有标识，不在清除清单内）。
- 各卡原有的门禁数字、失败样本说明、待拍板项与适用范围说明。

## 编码与压缩容器内的泄露（本次新增）

| 容器 | 命中 | 原来泄露 | 处理 |
|---|---|---|---|
| `*.raw.b64`（236 个） | 31 个解码后命中 | 私有公式名与拼音、私有语料目录与子目录名、本机私有目录绝对路径、任务状态快照里的私有体系名 | 解码 → 替换为中性占位 → 按原换行宽度重新编码；28 个空文件与 1 个 4 字符文件无内容 |
| `*.gz`（1 个） | 0 | — | 无需处理 |
| `*.zip`（22 个） | 8 个含文本命中、5 个含图片 | 同上，另含 3 张截图显示私有内置公式名 | 文本条目与条目名脱敏后重建 ZIP；3 张泄露截图从包内剔除 |

重建后的 ZIP 与原包哈希不同（收据里记录的包哈希随之失效）；条目顺序、脱敏后的条目名与 DOS 时间保留；未命中的 14 个 ZIP 保持字节不变。

## 压缩包内截图复核

5 个含图片的证据包共 135 张截图逐张人工复核：132 张 CLEAN，3 张 LEAK（均为设置弹窗「公式列表」里显示私有内置公式名），已从 `M9-f9454fe-evidence.zip` 剔除：

- `payload/packaged-v3-failure/builtin-disabled-default.png`
- `payload/packaged-v4/builtin-disabled-default.png`
- `payload/packaged-v4/restart-persisted-formula.png`

包内 manifest/omissions 仍按脱敏后的名字引用这些截图，属已知不一致。

## 门禁升级

- 短 ASCII 标识符按非标识符边界匹配，消除 `LINETHICK3`、base64 串与 `package-lock.json` 完整性哈希的误报。
- 新增 base64 / gzip / ZIP 内部解码扫描（`scripts/git/lib/zip-read.mjs`，无第三方依赖）。
- 压缩包条目名同样受路径规则约束；条目内图片只提示，需人工复核。

## 历史验证脚本不再可定位原件

`docs/verification/**` 下按内容哈希或真实文件名定位私有原件的复现脚本（`privateWitness.ts`、`native.mjs`、`probe.mjs`、`compare.mjs`、`archive-probe.mjs`、`share-scan.py`、`privacy-check.py`、`day-oracle.py`、`audit-run.py`、`corpus.cjs`、`checks.md` 等）在指纹与文件名脱敏后不再能定位原件。它们是历史证据复现脚本，不在 CI 与测试套件内；本卡不为其新增本机配置机制，原件由用户本机保留。

## 仓库外状态源

`docs/status.md` 任务表摘要取自工作区级 `.control/trainer-state.json`（仓库之外）的 `tasks.<ID>.summary`。其中 M9-02 的 summary 含私有体系名，每次 `docs:status` 都会把它重新写回公开生成物；门禁只能拦住结果、拦不住来源。脱敏该文件属于写仓库外文件，需用户批准。

## 历史可达性

前向删除不改写历史，因此旧提交与历史源码包仍可达。彻底清除需由仓库 owner 自行提交 GitHub 敏感数据清理工单；本仓库只产出清单，不代为提交。清单＝全历史扫描得出的「含私有标识的路径」＋「引入/最后修改这些路径的提交 SHA」＋「包含这些提交的 tag」，已生成为本机文件 `.privacy/github-cleanup-request.md`（不入库、不推送，含路径与 SHA，不含任何私有内容）。

## 待确认

- 行为矩阵行 ID（`FE-EMA-MACD-DEA`、`FE-EMA-MACD-CROSS`）在仓库外矩阵登记表，需集成人同步登记。
- 两处 oracle 文稿标题（proposals 的「引擎」段、milestones/M9.md 的「通达信口径对拍」行）按通用表述保留；若判定属私人文稿名需另行统一处理。
- 因删除泄露截图而失效的 README 图片链接已同步修正（见 docs:check 结果）。
- 2026-12 下 22 个未被任何文档引用的证据类产物：按与 2026-10/2026-11 一致的口径**原地脱敏保留**，未删除（私有内容仅 1–5 行/数百行，删除会连带丢失结论与失败记录）。
- 2026-12 证据里的内置示例名曾用 `BUILTIN_B1_SUB`，已统一为代码实际使用的 `MACD_CROSS_SUB`。
- PR #75 / #76 / #77 的去留待用户决定。
