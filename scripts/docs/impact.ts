import { execFileSync } from 'node:child_process'
import { extname } from 'node:path'
import { slash, type Card, type Issue, type WorkItem } from './metadata.js'

function matches(path: string, pattern: string): boolean {
  const escaped = slash(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '\u0000').replace(/\*\*/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
    .replace(/\u0000/g, '(?:.*/)?').replace(/\u0001/g, '.*')
  return new RegExp(`^${escaped}$`, 'i').test(path)
}

function runtimePath(path: string): boolean {
  const extension = extname(path).toLowerCase()
  if (['.md', '.mdx'].includes(extension)) return false
  // Fixtures and shipped assets affect behavior; their file extensions do not make them docs.
  if (/^(?:server|web|e2e|scripts|shared)\//i.test(path) && !/\/docs\//i.test(path)) return true
  if (['.png', '.jpg', '.jpeg', '.svg', '.pdf', '.txt'].includes(extension)) return false
  if (path.startsWith('docs/') && ['.html', '.json', '.csv'].includes(extension)) return false
  return true
}

type ImpactTask = Required<Pick<WorkItem, 'id' | 'allowed_paths' | 'docs_impact'>>
const textList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string' && item.trim().length > 0)

function usableTask(data: WorkItem): data is WorkItem & ImpactTask {
  return textList(data.allowed_paths) && data.allowed_paths.length > 0
    && textList(data.docs_impact?.update) && typeof data.docs_impact?.reason === 'string'
}

function selectTasks(cards: Card[], taskIds: string[], issues: Issue[]): ImpactTask[] {
  const known = new Map<string, WorkItem>()
  for (const { kind, data, path } of cards) {
    if (kind !== 'tasks') continue
    if (typeof data?.id !== 'string' || !data.id.trim()) {
      if (!taskIds.length) issues.push({ level: 'WARN', path, message: '任务卡缺少有效 ID，已跳过' })
    } else if (!known.has(data.id)) known.set(data.id, data) // Default root first, then CLI order.
  }
  const tasks: ImpactTask[] = []
  for (const id of taskIds.length ? taskIds : known.keys()) {
    const data = known.get(id)
    if (!data) issues.push({ level: 'ERROR', path: `task:${id}`, message: '任务不存在' })
    else if (usableTask(data)) tasks.push(data)
    else issues.push({ level: taskIds.length ? 'ERROR' : 'WARN', path: `task:${id}`,
      message: '任务卡结构不可用：allowed_paths 须为非空字符串数组，docs_impact 需要 update 路径数组和 reason 字符串。' })
  }
  return tasks
}

function impactProblems({ update, reason }: ImpactTask['docs_impact'], modified: Set<string>): string[] {
  if (update.length) return update.filter(path => !modified.has(slash(path).toLowerCase())).map(path => `${path} 已声明但相对基线未更新`)
  if (reason.trim().length < 8 || /^(?:none|n\/a|todo|无|不需要|无需更新|待定)[.。\s]*$/i.test(reason.trim())) {
    return ['运行代码有变更，docs_impact.update 为空时必须给出具体无文档影响理由（reason）。']
  }
  return []
}

export function checkImpact(root: string, cards: Card[], base: string, taskIds: string[]): { issues: Issue[]; summary: string } {
  const issues: Issue[] = []
  const scope = taskIds.length > 1 ? `tasks:${taskIds.join(',')}` : `task:${taskIds[0] ?? 'coverage'}`
  const fail = (message: string, path = scope) => issues.push({ level: 'ERROR', path, message })
  const tasks = selectTasks(cards, taskIds, issues)
  if (issues.some(issue => issue.level === 'ERROR')) return { issues, summary: '' }
  if (!/^[a-f\d]{7,40}$/i.test(base)) { fail('--base 必须是可解析的提交 SHA（7–40 位）'); return { issues, summary: '' } }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let changed: string[]
  try {
    git('rev-parse', '--verify', `${base}^{commit}`)
    changed = [...new Set([...git('diff', '--name-only', '-z', '--no-renames', base, '--').split('\0'),
      ...git('diff', '--cached', '--name-only', '-z', '--no-renames', base, '--').split('\0'),
      ...git('ls-files', '--others', '--exclude-standard', '-z').split('\0')].filter(Boolean).map(slash))].sort()
  } catch (error) {
    const stderr = (error as { stderr?: Buffer | string }).stderr
    fail(`无法读取 Git 基线/差异：${stderr ? String(stderr).trim() : String(error)}`)
    return { issues, summary: '' }
  }
  const runtime = new Set(changed.filter(runtimePath))
  const runtimeOwners = new Set<ImpactTask>()
  for (const path of changed) {
    const owners = tasks.filter(task => task.allowed_paths.some(pattern => matches(path, pattern)))
    if (!owners.length) fail(`超出 allowed_paths 范围：${path}`)
    if (runtime.has(path)) for (const task of owners) runtimeOwners.add(task)
  }
  if (runtime.size) {
    const modified = new Set(changed.map(path => path.toLowerCase()))
    const candidates = taskIds.length ? tasks : [...runtimeOwners]
    const results = candidates.map(task => ({ id: task.id, problems: impactProblems(task.docs_impact, modified) }))
    if (results.every(result => result.problems.length > 0)) {
      for (const { id, problems } of results) for (const message of problems) {
        if (taskIds.length) fail(message, `task:${id}`)
        else fail(`${id}：${message}`)
      }
    }
  }
  const label = taskIds.join(', ') || 'coverage'
  return { issues, summary: `INFO ${label}: 相对 ${base} 检查 ${changed.length} 个变更路径（工作树、暂存区及未跟踪的并集），其中 ${runtime.size} 个运行代码/配置/测试路径；这是工作树预检，不代表集成或验收。` }
}
