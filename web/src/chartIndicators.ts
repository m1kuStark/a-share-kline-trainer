import { ref, watch } from 'vue'
import type { FormulaView } from './api'
import { appKdjSubchart, appMacdSubchart, appVolSubchart } from './appSettings'

/**
 * 图表视图指标选择（M9-IDE-02）。
 *
 * 主图只有一个"当前指标"：内置均线 MA、仅 K 线，或一条主图公式。
 * 副图有三个固定槽位：每个槽位可放内置 VOL/MACD/KDJ、一条副图公式，或留空。
 * 槽位顺序就是窗格从上到下的顺序；主图与副图共用 klinecharts 的时间轴，
 * 各自保留独立纵轴。选择只影响当前本机图表，不写公式库、不改训练。
 */
export type BuiltinSubIndicator = 'VOL' | 'MACD' | 'KDJ'
export type MainIndicatorSelection =
  | { kind: 'ma' }
  | { kind: 'bare' }
  | { kind: 'formula'; formulaId: number }
export type SubIndicatorSelection =
  | { kind: 'builtin'; name: BuiltinSubIndicator }
  | { kind: 'formula'; formulaId: number }
  | { kind: 'none' }
export type SubSlotSelection = [SubIndicatorSelection, SubIndicatorSelection, SubIndicatorSelection]
export interface ChartPaneSelection {
  main: MainIndicatorSelection
  sub: SubSlotSelection
}

export const CHART_PANE_STORAGE_KEY = 'trainer_chart_panes_v1'
export const SUB_SLOT_COUNT = 3
export const BUILTIN_SUB_INDICATORS: readonly BuiltinSubIndicator[] = ['VOL', 'MACD', 'KDJ']
export const DEFAULT_MA_PARAMS = [25, 60, 144] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function positiveId(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

export function isBuiltinSubIndicator(value: unknown): value is BuiltinSubIndicator {
  return value === 'VOL' || value === 'MACD' || value === 'KDJ'
}

export function parseMainIndicator(value: unknown): MainIndicatorSelection | null {
  if (!isRecord(value)) return null
  if (value.kind === 'ma' || value.kind === 'bare') return { kind: value.kind }
  if (value.kind === 'formula') {
    const id = positiveId(value.formulaId)
    return id === null ? null : { kind: 'formula', formulaId: id }
  }
  return null
}

export function parseSubIndicator(value: unknown): SubIndicatorSelection | null {
  if (!isRecord(value)) return null
  if (value.kind === 'none') return { kind: 'none' }
  if (value.kind === 'builtin') return isBuiltinSubIndicator(value.name) ? { kind: 'builtin', name: value.name } : null
  if (value.kind === 'formula') {
    const id = positiveId(value.formulaId)
    return id === null ? null : { kind: 'formula', formulaId: id }
  }
  return null
}

function sameSub(a: SubIndicatorSelection, b: SubIndicatorSelection): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'builtin' && b.kind === 'builtin') return a.name === b.name
  if (a.kind === 'formula' && b.kind === 'formula') return a.formulaId === b.formulaId
  return a.kind === 'none' && b.kind === 'none'
}

/** 内置指标与公式在三个槽位里都只能出现一次；重复项保留首次出现的位置。 */
export function normalizeSubSlots(slots: readonly SubIndicatorSelection[]): SubSlotSelection {
  const result: SubIndicatorSelection[] = []
  for (let i = 0; i < SUB_SLOT_COUNT; i++) {
    const candidate = slots[i] ?? { kind: 'none' }
    const duplicate = result.some(existing => existing.kind !== 'none' && sameSub(existing, candidate))
    result.push(candidate.kind !== 'none' && duplicate ? { kind: 'none' } : candidate)
  }
  return result as SubSlotSelection
}

export interface SubchartDefaults {
  vol: boolean
  macd: boolean
  kdj: boolean
}

function factorySubSlots(defaults: SubchartDefaults): SubSlotSelection {
  const slots: SubIndicatorSelection[] = []
  if (defaults.vol) slots.push({ kind: 'builtin', name: 'VOL' })
  if (defaults.macd) slots.push({ kind: 'builtin', name: 'MACD' })
  if (defaults.kdj) slots.push({ kind: 'builtin', name: 'KDJ' })
  while (slots.length < SUB_SLOT_COUNT) slots.push({ kind: 'none' })
  return normalizeSubSlots(slots)
}

/**
 * 没有已保存选择时，沿用旧副图开关作为默认布局：默认 MA + 成交量/MACD/KDJ。
 * 旧开关此后只作为首次默认值，不再参与训练页的实时装配。
 */
export function defaultChartPaneSelection(defaults: SubchartDefaults = { vol: true, macd: true, kdj: true }): ChartPaneSelection {
  return { main: { kind: 'ma' }, sub: factorySubSlots(defaults) }
}

export function parseChartPaneSelection(raw: string | null): ChartPaneSelection | null {
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.sub) || parsed.sub.length !== SUB_SLOT_COUNT) return null
  const main = parseMainIndicator(parsed.main)
  const sub = parsed.sub.map(parseSubIndicator)
  if (!main || sub.some(item => item === null)) return null
  return { main, sub: normalizeSubSlots(sub as SubIndicatorSelection[]) }
}

