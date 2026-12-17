import { afterEach, describe, expect, it, vi } from 'vitest'
import { randomBytes } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import { EventEmitter } from 'node:events'
import { access, copyFile, link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import launcherModule from '../../scripts/release/launcher.cjs'

// V1.2.7：CLI 装配层用例经真实命令行入口（main）运行 supervisor——此前用例全部直调
// 函数，绕过了参数装配，放走了 restartAttemptPath/attemptPath 字段名断链。
const launcherCliPath = fileURLToPath(new URL('../../scripts/release/launcher.cjs', import.meta.url))

interface LaunchResult {
  reused: boolean
  url: string
  port: number
  pid: number
  runId: string
  dataDir: string
  logPath: string
  tdxRoot: string | null
  openedBrowser: boolean
  /** PORT-01：未配置端口回退时的说明；null＝未发生回退 */
  portFallback: { from: number, to: number, reason: 'reserved' | 'occupied' } | null
}

interface StopResult {
  stopped: boolean
  noop?: 'no-state' | 'already-dead'
  cleanedStaleState?: boolean
  portDrained?: boolean
  pid?: number
  port?: number
  url?: string
  runId?: string
  dataDir: string
  logPath?: string
}

interface StopOptions {
  root?: string
  configPath?: string
  env?: Record<string, string | undefined>
  lockWaitMs?: number
  exitTimeoutMs?: number
  portDrainTimeoutMs?: number
}

interface ProbeResult {
  responded: boolean
  refused: boolean
  status?: number
  json?: unknown
  reason?: string
}

interface LaunchOptions {
  root?: string
  configPath?: string
  openBrowser?: boolean
  env?: Record<string, string | undefined>
  startTimeoutMs?: number
  lockWaitMs?: number
  /** PORT-01：端口 bind 探测注入点（测试模拟 WinNAT 保留段等不可 bind 场景） */
  portProbe?: (port: number) => Promise<{ ok: boolean, code?: string }>
  /** PORT-01：未写 port 时用哪个默认端口（测试自配，产品默认仍是 DEFAULT_PORT 8787） */
  defaultPort?: number
}

interface LauncherModule {
  APP_ID: string
  DATA_DIR_NAME: string
  DEFAULT_PORT: number
  parseArgs(argv: string[]): { root?: string, configPath?: string, openBrowser: boolean, stop?: boolean, help?: boolean, restartAttemptPath?: string }
  resolveConfig(root: string, raw: unknown, env?: Record<string, string | undefined>, options?: { defaultPort?: number }): {
    port: number
    portExplicit: boolean
    dataDir: string
    databasePath: string
    tdxRoot: string | null
  }
  bindCheckPort(port: number): Promise<{ ok: boolean, code?: string }>
  findFallbackPort(
    preferred: number,
    options?: { probe?: (port: number) => Promise<{ ok: boolean, code?: string }>, attempts?: number },
  ): Promise<number | null>
  pidAlive(pid: number): boolean
  isTdxRootPath(root: string): Promise<boolean>
  lockPath(dataDir: string): string
  probeMatchesState(probe: ProbeResult, state: { runId: string, pid: number }): boolean
  readOwnedState(dataDir: string): Promise<{ state?: Record<string, unknown>, stale?: string, pid?: number | null } | null>
  launch(options: LaunchOptions): Promise<LaunchResult>
  stop(options: StopOptions): Promise<StopResult>
  openURL(url: string, spawnImpl?: unknown): Promise<boolean>
  probeHealth(port: number, options?: { timeoutMs?: number }): Promise<ProbeResult>
  confirmOwnedServer(
    state: { runId: string, pid: number, port: number },
    options?: { attempts?: number, timeoutMs?: number },
  ): Promise<boolean>
  usage(): string
  readSavedChoice(dataDir: string): Promise<{ version: number, root: string } | null>
  resolveTdxWithSource(input: {
    config: { tdxRoot: string | null }
    dataDir: string
    env: Record<string, string | undefined>
  }): Promise<{ root?: string | null, source?: string | null, error?: string }>
  runSetupRestartAttempt(options: Record<string, unknown>): Promise<{ ready: boolean, phase: string, stage: string, reason: string }>
}

const launcher = launcherModule as unknown as LauncherModule

// 满载/慢机时真实启动器健康探测可超过默认预算；只放宽预算与就绪窗口，断言不变。
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 })

// 固定包结构的最小替身：真实 Node 进程、动态端口，ready 文件与 /api/health
// 身份语义与 server/dist/index.js 对齐。响应体是启动时预计算的静态字符串，
// 不在请求处理器里拼接任何请求输入。
const FIXTURE_SERVER = `
import { appendFile, rename, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'

const counterFile = process.env.FIXTURE_SPAWN_COUNTER
if (counterFile) await appendFile(counterFile, process.pid + '\\n')
const pidFile = process.env.FIXTURE_PID_FILE
if (pidFile) await writeFile(pidFile, String(process.pid))
await delay(Number(process.env.FIXTURE_START_DELAY_MS ?? 0))
// SETUP-01：把注入的会话环境变量原样落盘，供测试断言启动器注入与令牌不落盘
const envFile = process.env.FIXTURE_ENV_FILE
if (envFile) {
  const keys = ['TRAINER_RUN_ID', 'TRAINER_DB', 'TRAINER_STATIC_DIR', 'TRAINER_READY_FILE', 'TDX_ROOT',
    'TRAINER_TDX_SOURCE', 'TRAINER_DATA_DIR', 'TRAINER_LAUNCHER_CJS', 'TRAINER_CONTROL_TOKEN', 'PORT']
  await writeFile(envFile, JSON.stringify(Object.fromEntries(keys.map(key => [key, process.env[key] ?? null]))))
}

const mode = process.env.FIXTURE_MODE ?? 'ok'
if (mode === 'crash') {
  console.error('fixture crash sentinel')
  process.exit(7)
}
if (mode === 'hang') {
  console.log('fixture hang mode')
  setInterval(() => {}, 10_000)
} else {
  const runId = process.env.TRAINER_RUN_ID ?? ''
  const readyFile = process.env.TRAINER_READY_FILE ?? ''
  const healthBody = JSON.stringify({ status: 'ok', runId, pid: process.pid })
  const healthStatus = Number(process.env.FIXTURE_HEALTH_STATUS ?? 200)
  // 慢健康模式：把 /api/health 的响应推迟固定的毫秒数，用于确定性地编排
  // stop（持锁确认身份）与 launch 的交错窗口。
  const healthDelay = Number(process.env.FIXTURE_HEALTH_DELAY_MS ?? 0)
  const server = http.createServer((request, response) => {
    if (request.url === '/api/health') {
      const respond = () => {
        response.writeHead(healthStatus, { 'content-type': 'application/json; charset=utf-8' })
        response.end(healthBody)
      }
      if (healthDelay > 0) setTimeout(respond, healthDelay)
      else respond()
      return
    }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    response.end('fixture\\n')
  })
  await new Promise(resolveListen => { server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', resolveListen) })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  const baseURL = 'http://127.0.0.1:' + port
  if (mode === 'wrongready') {
    await writeFile(readyFile, JSON.stringify({ runId: 'run-00000000-0000-0000-0000-000000000000', pid: process.pid, port, baseURL }))
  } else {
    const temporary = readyFile + '.tmp'
    await writeFile(temporary, JSON.stringify({ runId, pid: process.pid, port, baseURL }))
    await rename(temporary, readyFile)
  }
  console.log('fixture server ' + baseURL + ' mode=' + mode)
}
`

// 夹具目录名同时包含空格和中文，所有启动路径都暴露给 Windows 特殊字符。
const FIXTURE_DIR_NAME = 'rel launch 容器 pkg'
const NODE_BINARY = process.platform === 'win32' ? 'node.exe' : 'node'

interface OwnedServer { pid: number, port: number, runId: string, healthDelayMs: number, dataDir: string }
const activeServers: OwnedServer[] = []
const activeChildren: ChildProcess[] = []
const pendingLaunches = new Set<Promise<LaunchResult>>()
const activeRoots = new Set<string>()
const activeClosers: Array<() => Promise<void>> = []

async function cleanupFixtures() {
  // A test timeout does not cancel launcher.launch(); settle it before taking
  // the server snapshot so detached children cannot arrive after cleanup.
  await Promise.allSettled([...pendingLaunches])
  for (const closer of activeClosers.splice(0)) await closer().catch(() => {})
  // 直接 spawn 的子进程用句柄结束：句柄本身就是所有权证据，不存在 PID
  // 复用误伤问题。
  for (const child of activeChildren.splice(0)) {
    try {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    } catch { /* already gone */ }
  }
  // 分离的夹具服务只剩裸 PID；只有健康身份（runId+PID 对得上）仍然证明它
  // 是本测试启动的那个进程时才按 PID 发信号，PID 已被系统回收时绝不误伤
  // 无关进程。身份对不上的（已被产品逻辑停止、或已退出）一律不发信号。
  const servers = activeServers.splice(0)
  for (const server of servers) {
    if (!launcher.pidAlive(server.pid)) continue
    // 慢健康夹具的身份确认必须等待它的固定响应延迟，否则探针超时会被误判
    // 为“身份不符”而跳过结束，留下占用夹具目录的孤儿进程。
    const probe = await launcher.probeHealth(server.port, { timeoutMs: 400 + server.healthDelayMs })
    let owned = launcher.probeMatchesState(probe, { runId: server.runId, pid: server.pid })
    if (!owned) {
      // 健康探针在满载/慢夹具下可能超时；状态文件同样能证明进程身份（appId+runId+pid），
      // 避免把本测试启动的服务误判为无关进程而泄漏成孤儿（2026-11-07 实证 4 个残留）。
      try {
        const state = JSON.parse(await readFile(join(server.dataDir, 'trainer-state.json'), 'utf8')) as { appId?: unknown, runId?: unknown, pid?: unknown }
        owned = state.appId === 'a-share-kline-trainer' && state.runId === server.runId && state.pid === server.pid
      } catch { /* 状态文件缺失/损坏时保持未证明 */ }
    }
    if (!owned) continue
    try { process.kill(server.pid, 'SIGKILL') } catch { /* already gone */ }
  }
  for (const server of servers) {
    if (launcher.pidAlive(server.pid)) await waitForExit(server.pid)
  }
  for (const root of activeRoots) await removeTree(root)
  activeRoots.clear()
}

afterEach(cleanupFixtures, 30_000)

