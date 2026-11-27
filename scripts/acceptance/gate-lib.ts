import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { SNAPSHOT_FILES } from '../runtime/snapshot.js'

export const FROZEN_CUTOFF = '2026-09-16'

/** Variables that would otherwise leak a developer's personal runtime into the gate. */
export const INHERITED_RUNTIME_KEYS = [
  'TRAINER_RUN_MANIFEST', 'TRAINER_RUN_ID', 'TRAINER_DB', 'TRAINER_STATIC_DIR', 'TRAINER_READY_FILE',
  'TRAINER_BASE_URL', 'TRAINER_VERIFY_DIR', 'TRAINER_DATA_DIR', 'TRAINER_TDX_HOT_SWITCH', 'TRAINER_TDX_ROOT',
  'TRAINER_CONFIG_PATH', 'TRAINER_LAUNCHER_CONFIG', 'TDX_ROOT', 'TDX_HOT_SWITCH', 'LAUNCHER_CONFIG_PATH',
  'OPEN_BROWSER', 'HOST', 'PORT',
] as const

export interface Fingerprint { path: string; exists: boolean; size?: number; mtimeMs?: number }
export interface SnapshotFile { path: string; bytes: number; sha256: string }
export interface FrozenSnapshot { dir: string; cutoff: string; files: SnapshotFile[]; totalBytes: number }

export interface CheckEntry {
  id: string
  label: string
  status: 'passed' | 'failed' | 'skipped' | 'warning'
  detail: string
  log?: string
}

export interface BrowserEvidence {
  mode: 'minimal' | 'repo-spec' | 'skipped'
  spec: string | null
  command: string | null
  exitCode: number | null
  durationMs: number | null
  logPath: string | null
  resultsPath: string | null
  reportDir: string | null
  screenshots: string[]
  stats: Record<string, unknown> | null
  failedTests: string[]
  error: string | null
}

export interface GateEvidence {
  schemaVersion: 1
  gateId: string
  title: string
  status: 'passed' | 'failed' | 'error'
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  command: string[]
  target: {
    worktree: string
    branch: string | null
    commit: string | null
    dirty: boolean
    mainWorktree: boolean
    requestedBranch: string | null
  }
  environment: { removedInheritedKeys: string[]; personalDatabasePath: string }
  tdx: {
    source: string | null
    snapshotDir: string | null
    cutoff: string | null
    files: SnapshotFile[]
    totalBytes: number | null
  }
  run: {
    runId: string | null
    mode: string | null
    runDir: string | null
    manifestPath: string | null
    databasePath: string | null
    baseURL: string | null
    port: number | null
    pid: number | null
    commit: string | null
    artifactsDir: string | null
    buildMode: 'journey' | 'production' | null
  }
  checks: CheckEntry[]
  browser: BrowserEvidence
  cleanup: {
    attempted: boolean
    serverStopped: boolean
    pidReaped: boolean | null
    healthClosed: boolean | null
    readyFileRemoved: boolean | null
    lockRemoved: boolean | null
    error: string | null
  }
  personalDatabase: { before: Fingerprint | null; after: Fingerprint | null; untouched: boolean | null }
  logs: Record<string, string | null>
  error: string | null
}

