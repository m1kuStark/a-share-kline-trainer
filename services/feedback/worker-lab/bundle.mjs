// Build the two upload units separately. No account, network, or deploy step in the build.
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { pagesHost } from './pages.mjs'

const sha = text => createHash('sha256').update(text).digest('hex')
const root = resolve(import.meta.dirname, '..')

async function single(entry, sources, external) {
  const result = await build({
    absWorkingDir: root, entryPoints: [`worker-lab/${entry}.mjs`], bundle: true, metafile: true,
    write: false, format: 'esm', platform: 'neutral', target: 'es2022', external, logLevel: 'silent',
  })
  const inputs = Object.keys(result.metafile.inputs).sort()
  const outputs = Object.values(result.metafile.outputs)
  if (result.warnings.length || outputs.length !== 1 || result.outputFiles.length !== 1 ||
      JSON.stringify(inputs) !== JSON.stringify(sources.sort()) || outputs[0].imports.some(i => !external.includes(i.path))) {
    throw Error(`Unexpected ${entry} bundle inputs, imports or outputs`)
  }
  return result.outputFiles[0].text
}

export async function buildPair() {
  const shared = ['inbox.mjs', 'quota.mjs']
  const source = await single('pages', [...shared, 'worker-lab/relay.mjs', 'worker-lab/pages.mjs'], ['node:crypto'])
  const token = '__PAGES_BUILD_TAG__'
  if (source.split(token).length !== 2) throw Error('Expected exactly one Pages build tag')
  const revision = sha(source).slice(0, 24)
  const scheduled = await single('scheduled', [
    ...shared, 'notify.mjs', 'jobs.mjs', 'worker-lab/github-app.mjs', 'worker-lab/scheduled.mjs',
  ], ['node:crypto', 'node:buffer'])
  return { revision, pages: source.replace(token, revision), scheduled }
}

export function checkPages(response, revision, enabled) {
  if (!/^[a-f0-9]{24}$/.test(revision) || response.status !== (enabled ? 405 : 503) ||
      response.headers.get('x-feedback-state') !== (enabled ? 'on' : 'off') ||
      response.headers.get('x-feedback-build') !== revision || response.headers.get('cache-control') !== 'no-store') {
    throw Error('Pages build or receiving state mismatch; do not submit')
  }
}

async function main([command, target, state, ...rest]) {
  if (command === '--check' && pagesHost.test(target) && ['on', 'off'].includes(state) && !rest.length) {
    const { revision } = await buildPair()
    const response = await fetch(`https://${target}/feedback`, { redirect: 'error', signal: AbortSignal.timeout(8000) })
    await response.body?.cancel()
    checkPages(response, revision, state === 'on')
    console.log(`Pages ${revision} ${state}; build and switch only, not a receipt`)
    return
  }
  if (command !== '--out' || !target || state !== undefined) throw Error('Use --out <new-directory> or --check <project.pages.dev> on|off')
  const { pages, scheduled, revision } = await buildPair()
  const dir = resolve(target)
  await mkdir(dir)
  const manifest = { revision, sha256: {} }
  for (const [folder, name, code] of [['pages', '_worker.js', pages], ['maintenance', 'scheduled.mjs', scheduled]]) {
    await mkdir(join(dir, folder))
    await writeFile(join(dir, folder, name), code, { flag: 'wx' })
    manifest.sha256[`${folder}/${name}`] = sha(code)
  }
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  console.log(JSON.stringify(manifest))
}

if (import.meta.main) await main(process.argv.slice(2))
