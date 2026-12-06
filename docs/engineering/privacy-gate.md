# 隐私门禁：私有公式内容不得进入仓库与推送

本页是「私人通达信公式与私有语料不得外泄」这一硬边界的单一来源，与 [Git 工作流](git-workflow.md)、[CI 门禁](ci.md)、[测试门禁](testing.md) 配套。规则来自用户 2026-12-06 拍板。

## 边界

**不得进入仓库、不得推送的内容**

- 私有公式的名称、文件名、输出列名、源码片段。
- 私有语料的文件名、语料块 sha256 指纹。
- 指向私有公式目录或私有语料目录的路径串（含本机绝对路径）。

**按用户拍板继续保留的内容**

- 私有公式涉及的**函数参数与内部变量名**（公式 IDE 的兼容性与功能性测试依赖这些名字）。
- 仓库既有的中性占位词（`本机公式A/B/C/D`、`私列XX`、语料块别名）。
- 通用词「选股公式」「单行粘贴版」；通达信标准函数名与标准相对路径。

**本次不处理、另立任务**

- 本机用户名与普通本机绝对路径。

## 三道闸

| 闸 | 位置 | 作用 | 局限 |
|---|---|---|---|
| 忽略规则 | `.gitignore` | 防止将来误拷贝私有原件后静默入库 | 对**已跟踪**文件无效 |
| 本机排除 | `.git/info/exclude`（不入库） | 本机第二道同规则闸 | 同上，且不随克隆分发 |
| 推送前扫描 | `scripts/git/check-privacy.mjs` ＋ `.githooks/pre-push` | 按内容与路径拦截推送 | 依赖本机词表；词表缺失即失败 |

`check-privacy.mjs` 覆盖四类命中：路径黑名单、内容里的私有标识符、私有文稿/语料的 sha256 指纹、本机私有目录绝对路径；并会**解码扫描** base64、gzip 与 ZIP 内部条目（见下节）。验证截图只做提示，不阻断——截图纪律见下。

## 词表不入库

把私有名字提交进公开仓库等于二次泄露。因此仓库**只提交机制**，词表留在本机。加载优先级：

1. 环境变量 `TRAINER_PRIVACY_DENY` 指向的 JSON
2. `<git-common-dir>/info/privacy-deny.json`（所有 worktree 共享）
3. `<repo>/.privacy/deny-list.json`

字段：

| 字段 | 含义 | 命中后果 |
|---|---|---|
| `tokens` | 私有名称、输出列名、源码片段标识 | 拦截 |
| `sha256` | 私有文稿/语料块指纹 | 拦截 |
| `pathPatterns` | 私有路径/文件名正则 | 拦截 |
| `warnTokens` / `warnPatterns` | 按用户规则保留的参数与变量名、本机用户名等 | 仅提示 |

**词表缺失时退出码为 1**（不做静默放行）。确需绕过须显式设 `TRAINER_PRIVACY_ALLOW_MISSING=1`，此时只执行内置路径与绝对路径规则。

## 用法与退出码

```powershell
node scripts/git/check-privacy.mjs                  # pre-push：从 stdin 读 ref 行
node scripts/git/check-privacy.mjs --range A..B     # 扫描 B 相对 A 新增的对象
node scripts/git/check-privacy.mjs --tree [REF]     # 扫描整棵树（默认 HEAD）
node scripts/git/check-privacy.mjs --files a b c    # 扫描磁盘上的指定文件
```

退出码：`0` 通过；`1` 命中或缺少词表；`2` 用法错误。

`pre-push` 把同一份 stdin 分别喂给 `check-push.mjs` 与 `check-privacy.mjs`，任一失败即 `exit 1`。

## 验证门禁确实会拦截

机制提交后必须用一个故意命中的样本自测（样本放在已忽略的 `.privacy/` 下，自测后删除）：

```powershell
Set-Content .privacy/selftest-hit.txt 'X:<词表里的某个 token>;'
node scripts/git/check-privacy.mjs --files .privacy/selftest-hit.txt   # 期望 exit 1
```

## 编码与压缩容器

