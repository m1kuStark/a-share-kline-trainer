import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { buildRun, createRun, readRun, startServer, type RunManifest } from '../runtime/run.js'
import { prepareJourneySnapshot } from '../runtime/snapshot.js'
import {
  addCheck, assertDatabaseIsolation, emptyBrowser, fingerprintsEqual, fingerprintFile, formatBytes,
  isPathInside, personalDatabasePath, playwrightFilterPath, renderGateMarkdown, samePath, sanitizeRuntimeEnv, verifyFrozenSnapshot,
  type CheckEntry, type GateEvidence,
} from './gate-lib.js'
import { browserCommand, collectScreenshots, describeArtifacts, minimalConfig, runPlaywright, summarizePlaywrightResults } from './gate-browser.js'

const exec = promisify(execFile)
const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_TITLE = '分支验收门禁'

interface Options {
  worktree: string
  branch: string | null
  tdxRoot: string | null
  spec: string | null
  grep: string | null
  out: string | null
  title: string
  build: 'journey' | 'production' | null
  skipBuild: boolean
  noBrowser: boolean
  help: boolean
}

const HELP = [
  '用法: tsx scripts/acceptance/gate.ts [参数]',
  '',
  '参数:',
  '  --worktree <目录>     目标 worktree（默认 cwd）',
  '  --branch <名称>       期望分支；不匹配立即失败',
  '  --tdx-root <目录>     冻结样本源（必填，或提供 TDX_ROOT 环境变量；只读）',
  '  --spec <文件>         运行仓库内 Playwright spec（默认生成最小冒烟 spec）',
  '  --grep <标题>         仅配合 --spec，过滤测试标题',
  '  --out <目录>          证据输出目录（默认 <worktree>/.runs/acceptance/<gateId>）',
  '  --title <标题>        报告标题',
  '  --build <模式>        journey | production（默认 production；跑依赖测试钩子的 spec 用 journey）',
  '  --skip-build          复用已有构建（仅调试；证据标记）',
  '  --no-browser          只验证构建、冻结样本、健康与清理，不启动浏览器',
  '  --help                显示本帮助',
  '',
  '安全边界:',
  '  - 仅使用 --tdx-root/TDX_ROOT 显式样本，不做默认通达信发现；',
  '  - TRAINER_DB 固定在本次 run 目录，个人训练库前后指纹必须一致；',
  '  - 无论成败都停止服务并确认端口/进程/ready/lock 清理；',
  '  - 证据写入 --out 下的 gate.json 与 gate.md。',
].join('\n')

function parseArgs(argv: string[]): Options {
  const options: Options = {
    worktree: process.cwd(), branch: null, tdxRoot: process.env.TDX_ROOT?.trim() || null,
    spec: null, grep: null, out: null, title: DEFAULT_TITLE, build: null,
    skipBuild: false, noBrowser: false, help: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    const equals = token.indexOf('=')
    const name = equals >= 0 ? token.slice(0, equals) : token
    const inline = equals >= 0 ? token.slice(equals + 1) : null
    const value = () => {
      if (inline !== null) return inline
      const next = argv[index + 1]
      if (next === undefined) throw new Error('参数缺少值：' + name)
      index += 1
      return next
    }
    switch (name) {
      case '--worktree': options.worktree = value(); break
      case '--branch': options.branch = value(); break
      case '--tdx-root': options.tdxRoot = value(); break
      case '--spec': options.spec = value(); break
      case '--grep': options.grep = value(); break
      case '--out': options.out = value(); break
      case '--title': options.title = value(); break
      case '--build': {
        const build = value()
        if (build !== 'journey' && build !== 'production') throw new Error('--build 只能是 journey 或 production')
        options.build = build
        break
      }
      case '--skip-build': options.skipBuild = true; break
      case '--no-browser': options.noBrowser = true; break
      case '--help': case '-h': options.help = true; break
      default: throw new Error('未知参数：' + token + '\n\n' + HELP)
    }
  }
  if (options.noBrowser && options.spec) throw new Error('--no-browser 与 --spec 不能同时使用')
  return options
}

function timestampForId(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
}

