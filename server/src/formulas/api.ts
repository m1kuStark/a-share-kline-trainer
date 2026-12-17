import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { AppConfig } from '../config.js'
import type { Timeframe } from '../tdx/kline.js'
import { bundleEngineProvider, futureFunctionsOf, type FormulaEngineModule, type FormulaEngineProvider } from './engine.js'
import { resolveMarketReader, type MarketDataReader } from '../data/reader.js'
import { blocksOf, type BlockSnapshot } from '../tdx/blocks.js'
import { readCrossSymbolSeries, type CrossSymbolQuery, type CrossSymbolSeries } from '../tdx/cross-symbol.js'
import { financeValue, type FinanceSnapshot } from '../tdx/finance.js'
import type { TdxMarket } from '../tdx/stocks.js'
import { normalizeFormulaSource } from './text.js'
import {
  createFormulaRow, deleteFormulaRow, FormulaStoreError, getFormulaRow, listFormulaRows, parseFormulaName, parseFormulaFields, parseFormulaDialect, updateFormulaRow, MAX_SOURCE_LENGTH,
} from './storage.js'
import { collectCrossSymbolReferences, collectFinanceIds, evaluateOnBars, evaluatePreviewBars, validateSource } from './evaluate.js'
import { assertFormulaDataAccess, dateOfTimestamp, independentFormulaData, loadCachedBlockSnapshot, loadCachedFinanceSnapshot, marketsWithDailyFile, shiftFormulaBars, tdxFormulaData, trainingFormulaData, trainingFormulaSourceContext, type FormulaObservationPoint, type FormulaSecurityIdentity } from './data.js'
import type { ChartObservation, FormulaBar, FormulaDialect, FormulaParameterDefinition, FormulaRow, FormulaView } from './types.js'

export interface FormulaRouteOptions {
  /** 测试可注入同源引擎模块；默认按 bundle/源码回退加载 web/src/formula-engine */
  engine?: FormulaEngineProvider
  /** 测试可注入本机数据源读取器；默认走真实 TDX 链路（未配置 TDX 目录时降级为不注入）。 */
  sources?: (config: AppConfig, database: DatabaseSync) => FormulaProviderSources | undefined
}

const DEFAULT_EVALUATE_LIMIT = 500
const MIN_EVALUATE_LIMIT = 10
const MAX_EVALUATE_LIMIT = 2000
const MAX_PREVIEW_LIMIT = 100000
const TIMEFRAMES: Timeframe[] = ['1D', '1W', '1M']

/** This is an assertion about the installed chart, never a historical-date query. */
function parseChartObservation(value: unknown): ChartObservation | undefined {
  if (value === undefined) return undefined
  const at = value as Partial<ChartObservation> | null
  const date = (v: unknown, month = false) => typeof v === 'string' &&
    (month ? /^\d{4}-\d{2}(-\d{2})?$/ : /^\d{4}-\d{2}-\d{2}$/).test(v)
  if (!at || !['running','settled','abandoned'].includes(at.status ?? '') ||
      typeof at.blind !== 'boolean' || !(at.randomMode === null || ['random_stock','random_time','random_both'].includes(at.randomMode ?? '')) ||
      !(date(at.currentDate) || (at.currentDate === null && at.status === 'running' && at.blind)) ||
      !['open','close'].includes(at.currentPhase ?? '')) throw new FormulaStoreError('训练观察时点或披露状态无效')
  if (at.blindStep !== undefined && (at.status !== 'running' || !at.blind || typeof at.blindStep !== 'string' || !/^[a-f0-9]{64}$/.test(at.blindStep))) {
    throw new FormulaStoreError('训练观察步号无效')
  }
  const hasWindow = at.firstDate !== undefined || at.lastDate !== undefined || at.count !== undefined
  if (hasWindow && (!date(at.firstDate,true) || !date(at.lastDate,true) || !Number.isInteger(at.count) || at.count! < 1 || at.count! > 20000)) {
    throw new FormulaStoreError('图表窗口或已加载根数无效（上限 20000 根）')
  }
  return at as ChartObservation
}

function viewOf(row: FormulaRow, futureFunctions: string[]): FormulaView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    placement: row.placement,
    source: row.source,
    dialect: row.dialect,
    parameters: row.parameters,
    enabled: row.enabled === 1,
    builtin: row.builtin === 1,
    futureFunctions,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** Project only validated fields into the stored declaration, never a preview override. */
function storedParameters(raw: unknown): FormulaParameterDefinition[] {
  return (raw as FormulaParameterDefinition[] | undefined ?? []).map(({ name, min, max, defaultValue }) => ({ name, min, max, defaultValue }))
}