async function waitForExit(pid: number) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (!launcher.pidAlive(pid)) return
    await delay(100)
  }
}

async function removeTree(path: string) {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      await rm(path, { recursive: true, force: true })
      return
    } catch { await delay(200) }
  }
  throw new Error(`cleanup failed for ${path}`)
}

async function makeFixture() {
  const base = await mkdtemp(join(tmpdir(), 'rel-launch-'))
  const root = join(base, FIXTURE_DIR_NAME)
  activeRoots.add(base)
  await mkdir(join(root, 'runtime'), { recursive: true })
  await mkdir(join(root, 'server', 'dist'), { recursive: true })
  await mkdir(join(root, 'web', 'dist'), { recursive: true })
  const nodeTarget = join(root, 'runtime', NODE_BINARY)
  try {
    await link(process.execPath, nodeTarget)
  } catch {
    await copyFile(process.execPath, nodeTarget)
  }
  await Promise.all([
    writeFile(join(root, 'release.json'), JSON.stringify({ appId: launcher.APP_ID, version: '0.3.0-test', gitCommit: 'fixture' })),
    writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module', version: '0.3.0-test' })),
    writeFile(join(root, 'server', 'dist', 'index.js'), FIXTURE_SERVER),
    writeFile(join(root, 'web', 'dist', 'index.html'), '<!doctype html><title>fixture</title>'),
  ])
  // V1.2.7 CLI 装配层用例：CLI 无法像直调用例那样注入 planModule，supervisor 会经
  // loadRestartPlan 动态 import 包内 server/dist/setup/restart-plan.js——把仓库构建产物
  // 拷进 fixture（需要先 npm run build:server；真实发布包含同文件）。
  const builtSetupDir = fileURLToPath(new URL('../dist/setup', import.meta.url))
  await mkdir(join(root, 'server', 'dist', 'setup'), { recursive: true })
  await copyFile(join(builtSetupDir, 'restart-plan.js'), join(root, 'server', 'dist', 'setup', 'restart-plan.js'))
  return root
}

async function freePort() {
  const probe = http.createServer()
  await new Promise<void>(resolveListen => probe.listen(0, '127.0.0.1', resolveListen))
  const address = probe.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise<void>(resolveClose => probe.close(() => resolveClose()))
  expect(port).toBeGreaterThan(0)
  return port
}

/**
 * 该端口当前能否真正被本进程监听。Windows 上被系统保留或被独占的端口会直接返回 EACCES，
 * 而"没有应答"探测不出来（实测 2026-12-09：注入的默认端口 5907 无应答但 listen EACCES）。
 */
async function canListen(port: number): Promise<boolean> {
  const probe = http.createServer()
  try {
    await new Promise<void>((resolveListen, rejectListen) => {
      probe.once('error', rejectListen)
      probe.listen(port, '127.0.0.1', resolveListen)
    })
    return true
  } catch {
    return false
  } finally {
    await new Promise<void>(resolveClose => probe.close(() => resolveClose())).catch(() => {})
  }
}

// 测试自配的"默认端口 + 回退落点"（2026-12-09 用户口径：跑测试不依赖 8787——用户自己也在用
// 已安装桌面版训练，不能要求他关闭桌面版，测试也不结束任何进程）。
//  - 回退落点由操作系统分配（listen(0)），与本文件其它用例同一来源，避免挑到刚被释放的端口；
//  - 默认端口＝落点下方 41 个：注入的探测把 [默认端口, 默认端口+40] 与其余候选一律标为系统
//    保留（EACCES），只有落点走真实 bind 探测——PORT-01"默认端口不可用 → 越过 40 个窗口自动
//    回退"的语义不变，但落点确定；
//  - 默认端口必须没有训练器应答：启动器在 bind 之前先探测占用者身份，若默认端口上恰是用户的
//    训练器就会进入"复用还是清理"的询问分支（绝不能因此清理任何进程）。
async function injectedDefaultPortPlan(): Promise<{ defaultPort: number; fallbackPort: number }> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const fallbackPort = await freePort()
    const defaultPort = fallbackPort - 41
    if (defaultPort < 1024) continue
    if ([launcher.DEFAULT_PORT, 8791, 5173].includes(defaultPort)) continue
    const occupancy = await launcher.probeHealth(defaultPort, { timeoutMs: 400 })
    if (occupancy.responded) continue
    // 仅"无应答"不够：保留段/被独占端口会 EACCES，占用者夹具根本监听不上去。
    if (!(await canListen(defaultPort))) continue
    return { defaultPort, fallbackPort }
  }
  throw new Error('no usable injected default port plan found')
}

/** 只有回退落点可用，其余候选一律模拟为系统保留段（EACCES）。 */
function pinnedFallbackProbe(plan: { defaultPort: number; fallbackPort: number }, probed?: number[]) {
  return (port: number) => {
    probed?.push(port)
    return port === plan.fallbackPort
      ? launcher.bindCheckPort(port)
      : Promise.resolve({ ok: false, code: 'EACCES' })
  }
}

// 端口竞态保护：探测通过与子进程真正 listen 之间，落点可能被本机其它进程占用或仍在释放
// （用户自己的训练器、其它会话的夹具、刚结束的用例）。断言不变，只换一组端口重试；
// 身份不匹配、冲突询问等确定性失败不重试。
async function launchOnInjectedDefaultPort(
  root: string,
  overrides: Record<string, string | undefined> = {},
): Promise<{ result: LaunchResult; plan: { defaultPort: number; fallbackPort: number }; probed: number[] }> {
  let lastError: unknown
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const plan = await injectedDefaultPortPlan()
    const probed: number[] = []
    try {
      const result = await launchFixture(root, overrides, {
        portProbe: pinnedFallbackProbe(plan, probed),
        defaultPort: plan.defaultPort,
      })
      return { result, plan, probed }
    } catch (error) {
      lastError = error
      const message = String((error as Error)?.message ?? '')
      const transient = /启动超时|readiness timed out|启动期间退出|exited during startup|都不可用|are all unavailable/.test(message)
      if (!transient) throw error
    }
  }
  throw lastError
}

// 一个解析为"无进程"的 PID：不需要真实退出过的进程，只要 pidAlive 判死即可。
// Windows PID 按 4 对齐；跳过 EPERM（系统进程）与极小值。
function deadPid() {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const candidate = 4 * (2 + (randomBytes(4).readUInt32BE(0) % 1_000_000))
    if (!launcher.pidAlive(candidate)) return candidate
  }
  throw new Error('no dead pid found')
}

function writeConfig(root: string, fields: Record<string, unknown>) {
  return writeFile(join(root, 'trainer.config.json'), JSON.stringify(fields))
}

// sanitize process.env so developer shells (TDX_ROOT, NODE_OPTIONS, ...) cannot
// steer the fixtures; launcher overrides are applied on top inside launch().
async function launchFixture(root: string, overrides: Record<string, string | undefined> = {}, options: Partial<LaunchOptions> = {}) {
  const launching = launcher.launch({
    root,
    openBrowser: false,
    env: { ...process.env, NODE_OPTIONS: '', TDX_ROOT: '', TRAINER_DB: '', ...overrides },
    startTimeoutMs: 20_000,
    lockWaitMs: 2_000,
    ...options,
  }).then(result => {
    activeServers.push({
      pid: result.pid,
      port: result.port,
      runId: result.runId,
      healthDelayMs: Number(overrides.FIXTURE_HEALTH_DELAY_MS ?? 0) || 0,
      dataDir: result.dataDir,
    })
    return result
  })
  pendingLaunches.add(launching)
  try {
    return await launching
  } finally {
    pendingLaunches.delete(launching)
  }
}

// 测试自身对已启动服务的健康访问：URL 用 new URL 显式构造，
// 只指向启动器返回的 127.0.0.1 基址，协议与主机都是常量。
async function fetchHealth(base: string): Promise<{ status: number, body: { status?: unknown, runId?: unknown, pid?: unknown } }> {
  const url = new URL('/api/health', base)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
    throw new Error(`unexpected health target: ${url.protocol}://${url.hostname}`)
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(2_000) })
  return { status: response.status, body: await response.json() }
}

function spawnCounter(dataDir: string) {
  return join(dataDir, 'spawns.txt')
}

async function spawnCount(dataDir: string) {
  return (await readFile(spawnCounter(dataDir), 'utf8')).trim().split('\n').length
}

// 等 stop 真正持有生命周期锁：锁文件出现意味着 stop 已越过 acquireLaunchLock，
// 正在做健康身份确认（慢健康夹具下离 SIGKILL 还有约 800ms）。
async function waitForLaunchLock(dataDir: string, timeoutMs = 5_000) {
  const path = launcher.lockPath(dataDir)
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await access(path).then(() => true, () => false)) return
    await delay(20)
  }
  throw new Error(`launch.lock did not appear in ${dataDir}`)
}

// 与 launchFixture 相同的 env 净化：开发者 shell 的 TDX_ROOT/TRAINER_DB 不得影响目标定位。
async function stopFixture(root: string, overrides: Record<string, string | undefined> = {}, options: Partial<StopOptions> = {}) {
  return launcher.stop({
    root,
    env: { ...process.env, NODE_OPTIONS: '', TDX_ROOT: '', TRAINER_DB: '', ...overrides },
    lockWaitMs: 4_000,
    exitTimeoutMs: 5_000,
    ...options,
  })
}

function stateFile(dataDir: string) {
  return join(dataDir, 'trainer-state.json')
}

describe('release launcher fixture cleanup', () => {
  it('waits for pending launches before removing their fixture roots', async () => {
    const root = await makeFixture()
    const dataDir = join(root, 'data')
    await writeConfig(root, { port: await freePort(), dataDir })
    const pidFile = join(dataDir, 'fixture.pid')
    const launching = launchFixture(root, { FIXTURE_PID_FILE: pidFile, FIXTURE_START_DELAY_MS: '1500' })
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await access(pidFile).then(() => true, () => false)) break
      await delay(50)
    }
    const pid = Number(await readFile(pidFile, 'utf8'))
    expect(launcher.pidAlive(pid)).toBe(true)
    const cleanupFailure = await cleanupFixtures().catch(error => error)
    await launching
    expect(cleanupFailure).toBeUndefined()
    expect(launcher.pidAlive(pid)).toBe(false)
    await expect(access(root)).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30_000)
})

// 停止/启动拒绝场景要求"状态文件原样保留"，按原始字节比较而不是重新序列化。
async function writeRawState(dataDir: string, value: unknown) {
  await mkdir(dataDir, { recursive: true })
  await writeFile(stateFile(dataDir), JSON.stringify(value))
}