export function canonicalPath(path: string): string {
  const resolved = resolve(path)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isPathInside(parent: string, child: string): boolean {
  const rel = relative(canonicalPath(parent), canonicalPath(child))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

export function samePath(a: string, b: string): boolean {
  return canonicalPath(a) === canonicalPath(b)
}

/** Playwright treats a test argument as a filter; Windows backslashes never match a test path. */
export function playwrightFilterPath(path: string): string {
  return path.replace(/\\/g, '/')
}

/** Remove inherited trainer/runtime variables from a copy of the environment. */
export function sanitizeRuntimeEnv(env: NodeJS.ProcessEnv): { cleaned: NodeJS.ProcessEnv; removed: string[] } {
  const cleaned: NodeJS.ProcessEnv = { ...env }
  const removed: string[] = []
  for (const key of INHERITED_RUNTIME_KEYS) {
    if (Object.prototype.hasOwnProperty.call(cleaned, key)) {
      removed.push(key)
      delete cleaned[key]
    }
  }
  return { cleaned, removed }
}

export function personalDatabaseRoot(): string {
  return join(homedir(), '.a-share-kline-trainer')
}

export function personalDatabasePath(): string {
  return join(personalDatabaseRoot(), 'trainer.sqlite')
}

export async function fingerprintFile(path: string): Promise<Fingerprint> {
  try {
    const info = await stat(path)
    return { path, exists: true, size: info.size, mtimeMs: info.mtimeMs }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { path, exists: false }
    throw error
  }
}

export function fingerprintsEqual(a: Fingerprint | null, b: Fingerprint | null): boolean {
  if (!a || !b) return false
  return a.exists === b.exists && a.size === b.size && a.mtimeMs === b.mtimeMs
}

/** The run database must live inside the owned run directory, never in the personal store. */
export function assertDatabaseIsolation(runDir: string, databasePath: string, personalRoot = personalDatabaseRoot()): void {
  if (samePath(databasePath, join(personalRoot, 'trainer.sqlite')) || isPathInside(personalRoot, databasePath)) {
    throw new Error('拒绝使用个人训练库：' + databasePath)
  }
  if (!isPathInside(runDir, databasePath)) {
    throw new Error('数据库 ' + databasePath + ' 不在本次 run 目录内')
  }
  if (!samePath(databasePath, join(runDir, 'trainer.sqlite'))) {
    throw new Error('run 数据库路径必须是 <runDir>/trainer.sqlite，实际：' + databasePath)
  }
}

/** Recompute every frozen sample hash instead of trusting snapshot.json. */
export async function verifyFrozenSnapshot(snapshotDir: string, expectedCutoff = FROZEN_CUTOFF): Promise<FrozenSnapshot> {
  const directory = await realpath(snapshotDir)
  const manifestPath = join(directory, 'snapshot.json')
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch (error) {
    throw new Error('冻结样本 snapshot.json 不可读：' + (error instanceof Error ? error.message : String(error)))
  }
  const snapshot = parsed as { schemaVersion?: unknown; kind?: unknown; cutoff?: unknown; files?: unknown }
  if (snapshot?.schemaVersion !== 1 || snapshot?.kind !== 'tdx-browser-sample') {
    throw new Error('冻结样本 schemaVersion/kind 不符')
  }
  if (typeof snapshot.cutoff !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.cutoff)) {
    throw new Error('冻结样本 cutoff 格式不符')
  }
  if (snapshot.cutoff !== expectedCutoff) {
    throw new Error('冻结样本 cutoff 应为 ' + expectedCutoff + '，实际 ' + snapshot.cutoff)
  }
  if (!Array.isArray(snapshot.files) || snapshot.files.length !== SNAPSHOT_FILES.length) {
    throw new Error('冻结样本文件清单数量不符：期望 ' + SNAPSHOT_FILES.length)
  }
  const files: SnapshotFile[] = []
  let totalBytes = 0
  for (const expected of SNAPSHOT_FILES) {
    const matches = snapshot.files.filter((entry): entry is SnapshotFile =>
      Boolean(entry) && typeof entry === 'object' && (entry as SnapshotFile).path === expected)
    if (matches.length !== 1) throw new Error('冻结样本条目缺失或重复：' + expected)
    const entry = matches[0]
    if (typeof entry.bytes !== 'number' || !Number.isInteger(entry.bytes) || entry.bytes < 0) {
      throw new Error('冻结样本字节数非法：' + expected)
    }
    if (typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
      throw new Error('冻结样本 sha256 非法：' + expected)
    }
    const filePath = resolve(directory, entry.path)
    if (!isPathInside(directory, filePath)) throw new Error('冻结样本路径越界：' + entry.path)
    const realFile = await realpath(filePath)
    if (!isPathInside(directory, realFile)) throw new Error('冻结样本经链接越界：' + entry.path)
    const info = await stat(filePath)
    if (info.size !== entry.bytes) {
      throw new Error('冻结样本大小不符：' + entry.path + ' 期望 ' + entry.bytes + '，实际 ' + info.size)
    }
    const bytes = await readFile(filePath)
    const digest = createHash('sha256').update(bytes).digest('hex')
    if (digest !== entry.sha256) throw new Error('冻结样本 SHA-256 不符：' + entry.path)
    files.push({ path: entry.path, bytes: entry.bytes, sha256: entry.sha256 })
    totalBytes += entry.bytes
  }
  for (const entry of snapshot.files as Array<{ path?: unknown }>) {
    if (typeof entry?.path !== 'string' || !SNAPSHOT_FILES.includes(entry.path)) {
      throw new Error('冻结样本含未登记文件：' + String(entry?.path))
    }
  }
  return { dir: directory, cutoff: snapshot.cutoff, files, totalBytes }
}

export function addCheck(evidence: GateEvidence, id: string, label: string, status: CheckEntry['status'], detail: string, log?: string): void {
  evidence.checks.push({ id, label, status, detail, ...(log ? { log } : {}) })
}

export function emptyBrowser(): BrowserEvidence {
  return {
    mode: 'skipped', spec: null, command: null, exitCode: null, durationMs: null, logPath: null,
    resultsPath: null, reportDir: null, screenshots: [], stats: null, failedTests: [], error: null,
  }
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB'
  if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return bytes + ' B'
}

function escapeCell(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll(/\r?\n/g, ' ')
}

export function renderGateMarkdown(evidence: GateEvidence): string {
  const statusText = evidence.status === 'passed' ? '通过' : evidence.status === 'failed' ? '失败' : '异常'
  const lines: string[] = []
  lines.push('# 验收门禁：' + evidence.title, '')
  lines.push('- 状态：**' + statusText + '**')
  lines.push('- Gate：' + evidence.gateId)
  lines.push('- 目标：' + (evidence.target.branch ?? 'detached') + ' @ ' + (evidence.target.commit ?? 'unknown'))
  lines.push('- worktree：' + evidence.target.worktree)
  lines.push('- 开始/结束：' + evidence.startedAt + ' → ' + (evidence.finishedAt ?? '未完成'))
  lines.push('- 耗时：' + (evidence.durationMs === null ? '未知' : Math.round(evidence.durationMs / 1000) + ' s'))
  lines.push('')
  lines.push('## 运行')
  lines.push('')
  lines.push('| 项 | 值 |')
  lines.push('|---|---|')
  lines.push('| run id | ' + (evidence.run.runId ?? '未创建') + ' |')
  lines.push('| URL | ' + (evidence.run.baseURL ?? '未启动') + ' |')
  lines.push('| 数据库 | ' + (evidence.run.databasePath ?? '未创建') + ' |')
  lines.push('| manifest | ' + (evidence.run.manifestPath ?? '未创建') + ' |')
  lines.push('| 构建 | ' + (evidence.run.buildMode ?? '未构建') + ' |')
  lines.push('| 冻结样本 | ' + (evidence.tdx.cutoff ?? '未验证') + '，' + evidence.tdx.files.length + ' 个文件，' + (evidence.tdx.totalBytes === null ? '大小未知' : formatBytes(evidence.tdx.totalBytes)) + ' |')
  lines.push('| 个人库 | ' + evidence.environment.personalDatabasePath + '（' + (evidence.personalDatabase.untouched === null ? '未核对' : evidence.personalDatabase.untouched ? '未触碰' : '异常') + '） |')
  lines.push('')
  lines.push('## 检查')
  lines.push('')
  lines.push('| 检查 | 结果 | 说明 |')
  lines.push('|---|---|---|')
  for (const check of evidence.checks) {
    lines.push('| ' + escapeCell(check.label) + ' | ' + check.status + ' | ' + escapeCell(check.detail) + (check.log ? '（[' + basename(check.log) + '](' + check.log + ')）' : '') + ' |')
  }
  lines.push('')
  lines.push('## 浏览器')
  lines.push('')
  if (evidence.browser.mode === 'skipped') {
    lines.push('- 已跳过：--no-browser（由主代理串行执行浏览器门禁）。')
  } else {
    lines.push('- 模式：' + evidence.browser.mode)
    lines.push('- spec：' + (evidence.browser.spec ?? '默认最小冒烟'))
    lines.push('- 命令：' + (evidence.browser.command ?? '未执行'))
    lines.push('- 退出码：' + (evidence.browser.exitCode ?? '未执行'))
    if (evidence.browser.durationMs !== null) lines.push('- 耗时：' + Math.round(evidence.browser.durationMs / 1000) + ' s')
    if (evidence.browser.stats) lines.push('- 统计：' + JSON.stringify(evidence.browser.stats))
    if (evidence.browser.failedTests.length) lines.push('- 失败用例：' + evidence.browser.failedTests.join('、'))
    if (evidence.browser.screenshots.length) lines.push('- 截图：' + evidence.browser.screenshots.map(path => '[' + basename(path) + '](' + path + ')').join('、'))
    if (evidence.browser.error) lines.push('- 错误：' + evidence.browser.error)
  }
  lines.push('')
  lines.push('## 清理')
  lines.push('')
  lines.push('| 项 | 结果 |')
  lines.push('|---|---|')
  lines.push('| 服务停止 | ' + (evidence.cleanup.serverStopped ? '是' : '否/未执行') + ' |')
  lines.push('| 进程回收 | ' + (evidence.cleanup.pidReaped === null ? '未核对' : evidence.cleanup.pidReaped ? '是' : '否') + ' |')
  lines.push('| health 已关闭 | ' + (evidence.cleanup.healthClosed === null ? '未核对' : evidence.cleanup.healthClosed ? '是' : '否') + ' |')
  lines.push('| ready/lock 移除 | ' + (evidence.cleanup.readyFileRemoved === null ? '未核对' : (evidence.cleanup.readyFileRemoved && evidence.cleanup.lockRemoved) ? '是' : '否') + ' |')
  if (evidence.cleanup.error) lines.push('')
  if (evidence.cleanup.error) lines.push('清理错误：' + evidence.cleanup.error)
  lines.push('')
  if (evidence.error) {
    const tick = String.fromCharCode(96)
    lines.push('## 异常', '', tick + evidence.error.replaceAll(tick, '\\' + tick) + tick, '')
  }
  lines.push('## 证据文件', '')
  lines.push('- 与 manifest 同目录的 gate.json / gate.md：' + join(dirname(evidence.run.manifestPath ?? evidence.target.worktree), 'gate.json'))
  if (evidence.logs.buildServer) lines.push('- 构建：' + evidence.logs.buildServer)
  if (evidence.logs.server) lines.push('- 服务：' + evidence.logs.server)
  if (evidence.browser.logPath) lines.push('- 浏览器：' + evidence.browser.logPath)
  lines.push('')
  return lines.join('\n')
}