function bodyOf(request: FastifyRequest): Record<string, unknown> {
  const body = request.body
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new FormulaStoreError('请求体必须是 JSON 对象')
  return body as Record<string, unknown>
}

async function run(reply: FastifyReply, task: () => Promise<unknown> | unknown): Promise<unknown> {
  try {
    return await task()
  } catch (error) {
    if (error instanceof FormulaStoreError) return reply.code(error.statusCode).send({ error: error.message })
    throw error
  }
}

function parsePositiveInteger(value: unknown, field: string): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new FormulaStoreError(field + ' 必须是正整数')
  return parsed
}

function parseLimit(value: unknown): number {
  if (value === undefined) return DEFAULT_EVALUATE_LIMIT
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN
  if (!Number.isInteger(parsed) || parsed < MIN_EVALUATE_LIMIT || parsed > MAX_EVALUATE_LIMIT) {
    throw new FormulaStoreError('limit/bars 必须是 ' + MIN_EVALUATE_LIMIT + '~' + MAX_EVALUATE_LIMIT + ' 的整数')
  }
  return parsed
}

/** 独立预览的窗口：省略＝全部历史；给出则取最近 N 根并自报截断（不得静默截断）。 */
function parsePreviewLimit(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_PREVIEW_LIMIT) {
    throw new FormulaStoreError('独立预览的 limit 必须是 1~' + MAX_PREVIEW_LIMIT + ' 的整数（省略即取全部历史）')
  }
  return parsed
}

function parseTimeframe(value: unknown): Timeframe {
  if (value === undefined) return '1D'
  if (typeof value !== 'string' || !TIMEFRAMES.includes(value as Timeframe)) throw new FormulaStoreError('timeframe 必须是 1D/1W/1M')
  return value as Timeframe
}

/** 训练图数据源的公式源码清单（只用于静态收集跨品种引用与 FINANCE 编号）。 */
function parseChartSources(value: unknown): string[] {
  if (!Array.isArray(value)) throw new FormulaStoreError('sources 必须是公式源码字符串数组')
  if (value.length > 64) throw new FormulaStoreError('sources 最多 64 条公式源码')
  return value.map((item, index) => {
    if (typeof item !== 'string') throw new FormulaStoreError('sources[' + index + '] 必须是字符串')
    if (item.length > MAX_SOURCE_LENGTH) throw new FormulaStoreError('公式源码最长 ' + MAX_SOURCE_LENGTH + ' 字符')
    return item
  })
}

function parseFinanceIds(value: unknown): number[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 64) throw new FormulaStoreError('financeIds 必须是最多 64 项的编号数组')
  return value.map(item => {
    if (typeof item !== 'number' || !Number.isSafeInteger(item) || item < 0) throw new FormulaStoreError('financeIds 只能是非负整数编号')
    return item
  })
}

function assertSourceLength(source: string): void {
  if (source.length > MAX_SOURCE_LENGTH) throw new FormulaStoreError('公式源码最长 ' + MAX_SOURCE_LENGTH + ' 字符')
}

/** 列表/详情只做未来函数扫描；引擎不可用时降级为空清单，不让只读列表 500 */
async function futureFunctionsSafely(provider: FormulaEngineProvider, source: string): Promise<string[]> {
  try {
    const engine = await provider()
    return futureFunctionsOf(engine, source)
  } catch {
    return []
  }
}

interface ResolvedFormulaSource {
  source: string
  dialect: FormulaDialect
  parameters: unknown
  rootName: string | undefined
  currentId: number | null
  sourceWarnings: string[]
}

