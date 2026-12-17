import type { Timeframe } from './tdx/kline.js'

export interface DifferenceSummary {
  compared: number
  maxAbsoluteError: number
  maxRelativeError: number
  mismatchCount: number
}

export interface TdxExportBar {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  amount?: number
}

export interface TdxExportComparison {
  comparedBars: number
  dateMismatchCount: number
  ohlc: DifferenceSummary
  volume: DifferenceSummary
  amount: DifferenceSummary | null
  displayMismatchCount: number
  nonPositiveOhlcCompared: number
  nonPositiveDisplayMismatchCount: number
}

export function formatVerificationNumber(value: number, digits = 6): string {
  if (!Number.isFinite(value)) return 'N/A'
  const fixed = value.toFixed(digits)
  if (!fixed.includes('.')) return fixed
  return fixed.replace(/0+$/, '').replace(/\.$/, '')
}

export function resolveM1VerificationStatus(
  unverifiedRequiredItems: number,
): 'passed' | 'waiting-user-verification' {
  return unverifiedRequiredItems === 0 ? 'passed' : 'waiting-user-verification'
}

export function detectTdxAmountColumn(header: string): boolean {
  return header.split('\t').some(cell => /成交额|成交金额|amount|amt/i.test(cell.trim()))
}

// 约定：tdx-export 目录下 tdx_qfq_<市场><代码>.txt 是额外样本的通达信前复权高级导出，
// 验证器自动识别并逐值核验（用于补配股等基准样本未覆盖的分支）。基准样本本身不重复处理。
export function extraExportSymbol(fileName: string, baseline: string): string | null {
  if (fileName.toLowerCase() === baseline.toLowerCase()) return null
  const match = /^tdx_qfq_(.+)\.txt$/i.exec(fileName)
  return match?.[1] ?? null
}

// .day 成交额为 float32（约 7 位有效数字），周/月成交额是多日 float32 的累加：
// 双精度累加与通达信内部累加之间的浮点噪声随量级线性增长，绝对容差不再适用。
// 2e-7 相对容差（对 1.7e10 的周成交额约 ±3400 元）覆盖该噪声，而单位换算或字段级错误仍会 FAIL。
export function periodAmountTolerance(amounts: number[]): number {
  const largest = amounts.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  return Math.max(0.01, largest * 2e-7)
}

export function describePeriodAmountVerification(available: boolean): string {
  return available
    ? '周/月成交额已提供原生列，已逐值核验。'
    : '周/月成交额原生列未提供，等待用户核验。'
}

export function summarizeDifferences(
  actual: number[],
  expected: number[],
  absoluteTolerance = 1e-9,
): DifferenceSummary {
  if (actual.length !== expected.length) {
    throw new Error(`Cannot compare ${actual.length} actual values with ${expected.length} expected values`)
  }
  let maxAbsoluteError = 0
  let maxRelativeError = 0
  let mismatchCount = 0
  for (let index = 0; index < actual.length; index += 1) {
    const absoluteError = Math.abs(actual[index] - expected[index])
    const relativeError = Math.abs(expected[index]) > Number.EPSILON
      ? absoluteError / Math.abs(expected[index])
      : absoluteError
    maxAbsoluteError = Math.max(maxAbsoluteError, absoluteError)
    maxRelativeError = Math.max(maxRelativeError, relativeError)
    if (absoluteError > absoluteTolerance) mismatchCount += 1
  }
  return { compared: actual.length, maxAbsoluteError, maxRelativeError, mismatchCount }
}

export function parseTdxExportBars(
  text: string,
  volumeUnit: 'shares' | 'lots',
): TdxExportBar[] {
  const volumeMultiplier = volumeUnit === 'lots' ? 100 : 1
  const bars: TdxExportBar[] = []
  const header = text.split(/\r?\n/)
    .map(line => line.split('\t').map(cell => cell.trim()))
    .find(cells => cells.some(cell => /时间|日期|date/i.test(cell)))
  const amountColumn = header?.findIndex(cell => /成交额|成交金额|amount|amt/i.test(cell)) ?? -1

  for (const line of text.split(/\r?\n/)) {
    const cells = line.split('\t').map(cell => cell.trim())
    const dateMatch = /^(\d{4})[/-](\d{2})[/-](\d{2})$/.exec(cells[0] ?? '')
    if (!dateMatch) continue
    if (cells.length < 6) throw new Error(`Invalid TDX export row: ${line}`)

    const values = cells.slice(1, 6).map(Number)
    if (values.some(value => !Number.isFinite(value))) {
      throw new Error(`Invalid numeric value in TDX export row: ${line}`)
    }
    const [open, high, low, close, volume] = values
    const amountValue = amountColumn >= 0 ? Number(cells[amountColumn]) : undefined
    if (amountColumn >= 0 && !Number.isFinite(amountValue)) {
      throw new Error(`Invalid amount value in TDX export row: ${line}`)
    }
    bars.push({
      date: `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`,
      open,
      high,
      low,
      close,
      volume: volume * volumeMultiplier,
      ...(amountValue === undefined ? {} : { amount: amountValue }),
    })
  }

  return bars
}

