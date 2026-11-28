import { createServer } from 'node:http'
import type { Dirent } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fingerprintFile } from './gate-lib.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_PORT = 4789

interface GateSummary {
  gateId: string
  title: string
  status: string
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  branch: string
  commit: string
  runId: string | null
  baseURL: string | null
  checks: Array<{ id: string; label: string; status: string; detail: string; log?: string }>
  browserMode: string
  browserExitCode: number | null
  cleanupError: string | null
  outDir: string
  error: string | null
}

interface RedLightsFile {
  schemaVersion: number
  generatedAt: string
  scope: string
  lights: Array<{
    id: string
    title: string
    status: string
    category: string
    severity: string
    blocking: string
    summary: string
    command: string
    evidence: string[]
    impact: string
    nextStep: string
    rows?: string[]
    changedCode?: boolean | string
  }>
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function shortCommit(commit: string): string {
  return commit && commit.length > 12 ? commit.slice(0, 12) : commit
}

function statusClass(status: string): string {
  if (status === 'passed') return 'ok'
  if (status === 'failed' || status === 'error') return 'bad'
  if (status === 'pending' || status === 'skipped') return 'pending'
  return 'warn'
}

function displayTime(iso: string | null): string {
  if (!iso) return '未完成'
  return iso.replace('T', ' ').replace(/\.\d+Z$/, 'Z')
}

async function loadGates(root: string): Promise<GateSummary[]> {
  const acceptance = join(root, '.runs', 'acceptance')
  let entries: Dirent[]
  try { entries = await readdir(acceptance, { withFileTypes: true }) } catch { return [] }
  const gates: GateSummary[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('gate-')) continue
    const outDir = join(acceptance, entry.name)
    try {
      const raw = JSON.parse(await readFile(join(outDir, 'gate.json'), 'utf8')) as Record<string, unknown>
      const target = raw.target as Record<string, unknown> ?? {}
      const run = raw.run as Record<string, unknown> ?? {}
      const browser = raw.browser as Record<string, unknown> ?? {}
      const cleanup = raw.cleanup as Record<string, unknown> ?? {}
      gates.push({
        gateId: String(raw.gateId ?? entry.name),
        title: String(raw.title ?? entry.name),
        status: String(raw.status ?? 'error'),
        startedAt: String(raw.startedAt ?? ''),
        finishedAt: raw.finishedAt ? String(raw.finishedAt) : null,
        durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : null,
        branch: String(target.branch ?? 'detached'),
        commit: String(target.commit ?? ''),
        runId: run.runId ? String(run.runId) : null,
        baseURL: run.baseURL ? String(run.baseURL) : null,
        checks: Array.isArray(raw.checks) ? raw.checks as GateSummary['checks'] : [],
        browserMode: String(browser.mode ?? 'skipped'),
        browserExitCode: typeof browser.exitCode === 'number' ? browser.exitCode : null,
        cleanupError: cleanup.error ? String(cleanup.error) : null,
        outDir,
        error: raw.error ? String(raw.error) : null,
      })
    } catch { /* incomplete evidence directories are ignored, not rendered as green */ }
  }
  gates.sort((left, right) => String(right.startedAt).localeCompare(String(left.startedAt)))
  return gates.slice(0, 20)
}

async function loadRedLights(): Promise<RedLightsFile> {
  return JSON.parse(await readFile(join(HERE, 'red-lights.json'), 'utf8')) as RedLightsFile
}

function renderCheckTable(gate: GateSummary): string {
  const rows = gate.checks.map(check =>
    '<tr><td>' + escapeHtml(check.label) + '</td><td class="' + statusClass(check.status) + '">' + escapeHtml(check.status) + '</td><td>' + escapeHtml(check.detail) + '</td></tr>'
  ).join('')
  return '<table><thead><tr><th>检查</th><th>结果</th><th>说明</th></tr></thead><tbody>' + rows + '</tbody></table>'
}