/** 源码/参数解析（求值与独立预览共用）：校验顺序与既有求值接口逐条一致。 */
function resolveFormulaSource(body: Record<string, unknown>, database: DatabaseSync): ResolvedFormulaSource {
  const hasSource = typeof body.source === 'string' && body.source.trim() !== ''
  const hasFormulaId = body.formulaId !== undefined
  if (hasSource && hasFormulaId) throw new FormulaStoreError('source 与 formulaId 只能二选一')
  if (!hasSource && !hasFormulaId) throw new FormulaStoreError('source 或 formulaId 必填')
  let source = ''
  let dialect = parseFormulaDialect(body.dialect)
  let parameters = body.parameters
  const hasDraftIdentity = body.draftId !== undefined || body.draftName !== undefined
  if (hasFormulaId && hasDraftIdentity) throw new FormulaStoreError('draftId/draftName 仅用于源码草稿，不能与 formulaId 同用')
  let rootName: string | undefined
  let currentId: number | null = null
  const sourceWarnings: string[] = []
  if (hasFormulaId) {
    if (body.dialect !== undefined) throw new FormulaStoreError('formulaId 试算使用保存的公式方言，不能覆盖 dialect')
    if (parameters !== undefined) throw new FormulaStoreError('formulaId 试算使用保存的参数定义；临时调参请用 parameterOverrides')
    currentId = parsePositiveInteger(body.formulaId, 'formulaId')
    const row = getFormulaRow(database, currentId)
    if (!row) throw new FormulaStoreError('公式不存在', 404)
    rootName = row.name
    source = row.source
    dialect = row.dialect
    parameters = row.parameters
  } else {
    if (body.draftId !== undefined) {
      currentId = parsePositiveInteger(body.draftId, 'draftId')
      const saved = getFormulaRow(database, currentId)
      if (!saved) throw new FormulaStoreError('编辑中的公式已不存在', 404)
      rootName = saved.name
    }
    if (body.draftName !== undefined) rootName = parseFormulaName(body.draftName)
    const normalized = normalizeFormulaSource(String(body.source))
    assertSourceLength(normalized.source)
    source = normalized.source
    sourceWarnings.push(...normalized.warnings)
  }
  return { source, dialect, parameters, rootName, currentId, sourceWarnings }
}

/** 本机数据源注入点（默认走真实 TDX 读取；测试用合成实现替换）。 */
export interface FormulaProviderSources {
  /** 本机财务快照（base.dbf）。 */
  financeSnapshot: () => Promise<FinanceSnapshot>
  /** 本机板块成员表快照。 */
  blockSnapshot: () => Promise<BlockSnapshot>
  /** 该 6 位代码在本机哪些市场有日线（sz/sh/bj）。 */
  marketsWithDaily: (code: string) => Promise<TdxMarket[]>
  /** 读取某个市场的日线序列（截断/复权/聚合口径与主证券同链）。 */
  crossSymbolSeries: (market: TdxMarket, code: string, query: CrossSymbolQuery) => Promise<CrossSymbolSeries>
}

/** 本次求值要注入的数据源上下文。 */
export interface FormulaProviderContext {
  engine: FormulaEngineModule
  source: string
  contextMode: 'training' | 'masked' | 'standalone'
  /** 被求值证券的身份（盲训/随机训练下不用于构建板块名集合）。 */
  identity: FormulaSecurityIdentity | null
  /** 训练推进时点（独立上下文为 null）。 */
  observation: FormulaObservationPoint | null
  timeframe: Timeframe
  /** 市值价格基准：本次求值行情序列的末根收盘价。 */
  price?: number
  /** 独立上下文的截断日：本次行情序列的末根日期。 */
  lastDate?: string
  /** 随机训练（隐藏时间）会话的日期偏移天数：跨品种序列按同一偏移平移标签，与主图同轴；其余缺省＝不平移。 */
  dateOffsetDays?: number | null
  /**
   * 跨品种日线口径（V14-PREVIEW-MERGE-01 起显式化）：
   * - 'training'（缺省）：前复权，按推进日／末根截断——训练链路；
   * - 'independent-preview'：前复权，各品种自己的完整日线（不按主证券末日截断）——独立预览窗；
   * - 'independent-raw'：不复权，按末根截断——`code` 求值（tdxFormulaData 主序列本身未复权，必须同基准）。
   * 缺省按 contextMode 推断：standalone → 'independent-raw'，其余 → 'training'。
   */
  crossSymbolBasis?: 'training' | 'independent-preview' | 'independent-raw'
  /** 降级说明写回这里（响应 warnings）。 */
  warnings: string[]
  /** 本机数据源；缺省＝不注入任何本机数据源。 */
  sources?: FormulaProviderSources
}

/** 注入引擎的数据源（字段缺省＝本次求值没有该数据源）。 */
export interface FormulaProviders {
  financeValue?: (id: number) => number | undefined
  blockNames?: readonly string[]
  crossSymbolBars?: (symbol: string, market?: string) => FormulaBar[] | undefined
}

