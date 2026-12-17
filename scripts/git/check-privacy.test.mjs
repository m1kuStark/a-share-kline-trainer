#!/usr/bin/env node
// 隐私门禁自测：node --test scripts/git/check-privacy.test.mjs
//
// 只用**合成词表**与**合成夹具**，不读取、不打印本机词表内容；夹具写在已忽略的
// .privacy/selftest/ 下，跑完即删。覆盖：HEX64 边界修复、二进制内容扫描、
// 以及与对象新旧无关的路径级增量检查（含复活老 blob 的对照用例）。
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoTop = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const gate = join(repoTop, 'scripts', 'git', 'check-privacy.mjs')
const workRoot = join(repoTop, '.privacy', 'selftest')

// 合成占位：与任何真实私有标识无关，仅用于证明规则会命中。
const SYNTH_ASCII_TOKEN = 'ZZSYNTHTOKEN'
const SYNTH_CJK_TOKEN = '合成占位私有名'

let dir = ''
let denyListPath = ''
let gitEnv = {}

function runGate(args, opts = {}) {
  const env = { ...process.env }
  if (opts.noDenyList) delete env.TRAINER_PRIVACY_DENY
  else env.TRAINER_PRIVACY_DENY = denyListPath
  Object.assign(env, opts.env ?? {})
  const res = spawnSync(process.execPath, [gate, ...args], {
    cwd: opts.cwd ?? repoTop,
    input: opts.input ?? '',
    encoding: 'utf8',
    env,
  })
  return { code: res.status, out: (res.stdout ?? '') + (res.stderr ?? '') }
}

function fixture(name, buf) {
  const file = join(dir, name)
  writeFileSync(file, buf)
  return file
}

function git(cwd, args, extraEnv = {}) {
  return execFileSync('git', args, { cwd, env: { ...process.env, ...gitEnv, ...extraEnv }, encoding: 'utf8' }).trim()
}

// 用 TextDecoder 反查字节序列，得到合成中文串的 GB18030 编码（Node 没有 GBK 编码器）。
function encodeGb18030(text) {
  const decoder = new TextDecoder('gb18030', { fatal: false })
  const cache = new Map()
  const out = []
  for (const ch of text) {
    if (cache.has(ch)) {
      out.push(...cache.get(ch))
      continue
    }
    const code = ch.codePointAt(0)
    if (code < 0x80) {
      cache.set(ch, [code])
      out.push(code)
      continue
    }
    let found = null
    for (let hi = 0x81; hi <= 0xfe && !found; hi += 1) {
      for (let lo = 0x40; lo <= 0xfe; lo += 1) {
        if (lo === 0x7f) continue
        if (decoder.decode(Buffer.from([hi, lo])) === ch) {
          found = [hi, lo]
          break
        }
      }
    }
    if (!found) throw new Error('无法用 GB18030 编码测试字符')
    cache.set(ch, found)
    out.push(...found)
  }
  return Buffer.from(out)
}

before(() => {
  mkdirSync(workRoot, { recursive: true })
  dir = mkdtempSync(join(workRoot, 'run-'))
  denyListPath = join(dir, 'deny.json')
  writeFileSync(
    denyListPath,
    JSON.stringify(
      {
        tokens: [SYNTH_ASCII_TOKEN, SYNTH_CJK_TOKEN],
        warnTokens: [],
        sha256: [],
        pathPatterns: [],
        contentPatterns: [],
        warnPatterns: [],
      },
      null,
      2,
    ),
  )
  gitEnv = {
    GIT_AUTHOR_NAME: 'selftest',
    GIT_AUTHOR_EMAIL: 'selftest@example.invalid',
    GIT_COMMITTER_NAME: 'selftest',
    GIT_COMMITTER_EMAIL: 'selftest@example.invalid',
  }
})

after(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
})

// ── HEX64 边界 ────────────────────────────────────────────────────

test('HEX64：恰好 64 位仍拦截（不回退）', () => {
  const file = fixture('hex64.txt', 'x'.repeat(3) + ' ' + 'b'.repeat(64) + ' y')
  const res = runGate(['--files', file])
  assert.equal(res.code, 1)
  assert.match(res.out, /sha256 指纹/)
})

test('HEX64：65 位连续十六进制必须拦截（旧 \\b 规则整段漏检）', () => {
  const file = fixture('hex65.txt', 'a'.repeat(65))
  const res = runGate(['--files', file])
  assert.equal(res.code, 1, res.out)
  assert.match(res.out, /sha256 指纹/)
})