async function tamperStateRunId(dataDir: string) {
  const raw = await readFile(stateFile(dataDir), 'utf8')
  const state = JSON.parse(raw) as { runId: string }
  const tampered = raw.replace(state.runId, 'run-22222222-2222-2222-2222-222222222222')
  await writeFile(stateFile(dataDir), tampered)
  return { original: raw, tampered }
}

describe('release launcher config resolution', () => {
  it('falls back to documented defaults without a config file', () => {
    const config = launcher.resolveConfig('D:\\pkg', null, {})
    expect(config.port).toBe(8787)
    // V1.2.6：默认数据目录从用户主目录改为包根 data（便携包各版本训练数据相互独立）
    expect(config.dataDir).toBe(join('D:\\pkg', 'data'))
    expect(config.databasePath).toBe(join(config.dataDir, 'trainer.sqlite'))
    expect(config.tdxRoot).toBeNull()
  })

  it('tracks whether the port was explicitly configured (PORT-01 auto-fallback basis)', () => {
    expect(launcher.resolveConfig('D:\\pkg', null, {}).portExplicit).toBe(false)
    expect(launcher.resolveConfig('D:\\pkg', {}, {}).portExplicit).toBe(false)
    expect(launcher.resolveConfig('D:\\pkg', { port: null }, {}).portExplicit).toBe(false)
    expect(launcher.resolveConfig('D:\\pkg', { port: '' }, {}).portExplicit).toBe(false)
    expect(launcher.resolveConfig('D:\\pkg', { port: '9123' }, {})).toMatchObject({ port: 9123, portExplicit: true })
    // 显式写了默认值同样算显式：用户亲手指定就必须被尊重
    expect(launcher.resolveConfig('D:\\pkg', { port: 8787 }, {})).toMatchObject({ port: 8787, portExplicit: true })
  })

  it('resolves relative paths against the package root and requires a sane port', () => {
    const config = launcher.resolveConfig('D:\\pkg', { port: '9123', tdxRoot: 'tdx', dataDir: 'data dir' }, {})
    expect(config.port).toBe(9123)
    expect(config.tdxRoot).toBe(resolve('D:\\pkg', 'tdx'))
    expect(config.dataDir).toBe(resolve('D:\\pkg', 'data dir'))
    expect(config.databasePath).toBe(join(config.dataDir, 'trainer.sqlite'))
    for (const port of [0, -1, 70000, 1.5, 'abc']) {
      expect(() => launcher.resolveConfig('D:\\pkg', { port }, {})).toThrow(/port|端口/)
    }
    expect(launcher.resolveConfig('D:\\pkg', { port: null }, {})).toMatchObject({ port: 8787 })
    expect(() => launcher.resolveConfig('D:\\pkg', { databasePath: 'relative.sqlite' }, {})).toThrow(/absolute|绝对路径/)
  })

  it('lets explicitly set environment variables override the config file', () => {
    // Windows 风格的 "C:\..." 在 Linux 上不是绝对路径（CI 实测失败）；
    // 夹具改用平台原生的临时目录绝对路径，覆盖关系断言保持不变。
    const configuredTdx = join(tmpdir(), 'rel-launch-cfg', 'tdx')
    const envTdx = join(tmpdir(), 'rel-launch-cfg', 'other tdx')
    const envDatabase = join(tmpdir(), 'rel-launch-cfg', 'db', 't.sqlite')
    const config = launcher.resolveConfig('D:\\pkg', { tdxRoot: configuredTdx, port: 1 }, { TDX_ROOT: envTdx, TRAINER_DB: envDatabase })
    expect(config.tdxRoot).toBe(resolve(envTdx))
    expect(config.databasePath).toBe(resolve(envDatabase))
    expect(config.tdxRoot).not.toBe(resolve(configuredTdx))
    expect(config.port).toBe(1)
    expect(() => launcher.resolveConfig('D:\\pkg', {}, { TRAINER_DB: 'relative.sqlite' })).toThrow(/absolute|绝对路径/)
  })

  it('parses launcher CLI arguments', () => {
    expect(launcher.parseArgs(['--no-open'])).toMatchObject({ openBrowser: false })
    expect(launcher.parseArgs(['--stop'])).toMatchObject({ stop: true })
    expect(launcher.parseArgs(['--root', 'a b', '--config=c.json'])).toMatchObject({ root: 'a b', configPath: 'c.json', openBrowser: true })
    expect(launcher.parseArgs(['--help'])).toMatchObject({ help: true })
    expect(() => launcher.parseArgs(['--wat'])).toThrow(/unknown argument|未知参数/)
  })
})

describe('release launcher package checks', () => {
  it('refuses an incomplete package and never builds implicitly', async () => {
    const base = await mkdtemp(join(tmpdir(), 'rel-launch-'))
    activeRoots.add(base)
    await expect(launcher.launch({ root: base, openBrowser: false })).rejects.toThrow(/release\.json/)

    const root = join(base, 'pkg')
    await mkdir(join(root, 'server', 'dist'), { recursive: true })
    await mkdir(join(root, 'web', 'dist'), { recursive: true })
    await writeFile(join(root, 'release.json'), JSON.stringify({ appId: launcher.APP_ID }))
    await writeFile(join(root, 'server', 'dist', 'index.js'), 'export {}\n')
    await writeFile(join(root, 'web', 'dist', 'index.html'), '<!doctype html>')
    await expect(launcher.launch({ root, openBrowser: false })).rejects.toThrow(/runtime|安装不完整/)
    await expect(readFile(join(root, 'server', 'dist', 'index.js'), 'utf8')).resolves.toContain('export')
  })

  it('refuses a release.json claiming another appId', async () => {
    const base = await mkdtemp(join(tmpdir(), 'rel-launch-'))
    const root = join(base, 'pkg')
    activeRoots.add(base)
    await mkdir(join(root, 'server', 'dist'), { recursive: true })
    await mkdir(join(root, 'web', 'dist'), { recursive: true })
    await mkdir(join(root, 'runtime'), { recursive: true })
    await writeFile(join(root, 'release.json'), JSON.stringify({ appId: 'other-app' }))
    await writeFile(join(root, 'server', 'dist', 'index.js'), 'export {}\n')
    await writeFile(join(root, 'web', 'dist', 'index.html'), '<!doctype html>')
    await writeFile(join(root, 'runtime', NODE_BINARY), 'placeholder')
    await expect(launcher.launch({ root, openBrowser: false })).rejects.toThrow(/appId/)
  })

  it('recognizes the TDX root layout used to validate a selected directory', async () => {
    const base = await mkdtemp(join(tmpdir(), 'rel-launch-'))
    activeRoots.add(base)
    const tdx = join(base, 'tdx')
    await mkdir(join(tdx, 'vipdoc', 'sh', 'lday'), { recursive: true })
    await mkdir(join(tdx, 'T0002', 'hq_cache'), { recursive: true })
    await writeFile(join(tdx, 'vipdoc', 'sh', 'lday', 'sh600000.day'), 'x')
    expect(await launcher.isTdxRootPath(tdx)).toBe(true)
    expect(await launcher.isTdxRootPath(base)).toBe(false)
  })
})

describe('release launcher lifecycle', () => {
  it('starts once and reuses the owned healthy server on repeat launch', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    expect(root).toMatch(/[^\x00-\x7F]/)

    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: spawnCounter(dataDir) })
    expect(first.reused).toBe(false)
    expect(first.url).toBe(`http://127.0.0.1:${port}`)
    const health = await fetchHealth(first.url)
    expect(health).toMatchObject({ status: 200, body: { status: 'ok', runId: first.runId, pid: first.pid } })
    const state = JSON.parse(await readFile(join(dataDir, 'trainer-state.json'), 'utf8'))
    expect(state).toMatchObject({ appId: launcher.APP_ID, pid: first.pid, port, runId: first.runId })

    const second = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: spawnCounter(dataDir) })
    expect(second.reused).toBe(true)
    expect(second.pid).toBe(first.pid)
    expect(second.runId).toBe(first.runId)
    expect(second.url).toBe(first.url)
    expect(await spawnCount(dataDir)).toBe(1)
  }, 30_000)

  it('refuses a foreign port occupant without killing it or switching ports', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const occupant = http.createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      response.end('{"hello":1}\n')
    })
    await new Promise<void>(resolveListen => occupant.listen(0, '127.0.0.1', resolveListen))
    const address = occupant.address()
    const port = typeof address === 'object' && address ? address.port : 0
    activeClosers.push(() => new Promise(resolveClose => occupant.close(() => resolveClose())))
    await writeConfig(root, { port, dataDir })

    await expect(launchFixture(root)).rejects.toThrow(/occupied by another program|被其他程序占用/)
    expect(await (await fetch(new URL(`http://127.0.0.1:${port}/`))).text()).toContain('hello')
    await expect(readFile(spawnCounter(dataDir))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(join(dataDir, 'trainer-state.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30_000)

  it('does not adopt a trainer-shaped server that has no launcher state', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)

    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    await rm(join(dataDir, 'trainer-state.json'), { force: true })
    await expect(launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })).rejects.toThrow(/without launcher state|没有对应的启动状态/)
    expect(await spawnCount(dataDir)).toBe(1)
    expect(await fetchHealth(first.url)).toMatchObject({ body: { pid: first.pid } })
  }, 30_000)

  it('refuses a second writer when the running server listens on another port', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)

    await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    const changed = await freePort()
    await writeConfig(root, { port: changed, dataDir })
    await expect(launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })).rejects.toThrow(/still runs on port|仍在端口/)
    expect(await spawnCount(dataDir)).toBe(1)
  }, 30_000)

  it('keeps the server log when startup fails and records nothing in state', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })

    const failure = await launchFixture(root, { FIXTURE_MODE: 'crash' }).catch(error => error)
    expect(failure).toBeInstanceOf(Error)
    expect(failure.message).toMatch(/exited during startup|启动期间退出/)
    expect(failure.message).toContain(join(dataDir, 'server.log'))
    expect(await readFile(join(dataDir, 'server.log'), 'utf8')).toContain('fixture crash sentinel')
    await expect(readFile(join(dataDir, 'trainer-state.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30_000)

  it('rejects a readiness record that does not identify the launched server', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })

    await expect(launchFixture(root, { FIXTURE_MODE: 'wrongready' })).rejects.toThrow(/identity does not match|身份不匹配/)
    await expect(readFile(join(dataDir, 'trainer-state.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30_000)

  it('stops a server that never becomes ready and keeps its log', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const pidFile = join(dataDir, 'fixture.pid')

    await expect(launchFixture(root, { FIXTURE_MODE: 'hang', FIXTURE_PID_FILE: pidFile }, { startTimeoutMs: 800 }))
      .rejects.toThrow(/timed out|超时/)
    const pid = Number(await readFile(pidFile, 'utf8'))
    expect(launcher.pidAlive(pid)).toBe(false)
    expect(await readFile(join(dataDir, 'server.log'), 'utf8')).toContain('fixture hang mode')
  }, 30_000)

  it('recovers a stale launch lock after verifying its PID is dead', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)
    await mkdir(dataDir, { recursive: true })
    const staleLock = { appId: launcher.APP_ID, pid: deadPid(), startedAt: new Date().toISOString() }
    await writeFile(join(dataDir, 'launch.lock'), JSON.stringify(staleLock))

    const result = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    expect(result.reused).toBe(false)
    expect(await spawnCount(dataDir)).toBe(1)
    await expect(readFile(join(dataDir, 'launch.lock'))).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30_000)

  it('waits for a live launcher lock and refuses to bypass it', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    await mkdir(dataDir, { recursive: true })
    const liveLock = { appId: launcher.APP_ID, pid: process.pid, startedAt: new Date().toISOString() }
    await writeFile(join(dataDir, 'launch.lock'), JSON.stringify(liveLock))

    await expect(launchFixture(root, {}, { lockWaitMs: 300 })).rejects.toThrow(/launch or stop is in progress|另一个启动\/停止进程/)
    expect(await readFile(join(dataDir, 'launch.lock'), 'utf8')).toContain(String(process.pid))
  }, 30_000)

  it('refuses an unrecognized launch lock without deleting it', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'launch.lock'), '{"pid":123}')

    await expect(launchFixture(root)).rejects.toThrow(/unrecognized launch lock|无法识别的启动锁/)
    expect(await readFile(join(dataDir, 'launch.lock'), 'utf8')).toContain('"pid"')
  }, 30_000)

  it('clears stale state and readiness files, then starts fresh', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)
    const staleRunId = 'run-11111111-1111-1111-1111-111111111111'
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'trainer-state.json'), JSON.stringify({
      appId: launcher.APP_ID, runId: staleRunId, pid: deadPid(),
      port, baseURL: `http://127.0.0.1:${port}`,
    }))
    await writeFile(join(dataDir, 'ready.json'), '{"stale":true}')

    const result = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    expect(result.reused).toBe(false)
    expect(result.runId).not.toBe(staleRunId)
    expect(await spawnCount(dataDir)).toBe(1)
    expect(await fetchHealth(result.url)).toMatchObject({ body: { runId: result.runId } })
  }, 30_000)
})

