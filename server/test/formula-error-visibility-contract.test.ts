import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { scanFutureFunctions } from '../../web/src/formula-engine/futureFunctions'
import * as capabilities from '../../web/src/formula-engine/capabilities'
import { evaluateFormulaChart, toMarketData } from '../../web/src/formulaIndicators'
import * as studio from '../../web/src/formulaStudio'
import { evaluateOnBars } from '../src/formulas/evaluate.js'
import type { FormulaEngineModule } from '../src/formulas/engine.js'
import type { FormulaView } from '../../web/src/api'

// V14-FORMULA-01 契约：未知函数必须进依赖报告；训练模式公式失败必须留下可见原因。
// 夹具全部使用合成公式与合成名字，不含任何本机私有公式名。

const dialect = 'tdx-a-share-v1' as const
const mod = { FormulaEngine, scanFutureFunctions } as unknown as FormulaEngineModule
const rows = [{ date: '2025-01-02', open: 8, high: 10, low: 7, close: 9, volume: 200 }]
const make = (id: number, name: string, source: string, placement: 'main' | 'sub' = 'sub') =>
  ({ id, name, source, enabled: true, dialect, placement, parameters: [] } as FormulaView)
const preview = (source: string) => evaluateOnBars(mod, {
  source, bars: toMarketData(rows), dates: rows.map(b => b.date), limit: 1, timeframe: '1D', dialect,
})
const itemsOf = (source: string) => new FormulaEngine().inspectDependencies(source, { dialect }).items

it('FEV-UNKNOWN-FUNCTION-REPORTED lists a function the engine does not implement as a missing dependency', () => {
  const report = preview('A:UNKNOWNFN(CLOSE,2);')
  const unknown = report.dependencies?.items.find(item => item.field === 'UNKNOWNFN')
  expect(unknown, '未知函数必须出现在依赖报告里，不能只在运行时抛 Unknown function').toBeDefined()
  expect(unknown?.state).toBe('unsupported')
  // 未知函数不是数据缺项：不得占用 firstMissing。
  expect(report.dependencies?.firstMissing).toBeNull()
  // 求值语义不变：引擎照旧拒绝这个函数。
  expect(report.ok).toBe(false)
  expect(report.error?.message).toMatch(/UNKNOWNFN/)
  // 引擎直连接口同样要报出来。
  expect(itemsOf('A:UNKNOWNFN(CLOSE,2);').find(item => item.field === 'UNKNOWNFN')?.state).toBe('unsupported')
})

it('FEV-UNKNOWN-VS-DATA-MISSING separates unimplemented functions from missing data and keeps pending wording', () => {
  const unknown = itemsOf('A:UNKNOWNFN(CLOSE,2);').find(item => item.field === 'UNKNOWNFN')
  const clock = itemsOf('A:FROMOPEN;').find(item => item.field === 'FROMOPEN')
  expect(unknown?.state).toBe('unsupported')
  expect(clock?.state).toBe('unavailable')
  expect(unknown?.reason).not.toBe(clock?.reason)
  expect(unknown?.reason).toMatch(/未实现|拼写/)
  // 既有 pending 能力的措辞与状态一字不改。
  expect(clock).toMatchObject({
    purpose: '开盘后经过的分钟', source: '盘中交易时钟', reason: '日、周、月 K 不包含盘中时钟',
  })
  // V14-FORMULA-04：DRAWTEXT_FIX 已由引擎派发——既不是未知函数，也不再是 pending 的 unsupported 绘图缺项。
  expect(itemsOf("A:DRAWTEXT_FIX(1,0,0,0,'T');").find(item => item.field === 'DRAWTEXT_FIX')).toBeUndefined()
  expect(itemsOf("A:DRAWTEXT_FIX(1,0,0,0,'T');").filter(item => /拼写/.test(item.reason))).toEqual([])
  // 引擎已实现的函数不得被当成未知函数。
  for (const source of ['A:MA(CLOSE,5);', "A:DRAWTEXT(1,CLOSE,'T');", "A:NAMELIKE('60');", 'A:CURRBARSCOUNT();',
    'A:CON2STR(CLOSE,2);', 'A:VAR2STR(CLOSE,2);', 'A:SAR(4,2,20);']) {
    expect(itemsOf(source).filter(item => /拼写/.test(item.reason)), source).toEqual([])
  }
  expect(itemsOf('A:MA(CLOSE,5);')).toEqual([])
})

