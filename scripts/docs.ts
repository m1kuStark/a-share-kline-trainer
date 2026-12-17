import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readCards } from './docs/metadata.js'
import { updateStatus } from './docs/status.js'
import { validateCards } from './docs/validate.js'
import { checkLinks } from './docs/links.js'
import { checkImpact } from './docs/impact.js'
export interface DocsResult { exitCode: number; messages: string[] }

type DocsCommand = { name: 'check' } | { name: 'status'; check: boolean }
  | { name: 'impact'; base: string; cardRoots: string[]; taskIds: string[] }

function parseCommand([name, ...args]: string[]): DocsCommand | undefined {
  if (name === 'check' && !args.length) return { name }
  if (name === 'status' && (!args.length || (args.length === 1 && args[0] === '--check'))) return { name, check: !!args.length }
  if (name !== 'impact') return
  let base: string | undefined
  const cardRoots = new Set<string>(), taskIds = new Set<string>()
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1]
    if (!value?.trim() || value.startsWith('--')) return
    if (flag === '--base' && base === undefined) base = value
    else if (flag === '--task') taskIds.add(value)
    else if (flag === '--cards') cardRoots.add(value)
    else return
  }
  if (base !== undefined) return { name, base, cardRoots: [...cardRoots], taskIds: [...taskIds] }
}

export async function runDocs(root: string, args: string[]): Promise<DocsResult> {
  const command = parseCommand(args)
  if (!command) return { exitCode: 1, messages: ['用法：tsx scripts/docs.ts check | impact --base SHA [--cards 目录]... [--task ID]... | status [--check]'] }
  const { cards, issues } = await readCards(root)
  issues.push(...await validateCards(root, cards))
  const messages: string[] = []
  if (command.name === 'check') issues.push(...await checkLinks(root))
  if (!issues.some(issue => issue.level === 'ERROR')) {
    if (command.name === 'impact') {
      // External evidence can stay in its originating worktree; only import task contracts.
      for (const dir of command.cardRoots) {
        const external = await readCards(root, dir)
        cards.push(...external.cards)
        issues.push(...external.issues)
      }
      const result = checkImpact(root, cards, command.base, command.taskIds)
      issues.push(...result.issues)
      if (result.summary) messages.push(result.summary)
    } else issues.push(...await updateStatus(root, cards, command.name === 'check' || command.check, { allowMissingState: process.env.TRAINER_DOCS_ALLOW_MISSING_STATE === '1' }))
  }
  return { exitCode: issues.some(issue => issue.level === 'ERROR') ? 1 : 0,
    messages: [...issues.map(issue => `${issue.level} ${issue.path}: ${issue.message}`), ...messages,
      `INFO ${command.name}: ${issues.filter(issue => issue.level === 'ERROR').length} errors, ${issues.filter(issue => issue.level === 'WARN').length} warnings；不更改任务/验收状态。`] }
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  runDocs(process.cwd(), process.argv.slice(2)).then(result => {
    for (const message of result.messages) console.log(message)
    process.exitCode = result.exitCode
  }).catch(error => { console.error(error); process.exitCode = 1 })
}
