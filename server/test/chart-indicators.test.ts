import { describe, expect, it } from 'vitest'
import {
  CHART_PANE_STORAGE_KEY,
  applySubSelection,
  chartPaneSelection,
  reconcileChartPaneFormulas,
  selectSubIndicator,
  defaultChartPaneSelection,
  normalizeSubSlots,
  parseChartPaneSelection,
  readChartPaneSelection,
  reconcileChartPaneSelection,
  selectedFormulaIds,
  selectionSignature,
  selectionUsesFormula,
  writeChartPaneSelection,
  type ChartPaneSelection,
  type SubIndicatorSelection,
} from '../../web/src/chartIndicators'

const memoryStorage = (initial: Record<string, string> = {}) => {
  const items = { ...initial }
  return {
    items,
    storage: {
      getItem: (key: string) => (key in items ? items[key] : null),
      setItem: (key: string, value: string) => { items[key] = String(value) },
    } as Pick<Storage, 'getItem' | 'setItem'>,
  }
}

const formula = (id: number, placement: 'main' | 'sub') => ({ id, placement })

describe('chart pane selection (M9-IDE-02)', () => {
  it('defaults to MA plus VOL/MACD/KDJ, preserving the old subchart preference order', () => {
    expect(defaultChartPaneSelection()).toEqual({
      main: { kind: 'ma' },
      sub: [{ kind: 'builtin', name: 'VOL' }, { kind: 'builtin', name: 'MACD' }, { kind: 'builtin', name: 'KDJ' }],
    })
    expect(defaultChartPaneSelection({ vol: true, macd: false, kdj: true }).sub).toEqual([
      { kind: 'builtin', name: 'VOL' },
      { kind: 'builtin', name: 'KDJ' },
      { kind: 'none' },
    ])
    expect(defaultChartPaneSelection({ vol: false, macd: false, kdj: false }).sub).toEqual([
      { kind: 'none' }, { kind: 'none' }, { kind: 'none' },
    ])
  })

  it('parses saved selections and rejects malformed shapes instead of guessing', () => {
    expect(parseChartPaneSelection(null)).toBeNull()
    expect(parseChartPaneSelection('not json')).toBeNull()
    expect(parseChartPaneSelection('{}')).toBeNull()
    expect(parseChartPaneSelection(JSON.stringify({ main: { kind: 'ma' }, sub: [] }))).toBeNull()
    expect(parseChartPaneSelection(JSON.stringify({ main: { kind: 'bogus' }, sub: [] }))).toBeNull()
    expect(parseChartPaneSelection(JSON.stringify({
      main: { kind: 'formula', formulaId: 7 },
      sub: [{ kind: 'builtin', name: 'VOL' }, { kind: 'builtin', name: 'VOL' }, { kind: 'none' }],
    }))).toEqual({
      main: { kind: 'formula', formulaId: 7 },
      sub: [{ kind: 'builtin', name: 'VOL' }, { kind: 'none' }, { kind: 'none' }],
    })
  })

  it('round-trips through storage under one explicit key', () => {
    const { items, storage } = memoryStorage()
    const selection = defaultChartPaneSelection()
    writeChartPaneSelection(storage, selection)
    expect(Object.keys(items)).toEqual([CHART_PANE_STORAGE_KEY])
    expect(readChartPaneSelection(storage)).toEqual(selection)
    expect(readChartPaneSelection(memoryStorage({ [CHART_PANE_STORAGE_KEY]: '{broken' }).storage)).toEqual(selection)
  })

  it('keeps built-ins and formulas unique across slots, leaving empty slots untouched', () => {
    expect(normalizeSubSlots([
      { kind: 'builtin', name: 'MACD' },
      { kind: 'builtin', name: 'MACD' },
      { kind: 'formula', formulaId: 2 },
    ])).toEqual([
      { kind: 'builtin', name: 'MACD' },
      { kind: 'none' },
      { kind: 'formula', formulaId: 2 },
    ])
  })

  it('swaps a conflicting slot instead of silently dropping the previous indicator', () => {
    const before: ChartPaneSelection = {
      main: { kind: 'ma' },
      sub: [{ kind: 'builtin', name: 'VOL' }, { kind: 'builtin', name: 'MACD' }, { kind: 'none' }],
    }
    const after = applySubSelection(before, 0, { kind: 'builtin', name: 'MACD' })
    expect(after.sub).toEqual([
      { kind: 'builtin', name: 'MACD' },
      { kind: 'builtin', name: 'VOL' },
      { kind: 'none' },
    ])
    expect(applySubSelection(after, 0, { kind: 'builtin', name: 'MACD' })).toBe(after)
    expect(applySubSelection(after, 99, { kind: 'none' })).toBe(after)
  })

  it('swaps formulas between slots as well', () => {
    const before: ChartPaneSelection = {
      main: { kind: 'ma' },
      sub: [{ kind: 'formula', formulaId: 4 }, { kind: 'formula', formulaId: 9 }, { kind: 'none' }],
    }
    expect(applySubSelection(before, 0, { kind: 'formula', formulaId: 9 }).sub).toEqual([
      { kind: 'formula', formulaId: 9 },
      { kind: 'formula', formulaId: 4 },
      { kind: 'none' },
    ])
    expect(applySubSelection(before, 0, { kind: 'none' }).sub).toEqual([
      { kind: 'none' },
      { kind: 'formula', formulaId: 9 },
      { kind: 'none' },
    ])
  })

  it('falls back only when a formula is gone or changed placement; disabled formulas remain selectable', () => {
    const selection: ChartPaneSelection = {
      main: { kind: 'formula', formulaId: 1 },
      sub: [{ kind: 'formula', formulaId: 2 }, { kind: 'formula', formulaId: 3 }, { kind: 'formula', formulaId: 4 }],
    }
    const reconciled = reconcileChartPaneSelection(selection, [formula(1, 'main'), formula(2, 'sub'), formula(4, 'main')])
    expect(reconciled.main).toEqual({ kind: 'formula', formulaId: 1 })
    expect(reconciled.sub).toEqual([
      { kind: 'formula', formulaId: 2 },
      { kind: 'builtin', name: 'MACD' },
      { kind: 'builtin', name: 'KDJ' },
    ])
    expect(reconcileChartPaneSelection(selection, [formula(2, 'sub'), formula(3, 'sub'), formula(4, 'sub')]).main)
      .toEqual({ kind: 'ma' })
  })

  it('does not create duplicate built-ins while reconciling several deleted formulas', () => {
    const selection: ChartPaneSelection = {
      main: { kind: 'bare' },
      sub: [{ kind: 'formula', formulaId: 8 }, { kind: 'formula', formulaId: 9 }, { kind: 'builtin', name: 'MACD' }],
    }
    expect(reconcileChartPaneSelection(selection, []).sub).toEqual([
      { kind: 'builtin', name: 'VOL' },
      { kind: 'builtin', name: 'KDJ' },
      { kind: 'builtin', name: 'MACD' },
    ])
  })

  it('builds a stable signature and a deduplicated id list for evaluation', () => {
    const selection: ChartPaneSelection = {
      main: { kind: 'formula', formulaId: 5 },
      sub: [{ kind: 'formula', formulaId: 5 }, { kind: 'none' }, { kind: 'builtin', name: 'VOL' }],
    }
    expect(selectionSignature(selection)).toBe('main:formula:5;sub:formula:5|none|builtin:VOL')
    expect(selectionSignature(defaultChartPaneSelection())).toBe('main:ma;sub:builtin:VOL|builtin:MACD|builtin:KDJ')
    expect(selectedFormulaIds(selection)).toEqual([5])
    expect(selectionUsesFormula(selection, 5)).toBe(true)
    expect(selectionUsesFormula(selection, 6)).toBe(false)
  })

  it('accepts only positive safe integer formula ids', () => {
    const sub = (formulaId: unknown): SubIndicatorSelection | null => parseChartPaneSelection(JSON.stringify({
      main: { kind: 'ma' },
      sub: [{ kind: 'formula', formulaId }, { kind: 'none' }, { kind: 'none' }],
    }))?.sub[0] ?? null
    expect(sub(3)).toEqual({ kind: 'formula', formulaId: 3 })
    expect(sub(0)).toBeNull()
    expect(sub(-1)).toBeNull()
    expect(sub(1.5)).toBeNull()
    expect(sub('3')).toBeNull()
  })
})