// ===== PORT-01（REL-LAUNCH-UX-01 增量，2026-09-30 用户拍板"自动换可用端口"） =====
// 根因：默认端口 8787 可落进 Windows WinNAT 排除端口段（bind EACCES，无监听者），
// HTTP 探针无法发现。未配置端口 → 自动改用邻近可用端口并提示；显式端口 → 必须
// 尊重，失败按错误码给出明确原因＋netsh 排查指引＋改端口方法。
// 隔离注记（2026-12-09 改）：这两条"未配置端口"用例不再使用产品默认端口 8787，而是注入一组
// 本机自配的端口（见 injectedDefaultPortPlan）——用户可能正在用已安装桌面版占着 8787 训练，
// 测试不得要求他关闭桌面版，也不结束任何进程。语义不变：默认端口不可用就自动回退并留痕；
// 注入的探测把 [默认端口, 默认端口+40]（历史 40 次窗口）与其余候选标为系统保留，只有回退落点
// 走真实 bind 探测；绝不探测/绑定 8787/8791/5173。
describe('PORT-01 port fallback and explicit-port failures', () => {
  it('auto-falls back to a nearby port when the unconfigured default port is reserved', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    await writeConfig(root, { dataDir }) // 不写 port：属"未显式配置"，默认端口由 defaultPort 注入
    const counter = spawnCounter(dataDir)
    const { result: first, plan, probed } = await launchOnInjectedDefaultPort(root, { FIXTURE_SPAWN_COUNTER: counter })
    expect(first.reused).toBe(false)
    expect(first.port).toBe(plan.fallbackPort)
    expect(first.port).toBeGreaterThan(plan.defaultPort + 40)
    expect([launcher.DEFAULT_PORT, 8791, 5173]).not.toContain(first.port)
    // 测试不依赖产品默认端口：整条启动链不得探测或绑定 8787
    expect(probed).not.toContain(launcher.DEFAULT_PORT)
    expect(first.url).toBe(`http://127.0.0.1:${first.port}`)
    expect(first.portFallback).toMatchObject({ from: plan.defaultPort, to: plan.fallbackPort, reason: 'reserved' })

    const health = await fetchHealth(first.url)
    expect(health).toMatchObject({ status: 200, body: { status: 'ok', runId: first.runId, pid: first.pid } })

    const state = JSON.parse(await readFile(join(dataDir, 'trainer-state.json'), 'utf8'))
    expect(state).toMatchObject({
      appId: launcher.APP_ID,
      pid: first.pid,
      port: first.port,
      runId: first.runId,
      portFallback: { from: plan.defaultPort, reason: 'reserved' },
    })

    // 启动器日志必须留痕（诊断"为什么换端口"），内容不含令牌
    const serverLog = await readFile(first.logPath, 'utf8')
    expect(serverLog).toContain(`auto-fallback from default port ${plan.defaultPort}`)
    expect(serverLog).toContain(`on port ${first.port}`)
  }, 30_000)

  it('reuses the fallback port on repeat launch without a configured port (no second writer)', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    await writeConfig(root, { dataDir })
    const counter = spawnCounter(dataDir)
    const { result: first, plan } = await launchOnInjectedDefaultPort(root, { FIXTURE_SPAWN_COUNTER: counter })
    // 第二次启动走"复用自己记录的服务"路径：不探测端口、不启第二个写库进程
    const second = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter }, {
      portProbe: pinnedFallbackProbe(plan),
      defaultPort: plan.defaultPort,
    })
    expect(second.reused).toBe(true)
    expect(second.url).toBe(first.url)
    expect(second.port).toBe(first.port)
    expect(second.pid).toBe(first.pid)
    expect(second.portFallback).toMatchObject({ from: plan.defaultPort, to: first.port, reason: 'reserved' })
    expect(await spawnCount(dataDir)).toBe(1)
  }, 30_000)

  it('scans past a fully blocked 40-port window when using the default fallback budget', async () => {
    // 纯函数档：8788–8827 全不可用，第 41 个（8828）可用。历史 40 次预算会返回 null；
    // 放宽后的默认预算必须继续扫到 8828，防止本机 WinNAT 整段覆盖时零配置启动失败。
    const blocked = new Set<number>()
    for (let port = launcher.DEFAULT_PORT + 1; port <= launcher.DEFAULT_PORT + 40; port += 1) blocked.add(port)
    const probed: number[] = []
    const picked = await launcher.findFallbackPort(launcher.DEFAULT_PORT, {
      probe: async (port: number) => {
        probed.push(port)
        return blocked.has(port) ? { ok: false, code: 'EACCES' } : { ok: true }
      },
    })
    expect(picked).toBe(launcher.DEFAULT_PORT + 41)
    expect(probed).toHaveLength(41)
  })

  it('names the exact cause when an explicitly configured port is reserved (simulated WinNAT range)', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })

    await expect(launchFixture(root, {}, { portProbe: async () => ({ ok: false, code: 'EACCES' }) }))
      .rejects.toThrow(/系统保留/)
    await expect(launchFixture(root, {}, { portProbe: async () => ({ ok: false, code: 'EACCES' }) }))
      .rejects.toThrow(/netsh int ipv4 show excludedportrange/)
    await expect(launchFixture(root, {}, { portProbe: async () => ({ ok: false, code: 'EACCES' }) }))
      .rejects.toThrow(/trainer\.config\.json/)
    // 显式端口失败不换端口：没有新进程、没有状态文件
    await expect(readFile(spawnCounter(dataDir))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(join(dataDir, 'trainer-state.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30_000)

  it('names the exact cause when an explicitly configured port is occupied by another program', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const occupant = http.createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      response.end('{"hello":1}\n')
    })
    await new Promise<void>(resolveListen => occupant.listen(0, '127.0.0.1', resolveListen))
    const address = occupant.address()
    const port = typeof address === 'object' && address ? address.port : 0
    activeClosers.push(() => new Promise(resolveClose => occupant.close(() => resolveClose())))
    await writeConfig(root, { port, dataDir })

    // 真实 bind 探测路径（非注入）：占用者不是训练器 → 显式端口按"被占用"明确拒绝
    await expect(launchFixture(root)).rejects.toThrow(/被其他程序占用|occupied by another program/)
    await expect(launchFixture(root)).rejects.toThrow(/netsh int ipv4 show excludedportrange/)
    await expect(launchFixture(root)).rejects.toThrow(/trainer\.config\.json/)
    expect(await (await fetch(new URL(`http://127.0.0.1:${port}/`))).text()).toContain('hello')
    await expect(readFile(join(dataDir, 'trainer-state.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30_000)
})

// 用户口径（2026-12-09）：跑测试不依赖 8787——用户自己也在用已安装桌面版做训练，
// 被占用时测试必须照样全绿，且不得要求用户关闭桌面版、不得结束任何进程。
// 这组用例证明：占用裁决与端口回退都针对"本次解析出的默认端口"，产品默认端口 8787
// 本身不变（CLI 与已安装包不受影响）。
describe('PORT-01 default-port injection keeps tests off the product default port', () => {
  it('keeps the product default at 8787 and only moves the default when one is injected', () => {
    expect(launcher.DEFAULT_PORT).toBe(8787)
    expect(launcher.resolveConfig('D:\\pkg', null, {})).toMatchObject({ port: 8787, portExplicit: false })
    expect(launcher.resolveConfig('D:\\pkg', {}, {}, { defaultPort: 9123 })).toMatchObject({ port: 9123, portExplicit: false })
    // 显式端口必须继续优先于注入的默认端口（PORT-01 显式端口语义不变）
    expect(launcher.resolveConfig('D:\\pkg', { port: '9400' }, {}, { defaultPort: 9123 })).toMatchObject({ port: 9400, portExplicit: true })
    expect(() => launcher.resolveConfig('D:\\pkg', null, {}, { defaultPort: 0 })).toThrow(/port|端口/)
  })

  it('asks about an occupant on the injected default port instead of the product default port', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    await writeConfig(root, { dataDir }) // 不写 port：默认端口由 defaultPort 注入
    const plan = await injectedDefaultPortPlan()
    const defaultPort = plan.defaultPort
    const occupantPid = 424_242
    const occupant = http.createServer((request, response) => {
      if (request.url === '/api/health') {
        response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        response.end(JSON.stringify({ status: 'ok', runId: 'run-55555555-5555-5555-5555-555555555555', pid: occupantPid }))
        return
      }
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      response.end('occupant\n')
    })
    // 监听失败必须变成明确的用例失败，而不是挂到超时 + 未捕获异常。
    await new Promise<void>((resolveListen, rejectListen) => {
      occupant.once('error', rejectListen)
      occupant.listen(defaultPort, '127.0.0.1', resolveListen)
    })
    activeClosers.push(() => new Promise<void>(resolveClose => occupant.close(() => resolveClose())))

    // 未提供 conflictAnswer → 库层抛决策请求；占用者端口必须是注入的默认端口，而不是 8787。
    // 断言同时证明：没有任何进程被结束、没有新服务被启动、没有状态文件落盘。
    await expect(launchFixture(root, {}, { defaultPort }))
      .rejects.toThrow(new RegExp(`端口 ${defaultPort} 上有训练器服务（PID ${occupantPid}）`))
    await expect(readFile(spawnCounter(dataDir))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(stateFile(dataDir))).rejects.toMatchObject({ code: 'ENOENT' })
  // 满载时端口方案要多试几组候选；断言不变，只放宽预算。
  }, 60_000)
})

describe('release launcher stop lifecycle', () => {
  it('stops the recorded server on the RECORDED port even after the config port changed, keeps database and logs, and is idempotent', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })

    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: spawnCounter(dataDir) })
    await writeFile(join(dataDir, 'trainer.sqlite'), 'sqlite-marker-bytes')
    await expect(readFile(join(dataDir, 'server.log'), 'utf8')).resolves.toContain('fixture server')

    const editedPort = await freePort()
    await writeConfig(root, { port: editedPort, dataDir })
    const result = await stopFixture(root)
    expect(result).toMatchObject({ stopped: true, pid: first.pid, port })
    await waitForExit(first.pid)
    expect(launcher.pidAlive(first.pid)).toBe(false)
    await expect(readFile(stateFile(dataDir))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(join(dataDir, 'ready.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    // 数据库与日志必须保留（服务端 SQLite 使用 WAL，备份语义归根文档）。
    await expect(readFile(join(dataDir, 'trainer.sqlite'), 'utf8')).resolves.toBe('sqlite-marker-bytes')
    await expect(readFile(join(dataDir, 'server.log'), 'utf8')).resolves.toContain('fixture server')

    const again = await stopFixture(root)
    expect(again).toMatchObject({ stopped: false, noop: 'no-state' })
  }, 30_000)

  it('survives a stop/start loop without removing the persisted database', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)

    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    await writeFile(join(dataDir, 'trainer.sqlite'), 'user-data-v1')
    expect(await stopFixture(root)).toMatchObject({ stopped: true, pid: first.pid })
    await waitForExit(first.pid)

    const second = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    expect(second.reused).toBe(false)
    expect(second.pid).not.toBe(first.pid)
    expect(await fetchHealth(second.url)).toMatchObject({ body: { runId: second.runId } })
    expect(await spawnCount(dataDir)).toBe(2)

    expect(await stopFixture(root)).toMatchObject({ stopped: true, pid: second.pid })
    await waitForExit(second.pid)
    await expect(readFile(join(dataDir, 'trainer.sqlite'), 'utf8')).resolves.toBe('user-data-v1')
    await expect(readFile(stateFile(dataDir))).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30_000)

  it('refuses to signal a live server whose health identity does not match the recorded state, and preserves the state file', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })

    await launchFixture(root, { FIXTURE_SPAWN_COUNTER: spawnCounter(dataDir) })
    const { tampered } = await tamperStateRunId(dataDir)

    await expect(stopFixture(root)).rejects.toThrow(/does not answer as this record|无法确认它属于这条记录/)
    const state = JSON.parse(await readFile(stateFile(dataDir), 'utf8')) as { pid: number }
    expect(launcher.pidAlive(state.pid)).toBe(true)
    await expect(readFile(stateFile(dataDir), 'utf8')).resolves.toBe(tampered)
  }, 30_000)

  it('refuses an unreadable own state file and preserves it', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    await writeConfig(root, { dataDir })
    await writeRawState(dataDir, {
      appId: launcher.APP_ID, runId: 'not-a-run-id', pid: deadPid(), port: 1, baseURL: 'http://127.0.0.1:1',
    })

    await expect(stopFixture(root)).rejects.toThrow(/state file is unreadable|训练状态文件无法识别/)
    await expect(readFile(stateFile(dataDir), 'utf8')).resolves.toContain('not-a-run-id')
  }, 30_000)

  it('refuses a state file claiming another app and preserves it', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    await writeConfig(root, { dataDir })
    await writeRawState(dataDir, {
      appId: 'someone-else', runId: 'run-33333333-3333-3333-3333-333333333333', pid: deadPid(), port: 1, baseURL: 'http://127.0.0.1:1',
    })

    await expect(stopFixture(root)).rejects.toThrow(/belongs to another app|属于其他应用/)
    await expect(readFile(stateFile(dataDir), 'utf8')).resolves.toContain('someone-else')
  }, 30_000)

  it('cleans a dead recorded state without signaling any process', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const dead = deadPid()
    await writeRawState(dataDir, {
      appId: launcher.APP_ID, runId: 'run-44444444-4444-4444-4444-444444444444',
      pid: dead, port, baseURL: `http://127.0.0.1:${port}`,
    })

    const result = await stopFixture(root)
    expect(result).toMatchObject({ stopped: false, noop: 'already-dead', cleanedStaleState: true, pid: dead, port })
    await expect(readFile(stateFile(dataDir))).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30_000)

  it('is a clear no-op without a data directory and creates nothing', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '不存在的 data')
    await writeConfig(root, { dataDir })

    expect(await stopFixture(root)).toMatchObject({ stopped: false, noop: 'no-state' })
    await expect(access(dataDir)).rejects.toMatchObject({ code: 'ENOENT' })

    await mkdir(dataDir, { recursive: true })
    expect(await stopFixture(root)).toMatchObject({ stopped: false, noop: 'no-state' })
  }, 30_000)

  it('yields to a live lifecycle lock instead of racing it, leaving the server untouched', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })

    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: spawnCounter(dataDir) })
    const busyLock = { appId: launcher.APP_ID, pid: process.pid, startedAt: new Date().toISOString() }
    await writeFile(join(dataDir, 'launch.lock'), JSON.stringify(busyLock))

    await expect(stopFixture(root, {}, { lockWaitMs: 400 })).rejects.toThrow(/another launch or stop|另一个启动\/停止进程/)
    expect(launcher.pidAlive(first.pid)).toBe(true)
    await expect(readFile(stateFile(dataDir), 'utf8')).resolves.toContain(String(first.pid))
    await expect(fetchHealth(first.url)).resolves.toMatchObject({ body: { pid: first.pid } })
  }, 30_000)

  it('serializes a concurrent stop and launch so exactly one lifecycle owns the server', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)

    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    const [stopSettled, launchSettled] = await Promise.allSettled([
      stopFixture(root, {}, { lockWaitMs: 8_000 }),
      launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter }, { lockWaitMs: 8_000 }),
    ])
    // 失败时先抛出真实拒绝原因，避免 PromiseSettled 匹配器只留下 status。
    if (stopSettled.status === 'rejected') throw stopSettled.reason
    if (launchSettled.status === 'rejected') throw launchSettled.reason
    const stopRes = (stopSettled as PromiseFulfilledResult<StopResult>).value
    const launchRes = (launchSettled as PromiseFulfilledResult<LaunchResult>).value

    // 无论先后顺序：原服务必须已退出，且最多重启一次，绝不双写。
    await waitForExit(first.pid)
    expect(launcher.pidAlive(first.pid)).toBe(false)
    const spawns = await spawnCount(dataDir)
    expect([1, 2]).toContain(spawns)
    if (stopRes.stopped) expect(stopRes.pid).toBe(first.pid)
    if (launchRes.reused) {
      expect(spawns).toBe(1)
      await expect(readFile(stateFile(dataDir))).rejects.toMatchObject({ code: 'ENOENT' })
    } else {
      expect(spawns).toBe(2)
      expect(launchRes.pid).not.toBe(first.pid)
    }
  }, 30_000)

  it('deterministic regression: a launch started while a stop holds the lock waits it out instead of rejecting the dying server', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)

    // 慢健康夹具：stop 拿到锁后的身份确认要等约 800ms 才 SIGKILL。锁出现后
    // 立即发起 launch：旧实现（锁外的 decideRecordedServer）读取 state 时
    // PID 还活着，随后的健康确认却落在 kill 之后，于是把合法 stop 误报成
    // live-unverifiable 并拒绝（Linux CI 实测失败）。修复后 launch 必须等锁，
    // 等 stop 收尾后重新决策并正常启动新服务。
    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter, FIXTURE_HEALTH_DELAY_MS: '800' })
    const stopPromise = stopFixture(root, {}, { lockWaitMs: 8_000 })
    await waitForLaunchLock(dataDir)
    const launchPromise = launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter }, { lockWaitMs: 8_000 })

    const [stopSettled, launchSettled] = await Promise.allSettled([stopPromise, launchPromise])
    if (stopSettled.status === 'rejected') throw stopSettled.reason
    if (launchSettled.status === 'rejected') throw launchSettled.reason
    const stopRes = (stopSettled as PromiseFulfilledResult<StopResult>).value
    const launchRes = (launchSettled as PromiseFulfilledResult<LaunchResult>).value

    // stop 先持锁：必须完整停掉旧服务；launch 只能在锁释放（状态已清、端口
    // 已排空）后重新决策，因此必然是新启动而不是复用。
    expect(stopRes).toMatchObject({ stopped: true, pid: first.pid })
    await waitForExit(first.pid)
    expect(launcher.pidAlive(first.pid)).toBe(false)
    expect(launchRes.reused).toBe(false)
    expect(launchRes.pid).not.toBe(first.pid)
    expect(await spawnCount(dataDir)).toBe(2)
    expect(await fetchHealth(launchRes.url)).toMatchObject({ body: { pid: launchRes.pid, runId: launchRes.runId } })
  }, 30_000)
})

