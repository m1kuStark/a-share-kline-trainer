#!/usr/bin/env node
// 本地提交流程检查（pre-commit）：任务卡存在、状态页已更新、过程文件不入暂存区。
// 替代 CI 不再强制的流程约束；本文件已入库（scripts/git/），任务工作树与其他克隆同样生效。
// 不依赖本机词表或 .privacy/：本机没有过程文件（docs/work-items/ 等）时只提示、不阻断。
//
// 阻断项（清晰提示，可绕过）：
//   1) 暂存区出现过程文件（任务卡/状态页/验证记录/归档/计划稿/.control/诊断工具原包）——它们只留本地。
//   2) 当前分支是 task/<ID> 但 docs/work-items/tasks/<ID>.md 不存在。
//   3) docs/status.md 生成区已过期，且本次提交含运行代码/脚本路径（请运行 npm run docs:status）。
//   4) 状态页无法核对：npm 未能启动、docs:status 没有产出结果行（依赖缺失、tsx 不可用、脚本异常）。
//      流程检查必须给出明确判定，不能以「无法判定」放行。
//   5) 流程检查自身异常：fail-closed，本次提交按失败处理。
// 仅提示不阻断：分支不是 task/<ID>、状态页过期但本次只改文档、状态页其他文档问题、
//               本机没有过程文件（干净克隆）、本检出没有本地状态页。
//
// 绕过方式（任选其一）：
//   TRAINER_FLOW_CHECK=0 git commit ...      完全跳过本次检查
//   TRAINER_FLOW_CHECK=warn git commit ...   只提示不阻断
//   git commit --no-verify                   跳过全部本地钩子
//
// 自测（不改 Git 状态）：node scripts/git/check-process-flow.mjs --selftest
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PROCESS_DIRS = ['docs/work-items/', 'docs/verification/', 'docs/archive/', 'docs/superpowers/', '.control/', 'tools/diagnostics/']
const PROCESS_FILES = ['docs/status.md']
const PROCESS_FILE_RES = [/^docs\/[^/]*开发计划\.md$/]
const ENGINEERING_RE = /^(server|web|desktop|e2e|scripts|shared)\//
const ENGINEERING_FILES = new Set(['package.json', 'package-lock.json'])

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 })
}

export function isProcessPath(path) {
  return PROCESS_DIRS.some((prefix) => path.startsWith(prefix))
    || PROCESS_FILES.includes(path)
    || PROCESS_FILE_RES.some((re) => re.test(path))
}

export function isEngineeringPath(path) {
  return ENGINEERING_RE.test(path) || ENGINEERING_FILES.has(path)
}

// 纯函数：给定输入产出阻断项与提示项，便于自测。
export function evaluate(input) {
  const blocks = []
  const notes = []
  const stagedProcess = input.staged.filter(isProcessPath)
  if (stagedProcess.length > 0) {
    blocks.push('暂存区包含只留本机的过程文件（' + stagedProcess.length + ' 个），它们不得进入提交：\n    '
      + stagedProcess.slice(0, 8).join('\n    ') + (stagedProcess.length > 8 ? '\n    …' : ''))
  }
  if (!input.hasCardsDir) {
    notes.push('本机没有 docs/work-items/（干净克隆或过程文件未就绪），任务卡与状态页检查跳过。')
    return { blocks, notes }
  }
  const taskMatch = /^task\/(.+)$/.exec(input.branch ?? '')
  if (taskMatch) {
    const id = taskMatch[1]
    if (!input.cardExists) blocks.push('任务卡缺失：当前分支 task/' + id + ' 对应的 docs/work-items/tasks/' + id + '.md 不存在。')
    else notes.push('任务卡存在：docs/work-items/tasks/' + id + '.md')
  } else if (input.engineering.length > 0) {
    notes.push('当前分支 "' + (input.branch || '未知') + '" 不是 task/<ID>，无法校验任务卡；本次只提示不阻断。')
  }
  if (input.statusState === 'missing') {
    notes.push('docs/status.md 不存在，状态页检查跳过。')
  } else if (input.statusState === 'stale') {
    const stale = '状态页已过期：docs/status.md 生成区与任务卡/统一状态不一致，请先运行 npm run docs:status 并审查差异。'
    if (input.engineering.length > 0) blocks.push(stale)
    else notes.push(stale + '（本次提交不含运行代码/脚本路径，降级为提示）')
  } else if (input.statusState === 'other') {
    notes.push('docs:status --check 已启动，但报告了与状态页过期无关的文档问题（仅提示，不阻断）：' + (input.statusDetail || '详见 npm run docs:status -- --check 输出'))
  } else if (input.statusState === 'unknown') {
    blocks.push('无法核对状态页，不能判定为通过：' + (input.statusDetail || '原因未知') + '。本次提交已阻断：请修复依赖/工具链后重试，或按文件头说明显式绕过。')
  } else {
    notes.push('状态页为最新（docs:status --check 通过）。')
  }
  return { blocks, notes }
}