function renderGates(gates: GateSummary[]): string {
  if (gates.length === 0) {
    return '<p class="muted">暂无 gate 证据。运行 <code>npm run acceptance:gate -- --tdx-root &lt;TDX&gt; --no-browser</code> 生成第一条。</p>'
  }
  const latest = gates[0]
  const rows = gates.map(gate =>
    '<tr>' +
    '<td class="' + statusClass(gate.status) + '">' + escapeHtml(gate.status) + '</td>' +
    '<td><a href="#' + escapeHtml(gate.gateId) + '">' + escapeHtml(gate.gateId) + '</a><div class="muted">' + escapeHtml(gate.title) + '</div></td>' +
    '<td>' + escapeHtml(gate.branch) + '<div class="muted">' + escapeHtml(shortCommit(gate.commit)) + '</div></td>' +
    '<td>' + escapeHtml(displayTime(gate.startedAt)) + '<div class="muted">' + (gate.durationMs === null ? '耗时未知' : Math.round(gate.durationMs / 1000) + ' s') + '</div></td>' +
    '<td>' + (gate.runId ? '<code>' + escapeHtml(gate.runId) + '</code>' : '未创建') + (gate.baseURL ? '<div class="muted">' + escapeHtml(gate.baseURL) + '</div>' : '') + '</td>' +
    '<td>' + escapeHtml(gate.browserMode) + (gate.browserExitCode === null ? '' : ' / exit ' + gate.browserExitCode) + '</td>' +
    '<td><a href="/gate/' + escapeHtml(gate.gateId) + '.md">gate.md</a> · <a href="/gate/' + escapeHtml(gate.gateId) + '.json">json</a></td>' +
    '</tr>'
  ).join('')
  return '<div class="scroll"><table><thead><tr><th>状态</th><th>Gate</th><th>分支/提交</th><th>时间</th><th>run/URL</th><th>浏览器</th><th>证据</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
    '<h3>最新检查明细：<code>' + escapeHtml(latest.gateId) + '</code></h3>' +
    renderCheckTable(latest) +
    (latest.error ? '<p class="bad">异常：' + escapeHtml(latest.error) + '</p>' : '') +
    (latest.cleanupError ? '<p class="bad">清理错误：' + escapeHtml(latest.cleanupError) + '</p>' : '')
}

function renderRedLights(red: RedLightsFile): string {
  const cards = red.lights.map(light => {
    const rows = light.rows && light.rows.length
      ? '<p class="muted">open 行：' + light.rows.map(row => '<code>' + escapeHtml(row) + '</code>').join('、') + '</p>'
      : ''
    return '<article class="card ' + statusClass(light.status) + '">' +
      '<h3>' + escapeHtml(light.title) + '</h3>' +
      '<p class="badges"><span class="badge ' + statusClass(light.status) + '">' + escapeHtml(light.status) + '</span> <span class="badge">' + escapeHtml(light.category) + '</span> <span class="badge">' + escapeHtml(light.severity) + '</span></p>' +
      '<p>' + escapeHtml(light.summary) + '</p>' +
      '<p><strong>阻断：</strong>' + escapeHtml(light.blocking) + '</p>' +
      '<p><strong>命令：</strong><code>' + escapeHtml(light.command) + '</code></p>' +
      '<details><summary>证据（' + light.evidence.length + '）</summary><ul>' + light.evidence.map(item => '<li>' + escapeHtml(item) + '</li>').join('') + '</ul></details>' +
      rows +
      '<p><strong>影响：</strong>' + escapeHtml(light.impact) + '</p>' +
      '<p><strong>下一步：</strong>' + escapeHtml(light.nextStep) + '</p>' +
      (light.changedCode === false ? '<p class="muted">本任务未改产品代码；仅记录与验证。</p>' : '') +
      '</article>'
  }).join('')
  return '<p class="muted">生成于 ' + escapeHtml(red.generatedAt) + ' · scope ' + escapeHtml(red.scope) + ' · 矩阵与 docs/status 由集成人维护，本页只读。</p>' + cards
}

function renderPage(root: string, gates: GateSummary[], red: RedLightsFile, personalDb: string): string {
  const passed = gates.filter(gate => gate.status === 'passed').length
  const failed = gates.filter(gate => gate.status !== 'passed').length
  const open = red.lights.filter(light => light.status === 'open').length
  const pending = red.lights.filter(light => light.status === 'pending').length
  const gateSection = renderGates(gates)
  const redSection = renderRedLights(red)
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="refresh" content="30">' +
    '<title>验收门禁与已知红灯 · ENG-ACCEPT-01</title>' +
    '<style>' +
    ':root{color-scheme:dark;--bg:#0f1318;--panel:#171d24;--line:#2a333d;--text:#e8eef4;--muted:#93a2b1;--ok:#4ade80;--bad:#f87171;--warn:#fbbf24;--pending:#60a5fa}' +
    '*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.6 "Segoe UI",system-ui,sans-serif}' +
    'main{max-width:1280px;margin:0 auto;padding:28px 20px 64px}h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:32px 0 12px;border-bottom:1px solid var(--line);padding-bottom:8px}' +
    'h3{font-size:15px;margin:16px 0 8px}.muted{color:var(--muted)}.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}.pending{color:var(--pending)}' +
    'a{color:#93c5fd}.summary{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0}.summary div{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 16px;min-width:150px}' +
    '.summary strong{display:block;font-size:22px}.card{background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--line);border-radius:10px;padding:16px 18px;margin:14px 0}.card.bad{border-left-color:var(--bad)}.card.pending{border-left-color:var(--pending)}.card.ok{border-left-color:var(--ok)}.card.warn{border-left-color:var(--warn)}' +
    'table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden}th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid var(--line);font-size:13px}th{color:var(--muted);font-weight:600}tr:last-child td{border-bottom:0}' +
    '.scroll{overflow:auto}code{background:#0b0f14;border:1px solid var(--line);border-radius:5px;padding:1px 5px;font-size:12px;word-break:break-all}pre{background:#0b0f14;border:1px solid var(--line);border-radius:8px;padding:12px;overflow:auto;font-size:12px}' +
    '.badges{display:flex;gap:6px;flex-wrap:wrap}.badge{border:1px solid var(--line);border-radius:999px;padding:1px 9px;font-size:12px;color:var(--muted)}' +
    'details{margin:8px 0}summary{cursor:pointer;color:#93c5fd}footer{margin-top:40px;color:var(--muted);font-size:12px}' +
    '</style></head><body><main>' +
    '<h1>验收门禁与已知红灯</h1>' +
    '<p class="muted">worktree：' + escapeHtml(root) + ' · 自动刷新 30s · 个人库只读核对：' + escapeHtml(personalDb) + '</p>' +
    '<div class="summary"><div><strong>' + gates.length + '</strong>gate 证据</div><div><strong class="ok">' + passed + '</strong>通过</div><div><strong class="bad">' + failed + '</strong>失败</div><div><strong class="bad">' + open + '</strong>open 红灯</div><div><strong class="pending">' + pending + '</strong>待执行</div></div>' +
    '<p class="muted">说明：本页是工程自验汇总，不是用户验收；gate 证据绑定提交与独立数据库，浏览器门禁由主代理串行执行。</p>' +
    '<h2 id="gates">当前门禁</h2>' + gateSection +
    '<h2 id="red-lights">已知红灯</h2>' + redSection +
    '<h2 id="raw">数据入口</h2><p><a href="/api/gates">/api/gates</a> · <a href="/api/red-lights">/api/red-lights</a> · <a href="/health">/health</a></p>' +
    '<footer>生成来源：.runs/acceptance/*/gate.json 与 scripts/acceptance/red-lights.json。文档入口 docs/engineering/acceptance-gates.md。</footer>' +
    '</main></body></html>'
}