export function readChartPaneSelection(storage: Pick<Storage, 'getItem'>, defaults?: SubchartDefaults): ChartPaneSelection {
  return parseChartPaneSelection(storage.getItem(CHART_PANE_STORAGE_KEY)) ?? defaultChartPaneSelection(defaults)
}

export function writeChartPaneSelection(storage: Pick<Storage, 'setItem'>, selection: ChartPaneSelection): void {
  storage.setItem(CHART_PANE_STORAGE_KEY, JSON.stringify(selection))
}

export function selectionSignature(selection: ChartPaneSelection): string {
  const sub = selection.sub.map(item => {
    if (item.kind === 'none') return 'none'
    if (item.kind === 'builtin') return 'builtin:' + item.name
    return 'formula:' + item.formulaId
  }).join('|')
  const main = selection.main.kind === 'formula' ? 'formula:' + selection.main.formulaId : selection.main.kind
  return 'main:' + main + ';sub:' + sub
}

export function selectedFormulaIds(selection: ChartPaneSelection): number[] {
  const ids = selection.sub.flatMap(item => item.kind === 'formula' ? [item.formulaId] : [])
  if (selection.main.kind === 'formula') ids.unshift(selection.main.formulaId)
  return [...new Set(ids)]
}

export function selectionUsesFormula(selection: ChartPaneSelection, formulaId: number): boolean {
  return selection.main.kind === 'formula' && selection.main.formulaId === formulaId
    || selection.sub.some(item => item.kind === 'formula' && item.formulaId === formulaId)
}

/** 槽位优先回到同序号的内置指标；它已被其他槽位占用时取第一个空闲的内置指标，都占满才留空。 */
function slotFallback(index: number, used: Set<BuiltinSubIndicator>): SubIndicatorSelection {
  const preferred = BUILTIN_SUB_INDICATORS[index]
  const name = preferred && !used.has(preferred) ? preferred : BUILTIN_SUB_INDICATORS.find(item => !used.has(item))
  if (!name) return { kind: 'none' }
  used.add(name)
  return { kind: 'builtin', name }
}

/**
 * 公式库变化后校正选择：被删除或改了显示位置的公式退回内置指标（不与其他槽位重复）；
 * 公式只是停用（enabled=false）时仍保留，用户可以在切换列表里手动查看。
 */
export function reconcileChartPaneSelection(
  selection: ChartPaneSelection,
  formulas: ReadonlyArray<Pick<FormulaView, 'id' | 'placement'>>,
): ChartPaneSelection {
  const byId = new Map(formulas.map(formula => [formula.id, formula]))
  let main = selection.main
  if (main.kind === 'formula') {
    const formula = byId.get(main.formulaId)
    if (!formula || formula.placement !== 'main') main = { kind: 'ma' }
  }
  const stale = (item: SubIndicatorSelection) => item.kind === 'formula' && byId.get(item.formulaId)?.placement !== 'sub'
  const current = normalizeSubSlots(selection.sub)
  const used = new Set(current.flatMap(item => item.kind === 'builtin' ? [item.name] : []))
  const sub = current.map((item, index) => stale(item) ? slotFallback(index, used) : item)
  return { main, sub: normalizeSubSlots(sub) }
}

/** 选择某个副图项时，若同一内置指标/公式已在别的槽位，两个槽位就地交换。 */
export function applySubSelection(
  selection: ChartPaneSelection,
  slot: number,
  next: SubIndicatorSelection,
): ChartPaneSelection {
  if (slot < 0 || slot >= SUB_SLOT_COUNT) return selection
  const sub = normalizeSubSlots(selection.sub).slice() as SubSlotSelection
  const previous = sub[slot]
  if (sameSub(previous, next)) return selection
  if (next.kind !== 'none') {
    const conflict = sub.findIndex((item, index) => index !== slot && sameSub(item, next))
    if (conflict >= 0) sub[conflict] = previous
  }
  sub[slot] = next
  return { main: selection.main, sub: normalizeSubSlots(sub) }
}

function browserStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

const storage = browserStorage()
export const chartPaneSelection = ref<ChartPaneSelection>(storage
  ? readChartPaneSelection(storage, { vol: appVolSubchart.value, macd: appMacdSubchart.value, kdj: appKdjSubchart.value })
  : defaultChartPaneSelection())

if (storage) {
  watch(chartPaneSelection, value => {
    try {
      writeChartPaneSelection(storage, value)
    } catch {
      // 隐私模式或配额满：本次仍可切换，只是不跨刷新记忆。
    }
  }, { deep: true })
}

export function selectMainIndicator(next: MainIndicatorSelection): void {
  chartPaneSelection.value = { ...chartPaneSelection.value, main: next }
}

export function selectSubIndicator(slot: number, next: SubIndicatorSelection): void {
  chartPaneSelection.value = applySubSelection(chartPaneSelection.value, slot, next)
}

export function reconcileChartPaneFormulas(formulas: ReadonlyArray<Pick<FormulaView, 'id' | 'placement'>>): void {
  const next = reconcileChartPaneSelection(chartPaneSelection.value, formulas)
  if (selectionSignature(next) !== selectionSignature(chartPaneSelection.value)) chartPaneSelection.value = next
}
