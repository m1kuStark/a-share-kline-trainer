# PRIVACY-REMOVE-01 私人公式与私有语料标识前向脱敏与防再泄露门禁

```json
{
  "id": "PRIVACY-REMOVE-01",
  "title": "私人公式与私有语料标识前向脱敏与防再泄露门禁",
  "owner": "integrator",
  "state": "review",
  "milestone": "M9",
  "base_commit": "70dec3d1",
  "summary": "公开仓库曾携带本机私有通达信公式与私有语料目录的标识（公式名称、语料文件名、源码片段、输出列名、语料块 sha256 指纹、指向私有目录的本机路径），并有验证截图把私有公式名暴露在图上。本卡做前向删除/脱敏并落地防再泄露机制：docs 侧原地改写为中性占位；server/e2e/web 侧把私有名字改为中性占位名并保持可运行，私有指纹与私有文件名改由本机配置提供；泄露截图删除；新增 .gitignore/.git/info/exclude 规则与推送前隐私门禁脚本并接入 .githooks/pre-push；复核另发现证据产物里的 base64/gzip/ZIP 容器内部同样夹带私有标识与本机私有目录绝对路径，已解码后原地脱敏并重建容器，压缩包内 135 张截图逐张复核、3 张泄露图从包内剔除，门禁同步升级为可解码扫描并对短标识符做边界匹配。第二轮用自建递归扫描器复查，补齐嵌套容器内的私有公式名与文件名、私有文稿指纹与私有语料逐字片段，并修复门禁 5 项缺陷（quotePath、扫描上限、魔数识别、递归、内嵌 base64）。按用户 2026-12-06 拍板保留函数参数与内部变量名、仓库既有占位词与通达信标准函数名；本机用户名与普通绝对路径本次不处理，另立任务。不改写历史、不 force-push、不删 tag、不改仓库可见性。",
  "next_action": "PR #78（task/PRIVACY-REMOVE-01 → main，只开不合并）已创建，required checks docs / pr-policy / verify 全绿。第二轮追加：自建六类全量扫描（5 层递归容器、内嵌 base64、魔数识别、文本嗅探）发现并修复门禁此前看不见的嵌套容器内私有公式名与文件名、私有文稿指纹、私有语料逐字片段，门禁补 5 项缺陷；容器内已无私有公式名、变量名、列名与指纹残留。仍有四类待用户拍板：私有变量名与参数（与本卡「保留项」冲突）、本机用户名与绝对路径及私有语料仓库名、门禁「单行粘贴版」规则口径、容器内 170 张截图复核范围。重建容器使 23 处收据哈希引用失效（不改写历史收据，只记录）。推送后由用户以 owner 身份决定是否提交 GitHub 敏感数据清理工单（清单见本卡「历史可达性」）。",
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

包内 manifest/omissions 仍按脱敏后的名字引用这些截图，属已知不一致（判定见「两处已知不一致是否影响泄露判断」）。

第二轮用递归抽取把 6 个含图片的证据包里的**全部 170 张**截图取出（本机 `.privacy/imgwork/`，含清单与 4 个批次文件）：M9-layout-final-evidence 71、M9-f9454fe-evidence 54、journey-first-evidence 38、first-failed-candidate-f701371 3、M9-freeze-preparation-evidence 3、M9-recording-drain-evidence 1。**逐张复核尚未完成**，待用户确定复核范围。

## 门禁升级

- 短 ASCII 标识符按非标识符边界匹配，消除 `LINETHICK3`、base64 串与 `package-lock.json` 完整性哈希的误报。
- 新增 base64 / gzip / ZIP 内部解码扫描（`scripts/git/lib/zip-read.mjs`，无第三方依赖）。
- 压缩包条目名同样受路径规则约束；条目内图片只提示，需人工复核。

## 嵌套容器内的私有标识（第二轮）

上一轮与门禁都只扫**一层**容器、未递归，因此漏掉了藏在嵌套容器里的私有内容。本轮用自建递归扫描器（深度 5 层、魔数识别、内嵌 base64、文本嗅探）复查，发现 5 个顶层文件：

| 顶层文件 | 实际形态 | 命中 |
|---|---|---|
| `M9-EMA-WARMUP-01/ci-pr54/ci-capture/run-logs-archive.stdout` | 实为 ZIP，扩展名伪装 | 私有公式名（含拼音写法）、私有导出文件名 |
| `M9-ENABLE-01/failed-candidate-f701371/first-failed-candidate-f701371.zip` | ZIP | 同上 |
| `M9-ENABLE-01/failed-candidate-f9454fe/M9-f9454fe-evidence.zip` | ZIP，内含嵌套 ZIP | 同上，另含私有公式的信号线名 |
| `M9-ENABLE-01/final-attempt/artifacts/html/index.html.raw.b64` | base64 → HTML 内嵌 base64 | 同上 |
| `M9-ENABLE-01/preparation-repair/M9-freeze-preparation-evidence.zip` | ZIP，最深 4 层 | 同上 |

共 9 个私有标识（私有公式名及其拼音写法、私有导出文件名、私有信号线名）。修复：递归解码 → 替换为中性占位 → **只重压被改写的条目，未改动条目按原始压缩字节原样复制**，条目顺序与 DOS 时间保留。改写前已备份到本机 `.privacy/backup/`（不入库）。

## 私有指纹与逐字片段（第二轮）

- 私有文稿/语料 sha256 指纹（含**大写** 12 位前缀）出现在 `M9-EMA-WARMUP-01/artifacts/corpus-inputs.json`、`M9-EMA-WARMUP-01/ci-pr54/merge-evidence/merge-commit.stdout`、`RUNTIME-CANCEL-02/result.json`，已替换为 `<私有文稿/语料指纹>` / `<私有指纹前缀>`。指纹匹配必须**大小写不敏感**。
- `server/test/formula-engine/marketContext.test.ts` 有一段私有语料**逐字**片段，已改写为独立编写的等价表达式（断言不变，未删用例、未加 skip）。
- `server/test/formula-export-compare.test.ts` 的两个硬编码私有指纹改为读本机配置 `compareWitness.exportSha256` / `codeSha256`；缺配置直接失败，不静默跳过。

## 门禁缺陷修复（第二轮）

| 缺陷 | 后果 | 修复 |
|---|---|---|
| `core.quotePath` 未关闭 | 非 ASCII 路径被转义，路径规则全部失效 | `ls-tree` / `rev-list --objects` 加 `-c core.quotePath=false` |
| 单对象扫描上限 8MB | 两个 9–10MB 证据包整包跳过 | 提到 64MB |
| 容器按扩展名识别 | 伪装成 `.stdout` 的 ZIP 未解码 | 改为魔数识别 |
| 无递归 | 嵌套容器内的私有内容看不见 | 加 6 层递归 |
| 无内嵌 base64 | HTML 里的 base64 附件看不见 | 文本内 ≥120 字符 base64 串解码后再扫 |

## 重建后失效的收据引用（第二轮）

8 个被改写的文件里，只有 `run-logs-archive.stdout`（原 103033 字节）的旧哈希被仓库引用，共 **23 处**、跨 12 个文件（含 `storage-conversion-preimage.zip` 内 2 处）：`M9-EMA-WARMUP-01/README.md`、`ci-pr54/README.md`、`ci-pr54/archive-result.json`、`ci-pr54/copy-receipt.json`、`ci-pr54/storage-conversion.json`、`ci-pr54/checks/archive-scope-diff.stdout.raw.b64`，以及 `ci-pr54/ci-capture/` 下的 `README.md`、`evidence-inventory.json`、`finalize_ci.py`、`result.json`、`run-logs-archive.receipt.json`。其余 7 个改写文件的旧哈希在仓库内无引用。按既定口径**不改写历史收据**，只在本卡记录。

## 两处已知不一致是否影响泄露判断

- **包内 manifest 仍引用被剔除的 3 张截图**：`M9-f9454fe-evidence.zip` 内 `archive-manifest.json` 与两个 `acceptance-result.json` 仍按**脱敏后**的中性名引用它们，并记录了字节数与 sha256。引用名不含任何私有标识，**不构成泄露**；残留的 sha256 只能让已持有原图的人自证，不提供私有内容。
- **重建容器后哈希与收据不符**：旧哈希指向含私有内容的旧字节，新字节已脱敏。收据失效只影响可验证性，**不构成泄露**。

## 第二轮扫描结果（按类别）

递归扫描：命中条目 2032、词表 token 1252、容器内图片 170、跳过 5。

| 类别 | 命中条目 | 出现次数 | 判定 |
|---|---|---|---|
| 私有公式名 | 1 | 1 | 保留：本卡记录脱敏动作的中性名 |
| 私有文件名 | 2 | 2 | 保留：公开通达信参考书名 |
| 私有输出列名 | 330 | 514 | 绝大多数为通用金融词与本仓库自有画线工具名；2 个专有列名**待拍板** |
| 私有变量名/参数（词表 warn 类） | 223 | 772 | **待拍板**：含 10 个专有标识，与本卡「保留项」及 2026-12-06 拍板冲突 |
| 公式源码派生标识符 | 324 | 671 | 保留：绝大多数为 `HYBLOCK`、`BACKSET`、`NODRAW` 等通达信标准函数名 |
| 私有文稿/语料指纹 | 27 | 29 | 保留：全部指向公开引擎源码 |
| 私有原件整文件指纹 | 18 | 18 | 保留：全部指向 `web/src/formula-engine/**` 公开引擎源码 |
| 私有公式整行 | 1 | 1 | 保留：公开标准 KDJ 表达式 |
| 私有公式目录路径 | 1 | 2 | 保留：`.gitignore` 的忽略规则 |
| 私有语料目录名（相对引用） | 4 | 7 | **待拍板**：`.gitignore`、门禁脚本与两处出处注释 |
| 私有语料仓库名 | 110 | 406 | **待拍板**：与本机路径类同批 |
| 本机用户名 | 609 | 6784 | **待拍板**：另立任务 |
| 本机工作区根 | 631 | 2330 | **待拍板**：同上 |
| 本机工作区名 | 629 | 2322 | **待拍板**：同上 |
| Windows 绝对路径 | 1242 | 84029 | **待拍板**：同上 |
| Unix 家目录绝对路径 | 251 | 1359 | **待拍板**：同上 |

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
- 私有变量名与参数（10 个专有标识）与本卡「保留项」及用户 2026-12-06 拍板直接冲突，处理方式待用户拍板。
- 本机用户名、本机绝对路径与私有语料仓库名是否本次脱敏，待用户拍板。
- 门禁「单行粘贴版」路径规则现按「文件名含私有标识符才拦截」实现（推荐口径）；若改为无条件拦截，需同步改名 3 个 capture 文件并更新 `verify.mjs`、`gate.mjs`、`replay-day-intake.mjs`、`day-intake.test.mjs` 的引用。
- 容器内 170 张截图的复核范围待用户确定（已全部抽取到本机 `.privacy/imgwork/`，清单与 4 个批次文件齐备）。
