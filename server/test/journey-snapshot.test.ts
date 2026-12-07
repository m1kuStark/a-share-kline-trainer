import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile, access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import * as discovery from '../../server/src/tdx/discover.js'
import * as managed from '../../scripts/runtime/run.js'
import { createRun, readRun, runEnv } from '../../scripts/runtime/run.js'
import { runRuntime } from '../../scripts/runtime.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { localTdxCandidates, prepareJourneySnapshot, snapshotTdx, SNAPSHOT_FILES } from '../../scripts/runtime/snapshot.js'

let root: string
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'trainer-snapshot-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })
function bar(date: number) { const b = Buffer.alloc(32); b.writeUInt32LE(date); b.writeUInt32LE(1000, 4); return b }
async function source() {
  const dir = join(root, 'source')
  for (const file of SNAPSHOT_FILES) {
    await mkdir(dirname(join(dir, file)), { recursive: true })
    await writeFile(join(dir, file), file.endsWith('.day') ? Buffer.concat([bar(20260911), bar(20260916), bar(20260917)]) : Buffer.from('fixture'))
  }
  return dir
}
it('freezes only the declared symbols through cutoff and fingerprints exactly the copied bytes', async () => {
  const src = await source(), dest = join(root, 'snapshot')
  const result = await snapshotTdx(src, dest, 20260916)
  expect(result.files).toHaveLength(6)
  expect((await readFile(join(dest, 'vipdoc/sh/lday/sh600519.day'))).length).toBe(64)
  expect((await readFile(join(src, 'vipdoc/sh/lday/sh600519.day'))).length).toBe(96)
  expect(result.cutoff).toBe('2026-09-16')
  expect(JSON.parse(await readFile(join(dest, 'snapshot.json'), 'utf8')).files).toEqual(result.files)
})
it('rejects a partial source record without publishing a snapshot or modifying source', async () => {
  const src = await source(), dest = join(root, 'bad')
  await writeFile(join(src, SNAPSHOT_FILES[0]), Buffer.alloc(33))
  await expect(snapshotTdx(src, dest, 20260916)).rejects.toThrow(/32|record/i)
  await expect(access(join(dest, 'snapshot.json'))).rejects.toThrow()
  expect((await readFile(join(src, SNAPSHOT_FILES[0]))).length).toBe(33)
})
it('never overwrites an existing snapshot', async () => {
  const src = await source(), dest = join(root, 'snapshot')
  await snapshotTdx(src, dest, 20260916)
  await expect(snapshotTdx(src, dest, 20260916)).rejects.toThrow(/exist/i)
})

it('uses the configured local source only when no explicit source was supplied', async () => {
  const run = await createRun(root, 'journey')
  // Observe the real snapshot entry, without looking for data on the test host.
  const probe = vi.spyOn(discovery, 'discoverTdxRoot').mockResolvedValue(null)
  vi.stubEnv('TDX_ROOT', '   ')
  vi.stubEnv('TRAINER_TDX_LOCAL_DEFAULT', '   ')
  try {
    await expect(prepareJourneySnapshot(run)).rejects.toThrow(/TDX_ROOT/)
    // 两个环境变量都未设置时退回标准安装位置探测，不写死任何本机路径。
    expect(probe).toHaveBeenCalledWith(discovery.defaultTdxCandidates())
    expect(localTdxCandidates()).toEqual(discovery.defaultTdxCandidates())
    expect(localTdxCandidates('  fixture  ')).toEqual(['fixture'])
    // 本机根目录只经环境变量进入仓库外的运行配置。
    vi.stubEnv('TRAINER_TDX_LOCAL_DEFAULT', '  D:\\somewhere\\tdx  ')
    expect(localTdxCandidates()).toEqual(['D:\\somewhere\\tdx'])
    expect(localTdxCandidates('  fixture  ')).toEqual(['fixture'])
  } finally {
    probe.mockRestore()
    vi.unstubAllEnvs()
  }
})

