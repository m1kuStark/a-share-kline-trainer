import { readFile, writeFile } from 'node:fs/promises'
import { join, posix } from 'node:path'
import type { Card, Issue } from './metadata.js'
import { findControlRoot } from '../workflow/bridge.js'
import { readWorkflowState, type WorkflowState } from '../workflow/state.js'

const START = '<!-- generated:status:start -->'
const END = '<!-- generated:status:end -->'
// 状态页按「GitHub 只留干净工程」口径只留本地：空检出里没有该文件。
// 生成模式用这份模板建页（不引用任何只留本地的过程文件），保证本地流程仍能产出状态页。
const TEMPLATE = `# 当前开发状态

本页从工作空间 \`.control/trainer-state.json\` 的统一当前状态及任务和阶段卡生成，是状态视图；不要手改生成区。实现、自测、集成和用户验收是不同事实，证据必须匹配提交/数据范围。状态文件与卡片漂移时先对账，再生成本页。整体目录由[文档索引](README.md)导航。

${START}
${END}
`
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ')
const link = (path: string, label = path) => `[${cell(label)}](<${posix.relative('docs', path)}>)`
const evidence = (paths: string[]) => paths.length ? paths.map((path, index) => link(path, `证据${index + 1}`)).join('；') : '未记录'

function render(cards: Card[], state?: WorkflowState): string {
  const ordered = [...cards].sort((a, b) => a.data.id.localeCompare(b.data.id, 'en'))
  const lines = ['本区由任务卡与阶段卡生成；工作状态不代表已集成或用户已验收。', '', '### 阶段', '',
    '| 阶段 | 状态 | 摘要 / 下一步 | 验证记录 | 用户验收记录 |', '|---|---|---|---|---|']
  for (const { path, data } of ordered.filter(card => card.kind === 'milestones')) {
    lines.push(`| ${link(path, `${data.id} · ${data.title}`)} | ${data.state} | ${cell(data.summary)} / ${cell(data.next_action)} | ${evidence(data.verification_refs)} | ${data.acceptance_ref ? link(data.acceptance_ref, '验收记录') : '未记录'} |`)
  }
  lines.push('', '### 未关闭任务', '', '详细下一步沿任务链接读取。', '', '| 任务 | 状态 / 负责人 | 摘要 | 验证记录 | 集成引用 | 用户验收记录 |', '|---|---|---|---|---|---|')
  for (const { path, data } of ordered.filter(card => card.kind === 'tasks' && !['closed', 'cancelled'].includes(card.data.state))) {
    const current = state?.tasks[data.id]
    const projected = current ? { ...data, state: current.status, owner: current.owner ?? data.owner, summary: current.summary ?? data.summary } : data
    lines.push(`| ${link(path, data.id)} | ${projected.state} / ${cell(projected.owner ?? '')} | ${cell(projected.summary)} | ${evidence(data.verification_refs)} | ${cell(data.integration_ref ?? '未记录')} | ${data.acceptance_ref ? link(data.acceptance_ref, '验收记录') : '未记录'} |`)
  }
  return lines.join('\n')
}

export async function updateStatus(root: string, cards: Card[], check: boolean, options: { allowMissingState?: boolean } = {}): Promise<Issue[]> {
  const path = 'docs/status.md'
  let source: string
  try { source = await readFile(join(root, path), 'utf8') } catch (error) {
    // 状态页只留本地：干净检出（如 CI）没有该文件，无从核对生成区。
    // --check 只告警不失败；生成模式按模板建页，本地流程照常产出与更新状态页。
    if (check) return [{ level: 'WARN', path, message: `状态页不存在（按「GitHub 只留干净工程」口径只留本地），跳过生成区核对：${String(error)}` }]
    source = TEMPLATE
  }
  if (source.split(START).length !== 2 || source.split(END).length !== 2 || source.indexOf(START) > source.indexOf(END)) {
    return [{ level: 'ERROR', path, message: '缺少、重复或倒置生成区标记，不覆盖手写内容。' }]
  }
  let state: WorkflowState | undefined
  const controlRoot = await findControlRoot(root)
  if (controlRoot) {
    try { state = await readWorkflowState(controlRoot) } catch (error) { return [{ level: 'ERROR', path: 'workflow-state', message: `无法读取统一状态：${String(error)}` }] }
    for (const card of cards.filter(item => item.kind === 'tasks')) {
      const current = state.tasks[card.data.id]
      if (current && current.status !== card.data.state) return [{ level: 'ERROR', path: card.path, message: `state-drift：任务卡 ${card.data.id}=${card.data.state}，统一状态=${current.status}；先完成对账，不自动猜测。` }]
    }
  }
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const generated = newline + render(cards, state).replace(/\n/g, newline) + newline
  const begin = source.indexOf(START) + START.length, end = source.indexOf(END)
  if (source.slice(begin, end) === generated) return []
  if (check) {
    // 统一状态在仓库外（.control/trainer-state.json）：CI/独立仓库没有该文件时无法判断生成区是否过期。
    // 此时只告警不失败；带状态的工作区（本地/verify:baseline）仍按 ERROR 强制。
    if (!state && options.allowMissingState) return [{ level: 'WARN', path, message: '生成区与卡片派生视图不一致，但当前环境缺少统一状态（.control/trainer-state.json），无法判断是否过期；请在带状态的工作区运行 docs:status --check。' }]
    return [{ level: 'ERROR', path, message: '生成区已过期；运行 npm run docs:status 后审查差异。' }]
  }
  await writeFile(join(root, path), source.slice(0, begin) + generated + source.slice(end), 'utf8')
  return []
}
