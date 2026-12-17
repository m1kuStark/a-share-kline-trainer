import { describe, expect, it } from 'vitest'
import {
  alignPeriodBarsByDate,
  classifyPeriodStatus,
  compareTdxExportBars,
  derivePeriodBars,
  detectTdxAmountColumn,
  extraExportSymbol,
  describePeriodAmountVerification,
  formatVerificationNumber,
  judgePeriodCoverage,
  normalizeTdxPeriodDate,
  parseTdxExportBars,
  periodAmountTolerance,
  periodCoverageBlocksGate,
  periodDateRanges,
  resolveM1VerificationStatus,
  summarizeDifferences,
} from '../src/verification.js'

describe('M1 verification helpers', () => {
  it('reports maximum absolute and relative errors plus mismatch count', () => {
    const summary = summarizeDifferences(
      [10.005, 19.98, 0.001],
      [10, 20, 0],
      0.01,
    )
    expect(summary.compared).toBe(3)
    expect(summary.maxAbsoluteError).toBeCloseTo(0.02, 12)
    expect(summary.maxRelativeError).toBeCloseTo(0.001, 12)
    expect(summary.mismatchCount).toBe(1)
  })

  it('keeps zero visible when formatting verification metrics', () => {
    expect(formatVerificationNumber(0, 0)).toBe('0')
    expect(formatVerificationNumber(12.34, 4)).toBe('12.34')
  })

  it('detects whether a TDX export exposes a native amount column', () => {
    expect(detectTdxAmountColumn('时间\t开盘\t最高\t最低\t收盘\t成交量')).toBe(false)
    expect(detectTdxAmountColumn('时间\t开盘\t最高\t最低\t收盘\t成交量\t成交额')).toBe(true)
    expect(detectTdxAmountColumn('时间\tOPEN\tHIGH\tLOW\tCLOSE\tAMOUNT')).toBe(true)
  })

  it('recognizes extra full-export samples while skipping the baseline export', () => {
    expect(extraExportSymbol('tdx_qfq_sz300176.txt', 'tdx_qfq_600519.txt')).toBe('sz300176')
    expect(extraExportSymbol('tdx_qfq_600081.TXT', 'tdx_qfq_600519.txt')).toBe('600081')
    expect(extraExportSymbol('tdx_qfq_600519.txt', 'tdx_qfq_600519.txt')).toBeNull()
    expect(extraExportSymbol('tdx_weekly_600519.xls', 'tdx_qfq_600519.txt')).toBeNull()
  })

  it('scales period amount tolerance with float32 accumulation noise', () => {
    expect(periodAmountTolerance([17_185_809_536, 9_879_558_912])).toBeCloseTo(3437.1619072, 6)
    expect(periodAmountTolerance([1050, 990])).toBe(0.01)
    expect(periodAmountTolerance([])).toBe(0.01)
  })

  it('tolerates float32 accumulation noise but rejects unit-scale amount errors', () => {
    const tolerance = periodAmountTolerance([17_185_809_536])
    const base = { date: '2026-08-24', open: 1271, high: 1317, low: 1270.33, close: 1297.4, volume: 13_217_516 }
    const noise = compareTdxExportBars(
      [{ ...base, amount: 17_185_809_536 + 3000 }],
      [{ ...base, amount: 17_185_809_536 }],
      0,
      tolerance,
    )
    expect(noise.amount?.mismatchCount).toBe(0)

    const unitError = compareTdxExportBars(
      [{ ...base, amount: 17_185_809.536 }],
      [{ ...base, amount: 17_185_809_536 }],
      0,
      tolerance,
    )
    expect(unitError.amount?.mismatchCount).toBe(1)
  })

  it('keeps the milestone waiting when required evidence is unverified', () => {
    expect(resolveM1VerificationStatus(0)).toBe('passed')
    expect(resolveM1VerificationStatus(1)).toBe('waiting-user-verification')
  })

  it('describes whether weekly and monthly amount evidence is verified', () => {
    expect(describePeriodAmountVerification(true)).toContain('已逐值核验')
    expect(describePeriodAmountVerification(false)).toContain('等待用户核验')
  })

  it('distinguishes completed and forming weekly and monthly bars', () => {
    expect(classifyPeriodStatus('1W', '2026-08-24', '2026-09-02')).toBe('completed')
    expect(classifyPeriodStatus('1W', '2026-08-31', '2026-09-02')).toBe('forming')
    expect(classifyPeriodStatus('1M', '2026-08', '2026-09-02')).toBe('completed')
    expect(classifyPeriodStatus('1M', '2026-09', '2026-09-02')).toBe('forming')
  })

  it('maps TDX period-end dates to the trainer weekly and monthly keys', () => {
    expect(normalizeTdxPeriodDate('1W', '2026-08-28')).toBe('2026-08-24')
    expect(normalizeTdxPeriodDate('1W', '2026-09-02')).toBe('2026-08-31')
    expect(normalizeTdxPeriodDate('1M', '2026-08-31')).toBe('2026-08')
    expect(normalizeTdxPeriodDate('1M', '2026-09-02')).toBe('2026-09')
  })

  it('derives period bars from a native daily export, including amounts', () => {
    const daily = [
      { date: '2026-08-28', open: 8, high: 9, low: 7, close: 8.5, volume: 8, amount: 80 },
      { date: '2026-08-31', open: 10, high: 12, low: 9, close: 11, volume: 10, amount: 100 },
      { date: '2026-09-01', open: 11, high: 13, low: 10, close: 12, volume: 20, amount: 200 },
      { date: '2026-09-02', open: 12, high: 14, low: 11, close: 13, volume: 30, amount: 300 },
    ]

    expect(derivePeriodBars(daily, '1W')).toEqual([
      { date: '2026-08-24', open: 8, high: 9, low: 7, close: 8.5, volume: 8, amount: 80 },
      { date: '2026-08-31', open: 10, high: 14, low: 9, close: 13, volume: 60, amount: 600 },
    ])
    expect(derivePeriodBars(daily, '1M')).toEqual([
      { date: '2026-08', open: 8, high: 12, low: 7, close: 11, volume: 18, amount: 180 },
      { date: '2026-09', open: 11, high: 14, low: 10, close: 13, volume: 50, amount: 500 },
    ])
  })

  it('omits derived amounts when the daily export has no amount column', () => {
    const daily = [
      { date: '2026-09-01', open: 11, high: 13, low: 10, close: 12, volume: 20 },
      { date: '2026-09-02', open: 12, high: 14, low: 11, close: 13, volume: 30 },
    ]

    expect(derivePeriodBars(daily, '1M')).toEqual([
      { date: '2026-09', open: 11, high: 14, low: 10, close: 13, volume: 50 },
    ])
  })

  it('parses TDX export rows while ignoring headers, indicators, and footer text', () => {
    const bars = parseTdxExportBars([
      '贵州茅台 (600519)',
      '时间\t开盘\t最高\t最低\t收盘\t成交量\t指标.DIF',
      '2026/09/01\t1295.00\t1307.99\t1286.10\t1299.56\t3266402\t-16.68',
      'not-a-date\t1\t2\t3\t4\t5',
      '#数据来源:通达信',
    ].join('\r\n'), 'shares')

    expect(bars).toEqual([{
      date: '2026-09-01',
      open: 1295,
      high: 1307.99,
      low: 1286.1,
      close: 1299.56,
      volume: 3_266_402,
    }])
  })

  it('normalizes leading-space screen exports and converts volume lots to shares', () => {
    const bars = parseTdxExportBars(
      ' 2026/09/02\t 1297.99\t 1307.99\t 1286.00\t 1297.50\t 76220\t 0.00',
      'lots',
    )

    expect(bars).toEqual([{
      date: '2026-09-02',
      open: 1297.99,
      high: 1307.99,
      low: 1286,
      close: 1297.5,
      volume: 7_622_000,
    }])
  })

  it('parses a native amount column by its header position', () => {
    const bars = parseTdxExportBars([
      '贵州茅台 (600519)',
      '日期\t开盘\t最高\t最低\t收盘\t成交量\t成交额\t指标.DIF',
      '2026/09/02\t1297.99\t1307.99\t1286.00\t1297.50\t76220\t9879558912.00\t-1.2',
    ].join('\r\n'), 'lots')

    expect(bars[0]).toMatchObject({
      date: '2026-09-02',
      volume: 7_622_000,
      amount: 9_879_558_912,
    })
  })

  it('compares TDX two-decimal prices and whole-lot volumes at their display precision', () => {
    const summary = compareTdxExportBars(
      [{
        date: '2026-09-02',
        open: 1297.994,
        high: 1307.986,
        low: 1286.004,
        close: 1297.504,
        volume: 7_622_047,
      }],
      [{
        date: '2026-09-02',
        open: 1297.99,
        high: 1307.99,
        low: 1286,
        close: 1297.5,
        volume: 7_622_000,
      }],
      99,
    )

    expect(summary.dateMismatchCount).toBe(0)
    expect(summary.ohlc.mismatchCount).toBe(0)
    expect(summary.volume.mismatchCount).toBe(0)
    expect(summary.ohlc.maxAbsoluteError).toBeCloseTo(0.004, 12)
    expect(summary.volume.maxAbsoluteError).toBe(47)
  })

  it('compares transaction amounts when both exports provide them', () => {
    const summary = compareTdxExportBars(
      [{
        date: '2026-09-02',
        open: 10,
        high: 11,
        low: 9,
        close: 10.5,
        volume: 100,
        amount: 1050.25,
      }],
      [{
        date: '2026-09-02',
        open: 10,
        high: 11,
        low: 9,
        close: 10.5,
        volume: 100,
        amount: 1050,
      }],
    )

    expect(summary.amount).not.toBeNull()
    expect(summary.amount?.maxAbsoluteError).toBeCloseTo(0.25, 12)
    expect(summary.amount?.mismatchCount).toBe(1)
  })

  it('reports but tolerates a one-cent display difference at a negative half-cent boundary', () => {
    const summary = compareTdxExportBars(
      [{
        date: '2002-09-17',
        open: -313.814982,
        high: -313,
        low: -314,
        close: -313.5,
        volume: 100,
      }],
      [{
        date: '2002-09-17',
        open: -313.82,
        high: -313,
        low: -314,
        close: -313.5,
        volume: 100,
      }],
    )

    expect(summary.ohlc.mismatchCount).toBe(0)
    expect(summary.displayMismatchCount).toBe(1)
    expect(summary.nonPositiveOhlcCompared).toBe(4)
    expect(summary.nonPositiveDisplayMismatchCount).toBe(1)
  })
})

