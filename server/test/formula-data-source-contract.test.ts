import Fastify, { type FastifyInstance } from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FormulaEngine, scanFutureFunctions } from '../../web/src/formula-engine/index'
import { migrateDatabase } from '../src/db.js'
import { timestampOfDate } from '../src/formulas/data.js'
import { shiftDate } from '../src/train/random-mode.js'
import { buildFormulaProviders, registerFormulaRoutes, type FormulaProviderSources } from '../src/formulas/api.js'
import { evaluateOnBars } from '../src/formulas/evaluate.js'
import type { FormulaEngineModule } from '../src/formulas/engine.js'
import type { FormulaBar } from '../src/formulas/types.js'
import type { BlockSnapshot } from '../src/tdx/blocks.js'
import type { CrossSymbolQuery, CrossSymbolSeries } from '../src/tdx/cross-symbol.js'
import type { FinanceSnapshot } from '../src/tdx/finance.js'
import type { TdxMarket } from '../src/tdx/stocks.js'
import type { AppConfig } from '../src/config.js'

// V14-FORMULA-ALIGN-01 契约：本机数据源（FINANCE / INBLOCK / 跨品种）与引擎注入点的接线。
// 夹具全部是合成的行情、快照与公式：不读真实 TDX 目录，不含任何本机私有公式名、公式正文或自创变量名。
// 期望值按契约独立推导（股本单位万股、金额单位千元、市值＝股本×末根收盘价、板块名整名精确匹配）。

const CODE = '600519'
const SYMBOL = 'sh600519'
const DIALECT = 'tdx-a-share-v1' as const
/** 随机训练（隐藏时间）会话的日期偏移天数：跨月取值，确保平移不是同月内的假象。 */
const OFFSET_DAYS = -30

const engineModule = { FormulaEngine, scanFutureFunctions } as unknown as FormulaEngineModule
const engineProvider = async () => engineModule

/** 合成日线记录（.day 格式：32 字节定长）。 */
function dayRecord(date: number, close: number): Buffer {
  const buffer = Buffer.alloc(32)
  buffer.writeInt32LE(date, 0)
  buffer.writeInt32LE(Math.round(close * 100), 4)
  buffer.writeInt32LE(Math.round(close * 100), 8)
  buffer.writeInt32LE(Math.round(close * 100), 12)
  buffer.writeInt32LE(Math.round(close * 100), 16)
  buffer.writeFloatLE(close * 100, 20)
  buffer.writeInt32LE(100, 24)
  return buffer
}

/** 本机目录夹具：sh600519 三根日线，末根收盘 11.5（末根收盘价＝市值价格基准）。 */
const FIXTURE_DATES = ['2026-09-01', '2026-09-02', '2026-09-03']
const FIXTURE_CLOSES = [10.5, 11, 11.5]

async function createFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'formula-data-source-'))
  await mkdir(join(root, 'vipdoc', 'sh', 'lday'), { recursive: true })
  await mkdir(join(root, 'T0002', 'hq_cache'), { recursive: true })
  await writeFile(join(root, 'vipdoc', 'sh', 'lday', SYMBOL + '.day'), Buffer.concat(
    FIXTURE_DATES.map((date, index) => dayRecord(Number(date.replaceAll('-', '')), FIXTURE_CLOSES[index])),
  ))
  return root
}

/** 合成财务快照：一行 600519；股本单位万股、金额单位千元（与本机 base.dbf 同口径）。 */
function financeSnapshotOf(): FinanceSnapshot {
  const values = new Map<string, string | number | null>([
    ['ZGB', 1000],
    ['LTAG', 800],
  ])
  return { fields: [], recordCount: 1, records: new Map([[CODE, values]]) }
}

/** 合成板块快照：sh600519 属于「合成概念板块」与「合成行业」。 */
function blockSnapshotOf(): BlockSnapshot {
  return {
    blocks: [
      { name: '合成概念板块', rawName: '合成概念板块', category: 'concept', source: 'synthetic' },
      { name: '合成行业', rawName: '合成行业', category: 'industry', source: 'synthetic' },
    ],
    membership: new Map([[SYMBOL, ['合成概念板块']]]),
    industryNames: new Map([[CODE, '合成行业']]),
    regionNames: new Map(),
    warnings: [],
  }
}