test('HEX64：128 位（两段指纹拼接）必须拦截', () => {
  const file = fixture('hex128.txt', 'c'.repeat(128))
  const res = runGate(['--files', file])
  assert.equal(res.code, 1, res.out)
})

test('HEX64：64 位前后紧贴字母数字也拦截（旧 \\b 规则漏检）', () => {
  const file = fixture('hex-embedded.txt', 'prefix' + 'd'.repeat(64) + 'suffix')
  const res = runGate(['--files', file])
  assert.equal(res.code, 1, res.out)
})

test('HEX64：63 位不拦截（不越界）', () => {
  const file = fixture('hex63.txt', 'e'.repeat(63))
  const res = runGate(['--files', file])
  assert.equal(res.code, 0, res.out)
})

// ── 二进制内容扫描 ────────────────────────────────────────────────

test('二进制：ASCII 视图命中私有标识符（旧实现只做整块指纹比对）', () => {
  const buf = Buffer.concat([
    Buffer.from([0x00, 0x01, 0x02]),
    Buffer.from('pad ' + SYNTH_ASCII_TOKEN + ' pad', 'latin1'),
    Buffer.from([0x00, 0xff]),
  ])
  const res = runGate(['--files', fixture('bin-ascii.bin', buf)])
  assert.equal(res.code, 1, res.out)
  assert.match(res.out, /私有标识符/)
})

test('二进制：UTF-16LE 视图命中私有标识符', () => {
  const buf = Buffer.concat([
    Buffer.from([0x00, 0x00]),
    Buffer.from(SYNTH_ASCII_TOKEN, 'utf16le'),
    Buffer.from([0x00, 0x00]),
  ])
  const res = runGate(['--files', fixture('bin-utf16.bin', buf)])
  assert.equal(res.code, 1, res.out)
  assert.match(res.out, /utf16le/)
})

test('二进制：GB18030 视图命中中文私有标识', (t) => {
  let encoded
  try {
    encoded = encodeGb18030(SYNTH_CJK_TOKEN)
  } catch {
    t.skip('当前 Node 未内置 gb18030 解码器')
    return
  }
  const buf = Buffer.concat([Buffer.from([0x00, 0x00]), encoded, Buffer.from([0x00, 0xff])])
  const res = runGate(['--files', fixture('bin-gb18030.bin', buf)])
  assert.equal(res.code, 1, res.out)
  assert.match(res.out, /gb18030/)
})

test('二进制：干净二进制不拦截', () => {
  const buf = Buffer.concat([Buffer.from([0x00, 0x01]), Buffer.from('hello world', 'latin1'), Buffer.from([0x00])])
  const res = runGate(['--files', fixture('bin-clean.bin', buf)])
  assert.equal(res.code, 0, res.out)
})

test('二进制：整片同值字节形成的假指纹不拦截（熵过滤）', () => {
  const buf = Buffer.concat([Buffer.from([0x00, 0x00]), Buffer.from('f'.repeat(116), 'latin1'), Buffer.from([0x00])])
  const res = runGate(['--files', fixture('bin-noise.bin', buf)])
  assert.equal(res.code, 0, res.out)
})

// ── 路径级增量检查（与对象新旧无关）──────────────────────────────

function makeRepo(name) {
  const repo = join(dir, name)
  mkdirSync(repo, { recursive: true })
  git(repo, ['init', '-q', '-b', 'main'])
  git(repo, ['config', 'commit.gpgsign', 'false'])
  return repo
}

function commit(repo, message, date) {
  const env = date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}
  git(repo, ['add', '-A'], env)
  git(repo, ['commit', '-q', '-m', message], env)
  return git(repo, ['rev-parse', 'HEAD'])
}