export function compareTdxExportBars(
  actual: TdxExportBar[],
  tdx: TdxExportBar[],
  volumeTolerance = 0,
  amountTolerance = 0.0051,
): TdxExportComparison {
  if (actual.length !== tdx.length) {
    throw new Error(`Cannot compare ${actual.length} actual bars with ${tdx.length} TDX bars`)
  }

  const actualOhlc = actual.flatMap(bar => [bar.open, bar.high, bar.low, bar.close])
  const tdxOhlc = tdx.flatMap(bar => [bar.open, bar.high, bar.low, bar.close])
  const displayMismatches = actualOhlc.map(
    (value, index) => Number(value.toFixed(2)) !== tdxOhlc[index],
  )
  return {
    comparedBars: actual.length,
    dateMismatchCount: actual.reduce(
      (count, bar, index) => count + Number(bar.date !== tdx[index].date),
      0,
    ),
    ohlc: summarizeDifferences(actualOhlc, tdxOhlc, 0.0051),
    volume: summarizeDifferences(
      actual.map(bar => bar.volume),
      tdx.map(bar => bar.volume),
      volumeTolerance,
    ),
    amount: actual.every(bar => bar.amount !== undefined)
      && tdx.every(bar => bar.amount !== undefined)
      ? summarizeDifferences(
        actual.map(bar => bar.amount as number),
        tdx.map(bar => bar.amount as number),
        amountTolerance,
      )
      : null,
    displayMismatchCount: displayMismatches.filter(Boolean).length,
    nonPositiveOhlcCompared: actualOhlc.filter(value => value <= 0).length,
    nonPositiveDisplayMismatchCount: displayMismatches.filter(
      (mismatch, index) => mismatch && actualOhlc[index] <= 0,
    ).length,
  }
}

// ===== 周/月导出对拍口径（2026-12-09）=====
// 屏幕导出件是冻结件：它只包含导出那一刻屏幕上可见的周期，既可能停在某个未收盘周期中途，
// 也可能整体早于本机日线。按位置对齐（各取末两根）会把"导出件过期"误报成"数值不符"。
// 因此改为：按周期日期对齐 → 只比较双方都已收盘、且导出件完整覆盖的周期 → 其余一律给出
// 明确原因 → 导出件比本机日线旧的覆盖缺口单独判定，任何一项都无法静默跳过。

export type PeriodExclusionReason = 'forming-period' | 'export-truncated' | 'baseline-inconsistent'

export interface PeriodDateRange {
  firstDate: string
  lastDate: string
  bars: number
}

/** 本机日线按周期键（周一 / 月份）归组后的覆盖区间；日线日期必须严格递增。 */
export function periodDateRanges(
  dailyDates: readonly string[],
  timeframe: Extract<Timeframe, '1W' | '1M'>,
): Map<string, PeriodDateRange> {
  const ranges = new Map<string, PeriodDateRange>()
  let previous: string | null = null
  for (const date of dailyDates) {
    if (previous !== null && date <= previous) {
      throw new Error(`Daily dates are not strictly increasing at ${date}`)
    }
    previous = date
    const key = normalizeTdxPeriodDate(timeframe, date)
    const existing = ranges.get(key)
    if (!existing) {
      ranges.set(key, { firstDate: date, lastDate: date, bars: 1 })
      continue
    }
    existing.lastDate = date
    existing.bars += 1
  }
  return ranges
}