it('freezes the explicit run source instead of the environment and never substitutes a missing source', async () => {
  const fixture = await source()
  const bad = join(root, 'does-not-exist')
  vi.stubEnv('TDX_ROOT', bad)
  try {
    const run = await createRun(root, 'journey', { tdxRoot: fixture })
    const original = await readFile(join(fixture, SNAPSHOT_FILES[0]))
    await prepareJourneySnapshot(run)
    const expected = join(run.runDir, 'tdx-snapshot')
    expect((await readRun(run.manifestPath)).tdxRoot).toBe(expected)
    expect(await readFile(join(expected, SNAPSHOT_FILES[0]))).toEqual(original.subarray(0, 64))
    expect(await readFile(join(fixture, SNAPSHOT_FILES[0]))).toEqual(original)

    vi.stubEnv('TDX_ROOT', fixture)
    const invalid = await createRun(root, 'journey', { tdxRoot: bad })
    await expect(prepareJourneySnapshot(invalid)).rejects.toThrow(/TDX_ROOT/)
    await expect(access(join(invalid.runDir, 'tdx-snapshot'))).rejects.toThrow()
    const fromEnv = await createRun(root, 'journey')
    await prepareJourneySnapshot(fromEnv)
    expect(await readFile(join(fromEnv.tdxRoot!, SNAPSHOT_FILES[0]))).toEqual(original.subarray(0, 64))
  } finally { vi.unstubAllEnvs() }
})

// Observe the real server config resolver in a new process. No server is started and no DB is opened.
async function effectiveConfig(env: NodeJS.ProcessEnv) {
  const code = `import { loadConfig } from './server/src/config.ts'; const c = await loadConfig();
    console.log(JSON.stringify({ root:c.tdxRoot, source:c.tdxSource, dataDir:c.dataDir, hotSwitch:c.tdxHotSwitch, db:c.databasePath }));`
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { env, windowsHide:true })
  return JSON.parse(stdout.trim())
}

it('keeps the actual journey service on its frozen root even under a hot-switch parent', async () => {
  const fixture = await source()
  const foreign = await createRun(root, 'dev', { tdxRoot: fixture, tdxHotSwitch:true })
  const run = await createRun(root, 'journey', { tdxRoot:fixture })
  await prepareJourneySnapshot(run)
  const parentChoice = join(foreign.runDir, 'saved-tdx-choice.json')
  const original = await readFile(parentChoice)
  vi.stubEnv('TRAINER_DATA_DIR', foreign.runDir)
  vi.stubEnv('TRAINER_TDX_SOURCE', 'saved-choice')
  vi.stubEnv('TRAINER_TDX_HOT_SWITCH', '1')
  try {
    expect(await effectiveConfig(runEnv(run))).toEqual({ root:join(run.runDir,'tdx-snapshot'), source:'env', dataDir:null, hotSwitch:false, db:run.databasePath })
    expect(await effectiveConfig(runEnv(foreign))).toEqual({ root:fixture, source:'saved-choice', dataDir:foreign.runDir, hotSwitch:true, db:foreign.databasePath })
    expect(await readFile(parentChoice)).toEqual(original)
  } finally { vi.unstubAllEnvs() }
})

it('normalizes a blank verify source before anchoring a manifest', async () => {
  vi.stubEnv('TDX_ROOT', '   ')
  const probe = vi.spyOn(discovery,'discoverTdxRoot').mockResolvedValue(null)
  try {
    // Same input as verify-candidate: normalization has to happen before path.resolve.
    const run = await createRun(root, 'verify', { tdxRoot:process.env.TDX_ROOT })
    expect((await readRun(run.manifestPath)).tdxRoot).toBeUndefined()
    await expect(prepareJourneySnapshot(run)).rejects.toThrow(/TDX_ROOT/)
    expect(probe).toHaveBeenCalledWith(localTdxCandidates())
  } finally { probe.mockRestore(); vi.unstubAllEnvs() }
})

it('preview probes the same local default and seeds only its own saved choice', async () => {
  const fixture = await source()
  vi.stubEnv('TDX_ROOT', '   ')
  vi.stubEnv('TRAINER_TDX_LOCAL_DEFAULT', '   ')
  const probe = vi.spyOn(discovery,'discoverTdxRoot').mockResolvedValue({root:fixture, source:'candidate'})
  // Stop after actual preview discovery, run allocation and save, before allocating a browser/server.
  const build = vi.spyOn(managed,'buildRun').mockRejectedValue(new Error('stop after preview seed'))
  try {
    await expect(runRuntime(root,['preview'])).rejects.toThrow('stop after preview seed')
    expect(probe).toHaveBeenCalledWith(discovery.defaultTdxCandidates())
    const [id] = await readdir(join(root,'.runs'))
    const run = await readRun(join(root,'.runs',id,'manifest.json'))
    expect(run.mode).toBe('dev')
    expect(await effectiveConfig(runEnv(run))).toEqual({ root:fixture, source:'saved-choice', dataDir:run.runDir, hotSwitch:true, db:run.databasePath })
  } finally { build.mockRestore(); probe.mockRestore(); vi.unstubAllEnvs() }
})