describe('release launcher launch guards', () => {
  it('refuses to replace a live recorded server it cannot verify and never spawns a second writer, even on another configured port', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)

    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    const { tampered } = await tamperStateRunId(dataDir)

    await expect(launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter }))
      .rejects.toThrow(/does not answer as this record|无法确认它属于这条记录/)
    expect(await spawnCount(dataDir)).toBe(1)
    expect(launcher.pidAlive(first.pid)).toBe(true)
    await expect(readFile(stateFile(dataDir), 'utf8')).resolves.toBe(tampered)

    // 危险场景回归：配置换端口后，旧实现会清状态并在新端口再开一个写库进程。
    const otherPort = await freePort()
    await writeConfig(root, { port: otherPort, dataDir })
    await expect(launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter }))
      .rejects.toThrow(/does not answer as this record|无法确认它属于这条记录/)
    expect(await spawnCount(dataDir)).toBe(1)
    expect(launcher.pidAlive(first.pid)).toBe(true)
    await expect(readFile(stateFile(dataDir), 'utf8')).resolves.toBe(tampered)
  }, 30_000)

  it('refuses reuse when the requested databasePath differs and tells the user to stop first', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)

    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    await expect(launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter, TRAINER_DB: join(dataDir, 'other.sqlite') }))
      .rejects.toThrow(/does not match this launch|与本次启动不一致/)
    expect(await spawnCount(dataDir)).toBe(1)
    expect(launcher.pidAlive(first.pid)).toBe(true)
    await expect(fetchHealth(first.url)).resolves.toMatchObject({ body: { pid: first.pid } })
  }, 30_000)

  it('refuses reuse of a server from a different release version or git commit, then reuses after the package matches again', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)
    const releasePath = join(root, 'release.json')

    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    const upgradedVersion = { appId: launcher.APP_ID, version: '0.9.0-test', gitCommit: 'fixture' }
    await writeFile(releasePath, JSON.stringify(upgradedVersion))
    await expect(launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter }))
      .rejects.toThrow(/version 0\.3\.0-test != 0\.9\.0-test/)

    const upgradedCommit = { appId: launcher.APP_ID, version: '0.3.0-test', gitCommit: 'upgraded' }
    await writeFile(releasePath, JSON.stringify(upgradedCommit))
    await expect(launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter }))
      .rejects.toThrow(/gitCommit fixture != upgraded/)

    const restored = { appId: launcher.APP_ID, version: '0.3.0-test', gitCommit: 'fixture' }
    await writeFile(releasePath, JSON.stringify(restored))
    const again = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    expect(again.reused).toBe(true)
    expect(again.pid).toBe(first.pid)
    expect(await spawnCount(dataDir)).toBe(1)
  }, 30_000)

  it('refuses reuse when the resolved tdxRoot differs from the recorded one', async () => {
    const root = await makeFixture()
    const base = resolve(root, '..')
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    const tdx = join(base, 'tdx-fixture')
    await mkdir(join(tdx, 'vipdoc', 'sh', 'lday'), { recursive: true })
    await mkdir(join(tdx, 'T0002', 'hq_cache'), { recursive: true })
    await writeFile(join(tdx, 'vipdoc', 'sh', 'lday', 'sh600000.day'), 'x')
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)

    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    expect(first.tdxRoot).toBeNull()
    const recorded = JSON.parse(await readFile(stateFile(dataDir), 'utf8')) as { tdxRoot?: unknown }
    expect(recorded.tdxRoot).toBeNull()

    await writeConfig(root, { port, dataDir, tdxRoot: tdx })
    await expect(launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter, TDX_ROOT: '' }))
      .rejects.toThrow(/tdxRoot/)

    await writeConfig(root, { port, dataDir })
    const again = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    expect(again.reused).toBe(true)
    expect(again.pid).toBe(first.pid)
  }, 30_000)

  it('reuses a legacy state that predates the optional compatibility fields', async () => {
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    const port = await freePort()
    await writeConfig(root, { port, dataDir })
    const counter = spawnCounter(dataDir)

    const first = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    await writeRawState(dataDir, {
      appId: launcher.APP_ID, runId: first.runId, pid: first.pid, port, baseURL: first.url,
    })
    const again = await launchFixture(root, { FIXTURE_SPAWN_COUNTER: counter })
    expect(again.reused).toBe(true)
    expect(again.pid).toBe(first.pid)
    expect(await spawnCount(dataDir)).toBe(1)
  }, 30_000)
})