// npm 调用与仓库既有脚本一致（scripts/verify-fast.mjs、scripts/journey-parallel.mjs）：
// Windows 下必须带 shell，否则 Node 直接抛 spawnSync EINVAL，npm 根本没启动，状态页判定会恒为「其他问题」。
// 参数是固定字面量、无外部输入，DEP0190 在这里是误报；钩子输出需要保持可读。
process.noDeprecation = true

// 区分「npm 根本没启动」与「npm 启动了但报告问题」：
// 1) 没有退出码 = spawn 阶段就失败（EINVAL/ENOENT/超时被杀）；
// 2) 有退出码但 PATH 里根本解析不到 npm = shell 起来了、命令没找到。cmd 的提示是本地化文案，
//    中文环境下还会被按 UTF-8 解码成乱码，所以不能靠文案判断，改用 PATH 解析结果。
function commandResolvable(command) {
  try {
    if (process.platform === 'win32') execFileSync('where', [command], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, encoding: 'utf8' })
    else execFileSync('sh', ['-c', 'command -v ' + command], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, encoding: 'utf8' })
    return true
  } catch { return false }
}

function isLaunchFailure(error, command) {
  if (typeof error.status !== 'number') return true
  return !commandResolvable(command)
}

function runDocsStatusCheck(top) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  try {
    const stdout = execFileSync(npmCmd, ['run', 'docs:status', '--', '--check'], {
      cwd: top, encoding: 'utf8', windowsHide: true, timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32'
    })
    return { launched: true, failed: false, output: String(stdout), error: null }
  } catch (error) {
    const output = String(error.stdout ?? '') + String(error.stderr ?? '')
    return { launched: !isLaunchFailure(error, npmCmd), failed: true, output, error }
  }
}

// docs:status 跑成时一定会打印自己的结果行；没有这一行说明这条命令本身没跑成
// （工具链缺失，例如 tsx 不在 PATH；或脚本不存在），不能当成「与状态页过期无关的文档问题」。
const STATUS_SUMMARY_RE = /^INFO status: \d+ errors, \d+ warnings/m

// 把失败输出压成一段可读摘要，让阻断信息带上真实原因（例如 tsx 不在 PATH），而不是只写「无法判定」。
// Windows 下 cmd 的本地化报错可能是 GBK，被按 UTF-8 解码后会出现替换字符；摘要先剔掉这类行，避免阻断信息变成乱码。
function errorExcerpt(output, max = 360) {
  const all = String(output ?? '').replace(/\r/g, '').split('\n').map(line => line.trim()).filter(Boolean)
  const readable = all.filter(line => !line.includes('\uFFFD'))
  const lines = readable.length ? readable : all
  const signal = lines.filter(line => /error|not recognized|not found|cannot|failed|ERR_|异常|错误/i.test(line))
  const picked = (signal.length ? signal : lines).slice(-4).join(' | ')
  return picked.length > max ? picked.slice(0, max) + '…' : picked
}

// 纯函数：把一次 docs:status --check 的运行结果分类，便于自测。
export function classifyStatusRun(run) {
  if (!run.launched) {
    const error = run.error
    const reason = [error && error.code, error && error.syscall, error && error.signal].filter(Boolean).join(' ')
    const excerpt = errorExcerpt(run.output)
    return { state: 'unknown', detail: 'npm run docs:status -- --check 未能启动（' + (reason || String((error && error.message) ?? '')) + '）' + (excerpt ? '；输出：' + excerpt : '') }
  }
  // 过期优先：只要工具报出生成区已过期就按过期处理，退出码异常也不例外。
  if (run.output.includes('生成区已过期')) return { state: 'stale', detail: '' }
  if (!STATUS_SUMMARY_RE.test(run.output)) {
    const status = run.error && typeof run.error.status === 'number' ? run.error.status : 0
    const excerpt = errorExcerpt(run.output)
    return { state: 'unknown', detail: 'npm run docs:status -- --check 没有产出结果行（退出码 ' + status + '）' + (excerpt ? '；输出：' + excerpt : '') }
  }
  if (!run.failed) return { state: 'fresh', detail: '' }
  const lines = run.output.split('\n').filter((line) => line.startsWith('ERROR')).slice(0, 5)
  return { state: 'other', detail: lines.length ? '\n    ' + lines.join('\n    ') : '' }
}