/** 合成跨品种日线：2026-09-01 与 2026-09-03 有值，09-02 缺（对齐后该根必须留空）。 */
function crossSymbolSeriesOf(): CrossSymbolSeries {
  const dates = ['2026-09-01', '2026-09-03']
  const closes = [100, 300]
  const bars: FormulaBar[] = dates.map((date, index) => ({
    timestamp: timestampOfDate(date),
    open: closes[index], high: closes[index], low: closes[index], close: closes[index],
    volume: 1000, amount: closes[index] * 1000,
  }))
  return { market: 'sz', code: '399005', bars, totalBars: bars.length, truncated: false }
}

interface SourceOverrides {
  finance?: () => Promise<FinanceSnapshot>
  block?: () => Promise<BlockSnapshot>
  markets?: (code: string) => Promise<TdxMarket[]>
  series?: (market: TdxMarket, code: string, query: CrossSymbolQuery) => Promise<CrossSymbolSeries>
}

/** 合成数据源：默认只认 399005 在 sz 有日线；跨品种查询口径记录在 queries 里供断言。 */
function syntheticSources(overrides: SourceOverrides, queries: CrossSymbolQuery[]): FormulaProviderSources {
  return {
    financeSnapshot: overrides.finance ?? (async () => financeSnapshotOf()),
    blockSnapshot: overrides.block ?? (async () => blockSnapshotOf()),
    marketsWithDaily: overrides.markets ?? (async (code) => (code === '399005' ? ['sz'] : [])),
    crossSymbolSeries: overrides.series ?? (async (_market, _code, query) => {
      queries.push(query)
      return crossSymbolSeriesOf()
    }),
  }
}

async function withApp(
  run: (context: { app: FastifyInstance; queries: CrossSymbolQuery[] }) => Promise<void>,
  overrides: SourceOverrides = {},
): Promise<void> {
  const root = await createFixture()
  const database = new DatabaseSync(':memory:')
  migrateDatabase(database)
  const app = Fastify()
  const config: AppConfig = { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: root }
  const queries: CrossSymbolQuery[] = []
  registerFormulaRoutes(app, config, database, {
    engine: engineProvider,
    sources: () => syntheticSources(overrides, queries),
  })
  try {
    await run({ app, queries })
  } finally {
    await app.close()
    database.close()
    await rm(root, { recursive: true, force: true })
  }
}

function evaluate(app: FastifyInstance, payload: Record<string, unknown>) {
  return app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload })
}

/** 引擎级夹具：同一组合成日线（与路由夹具同日期）。 */
const SYNTH_BARS: FormulaBar[] = FIXTURE_DATES.map((date, index) => ({
  timestamp: timestampOfDate(date),
  open: FIXTURE_CLOSES[index], high: FIXTURE_CLOSES[index], low: FIXTURE_CLOSES[index], close: FIXTURE_CLOSES[index],
  volume: 100, amount: FIXTURE_CLOSES[index] * 100,
}))