describe('release launcher probe hardening', () => {
  it('does not follow redirects when probing health, so a foreign listener cannot move the identity check', async () => {
    let targetHits = 0
    // 目标只回固定纯文本：本用例只关心命中次数与状态码，不涉及身份内容。
    const target = http.createServer((_request, response) => {
      targetHits += 1
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      response.end('target-ok')
    })
    await new Promise<void>(resolveListen => target.listen(0, '127.0.0.1', resolveListen))
    const targetAddress = target.address()
    const targetPort = typeof targetAddress === 'object' && targetAddress ? targetAddress.port : 0
    activeClosers.push(() => new Promise(resolveClose => target.close(() => resolveClose())))

    const redirector = http.createServer((_request, response) => {
      response.writeHead(302, { location: `http://127.0.0.1:${targetPort}/api/health` })
      response.end()
    })
    await new Promise<void>(resolveListen => redirector.listen(0, '127.0.0.1', resolveListen))
    const redirectAddress = redirector.address()
    const redirectPort = typeof redirectAddress === 'object' && redirectAddress ? redirectAddress.port : 0
    activeClosers.push(() => new Promise(resolveClose => redirector.close(() => resolveClose())))

    // 阳性对照：目标本身可达且返回 200。
    const control = await launcher.probeHealth(targetPort)
    expect(control).toMatchObject({ responded: true, refused: false, status: 200 })
    expect(targetHits).toBe(1)

    const probe = await launcher.probeHealth(redirectPort)
    expect(probe.responded).toBe(false)
    expect(probe.refused).toBe(false)
    expect(targetHits).toBe(1)
  }, 30_000)

  it('only accepts health identity over HTTP 200: the same body on a 500 never confirms', async () => {
    // 直接以 500 状态运行夹具服务：健康端点返回 200 身份语义由所有成功
    // launch 用例覆盖，这里证明 500 + 同样的身份内容不会通过确认。
    const root = await makeFixture()
    const dataDir = join(root, '数 据 dir')
    await mkdir(dataDir, { recursive: true })
    const port = await freePort()
    const readyFile = join(dataDir, 'ready.json')
    const runId = 'run-66666666-6666-6666-6666-666666666666'
    const child = spawn(process.execPath, [join(root, 'server', 'dist', 'index.js')], {
      env: {
        ...process.env,
        NODE_OPTIONS: '',
        PORT: String(port),
        TRAINER_RUN_ID: runId,
        TRAINER_READY_FILE: readyFile,
        FIXTURE_HEALTH_STATUS: '500',
      },
      stdio: 'ignore',
    })
    activeChildren.push(child)
    // 夹具在监听后才写 ready 文件，轮询等待而不是立刻读取。
    let ready: { pid: number, port: number }
    for (let attempt = 0; ; attempt++) {
      try {
        ready = JSON.parse(await readFile(readyFile, 'utf8')) as { pid: number, port: number }
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || attempt > 50) throw error
        await delay(100)
      }
    }
    expect(ready.port).toBe(port)
    expect(await launcher.confirmOwnedServer({ runId, pid: ready.pid, port })).toBe(false)
  }, 30_000)

  it('openURL survives a failing opener instead of crashing the launcher', async () => {
    const failingSpawn = () => {
      const fake = new EventEmitter() as EventEmitter & { unref(): void }
      fake.unref = () => {}
      // 模拟真实 spawn 行为：ENOENT 以异步 'error' 事件到达。
      // Regression: without an 'error' listener this escapes as an uncaught
      // exception and kills the launcher after the server already started.
      queueMicrotask(() => fake.emit('error', Object.assign(new Error('spawn fake ENOENT'), { code: 'ENOENT' })))
      return fake
    }
    await expect(launcher.openURL('http://127.0.0.1:9/', failingSpawn as never)).resolves.toBe(false)
  }, 30_000)
})

// ===== SETUP-01：保存选择的启动解析与受控重启监管模式 =====
// 夹具通达信目录满足 isTdxRootPath 判定（vipdoc/<市场>/lday 有 .day + T0002/hq_cache），
// 监管模式用冻结的 restart-plan 纯函数（vitest 直接加载 TS 源），不读取真实通达信。

const SETUP_OLD_RUN = 'run-11111111-1111-1111-1111-111111111111'
const SETUP_NEW_RUN = 'run-22222222-2222-2222-2222-222222222222'

const OLD_SERVER_FIXTURE = [
  "import http from 'node:http'",
  "const runId = process.env.OLD_RUN_ID ?? ''",
  'const port = Number(process.env.OLD_PORT ?? 0)',
  'const server = http.createServer((request, response) => {',
  "  const url = request.url ?? ''",
  "  if (url === '/api/health') {",
  "    response.writeHead(200, { 'content-type': 'application/json' })",
  "    response.end(JSON.stringify({ status: 'ok', runId, pid: process.pid }))",
  '    return',
  '  }',
  "  if (url === '/api/trainings/active') {",
  "    response.writeHead(200, { 'content-type': 'application/json' })",
  "    response.end(JSON.stringify({ training: null }))",
  '    return',
  '  }',
  "  if (url === '/api/setup/control/prepare') {",
  "    request.on('data', () => {})",
  "    request.on('end', () => {",
  "      response.writeHead(200, { 'content-type': 'application/json' })",
  "      response.end(JSON.stringify({ phase: 'prepared', runId }))",
  '    })',
  '    return',
  '  }',
  "  if (url === '/api/setup/control/shutdown') {",
  "    response.writeHead(202, { 'content-type': 'application/json' })",
  "    response.end(JSON.stringify({ phase: 'closing', runId }))",
  '    setTimeout(() => process.exit(0), 150)',
  '    return',
  '  }',
  '  response.writeHead(404)',
  "  response.end('old fixture')",
  '})',
  "server.listen(port, '127.0.0.1')",
  '',
].join('\n')