async function loadJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'))
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  let root = process.cwd()
  let port = DEFAULT_PORT
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--root') root = resolve(args[++index])
    else if (args[index] === '--port') port = Number(args[++index])
    else if (args[index] === '--help' || args[index] === '-h') {
      console.log('用法: tsx scripts/acceptance/report.ts [--root <worktree>] [--port <端口>]')
      return
    } else throw new Error('未知参数：' + args[index])
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('端口非法：' + port)
  const red = await loadRedLights()
  const personal = await fingerprintFile(join(homedir(), '.a-share-kline-trainer', 'trainer.sqlite'))

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (url.pathname === '/') {
        const gates = await loadGates(root)
        const html = renderPage(root, gates, red, personal.path)
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        response.end(html)
        return
      }
      if (url.pathname === '/api/gates') {
        const gates = await loadGates(root)
        response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        response.end(JSON.stringify({ generatedAt: new Date().toISOString(), root, gates }, null, 2))
        return
      }
      if (url.pathname === '/api/red-lights') {
        response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        response.end(JSON.stringify(red, null, 2))
        return
      }
      if (url.pathname === '/health') {
        response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        response.end(JSON.stringify({ status: 'ok', pid: process.pid, root, port: actualPort }))
        return
      }
      const match = /^\/gate\/(gate-[A-Za-z0-9-]+)\.(md|json)$/.exec(url.pathname)
      if (match) {
        const gates = await loadGates(root)
        const gate = gates.find(item => item.gateId === match[1])
        if (!gate) {
          response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
          response.end('gate evidence not found')
          return
        }
        const content = await readFile(join(gate.outDir, match[2] === 'md' ? 'gate.md' : 'gate.json'))
        response.writeHead(200, { 'content-type': match[2] === 'md' ? 'text/markdown; charset=utf-8' : 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        response.end(content)
        return
      }
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      response.end('not found')
    } catch (error) {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      response.end('report error: ' + (error instanceof Error ? error.message : String(error)))
    }
  })

  let actualPort = port
  const listen = (candidate: number): Promise<number> => new Promise((resolvePort, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.removeListener('error', onError)
      reject(error)
    }
    server.once('error', onError)
    server.listen(candidate, '127.0.0.1', () => {
      server.removeListener('error', onError)
      resolvePort((server.address() as { port: number }).port)
    })
  })
  let bound = false
  for (let offset = 0; offset < 20 && !bound; offset += 1) {
    try {
      actualPort = await listen(port === 0 ? 0 : port + offset)
      bound = true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
      if (port === 0) throw error
    }
  }
  if (!bound) throw new Error('端口 ' + port + '–' + (port + 19) + ' 均被占用')
  const url = 'http://127.0.0.1:' + actualPort + '/'
  const urlFile = join(root, '.runs', 'acceptance', 'report-url.txt')
  await writeFile(urlFile, url + '\n' + new Date().toISOString() + '\n', 'utf8').catch(() => {})
  console.log('验收报告页：' + url)
  console.log('根目录：' + root)
  console.log('URL 也写入：' + urlFile)
  const shutdown = () => { server.close(() => process.exit(0)) }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