证据产物常以编码/压缩形态入库，文本规则看不见里面的内容——本次泄露就藏在这里。门禁因此对以下容器**解码后再扫**：

| 形态 | 处理 | 局限 |
|---|---|---|
| base64 | 去空白后按 base64 解码，对解码内容做指纹与标识符扫描 | 非规范 base64 只提示不阻断 |
| gzip | `gunzip` 后扫描 | 解压失败只提示 |
| ZIP | 解析中心目录 + `inflateRaw`，逐条目扫路径规则与内容；条目名同样受路径规则约束 | 加密条目、不支持的压缩方法、超大条目只提示；**条目内的图片只提示** |

ZIP 读取实现在 `scripts/git/lib/zip-read.mjs`，不依赖第三方包。

### 按魔数识别，不看扩展名

容器按**文件头魔数**识别（ZIP 开头 `50 4B 03 05`、gzip 开头 `1F 8B`），不依赖扩展名。证据里出现过**伪装成 `.stdout` 的 ZIP**，按扩展名识别会整包漏过。

### 递归与内嵌 base64

- 容器条目若本身又是 ZIP / gzip / base64，会**递归**扫描，上限 6 层；超过只提示「需人工复核」。
- 文本里**内嵌的 base64 串**（连续 ≥120 字符，例如 HTML 报告里的 data: 附件）同样解码后再扫，并进入同一套递归。
- 上限：单对象 64MB、ZIP 条目 32MB、解码总预算 64MB。超限只提示，**不再整包跳过**。

### 曾让门禁失效的四个陷阱

| 陷阱 | 后果 | 现状 |
|---|---|---|
| `git ls-tree` / `git rev-list --objects` 默认 `core.quotePath=true` | 非 ASCII 路径被转义成八进制转义串，**路径规则全部失效** | 已加 `-c core.quotePath=false` |
| 单对象扫描上限 8MB | 两个 9–10MB 的证据包被整体跳过 | 已提到 64MB |
| 只扫一层容器 | 嵌套 2–4 层的 ZIP 里的私有内容看不见 | 已加 6 层递归与内嵌 base64 |
| 「单行粘贴版」路径规则无条件拦截 | 仓库自有的中性样本同名，会误拦 | 改为**文件名含私有标识符才拦截**，否则只提示（口径待确认） |

## 短标识符的边界匹配

长度 ≤4 的纯 ASCII 标识符（例如两三个字符的私有输出列名）必须按**非标识符边界**匹配，否则 `LINETHICK3`、base64 串、`package-lock.json` 的完整性哈希会大量误报。边界规则：前后字符均不得是 `[A-Za-z0-9_]`。

## 截图纪律

`docs/verification/**` 下的图片、以及**压缩包条目内的图片**入库前必须人工确认图上**没有**：私有公式名、输出列名、变量名、本机私有目录路径。门禁对图片只提示不阻断，因为图片内容无法用文本规则判定——这道检查只能靠人。

## 生成物与仓库外状态源

`docs/status.md` 的任务表摘要会被**工作区级** `.control/trainer-state.json`（位于仓库之外）里的 `tasks.<ID>.summary` 覆盖。该文件含私有标识时会把私有内容带进公开仓库的生成物，而门禁只能拦住结果、拦不住来源。因此：

- 状态源含私有标识时必须单独脱敏，否则每次 `docs:status` 都会把私有内容重新写回 `docs/status.md`。
- 门禁命中 `docs/status.md` 时，先查状态源，再改生成物。

## 私有语料测试的本机配置

需要跑私有语料回放的机器自行放置 `server/test/private-corpus.local.json`（已列入 `.gitignore`），由 `server/test/support/privateCorpus.ts` 读取。仓库只保留「按内容哈希定位」的机制与断言口径；配置缺失时相关用例**醒目跳过或直接失败**，不静默通过。

## 历史泄露的处理边界

本门禁是**前向**防护：它不能撤回已进入历史的提交。前向删除/脱敏不改写历史、不 force-push、不删 tag，因此旧提交与历史源码包仍可达。彻底清除需由仓库 owner 自行提交 GitHub 敏感数据清理工单；本仓库只产出所需清单，不代为提交。
