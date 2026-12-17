import { readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const output = resolve(here, '../../web/src/companion/quotes.generated.ts')
const allowedUsability = new Set(['直接可用', '需精简', '需改写'])

function sourceArgument() {
  const index = process.argv.findIndex(arg => arg === '--source' || arg === '--input')
  const arg = index >= 0 ? process.argv[index + 1] : undefined
  if (index >= 0 && (!arg || arg.startsWith('--'))) throw new Error('用法：node scripts/companion/embed-quotes.mjs --source <quotes.json>（或 --input <quotes.json>），或设置 COMPANION_QUOTES_SOURCE')
  const source = arg ?? process.env.COMPANION_QUOTES_SOURCE
  if (!source) throw new Error('缺少语料路径。用法：node scripts/companion/embed-quotes.mjs --source <quotes.json>，或设置 COMPANION_QUOTES_SOURCE')
  return resolve(source)
}

async function readCorpus(path) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const parsed = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
      const records = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.quotes) ? parsed.quotes : null
      if (!records) throw new TypeError('语料 JSON 须为数组或含 quotes 数组的对象')
      if (!Array.isArray(parsed) && Number.isInteger(parsed.count) && parsed.count !== records.length) throw new Error('语料条目数与元数据不一致，可能正被更新')
      return records
    } catch {
      if (attempt < 4) await new Promise(resolve => setTimeout(resolve, 180 * (attempt + 1)))
    }
  }
  throw new Error('读取或解析语料失败（重试 5 次），请检查文件和条目数。')
}

function embed(records) {
  const counts = new Map()
  for (const record of records) if (typeof record?.id === 'string' && record.id.trim()) counts.set(record.id.trim(), (counts.get(record.id.trim()) ?? 0) + 1)
  return records.filter(record => {
    if (!record || typeof record !== 'object') return false
    if (record.usable_in_bubble !== true || record.deprecated === true || record.action === '剔除') return false
    if (record.usable === false || record.usable === 0) return false
    if (!allowedUsability.has(record.usability) && record.usability !== undefined && record.usability !== null) return false
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const topic = typeof record.topic === 'string' ? record.topic.trim() : ''
    const text = typeof record.bubble === 'string' ? record.bubble.trim() : ''
    return !!id && counts.get(id) === 1 && !!topic && !!text
  }).map(record => ({ id: record.id.trim(), topic: record.topic.trim(), text: record.bubble.trim() }))
    .sort((a, b) => a.topic < b.topic ? -1 : a.topic > b.topic ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

function render(quotes) {
  const rows = quotes.map(quote => `  { id: ${JSON.stringify(quote.id)}, topic: ${JSON.stringify(quote.topic)}, text: ${JSON.stringify(quote.text)} },`).join('\n')
  return `// GENERATED. Entries: ${quotes.length}.\n// Regenerate with: node scripts/companion/embed-quotes.mjs --source <quotes.json>\nexport interface CompanionQuote { id: string; topic: string; text: string }\nexport const COMPANION_QUOTES: readonly CompanionQuote[] = [\n${rows}\n]\n`
}

try {
  const source = sourceArgument()
  const records = await readCorpus(source)
  const quotes = embed(records)
  if (!quotes.length) throw new Error('过滤后语料为空，未覆盖生成文件')
  const temporary = `${output}.${process.pid}.tmp`
  await writeFile(temporary, render(quotes), 'utf8')
  await rename(temporary, output)
  console.log(`Generated ${quotes.length} quotes`)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
