import { shallowReadonly, shallowRef } from 'vue'
import type { FormulaView } from './api'

// One page-local snapshot, shared by the editor and the live chart. Only API
// reads and confirmed writes publish to it, even if the editor has unmounted.
const snapshot = shallowRef<readonly FormulaView[]>([])
export const formulaLibrary = shallowReadonly(snapshot)

let publishedKey = '[]'

function nameKey(formula: FormulaView): string {
  return formula.name.replace(/[A-Z]/g, letter => letter.toLowerCase())
}

export function publishFormulaLibrary(formulas: readonly FormulaView[]): void {
  const next = [...formulas].sort((left, right) => {
    if (left.builtin !== right.builtin) return left.builtin ? -1 : 1
    const a = nameKey(left), b = nameKey(right)
    return a < b ? -1 : a > b ? 1 : left.id - right.id
  })
  // List reads and confirmed writes use the same view. An unchanged result
  // must not publish a new chart config and reset an adjusted formula pane.
  const key = JSON.stringify(next)
  if (key === publishedKey) return
  publishedKey = key
  snapshot.value = next
}
