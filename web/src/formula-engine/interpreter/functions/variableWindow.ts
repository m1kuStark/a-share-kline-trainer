/** Explicit per-bar windows. Existing saved REF/COUNT/... calls keep their dialect.
 * A node represents a disjoint interval: query only [i - n + 1, i], even when
 * more bars are loaded. O(n log n) worst case for arbitrarily moving boundaries. */
export function variableWindow(
  kind: 'DYNREF' | 'DYNCOUNT' | 'DYNSUM' | 'DYNHHV' | 'DYNLLV',
  values: readonly number[], periods: readonly number[], length: number,
): number[] {
  // Legacy COUNT can pad its warm-up past the disclosed history. The market
  // axis, not either operand, determines the output length even for nested calls.
  if (kind === 'DYNREF') {
    return Array.from({ length }, (_, i) => {
      const n = periods[i]
      return Number.isSafeInteger(n) && n >= 0 && n <= i ? values[i - n] ?? NaN : NaN
    })
  }
  // Keep node boundaries stable as a prefix grows (including floating-point sums).
  let size = 1
  while (size < length) size *= 2
  const extrema = kind === 'DYNHHV' || kind === 'DYNLLV'
  const combine = kind === 'DYNHHV' ? Math.max : kind === 'DYNLLV' ? Math.min : (a: number, b: number) => a + b
  const tree = new Float64Array(size * 2)
  for (let i = 0; i < length; i++) {
    const v = values[i]
    // COUNT ignores missing observations. Missing prices propagate in the other windows.
    tree[size + i] = kind === 'DYNCOUNT' ? Number(Number.isFinite(v) && v !== 0) : v
  }
  for (let i = size - 1; i > 0; --i) tree[i] = combine(tree[i * 2], tree[i * 2 + 1])
  return Array.from({ length }, (_, i) => {
    const n = periods[i]
    if (!Number.isSafeInteger(n) || n <= 0 || n > i + 1) return NaN
    let left = size + i + 1 - n, right = size + i + 1
    let result = extrema ? values[i] : 0
    while (left < right) {
      if (left % 2) result = combine(result, tree[left++])
      if (right % 2) result = combine(result, tree[--right])
      left = Math.floor(left / 2)
      right = Math.floor(right / 2)
    }
    return result
  })
}
