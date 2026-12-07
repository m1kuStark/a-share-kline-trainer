#!/usr/bin/env node
// 推送前隐私门禁：私人公式内容不得进入远端。
//
// 词表、指纹与路径模式来自本机文件，不入库：
//   1) 环境变量 TRAINER_PRIVACY_DENY 指向的 JSON
//   2) <git-common-dir>/info/privacy-deny.json
//   3) <repo>/.privacy/deny-list.json
// 仓库内只提交机制与文档：把私有名字写进公开仓库等于二次泄露。
//
// 扫描范围：路径黑名单（私有原件、语料，以及任务卡/状态页/验证记录等过程文件）、
// 内容里的私有标识符、私有文稿/语料的 sha256 指纹、任意位置的 64 位十六进制指纹、
// 本机用户名与本机绝对路径、非产品资源截图；并会**解码扫描** base64（*.b64）、
// gzip（*.gz）与 ZIP（*.zip）内部条目——证据包里的日志/补丁/状态快照曾以编码形态夹带私有内容。
//
// 用法：
//   node scripts/git/check-privacy.mjs                  pre-push：从 stdin 读 <localRef> <localSha> <remoteRef> <remoteSha>
//   node scripts/git/check-privacy.mjs --range A..B     扫描 B 相对 A 新增的对象
//   node scripts/git/check-privacy.mjs --tree [REF]     扫描 REF（默认 HEAD）整棵树
//   node scripts/git/check-privacy.mjs --files a b c    扫描磁盘上的指定文件
//
// 退出码：0 通过；1 命中或缺少词表；2 用法错误。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { readZipEntries } from './lib/zip-read.mjs'

const ZERO = /^0+$/
const MAX_SCAN_BYTES = 64 * 1024 * 1024
const MAX_DEPTH = 6
const B64_RUN_RE = /[A-Za-z0-9+/]{120,}={0,2}/g
const MAX_DECODED_BYTES = 64 * 1024 * 1024
const MAX_ENTRY_BYTES = 32 * 1024 * 1024
const TEXT_SNIFF_BYTES = 8192
const BATCH = 100

