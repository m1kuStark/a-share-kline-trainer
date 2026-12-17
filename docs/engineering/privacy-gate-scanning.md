# 隐私门禁扫描细则

本页是[隐私门禁](privacy-gate.md)的实现细则：路径级增量检查、二进制内容扫描、指纹边界与 CI 接线。命令、词表与退出码见主页。

## 路径级增量检查（与对象新旧无关）

对象扫描 `git rev-list --objects <local> ^<base>` 只枚举基线**不可达**的新对象。复活的老文件（blob 与树都能从基线历史到达）因此整批漏检：实测集成分支 `task/V14-ACCEPT-01` 相对 `origin/main` 只扫到 267 个对象、拦下 41 个文件，而该分支上有 2992 个应被路径规则拦下的复活文件。

推送前因此再加一条**只比路径**的检查：

| 项 | 口径 |
|---|---|
| 比较方式 | `git diff --name-only --no-renames --diff-filter=d <base> <local>`（**基线树 vs 目标树**，两点语义） |
| 为什么不用三点 | 合并基线里就存在、且分支未再改动的复活文件，三点 diff 整批看不见；两点比较的正是「远端该 ref 现在有什么 → 推送后会变成什么」 |
| 基线来源 | pre-push 的 `<remoteSha>`；新分支依次尝试同名远端跟踪引用、`origin/main`、`origin/master`、`origin/HEAD`；都拿不到则退到**整棵树路径**（最严，不放行） |
| 删除 | `--diff-filter=d` 排除：删除私有内容是修复动作，不能因此拦住推送 |
| 规则 | 与对象扫描同一套 `applyPathRules` ＋ 图片路径规则 |

独立用法：`node scripts/git/check-privacy.mjs --diff-paths <base>..<local>`（`A...B` 写法同样按两点执行，取更严口径）。

## 二进制内容扫描

二进制不再只做整块 sha256 比对。`scanContent` 先按 `looksText` 判文本；非文本则提取**可扫描字符串视图**再跑同一套规则：

| 视图 | 提取方式 | 覆盖 |
|---|---|---|
| ascii | 连续 ≥4 个可打印字节（0x20–0x7E） | 绝大多数二进制里的明文串 |
| utf16le / utf16be | 两种字节对齐各扫一遍 | `.xls`/`.doc`/`exe` 资源串 |
| gb18030 | `TextDecoder('gb18030')` 整体解码（≤16MB） | 遗留中文编码里的私有中文名 |

**指纹熵过滤（仅二进制视图）**：像素/压缩数据常出现整片同值字节（实测两个 `.ico` 各含 116/107 个连续 `f`），字符串提取后就是假指纹。真指纹是 64 位高熵十六进制（期望约 16 个不同字符），因此二进制视图要求**至少 8 个不同十六进制字符**才判为指纹；文本视图保持原有严格口径不变。

**漏检边界**：压缩/加密内容（ZIP/gzip/base64 由容器分支另处理）、UTF-32 与其他遗留编码、长度 <4 的字符串片段、被随机字节截断的标识符、>16MB 二进制的 GB18030 视图（只提示需人工复核）、二进制里少于 8 个不同字符的十六进制串（概率可忽略）。

## 连续十六进制指纹边界

旧规则 `/\b[0-9a-fA-F]{64}\b/` 要求 64 位**恰好**构成一个词，65 位及以上（两段指纹拼接、sha512、指纹后紧贴字母数字）整段漏检。现规则 `/[0-9a-fA-F]{64,}/` 是旧规则的**超集**，只加固不放宽。

`HEX64_PATH_ALLOW` **不含** `server/test/names.test.ts`：该用例的 36 字节二进制夹具（`pttab.dat` 样本）已改为两段拼接构造，源码里不再出现连续 ≥64 位十六进制，不需要路径放行即可通过；放行清单只保留 `formula-dialect.test.ts`、`calendar-source.json` 等「把哈希当功能常量」的既有条目。

## CI 接线

`.github/workflows/check.yml` 的 `verify` job（required check，PR 与 push main 都跑）新增两步，位于 `npm ci` 之前（门禁零依赖）：

1. `TRAINER_PRIVACY_ALLOW_MISSING=1 node scripts/git/check-privacy.mjs --tree HEAD` —— 整棵树、**只跑仓库内置规则**。
2. `node --test scripts/git/check-privacy.test.mjs` —— 自测（合成词表 + 合成夹具，不读本机词表）。

**不注入本机词表**：词表含私有公式名与自创名称，用 GitHub secret 注入等于把私有标识上传到 GitHub，与「私有内容不推送 GitHub」的硬约束冲突。CI 检出也没有 `.git/info/privacy-deny.json`，缺词表默认失败（不做静默放行），因此必须显式设 `TRAINER_PRIVACY_ALLOW_MISSING=1`。

## 命中时的处理顺序

- 测试夹具含 ≥64 位连续十六进制时，**优先改夹具的构造方式**（分段数组 + `join` 后再解码），让门禁自然通过；不要往路径放行名单里加条目。
- 确需路径放行时，必须同步更新本文件与隐私门禁说明，否则会出现「文档声称有放行」与实际不符的谎报风险；撤掉放行后整树门禁仍须 0 拦截。

## 自测

`npm run privacy:selftest`（= `node --test scripts/git/check-privacy.test.mjs`）覆盖：HEX64 四种边界、二进制三视图命中与干净二进制、假指纹不拦、复活老 blob 拦截（含「对象扫描看不见」的对照）、只删除不拦、无基线退化整树、以及 CI 缺词表两种形态。夹具写在已忽略的 `.privacy/selftest/`，跑完即删。
