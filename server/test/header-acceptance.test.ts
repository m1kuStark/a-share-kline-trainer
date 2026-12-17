import { expect, it } from 'vitest'
import type { AxisRange } from 'klinecharts'
import { formulaHeaderBottom, formulaReadoutHeight, formulaSubRange } from '../../web/src/formulaHeader'

it('副图预留只在高度与输出数同时达标时增加，最高点标注不压读数', () => {
  const input = { from: -5, to: 5, range: 10 } as AxisRange
  for (const [height, outputs, lines] of [
    [107, 5, 1], [107, 6, 1], [108, 5, 1], [108, 6, 2],
    [149, 5, 1], [149, 6, 2], [150, 5, 2], [150, 6, 2],
  ] as const) {
    const reserved = lines === 1 ? 30 : 44
    expect(formulaReadoutHeight(height, outputs)).toBe(18 * lines)
    expect(formulaHeaderBottom(height, outputs)).toBe(reserved)
    const axis = formulaSubRange(input, height, outputs)
    const peakY = (axis.to - input.to) / axis.range * height
    expect(peakY - 12).toBeGreaterThanOrEqual(reserved)
    expect(input.range / axis.range * height).toBeGreaterThanOrEqual(42)
  }
})
