import { expect, it } from 'vitest'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { ENGINE_FUNCTION_NAMES, isPendingCapability } from '../../web/src/formula-engine/capabilities'
import type { MarketData } from '../../web/src/formula-engine/types/MarketData'

// V14-FORMULA-02/03 契约：本机财务快照与板块成员表按注入式 provider 接入，
// 且现势数据一律不得用于历史时点（训练推进日、遮蔽与回放）。
// V14-FORMULA-10 起「本次取不到」一律按行提示并整行留空（NaN），不让整条公式失败；
// 契约重点随之从「整式报错」改为「不得出现任何伪造值」——留空必须真的是 NaN，闸门仍然逐根生效。
// 夹具全部是合成行情、合成板块名与合成财务值，不含任何本机私有内容。

const dialect = 'tdx-a-share-v1' as const
const bars: MarketData[] = [10, 11, 12].map((close, i) => ({
  open: close, high: close + 1, low: close - 1, close, volume: 100,
  timestamp: new Date('2025-01-06').getTime() + i * 86400000,
}))
const engine = new FormulaEngine()
const stock = { code: '600000', market: 'sh', name: 'SYNTH', industry: null }

function evaluate(source: string, options: Record<string, unknown>) {
  return engine.evaluate(source, bars, { dialect, stockContext: stock, ...options } as never)
}

/** 断言这一行整行留空（不得是 0、别的编号或现势值），并返回按行记下的提示。 */
function expectLeftBlank(source: string, options: Record<string, unknown>) {
  const result = evaluate(source, options)
  expect(result.outputs[0].data.every(value => Number.isNaN(value)), source).toBe(true)
  return result.unsupported ?? []
}

it('DATA-SOURCE finance reads an injected local snapshot and reports unmapped ids', () => {
  const financeValue = (id: number) => (id === 1 ? 311059400 : id === 39 ? 9120261120 : undefined)
  expect(evaluate('X:FINANCE(1);', { contextMode: 'standalone', financeValue }).outputs[0].data).toEqual([311059400, 311059400, 311059400])
  expect(evaluate('X:FINANCE(39);', { contextMode: 'standalone', financeValue }).outputs[0].data).toEqual([9120261120, 9120261120, 9120261120])
  // 未映射编号由引擎按已实现集直接判定为未实现（不依赖注入的 provider 猜测）：
  // V14-FORMULA-10 起整行留空并按行提示，不再让整条公式失败。
  const unmapped = evaluate('X:FINANCE(4);', { contextMode: 'standalone', financeValue })
  expect(unmapped.outputs[0].data.every(value => Number.isNaN(value))).toBe(true)
  expect(unmapped.unsupported?.[0]).toMatchObject({ name: 'FINANCE(4)' })
  expect(unmapped.unsupported?.[0].reason).toContain('未实现')
  // 已映射编号但本机缺该证券/字段：仍走注入的 provider，留空并如实说明缺什么，不得用别的编号或 0 顶替。
  const missingField = expectLeftBlank('X:FINANCE(2);', { contextMode: 'standalone', financeValue })
  expect(missingField[0]).toMatchObject({ name: 'FINANCE(2)' })
  expect(missingField[0].reason).toContain('未实现或本机财务数据缺该证券/字段')
})

it('DATA-SOURCE finance without a provider reports the missing source instead of faking a value', () => {
  const notes = expectLeftBlank('X:FINANCE(1);', { contextMode: 'standalone' })
  expect(notes[0]).toMatchObject({ name: 'FINANCE(1)' })
  expect(notes[0].reason).toContain('需要注入本机财务数据源')
})

it('DATA-SOURCE current data never fills a historical training moment', () => {
  const financeValue = () => 1
  const blockNames = ['深证A股']
  for (const contextMode of ['training', 'masked', 'replay'] as const) {
    // 闸门仍然逐根生效：provider 给出的现势值一个都不得进结果。
    const finance = expectLeftBlank('X:FINANCE(1);', { contextMode, financeValue })
    expect(finance[0]?.reason, contextMode).toContain('不允许用现势数据补算历史时点')
    const block = expectLeftBlank("X:INBLOCK('深证A股');", { contextMode, blockNames })
    expect(block[0]?.reason, contextMode).toContain('不允许用现势成员表补算历史时点')
  }
  // 旧方言在训练里仍可读当前目录（既有口径，不得回退）。
  expect(engine.evaluate('X:FINANCE(1);', bars, {
    dialect: 'trainer-legacy', contextMode: 'training', stockContext: stock, financeValue,
  } as never).outputs[0].data).toEqual([1, 1, 1])
})

it('DATA-SOURCE inblock matches the whole block name and needs a string literal', () => {
  const blockNames = ['深证A股', '互联网']
  expect(evaluate("X:INBLOCK('深证A股');", { contextMode: 'standalone', blockNames }).outputs[0].data).toEqual([1, 1, 1])
  expect(evaluate("X:INBLOCK('上证A股');", { contextMode: 'standalone', blockNames }).outputs[0].data).toEqual([0, 0, 0])
  expect(evaluate("X:INBLOCK('深证');", { contextMode: 'standalone', blockNames }).outputs[0].data).toEqual([0, 0, 0])
  expect(() => evaluate('X:INBLOCK(1);', { contextMode: 'standalone', blockNames })).toThrow(/板块名字符串字面量/)
  const missing = expectLeftBlank("X:INBLOCK('深证A股');", { contextMode: 'standalone' })
  expect(missing[0]).toMatchObject({ name: 'INBLOCK' })
  expect(missing[0].reason).toContain('需要注入本机板块成员表')
})

it('DATA-SOURCE dependency report follows the injected sources and the historical gate', () => {
  const financeValue = (id: number) => (id === 1 ? 100 : undefined)
  const stateOf = (source: string, options: Record<string, unknown>) =>
    engine.inspectDependencies(source, { dialect, stockContext: stock, ...options } as never).items[0].state
  expect(stateOf('X:FINANCE(1);', { contextMode: 'standalone', financeValue })).toBe('available')
  expect(stateOf('X:FINANCE(4);', { contextMode: 'standalone', financeValue })).toBe('unsupported')
  expect(stateOf('X:FINANCE(1);', { contextMode: 'standalone' })).toBe('unavailable')
  expect(stateOf('X:FINANCE(1);', { contextMode: 'training', financeValue })).toBe('unavailable')
  expect(stateOf("X:INBLOCK('深证A股');", { contextMode: 'standalone', blockNames: ['深证A股'] })).toBe('available')
  expect(stateOf("X:INBLOCK('深证A股');", { contextMode: 'standalone' })).toBe('unavailable')
  expect(stateOf("X:INBLOCK('深证A股');", { contextMode: 'training', blockNames: ['深证A股'] })).toBe('unavailable')
})

it('DATA-SOURCE keeps the engine dispatch table and the pending table in step', () => {
  expect(ENGINE_FUNCTION_NAMES).toContain('INBLOCK')
  expect(isPendingCapability('INBLOCK')).toBe(false)
  // FINANCE(3) 的既有口径一字不改：品种类型仍由号段派生。
  expect(evaluate('X:FINANCE(3);', { contextMode: 'standalone' }).outputs[0].data).toEqual([1, 1, 1])
})