it('FEV-TRAINING-FORMULA-FAILURE-VISIBLE keeps a visible reason when a mounted formula fails', async () => {
  const renders = evaluateFormulaChart({
    bars: rows, timeframe: '1D', contextMode: 'training',
    formulas: [make(11, 'MAINPROBE', 'A:UNKNOWNFN(CLOSE,2);', 'main'), make(12, 'SUBPROBE', 'A:UNKNOWNFN(CLOSE,2);', 'sub')],
  })
  expect(renders.every(render => !!render.error)).toBe(true)
  const failures = studio.formulaPaneFailures(
    studio.formulaPaneBindings({
      main: { kind: 'formula', formulaId: 11 },
      sub: [{ kind: 'formula', formulaId: 12 }, { kind: 'none' }, { kind: 'none' }],
    }),
    renders,
  )
  expect(failures).toHaveLength(2)
  const main = failures.find(failure => failure.pane === 'main')
  expect(main?.formulaName).toBe('MAINPROBE')
  expect(main?.text).toMatch(/MAINPROBE/)
  expect(main?.text).toMatch(/UNKNOWNFN/)
  expect(main?.missing).toContain('UNKNOWNFN')
  const sub = failures.find(failure => failure.pane === 'sub')
  expect(sub?.slot).toBe(0)
  expect(sub?.formulaName).toBe('SUBPROBE')
  expect(sub?.text).toMatch(/UNKNOWNFN/)
  // 求值成功的公式不产生失败提示。
  const ok = evaluateFormulaChart({
    bars: rows, timeframe: '1D', contextMode: 'training', formulas: [make(13, 'GOODPROBE', 'A:CLOSE;', 'main')],
  })
  expect(studio.formulaPaneFailures(
    studio.formulaPaneBindings({ main: { kind: 'formula', formulaId: 13 }, sub: [] }), ok,
  )).toEqual([])
  // 训练页与图表必须把失败原因渲染出来，且不得弹模态框。
  const training = await readFile(new URL('../../web/src/views/Training.vue', import.meta.url), 'utf8')
  const chart = await readFile(new URL('../../web/src/components/KlineChart.vue', import.meta.url), 'utf8')
  expect(training).toMatch(/formulaPaneFailures/)
  expect(chart).toMatch(/formulaPaneFailures/)
  // 可操作角标打开非模态详情；不能用阻塞式 alert。
  expect(chart).toMatch(/<button [^>]*class="pane-failure"[^>]*aria-haspopup="dialog"/s)
  expect(chart).toMatch(/class="pane-diagnostic-panel" role="dialog"/)
  expect(training).not.toMatch(/\balert\(/)
  expect(chart).not.toMatch(/\balert\(/)
})

it('FEV-ENGINE-FUNCTION-SET-MATCHES-INTERPRETER keeps the reported function set aligned with the interpreter dispatch table', async () => {
  const source = await readFile(new URL('../../web/src/formula-engine/interpreter/Interpreter.ts', import.meta.url), 'utf8')
  const start = source.indexOf('visitFunctionCall(node: FunctionCall)')
  const end = source.indexOf('\n  private ', start + 10)
  const body = source.slice(start, end > 0 ? end : source.length)
  const table = source.slice(source.indexOf('const fixedPointwise'), source.indexOf('const bareBarCounters'))
  const counters = source.slice(source.indexOf('const bareBarCounters'), source.indexOf('const bareBarCounters') + 400)
  const dispatched = new Set([
    ...[...body.matchAll(/case '([A-Z0-9_]+)':/g)].map(match => match[1]),
    ...[...body.matchAll(/functionName === '([A-Z0-9_]+)'/g)].map(match => match[1]),
    ...[...table.matchAll(/\['([A-Z0-9_]+)'/g)].map(match => match[1]),
    ...[...counters.matchAll(/\['([A-Z0-9_]+)'/g)].map(match => match[1]),
  ])
  const reported = new Set(capabilities.ENGINE_FUNCTION_NAMES ?? [])
  // 引擎未派发的函数名不得出现在报告的实现集里（否则真正的未知函数会被放过）。
  expect([...reported].filter(name => !dispatched.has(name))).toEqual([])
  // 解释器派发的函数名不得漏掉（否则已实现的函数会被误报成未知函数）。FROMOPEN 由 pending 表接管。
  expect([...dispatched].filter(name => !reported.has(name) && name !== 'FROMOPEN')).toEqual([])
  // 运行期口径：实现集里的名字不得被引擎以「Unknown function」拒绝。
  const engine = new FormulaEngine()
  const data = toMarketData(rows)
  for (const name of reported) {
    let message = ''
    try { engine.evaluate('OUT:' + name + '();', data, { dialect }) } catch (error) { message = String((error as Error)?.message ?? '') }
    expect(message, name).not.toMatch(/Unknown function/)
  }
})

// ===== V14-FORMULA-01 修复轮（独立审查 I-1／I-2／Minor-1）=====
// 夹具仍全部合成：只用公开函数名与合成公式名，不含任何本机私有公式名。

it('FEV-PANE-FAILURE-AUTHORITATIVE-REASON keeps the runtime error and lists the first missing field first', () => {
  // V14-FORMULA-CTX-01：HYBLOCK/FINANCE(3) 这类数据缺项改为按行留空，不再整条失败；
  // 夹具补一条真正的整条错误（未知函数），失败提示这条路径仍要走通。
  const renders = evaluateFormulaChart({
    bars: rows, timeframe: '1D', contextMode: 'training',
    formulas: [make(21, 'ORDERPROBE', 'A:HYBLOCK; B:FINANCE(3); C:UNKNOWNFN(CLOSE,2);', 'main')],
  })
  const render = renders[0]
  expect(render.error, '夹具必须真的整条求值失败').toBeTruthy()
  // 按行留空后不再有「首缺」：缺项清单按依赖报告的既有顺序。
  expect(render.dependencies?.firstMissing).toBeNull()
  const failures = studio.formulaPaneFailures(
    studio.formulaPaneBindings({ main: { kind: 'formula', formulaId: 21 }, sub: [] }),
    renders,
  )
  expect(failures).toHaveLength(1)
  const failure = failures[0]
  // 权威原因恒在文本里：真实求值错误不得被依赖清单顶掉。
  expect(failure.text).toContain(render.error!)
  // 缺项顺序：只算真正阻断的项，保持依赖报告的既有顺序。
  expect(failure.missing).toEqual(['FINANCE(3)', 'HYBLOCK', 'UNKNOWNFN'])
  // 「权威首缺置首」的排序规则仍须生效：引擎给出 firstMissing 时它排首位，其余保持报告顺序。
  const led = studio.formulaPaneFailures(
    studio.formulaPaneBindings({ main: { kind: 'formula', formulaId: 21 }, sub: [] }),
    [{ ...render, dependencies: { ...render.dependencies!, firstMissing: 'HYBLOCK' } }],
  )
  expect(led[0].missing).toEqual(['HYBLOCK', 'FINANCE(3)', 'UNKNOWNFN'])
})

it('FEV-PANE-FAILURE-BOUNDED-TEXT caps the listed gaps and keeps the banner from covering the chart', async () => {
  // V14-FORMULA-CTX-01：缺项类失败改为按行留空，不再整条失败；
  // 夹具补一条真正的整条错误（未知函数），横幅的缺项上限与文案长度仍要钉住。
  const renders = evaluateFormulaChart({
    bars: rows, timeframe: '1D', contextMode: 'training',
    formulas: [make(22, 'GAPPROBE', "A:HYBLOCK; B:DYBLOCK; C:GNBLOCK; D:FGBLOCK; E:HY_INDEXC; F:NAMELIKE('60'); G:FINANCE(3); H:FROMOPEN; I:UNKNOWNFN(1);", 'main')],
  })
  const render = renders[0]
  expect(render.error, '夹具必须真的整条求值失败').toBeTruthy()
  const failures = studio.formulaPaneFailures(
    studio.formulaPaneBindings({ main: { kind: 'formula', formulaId: 22 }, sub: [] }),
    renders,
  )
  const failure = failures[0]
  expect(failure.missing).toHaveLength(9)
  // 逐条列出的缺项有上限（只列前 5 项），其余只报总数；文案长度有界。
  expect(failure.text).toContain('…等 9 项')
  expect(failure.text).not.toContain('HY_INDEXC')
  expect(failure.text.length).toBeLessThan(400)
  expect(failure.details).toContain(render.error)
  for (const name of failure.missing) expect(failure.details.some(detail => detail.includes(name))).toBe(true)
  const chart = await readFile(new URL('../../web/src/components/KlineChart.vue', import.meta.url), 'utf8')
  const badgeRule = /\.pane-failure \{([^}]+)\}/.exec(chart)?.[1]
  expect(badgeRule).toMatch(/height:\s*20px/)
  expect(badgeRule).toMatch(/pointer-events:\s*auto/)
  expect(chart).toMatch(/\.pane-diagnostic-panel \{[^}]*overflow:\s*auto/)
  // 状态行有行数钳制，不再把整屏往下推。
  const training = await readFile(new URL('../../web/src/views/Training.vue', import.meta.url), 'utf8')
  const statusStart = training.indexOf('.formula-chart-status {')
  expect(statusStart).toBeGreaterThan(-1)
  const statusRule = training.slice(statusStart, training.indexOf('}', statusStart))
  expect(statusRule).toMatch(/-webkit-line-clamp:\s*\d+/)
  // 字号硬下限 11px（tokens.css）。
  const tokens = await readFile(new URL('../../web/src/tokens.css', import.meta.url), 'utf8')
  expect(tokens).toMatch(/--font-size-xs:\s*11px/)
  expect(badgeRule).toMatch(/font-size:\s*var\(--font-size-xs\)/)
})

it('FEV-PANE-FAILURE-NONBLOCKING-EVIDENCE separates evidence notes from blocking gaps', () => {
  const renders = evaluateFormulaChart({
    bars: rows, timeframe: '1D', contextMode: 'training',
    formulas: [{ id: 23, name: 'MIXPROBE', source: 'A:HYBLOCK; B:UNKNOWNFN(CLOSE,2);', enabled: true, dialect: 'trainer-legacy' as const, placement: 'main' as const, parameters: [] } as FormulaView],
    stockContext: { code: '600000', name: 'PROBE', industry: { name: 'IND' } },
  })
  const render = renders[0]
  expect(render.error, '夹具必须真的求值失败').toBeTruthy()
  const failures = studio.formulaPaneFailures(
    studio.formulaPaneBindings({ main: { kind: 'formula', formulaId: 23 }, sub: [] }),
    renders,
  )
  const failure = failures[0]
  // 缺项只算真正阻断求值的项（unavailable／unsupported）。
  expect(failure.missing).toEqual(['UNKNOWNFN'])
  expect(failure.notes).toContain('HYBLOCK')
  // 权威原因恒在文本里。
  expect(failure.text).toContain(render.error!)
  // 文案上区分缺项与证据提示。
  expect(failure.text).toMatch(/缺项：UNKNOWNFN/)
  expect(failure.text).toMatch(/提示：HYBLOCK/)
})
