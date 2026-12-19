import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { fitSubcharts } from '../../web/src/chartVisibility'

it('fills the plot with the original subpane proportions without changing saved sizes', () => {
  const panes = [{ id: 'VOL', height: 120, minHeight: 90 }, { id: 'formula', height: 180, minHeight: 90 }]
  expect(fitSubcharts(600, panes).map(p => p.height)).toEqual([240, 360])
  expect(fitSubcharts(100, panes).map(p => p.height)).toEqual([50, 50])
  expect(fitSubcharts(487, panes.slice(1))).toEqual([{ id: 'formula', height: 487, minHeight: 90 }])
  expect(panes.map(p => p.height)).toEqual([120, 180])
  expect(fitSubcharts(600, [])).toEqual([])
})

it('reserves space for the restored candle without overwriting tall subpane preferences', () => {
  const panes = [
    { id: 'VOL', height: 408, minHeight: 90 },
    { id: 'MACD', height: 108, minHeight: 90 },
    { id: 'KDJ', height: 108, minHeight: 90 },
  ]
  const compact = fitSubcharts(470, panes, 100)
  expect(compact.reduce((sum, pane) => sum + pane.height, 0)).toBeCloseTo(370)
  expect(compact.every(pane => pane.height >= 90)).toBe(true)
  expect(fitSubcharts(185, panes, 100).map(p => p.height)).toEqual([45, 45, 45])
  expect(fitSubcharts(850, panes, 100).map(p => p.height)).toEqual([408, 108, 108])
  expect(panes.map(p => p.height)).toEqual([408, 108, 108])
})

it('pins native zero-height minimization and flexible subpane layout', () => {
  const lib = readFileSync(new URL('../../node_modules/klinecharts/dist/index.esm.js', import.meta.url), 'utf8')
  expect(lib).toContain("pane.getId() === PaneIdConstants.CANDLE && pane.getOptions().state === 'normal'")
  expect(lib).toContain("contentPanes.find(function (pane) { return pane.getOptions().state === 'normal'; })")
  expect(lib).toMatch(/var paneHeight = options.minHeight;\s*if \(options.state === 'normal'\)/)
  const chart = readFileSync(new URL('../../web/src/components/KlineChart.vue', import.meta.url), 'utf8')
  expect(/state: 'minimize', minHeight: 0/.test(chart), 'minimize the real candle pane, not its CSS wrapper').toBe(true)
})
