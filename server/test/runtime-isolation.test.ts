import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../src/config.js'
import { resolveConfig } from 'vite'
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// 满载时真实子进程/清理可能超过默认 15s；只放宽预算，断言不变。
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 })

const roots: string[] = []
const activeServers: { stop(): Promise<void> }[] = []
const activeCommands: { stop(): Promise<void> }[] = []
async function temporaryRoot() {
  const root = await mkdtemp(join(tmpdir(), 'trainer-runtime-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  vi.unstubAllEnvs()
  for (const command of activeCommands.splice(0)) await command.stop()
  for (const server of activeServers.splice(0)) await server.stop()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function projectFixture() {
  const root = await temporaryRoot()
  await mkdir(join(root, 'server'))
  await mkdir(join(root, 'web', 'dist'), { recursive: true })
  await Promise.all([
    cp(resolve('server/src'), join(root, 'server/src'), { recursive: true }),
    cp(resolve('server/tsconfig.json'), join(root, 'server/tsconfig.json')),
    cp(resolve('tsconfig.json'), join(root, 'tsconfig.json')),
    cp(resolve('web/vite.config.ts'), join(root, 'web/vite.config.ts')),
    symlink(resolve('node_modules'), join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir'),
    writeFile(join(root, 'package.json'), '{"type":"module"}'),
    writeFile(join(root, 'web/index.html'), '<!doctype html><html><body>Isolated fixture</body></html>'),
    writeFile(join(root, 'web/dist/personal-marker.txt'), 'existing production build'),
  ])
  return root
}

async function hotSwitchFixture() {
  const root = await temporaryRoot()
  const dataDir = join(root, 'run-data')
  const tdxRoot = join(root, 'tdx-snapshot')
  await mkdir(join(tdxRoot, 'vipdoc', 'sh', 'lday'), { recursive: true })
  await mkdir(join(tdxRoot, 'T0002', 'hq_cache'), { recursive: true })
  await mkdir(dataDir, { recursive: true })
  const day = Buffer.alloc(32)
  day.writeInt32LE(20260916, 0); day.writeInt32LE(1500, 4); day.writeInt32LE(1520, 8)
  day.writeInt32LE(1490, 12); day.writeInt32LE(1510, 16); day.writeFloatLE(1000, 20); day.writeInt32LE(100, 24)
  await writeFile(join(tdxRoot, 'vipdoc', 'sh', 'lday', 'sh600519.day'), day)
  await writeFile(join(dataDir, 'saved-tdx-choice.json'), JSON.stringify({
    version: 1, root: tdxRoot, savedAt: '2026-11-26T00:00:00.000Z', inspectedAt: '2026-11-26T00:00:00.000Z',
  }))
  return { root, dataDir, tdxRoot }
}
describe('isolated runtime configuration', () => {
  it('refuses an identified run without every explicit writable path', async () => {
    vi.stubEnv('TRAINER_RUN_ID', 'test-run')
    vi.stubEnv('TRAINER_DB', '')
    vi.stubEnv('TRAINER_STATIC_DIR', '')
    vi.stubEnv('TRAINER_READY_FILE', '')
    await expect(loadConfig()).rejects.toThrow(/TRAINER_DB/)
  })

  it('does not autodiscover a personal market-data root for an unconfigured isolated run', async () => {
    const root = await temporaryRoot()
    vi.stubEnv('TRAINER_RUN_ID', 'test-run')
    vi.stubEnv('TRAINER_DB', join(root, 'isolated.sqlite'))
    vi.stubEnv('TRAINER_STATIC_DIR', join(root, 'web'))
    vi.stubEnv('TRAINER_READY_FILE', join(root, 'ready.json'))
    vi.stubEnv('TDX_ROOT', '')
    vi.stubEnv('PORT', '0')
    expect(await loadConfig()).toMatchObject({ port: 0, tdxRoot: null })
  })

  it('loads a saved data root for a hot-switch preview without scanning personal directories', async () => {
    const { root, dataDir, tdxRoot } = await hotSwitchFixture()
    vi.stubEnv('TRAINER_RUN_ID', 'hot-switch-run')
    vi.stubEnv('TRAINER_DB', join(root, 'hot.sqlite'))
    vi.stubEnv('TRAINER_STATIC_DIR', join(root, 'web'))
    vi.stubEnv('TRAINER_READY_FILE', join(root, 'ready.json'))
    vi.stubEnv('TRAINER_DATA_DIR', dataDir)
    vi.stubEnv('TRAINER_TDX_HOT_SWITCH', '1')
    vi.stubEnv('TDX_ROOT', '')
    vi.stubEnv('PORT', '0')
    expect(await loadConfig()).toMatchObject({
      port: 0, tdxRoot, tdxSource: 'saved-choice', tdxHotSwitch: true, dataDir,
    })
  })

  it('requires an explicit writable data directory for a hot-switch preview', async () => {
    vi.stubEnv('TRAINER_RUN_ID', 'hot-switch-run')
    vi.stubEnv('TRAINER_DB', join(await temporaryRoot(), 'hot.sqlite'))
    vi.stubEnv('TRAINER_STATIC_DIR', join(await temporaryRoot(), 'web'))
    vi.stubEnv('TRAINER_READY_FILE', join(await temporaryRoot(), 'ready.json'))
    vi.stubEnv('TRAINER_DATA_DIR', '')
    vi.stubEnv('TRAINER_TDX_HOT_SWITCH', '1')
    await expect(loadConfig()).rejects.toThrow(/TRAINER_DATA_DIR/)
  })
})
describe('runtime namespaces', () => {
  it('allocates concurrent manifests and ignores inherited writable paths', async () => {
    const { createRun, readRun, runEnv } = await import('../../scripts/runtime/run.js')
    const root = await temporaryRoot()
    vi.stubEnv('TRAINER_DB', join(root, 'personal.sqlite'))
    vi.stubEnv('TRAINER_STATIC_DIR', join(root, 'production-dist'))
    vi.stubEnv('PORT', '8787')
    const [one, two] = await Promise.all([createRun(root, 'journey'), createRun(root, 'journey')])
    expect(one.runDir).not.toBe(two.runDir)
    expect(one.databasePath).not.toBe(two.databasePath)
    expect(one.webDir).not.toBe(two.webDir)
    expect(await readRun(one.manifestPath)).toEqual(one)
    expect(runEnv(one)).toMatchObject({
      TRAINER_DB: join(one.runDir, 'trainer.sqlite'), TRAINER_STATIC_DIR: join(one.runDir, 'web'),
      PORT: '0', HOST: '127.0.0.1', OPEN_BROWSER: '0', TRAINER_RUN_ID: one.runId,
    })
    one.port = 43123
    one.baseURL = 'http://127.0.0.1:43123'
    expect(runEnv(one).TRAINER_BASE_URL).toBe('http://127.0.0.1:43123')
  })

  it('seeds and re-reads a hot-switch run without changing journey defaults', async () => {
    const { createRun, readRun, runEnv } = await import('../../scripts/runtime/run.js')
    const { root, tdxRoot } = await hotSwitchFixture()
    const run = await createRun(root, 'dev', { tdxRoot, tdxHotSwitch: true })
    expect(run.tdxHotSwitch).toBe(true)
    expect(await readRun(run.manifestPath)).toMatchObject({ tdxHotSwitch: true, tdxRoot })
    const env = runEnv(run)
    expect(env).toMatchObject({ TRAINER_DATA_DIR: run.runDir, TRAINER_TDX_HOT_SWITCH: '1', TDX_ROOT: '' })
    const stored = JSON.parse(await readFile(join(run.runDir, 'saved-tdx-choice.json'), 'utf8')) as { root: string }
    expect(stored.root).toBe(tdxRoot)
    const plain = await createRun(root, 'journey')
    expect(runEnv(plain).TDX_ROOT).not.toBe(undefined)
    expect(runEnv(plain).TRAINER_TDX_HOT_SWITCH).toBeUndefined()
  })
  it('rejects manifests whose writable paths escape their run directory', async () => {
    const { createRun, readRun } = await import('../../scripts/runtime/run.js')
    const root = await temporaryRoot()
    const run = await createRun(root, 'verify')
    await writeFile(run.manifestPath, JSON.stringify({ ...run, databasePath: join(root, 'personal.sqlite') }))
    await expect(readRun(run.manifestPath)).rejects.toThrow(/databasePath/)
  })

  it('rejects a junction that aliases a run output to an external directory', async () => {
    const { createRun, readRun } = await import('../../scripts/runtime/run.js')
    const root = await temporaryRoot()
    const run = await createRun(root, 'verify')
    const external = await temporaryRoot()
    await rm(run.webDir, { recursive: true, force: true })
    await symlink(external, run.webDir, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(readRun(run.manifestPath)).rejects.toThrow(/webDir|outside|symlink/i)
  })

  it('rejects a run directory junction that aliases a different run namespace', async () => {
    const { createRun, readRun, startServer } = await import('../../scripts/runtime/run.js')
    const root = await temporaryRoot()
    const one = await createRun(root, 'verify')
    const two = await createRun(root, 'verify')
    await rm(one.runDir, { recursive: true, force: true })
    await symlink(two.runDir, one.runDir, process.platform === 'win32' ? 'junction' : 'dir')
    await writeFile(two.manifestPath, JSON.stringify(one))
    await expect(readRun(one.manifestPath)).rejects.toThrow(/manifestPath|runDir|outside|symlink/i)
    await expect(startServer(one)).rejects.toThrow(/runDir|outside|symlink/i)
  })

  it('keeps unscoped journey builds out of the production asset directory', async () => {
    vi.stubEnv('TRAINER_STATIC_DIR', '')
    const config = await resolveConfig({ configFile: resolve('web/vite.config.ts'), mode: 'journey' }, 'build')
    expect(resolve(config.root, config.build.outDir)).toBe(resolve('web/dist-journey'))
    expect(config.server.strictPort).toBe(true)
  })
})

describe('runtime processes', () => {
  it('retries a transient health connection failure within the owned startup deadline', async () => {
    const { createRun, startServer } = await import('../../scripts/runtime/run.js')
    const run = await createRun(await temporaryRoot(), 'verify')
    await writeFile(join(run.serverDir, 'index.js'), `
      const fs = require('node:fs');
      const server = require('node:http').createServer((req,res) => {
        res.setHeader('content-type','application/json');
        res.end(JSON.stringify({status:'ok',runId:process.env.TRAINER_RUN_ID,pid:process.pid}));
      });
      server.listen(0,'127.0.0.1',()=>{
        const port=server.address().port;
        fs.writeFileSync(process.env.TRAINER_READY_FILE,JSON.stringify({runId:process.env.TRAINER_RUN_ID,pid:process.pid,port,baseURL:'http://127.0.0.1:'+port}));
      });
      process.on('message',()=>server.close(()=>process.exit(0)));
    `)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(
      new TypeError('fetch failed', { cause: Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }) }),
    )
    try {
      const server = await startServer(run, { timeoutMs: 2000 })
      activeServers.push(server)
      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect((await fetch(`${run.baseURL}/api/health`)).status).toBe(200)
    } finally { fetchSpy.mockRestore() }
  })

  it('rejects another process readiness record before contacting its service', async () => {
    const { createRun, startServer } = await import('../../scripts/runtime/run.js')
    const run = await createRun(await temporaryRoot(), 'verify')
    const script = `const fs = require('node:fs'); fs.writeFileSync(process.env.TRAINER_READY_FILE, JSON.stringify({runId: 'wrong-run', pid: process.pid, port: 1, baseURL: 'http://127.0.0.1:1'})); process.on('message', () => process.exit(0));`
    await writeFile(join(run.serverDir, 'index.js'), script)
    await expect(startServer(run)).rejects.toThrow(/readiness identity/)
    await expect(readFile(run.readyFile)).rejects.toThrow()
  })

  it('cancels an owned child command and preserves its failure log', async () => {
    const { createRun, runNode } = await import('../../scripts/runtime/run.js')
    const run = await createRun(await temporaryRoot(), 'verify')
    const controller = new AbortController()
    const reason = new Error('abort requested')
    const logPath = join(run.artifactsDir, 'cancel.log')
    const pidPath = join(run.artifactsDir, 'command-pids.json')
    const grandchildReady = join(run.artifactsDir, 'grandchild.ready')
    const grandchildScript = `require('node:fs').writeFileSync(${JSON.stringify(grandchildReady)}, String(process.pid));setInterval(() => {},1000)`
    const script = [
      'const { spawn } = require("node:child_process")',
      // Detached matches the legacy launcher service and survives a root-only kill.
      `const child = spawn(process.execPath, ['-e', ${JSON.stringify(grandchildScript)}], { cwd: process.env.TRAINER_VERIFY_DIR, detached: true, windowsHide: true, stdio: 'ignore' })`,
      `require('node:fs').writeFileSync(${JSON.stringify(pidPath)}, JSON.stringify({ parent: process.pid, grandchild: child.pid }))`,
      'console.log("child alive");setInterval(() => {},1000)',
    ].join('\n')
    // A separate sibling must survive cancellation of the command's tree.
    const sentinel = spawn(process.execPath, ['-e', 'setInterval(() => {},1000)'], { cwd: run.root, windowsHide: true, stdio: 'ignore' })
    const sentinelClosed = new Promise<void>(resolve => sentinel.once('close', () => resolve()))
    const ownedPids = new Set<number>(sentinel.pid ? [sentinel.pid] : [])
    const alive = (pid: number) => {
      try { process.kill(pid, 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' }
    }
    const readPids = async () => {
      const pids = JSON.parse(await readFile(pidPath, 'utf8')) as { parent: number; grandchild: number }
      for (const pid of [pids.parent, pids.grandchild]) if (Number.isInteger(pid) && pid > 0) ownedPids.add(pid)
      return pids
    }
    const running = runNode(run, ['-e', script], 'cancel.log', { signal: controller.signal })
    running.catch(() => {})
    let cleanup: Promise<void> | undefined
    const stop = () => cleanup ??= (async () => {
      if (!controller.signal.aborted) controller.abort(new Error('test cleanup'))
      await running.catch(() => {})
      await readPids().catch(() => {})
      for (const pid of ownedPids) if (alive(pid)) { try { process.kill(pid, 'SIGKILL') } catch { /* already exited */ } }
      const deadline = Date.now() + 5_000
      while ([...ownedPids].some(alive) && Date.now() < deadline) await delay(25)
      if ([...ownedPids].some(alive)) throw new Error('Owned cancellation fixture did not exit during cleanup')
      const closed = await Promise.race([sentinelClosed.then(() => true), delay(5_000).then(() => false)])
      if (!closed) throw new Error('Owned cancellation sentinel did not close during cleanup')
    })()
    // Vitest timeouts do not cancel an in-flight Promise. Drain it before rm.
    activeCommands.push({ stop })
    try {
      const deadline = Date.now() + 8_000
      while (Date.now() < deadline) {
        if ((await readFile(logPath, 'utf8').catch(() => '')).includes('child alive')
          && await readFile(grandchildReady, 'utf8').catch(() => '')) break
        await delay(25)
      }
      expect(await readFile(logPath, 'utf8')).toContain('child alive')
      const pids = await readPids()
      expect(Number.isInteger(pids.parent) && pids.parent > 0).toBe(true)
      expect(Number.isInteger(pids.grandchild) && pids.grandchild > 0).toBe(true)
      expect(alive(pids.parent)).toBe(true)
      expect(alive(pids.grandchild)).toBe(true)
      expect(sentinel.pid && alive(sentinel.pid)).toBe(true)
      const cancelledAt = Date.now()
      controller.abort(reason)
      await expect(running).rejects.toThrow(/abort/i)
      await expect(running).rejects.toBe(reason)
      expect(await readFile(logPath, 'utf8')).toContain('child alive')
      expect(alive(pids.parent), 'owned parent must exit before cancellation returns').toBe(false)
      expect(alive(pids.grandchild), 'owned grandchild must exit before cancellation returns').toBe(false)
      expect(sentinel.pid && alive(sentinel.pid), 'tree-external sibling must survive').toBe(true)
      await rm(run.runDir, { recursive: true })
      await expect(access(run.runDir)).rejects.toMatchObject({ code: 'ENOENT' })
      console.info('Owned cancellation receipt:', { pids, elapsedMs: Date.now() - cancelledAt, logRetained: true, directoryReleased: true, sentinelAlive: true })
    } catch (error) {
      if (!controller.signal.aborted) controller.abort(new Error('test cleanup'))
      const failure = await running.catch(reason => reason)
      const cleanupError = failure instanceof Error && 'cleanupError' in failure ? failure.cleanupError : undefined
      const log = await readFile(logPath, 'utf8').catch(() => '')
      console.error('Owned command cancellation diagnostics:', { failure, cleanupError, log })
      throw error
    } finally {
      if (!controller.signal.aborted) controller.abort(new Error('test cleanup'))
      await running.catch(() => {})
      await stop()
    }
  // 8s readiness + 20s taskkill + two 5s close checks + assertion margin.
  }, 45_000)

  it('builds and serves two concurrent runs without replacing production assets or sharing ports/databases', async () => {
    const { createRun, buildRun, startServer, readRun } = await import('../../scripts/runtime/run.js')
    const root = await projectFixture()
    const runs = await Promise.all([createRun(root, 'journey'), createRun(root, 'dev')])
    await Promise.all(runs.map((run, i) => buildRun(run, i === 0 ? 'journey' : 'production')))
    for (const run of runs) {
      expect(await readFile(join(run.webDir, 'index.html'), 'utf8')).toContain('Isolated fixture')
      expect(await readFile(join(run.serverDir, 'index.js'), 'utf8')).toContain('Fastify')
    }
    expect(await readFile(join(root, 'web/dist/personal-marker.txt'), 'utf8')).toBe('existing production build')
    const servers = await Promise.all(runs.map(async run => {
      const server = await startServer(run)
      activeServers.push(server)
      return server
    }))
    expect(servers[0].run.port).toBeGreaterThan(0)
    expect(servers[0].run.port).not.toBe(servers[1].run.port)
    for (const { run } of servers) {
      expect(await (await fetch(`${run.baseURL}/api/health`)).json()).toMatchObject({ status: 'ok', runId: run.runId })
      expect(await (await fetch(run.baseURL!)).text()).toContain('Isolated fixture')
      expect((await readFile(run.databasePath)).length).toBeGreaterThan(0)
      expect((await readRun(run.manifestPath)).port).toBe(run.port)
    }
    const databases = runs.map(run => new DatabaseSync(run.databasePath))
    try {
      databases[0].prepare('INSERT INTO settings(key,value) VALUES (?,?)').run('isolation-probe', 'first run only')
      expect(databases[1].prepare('SELECT value FROM settings WHERE key = ?').get('isolation-probe')).toBeUndefined()
    } finally { for (const database of databases) database.close() }
    await servers[0].stop()
    await expect(fetch(`${runs[0].baseURL}/api/health`)).rejects.toThrow()
    expect((await fetch(`${runs[1].baseURL}/api/health`)).status).toBe(200)
  }, 60_000)

  it('fails promptly on early server exit and retains its diagnostic log', async () => {
    const { createRun, startServer } = await import('../../scripts/runtime/run.js')
    const run = await createRun(await temporaryRoot(), 'verify')
    await writeFile(join(run.serverDir, 'index.js'), 'console.error("startup sentinel"); process.exit(9)')
    await expect(startServer(run)).rejects.toThrow(/exited.*9|startup sentinel/)
    expect(await readFile(join(run.artifactsDir, 'server.log'), 'utf8')).toContain('startup sentinel')
  })

  it('terminates a server that never becomes ready', async () => {
    const { createRun, startServer } = await import('../../scripts/runtime/run.js')
    const run = await createRun(await temporaryRoot(), 'verify')
    const pidFile = join(run.artifactsDir, 'child.pid')
    await writeFile(join(run.serverDir, 'index.js'), `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`)
    await expect(startServer(run, { timeoutMs: 600 })).rejects.toThrow(/timed out/i)
    const pid = Number(await readFile(pidFile, 'utf8'))
    expect(() => process.kill(pid, 0)).toThrow()
  }, 15_000)
})

describe('runtime CLI', () => {
  it('builds an isolated journey through the CLI and returns its manifest', async () => {
    const { runRuntime } = await import('../../scripts/runtime.js')
    const { readRun } = await import('../../scripts/runtime/run.js')
    const root = await projectFixture()
    const manifestPath = await runRuntime(root, ['build-journey'])
    const run = await readRun(manifestPath)
    expect(run.mode).toBe('journey')
    expect(await readFile(join(run.webDir, 'index.html'), 'utf8')).toContain('Isolated fixture')
    expect(await readFile(join(root, 'web/dist/personal-marker.txt'), 'utf8')).toBe('existing production build')
  }, 30_000)

  it('retains evidence and releases the server when the browser command fails', async () => {
    const { runRuntime } = await import('../../scripts/runtime.js')
    const { readRun } = await import('../../scripts/runtime/run.js')
    const { SNAPSHOT_FILES } = await import('../../scripts/runtime/snapshot.js')
    const root = await projectFixture()
    const source = join(root, 'source-tdx')
    for (const path of SNAPSHOT_FILES) {
      const destination = join(source, path)
      await mkdir(resolve(destination, '..'), { recursive: true })
      const bytes = Buffer.alloc(path.endsWith('.day') ? 32 : 8)
      if (path.endsWith('.day')) bytes.writeUInt32LE(20260901)
      await writeFile(destination, bytes)
    }
    vi.stubEnv('TDX_ROOT', source)
    await expect(runRuntime(root, ['journey', '--unknown-trainer-option'])).rejects.toThrow(/Command exited/)
    const [id] = await readdir(join(root, '.runs'))
    const run = await readRun(join(root, '.runs', id, 'manifest.json'))
    expect(await readFile(join(run.artifactsDir, 'journey.log'), 'utf8')).toContain('unknown option')
    await expect(readFile(run.readyFile)).rejects.toThrow()
    await expect(fetch(`${run.baseURL}/api/health`)).rejects.toThrow()
  }, 30_000)
})