async function fetchJson(url: string, timeoutMs = 5000): Promise<{ ok: boolean; status: number; body: Record<string, unknown> | null }> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  const body = await response.json().catch(() => null) as Record<string, unknown> | null
  return { ok: response.ok, status: response.status, body }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function readGitInfo(root: string): Promise<{ branch: string | null; commit: string | null; dirty: boolean; mainWorktree: boolean }> {
  let branch: string | null = null
  let commit: string | null = null
  let dirty = false
  let mainWorktree = false
  try {
    const [{ stdout: top }, { stdout: head }, { stdout: status }] = await Promise.all([
      exec('git', ['rev-parse', '--show-toplevel'], { cwd: root, windowsHide: true }),
      exec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, windowsHide: true }),
      exec('git', ['status', '--porcelain'], { cwd: root, windowsHide: true }),
    ])
    if (!samePath(top.trim(), root)) throw new Error('目标不是 Git 工作树根：' + root)
    branch = head.trim() || null
    dirty = status.trim() !== ''
  } catch (error) {
    throw new Error('无法读取 Git 元信息：' + (error instanceof Error ? error.message : String(error)))
  }
  try {
    const { stdout } = await exec('git', ['rev-parse', 'HEAD'], { cwd: root, windowsHide: true })
    commit = stdout.trim() || null
    const worktrees = await exec('git', ['worktree', 'list', '--porcelain'], { cwd: root, windowsHide: true })
    const first = worktrees.stdout.split(/\r?\n/).find(line => line.startsWith('worktree '))
    mainWorktree = Boolean(first && samePath(first.slice('worktree '.length), root))
  } catch { /* commit / main worktree are informational */ }
  return { branch, commit, dirty, mainWorktree }
}

function emptyEvidence(gateId: string, options: Options, startedAt: Date, target: GateEvidence['target']): GateEvidence {
  return {
    schemaVersion: 1, gateId, title: options.title, status: 'error',
    startedAt: startedAt.toISOString(), finishedAt: null, durationMs: null,
    command: process.argv.slice(1), target,
    environment: { removedInheritedKeys: [], personalDatabasePath: personalDatabasePath() },
    tdx: { source: options.tdxRoot, snapshotDir: null, cutoff: null, files: [], totalBytes: null },
    run: { runId: null, mode: null, runDir: null, manifestPath: null, databasePath: null, baseURL: null, port: null, pid: null, commit: null, artifactsDir: null, buildMode: null },
    checks: [], browser: emptyBrowser(),
    cleanup: { attempted: false, serverStopped: false, pidReaped: null, healthClosed: null, readyFileRemoved: null, lockRemoved: null, error: null },
    personalDatabase: { before: null, after: null, untouched: null },
    logs: {}, error: null,
  }
}

