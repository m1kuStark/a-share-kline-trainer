// Read the historical client exports, not a live TDX directory. No market or database writes.
// node docs/verification/2026-12/M9-FIGURES-01/compare-archived-tdx.cjs [--require-match]
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
require('tsx/cjs')
const root = resolve(__dirname, '../../../..')
const { FormulaEngine } = require(join(root, 'web/src/formula-engine/FormulaEngine.ts'))
const { toMarketData } = require(join(root, 'web/src/formulaIndicators.ts'))
const base = join(root, 'docs/verification/tdx-export')
const source = 'K:"KDJ.K"(9,3,3); D:"KDJ.D"(9,3,3); J:"KDJ.J"(9,3,3); V:VOL;'
const tolerance = 0.00500001 // exported KDJ numbers are printed to 2 decimals
const round = n => Number(n.toFixed(7))
const parseNumber = cell => { assert(cell && /^-?\d+(\.\d+)?$/.test(cell), `Missing or non-numeric field: ${cell}`); return Number(cell) }
function load(name, dateHeader) {
  const bytes = readFileSync(join(base, name))
  const lines = new TextDecoder('gb18030', { fatal: true }).decode(bytes).split(/\r?\n/)
  const header = lines.find(line => line.trimStart().startsWith(dateHeader) && line.includes('开盘')).split('\t').map(s => s.trim())
  const rows = lines.filter(line => /^\s*\d{4}\/\d{2}\/\d{2}\t/.test(line)).map(line => line.split('\t').map(s => s.trim()))
  assert(rows.length > 0 && rows.every((row, i) => i === 0 || row[0] > rows[i - 1][0]), 'empty or unsorted export')
  return { name, rows, header, sha256: createHash('sha256').update(bytes).digest('hex'), first: rows[0][0], last: rows.at(-1)[0] }
}
function indices(table, label) { return table.header.flatMap((v, i) => v === label ? [i] : []) }
function column(table, label) { const hits = indices(table, label); assert.equal(hits.length, 1, `Expected one ${label} column`); return hits[0] }
function key(day, period) {
  if (period === '1M') return day.slice(0, 7)
  const d = new Date(day.replaceAll('/', '-') + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10)
}
const day = load('tdx_qfq_600519.txt', '日期')
function compare(name, period) {
  const table = load(name, '时间')
  const priceCols = ['开盘', '最高', '最低', '收盘'].map(v => column(table, v))
  const kdjCols = ['KDJ.K', 'KDJ.D', 'KDJ.J'].map(v => column(table, v))
  const printedVolume = column(table, '成交量'), paneVolumes = indices(table, '私列C'); assert(paneVolumes.length)
  const volCol = column(day, '成交量'), amountCol = column(day, '成交额'), groups = new Map()
  for (const row of day.rows) {
    const k = key(row[0], period), group = groups.get(k) ?? { volume: 0, amount: 0 }
    group.volume += parseNumber(row[volCol]); group.amount += parseNumber(row[amountCol]); group.last = row[0]; groups.set(k, group)
  }
  const bars = table.rows.map(row => {
    const group = groups.get(key(row[0], period)); assert.equal(group?.last, row[0], 'last disclosed daily row does not match the exported period')
    const [open, high, low, close] = priceCols.map(i => parseNumber(row[i]))
    return { date: row[0].replaceAll('/', '-'), open, high, low, close, volume: group.volume, amount: group.amount }
  })
  const result = new FormulaEngine().evaluate(source, toMarketData(bars), { seriesTimeframe: period })
  assert.deepEqual(result.outputs.map(o => o.name), ['K', 'D', 'J', 'V'])
  let same = 0, warmSame = 0, warmWithin005 = 0, unitMatches = 0, unitWithinOne = 0, maxLotDifference = 0, rawMatches = 0, allPanesAgree = 0, max = 0, firstMismatch = null
  table.rows.forEach((row, i) => {
    const actual = result.outputs.slice(0, 3).map(o => o.data[i]), client = kdjCols.map(c => parseNumber(row[c]))
    const diff = Math.max(...actual.map((x, j) => Math.abs(x - client[j]))); assert(Number.isFinite(diff), 'unexpected KDJ hole')
    if (diff <= tolerance) same++
    if (i >= 100 && diff <= tolerance) warmSame++
    if (i >= 100 && diff <= 0.05) warmWithin005++
    if (diff > tolerance && firstMismatch === null) firstMismatch = { date: bars[i].date, candidate: actual.map(round), client }
    max = Math.max(max, diff)
    const pane = parseNumber(row[paneVolumes[0]]), units = result.outputs[3].data[i]
    if (Math.abs(units - pane) <= 0.5) rawMatches++
    const lotDelta = Math.abs(units / 100 - pane)
    if (lotDelta <= 0.5) unitMatches++
    if (lotDelta <= 1.00000001) unitWithinOne++
    maxLotDifference = Math.max(maxLotDifference, lotDelta)
    if (parseNumber(row[printedVolume]) === pane && paneVolumes.every(c => row[c] !== '' && Number(row[c]) === pane)) allPanesAgree++
  })
  const last = table.rows.at(-1)
  return { file: name, sha256: table.sha256, period, rows: bars.length, first: table.first, last: table.last,
    kdj: { withinPrintPrecision: same, warmupExcluded: 100, remaining: bars.length - 100, warmWithinPrintPrecision: warmSame,
      warmWithin0p05: warmWithin005, maxAbsoluteDelta: round(max), firstMismatch },
    volume: { paneColumnOccurrences: paneVolumes.length, allInstancesEqualPrintedVolume: allPanesAgree,
      rawSharesWithinHalfLot: rawMatches, sharesDividedBy100WithinHalfLot: unitMatches, sharesDividedBy100WithinOneLot: unitWithinOne, maximumLotDeltaAfterDivision: round(maxLotDifference),
      example: { date: bars.at(-1).date, candidateVol: result.outputs[3].data.at(-1), clientVolumeFirstPane: parseNumber(last[paneVolumes[0]]) } } }
}
const comparisons = [compare('tdx_weekly_600519.xls', '1W'), compare('tdx_monthly_600519.xls', '1M')]
console.log(JSON.stringify({ basis: 'historical 600519 client exports; printed OHLC, input VOL summed from the matching daily export; client build, underlying formula versions and KDJ parameters not recorded',
  day: { file: day.name, sha256: day.sha256, rows: day.rows.length, first: day.first, last: day.last }, candidateSource: source, tolerance, comparisons }, null, 2))
if (process.argv.includes('--require-match') && comparisons.some(c => c.kdj.withinPrintPrecision !== c.rows || c.volume.rawSharesWithinHalfLot !== c.rows)) process.exitCode = 2