// 复现真实缺口形态：旧 main 有过程文件 → main 前向删除（=基线）→ 分支从**删除前**的旧提交拉出，
// 自己的提交只改无关文件。分支尖端仍带着那个过程文件，但它的 blob 与树都能从基线历史到达，
// `git rev-list --objects <tip> ^<base>` 因此枚举不到；路径级检查按「基线树 vs 目标树」必须拦住。
function buildRevivedRepo(name) {
  const repo = makeRepo(name)
  mkdirSync(join(repo, 'docs', 'verification'), { recursive: true })
  mkdirSync(join(repo, 'src'), { recursive: true })
  writeFileSync(join(repo, 'docs', 'verification', 'revived.md'), 'revived-content\n')
  writeFileSync(join(repo, 'src', 'app.txt'), 'v1\n')
  const old = commit(repo, 'old main with process file', '2026-01-02T00:00:00Z')
  git(repo, ['rm', '-q', '-r', 'docs/verification'])
  const base = commit(repo, 'forward delete (main-like base)', '2026-02-01T00:00:00Z')
  git(repo, ['checkout', '-q', '-b', 'feature', old])
  writeFileSync(join(repo, 'src', 'app.txt'), 'v2\n')
  const tip = commit(repo, 'branch work on unrelated file', '2026-03-01T00:00:00Z')
  return { repo, base, tip }
}

test('路径级增量：复活的老 blob 必须拦截', () => {
  const { repo, base, tip } = buildRevivedRepo('revived')
  const res = runGate(['--diff-paths', base + '..' + tip], { cwd: repo })
  assert.equal(res.code, 1, res.out)
  assert.match(res.out, /docs\/verification\/revived\.md/)
})

test('路径级增量：对象扫描看不到复活 blob（对照，证明缺口真实存在）', () => {
  const { repo, base, tip } = buildRevivedRepo('revived-control')
  const res = runGate(['--range', base + '..' + tip], { cwd: repo })
  assert.equal(res.code, 0, res.out)
})

test('路径级增量：pre-push stdin 行同样拦截', () => {
  const { repo, base, tip } = buildRevivedRepo('revived-push')
  const line = 'refs/heads/x ' + tip + ' refs/heads/x ' + base + '\n'
  const res = runGate([], { cwd: repo, input: line })
  assert.equal(res.code, 1, res.out)
  assert.match(res.out, /docs\/verification\/revived\.md/)
})

test('路径级增量：只删除过程文件不拦截（修复动作不能被挡住）', () => {
  const repo = makeRepo('delete-only')
  mkdirSync(join(repo, 'docs', 'verification'), { recursive: true })
  writeFileSync(join(repo, 'docs', 'verification', 'gone.md'), 'x\n')
  const base = commit(repo, 'base')
  git(repo, ['rm', '-q', '-r', 'docs/verification'])
  const tip = commit(repo, 'forward delete only')
  const res = runGate(['--diff-paths', base + '..' + tip], { cwd: repo })
  assert.equal(res.code, 0, res.out)
  const push = runGate([], { cwd: repo, input: 'refs/heads/x ' + tip + ' refs/heads/x ' + base + '\n' })
  assert.equal(push.code, 0, push.out)
})

// ── CI 形态：无本机词表 ─────────────────────────────────────────

test('CI 形态：缺词表默认失败（不做静默放行）', () => {
  const repo = makeRepo('ci-strict')
  mkdirSync(join(repo, 'docs', 'verification'), { recursive: true })
  writeFileSync(join(repo, 'docs', 'verification', 'ci.md'), 'x\n')
  const tip = commit(repo, 'process file present')
  const res = runGate(['--tree', tip], { cwd: repo, noDenyList: true })
  assert.equal(res.code, 1, res.out)
  assert.match(res.out, /缺少本机隐私词表/)
})

test('CI 形态：TRAINER_PRIVACY_ALLOW_MISSING=1 时只跑内置规则并拦住过程文件', () => {
  const repo = makeRepo('ci-builtin')
  mkdirSync(join(repo, 'docs', 'verification'), { recursive: true })
  writeFileSync(join(repo, 'docs', 'verification', 'ci.md'), 'x\n')
  const tip = commit(repo, 'process file present')
  const res = runGate(['--tree', tip], {
    cwd: repo,
    noDenyList: true,
    env: { TRAINER_PRIVACY_ALLOW_MISSING: '1' },
  })
  assert.equal(res.code, 1, res.out)
  assert.match(res.out, /docs\/verification\/ci\.md/)
})

test('路径级增量：远端无基线时退化为整树路径（不放行）', () => {
  const { repo, tip } = buildRevivedRepo('no-base')
  const zero = '0'.repeat(40)
  const res = runGate([], { cwd: repo, input: 'refs/heads/x ' + tip + ' refs/heads/x ' + zero + '\n' })
  assert.equal(res.code, 1, res.out)
  assert.match(res.out, /docs\/verification\/revived\.md/)
})