async function makeTdxDir(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), `tdx-${prefix}-`))
  activeRoots.add(root)
  await mkdir(join(root, 'vipdoc', 'sh', 'lday'), { recursive: true })
  await mkdir(join(root, 'T0002', 'hq_cache'), { recursive: true })
  await writeFile(join(root, 'vipdoc', 'sh', 'lday', 'sh600519.day'), Buffer.alloc(32))
  return root
}

function savedChoicePayload(root: string): string {
  return JSON.stringify({ version: 1, root, savedAt: '2026-09-29T10:00:00.000Z', inspectedAt: '2026-09-29T10:00:00.000Z' })
}

interface SupervisorAttempt {
  attemptId: string
  old: { runId: string, pid: number, port: number, databasePath: string, origin: string, dataDir: string }
  planned: { dataDir: string, databasePath: string, port: number, origin: string, tdxRoot: string, source: string }
  target: { runId: string, port: number, origin: string }
  previousSavedChoice: { version: number, root: string, savedAt: string, inspectedAt: string } | null
}

function buildSupervisorAttempt(parts: {
  dataDir: string
  databasePath: string
  port: number
  oldPid: number
  tdxRoot: string
  previousSavedChoice: SupervisorAttempt['previousSavedChoice']
}): SupervisorAttempt {
  const origin = `http://127.0.0.1:${parts.port}`
  return {
    attemptId: 'attempt-supervisor-1',
    old: {
      runId: SETUP_OLD_RUN,
      pid: parts.oldPid,
      port: parts.port,
      databasePath: parts.databasePath,
      origin,
      dataDir: parts.dataDir,
    },
    planned: {
      dataDir: parts.dataDir,
      databasePath: parts.databasePath,
      port: parts.port,
      origin,
      tdxRoot: parts.tdxRoot,
      source: 'explicit-env',
    },
    target: { runId: SETUP_NEW_RUN, port: parts.port, origin },
    previousSavedChoice: parts.previousSavedChoice,
  }
}

function supervisorTimeouts() {
  // 真实子进程时限：默认值外再留一倍余量——全量套件并行时本机可能重载，
  // 真实进程启动/退出会瞬时变慢；放宽的是等待预算，不放宽任何断言语义
  return { saveMs: 3_000, drainMs: 8_000, sigtermMs: 5_000, spawnMs: 12_000, healthMs: 12_000, restoreMs: 3_000 }
}

describe('SETUP-01 saved choice in launcher resolution', () => {
  it('resolveTdxWithSource uses only env, config, or saved choice', async () => {
    const envTdx = await makeTdxDir('env')
    const savedTdx = await makeTdxDir('saved')
    const dataDir = await mkdtemp(join(tmpdir(), 'resolve-data-'))
    activeRoots.add(dataDir)
    await writeFile(join(dataDir, 'saved-tdx-choice.json'), savedChoicePayload(savedTdx))

    expect(await launcher.resolveTdxWithSource({
      config: { tdxRoot: envTdx }, dataDir, env: { TDX_ROOT: envTdx },
    })).toMatchObject({ root: resolve(envTdx), source: 'env' })
    expect(await launcher.resolveTdxWithSource({
      config: { tdxRoot: envTdx }, dataDir, env: {},
    })).toMatchObject({ root: resolve(envTdx), source: 'explicit-config' })
    expect(await launcher.resolveTdxWithSource({
      config: { tdxRoot: null }, dataDir, env: {},
    })).toMatchObject({ root: resolve(savedTdx), source: 'saved-choice' })
    await rm(join(dataDir, 'saved-tdx-choice.json'))
    expect(await launcher.resolveTdxWithSource({
      config: { tdxRoot: null }, dataDir, env: {},
    })).toMatchObject({ root: null, source: null })
    expect(await launcher.resolveTdxWithSource({
      config: { tdxRoot: null }, dataDir, env: {},
    })).toMatchObject({ root: null, source: null })
  })

  it('ignores an invalid saved choice without falling back to a detected directory', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'resolve-invalid-'))
    activeRoots.add(dataDir)
    await writeFile(join(dataDir, 'saved-tdx-choice.json'), savedChoicePayload(join(dataDir, 'not-a-tdx')))
    expect(await launcher.resolveTdxWithSource({
      config: { tdxRoot: null }, dataDir, env: {},
    })).toMatchObject({ root: null, source: null })
  })

  it('launch leaves TDX unset when a default system candidate exists but was not selected', async () => {
    const root = await makeFixture()
    const programFiles = join(root, 'system')
    const candidate = join(programFiles, 'TongDaXin')
    await mkdir(join(candidate, 'vipdoc', 'sh', 'lday'), { recursive: true })
    await mkdir(join(candidate, 'T0002', 'hq_cache'), { recursive: true })
    await writeFile(join(candidate, 'vipdoc', 'sh', 'lday', 'sh600000.day'), 'fixture')
    const dataDir = join(root, 'data')
    const envFile = join(root, 'env-dump.json')
    await writeConfig(root, { port: await freePort(), dataDir })

    const result = await launchFixture(root, { FIXTURE_ENV_FILE: envFile, ProgramFiles: programFiles })
    expect(result.tdxRoot).toBeNull()
    const injected = JSON.parse(await readFile(envFile, 'utf8')) as { TDX_ROOT: string | null, TRAINER_TDX_SOURCE: string | null }
    expect(injected.TDX_ROOT).toBe('')
    expect(injected.TRAINER_TDX_SOURCE).toBe('')
  }, 30_000)

  it('launch adopts the saved choice, injects session env, and never leaks the control token', async () => {
    const root = await makeFixture()
    const savedTdx = await makeTdxDir('launch-saved')
    const dataDir = join(root, 'data dir with spaces')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'saved-tdx-choice.json'), savedChoicePayload(savedTdx))
    await writeConfig(root, { port: await freePort(), dataDir })
    const envFile = join(root, 'env-dump.json')
    const result = await launchFixture(root, { FIXTURE_ENV_FILE: envFile }, { configPath: join(root, 'trainer.config.json') })
    expect(result.tdxRoot).toBe(resolve(savedTdx))

    const recorded = JSON.parse(await readFile(stateFile(dataDir), 'utf8')) as { tdxRoot?: string }
    expect(recorded.tdxRoot).toBe(resolve(savedTdx))

    const injected = JSON.parse(await readFile(envFile, 'utf8')) as Record<string, string | null>
    expect(injected.TRAINER_TDX_SOURCE).toBe('saved-choice')
    expect(injected.TRAINER_DATA_DIR).toBe(dataDir)
    expect(String(injected.TRAINER_LAUNCHER_CJS ?? '')).toMatch(/launcher\.cjs$/)
    expect(injected.TDX_ROOT).toBe(resolve(savedTdx))
    expect(String(injected.TRAINER_CONTROL_TOKEN ?? '')).toMatch(/^ctr-/)

    const token = String(injected.TRAINER_CONTROL_TOKEN ?? 'ctr-')
    expect(await readFile(stateFile(dataDir), 'utf8')).not.toContain(token)
    expect(await readFile(join(dataDir, 'server.log'), 'utf8')).not.toContain(token)
  }, 30_000)
})

