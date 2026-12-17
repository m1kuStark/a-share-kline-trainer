import { describe, expect, it } from 'vitest'
// @ts-expect-error -- scripts/git 下的纯 ESM 脚本没有类型声明；Vitest 直接执行，不做类型检查。
import * as flowModule from '../../scripts/git/check-process-flow.mjs'

interface StatusRun { launched: boolean; failed: boolean; output: string; error: unknown }
interface StatusResult { state: string; detail: string }
interface FlowInput {
  staged: string[]; branch: string; hasCardsDir: boolean; cardExists: boolean
  statusState: string; statusDetail?: string; engineering: string[]
}
interface FlowResult { blocks: string[]; notes: string[] }

const { classifyStatusRun, evaluate } = flowModule as unknown as {
  classifyStatusRun: (run: StatusRun) => StatusResult
  evaluate: (input: FlowInput) => FlowResult
}

const base: FlowInput = {
  staged: ['scripts/git/check-process-flow.mjs'],
  branch: 'main',
  hasCardsDir: true,
  cardExists: true,
  statusState: 'fresh',
  engineering: ['scripts/git/check-process-flow.mjs'],
}

describe('check-process-flow：状态页判定必须明确', () => {
  it('tsx 缺失、没有结果行 → unknown，并保留真实输出', () => {
    const result = classifyStatusRun({
      launched: true,
      failed: true,
      output: "npm error\n'tsx' is not recognized as an internal or external command,\noperable program or batch file.",
      error: { status: 1 },
    })
    expect(result.state).toBe('unknown')
    expect(result.detail).toContain('没有产出结果行')
    expect(result.detail).toContain('tsx')
    expect(result.detail).toContain('not recognized')
  })

  it('npm 未能启动 → unknown', () => {
    const result = classifyStatusRun({ launched: false, failed: true, output: '', error: { code: 'EINVAL', syscall: 'spawnSync npm.cmd' } })
    expect(result.state).toBe('unknown')
    expect(result.detail).toContain('未能启动')
  })

  it('状态页无法判定时，改运行代码的提交被阻断', () => {
    const { blocks, notes } = evaluate({ ...base, statusState: 'unknown', statusDetail: 'npm run docs:status -- --check 没有产出结果行（退出码 1）' })
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toContain('无法核对状态页')
    expect(blocks[0]).toContain('阻断')
    expect(notes.some(note => note.includes('无法判定'))).toBe(false)
  })

  it('状态页无法判定时，只改文档也不降级为提示', () => {
    const { blocks } = evaluate({ ...base, staged: ['docs/engineering/documentation.md'], engineering: [], statusState: 'unknown', statusDetail: 'tsx 不可用' })
    expect(blocks).toHaveLength(1)
  })

  it('状态页最新 → 不阻断', () => {
    expect(evaluate(base).blocks).toHaveLength(0)
  })

  it('状态页过期 + 改运行代码 → 阻断；只改文档 → 提示', () => {
    expect(evaluate({ ...base, statusState: 'stale' }).blocks).toHaveLength(1)
    expect(evaluate({ ...base, staged: ['docs/engineering/documentation.md'], engineering: [], statusState: 'stale' }).blocks).toHaveLength(0)
  })

  it('docs:status 跑成但报其他文档问题 → 仍是提示（不是无法判定）', () => {
    const { blocks, notes } = evaluate({ ...base, statusState: 'other', statusDetail: 'ERROR docs/status.md: state-drift' })
    expect(blocks).toHaveLength(0)
    expect(notes.some(note => note.includes('仅提示，不阻断'))).toBe(true)
  })
})
