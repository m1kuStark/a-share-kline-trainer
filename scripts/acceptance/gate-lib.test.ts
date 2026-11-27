import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  assertDatabaseIsolation, canonicalPath, fingerprintsEqual, isPathInside, personalDatabaseRoot,
  playwrightFilterPath, sanitizeRuntimeEnv, verifyFrozenSnapshot,
} from './gate-lib.js'
import { SNAPSHOT_FILES } from '../runtime/snapshot.js'

const cleanup: string[] = []

async function makeSnapshot(): Promise<{ root: string; manifest: { schemaVersion: number; kind: string; cutoff: string; files: Array<{ path: string; bytes: number; sha256: string }> } }> {
  const root = await mkdtemp(join(tmpdir(), 'acceptance-gate-test-'))
  cleanup.push(root)
  const files: Array<{ path: string; bytes: number; sha256: string }> = []
  for (const path of SNAPSHOT_FILES) {
    const target = join(root, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, 'sample-bytes:' + path)
    const bytes = await readFile(target)
    files.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
  }
  const manifest = { schemaVersion: 1, kind: 'tdx-browser-sample', cutoff: '2026-09-16', files }
  await writeFile(join(root, 'snapshot.json'), JSON.stringify(manifest))
  return { root, manifest }
}

test.after(async () => {
  for (const path of cleanup) await rm(path, { recursive: true, force: true })
})

test('sanitizeRuntimeEnv removes inherited trainer variables without mutating the source', () => {
  const source: NodeJS.ProcessEnv = { PATH: 'x', TRAINER_DB: 'personal.sqlite', TDX_ROOT: 'D:/TDX', HOST: '0.0.0.0', KEEP: 'yes' }
  const { cleaned, removed } = sanitizeRuntimeEnv(source)
  assert.deepEqual(removed, ['TRAINER_DB', 'TDX_ROOT', 'HOST'])
  assert.equal(cleaned.TRAINER_DB, undefined)
  assert.equal(cleaned.TDX_ROOT, undefined)
  assert.equal(cleaned.HOST, undefined)
  assert.equal(cleaned.KEEP, 'yes')
  assert.equal(source.TRAINER_DB, 'personal.sqlite')
})

test('path helpers respect the platform case rules and reject prefix lookalikes', () => {
  const root = 'C:\\runs\\run-1'
  assert.equal(isPathInside(root, join(root, 'trainer.sqlite')), true)
  assert.equal(isPathInside(root, root), false)
  assert.equal(isPathInside(root, 'C:\\runs\\run-10\\trainer.sqlite'), false)
  assert.equal(isPathInside(root, 'C:\\other\\trainer.sqlite'), false)
  assert.equal(canonicalPath(root), process.platform === 'win32' ? root.toLowerCase() : root)
})

test('playwrightFilterPath converts Windows separators without touching POSIX paths', () => {
  assert.equal(playwrightFilterPath('D:\\run\\e2e\\history.spec.ts'), 'D:/run/e2e/history.spec.ts')
  assert.equal(playwrightFilterPath('e2e/history.spec.ts'), 'e2e/history.spec.ts')
})

test('assertDatabaseIsolation only accepts the owned run database', () => {
  const root = join(tmpdir(), 'run-owner')
  assert.doesNotThrow(() => assertDatabaseIsolation(root, join(root, 'trainer.sqlite'), join(tmpdir(), 'personal-store')))
  assert.throws(() => assertDatabaseIsolation(root, join(tmpdir(), 'trainer.sqlite'), join(tmpdir(), 'personal-store')), /不在本次 run 目录内/)
  assert.throws(() => assertDatabaseIsolation(root, join(personalDatabaseRoot(), 'trainer.sqlite')), /拒绝使用个人训练库/)
  assert.throws(() => assertDatabaseIsolation(root, join(root, 'other.sqlite'), join(tmpdir(), 'personal-store')), /trainer\.sqlite/)
})

test('fingerprintsEqual detects size or mtime drift', () => {
  const base = { path: 'db', exists: true, size: 1, mtimeMs: 1 }
  assert.equal(fingerprintsEqual(base, { ...base }), true)
  assert.equal(fingerprintsEqual(base, { ...base, size: 2 }), false)
  assert.equal(fingerprintsEqual(base, { ...base, mtimeMs: 2 }), false)
  assert.equal(fingerprintsEqual(base, { path: 'db', exists: false }), false)
})

test('verifyFrozenSnapshot accepts a complete manifest and rejects tampering', async () => {
  const { root, manifest } = await makeSnapshot()
  const verified = await verifyFrozenSnapshot(root)
  assert.equal(verified.files.length, SNAPSHOT_FILES.length)
  assert.equal(verified.cutoff, '2026-09-16')

  const target = join(root, SNAPSHOT_FILES[0])
  await writeFile(target, 'tampered')
  await assert.rejects(verifyFrozenSnapshot(root), /大小不符|SHA-256 不符/)

  await writeFile(target, 'sample-bytes:' + SNAPSHOT_FILES[0])
  await writeFile(join(root, 'snapshot.json'), JSON.stringify({ ...manifest, cutoff: '2026-09-17' }))
  await assert.rejects(verifyFrozenSnapshot(root), /cutoff/)

  const files = [...manifest.files, { path: 'vipdoc/sh/lday/unregistered.day', bytes: 1, sha256: '0'.repeat(64) }]
  await writeFile(join(root, 'snapshot.json'), JSON.stringify({ ...manifest, files }))
  await assert.rejects(verifyFrozenSnapshot(root), /未登记|数量不符/)
})
