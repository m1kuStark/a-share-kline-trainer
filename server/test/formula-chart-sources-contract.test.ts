import Fastify, { type FastifyInstance } from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { rm } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { FormulaEngine, scanFutureFunctions } from '../../web/src/formula-engine/index'
import { migrateDatabase } from '../src/db.js'
import { timestampOfDate } from '../src/formulas/data.js'
import { shiftDate } from '../src/train/random-mode.js'
import { registerFormulaRoutes, type FormulaProviderSources } from '../src/formulas/api.js'
import { chartSourceProviders, evaluateFormulaChart } from '../../web/src/formulaIndicators'
import type { FormulaEngineModule } from '../src/formulas/engine.js'
import type { FormulaBar } from '../src/formulas/types.js'
import type { BlockSnapshot } from '../src/tdx/blocks.js'
import type { CrossSymbolQuery, CrossSymbolSeries } from '../src/tdx/cross-symbol.js'
import type { FinanceSnapshot } from '../src/tdx/finance.js'
import type { TdxMarket } from '../src/tdx/stocks.js'
import type { FormulaView } from '../../web/src/api'

// V14-FORMULA-12 契约：训练图挂载的公式能取到本机财务、板块名称与跨品种数据。
// 口径与 /api/formulas/evaluate 同源（截断＝训练推进日、训练链前复权、随机训练按会话偏移平移标签）。
// 夹具全部为合成行情、合成快照与合成公式，不含任何本机私有公式名、公式正文或自创变量名。

const CODE = '600519'
const SYMBOL = 'sh600519'
const DIALECT = 'tdx-a-share-v1' as const
/** 随机训练（隐藏时间）的日期偏移天数：跨月取值，确保平移不是同月内的假象。 */
const OFFSET_DAYS = -30
const MAIN_DATES = ['2026-09-01', '2026-09-02', '2026-09-03']
const MAIN_CLOSES = [10.5, 11, 11.5]

const engineModule = { FormulaEngine, scanFutureFunctions } as unknown as FormulaEngineModule

function financeSnapshotOf(): FinanceSnapshot {
  return { fields: [], recordCount: 1, records: new Map([[CODE, new Map<string, string | number | null>([['ZGB', 1000], ['LTAG', 800]])]]) }
}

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

/** 合成跨品种日线：09-01 与 09-03 有值，09-02 缺（对齐后该根必须留空）。 */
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

function syntheticSources(queries: CrossSymbolQuery[]): FormulaProviderSources {
  return {
    financeSnapshot: async () => financeSnapshotOf(),
    blockSnapshot: async () => blockSnapshotOf(),
    marketsWithDaily: async (code: string): Promise<TdxMarket[]> => (code === '399005' ? ['sz'] : []),
    crossSymbolSeries: async (_market, _code, query) => { queries.push(query); return crossSymbolSeriesOf() },
  }
}

interface TrainingRow {
  blind?: number
  randomMode?: string | null
  offsetDays?: number | null
  status?: string
}

async function withApp(run: (context: { app: FastifyInstance; queries: CrossSymbolQuery[]; trainingId: number }) => Promise<void>, row: TrainingRow = {}): Promise<void> {
  const database = new DatabaseSync(':memory:')
  migrateDatabase(database)
  const app = Fastify()
  const queries: CrossSymbolQuery[] = []
  registerFormulaRoutes(app, { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: null }, database, {
    engine: async () => engineModule,
    sources: () => syntheticSources(queries),
  })
  const { lastInsertRowid } = database.prepare(`INSERT INTO trainings
    (tier,code,name,market,start_date,planned_end,status,blind,adjust_mode,initial_cash,created_at,current_date,current_close,current_phase,clock_mode,random_mode,random_time_offset_days)
    VALUES ('1M',?,'合成台架','sh','2026-09-01','2026-10-01',?,?, 'none',100000,'2026-09-01T00:00:00Z','2026-09-03',11.5,'close','open_close',?,?)`)
    .run(CODE, row.status ?? 'running', row.blind ?? 0, row.randomMode ?? null, row.offsetDays ?? null)
  try {
    await run({ app, queries, trainingId: Number(lastInsertRowid) })
  } finally {
    await app.close()
    database.close()
  }
}

const SOURCES = ['X:"399005$CLOSE"; F:FINANCE(1); B:INBLOCK(\'合成概念板块\');']

function post(app: FastifyInstance, payload: Record<string, unknown>) {
  return app.inject({ method: 'POST', url: '/api/formulas/chart-sources', payload })
}

