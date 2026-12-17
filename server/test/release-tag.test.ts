import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
// @ts-expect-error 发布脚本是 .mjs，无声明文件；仅测试纯函数。
import { assertWhatsNewFile, buildTagName, changelogHasVersion, parseVersion, whatsNewFilePath } from '../../scripts/release/tag-release.mjs'

describe('release tag validation', () => {
  it('normalizes stable and preview versions', () => {
    expect(parseVersion('1.3.6')).toBe('1.3.6')
    expect(parseVersion('v1.4.0')).toBe('1.4.0')
    expect(parseVersion('1.3.7-preview.1')).toBe('1.3.7-preview.1')
    expect(buildTagName('1.3.6')).toBe('v1.3.6')
  })

  it('rejects malformed versions', () => {
    for (const bad of ['1.3', 'v', '1.3.x', '1.3.6.1', '']) {
      expect(() => parseVersion(bad)).toThrow()
    }
  })

  it('requires an exact changelog version heading', () => {
    const changelog = '# 更新记录\n\n## 1.3.6（2026-11-09，修正）\n\n- item\n\n## 1.3.5（2026-11-08）\n'
    expect(changelogHasVersion(changelog, '1.3.6')).toBe(true)
    expect(changelogHasVersion(changelog, '1.3.5')).toBe(true)
    expect(changelogHasVersion(changelog, '1.3.4')).toBe(false)
    expect(changelogHasVersion(changelog, '1.3')).toBe(false)
  })
})
// Run the real dry-run entry point to prove validation happens before Git/write actions.
describe('release whats-new gate', () => {
  it('rejects missing summaries and accepts an existing regular JSON file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'trainer-whats-new-'))
    try {
      const file = join(root, 'web', 'src', 'whats-new', '1.4.0.json')
      expect(whatsNewFilePath(root, '1.4.0')).toBe(file)
      expect(() => assertWhatsNewFile(root, '1.4.0')).toThrow('1.4.0.json')
      await mkdir(file, { recursive: true })
      expect(() => assertWhatsNewFile(root, '1.4.0')).toThrow('1.4.0.json')
      await rm(file, { recursive: true })
      await writeFile(file, '{}')
      expect(() => assertWhatsNewFile(root, '1.4.0')).not.toThrow()
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  it('fails the default dry-run on a missing summary before inspecting Git state', async () => {
    const root = await mkdtemp(join(tmpdir(), 'trainer-release-dry-run-'))
    try {
      await writeFile(join(root, 'package.json'), JSON.stringify({ version: '1.4.0' }))
      await writeFile(join(root, 'CHANGELOG.md'), '## 1.4.0（2026-12-05）\n')
      const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../scripts/release/tag-release.mjs', import.meta.url))], { cwd: root, encoding: 'utf8', windowsHide: true })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('1.4.0.json')
      expect(result.stderr).not.toContain('not a git repository')
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})