/** 本机数据源读取器（真实 TDX 链路）；未配置 TDX 目录时返回 undefined（降级为不注入）。 */
function formulaSources(config: AppConfig, database: DatabaseSync): FormulaProviderSources | undefined {
  const tdxRoot = config.tdxRoot
  if (!tdxRoot) return undefined
  let reader: Promise<MarketDataReader> | null = null
  const marketReader = (): Promise<MarketDataReader> => reader ??= resolveMarketReader(database, config)
  return {
    financeSnapshot: () => loadCachedFinanceSnapshot(tdxRoot),
    blockSnapshot: () => loadCachedBlockSnapshot(tdxRoot),
    marketsWithDaily: async (code) => marketsWithDailyFile(tdxRoot, await marketReader(), code),
    crossSymbolSeries: async (market, code, query) => readCrossSymbolSeries(await marketReader(), market, code, query),
  }
}

/**
 * 本机数据源 → 引擎注入点。
 *
 * 口径：
 * - 服务端无条件注入 provider：现势数据闸门（训练推进日/盲训/回放）由引擎自己施加，两处口径不重复实现；
 * - 唯一例外是盲训/随机训练不构建板块名集合（不披露证券身份），引擎的闸门本来也会拒绝该场景；
 * - 读取失败一律降级为「不注入该 provider」并给出可读说明，绝不伪造数值。
 */
export async function buildFormulaProviders(context: FormulaProviderContext): Promise<FormulaProviders> {
  const providers: FormulaProviders = {}
  const warnings = context.warnings
  const sources = context.sources
  if (!sources) {
    warnings.push('未配置 TDX 目录：本次求值未注入本机财务、板块与跨品种数据源（相关函数将如实报缺）')
    return providers
  }
  const identity = context.identity
  // FINANCE(n)：本机财务快照（现势财报）。
  if (!identity) {
    warnings.push('本次求值没有证券身份：未注入本机财务数据源（FINANCE 将如实报缺）')
  } else {
    try {
      const snapshot = await sources.financeSnapshot()
      const price = context.price
      // 市值口径：通达信按「最新价」计市值；训练器不能取推进日之后的价格，
      // 因此价格基准＝本次求值行情序列的末根收盘价（训练推进日已收盘时＝推进日收盘价；
      // open 阶段＝推进日前最后一个已收盘根的收盘价）。此口径待用户拍板。
      providers.financeValue = (id: number) => financeValue(snapshot, identity.code, id, price === undefined ? {} : { price })
    } catch {
      warnings.push('本机财务快照读取失败：本次求值未注入财务数据源（FINANCE 编号将如实报缺）')
    }
  }
  // INBLOCK：板块名集合（按整名精确匹配）。盲训/随机训练不披露身份 → 不构建。
  if (context.contextMode !== 'masked' && identity) {
    try {
      const snapshot = await sources.blockSnapshot()
      providers.blockNames = blocksOf(snapshot, identity.market, identity.code)
      for (const warning of snapshot.warnings) if (!warnings.includes(warning)) warnings.push(warning)
    } catch {
      warnings.push('本机板块成员表读取失败：本次求值未注入板块名集合（INBLOCK 将如实报缺）')
    }
  }
  const crossSymbolBars = await buildCrossSymbolProvider(context)
  if (crossSymbolBars) providers.crossSymbolBars = crossSymbolBars
  return providers
}

/**
 * 跨品种引用（"399005$CLOSE"）的数据源。
 * 先静态收集源码里的全部引用，再逐个预取日线，最后提供同步查表闭包；
 * 引擎按日历日对齐到本次行情轴，缺失日期留空。
 */