// 不含任何私有名字的通用规则：私有原件目录、导出格式、语料目录，
// 以及用户 2026-12-07 拍板的「GitHub 只留干净工程」过程文件类别。
const BUILTIN_PATH_DENY = [
  { name: '私有原件目录 tdx/', re: /^tdx\// },
  { name: '私有公式目录名', re: /选股公式/ },
  { name: '单行粘贴版导出文件', re: /_单行粘贴版\.txt$/ },
  { name: '私有语料块文件', re: /(^|\/)corpus-.*\.txt$/ },
  { name: '私有语料目录 formula-recon', re: /(^|\/)formula-recon\// },
  { name: '私有语料目录 private-corpus', re: /(^|\/)private-corpus\// },
  { name: '脱敏对照表', re: /(^|\/)desensitize-map\./ },
  { name: '通达信导出格式', re: /\.tn[6ie]$/ },
  { name: '过程文件：任务卡与矩阵 docs/work-items/', re: /^docs\/work-items\// },
  { name: '过程文件：进度状态 docs/status.md', re: /^docs\/status\.md$/ },
  { name: '过程文件：进度状态 .control/', re: /^\.control\// },
  { name: '过程文件：验收截图与验证记录 docs/verification/', re: /^docs\/verification\// },
  { name: '过程文件：历史归档 docs/archive/', re: /^docs\/archive\// },
  { name: '过程文件：计划稿 docs/superpowers/', re: /^docs\/superpowers\// },
  { name: '过程文件：开发计划文档 docs/*开发计划.md', re: /^docs\/[^/]*开发计划\.md$/ },
]

// 例外：常驻测试直接读取的夹具。删除它们会让 npm test 失败，因此按
// 「只有删除会破坏必需测试的位置才保留」的边界留在仓库，需用户确认。
const BUILTIN_PATH_ALLOW = [
  /^docs\/verification\/tdx-export\/tdx_(?:qfq|weekly|monthly)_600519\.(?:txt|xls)$/,
  /^docs\/verification\/2026-09\/DATA-05\/calendar-source\.json$/,
  /^docs\/verification\/2026-12\/M9-NATIVE-EMA-01\/native-gate\.mjs$/,
  /^docs\/verification\/2026-12\/M9-NATIVE-MA-01\/native\.mjs$/,
]

const BUILTIN_CONTENT_DENY = [
  { name: '本机私有公式目录绝对路径', re: /[A-Za-z]:[\\/]{1,2}[^\s"'<>|]*选股公式/ },
  { name: '本机私有语料目录绝对路径', re: /[A-Za-z]:[\\/]{1,2}[^\s"'<>|]*formula-recon/ },
]

// sha256 指纹：64 位十六进制一律拦截。完整性哈希有合法落点（锁文件、第三方声明、
// 诊断清单，以及把哈希当功能常量的源码/测试），只在这些路径放行；其余位置出现即视为
// 文稿指纹，需人工复核。本机用户名与本机绝对路径由词表 contentPatterns 拦截（词表不入库）。
const HEX64_RE = /\b[0-9a-fA-F]{64}\b/
const HEX64_PATH_ALLOW = [
  /^package-lock\.json$/,
  /^THIRD-PARTY-NOTICES\.md$/,
  /^third-party\//,
  /^tools\/diagnostics\//,
  /^server\/src\/data\/calendar\.ts$/,
  /^server\/test\/formula-dialect\.test\.ts$/,
  /^docs\/verification\/2026-09\/DATA-05\/calendar-source\.json$/,
]

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp)$/i
// 截图只允许出现在产品资源与用户文档配图里；其余位置一律拦截。
const IMAGE_PATH_ALLOW = [
  /^assets\//,
  /^docs\/user\/images\//,
  /^web\//,
  /^desktop\/build-resources\//,
  /^third-party\//,
]

// 标签可能带容器后缀（`path::entry`、`path [gzip 解码]`）；回到根路径再判白名单。
function rootPathOf(label) {
  return label.split('::')[0].replace(/\s*\[[^\]]*\]\s*$/, '')
}
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 29, ...opts })
}

function gitCommonDir() {
  return resolve(git(['rev-parse', '--git-common-dir']).trim())
}

function repoTop() {
  return resolve(git(['rev-parse', '--show-toplevel']).trim())
}

function loadDenyList() {
  const candidates = []
  if (process.env.TRAINER_PRIVACY_DENY) candidates.push(resolve(process.env.TRAINER_PRIVACY_DENY))
  candidates.push(join(gitCommonDir(), 'info', 'privacy-deny.json'))
  candidates.push(join(repoTop(), '.privacy', 'deny-list.json'))
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    const raw = JSON.parse(readFileSync(candidate, 'utf8'))
    return {
      path: candidate,
      tokens: raw.tokens ?? [],
      warnTokens: raw.warnTokens ?? [],
      sha256: new Set((raw.sha256 ?? []).map((value) => String(value).toLowerCase())),
      pathPatterns: (raw.pathPatterns ?? []).map((source) => ({ name: 'pathPattern ' + source, re: new RegExp(source) })),
      contentPatterns: (raw.contentPatterns ?? []).map((source) => ({ name: 'contentPattern ' + source, re: new RegExp(source) })),
      warnPatterns: (raw.warnPatterns ?? []).map((source) => ({ name: 'warnPattern ' + source, re: new RegExp(source) })),
    }
  }
  return null
}

function looksText(buf) {
  const end = Math.min(buf.length, TEXT_SNIFF_BYTES)
  for (let i = 0; i < end; i += 1) if (buf[i] === 0) return false
  return true
}

// 容器按魔数识别，不看扩展名：证据里出现过伪装成 .stdout 的 ZIP。
function isZip(buf) {
  return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)
}

function isGz(buf) {
  return buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b
}

// 短 ASCII token（如两三个字符的输出列名）必须按「非标识符边界」匹配，
// 否则 LINETHICK3、base64 串、完整性哈希里的偶然子串会误报。
function findToken(text, token) {
  const needsBoundary = token.length <= 4 && /^[A-Za-z0-9_]+$/.test(token)
  let index = text.indexOf(token)
  if (!needsBoundary) return index
  while (index !== -1) {
    const prev = index === 0 ? '' : text[index - 1]
    const next = index + token.length >= text.length ? '' : text[index + token.length]
    if (!/[A-Za-z0-9_]/.test(prev) && !/[A-Za-z0-9_]/.test(next)) return index
    index = text.indexOf(token, index + 1)
  }
  return -1
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length
}

function makeReport() {
  const blocks = []
  const notes = []
  const seen = new Set()
  const add = (bucket, path, rule, detail) => {
    const key = bucket + '|' + path + '|' + rule + '|' + detail
    if (seen.has(key)) return
    seen.add(key)
    ;(bucket === 'block' ? blocks : notes).push({ path, rule, detail })
  }
  return {
    blocks,
    notes,
    block: (path, rule, detail) => add('block', path, rule, detail),
    note: (path, rule, detail) => add('note', path, rule, detail),
  }
}

// 「单行粘贴版」是通达信导出形态，仓库自有的中性样本（M9FNCHECK_单行粘贴版.txt 等）同名；
// 私有导出文件名必含私有公式名，故只在文件名含私有标识符时拦截，否则只提示。
const TOKEN_CONDITIONAL_PATH = /单行粘贴版/

function applyPathRules(rulePath, label, rules, report) {
  if (BUILTIN_PATH_ALLOW.some((re) => re.test(rulePath))) return
  const hasPrivateToken = (rules.tokens ?? []).some((token) => token && rulePath.includes(token))
  const decide = (rule) => {
    if (TOKEN_CONDITIONAL_PATH.test(rule.re.source) && !hasPrivateToken) {
      report.note(label, rule.name, '路径形态命中但文件名不含私有标识符，按仓库自有中性样本处理')
      return
    }
    report.block(label, rule.name, '路径命中')
  }
  for (const rule of BUILTIN_PATH_DENY) {
    if (rule.re.test(rulePath)) decide(rule)
  }
  for (const rule of rules.pathPatterns) {
    if (rule.re.test(rulePath)) decide(rule)
  }
}

function scanContent(label, buf, rules, report, depth = 0) {
  const digest = createHash('sha256').update(buf).digest('hex')
  if (rules.sha256.has(digest)) report.block(label, '私有文稿/语料 sha256 指纹', digest)
  if (!looksText(buf)) return
  const text = buf.toString('utf8')
  for (const token of rules.tokens) {
    if (!token) continue
    const index = findToken(text, token)
    if (index !== -1) report.block(label, '私有标识符', token + ' (第 ' + lineOf(text, index) + ' 行)')
  }
  for (const token of rules.warnTokens) {
    if (!token) continue
    const index = findToken(text, token)
    if (index !== -1) report.note(label, '可疑标识符', token + ' (第 ' + lineOf(text, index) + ' 行)')
  }
  for (const rule of BUILTIN_CONTENT_DENY) {
    const match = text.match(rule.re)
    if (match) report.block(label, rule.name, match[0].slice(0, 120))
  }
  for (const rule of rules.contentPatterns ?? []) {
    const match = text.match(rule.re)
    if (match) report.block(label, rule.name, match[0].slice(0, 120))
  }
  if (!HEX64_PATH_ALLOW.some((re) => re.test(rootPathOf(label)))) {
    const match = text.match(HEX64_RE)
    if (match) report.block(label, 'sha256 指纹', match[0])
  }
  for (const rule of rules.warnPatterns) {
    const match = text.match(rule.re)
    if (match) report.note(label, rule.name, match[0].slice(0, 120))
  }
  // 文本内嵌 base64（HTML 报告附件、data:...;base64, 串）同样解码后再扫。
  if (depth >= MAX_DEPTH) return
  B64_RUN_RE.lastIndex = 0
  let run
  let runs = 0
  while ((run = B64_RUN_RE.exec(text)) !== null && runs < 200) {
    runs += 1
    const raw = run[0]
    let decoded
    try {
      decoded = Buffer.from(raw, 'base64')
    } catch {
      continue
    }
    if (decoded.length < 32) continue
    if (Buffer.from(decoded).toString('base64').replace(/=+$/, '') !== raw.replace(/=+$/, '')) continue
    scanBlob({ path: label + ' [内嵌base64]', buf: decoded }, rules, report, depth + 1)
    B64_RUN_RE.lastIndex = run.index + raw.length
  }
}

function decodeBase64(buf) {
  const compact = buf.toString('utf8').replace(/\s+/g, '')
  if (compact.length < 4 || !BASE64_RE.test(compact)) return null
  return Buffer.from(compact, 'base64')
}

function scanArchive(path, buf, rules, report, depth = 0) {
  if (isZip(buf)) {
    let entries
    try {
      entries = readZipEntries(buf, { maxEntryBytes: MAX_ENTRY_BYTES })
    } catch (err) {
      report.note(path, 'ZIP 无法解析', err.message + '；需人工复核')
      return
    }
    let budget = MAX_DECODED_BYTES
    for (const entry of entries) {
      const label = path + '::' + entry.name
      applyPathRules(entry.name, label, rules, report)
      if (entry.skipped) {
        report.note(label, 'ZIP 条目未扫描', entry.skipped + '；需人工复核')
        continue
      }
      if (IMAGE_EXT_RE.test(entry.name)) {
        if (!IMAGE_PATH_ALLOW.some((re) => re.test(entry.name))) {
          report.block(label, '压缩包内截图', '图片不属于产品资源或用户文档配图；按「GitHub 只留干净工程」口径拦截')
        }
        continue
      }
      if (!entry.data || entry.data.length === 0) continue
      if (entry.data.length > budget) {
        report.note(label, 'ZIP 解码预算耗尽', '后续条目未扫描，需人工复核')
        break
      }
      budget -= entry.data.length
      // 条目本身可能又是 ZIP/gzip/base64，递归扫描（深度受限）。
      scanBlob({ path: label, buf: entry.data }, rules, report, depth + 1)
    }
    return
  }
  if (isGz(buf)) {
    let decoded
    try {
      decoded = gunzipSync(buf, { maxOutputLength: MAX_DECODED_BYTES })
    } catch (err) {
      report.note(path, 'gzip 无法解压', err.message + '；需人工复核')
      return
    }
    scanBlob({ path: path + ' [gzip 解码]', buf: decoded }, rules, report, depth + 1)
    return
  }
  const decoded = decodeBase64(buf)
  if (!decoded) {
    if (buf.toString('utf8').replace(/\s+/g, '').length > 0) {
      report.note(path, 'base64 无法解码', '内容未扫描，需人工复核')
    }
    return
  }
  if (decoded.length > MAX_DECODED_BYTES) {
    report.note(path, 'base64 解码后过大', '解码后 ' + decoded.length + ' 字节，未扫描，需人工复核')
    return
  }
  scanBlob({ path: path + ' [base64 解码]', buf: decoded }, rules, report, depth + 1)
}

function scanBlob(entry, rules, report, depth = 0) {
  const { path, buf } = entry
  applyPathRules(path, path, rules, report)
  if (IMAGE_EXT_RE.test(path) && !IMAGE_PATH_ALLOW.some((re) => re.test(path))) {
    report.block(path, '截图', '图片不属于产品资源或用户文档配图；按「GitHub 只留干净工程」口径拦截')
  }
  if (!buf) return
  if (buf.length > MAX_SCAN_BYTES) {
    report.note(path, '超大对象', '内容未扫描（' + buf.length + ' 字节），仅做了路径与指纹检查')
    return
  }
  if (depth > MAX_DEPTH) {
    report.note(path, '嵌套过深', '超过 ' + MAX_DEPTH + ' 层未继续扫描，需人工复核')
    return
  }
  if (isZip(buf) || isGz(buf) || path.toLowerCase().endsWith('.b64')) {
    scanArchive(path, buf, rules, report, depth)
    return
  }
  scanContent(path, buf, rules, report, depth)
}

function readBlobs(shas) {
  if (shas.length === 0) return new Map()
  const out = execFileSync('git', ['cat-file', '--batch'], {
    input: shas.join('\n') + '\n',
    maxBuffer: 1 << 30,
  })
  const buf = Buffer.isBuffer(out) ? out : Buffer.from(out)
  const map = new Map()
  let offset = 0
  while (offset < buf.length) {
    const newline = buf.indexOf(10, offset)
    if (newline === -1) break
    const header = buf.toString('utf8', offset, newline)
    const parts = header.split(' ')
    const size = Number(parts[2])
    const start = newline + 1
    if (parts[1] === 'blob' && Number.isFinite(size)) map.set(parts[0], buf.subarray(start, start + size))
    offset = start + size + 1
  }
  return map
}

function blobTypes(shas) {
  if (shas.length === 0) return new Map()
  const out = git(['cat-file', '--batch-check'], { input: shas.join('\n') + '\n' })
  const map = new Map()
  for (const line of out.split('\n')) {
    const parts = line.trim().split(' ')
    if (parts.length >= 2) map.set(parts[0], parts[1])
  }
  return map
}

function objectsFromRevList(args) {
  // core.quotePath=false：默认会把非 ASCII 路径转义成 "...\345\215\225..."，路径规则会全部失效。
  const out = git(['-c', 'core.quotePath=false', 'rev-list', '--objects', ...args])
  const entries = []
  for (const line of out.split('\n')) {
    if (!line.trim()) continue
    const space = line.indexOf(' ')
    if (space === -1) continue
    entries.push({ sha: line.slice(0, space), path: line.slice(space + 1) })
  }
  const types = blobTypes(entries.map((entry) => entry.sha))
  return entries.filter((entry) => types.get(entry.sha) === 'blob')
}

function objectsFromTree(ref) {
  const out = git(['-c', 'core.quotePath=false', 'ls-tree', '-r', ref])
  const entries = []
  for (const line of out.split('\n')) {
    if (!line.trim()) continue
    const tab = line.indexOf('\t')
    if (tab === -1) continue
    const meta = line.slice(0, tab).split(/\s+/)
    if (meta[1] !== 'blob') continue
    entries.push({ sha: meta[2], path: line.slice(tab + 1) })
  }
  return entries
}

function scanGitObjects(entries, rules, report) {
  for (let i = 0; i < entries.length; i += BATCH) {
    const slice = entries.slice(i, i + BATCH)
    const blobs = readBlobs(slice.map((entry) => entry.sha))
    for (const entry of slice) scanBlob({ path: entry.path, buf: blobs.get(entry.sha) }, rules, report)
  }
  return entries.length
}

function scanFiles(paths, rules, report) {
  let count = 0
  for (const path of paths) {
    if (!existsSync(path)) {
      report.note(path, '文件不存在', '已跳过')
      continue
    }
    const size = statSync(path).size
    const buf = size <= MAX_SCAN_BYTES ? readFileSync(path) : null
    scanBlob({ path: path.replace(/\\/g, '/'), buf }, rules, report)
    count += 1
  }
  return count
}

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

function usage(message) {
  console.error(message)
  console.error('用法：check-privacy.mjs [--range A..B] [--tree [REF]] [--files <路径...>]')
  process.exit(2)
}

const argv = process.argv.slice(2)
const loaded = loadDenyList()
const rules = loaded ?? { path: '缺失', tokens: [], warnTokens: [], sha256: new Set(), pathPatterns: [], contentPatterns: [], warnPatterns: [] }
if (!loaded) {
  console.error('缺少本机隐私词表：<git-common-dir>/info/privacy-deny.json 或 <repo>/.privacy/deny-list.json')
  console.error('词表不入库（把私有名字提交到公开仓库等于二次泄露）。')
  if (process.env.TRAINER_PRIVACY_ALLOW_MISSING !== '1') {
    console.error('确需绕过请设 TRAINER_PRIVACY_ALLOW_MISSING=1，但那样本次推送不做词表检查。')
    process.exit(1)
  }
  console.error('已按 TRAINER_PRIVACY_ALLOW_MISSING=1 继续，仅执行内置路径与绝对路径规则。')
}

const report = makeReport()
let scanned = 0
let mode = 'stdin'

if (argv[0] === '--range') {
  const match = (argv[1] ?? '').match(/^(.+?)\.\.([^.]+)$/)
  if (!match) usage('--range 需要 A..B 形式（两点）')
  mode = 'range ' + argv[1]
  scanned = scanGitObjects(objectsFromRevList([match[2], '^' + match[1]]), rules, report)
} else if (argv[0] === '--tree') {
  const ref = argv[1] || 'HEAD'
  mode = 'tree ' + ref
  scanned = scanGitObjects(objectsFromTree(ref), rules, report)
} else if (argv[0] === '--files') {
  const paths = argv.slice(1)
  if (paths.length === 0) usage('--files 需要至少一个路径')
  mode = 'files'
  scanned = scanFiles(paths, rules, report)
} else {
  const input = await readStdin()
  const lines = input.split('\n').map((line) => line.trim()).filter(Boolean)
  if (lines.length === 0) {
    mode = 'stdin(空) -> HEAD --not --remotes'
    scanned = scanGitObjects(objectsFromRevList(['HEAD', '--not', '--remotes']), rules, report)
  } else {
    for (const line of lines) {
      const [, localSha, , remoteSha] = line.split(' ')
      if (!localSha || ZERO.test(localSha)) continue
      const args = remoteSha && !ZERO.test(remoteSha) ? [localSha, '^' + remoteSha] : [localSha, '--not', '--remotes']
      scanned += scanGitObjects(objectsFromRevList(args), rules, report)
    }
  }
}

console.log('privacy-gate: 模式=' + mode + ' 扫描对象=' + scanned + ' 词表=' + rules.path)
if (report.notes.length > 0) {
  console.log('\n提示 ' + report.notes.length + ' 条（不阻断）：')
  for (const item of report.notes) console.log('  [note] ' + item.path + ' :: ' + item.rule + ' :: ' + item.detail)
}
if (report.blocks.length > 0) {
  console.error('\n隐私门禁拦截 ' + report.blocks.length + ' 条：')
  for (const item of report.blocks) console.error('  [block] ' + item.path + ' :: ' + item.rule + ' :: ' + item.detail)
  console.error('\n推送已阻断。请先删除或脱敏上述内容。')
  process.exit(1)
}
console.log('privacy-gate: 未发现私有公式内容。')
