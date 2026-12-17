import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findBrokenPackageLinks, stageUserDocsAndNotices } from '../../scripts/release/build.mjs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { renderCnManifestJson, rewriteLatestYmlForMirror } from '../../desktop/scripts/sync-feed-lib.mjs'
import { WHATS_NEW_ENTRIES } from '../../web/src/whats-new/index'
import { releaseNoteItems } from '../../web/src/updateFlow'
import { entriesUpTo, validateEntry } from '../../web/src/whatsNew'

const root = new URL('../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n')
const { version } = JSON.parse(read('package.json'))
const latest = entriesUpTo(WHATS_NEW_ENTRIES, version)[0]

it('1.4.0 讲清公式、缺口、分章引导和邮件反馈的实际边界', () => {
  const entry = WHATS_NEW_ENTRIES.find(e => e.version === '1.4.0')!
  const text = entry.items.map(i => i.text).join('\n')
  expect(text).toMatch(/训练前.*公式.*校验.*预览/)
  expect(text).toMatch(/推进.*缺口.*回补/)
  expect(text).toMatch(/新手引导.*开始训练.*公式 IDE/)
  expect(text).toMatch(/小猫.*反馈.*复制.*邮件/)
  expect(text).not.toMatch(/一键上报|自动发送|无缝兼容|完整兼容|等价转换/)
})

it('当前源码号与索引和三份入口文档一致且不冒充发布状态', () => {
  expect(WHATS_NEW_ENTRIES.filter(e => e.version === version)).toHaveLength(1)
  expect(validateEntry(latest)).toEqual([])
  expect(latest.items.length).toBeGreaterThan(0)
  for (const file of ['README.md', 'docs/user/README.md', 'docs/user/install.md']) {
    const intro = read(file).split('\n## ')[0]
    expect(intro.includes(`v${version}`), file).toBe(true)
    expect(intro, file).toMatch(/源码/)
    expect(intro, file).toMatch(/发布页|Releases/)
    expect(intro, file).not.toMatch(/当前版本\s*\*?\*?v\d|已发布 v\d/)
  }
})

it('应用内摘要、变更日志、GitHub 和国内镜像经更新弹窗解析后逐条一致', () => {
  const current = read('CHANGELOG.md').split(/^## /m)[1]
  expect(current.split('\n')[0]).toBe(`${version}（说明更新于 ${latest.date}）`)
  const items = latest.items.map(item => item.text)
  const bulletList = current.trim().split('\n\n')[1]
  expect(bulletList.split('\n')).toEqual(items.map(text => `- ${text}`))
  const run = (...args: string[]) => execFileSync(process.execPath, [fileURLToPath(new URL('scripts/release/notes.mjs', root)), ...args], { encoding: 'utf8' }).trim()
  const markdown = run()
  const mirror = run('--mirror')
  expect(markdown).toBe(bulletList)
  expect(mirror).not.toMatch(/[\n\r]/)
  expect(releaseNoteItems(markdown)).toEqual(items)
  const mirrorBase = 'https://example.invalid/feed'
  const manifest = JSON.parse(renderCnManifestJson({ version, notes: mirror, mirrorBase, assets: [{ name: 'setup.exe', size: 1 }] }))
  expect(releaseNoteItems(manifest.body)).toEqual(items)
  const yml = rewriteLatestYmlForMirror(`version: ${version}
releaseNotes: '旧版内容'
path: setup.exe
sha512: fixture
files:
  - url: setup.exe
    sha512: fixture
    size: 1
`, mirrorBase, mirror)
  const lines = [...yml.matchAll(/^releaseNotes: '(.+)'$/gm)]
  expect(lines).toHaveLength(1)
  expect(releaseNoteItems(lines[0][1].replaceAll("''", "'"))).toEqual(items)
})

it('用户指南区分选股与确认、均线和价格尺入口、成绩单和录像', () => {
  const guide = read('docs/user/README.md')
  expect(guide).toContain('在下拉候选中点击确认')
  expect(guide).not.toContain('自动匹配')
  expect(read('docs/user/ma-settings.md')).toMatch(/侧栏「公式」.*「均线设置」/)
  expect(read('docs/user/chart-analysis.md')).toContain('划线竖条上的 **价格尺**')
  expect(guide).toContain('成绩单不展示 K 线或画线')
  expect(guide).not.toMatch(/成绩单提供.*K 线/)
  expect(guide).toContain('训练录像')
})

it('ZIP 随包文档的本地链接全部可达', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'trainer-docs-'))
  try {
    await stageUserDocsAndNotices(dir, fileURLToPath(root))
    for (const name of ['README.md', 'LICENSE', 'THIRD-PARTY-NOTICES.md']) {
      await copyFile(new URL(name, root), join(dir, name))
    }
    const pages = (await readdir(dir, { recursive: true })).filter(f => f.endsWith('.md')).map(f => join(dir, f))
    expect(pages).toContain(join(dir, 'docs', 'user', 'install.md'))
    expect(await findBrokenPackageLinks(dir, pages)).toEqual([])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