describe('confirmed library enable transitions', () => {
  it('places new formulas once, keeps front built-ins, and restores a disabled slot without duplicates', () => {
    reconcileChartPaneFormulas([])
    chartPaneSelection.value = defaultChartPaneSelection()
    const main = { id: 21, placement: 'main', enabled: true } as const
    const sub = { id: 22, placement: 'sub', enabled: true } as const
    reconcileChartPaneFormulas([main, sub])
    expect(chartPaneSelection.value).toEqual({ main: { kind: 'formula', formulaId: 21 }, sub: [
      { kind: 'builtin', name: 'VOL' }, { kind: 'builtin', name: 'MACD' }, { kind: 'formula', formulaId: 22 },
    ] })
    selectSubIndicator(2, { kind: 'builtin', name: 'KDJ' })
    reconcileChartPaneFormulas([main, sub])
    expect(selectedFormulaIds(chartPaneSelection.value)).toEqual([21])
    reconcileChartPaneFormulas([main, { ...sub, enabled: false }])
    selectSubIndicator(0, { kind: 'none' })
    reconcileChartPaneFormulas([main, sub])
    expect(chartPaneSelection.value.sub[0]).toEqual({ kind: 'formula', formulaId: 22 })
    reconcileChartPaneFormulas([{ ...main, enabled: false }, { ...sub, enabled: false }])
    expect(chartPaneSelection.value).toEqual(defaultChartPaneSelection())
  })

  it('does not evict selected formulas at capacity; changing placement releases the old slot', () => {
    reconcileChartPaneFormulas([])
    chartPaneSelection.value = defaultChartPaneSelection()
    const rows = [12, 11, 13, 14].map(id => ({ id, placement: 'sub' as const, enabled: true }))
    reconcileChartPaneFormulas(rows)
    expect(selectedFormulaIds(chartPaneSelection.value)).toEqual([13, 12, 11])
    reconcileChartPaneFormulas(rows.map(f => f.id === 12 ? { ...f, placement: 'main' } : f))
    expect(selectedFormulaIds(chartPaneSelection.value)).toEqual([12, 13, 11])
    expect(chartPaneSelection.value.sub[1]).toEqual({ kind: 'builtin', name: 'MACD' })
  })
})