function tsxBinName() {
  return process.platform === 'win32' ? 'tsx.cmd' : 'tsx'
}

// 状态页判定失败时补一条本检出的依赖事实，帮助定位「为什么没有结果行」。
function withToolchainHint(result, top) {
  if (result.state !== 'unknown') return result
  if (existsSync(join(top, 'node_modules', '.bin', tsxBinName()))) return result
  return { ...result, detail: result.detail + '；本检出 node_modules/.bin 缺少 tsx（依赖未安装或不完整）' }
}

function statusState(top) {
  if (!existsSync(join(top, 'docs', 'status.md'))) return { state: 'missing', detail: '' }
  return withToolchainHint(classifyStatusRun(runDocsStatusCheck(top)), top)
}

function main() {
  if (process.argv.includes('--selftest')) {
    const cases = [
      { name: '过程文件入暂存区 → 阻断', input: { staged: ['docs/status.md'], branch: 'main', hasCardsDir: true, cardExists: true, statusState: 'fresh', engineering: [] }, expectBlock: true },
      { name: 'task 分支缺任务卡 → 阻断', input: { staged: ['server/src/api.ts'], branch: 'task/ZZZ-01', hasCardsDir: true, cardExists: false, statusState: 'fresh', engineering: ['server/src/api.ts'] }, expectBlock: true },
      { name: 'task 分支有任务卡 + 状态页最新 → 通过', input: { staged: ['server/src/api.ts'], branch: 'task/ZZZ-01', hasCardsDir: true, cardExists: true, statusState: 'fresh', engineering: ['server/src/api.ts'] }, expectBlock: false },
      { name: '状态页过期 + 改运行代码 → 阻断', input: { staged: ['web/src/App.vue'], branch: 'main', hasCardsDir: true, cardExists: true, statusState: 'stale', engineering: ['web/src/App.vue'] }, expectBlock: true },
      { name: '状态页过期 + 只改文档 → 提示不阻断', input: { staged: ['docs/specs/formulas.md'], branch: 'main', hasCardsDir: true, cardExists: true, statusState: 'stale', engineering: [] }, expectBlock: false },
      { name: '无本地过程文件 → 跳过不阻断', input: { staged: ['server/src/api.ts'], branch: 'task/ZZZ-01', hasCardsDir: false, cardExists: false, statusState: 'missing', engineering: ['server/src/api.ts'] }, expectBlock: false },
      { name: '非 task 分支改代码 → 提示不阻断', input: { staged: ['scripts/x.mjs'], branch: 'main', hasCardsDir: true, cardExists: true, statusState: 'fresh', engineering: ['scripts/x.mjs'] }, expectBlock: false },
      { name: '状态页无法判定（npm 未启动）→ 阻断', input: { staged: ['server/src/api.ts'], branch: 'main', hasCardsDir: true, cardExists: true, statusState: 'unknown', statusDetail: 'EINVAL spawnSync npm.cmd', engineering: ['server/src/api.ts'] }, expectBlock: true },
      { name: '状态页无法判定 + 只改文档 → 阻断（不得降级为提示）', input: { staged: ['docs/specs/formulas.md'], branch: 'main', hasCardsDir: true, cardExists: true, statusState: 'unknown', statusDetail: 'tsx 不可用', engineering: [] }, expectBlock: true },
      { name: 'npm 已启动但报告其他文档问题 → 提示不阻断', input: { staged: ['server/src/api.ts'], branch: 'main', hasCardsDir: true, cardExists: true, statusState: 'other', statusDetail: 'ERROR docs/status.md: state-drift', engineering: ['server/src/api.ts'] }, expectBlock: false }
    ]
    let failed = 0
    for (const item of cases) {
      const result = evaluate(item.input)
      const blocked = result.blocks.length > 0
      const ok = blocked === item.expectBlock
      if (!ok) failed += 1
      console.log((ok ? '[ok] ' : '[FAIL] ') + item.name + '（阻断 ' + result.blocks.length + ' 条，提示 ' + result.notes.length + ' 条）')
    }
    // 分类防线：区分「命令没跑成」与「跑成了但报其他文档问题」，避免工具链缺失时把过期状态页当文档问题放行。
    const classifyCases = [
      { name: 'npm 未启动 → unknown', run: { launched: false, failed: true, output: '', error: { code: 'EINVAL', syscall: 'spawnSync npm.cmd' } }, expect: 'unknown' },
      { name: '工具链缺失（npm 启动但无结果行）→ unknown', run: { launched: true, failed: true, output: "npm error\n'tsx' is not recognized as an internal or external command", error: { status: 1 } }, expect: 'unknown' },
      { name: '跑成且报生成区已过期 → stale', run: { launched: true, failed: true, output: 'ERROR docs/status.md: 生成区已过期；运行 npm run docs:status 后审查差异。\nINFO status: 1 errors, 0 warnings；不更改任务/验收状态。', error: { status: 1 } }, expect: 'stale' },
      { name: '跑成且报其他文档问题 → other', run: { launched: true, failed: true, output: 'ERROR docs/status.md: state-drift：任务卡与统一状态不一致\nINFO status: 1 errors, 0 warnings；不更改任务/验收状态。', error: { status: 1 } }, expect: 'other' },
      { name: '跑成且通过 → fresh', run: { launched: true, failed: false, output: 'INFO status: 0 errors, 0 warnings；不更改任务/验收状态。', error: null }, expect: 'fresh' }
    ]
    for (const item of classifyCases) {
      const result = classifyStatusRun(item.run)
      const ok = result.state === item.expect
      if (!ok) failed += 1
      console.log((ok ? '[ok] ' : '[FAIL] ') + '分类：' + item.name + '（得到 ' + result.state + '）')
    }
    // 回归防线：状态页判定必须是明确结果。npm 能启动但 tsx 缺失时旧逻辑会误报「可启动」，
    // 这里改为要求分类结果不是 unknown（fresh/other/stale 都算明确）。
    const probe = withToolchainHint(classifyStatusRun(runDocsStatusCheck(process.cwd())), process.cwd())
    const probeOk = probe.state !== 'unknown'
    if (!probeOk) failed += 1
    console.log((probeOk ? '[ok] ' : '[FAIL] ') + 'npm run docs:status -- --check 能给出明确判定（得到 ' + probe.state + (probe.detail ? '：' + probe.detail : '') + '）')
    console.log(failed === 0 ? '自测通过：合法提交不被卡住，违规提交被阻断。' : '自测失败。')
    return failed === 0 ? 0 : 1
  }

  const mode = (process.env.TRAINER_FLOW_CHECK ?? '').trim().toLowerCase()
  if (['0', 'off', 'false', 'skip', 'no'].includes(mode)) {
    console.log('[flow-check] 已按 TRAINER_FLOW_CHECK=' + mode + ' 跳过本次提交流程检查。')
    return 0
  }
  const warnOnly = mode === 'warn'

  let top
  try { top = resolve(git(['rev-parse', '--show-toplevel'], process.cwd()).trim()) } catch {
    console.log('[flow-check] 不在 Git 工作树内，跳过。')
    return 0
  }

  const staged = git(['diff', '--cached', '--name-only', '-z'], top).split('\0').filter(Boolean)
  if (staged.length === 0) {
    console.log('[flow-check] 暂存区为空，跳过。')
    return 0
  }

  let branch = ''
  try { branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], top).trim() } catch { branch = '' }
  const cardsDir = join(top, 'docs', 'work-items')
  const hasCardsDir = existsSync(cardsDir)
  const taskMatch = /^task\/(.+)$/.exec(branch)
  const cardExists = taskMatch ? existsSync(join(cardsDir, 'tasks', taskMatch[1] + '.md')) : true
  const engineering = staged.filter(isEngineeringPath)
  const status = hasCardsDir ? statusState(top) : { state: 'missing', detail: '' }

  const { blocks, notes } = evaluate({
    staged, branch, hasCardsDir, cardExists, statusState: status.state, statusDetail: status.detail, engineering
  })

  for (const note of notes) console.log('[flow-check] ' + note)
  if (blocks.length === 0) {
    console.log('[flow-check] 提交流程检查通过。')
    return 0
  }
  console.error('\n[flow-check] 提交流程检查未通过：')
  for (const block of blocks) console.error('  [阻断] ' + block)
  console.error('\n处理：按上面每条提示修正后重新提交。')
  if (warnOnly) {
    console.error('已按 TRAINER_FLOW_CHECK=warn 降级为提示，本次提交继续。')
    return 0
  }
  console.error('绕过：TRAINER_FLOW_CHECK=0 git commit ...（完全跳过）或 git commit --no-verify（跳过全部本地钩子）。')
  console.error('说明见 scripts/git/check-process-flow.mjs 文件头注释。')
  return 1
}

const invokedDirectly = process.argv[1]
  && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
if (invokedDirectly) {
  let code = 0
  try {
    code = main()
  } catch (error) {
    // 流程检查自身异常同样必须给出明确判定：fail-closed，不再静默放行。
    console.error('[flow-check] 检查过程出现异常，无法给出明确判定，本次提交按失败处理：' + String(error && error.message ? error.message : error))
    console.error('修复检查脚本或环境后重试；确需跳过见文件头绕过说明。')
    code = 1
  }
  process.exit(code)
}