describe('SETUP-01 controlled restart supervisor', () => {
  it('reaches ready: drain, old exit, new run on the same port, bound health, state file', async () => {
    const root = await makeFixture()
    const tdx = await makeTdxDir('supervisor')
    const dataDir = join(root, 'restart data')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'saved-tdx-choice.json'), savedChoicePayload(tdx))
    const oldPort = await freePort()
    const oldServerPath = join(root, 'old-server.mjs')
    await writeFile(oldServerPath, OLD_SERVER_FIXTURE)
    const oldChild = spawn(process.execPath, [oldServerPath], {
      env: { ...process.env, NODE_OPTIONS: '', OLD_RUN_ID: SETUP_OLD_RUN, OLD_PORT: String(oldPort) },
      stdio: 'ignore',
    })
    activeChildren.push(oldChild)
    for (let attempt = 0; attempt < 100; attempt++) {
      const probe = await launcher.probeHealth(oldPort, { timeoutMs: 400 })
      if (launcher.probeMatchesState(probe, { runId: SETUP_OLD_RUN, pid: oldChild.pid ?? 0 })) break
      await delay(60)
    }

    const attempt = buildSupervisorAttempt({
      dataDir,
      databasePath: join(dataDir, 'trainer.sqlite'),
      port: oldPort,
      oldPid: oldChild.pid ?? 0,
      tdxRoot: tdx,
      previousSavedChoice: null,
    })
    const attemptPath = join(dataDir, 'setup-restart-attempt.json')
    await writeFile(attemptPath, JSON.stringify({ version: 1, appId: launcher.APP_ID, createdAt: '2026-09-29T10:00:00.000Z', ...attempt }))

    const planModule = await import('../../server/src/setup/restart-plan.js')
    const result = await launcher.runSetupRestartAttempt({
      root,
      attemptPath,
      env: { ...process.env, NODE_OPTIONS: '', TDX_ROOT: '', TRAINER_CONTROL_TOKEN: 'ctr-supervisor-test' },
      planModule,
      timeouts: supervisorTimeouts(),
      pollDelayMs: 40,
    })
    expect(result.ready).toBe(true)
    expect(result.phase).toBe('ready')

    const recorded = JSON.parse(await readFile(stateFile(dataDir), 'utf8')) as { runId: string, pid: number, port: number, tdxRoot: string }
    expect(recorded.runId).toBe(SETUP_NEW_RUN)
    expect(recorded.port).toBe(oldPort)
    expect(recorded.tdxRoot).toBe(resolve(tdx))
    activeServers.push({ pid: recorded.pid, port: recorded.port, runId: recorded.runId, healthDelayMs: 0 })
    expect(await launcher.confirmOwnedServer(recorded)).toBe(true)

    await expect(readFile(attemptPath)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(dataDir, 'saved-tdx-choice.json'), 'utf8')).toBe(savedChoicePayload(tdx))
    const status = JSON.parse(await readFile(join(dataDir, 'setup-restart-status.json'), 'utf8')) as { done: boolean, phase: string }
    expect(status.done).toBe(true)
    expect(status.phase).toBe('ready')
    expect(JSON.stringify(status)).not.toContain('ctr-supervisor-test')

    await writeConfig(root, { port: oldPort, dataDir })
    const relaunch = await launcher.launch({
      root,
      openBrowser: false,
      env: { ...process.env, NODE_OPTIONS: '', TDX_ROOT: '', TRAINER_DB: '' },
      startTimeoutMs: 10_000,
      lockWaitMs: 4_000,
    })
    expect(relaunch.reused).toBe(true)
    expect(relaunch.runId).toBe(SETUP_NEW_RUN)
    activeServers.push({ pid: relaunch.pid, port: relaunch.port, runId: relaunch.runId, healthDelayMs: 0 })
  }, 60_000)

  // V1.2.7 回归：真实链路（服务端 spawn → CLI 参数 → main → runSetupRestartAttempt）此前从未被
  // 测试覆盖——main() 传 restartAttemptPath 而函数读 attemptPath 的字段名断链导致 supervisor
  // 启动即崩、状态永远停在 preflight（真实包首配"重启确认超时"根因）。以下两例走真实 CLI 装配层。
  it('CLI assembly: --setup-restart-attempt reaches ready through main()', async () => {
    const root = await makeFixture()
    const tdx = await makeTdxDir('supervisor-cli')
    const dataDir = join(root, 'restart data cli')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'saved-tdx-choice.json'), savedChoicePayload(tdx))
    const oldPort = await freePort()
    const oldServerPath = join(root, 'old-server.mjs')
    await writeFile(oldServerPath, OLD_SERVER_FIXTURE)
    const oldChild = spawn(process.execPath, [oldServerPath], {
      env: { ...process.env, NODE_OPTIONS: '', OLD_RUN_ID: SETUP_OLD_RUN, OLD_PORT: String(oldPort) },
      stdio: 'ignore',
    })
    activeChildren.push(oldChild)
    for (let probe = 0; probe < 100; probe++) {
      const health = await launcher.probeHealth(oldPort, { timeoutMs: 400 })
      if (launcher.probeMatchesState(health, { runId: SETUP_OLD_RUN, pid: oldChild.pid ?? 0 })) break
      await delay(60)
    }
    const attempt = buildSupervisorAttempt({
      dataDir, databasePath: join(dataDir, 'trainer.sqlite'), port: oldPort,
      oldPid: oldChild.pid ?? 0, tdxRoot: tdx, previousSavedChoice: null,
    })
    const attemptPath = join(dataDir, 'setup-restart-attempt.json')
    await writeFile(attemptPath, JSON.stringify({ version: 1, appId: launcher.APP_ID, createdAt: '2026-10-03T10:00:00.000Z', ...attempt }))

    const cli = spawn(process.execPath, [launcherCliPath, '--root', root, '--setup-restart-attempt', attemptPath], {
      env: { ...process.env, NODE_OPTIONS: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    activeChildren.push(cli)
    let stdout = ''
    cli.stdout.on('data', chunk => { stdout += String(chunk) })
    cli.stderr.on('data', chunk => { stdout += String(chunk) })
    const exitCode = await new Promise<number>(resolve => cli.once('exit', code => resolve(code ?? -1)))
    expect(exitCode).toBe(0)
    expect(stdout).toContain('受控重启完成')

    const recorded = JSON.parse(await readFile(stateFile(dataDir), 'utf8')) as { runId: string, pid: number, port: number }
    expect(recorded.runId).toBe(SETUP_NEW_RUN)
    expect(recorded.port).toBe(oldPort)
    activeServers.push({ pid: recorded.pid, port: recorded.port, runId: recorded.runId, healthDelayMs: 0 })
    const status = JSON.parse(await readFile(join(dataDir, 'setup-restart-status.json'), 'utf8')) as { done: boolean, phase: string }
    expect(status.done).toBe(true)
    expect(status.phase).toBe('ready')
  }, 120_000)

  it('CLI assembly: early supervisor failure writes a terminal status instead of leaving preflight forever', async () => {
    const root = await makeFixture()
    const dataDir = join(root, 'restart data cli-fail')
    await mkdir(dataDir, { recursive: true })
    // 缺 planned 段：readAttemptFile 校验失败在抢锁/触碰任何服务之前抛出
    await writeFile(join(dataDir, 'setup-restart-attempt.json'), JSON.stringify({
      version: 1, appId: launcher.APP_ID, attemptId: 'attempt-cli-fail-1',
      createdAt: '2026-10-03T10:00:00.000Z',
      old: { runId: SETUP_OLD_RUN, pid: 1, port: 8787, databasePath: join(dataDir, 'trainer.sqlite'), origin: 'http://127.0.0.1:8787', dataDir },
    }))
    const cli = spawn(process.execPath, [launcherCliPath, '--root', root, '--setup-restart-attempt', join(dataDir, 'setup-restart-attempt.json')], {
      env: { ...process.env, NODE_OPTIONS: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    activeChildren.push(cli)
    const exitCode = await new Promise<number>(resolve => cli.once('exit', code => resolve(code ?? -1)))
    expect(exitCode).toBe(1)
    // main 兜底把磁盘状态写成终态：页面拿到明确失败原因，不再无限等待 preflight
    const status = JSON.parse(await readFile(join(dataDir, 'setup-restart-status.json'), 'utf8')) as { done: boolean, phase: string, reason: string }
    expect(status.done).toBe(true)
    expect(status.phase).toBe('failed')
    expect(status.reason).toContain('重新打开训练器')
  }, 60_000)

  it('restores the previous saved choice and rolls back when the new run never becomes healthy', async () => {
    const root = await makeFixture()
    const tdx = await makeTdxDir('rollback')
    const dataDir = join(root, 'rollback data')
    await mkdir(dataDir, { recursive: true })
    const previous = { version: 1, root: 'D:\\old_tdx', savedAt: '2026-09-28T10:00:00.000Z', inspectedAt: '2026-09-28T10:00:00.000Z' }
    await writeFile(join(dataDir, 'saved-tdx-choice.json'), savedChoicePayload(tdx))
    const deadOldPid = deadPid()
    const attempt = buildSupervisorAttempt({
      dataDir,
      databasePath: join(dataDir, 'trainer.sqlite'),
      port: await freePort(),
      oldPid: deadOldPid,
      tdxRoot: tdx,
      previousSavedChoice: previous,
    })
    const attemptPath = join(dataDir, 'setup-restart-attempt.json')
    await writeFile(attemptPath, JSON.stringify({ version: 1, appId: launcher.APP_ID, createdAt: '2026-09-29T10:00:00.000Z', ...attempt }))

    let oldAlive = true
    const fetchImpl = async (url: string | URL) => {
      const target = String(url)
      if (target.endsWith('/api/trainings/active')) return { responded: true, status: 200, json: { training: null } }
      if (target.endsWith('/control/prepare')) return { responded: true, status: 200, json: { phase: 'prepared' } }
      if (target.endsWith('/control/shutdown')) {
        queueMicrotask(() => { oldAlive = false })
        return { responded: true, status: 202, json: { phase: 'closing' } }
      }
      return { responded: false, reason: `unexpected fetch ${target}` }
    }
    const probeImpl = async () => (oldAlive
      ? { responded: true, refused: false, status: 200, json: { status: 'ok', runId: SETUP_OLD_RUN, pid: deadOldPid } }
      : { responded: false, refused: true })
    const fakeChild = Object.assign(new EventEmitter(), {
      pid: 4_242_424,
      unref() {},
      exitCode: null,
      signalCode: null,
    }) as unknown as ChildProcess & { kill(): void }
    fakeChild.kill = () => { fakeChild.emit('exit', null, 'SIGKILL') }
    const spawned: Array<{ env: Record<string, unknown>, script: string }> = []
    const spawnImpl = (_node: string, args: string[], opts: { env?: Record<string, unknown> }) => {
      spawned.push({ env: opts.env ?? {}, script: String(args[1]) })
      return fakeChild
    }

    const planModule = await import('../../server/src/setup/restart-plan.js')
    const result = await launcher.runSetupRestartAttempt({
      root,
      attemptPath,
      env: { ...process.env, NODE_OPTIONS: '', TRAINER_CONTROL_TOKEN: 'ctr-rollback' },
      planModule,
      timeouts: { saveMs: 500, drainMs: 1_000, sigtermMs: 600, spawnMs: 700, healthMs: 700, restoreMs: 1_000 },
      pollDelayMs: 25,
      probeHealthImpl: probeImpl,
      fetchImpl,
      spawnImpl,
      pidAliveImpl: () => oldAlive,
    })
    expect(result.ready).toBe(false)
    expect(result.phase).toBe('rolled-back')

    expect(JSON.parse(await readFile(join(dataDir, 'saved-tdx-choice.json'), 'utf8'))).toEqual(previous)
    await expect(readFile(stateFile(dataDir))).rejects.toMatchObject({ code: 'ENOENT' })
    const status = JSON.parse(await readFile(join(dataDir, 'setup-restart-status.json'), 'utf8')) as { done: boolean, phase: string }
    expect(status.done).toBe(true)
    expect(status.phase).toBe('rolled-back')
    await expect(readFile(attemptPath)).rejects.toMatchObject({ code: 'ENOENT' })

    expect(spawned.length).toBeGreaterThanOrEqual(1)
    const injected = spawned[0].env
    expect(injected.TRAINER_RUN_ID).toBe(SETUP_NEW_RUN)
    expect(injected.TDX_ROOT).toBe(resolve(tdx))
    expect(injected.TRAINER_TDX_SOURCE).toBe('saved-choice')
    expect(injected.PORT).toBe(String(attempt.planned.port))
    // 新服务经环境继承控制令牌（未来重启仍可用）；令牌不得落入任何落盘文件（上方已断言）
    expect(injected.TRAINER_CONTROL_TOKEN).toBe('ctr-rollback')
  }, 30_000)

  it('refuses a malformed attempt file instead of guessing', async () => {
    const root = await makeFixture()
    const dataDir = join(root, 'bad attempt')
    await mkdir(dataDir, { recursive: true })
    const attemptPath = join(dataDir, 'setup-restart-attempt.json')
    await writeFile(attemptPath, JSON.stringify({ version: 1, appId: 'other-app' }))
    const planModule = await import('../../server/src/setup/restart-plan.js')
    await expect(launcher.runSetupRestartAttempt({ root, attemptPath, planModule, env: { ...process.env, NODE_OPTIONS: '' } }))
      .rejects.toThrow(/restart attempt file is malformed|appId/)
  }, 30_000)
})

describe('REL-LAUNCH-UX-01 stop semantics honesty', () => {
  it('--stop usage declares emergency force-stop and points to the in-app exit', () => {
    const usage = launcher.usage()
    expect(usage).toContain('应急强制结束')
    expect(usage).toContain('退出训练器')
  })
})