/** 参与周期对拍的最小 K 线形状：按日期对齐只需要日期，基准自洽判定需要 OHLC 与成交量。 */
export interface PeriodBarLike {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface PeriodDateAlignment<T> {
  /** 双方都已收盘、且导出件完整覆盖的周期：唯一参与数值比较的集合 */
  compared: Array<{ key: string; actual: T; tdx: T }>
  /** 被排除的周期及其明确原因 */
  excluded: Array<{ key: string; reason: PeriodExclusionReason; detail: string }>
  /** 导出件有、本机日线没有的周期：本机缺期，不能静默忽略 */
  exportOnlyKeys: string[]
  /** 本机有、导出件没有的周期：覆盖缺口，由 judgePeriodCoverage 单独判定 */
  localOnlyKeys: string[]
}

export function alignPeriodBarsByDate<T extends PeriodBarLike>(input: {
  timeframe: Extract<Timeframe, '1W' | '1M'>
  actual: readonly T[]
  tdx: readonly T[]
  dailyDates: readonly string[]
  /** 本机日线最后一天：其所在周期视为未收盘 */
  dataCutoff: string
  /** 导出件原始末行日期（归一化之前）：导出件的覆盖终点 */
  exportLastDate: string
  /** 由通达信日线原生导出派生的同周期 K 线：用于判定屏幕导出件自身是否自洽 */
  baseline?: readonly T[]
  ohlcTolerance?: number
  volumeTolerance?: number
}): PeriodDateAlignment<T> {
  const ranges = periodDateRanges(input.dailyDates, input.timeframe)
  const formingKey = normalizeTdxPeriodDate(input.timeframe, input.dataCutoff)

  const actualByKey = new Map<string, T>()
  for (const bar of input.actual) {
    if (actualByKey.has(bar.date)) throw new Error(`Duplicate period key in aggregated bars: ${bar.date}`)
    actualByKey.set(bar.date, bar)
  }

  const baselineByKey = new Map<string, T>()
  for (const bar of input.baseline ?? []) {
    if (baselineByKey.has(bar.date)) throw new Error(`Duplicate period key in the derived baseline: ${bar.date}`)
    baselineByKey.set(bar.date, bar)
  }
  const ohlcTolerance = input.ohlcTolerance ?? 0.0051
  const volumeTolerance = input.volumeTolerance ?? 99

  const compared: PeriodDateAlignment<T>['compared'] = []
  const excluded: PeriodDateAlignment<T>['excluded'] = []
  const exportOnlyKeys: string[] = []
  const tdxKeys = new Set<string>()
  for (const bar of input.tdx) {
    if (tdxKeys.has(bar.date)) throw new Error(`Duplicate period key in the TDX period export: ${bar.date}`)
    tdxKeys.add(bar.date)
    const range = ranges.get(bar.date)
    if (!range) {
      exportOnlyKeys.push(bar.date)
      continue
    }
    const actual = actualByKey.get(bar.date)
    if (!actual) {
      throw new Error(`Aggregated bars are missing period ${bar.date} although the daily bars contain it`)
    }
    if (bar.date === formingKey) {
      excluded.push({
        key: bar.date,
        reason: 'forming-period',
        detail: `未收盘周期：本机数据截止 ${input.dataCutoff} 仍在该周期内`,
      })
      continue
    }
    if (input.exportLastDate < range.lastDate) {
      excluded.push({
        key: bar.date,
        reason: 'export-truncated',
        detail: `导出件未覆盖完整周期：导出件止于 ${input.exportLastDate}，该周期本机最后交易日为 ${range.lastDate}`,
      })
      continue
    }
    if (input.baseline) {
      const base = baselineByKey.get(bar.date)
      if (!base) throw new Error(`Derived baseline is missing period ${bar.date}`)
      const ohlcDeviation = Math.max(
        Math.abs(bar.open - base.open),
        Math.abs(bar.high - base.high),
        Math.abs(bar.low - base.low),
        Math.abs(bar.close - base.close),
      )
      const volumeDeviation = Math.abs(bar.volume - base.volume)
      if (ohlcDeviation > ohlcTolerance || volumeDeviation > volumeTolerance) {
        excluded.push({
          key: bar.date,
          reason: 'baseline-inconsistent',
          detail: `屏幕导出件与通达信日线原生导出派生的同周期不一致：OHLC 最大偏差 ${formatVerificationNumber(ohlcDeviation, 4)} 元、成交量偏差 ${formatVerificationNumber(volumeDeviation, 0)} 股（容差 ${ohlcTolerance} 元 / ${volumeTolerance} 股）；该周期改由派生全序列对拍判定`,
        })
        continue
      }
    }
    compared.push({ key: bar.date, actual, tdx: bar })
  }

  const localOnlyKeys = [...ranges.keys()].filter(key => !tdxKeys.has(key)).sort()
  return { compared, excluded, exportOnlyKeys, localOnlyKeys }
}

export type PeriodCoverageVerdict =
  | 'complete'
  | 'gap-covered-by-derived-baseline'
  | 'gap-uncovered'
  | 'export-only-periods'
  | 'no-comparable-periods'

export interface PeriodCoverageJudgement {
  verdict: PeriodCoverageVerdict
  exportLastDate: string
  dataCutoff: string
  /** 本机日线中晚于导出件覆盖终点的交易日数 */
  uncoveredDailyBars: number
  uncoveredPeriodKeys: string[]
  /** 缺口周期中被"通达信日线原生导出派生的全序列基准"覆盖的数量 */
  uncoveredPeriodsCoveredByDerived: number
  detail: string
}

/** 只有覆盖完整、或缺口被派生基准完整覆盖时，缺口才不阻断门禁；其余一律阻断。 */
export function periodCoverageBlocksGate(verdict: PeriodCoverageVerdict): boolean {
  return verdict !== 'complete' && verdict !== 'gap-covered-by-derived-baseline'
}

export function judgePeriodCoverage(input: {
  alignment: PeriodDateAlignment<unknown>
  dailyDates: readonly string[]
  exportLastDate: string
  dataCutoff: string
  /** 由通达信日线原生导出派生的周期键：该基准已逐值核验，可覆盖导出件缺口 */
  derivedPeriodKeys: readonly string[]
}): PeriodCoverageJudgement {
  const uncoveredDailyBars = input.dailyDates.filter(date => date > input.exportLastDate).length
  const uncoveredPeriodKeys = input.alignment.localOnlyKeys
  const derived = new Set(input.derivedPeriodKeys)
  const covered = uncoveredPeriodKeys.filter(key => derived.has(key)).length
  const base = {
    exportLastDate: input.exportLastDate,
    dataCutoff: input.dataCutoff,
    uncoveredDailyBars,
    uncoveredPeriodKeys,
    uncoveredPeriodsCoveredByDerived: covered,
  }

  if (input.alignment.exportOnlyKeys.length > 0) {
    return {
      ...base,
      verdict: 'export-only-periods',
      detail: `导出件含本机日线没有的周期（${input.alignment.exportOnlyKeys.join('、')}）：本机数据缺期，无法判定`,
    }
  }
  if (input.alignment.compared.length === 0) {
    return {
      ...base,
      verdict: 'no-comparable-periods',
      detail: '没有任何可比周期：全部周期都被排除（未收盘或导出件截断），无法给出数值判定',
    }
  }
  if (uncoveredDailyBars === 0 && uncoveredPeriodKeys.length === 0) {
    return { ...base, verdict: 'complete', detail: '导出件完整覆盖本机日线区间' }
  }
  if (covered === uncoveredPeriodKeys.length) {
    return {
      ...base,
      verdict: 'gap-covered-by-derived-baseline',
      detail: `覆盖缺口：导出件止于 ${input.exportLastDate}，本机日线止于 ${input.dataCutoff}，缺口 ${uncoveredDailyBars} 个交易日、${uncoveredPeriodKeys.length} 个周期；这些周期全部由"通达信日线原生导出派生的全序列对拍"覆盖（该基准已逐值核验）`,
    }
  }
  return {
    ...base,
    verdict: 'gap-uncovered',
    detail: `覆盖缺口未闭合：${uncoveredPeriodKeys.length} 个缺口周期中有 ${uncoveredPeriodKeys.length - covered} 个没有派生基准覆盖`,
  }
}

function mondayKey(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`)
  const offset = (parsed.getUTCDay() + 6) % 7
  parsed.setUTCDate(parsed.getUTCDate() - offset)
  return parsed.toISOString().slice(0, 10)
}

// 把通达信日线原生导出按周/月归组，派生周期 K 线，作为聚合逻辑的独立对照基准。
// 日线导出的成交额/成交量与前复权无关（已逐值核验为原值），派生和只依赖分组边界正确性。
export function derivePeriodBars(
  daily: TdxExportBar[],
  timeframe: Extract<Timeframe, '1W' | '1M'>,
): TdxExportBar[] {
  const groups = new Map<string, TdxExportBar[]>()
  for (const bar of daily) {
    const key = normalizeTdxPeriodDate(timeframe, bar.date)
    const group = groups.get(key) ?? []
    group.push(bar)
    groups.set(key, group)
  }
  return [...groups.entries()].map(([date, group]) => ({
    date,
    open: group[0].open,
    high: Math.max(...group.map(bar => bar.high)),
    low: Math.min(...group.map(bar => bar.low)),
    close: group[group.length - 1].close,
    volume: group.reduce((sum, bar) => sum + bar.volume, 0),
    ...(group.every(bar => bar.amount !== undefined)
      ? { amount: group.reduce((sum, bar) => sum + (bar.amount as number), 0) }
      : {}),
  }))
}

export function normalizeTdxPeriodDate(
  timeframe: Extract<Timeframe, '1W' | '1M'>,
  date: string,
): string {
  return timeframe === '1W' ? mondayKey(date) : date.slice(0, 7)
}

export function classifyPeriodStatus(
  timeframe: Extract<Timeframe, '1W' | '1M'>,
  periodDate: string,
  dataCutoff: string,
): 'completed' | 'forming' {
  const currentPeriod = timeframe === '1W' ? mondayKey(dataCutoff) : dataCutoff.slice(0, 7)
  return periodDate === currentPeriod ? 'forming' : 'completed'
}