async function buildCrossSymbolProvider(context: FormulaProviderContext): Promise<((symbol: string, market?: string) => FormulaBar[] | undefined) | undefined> {
  const sources = context.sources
  if (!sources) return undefined
  const scan = collectCrossSymbolReferences(context.engine, context.source)
  if (!scan.references.length) return undefined
  // 截断口径：训练用训练行的真实 current_date 与 current_phase（open＝不含当日，close＝含当日）。
  // V14-PREVIEW-MERGE-01（用户 2026-12-08 拍板）：独立预览用各品种自己的完整日线，不按主证券末日截断。
  const basis = context.crossSymbolBasis ?? (context.contextMode === 'standalone' ? 'independent-raw' : 'training')
  const cutoff = basis === 'independent-preview' ? undefined : (context.observation?.currentDate ?? context.lastDate)
  const phase = context.observation?.currentPhase ?? 'close'
  // 复权口径与被评估的主证券同链：'independent-raw' 以外都前复权；独立预览的基准日＝该品种自己最后一根日线
  //（readCrossSymbolSeries 取 upto 末日），训练链路基准日＝推进日。
  const adjust = basis === 'independent-raw' ? 'raw' : 'forward'
  const table = new Map<string, FormulaBar[]>()
  const resolved = new Map<string, TdxMarket>()
  const ambiguous = new Map<string, TdxMarket[]>()
  for (const reference of scan.references) {
    let market: TdxMarket | undefined
    if (reference.market) {
      market = reference.market
    } else {
      const markets = await sources.marketsWithDaily(reference.symbol)
      // 只有一个市场存在才用；多个市场都存在必须由公式写明前缀，训练器不猜。
      if (markets.length > 1) { ambiguous.set(reference.symbol, markets); continue }
      if (markets.length === 0) continue
      market = markets[0]
    }
    const key = market + reference.symbol
    if (table.has(key)) continue
    try {
      const series = await sources.crossSymbolSeries(market, reference.symbol, { cutoff, phase, timeframe: context.timeframe, adjust })
      // 随机训练（隐藏时间）下主图已按会话偏移整体平移；跨品种序列必须按同一偏移平移标签才同轴。
      // 截断（cutoff/phase）仍是真实推进日，不随标签平移。
      table.set(key, shiftFormulaBars(series.bars, context.dateOffsetDays))
      if (!reference.market) resolved.set(reference.symbol, market)
    } catch {
      // 预取失败：如实报缺（provider 返回 undefined），不让整次求值 500。
    }
  }
  return (symbol, market) => {
    const candidates = ambiguous.get(symbol)
    if (candidates && candidates.length > 1 && !market) {
      throw new Error('跨品种引用 "' + symbol + '$…" 的市场不唯一：本机同时存在 ' + candidates.map(item => item + symbol).join(' 与 ') + ' 的日线，请在公式里写明市场前缀（例如 ' + candidates.map(item => '"' + item.toUpperCase() + symbol + '$CLOSE"').join(' 或 ') + '）；训练器不猜测市场')
    }
    const target = market ?? resolved.get(symbol)
    if (!target) return undefined
    return table.get(target + symbol)
  }
}

function forDraft<T extends { diagnostics?: import('./types.js').FormulaDiagnostic[] }>(engine: FormulaEngineModule, raw: unknown, result: T): T {
  if (typeof raw !== 'string' || !result.diagnostics || !engine.FormulaEngine.draftDiagnostics) return result
  return { ...result, diagnostics: engine.FormulaEngine.draftDiagnostics(result.diagnostics, raw) }
}