describe('V14-FORMULA-ALIGN-01 本机数据源接线契约', () => {

  it('FINANCE：已映射编号按本机快照取值，未映射编号如实报缺（不返回 0）', async () => {
    await withApp(async ({ app }) => {
      const mapped = await evaluate(app, { code: CODE, source: 'F:FINANCE(1);' })
      expect(mapped.statusCode).toBe(200)
      const body = mapped.json()
      expect(body.ok).toBe(true)
      // 总股本 1000 万股 → 10000000 股。
      expect(body.outputs[0].data).toEqual([10000000, 10000000, 10000000])
      // 依赖报告要反映注入状态。
      const item = body.dependencies.items.find((entry: { field: string }) => entry.field === 'FINANCE(1)')
      expect(item?.state).toBe('available')
      for (const id of [4, 14, 16, 99, 102]) {
        const missing = await evaluate(app, { code: CODE, source: 'F:FINANCE(' + id + ');' })
        expect(missing.statusCode, 'FINANCE(' + id + ')').toBe(200)
        const failed = missing.json()
        // V14-FORMULA-10：未映射编号按行提示并留空（null），其余语句照常求值，不再整体报错。
        expect(failed.ok, 'FINANCE(' + id + ')').toBe(true)
        expect(failed.outputs[0].data, 'FINANCE(' + id + ')').toEqual([null, null, null])
        expect(failed.warnings.join('；'), 'FINANCE(' + id + ')').toContain('FINANCE(' + id + ') 不支持')
        expect(failed.warnings.join('；'), 'FINANCE(' + id + ')').toContain('未实现')
        const dependency = failed.dependencies.items.find((entry: { field: string }) => entry.field === 'FINANCE(' + id + ')')
        expect(dependency?.state, 'FINANCE(' + id + ')').toBe('unsupported')
      }
    })
  })

  it('FINANCE(39)/(40)：市值按本次求值行情序列的末根收盘价计', async () => {
    await withApp(async ({ app }) => {
      const total = await evaluate(app, { code: CODE, source: 'F:FINANCE(39);' })
      expect(total.json().outputs[0].data).toEqual([115000000, 115000000, 115000000])
      const circulating = await evaluate(app, { code: CODE, source: 'F:FINANCE(40);' })
      expect(circulating.json().outputs[0].data).toEqual([92000000, 92000000, 92000000])
    })
  })

  it('INBLOCK：命中返回 1；未命中与近似名都返回 0（整名精确匹配）', async () => {
    await withApp(async ({ app }) => {
      const hit = await evaluate(app, { code: CODE, source: "B:INBLOCK('合成概念板块');" })
      expect(hit.json().outputs[0].data).toEqual([1, 1, 1])
      const industry = await evaluate(app, { code: CODE, source: "B:INBLOCK('合成行业');" })
      expect(industry.json().outputs[0].data).toEqual([1, 1, 1])
      const partial = await evaluate(app, { code: CODE, source: "B:INBLOCK('合成概念');" })
      expect(partial.json().outputs[0].data).toEqual([0, 0, 0])
      const absent = await evaluate(app, { code: CODE, source: "B:INBLOCK('合成概念板块X');" })
      expect(absent.json().outputs[0].data).toEqual([0, 0, 0])
    })
  })

  it('训练上下文（tdx 方言）：引擎闸门拒绝 FINANCE(n≠3) 与 INBLOCK，服务端不重复过滤', async () => {
    const warnings: string[] = []
    const providers = await buildFormulaProviders({
      engine: engineModule,
      source: 'X:CLOSE;',
      contextMode: 'training',
      identity: { market: 'sh', code: CODE },
      observation: { currentDate: '2026-09-03', currentPhase: 'close' },
      timeframe: '1D',
      price: 11.5,
      lastDate: '2026-09-03',
      warnings,
      sources: syntheticSources({}, []),
    })
    // 服务端无条件注入：现势数据闸门由引擎自己施加，两处口径不重复实现。
    expect(providers.financeValue).toBeTypeOf('function')
    expect(providers.blockNames).toContain('合成概念板块')

    const finance = evaluateOnBars(engineModule, {
      source: 'F:FINANCE(1);', bars: SYNTH_BARS, dates: FIXTURE_DATES, limit: SYNTH_BARS.length,
      dialect: DIALECT, contextMode: 'training',
      financeValue: providers.financeValue, blockNames: providers.blockNames,
    })
    // V14-FORMULA-10：闸门拒绝不再让整条公式失败——该行留空并按行提示，其余语句照常求值。
    expect(finance.ok).toBe(true)
    if (!finance.ok) return
    expect(finance.outputs[0].data).toEqual([null, null, null])
    expect(finance.warnings.join('；')).toContain('FINANCE(1)')
    expect(finance.warnings.join('；')).toContain('不允许用现势数据补算历史时点')

    const block = evaluateOnBars(engineModule, {
      source: "B:INBLOCK('合成概念板块');", bars: SYNTH_BARS, dates: FIXTURE_DATES, limit: SYNTH_BARS.length,
      dialect: DIALECT, contextMode: 'training',
      financeValue: providers.financeValue, blockNames: providers.blockNames,
    })
    expect(block.ok).toBe(true)
    if (!block.ok) return
    expect(block.outputs[0].data).toEqual([null, null, null])
    expect(block.warnings.join('；')).toContain('INBLOCK')
    expect(block.warnings.join('；')).toContain('不允许用现势成员表补算历史时点')
  })

  it('盲训/随机训练：不构建板块名集合（不披露身份），财务数据源照常注入', async () => {
    const providers = await buildFormulaProviders({
      engine: engineModule,
      source: 'X:CLOSE;',
      contextMode: 'masked',
      identity: { market: 'sh', code: CODE },
      observation: { currentDate: '2026-09-03', currentPhase: 'close' },
      timeframe: '1D',
      price: 11.5,
      lastDate: '2026-09-03',
      warnings: [],
      sources: syntheticSources({}, []),
    })
    expect(providers.blockNames).toBeUndefined()
    expect(providers.financeValue).toBeTypeOf('function')
  })

  it('跨品种引用：按日历日对齐到本次行情轴，缺失日期留空', async () => {
    await withApp(async ({ app, queries }) => {
      const response = await evaluate(app, { code: CODE, source: 'X:"399005$CLOSE";' })
      expect(response.statusCode).toBe(200)
      const body = response.json()
      expect(body.ok).toBe(true)
      // 09-02 在跨品种序列里没有 → 该根留空，不得用邻近值顶替。
      expect(body.outputs[0].data).toEqual([100, null, 300])
      // 独立上下文的截断口径：本次行情序列的末根日期 + close。
      expect(queries[0]).toMatchObject({ cutoff: '2026-09-03', phase: 'close', timeframe: '1D' })
    })
  })

  it('跨品种引用：多个市场都有该代码时报可读错误，不猜市场', async () => {
    await withApp(async ({ app }) => {
      const response = await evaluate(app, { code: CODE, source: 'X:"000001$CLOSE";' })
      expect(response.statusCode).toBe(200)
      const body = response.json()
      // V14-FORMULA-10：数据源如实报错不再让整条公式失败——该行留空并按行提示，训练器仍然不猜市场。
      expect(body.ok).toBe(true)
      expect(body.outputs[0].data).toEqual([null, null, null])
      const warnings = body.warnings.join('；')
      expect(warnings).toContain('市场不唯一')
      expect(warnings).toContain('SZ000001$CLOSE')
      expect(warnings).toContain('SH000001$CLOSE')
      // 回归：示例引号不得重复，每个示例恰好一对双引号。
      expect(warnings).toContain('（例如 "SZ000001$CLOSE" 或 "SH000001$CLOSE"）')
      expect(warnings).not.toContain('$CLOSE""')
      expect(warnings).not.toContain('（例如 ""')
    }, { markets: async () => ['sz', 'sh'] })
  })

  it('跨品种引用：写了市场前缀就按前缀取，不做多市场解析（歧义提示里给的逃生口）', async () => {
    await withApp(async ({ app }) => {
      const response = await evaluate(app, { code: CODE, source: 'X:"SZ399005$CLOSE";' })
      expect(response.statusCode).toBe(200)
      const body = response.json()
      expect(body.ok).toBe(true)
      expect(body.outputs[0].data).toEqual([100, null, 300])
    }, { markets: async () => ['sz', 'sh'] })
  })
  it('跨品种引用：本机没有该品种日线时如实报缺，不返回 500', async () => {
    await withApp(async ({ app }) => {
      const response = await evaluate(app, { code: CODE, source: 'X:"399999$CLOSE";' })
      expect(response.statusCode).toBe(200)
      const body = response.json()
      // V14-FORMULA-10：本机没有该品种日线按行提示并留空，响应仍 200。
      expect(body.ok).toBe(true)
      expect(body.outputs[0].data).toEqual([null, null, null])
      expect(body.warnings.join('；')).toContain('本机没有')
    })
  })

  it('快照读取失败：降级为不注入该数据源并给出可读告警，不伪造数值', async () => {
    await withApp(async ({ app }) => {
      const finance = await evaluate(app, { code: CODE, source: 'F:FINANCE(1);' })
      expect(finance.statusCode).toBe(200)
      const financeBody = finance.json()
      // V14-FORMULA-10：读取失败降级为不注入 → 按行提示并留空，不伪造数值。
      expect(financeBody.ok).toBe(true)
      expect(financeBody.outputs[0].data).toEqual([null, null, null])
      expect(financeBody.warnings.join('|')).toContain('本机财务快照读取失败')
      expect(financeBody.warnings.join('|')).toContain('需要注入本机财务数据源')

      const block = await evaluate(app, { code: CODE, source: "B:INBLOCK('合成概念板块');" })
      expect(block.statusCode).toBe(200)
      const blockBody = block.json()
      expect(blockBody.ok).toBe(true)
      expect(blockBody.outputs[0].data).toEqual([null, null, null])
      expect(blockBody.warnings.join('|')).toContain('本机板块成员表读取失败')
      expect(blockBody.warnings.join('|')).toContain('需要注入本机板块成员表')
    }, {
      finance: async () => { throw new Error('合成故障') },
      block: async () => { throw new Error('合成故障') },
    })
  })

  it('随机训练偏移下跨品种与主图同轴：标签按同一偏移平移，截断仍用真实推进日', async () => {
    const queries: CrossSymbolQuery[] = []
    const providers = await buildFormulaProviders({
      engine: engineModule,
      source: 'X:"399005$CLOSE";',
      contextMode: 'masked',
      identity: { market: 'sh', code: CODE },
      observation: { currentDate: '2026-09-03', currentPhase: 'close' },
      timeframe: '1D',
      lastDate: '2026-09-03',
      dateOffsetDays: OFFSET_DAYS,
      warnings: [],
      sources: syntheticSources({}, queries),
    })
    const provider = providers.crossSymbolBars
    expect(provider).toBeTypeOf('function')
    if (!provider) return
    // 截断口径不随标签平移：仍是真实推进日，否则会把推进日之后的数据带进训练。
    expect(queries[0]).toMatchObject({ cutoff: '2026-09-03', phase: 'close', timeframe: '1D' })
    // 跨品种序列的日历标签按与主图相同的偏移平移。
    expect(provider('399005')?.map(bar => bar.timestamp)).toEqual(
      ['2026-09-01', '2026-09-03'].map(date => timestampOfDate(shiftDate(date, OFFSET_DAYS))),
    )
    // 主图按同一偏移整体平移后两条序列同轴：09-02 在跨品种序列里没有 → 该根留空。
    const shiftedDates = FIXTURE_DATES.map(date => shiftDate(date, OFFSET_DAYS))
    const mainBars: FormulaBar[] = shiftedDates.map((date, index) => ({
      ...SYNTH_BARS[index], timestamp: timestampOfDate(date),
    }))
    const result = evaluateOnBars(engineModule, {
      source: 'X:"399005$CLOSE";', bars: mainBars, dates: shiftedDates, limit: mainBars.length,
      dialect: DIALECT, contextMode: 'masked', crossSymbolBars: provider,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.outputs[0].data).toEqual([100, null, 300])
  })

  it('非随机训练（无日期偏移）：跨品种仍按真实日历日对齐，行为不变', async () => {
    const queries: CrossSymbolQuery[] = []
    const providers = await buildFormulaProviders({
      engine: engineModule,
      source: 'X:"399005$CLOSE";',
      contextMode: 'training',
      identity: { market: 'sh', code: CODE },
      observation: { currentDate: '2026-09-03', currentPhase: 'close' },
      timeframe: '1D',
      lastDate: '2026-09-03',
      dateOffsetDays: null,
      warnings: [],
      sources: syntheticSources({}, queries),
    })
    const provider = providers.crossSymbolBars
    expect(provider).toBeTypeOf('function')
    if (!provider) return
    expect(queries[0]).toMatchObject({ cutoff: '2026-09-03', phase: 'close', timeframe: '1D' })
    expect(provider('399005')?.map(bar => bar.timestamp)).toEqual(['2026-09-01', '2026-09-03'].map(timestampOfDate))
    const result = evaluateOnBars(engineModule, {
      source: 'X:"399005$CLOSE";', bars: SYNTH_BARS, dates: FIXTURE_DATES, limit: SYNTH_BARS.length,
      dialect: DIALECT, contextMode: 'training', crossSymbolBars: provider,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.outputs[0].data).toEqual([100, null, 300])
  })

})