describe('周/月对拍：按日期对齐与覆盖缺口判定（2026-12-09 口径）', () => {
  interface PeriodFixtureBar {
    date: string
    open: number
    high: number
    low: number
    close: number
    volume: number
  }

  const periodBar = (
    date: string,
    overrides: Partial<PeriodFixtureBar> = {},
  ): PeriodFixtureBar => ({
    date,
    open: 10,
    high: 12,
    low: 9,
    close: 11,
    volume: 1000,
    ...overrides,
  })

  // 2026-08-24 周、2026-08-31 周（本机到 09-04）、2026-09-07 周（未收盘，本机截至于 09-08）
  const dailyDates = [
    '2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28',
    '2026-08-31', '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04',
    '2026-09-07', '2026-09-08',
  ]
  const actualWeekly = [periodBar('2026-08-24'), periodBar('2026-08-31'), periodBar('2026-09-07')]
  const dataCutoff = '2026-09-08'
  const base = { timeframe: '1W' as const, dailyDates, dataCutoff }

  it('groups daily dates into weekly and monthly coverage ranges', () => {
    const weekly = periodDateRanges(dailyDates, '1W')
    expect([...weekly.keys()]).toEqual(['2026-08-24', '2026-08-31', '2026-09-07'])
    expect(weekly.get('2026-08-31')).toEqual({
      firstDate: '2026-08-31',
      lastDate: '2026-09-04',
      bars: 5,
    })

    const monthly = periodDateRanges(dailyDates, '1M')
    expect([...monthly.keys()]).toEqual(['2026-08', '2026-09'])
    expect(monthly.get('2026-09')).toEqual({
      firstDate: '2026-09-01',
      lastDate: '2026-09-08',
      bars: 6,
    })
  })

  it('rejects daily dates that are not strictly increasing', () => {
    expect(() => periodDateRanges(['2026-09-01', '2026-09-01'], '1W'))
      .toThrow(/strictly increasing at 2026-09-01/)
    expect(() => periodDateRanges(['2026-09-02', '2026-09-01'], '1M'))
      .toThrow(/strictly increasing at 2026-09-01/)
  })

  it('excludes the forming period with an explicit reason', () => {
    const alignment = alignPeriodBarsByDate({
      ...base,
      actual: actualWeekly,
      tdx: [periodBar('2026-08-24'), periodBar('2026-08-31'), periodBar('2026-09-07')],
      exportLastDate: '2026-09-08',
    })

    expect(alignment.compared.map(item => item.key)).toEqual(['2026-08-24', '2026-08-31'])
    expect(alignment.excluded.map(item => [item.key, item.reason]))
      .toEqual([['2026-09-07', 'forming-period']])
    expect(alignment.excluded[0].detail).toContain('未收盘')
    expect(alignment.exportOnlyKeys).toEqual([])
    expect(alignment.localOnlyKeys).toEqual([])
  })

  it('excludes a period the frozen export stops inside of, and reports the coverage gap', () => {
    const alignment = alignPeriodBarsByDate({
      ...base,
      actual: actualWeekly,
      tdx: [periodBar('2026-08-24'), periodBar('2026-08-31')],
      exportLastDate: '2026-09-02',
    })

    expect(alignment.compared.map(item => item.key)).toEqual(['2026-08-24'])
    expect(alignment.excluded.map(item => [item.key, item.reason]))
      .toEqual([['2026-08-31', 'export-truncated']])
    expect(alignment.excluded[0].detail).toContain('2026-09-04')
    expect(alignment.localOnlyKeys).toEqual(['2026-09-07'])
  })

  it('excludes periods where the screen export contradicts the derived baseline', () => {
    const alignment = alignPeriodBarsByDate({
      ...base,
      actual: actualWeekly,
      tdx: [periodBar('2026-08-24'), periodBar('2026-08-31'), periodBar('2026-09-07')],
      exportLastDate: '2026-09-08',
      baseline: [
        periodBar('2026-08-24'),
        periodBar('2026-08-31', { close: 11.01 }),
        periodBar('2026-09-07', { volume: 1100 }),
      ],
      ohlcTolerance: 0.0051,
      volumeTolerance: 99,
    })

    expect(alignment.compared.map(item => item.key)).toEqual(['2026-08-24'])
    expect(alignment.excluded.map(item => [item.key, item.reason])).toEqual([
      ['2026-08-31', 'baseline-inconsistent'],
      ['2026-09-07', 'forming-period'],
    ])
    expect(alignment.excluded[0].detail).toContain('0.01')
    expect(alignment.excluded[0].detail).toContain('派生全序列对拍')
  })

  it('excludes a period whose volume contradicts the derived baseline', () => {
    const alignment = alignPeriodBarsByDate({
      ...base,
      actual: actualWeekly,
      tdx: [periodBar('2026-08-24'), periodBar('2026-08-31')],
      exportLastDate: '2026-09-04',
      baseline: [
        periodBar('2026-08-24'),
        periodBar('2026-08-31', { volume: 1100 }),
        periodBar('2026-09-07'),
      ],
      ohlcTolerance: 0.0051,
      volumeTolerance: 99,
    })

    expect(alignment.compared.map(item => item.key)).toEqual(['2026-08-24'])
    expect(alignment.excluded.map(item => [item.key, item.reason]))
      .toEqual([['2026-08-31', 'baseline-inconsistent']])
    expect(alignment.excluded[0].detail).toContain('100')
  })

  it('never excludes a period because the aggregated bars deviate from the export', () => {
    const alignment = alignPeriodBarsByDate({
      ...base,
      actual: [periodBar('2026-08-24', { close: 99 }), periodBar('2026-08-31'), periodBar('2026-09-07')],
      tdx: [periodBar('2026-08-24'), periodBar('2026-08-31')],
      exportLastDate: '2026-09-04',
      baseline: [periodBar('2026-08-24'), periodBar('2026-08-31'), periodBar('2026-09-07')],
    })

    // 屏幕导出件与派生基准自洽 → 不排除；本工程聚合与导出件不符必须留给数值比较去失败。
    expect(alignment.excluded).toEqual([])
    expect(alignment.compared.map(item => item.key)).toEqual(['2026-08-24', '2026-08-31'])
    const summary = compareTdxExportBars(
      alignment.compared.map(item => item.actual),
      alignment.compared.map(item => item.tdx),
      99,
    )
    expect(summary.ohlc.mismatchCount).toBeGreaterThan(0)
  })

  it('rejects duplicate period keys and missing counterpart periods instead of overwriting them', () => {
    expect(() => alignPeriodBarsByDate({
      ...base,
      actual: [periodBar('2026-08-24'), periodBar('2026-08-24')],
      tdx: [],
      exportLastDate: '2026-09-08',
    })).toThrow(/Duplicate period key in aggregated bars: 2026-08-24/)

    expect(() => alignPeriodBarsByDate({
      ...base,
      actual: actualWeekly,
      tdx: [periodBar('2026-08-24'), periodBar('2026-08-24')],
      exportLastDate: '2026-09-08',
    })).toThrow(/Duplicate period key in the TDX period export: 2026-08-24/)

    expect(() => alignPeriodBarsByDate({
      ...base,
      actual: actualWeekly,
      tdx: [],
      exportLastDate: '2026-09-08',
      baseline: [periodBar('2026-08-24'), periodBar('2026-08-24')],
    })).toThrow(/Duplicate period key in the derived baseline: 2026-08-24/)

    expect(() => alignPeriodBarsByDate({
      ...base,
      actual: [periodBar('2026-08-31'), periodBar('2026-09-07')],
      tdx: [periodBar('2026-08-24')],
      exportLastDate: '2026-09-08',
    })).toThrow(/Aggregated bars are missing period 2026-08-24/)

    expect(() => alignPeriodBarsByDate({
      ...base,
      actual: actualWeekly,
      tdx: [periodBar('2026-08-24')],
      exportLastDate: '2026-09-08',
      baseline: [periodBar('2026-08-31')],
    })).toThrow(/Derived baseline is missing period 2026-08-24/)
  })

  const derivedAllKeys = ['2026-08-24', '2026-08-31', '2026-09-07']

  it('judges a fully covered export as complete', () => {
    const alignment = alignPeriodBarsByDate({
      ...base,
      actual: actualWeekly,
      tdx: [periodBar('2026-08-24'), periodBar('2026-08-31'), periodBar('2026-09-07')],
      exportLastDate: '2026-09-08',
    })
    const coverage = judgePeriodCoverage({
      alignment,
      dailyDates,
      exportLastDate: '2026-09-08',
      dataCutoff,
      derivedPeriodKeys: derivedAllKeys,
    })

    expect(coverage.verdict).toBe('complete')
    expect(coverage.uncoveredDailyBars).toBe(0)
    expect(coverage.uncoveredPeriodKeys).toEqual([])
    expect(periodCoverageBlocksGate(coverage.verdict)).toBe(false)
  })

  it('accepts a coverage gap only when every gap period has derived-baseline coverage', () => {
    const alignment = alignPeriodBarsByDate({
      ...base,
      actual: actualWeekly,
      tdx: [periodBar('2026-08-24'), periodBar('2026-08-31')],
      exportLastDate: '2026-09-02',
    })

    const covered = judgePeriodCoverage({
      alignment,
      dailyDates,
      exportLastDate: '2026-09-02',
      dataCutoff,
      derivedPeriodKeys: derivedAllKeys,
    })
    expect(covered.verdict).toBe('gap-covered-by-derived-baseline')
    expect(covered.uncoveredDailyBars).toBe(4)
    expect(covered.uncoveredPeriodKeys).toEqual(['2026-09-07'])
    expect(covered.uncoveredPeriodsCoveredByDerived).toBe(1)
    expect(periodCoverageBlocksGate(covered.verdict)).toBe(false)

    const uncovered = judgePeriodCoverage({
      alignment,
      dailyDates,
      exportLastDate: '2026-09-02',
      dataCutoff,
      derivedPeriodKeys: ['2026-08-24', '2026-08-31'],
    })
    expect(uncovered.verdict).toBe('gap-uncovered')
    expect(uncovered.uncoveredPeriodsCoveredByDerived).toBe(0)
    expect(periodCoverageBlocksGate(uncovered.verdict)).toBe(true)
  })

  it('blocks when the export holds periods the local daily bars do not', () => {
    const alignment = alignPeriodBarsByDate({
      ...base,
      actual: [...actualWeekly, periodBar('2026-09-14')],
      tdx: [periodBar('2026-08-24'), periodBar('2026-09-14')],
      exportLastDate: '2026-09-18',
    })
    const coverage = judgePeriodCoverage({
      alignment,
      dailyDates,
      exportLastDate: '2026-09-18',
      dataCutoff,
      derivedPeriodKeys: derivedAllKeys,
    })

    expect(alignment.exportOnlyKeys).toEqual(['2026-09-14'])
    expect(coverage.verdict).toBe('export-only-periods')
    expect(periodCoverageBlocksGate(coverage.verdict)).toBe(true)
  })

  it('blocks when no period is comparable at all', () => {
    const alignment = alignPeriodBarsByDate({
      ...base,
      actual: actualWeekly,
      tdx: [periodBar('2026-09-07')],
      exportLastDate: '2026-09-08',
    })
    const coverage = judgePeriodCoverage({
      alignment,
      dailyDates,
      exportLastDate: '2026-09-08',
      dataCutoff,
      derivedPeriodKeys: derivedAllKeys,
    })

    expect(alignment.compared).toEqual([])
    expect(coverage.verdict).toBe('no-comparable-periods')
    expect(periodCoverageBlocksGate(coverage.verdict)).toBe(true)
  })

  it('only lets complete or derived-covered coverage through the gate', () => {
    expect(periodCoverageBlocksGate('complete')).toBe(false)
    expect(periodCoverageBlocksGate('gap-covered-by-derived-baseline')).toBe(false)
    expect(periodCoverageBlocksGate('gap-uncovered')).toBe(true)
    expect(periodCoverageBlocksGate('export-only-periods')).toBe(true)
    expect(periodCoverageBlocksGate('no-comparable-periods')).toBe(true)
  })
})
