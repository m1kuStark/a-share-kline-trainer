/** Only ranges already visible to the trainee. No dates, raw securities or future bars. */
interface Range { low: number; high: number }
interface Gap extends Range { start: number }

/** Active gaps on either side of the price form two stacks. Each gap is pushed
 * and removed at most once. A later high/low reaching the far edge closes it. */
export function remainingPriceGaps(bars: readonly Range[], opening?: number): Gap[] {
  const below: Gap[] = [], above: Gap[] = []
  let prev: Range | undefined
  function see(bar: Range, start: number) {
    while (below.length && bar.low <= below[below.length - 1].low) below.pop()
    const support = below.at(-1)
    if (support) support.high = Math.min(support.high, bar.low)
    while (above.length && bar.high >= above[above.length - 1].high) above.pop()
    const resistance = above.at(-1)
    if (resistance) resistance.low = Math.max(resistance.low, bar.high)
    if (prev) {
      if (bar.low > prev.high) below.push({ start, low: prev.high, high: bar.low })
      if (bar.high < prev.low) above.push({ start, low: bar.high, high: prev.low })
    }
    prev = bar
  }
  bars.forEach(see)
  if (opening !== undefined && Number.isFinite(opening)) see({ low: opening, high: opening }, bars.length)
  return below.concat(above)
}

/** Index and value transforms belong to the native pane. Never add axis figures or editable drawings. */
export function paintPriceGaps(ctx: CanvasRenderingContext2D, gaps: readonly Gap[], x: (i: number) => number,
  y: (price: number) => number, count: number, space: number, width: number): void {
  if (!gaps.length || count < 1) return
  const right = Math.min(width, x(count - 1) + space / 2)
  ctx.save()
  try {
    ctx.fillStyle = 'rgba(145, 145, 145, 0.30)'
    for (const gap of gaps) {
      const left = Math.max(0, x(gap.start) - space / 2)
      if (left >= right) continue
      const a = y(gap.low), b = y(gap.high)
      ctx.fillRect(left, Math.min(a, b), right - left, Math.max(1, Math.abs(a - b)))
    }
  } finally { ctx.restore() }
}