export function registerFormulaRoutes(app: FastifyInstance, config: AppConfig, database: DatabaseSync, options: FormulaRouteOptions = {}): void {
  const provider = options.engine ?? bundleEngineProvider
  const providerSources = options.sources ?? formulaSources

  // 公式库列表：附带未来函数静态标记（M9-04A；不执行公式）
  app.get('/api/formulas', async () => ({
    formulas: await Promise.all(listFormulaRows(database).map(async row => viewOf(row, await futureFunctionsSafely(provider, row.source)))),
  }))

  app.get('/api/formulas/:id', async (request, reply) => run(reply, async () => {
    const row = getFormulaRow(database, parsePositiveInteger((request.params as { id: string }).id, 'id'))
    if (!row) return reply.code(404).send({ error: '公式不存在' })
    return viewOf(row, await futureFunctionsSafely(provider, row.source))
  }))

  // 写公式库：先校验 parse/未来函数再落库；不做训练/画线/录像写入。响应附告警（如全角标点）
  app.post('/api/formulas', async (request, reply) => run(reply, async () => {
    const body = bodyOf(request)
    const fields = parseFormulaFields(body, { partial: false })
    const normalized = normalizeFormulaSource(String(fields.source))
    assertSourceLength(normalized.source)
    const engine = await provider()
    const validation = validateSource(engine, normalized.source, normalized.warnings, { parameters: body.parameters })
    if (!validation.ok) return reply.code(400).send({ error: '公式校验失败', message: validation.error.message, detail: validation.error, warnings: validation.warnings })
    const row = createFormulaRow(database, {
      name: String(fields.name),
      description: String(fields.description ?? ''),
      placement: fields.placement ?? 'main',
      source: normalized.source,
      dialect: fields.dialect,
      parameters: storedParameters(body.parameters),
      enabled: fields.enabled ?? 1,
    })
    return reply.code(201).send({ ...viewOf(row, validation.futureFunctions), warnings: validation.warnings })
  }))

  app.put('/api/formulas/:id', async (request, reply) => run(reply, async () => {
    const id = parsePositiveInteger((request.params as { id: string }).id, 'id')
    const body = bodyOf(request)
    const fields = parseFormulaFields(body, { partial: true })
    let warnings: string[] = []
    if (fields.source !== undefined) {
      const normalized = normalizeFormulaSource(String(fields.source))
      assertSourceLength(normalized.source)
      warnings = normalized.warnings
      fields.source = normalized.source
    }
    const engine = await provider()
    if (fields.source !== undefined || body.parameters !== undefined) {
      const current = getFormulaRow(database, id)
      if (!current) throw new FormulaStoreError('公式不存在', 404)
      const parameters = body.parameters === undefined ? current.parameters : body.parameters
      const validation = validateSource(engine, fields.source ?? current.source, warnings, {
        parameters, previousParameters: current.parameters,
      })
      if (!validation.ok) return reply.code(400).send({ error: '公式校验失败', message: validation.error.message, detail: validation.error, warnings: validation.warnings })
      if (body.parameters !== undefined) fields.parameters = storedParameters(body.parameters)
      warnings = validation.warnings
    }
    const row = updateFormulaRow(database, id, fields)
    return { ...viewOf(row, futureFunctionsOf(engine, row.source)), warnings }
  }))

  app.delete('/api/formulas/:id', async (request, reply) => run(reply, async () => {
    const id = parsePositiveInteger((request.params as { id: string }).id, 'id')
    if (!deleteFormulaRow(database, id)) return reply.code(404).send({ error: '公式不存在' })
    return reply.code(204).send()
  }))

  // 只读校验（agent 接口）：200 固定 ok 形状；请求形状错误/超长 400
  app.post('/api/formulas/validate', async (request, reply) => run(reply, async () => {
    const body = bodyOf(request)
    const dialect = parseFormulaDialect(body.dialect) // 语法校验与求值选择解耦，但仍拒绝未知方言版本。
    if (typeof body.source !== 'string') throw new FormulaStoreError('source 必填')
    const normalized = normalizeFormulaSource(body.source)
    if (normalized.source.length === 0) throw new FormulaStoreError('source 必填（公式源码不能为空）')
    assertSourceLength(normalized.source)
    const engine = await provider()
    return forDraft(engine, body.source, validateSource(engine, normalized.source, normalized.warnings, { dialect, parameters: body.parameters }))
  }))

  // 只读求值（agent 接口 + 后续 C 卡预览）：训练上下文/独立证券二选一；随机训练按 M7-01 遮蔽；响应附数据来源说明
  app.post('/api/formulas/evaluate', async (request, reply) => run(reply, async () => {
    const body = bodyOf(request)
    const resolved = resolveFormulaSource(body, database)
    const source = resolved.source
    const dialect = resolved.dialect
    const parameters = resolved.parameters
    const rootName = resolved.rootName
    const currentId = resolved.currentId
    const sourceWarnings = resolved.sourceWarnings
    const timeframe = parseTimeframe(body.timeframe)
    const limit = parseLimit(body.limit ?? body.bars)
    const hasTraining = body.trainingId !== undefined
    if (hasTraining) {
      if (typeof body.code === 'string' && body.code.trim() !== '') throw new FormulaStoreError('trainingId 与 code 只能二选一')
    } else if (typeof body.code !== 'string' || body.code.trim() === '') {
      throw new FormulaStoreError('trainingId 或 code 必填（决定求值数据来源）')
    } else if (timeframe !== '1D') {
      throw new FormulaStoreError('独立证券求值暂仅支持日线（timeframe=1D）；周期指标请用 trainingId 的训练上下文')
    }
    const trainingId = hasTraining ? parsePositiveInteger(body.trainingId, 'trainingId') : null
    assertFormulaDataAccess(database, trainingId)
    const engine = await provider()
    const observation = parseChartObservation(body.observation)
    if (observation && trainingId === null) throw new FormulaStoreError('图表观察时点必须绑定训练')
    const data = trainingId !== null
      ? await trainingFormulaData(database, config, trainingId, timeframe, limit, { observation })
      : await tdxFormulaData(database, config, String(body.code).trim(), Math.max(limit, 1090))
    const warnings = [...data.warnings]
    for (const warning of sourceWarnings) if (!warnings.includes(warning)) warnings.push(warning)
    // 本机现势数据源（FINANCE/INBLOCK）与跨品种日线：无条件注入，由引擎自己施加现势数据闸门。
    const providers = await buildFormulaProviders({
      engine, source,
      contextMode: data.contextMode,
      identity: data.identity,
      observation: data.observation,
      timeframe,
      price: data.bars.at(-1)?.close,
      lastDate: data.dates.at(-1),
      dateOffsetDays: data.dateOffsetDays,
      warnings,
      sources: providerSources(config, database),
    })
    const peers = listFormulaRows(database).filter(row => row.id !== currentId)
    if (rootName && peers.some(row => row.name.toUpperCase() === rootName.toUpperCase())) throw new FormulaStoreError('公式名称已存在', 409)
    // Match the chart's registry: substitute the current draft for the selected saved row,
    // including its new name and declarations. Anonymous drafts leave the library untouched.
    const definitions = peers.map(row => [row.name, {source:row.source, parameters:row.parameters, dialect:row.dialect}] as const)
    const auxiliaryFormulas = Object.fromEntries([...definitions, ...(rootName ? [[rootName, {source,parameters,dialect}]] : [])])
    const result = evaluateOnBars(engine, {
      source, dialect,
      bars: data.bars,
      dates: data.dates,
      timeframe,
      contextMode: data.contextMode, stockContext: data.stockContext,
      financeValue: providers.financeValue,
      blockNames: providers.blockNames,
      crossSymbolBars: providers.crossSymbolBars,
      auxiliaryFormulas,
      parameters,
      parameterOverrides: body.parameterOverrides,
      limit,
      warnings,
    })
    return { ...forDraft(engine, body.source, result), dataSource: { kind: data.source, note: data.note, timeframe, calculationBars: data.bars.length } }
  }))

  // 训练图挂载公式的数据源（V14-FORMULA-12）：把本机财务值、板块名称与跨品种日线下发给浏览器侧求值。
  // 口径与 /evaluate 完全同源：复用 buildFormulaProviders——截断用训练行的真实推进日、训练链前复权、
  // 随机训练按会话偏移平移跨品种标签（与主图同轴）；盲训/随机训练不构建板块名集合。
  // 浏览器不得自行取跨品种日线（会绕过推进日截断与偏移平移），只走本路由。
  app.post('/api/formulas/chart-sources', async (request, reply) => run(reply, async () => {
    const body = bodyOf(request)
    if (body.code !== undefined) throw new FormulaStoreError('训练图数据源只接受 trainingId（图表公式属于训练上下文）')
    const trainingId = parsePositiveInteger(body.trainingId, 'trainingId')
    const timeframe = parseTimeframe(body.timeframe)
    const sources = parseChartSources(body.sources)
    // 训练日图只按标签日期精确对齐。先按真实推进日截断、复权、平移，再裁掉轴左侧；
    // 不能提前截断历史，也不能拿平移后的日期查原始行情。旧客户端仍按字段返回完整序列。
    const from = body.chartFrom
    if (from !== undefined && (timeframe !== '1D' || typeof from !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
        !Number.isFinite(Date.parse(from)) || new Date(from).toISOString().slice(0, 10) !== from)) {
      throw new FormulaStoreError('chartFrom 只接受日线图首根的 YYYY-MM-DD 日期')
    }
    const requestedIds = parseFinanceIds(body.financeIds)
    const at = parseChartObservation(body.observation)
    const context = trainingFormulaSourceContext(database, trainingId, at)
    const engine = await provider()
    const warnings: string[] = []
    const joined = sources.join('\n')
    const providers = await buildFormulaProviders({
      engine, source: joined,
      contextMode: context.contextMode,
      identity: context.identity,
      observation: context.observation,
      timeframe,
      ...(typeof body.price === 'number' && Number.isFinite(body.price) ? { price: body.price } : {}),
      dateOffsetDays: context.dateOffsetDays,
      warnings,
      sources: providerSources(config, database),
    })
    const ids = [...new Set([...requestedIds, ...collectFinanceIds(engine, joined)])].sort((a, b) => a - b)
    const finance = ids.map(id => {
      try {
        return { id, value: providers.financeValue ? (providers.financeValue(id) ?? null) : null }
      } catch {
        return { id, value: null }
      }
    })
    const scan = collectCrossSymbolReferences(engine, joined)
    // 每根记录自带全部行情字段，日图客户端按证券和市场查表，不按字段取表。
    const references = from === undefined ? scan.references : [...new Map(scan.references.map(ref =>
      [(ref.market ?? '') + '|' + ref.symbol, ref] as const)).values()]
    const crossSymbol = references.map(reference => {
      const entry: Record<string, unknown> = {
        symbol: reference.symbol, field: reference.field, ...(reference.market ? { market: reference.market } : {}),
      }
      try {
        const bars = providers.crossSymbolBars?.(reference.symbol, reference.market)
        const visible = from === undefined ? bars : bars?.filter(bar => dateOfTimestamp(bar.timestamp) >= from)
        entry.bars = visible
          ? visible.map(bar => ({
            date: dateOfTimestamp(bar.timestamp),
            open: bar.open, high: bar.high, low: bar.low, close: bar.close,
            volume: bar.volume, amount: bar.amount ?? null,
          }))
          : null
      } catch (error) {
        // 市场不唯一等如实报错：交由引擎按该引用的运行期错误呈现，训练器不猜市场。
        entry.bars = null
        entry.error = error instanceof Error ? error.message : String(error)
      }
      return entry
    })
    // 取数期间也可能推进。新训练图只接收自己已知的标签和盲步，不回传隐藏身份、偏移与真实日期。
    if (at) trainingFormulaSourceContext(database, trainingId, at)
    const masked = at && context.contextMode === 'masked'
    return {
      contextMode: context.contextMode,
      identity: masked ? null : context.identity,
      observation: at ? { currentDate: at.currentDate, currentPhase: at.currentPhase, blindStep: at.blindStep } : context.observation,
      dateOffsetDays: masked ? null : context.dateOffsetDays,
      finance,
      blockNames: providers.blockNames ?? null,
      crossSymbol,
      warnings,
    }
  }))

  // 独立预览取数（V14-PREVIEW-02）：与训练完全解耦的只读路径——不读训练状态、不用训练快照、
  // 不回落训练已披露行情；覆盖指定证券的全部历史日线，1D/1W/1M 皆可（周/月由 aggregateBars 聚合）。
  // 响应只给紧凑日期轴与数值数组，不夹带 OHLCV；总根数与是否截断必须显式自报。
  app.post('/api/formulas/preview', async (request, reply) => run(reply, async () => {
    const body = bodyOf(request)
    if (body.trainingId !== undefined) throw new FormulaStoreError('独立预览不接受 trainingId（预览与训练解耦）')
    if (body.observation !== undefined) throw new FormulaStoreError('独立预览不接受 observation（观察时点属于训练上下文）')
    const resolved = resolveFormulaSource(body, database)
    const timeframe = parseTimeframe(body.timeframe)
    const limit = parsePreviewLimit(body.limit ?? body.bars)
    const code = typeof body.code === 'string' ? body.code.trim() : ''
    if (code === '') throw new FormulaStoreError('code 必填（独立预览只对指定证券求值）')
    const data = await independentFormulaData(database, config, code, timeframe, limit)
    const engine = await provider()
    const warnings = [...data.warnings, ...resolved.sourceWarnings]
    // 独立预览同样注入本机现势数据源与跨品种日线（独立上下文不涉及训练闸门）。
    // 跨品种用各自完整日线＋前复权：与本次主证券前复权同一价格基准。
    const providers = await buildFormulaProviders({
      engine, source: resolved.source,
      crossSymbolBasis: 'independent-preview',
      contextMode: data.contextMode,
      identity: data.identity,
      observation: data.observation,
      timeframe,
      price: data.bars.at(-1)?.close,
      lastDate: data.dates.at(-1),
      dateOffsetDays: data.dateOffsetDays,
      warnings,
      sources: providerSources(config, database),
    })
    const peers = listFormulaRows(database).filter(row => row.id !== resolved.currentId)
    const rootName = resolved.rootName
    if (rootName && peers.some(row => row.name.toUpperCase() === rootName.toUpperCase())) throw new FormulaStoreError('公式名称已存在', 409)
    // Match the chart's registry: substitute the current draft for the selected saved row.
    const definitions = peers.map(row => [row.name, {source:row.source, parameters:row.parameters, dialect:row.dialect}] as const)
    const auxiliaryFormulas = Object.fromEntries([...definitions, ...(rootName ? [[rootName, {source:resolved.source,parameters:resolved.parameters,dialect:resolved.dialect}]] : [])])
    const result = evaluatePreviewBars(engine, {
      source: resolved.source,
      dialect: resolved.dialect,
      bars: data.bars,
      dates: data.dates,
      timeframe,
      totalBars: data.totalBars,
      truncated: data.truncated,
      contextMode: data.contextMode,
      stockContext: data.stockContext,
      financeValue: providers.financeValue,
      blockNames: providers.blockNames,
      crossSymbolBars: providers.crossSymbolBars,
      auxiliaryFormulas,
      parameters: resolved.parameters,
      parameterOverrides: body.parameterOverrides,
      warnings,
    })
    return { ...forDraft(engine, body.source, result), dataSource: { kind: 'tdx-independent', note: data.note, timeframe, totalBars: data.totalBars, returnedBars: data.returnedBars, truncated: data.truncated, windowed: data.windowed } }
  }))
}