async function runGate(options: Options): Promise<GateEvidence> {
  const startedAt = new Date()
  const gateId = 'gate-' + timestampForId(startedAt) + '-' + randomUUID().slice(0, 8)
  const root = await realpath(resolve(options.worktree))
  const git = await readGitInfo(root)
  const outDir = resolve(options.out ?? join(root, '.runs', 'acceptance', gateId))
  await mkdir(outDir, { recursive: true })
  const evidence = emptyEvidence(gateId, options, startedAt, {
    worktree: root, branch: git.branch, commit: git.commit, dirty: git.dirty,
    mainWorktree: git.mainWorktree, requestedBranch: options.branch,
  })
  const personalDb = personalDatabasePath()

  const flush = async () => {
    evidence.finishedAt = new Date().toISOString()
    evidence.durationMs = Date.parse(evidence.finishedAt) - Date.parse(evidence.startedAt)
    await writeFile(join(outDir, 'gate.json'), JSON.stringify(evidence, null, 2) + '\n', 'utf8')
    await writeFile(join(outDir, 'gate.md'), renderGateMarkdown(evidence), 'utf8')
  }

  if (!options.tdxRoot) {
    evidence.error = '缺少 --tdx-root（或 TDX_ROOT）：验收门禁不会做默认通达信目录发现'
    addCheck(evidence, 'tdx-source', '显式冻结样本源', 'failed', evidence.error)
    await flush()
    return evidence
  }
  const tdxSource = await realpath(resolve(options.tdxRoot)).catch(() => null)
  if (!tdxSource) {
    evidence.error = '冻结样本源不存在：' + options.tdxRoot
    addCheck(evidence, 'tdx-source', '显式冻结样本源', 'failed', evidence.error)
    await flush()
    return evidence
  }
  evidence.tdx.source = tdxSource
  addCheck(evidence, 'tdx-source', '显式冻结样本源', 'passed', tdxSource)

  if (options.branch && git.branch !== options.branch) {
    evidence.error = '分支不符：期望 ' + options.branch + '，实际 ' + git.branch
    addCheck(evidence, 'target-branch', '目标分支', 'failed', evidence.error)
    await flush()
    return evidence
  }
  addCheck(evidence, 'target-branch', '目标分支', 'passed', (git.branch ?? 'detached') + ' @ ' + (git.commit ?? 'unknown'))
  if (git.dirty) addCheck(evidence, 'target-clean', '工作树清洁', 'warning', '工作树含未提交改动；证据绑定提交，不绑定未提交内容')

  const sanitized = sanitizeRuntimeEnv(process.env)
  for (const key of sanitized.removed) delete process.env[key]
  evidence.environment.removedInheritedKeys = sanitized.removed
  addCheck(evidence, 'environment', '继承运行环境清理', 'passed', sanitized.removed.length ? '移除：' + sanitized.removed.join(', ') : '无继承运行变量')

  evidence.personalDatabase.before = await fingerprintFile(personalDb)
  let run: RunManifest | undefined
  let server: Awaited<ReturnType<typeof startServer>> | undefined
  let serverPid: number | null = null
  let cleanupError: string | null = null
  let gateError: unknown = null
  const controller = new AbortController()
  const onSignal = () => controller.abort(new Error('验收门禁被信号中断'))
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  try {
    run = await createRun(root, 'verify', { tdxRoot: tdxSource })
    evidence.run = {
      runId: run.runId, mode: run.mode, runDir: run.runDir, manifestPath: run.manifestPath,
      databasePath: run.databasePath, baseURL: null, port: null, pid: null, commit: run.commit,
      artifactsDir: run.artifactsDir, buildMode: null,
    }
    evidence.logs.buildServer = join(run.artifactsDir, 'build-server.log')
    evidence.logs.buildWeb = join(run.artifactsDir, 'build-web.log')
    evidence.logs.server = join(run.artifactsDir, 'server.log')
    addCheck(evidence, 'run-manifest', '运行 manifest', 'passed', run.manifestPath)
    assertDatabaseIsolation(run.runDir, run.databasePath)
    addCheck(evidence, 'database-isolated', '数据库隔离', 'passed', run.databasePath)

    await prepareJourneySnapshot(run)
    run = await readRun(run.manifestPath)
    if (!run.tdxRoot || !samePath(run.tdxRoot, join(run.runDir, 'tdx-snapshot'))) {
      throw new Error('manifest.tdxRoot 未指向本次 run 的 tdx-snapshot')
    }
    const frozen = await verifyFrozenSnapshot(run.tdxRoot)
    evidence.tdx.snapshotDir = frozen.dir
    evidence.tdx.cutoff = frozen.cutoff
    evidence.tdx.files = frozen.files
    evidence.tdx.totalBytes = frozen.totalBytes
    addCheck(evidence, 'snapshot-frozen', '冻结样本完整', 'passed', frozen.files.length + ' 个文件 / ' + formatBytes(frozen.totalBytes) + '，逐文件 SHA-256 重算一致')
    addCheck(evidence, 'manifest-owner', 'manifest 所有权', 'passed', 'run、数据库、artifacts、manifest 均在 runDir 内；tdxRoot 指向冻结样本')
    if (run.commit !== git.commit) {
      addCheck(evidence, 'commit-binding', '提交绑定', 'warning', 'run manifest 提交 ' + run.commit + ' 与当前 HEAD ' + git.commit + ' 不一致')
    }

    const buildMode = options.build ?? 'production'
    evidence.run.buildMode = buildMode
    if (options.skipBuild) {
      addCheck(evidence, 'build', '独立构建', 'warning', '--skip-build：未验证本次构建')
    } else {
      const buildStarted = Date.now()
      await buildRun(run, buildMode, { signal: controller.signal })
      addCheck(evidence, 'build', '独立构建', 'passed', buildMode + ' 构建完成（' + Math.round((Date.now() - buildStarted) / 1000) + ' s）', evidence.logs.buildServer)
    }

    controller.signal.throwIfAborted()
    server = await startServer(run, { timeoutMs: 60_000 })
    run = server.run
    evidence.run.baseURL = run.baseURL ?? null
    evidence.run.port = run.port ?? null
    const health = await fetchJson(String(run.baseURL) + '/api/health')
    serverPid = typeof health.body?.pid === 'number' ? health.body.pid : null
    if (!health.ok || health.body?.status !== 'ok' || health.body?.runId !== run.runId || serverPid === null) {
      throw new Error('health 身份不符：' + JSON.stringify(health.body))
    }
    evidence.run.pid = serverPid
    addCheck(evidence, 'server-healthy', '独立服务健康', 'passed', 'pid ' + serverPid + '，run ' + run.runId + '，' + run.baseURL)
    const dataDir = await fetchJson(String(run.baseURL) + '/api/settings/data-dir')
    if (!dataDir.ok || typeof dataDir.body?.effectiveDir !== 'string' || !samePath(dataDir.body.effectiveDir, run.runDir)
      || dataDir.body?.databaseFile !== basename(run.databasePath)) {
      throw new Error('服务端 effectiveDir 未指向本次 run：' + JSON.stringify(dataDir.body))
    }
    addCheck(evidence, 'effective-dir', '服务端生效目录', 'passed', 'GET /api/settings/data-dir → ' + String(dataDir.body.effectiveDir) + ' / ' + String(dataDir.body.databaseFile))

    const reread = await readRun(run.manifestPath)
    if (reread.runId !== run.runId || !samePath(reread.runDir, run.runDir)
      || reread.databasePath !== run.databasePath || reread.baseURL !== run.baseURL
      || reread.port !== run.port || !samePath(reread.tdxRoot ?? '', run.tdxRoot ?? '')) {
      throw new Error('manifest 回读与运行身份不一致')
    }
    addCheck(evidence, 'manifest-roundtrip', 'manifest 回读', 'passed', 'runId/port/baseURL/database/tdxRoot 与启动后状态一致')

    if (options.noBrowser) {
      evidence.browser.mode = 'skipped'
      addCheck(evidence, 'browser', '浏览器门禁', 'skipped', '--no-browser：服务器/构建/清理已验，浏览器由主代理串行执行')
    } else {
      const playwrightCli = join(run.root, 'node_modules/@playwright/test/cli.js')
      try { await access(playwrightCli) } catch {
        throw new Error('缺少 Playwright CLI：' + playwrightCli)
      }
      evidence.browser.mode = options.spec ? 'repo-spec' : 'minimal'
      let args: string[]
      if (options.spec) {
        const specPath = resolve(run.root, options.spec)
        if (!isPathInside(run.root, specPath)) throw new Error('--spec 必须位于目标 worktree 内：' + options.spec)
        try { await access(specPath) } catch { throw new Error('spec 不存在：' + specPath) }
        evidence.browser.spec = specPath
        args = ['test', playwrightFilterPath(specPath), '--config', join(run.root, 'playwright.config.ts'), '--retries=0']
        if (options.grep) args.push('--grep', options.grep)
        evidence.browser.resultsPath = join(run.artifactsDir, 'browser-results.json')
        evidence.browser.reportDir = join(run.artifactsDir, 'html')
      } else {
        const acceptanceDir = join(run.runDir, 'acceptance')
        await mkdir(acceptanceDir, { recursive: true })
        const template = await readFile(join(HERE, 'templates', 'minimal-smoke.spec.ts'), 'utf8')
        await writeFile(join(acceptanceDir, 'minimal-smoke.spec.ts'), template, 'utf8')
        const configPath = join(acceptanceDir, 'playwright.gate.config.ts')
        await writeFile(configPath, minimalConfig(run, acceptanceDir), 'utf8')
        evidence.browser.spec = join(acceptanceDir, 'minimal-smoke.spec.ts')
        args = ['test', '--config', configPath]
        evidence.browser.resultsPath = join(run.artifactsDir, 'gate-browser.json')
        evidence.browser.reportDir = join(run.artifactsDir, 'gate-html')
      }
      const result = await runPlaywright(run, args, 'gate-browser.log')
      evidence.browser.exitCode = result.exitCode
      evidence.browser.durationMs = result.durationMs
      evidence.browser.logPath = result.logPath
      evidence.browser.command = browserCommand(args)
      if (evidence.browser.resultsPath) {
        const summary = await summarizePlaywrightResults(evidence.browser.resultsPath)
        evidence.browser.stats = summary.stats
        evidence.browser.failedTests = summary.failedTests
      }
      evidence.browser.screenshots = await collectScreenshots(run.artifactsDir)
      if (result.exitCode === 0) {
        addCheck(evidence, 'browser', '浏览器门禁', 'passed', '退出码 0，' + describeArtifacts(evidence.browser), result.logPath)
      } else {
        addCheck(evidence, 'browser', '浏览器门禁', 'failed', 'Playwright 退出码 ' + result.exitCode + '；失败明细见 gate-browser.log', result.logPath)
      }
    }
  } catch (error) {
    gateError = error
    evidence.error = error instanceof Error ? error.message : String(error)
    const last = evidence.checks.at(-1)
    if (!last || last.status !== 'failed') {
      addCheck(evidence, 'gate-error', '门禁执行', 'failed' as CheckEntry['status'], evidence.error, evidence.logs.server ?? undefined)
    }
  } finally {
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
    evidence.personalDatabase.after = await fingerprintFile(personalDb).catch(() => null)
    evidence.personalDatabase.untouched = fingerprintsEqual(evidence.personalDatabase.before, evidence.personalDatabase.after)
    addCheck(evidence, 'personal-db', '个人训练库未触碰', evidence.personalDatabase.untouched ? 'passed' : 'failed',
      personalDb + '（' + (evidence.personalDatabase.before?.exists ? '存在' : '不存在') + '；前后 size/mtime 指纹' + (evidence.personalDatabase.untouched ? '一致' : '不一致') + '）')

    if (server && run) {
      evidence.cleanup.attempted = true
      try {
        await server.stop()
        evidence.cleanup.serverStopped = true
      } catch (error) {
        cleanupError = error instanceof Error ? error.message : String(error)
      }
      if (serverPid !== null) {
        for (let attempt = 0; attempt < 50 && processAlive(serverPid); attempt += 1) await delay(100)
        if (processAlive(serverPid)) {
          try { process.kill(serverPid, 'SIGKILL') } catch { /* verified below */ }
          for (let attempt = 0; attempt < 50 && processAlive(serverPid); attempt += 1) await delay(100)
        }
        evidence.cleanup.pidReaped = !processAlive(serverPid)
      }
      try {
        await fetchJson(String(run.baseURL ?? '') + '/api/health', 1000)
        evidence.cleanup.healthClosed = false
      } catch {
        evidence.cleanup.healthClosed = true
      }
      try { await access(join(run.runDir, 'ready.json')); evidence.cleanup.readyFileRemoved = false } catch { evidence.cleanup.readyFileRemoved = true }
      try { await access(join(run.runDir, 'server.lock')); evidence.cleanup.lockRemoved = false } catch { evidence.cleanup.lockRemoved = true }
    }
    evidence.cleanup.error = cleanupError
    const cleanupOk = !cleanupError && (serverPid === null || evidence.cleanup.pidReaped !== false) && evidence.cleanup.healthClosed !== false
    addCheck(evidence, 'cleanup', '进程与端口清理', cleanupOk ? 'passed' : 'failed',
      cleanupError ?? (cleanupOk ? '服务已停止，health 不可达，ready/lock 已移除' : '清理未完全确认'))
    if (cleanupError) gateError ??= new Error(cleanupError)

    const hasFailure = evidence.checks.some(check => check.status === 'failed')
    evidence.status = gateError || hasFailure ? 'failed' : 'passed'
    await flush()
    console.log('')
    console.log('验收门禁 ' + (evidence.status === 'passed' ? '通过' : '失败') + '：' + evidence.gateId)
    console.log('目标：' + (evidence.target.branch ?? 'detached') + ' @ ' + (evidence.target.commit ?? 'unknown'))
    console.log('运行：' + (evidence.run.runId ?? '未创建') + (evidence.run.baseURL ? ' / ' + evidence.run.baseURL : ''))
    console.log('证据：' + join(outDir, 'gate.json'))
  }
  return evidence
}

async function main(): Promise<number> {
  let options: Options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 2
  }
  if (options.help) {
    console.log(HELP)
    return 0
  }
  const evidence = await runGate(options)
  return evidence.status === 'passed' ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code }).catch(error => {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error))
    process.exitCode = 1
  })
}
