import { it, expect } from 'vitest'
import { initialSubchartHeight } from '../../web/src/chartNavigation'
it('allocates only the initial pane budget, keeping a single pane and protecting short windows', () => {
  expect(initialSubchartHeight(800, 3)).toBe(108)
  expect(initialSubchartHeight(580, 3)).toBe(106)
  expect(initialSubchartHeight(800, 1)).toBe(100)
  expect(460 - 32 - 3 * initialSubchartHeight(460, 3)).toBeGreaterThanOrEqual(230)
  expect(initialSubchartHeight(0, 3)).toBe(100)
})
