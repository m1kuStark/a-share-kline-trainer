import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'

const script = 'scripts/companion/embed-quotes.mjs'
const output = 'web/src/companion/quotes.generated.ts'

it('成功和失败输出都不带私有输入信息', () => {
  const root = mkdtempSync(join(tmpdir(), 'embed-only-'))
  try {
    const name = 'personal-fixture.json', src = join(root, name), dest = join(root, output)
    for (const file of [dest, join(root, script)]) mkdirSync(dirname(file), { recursive: true })
    copyFileSync(script, join(root, script))
    const run = () => spawnSync(process.execPath, [script, '--source', src], { cwd: root, encoding: 'utf8' })
    writeFileSync(src, JSON.stringify([
      { id: '2', topic: 'A', bubble: '二', usable_in_bubble: true },
      { id: '1', topic: 'A', bubble: '一', usable_in_bubble: true },
      { id: '3', topic: 'B', bubble: 'hidden-sample', usable_in_bubble: false },
    ]))
    const ok = run()
    expect(ok.status).toBe(0)
    const file = readFileSync(dest, 'utf8')
    expect(file).toMatch(/text: "一"[\s\S]+text: "二"/)
    rmSync(src)
    const failure = run()
    expect(failure.status).toBe(1)
    expect(failure.stderr).toContain('读取或解析语料失败')
    expect(readFileSync(dest, 'utf8')).toBe(file)
    for (const text of [file, ok.stdout, ok.stderr, failure.stdout, failure.stderr]) {
      expect(text).not.toMatch(/hidden-sample|personal-fixture|sha-?256|[a-f0-9]{64}/i)
      expect(text).not.toContain(root)
    }
    expect(file.startsWith('// GENERATED. Entries: 2.\n')).toBe(true)
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 12000)

it('原有语录保留条数且首行只列数量', () => {
  const source = readFileSync(output, 'utf8')
  expect(source.match(/^  \{ id: /gm)).toHaveLength(140)
  expect(source.split(/\r?\n/)[0] === '// GENERATED. Entries: 140.').toBe(true)
  expect(/[a-f0-9]{64}/i.test(source)).toBe(false)
})