it('普通训练：财务值、板块名称与跨品种日线按推进日截断后下发', async () => {
  await withApp(async ({ app, queries, trainingId }) => {
    const response = await post(app, { trainingId, timeframe: '1D', sources: SOURCES, financeIds: [1, 39], price: 11.5 })
    expect(response.statusCode, response.body).toBe(200)
    const body = response.json()
    expect(body).toMatchObject({
      contextMode: 'training',
      identity: { market: 'sh', code: CODE },
      observation: { currentDate: '2026-09-03', currentPhase: 'close' },
      dateOffsetDays: null,
    })
    // 总股本 1000 万股 → 10000000 股；总市值＝股本×本次末根收盘价 11.5。
    expect(body.finance).toEqual([{ id: 1, value: 10000000 }, { id: 39, value: 115000000 }])
    expect(body.blockNames).toContain('合成概念板块')
    expect(body.crossSymbol).toHaveLength(1)
    expect(body.crossSymbol[0]).toMatchObject({ symbol: '399005', field: 'CLOSE' })
    expect(body.crossSymbol[0].bars.map((bar: { date: string }) => bar.date)).toEqual(['2026-09-01', '2026-09-03'])
    // 截断口径与 /evaluate 同源：训练行的真实推进日与阶段。
    expect(queries[0]).toMatchObject({ cutoff: '2026-09-03', phase: 'close', timeframe: '1D' })
  })
})

it('随机训练（隐藏时间）：跨品种标签按会话偏移平移，截断仍用真实推进日；不披露板块名', async () => {
  await withApp(async ({ app, queries, trainingId }) => {
    const response = await post(app, { trainingId, timeframe: '1D', sources: SOURCES, financeIds: [1] })
    expect(response.statusCode, response.body).toBe(200)
    const body = response.json()
    expect(body.contextMode).toBe('masked')
    expect(body.dateOffsetDays).toBe(OFFSET_DAYS)
    expect(queries[0]).toMatchObject({ cutoff: '2026-09-03', phase: 'close', timeframe: '1D' })
    expect(body.crossSymbol[0].bars.map((bar: { date: string }) => bar.date)).toEqual(
      ['2026-09-01', '2026-09-03'].map(date => shiftDate(date, OFFSET_DAYS)),
    )
    // 盲训/随机训练不披露证券身份 → 不构建板块名集合（与 buildFormulaProviders 同口径）。
    expect(body.blockNames).toBeNull()
  }, { randomMode: 'random_time', offsetDays: OFFSET_DAYS })
})

it('边界：只接受 trainingId；训练不存在 404；其它训练在跑 409', async () => {
  await withApp(async ({ app, trainingId }) => {
    expect((await post(app, { trainingId, code: CODE, sources: SOURCES })).statusCode).toBe(400)
    expect((await post(app, { sources: SOURCES })).statusCode).toBe(400)
    // 有训练在跑时闸门先命中：别的训练 id 一律 409（与原始行情接口同一边界，不因新路由放宽）。
    expect((await post(app, { trainingId: trainingId + 500, sources: SOURCES })).statusCode).toBe(409)
    expect((await post(app, { trainingId, sources: 'not-an-array' })).statusCode).toBe(400)
    expect((await post(app, { trainingId, sources: SOURCES, financeIds: [-1] })).statusCode).toBe(400)
    expect((await post(app, { trainingId, sources: SOURCES })).statusCode).toBe(200)
  })
  // 没有训练在跑时闸门放行，训练不存在才是 404。
  await withApp(async ({ app, trainingId }) => {
    expect((await post(app, { trainingId: trainingId + 500, sources: SOURCES })).statusCode).toBe(404)
  }, { status: 'finished' })
})

it('训练图挂载：注入数据源后公式取到财务、板块与跨品种值（随机训练下与主图同轴）', () => {
  const formula = {
    id: 1, name: 'SOURCES', enabled: true, placement: 'sub', parameters: [], dialect: DIALECT,
    source: 'X:"399005$CLOSE"; F:FINANCE(1); B:INBLOCK(\'合成概念板块\'); C:CLOSE;',
  } as unknown as FormulaView
  const payload = {
    contextMode: 'masked' as const,
    identity: { market: 'sh', code: CODE },
    observation: { currentDate: '2026-09-03', currentPhase: 'close' },
    dateOffsetDays: OFFSET_DAYS,
    finance: [{ id: 1, value: 10000000 }],
    blockNames: null,
    crossSymbol: [{
      symbol: '399005', field: 'CLOSE',
      bars: ['2026-09-01', '2026-09-03'].map((date, index) => ({
        date: shiftDate(date, OFFSET_DAYS), open: 100, high: 100, low: 100, close: [100, 300][index], volume: 1000, amount: null,
      })),
    }],
    warnings: [],
  }
  const bars = MAIN_DATES.map((date, index) => ({
    date: shiftDate(date, OFFSET_DAYS), open: MAIN_CLOSES[index], high: MAIN_CLOSES[index], low: MAIN_CLOSES[index],
    close: MAIN_CLOSES[index], volume: 100, amount: 1000,
  }))
  const [render] = evaluateFormulaChart({
    bars, timeframe: '1D', formulas: [formula], contextMode: 'masked',
    dataSources: chartSourceProviders(payload),
  })
  expect(render.error).toBeNull()
  const valueOf = (name: string) => render.lines.find(line => line.name === name)?.points.map(point => point.value)
  // 跨品种与主图同轴：主图平移后的 09-02 在跨品种序列里没有 → 该根留空。
  expect(valueOf('X')).toEqual([100, null, 300])
  expect(valueOf('C')).toEqual([10.5, 11, 11.5])
  // 遮蔽下现势数据闸门仍拒绝 FINANCE/INBLOCK：按行提示并留空，不整体报错（V14-FORMULA-10）。
  expect(valueOf('F')).toEqual([null, null, null])
  expect(valueOf('B')).toEqual([null, null, null])
  expect(render.warnings.join('；')).toMatch(/FINANCE\(1\)/)
  expect(render.warnings.join('；')).toMatch(/INBLOCK/)
})

