import { spawn } from 'node:child_process'
import { open, readFile, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { BrowserEvidence } from './gate-lib.js'
import { runEnv, type RunManifest } from '../runtime/run.js'

export function minimalConfig(run: RunManifest, acceptanceDir: string): string {
  const artifacts = run.artifactsDir
  return [
    "import { defineConfig } from '@playwright/test'",
    '',
    'export default defineConfig({',
    '  testDir: ' + JSON.stringify(acceptanceDir) + ',',
    "  testMatch: 'minimal-smoke.spec.ts',",
    '  use: {',
    '    baseURL: ' + JSON.stringify(run.baseURL ?? '') + ',',
    "    channel: 'msedge',",
    '    viewport: { width: 1440, height: 900 },',
    "    trace: 'off',",
    '  },',
    '  expect: { timeout: 15_000 },',
    '  workers: 1,',
    '  retries: 0,',
    '  reporter: [',
    "    ['list'],",
    "    ['json', { outputFile: " + JSON.stringify(join(artifacts, 'gate-browser.json')) + ' }],',
    "    ['html', { open: 'never', outputFolder: " + JSON.stringify(join(artifacts, 'gate-html')) + ' }],',
    '  ],',
    '  outputDir: ' + JSON.stringify(join(artifacts, 'gate-test-results')) + ',',
    '})',
    '',
  ].join('\n')
}

export async function runPlaywright(run: RunManifest, args: string[], logName: string): Promise<{ exitCode: number | null; durationMs: number; logPath: string }> {
  const logPath = join(run.artifactsDir, logName)
  const log = await open(logPath, 'a')
  const started = Date.now()
  try {
    const child = spawn(process.execPath, [join(run.root, 'node_modules/@playwright/test/cli.js'), ...args], {
      cwd: run.root, env: runEnv(run), windowsHide: true, stdio: ['ignore', log.fd, log.fd],
    })
    const exitCode = await new Promise<number | null>((resolveCode, reject) => {
      child.once('error', reject)
      child.once('close', code => resolveCode(code))
    })
    return { exitCode, durationMs: Date.now() - started, logPath }
  } finally {
    await log.close()
  }
}

export async function collectScreenshots(directory: string, limit = 12): Promise<string[]> {
  const found: string[] = []
  async function walk(current: string): Promise<void> {
    if (found.length >= limit) return
    let entries
    try { entries = await readdir(current, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (found.length >= limit) return
      const path = join(current, entry.name)
      if (entry.isDirectory()) await walk(path)
      else if (/\.(png|jpe?g|webp)$/i.test(entry.name)) found.push(path)
    }
  }
  await walk(directory)
  return found.slice(0, limit)
}

interface JsonSuite {
  title?: string
  specs?: Array<{ title?: string; ok?: boolean }>
  suites?: JsonSuite[]
}

export async function summarizePlaywrightResults(path: string): Promise<{ stats: Record<string, unknown> | null; failedTests: string[] }> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as { stats?: Record<string, unknown>; suites?: JsonSuite[] }
    const failedTests: string[] = []
    const visit = (suite: JsonSuite, prefix: string[]) => {
      const title = suite.title ? [...prefix, suite.title] : prefix
      for (const spec of suite.specs ?? []) {
        if (spec.ok === false) failedTests.push([...title, spec.title ?? ''].filter(Boolean).join(' > '))
      }
      for (const child of suite.suites ?? []) visit(child, title)
    }
    for (const suite of parsed.suites ?? []) visit(suite, [])
    return { stats: parsed.stats ?? null, failedTests: failedTests.slice(0, 10) }
  } catch {
    return { stats: null, failedTests: [] }
  }
}

export function emptyBrowser(): BrowserEvidence {
  return {
    mode: 'skipped', spec: null, command: null, exitCode: null, durationMs: null, logPath: null,
    resultsPath: null, reportDir: null, screenshots: [], stats: null, failedTests: [], error: null,
  }
}

export function browserCommand(args: string[]): string {
  return 'node node_modules/@playwright/test/cli.js ' + args.map(arg => (/[\s"]/.test(arg) ? JSON.stringify(arg) : arg)).join(' ')
}

export function describeArtifacts(evidence: BrowserEvidence): string {
  const parts: string[] = []
  if (evidence.exitCode !== null) parts.push('退出码 ' + evidence.exitCode)
  if (evidence.durationMs !== null) parts.push(Math.round(evidence.durationMs / 1000) + ' s')
  if (evidence.resultsPath) parts.push('结果 ' + basename(evidence.resultsPath))
  return parts.join('，')
}