it('训练图挂载：未注入数据源时按行提示并留空，其余输出线照常渲染（预览不阻断）', () => {
  const formula = {
    id: 2, name: 'NOPROVIDER', enabled: true, placement: 'sub', parameters: [], dialect: DIALECT,
    source: 'X:"399005$CLOSE"; C:CLOSE;',
  } as unknown as FormulaView
  const bars = MAIN_DATES.map((date, index) => ({
    date, open: MAIN_CLOSES[index], high: MAIN_CLOSES[index], low: MAIN_CLOSES[index], close: MAIN_CLOSES[index], volume: 100, amount: 1000,
  }))
  const [render] = evaluateFormulaChart({ bars, timeframe: '1D', formulas: [formula], contextMode: 'standalone' })
  expect(render.error).toBeNull()
  expect(render.warnings.join('；')).toMatch(/跨品种引用/)
  const valueOf = (name: string) => render.lines.find(line => line.name === name)?.points.map(point => point.value)
  // 跨品种这一行整行留空（不是 0、不是邻近值），其余语句照常出图。
  expect(valueOf('X')).toEqual([null, null, null])
  expect(valueOf('C')).toEqual([10.5, 11, 11.5])
})

it('训练图按已披露日轴裁剪并合并同证券多字段，默认调用保持完整', async () => {
  await withApp(async ({ app, trainingId }) => {
    const input = { trainingId, timeframe: '1D', sources: ['甲:"399005$CLOSE";乙:"399005$HIGH";'] }
    const full = (await post(app, input)).json()
    expect(full.crossSymbol[0].bars.map((bar: { date: string }) => bar.date)).toEqual(['2026-09-01', '2026-09-03'])
    const data = (await post(app, { ...input, chartFrom: '2026-09-02' })).json()
    expect(data.crossSymbol).toHaveLength(1)
    expect(data.crossSymbol[0].bars).toEqual([expect.objectContaining({ date: '2026-09-03', close: 300, high: 300 })])
    const provider = chartSourceProviders(data).crossSymbolBars!
    expect(provider('399005')).toBe(provider('399005'))
    expect((await post(app, { ...input, chartFrom: 'bad' })).statusCode).toBe(400)
    expect((await post(app, { ...input, timeframe: '1W', chartFrom: '2026-09-02' })).statusCode).toBe(400)
  })
})

it('紧凑训练序列按平移后的标签裁剪，缺日留空且不改变真实推进截止日', async () => {
  await withApp(async ({ app, trainingId, queries }) => {
    const body = (await post(app, { trainingId, timeframe: '1D', sources: SOURCES, chartFrom: shiftDate('2026-09-02', OFFSET_DAYS) })).json()
    expect(queries[0]).toMatchObject({ cutoff: '2026-09-03', phase: 'close' })
    expect(body.crossSymbol[0].bars.map((b: { date: string }) => b.date)).toEqual([shiftDate('2026-09-03', OFFSET_DAYS)])
    expect(body.blockNames).toBeNull()
  }, { randomMode: 'random_time', offsetDays: OFFSET_DAYS })
})

it('已披露时点约束随机日期、盲步和开收阶段，拒绝过期图轴', async () => {
  const real = '2026-09-03', published = shiftDate(real, OFFSET_DAYS)
  await withApp(async ({ app, trainingId }) => {
    const at = { currentPhase: 'close', status: 'running', blind: false, randomMode: 'random_both', currentDate: published }
    const send = (observation: unknown) => post(app, { trainingId, timeframe: '1D', sources: SOURCES, observation })
    expect((await send({ ...at, currentPhase: 'open' })).statusCode).toBe(409)
    expect((await send({ ...at, currentDate: real })).statusCode).toBe(409)
    const ok = await send(at)
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toMatchObject({ identity: null, dateOffsetDays: null, observation: { currentPhase: 'close', currentDate: published } })
  }, { randomMode: 'random_both', offsetDays: OFFSET_DAYS })
  await withApp(async ({ app, trainingId }) => {
    const at = { currentPhase: 'close', status: 'running', blind: true, randomMode: null, currentDate: null }
    for (const observation of [at, { ...at, blindStep: 'a'.repeat(64) }]) {
      const res = await post(app, { trainingId, timeframe: '1D', sources: SOURCES, observation })
      expect(res.statusCode).toBe(409)
    }
  }, { blind: 1 })
})
