import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import ts from 'typescript'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { toMarketData } from '../../web/src/formulaIndicators'
import { printedDifference } from '../../web/src/nativeExportComparison'

// M6-01 KDJ 副图（通达信口径）。
// 独立 oracle 原则：期望值全部为内嵌常量——12 根夹具与期望 K/D/J 表由架构师预计算
// （矩阵 kdj-subchart KDJ-CALC-TDX 的 oracle 字段，六位小数），本文件禁止调用被测实现生成期望。
// 取数方式沿用 helpers/chart-zoom.ts 的"读取 web 源码＋ts.transpile 提取执行"模式：
// 测的是 web/src/indicators.ts / web/src/appSettings.ts 的真实导出，不在测试里复制实现。
// M9-NATIVE-PARITY-01：显式月轴 9/3/3 的原生口径（KDJ-MONTH-NATIVE-FLAT-LEAD / KDJ-MONTH-NATIVE-PRECISION）
// 以终端原表的打印值与 IEEE-754 手算值为 oracle；副图路线经注册模板的 calc，公式路线经 FormulaEngine 的 "KDJ.K/D/J" 引用，
// 两条路线对同一输入必须给出同一个数（空白表示不同：副图为 null，公式为 NaN）。
// M9-NATIVE-PARITY-01（2026-12-04）：显式日轴 9/3/3 以首根 RSV 起算 K/D、双精度（KDJ-DAY-NATIVE-SEED），以 V7.71 001246 日表的打印值为 oracle；平价首柱、其他参数与周轴没有日级样本，保留原规则（首柱平价的日线整条序列仍从 50 平滑，不随后续有价差柱重启起算）。

// 夹具：12 根日线 OHLC（架构师提供，见 docs/verification/2026-10/M6-01/README.md）
const FIXTURE_OHLC: ReadonlyArray<readonly [open: number, high: number, low: number, close: number]> = [
  [10.0, 10.2, 9.8, 10.1],
  [10.1, 10.5, 10.0, 10.4],
  [10.4, 10.6, 10.2, 10.3],
  [10.3, 10.8, 10.2, 10.7],
  [10.7, 11.0, 10.5, 10.9],
  [10.9, 11.2, 10.7, 11.1],
  [11.1, 11.3, 10.8, 10.9],
  [10.9, 11.0, 10.4, 10.5],
  [10.5, 10.7, 10.1, 10.2],
  [10.2, 10.9, 10.1, 10.8],
  [10.8, 11.4, 10.7, 11.3],
  [11.3, 11.5, 11.0, 11.1],
]

// 架构师独立期望表（i0..i11，K/D/J 六位小数）；断言用 toBeCloseTo(…, 4)
const EXPECTED_KDJ: ReadonlyArray<readonly [k: number, d: number, j: number]> = [
  [58.333333, 52.777778, 69.444444],
  [67.460317, 57.671958, 87.037037],
  [65.806878, 60.383598, 76.653439],
  [73.871252, 64.879483, 91.854791],
  [79.803057, 69.854007, 99.701156],
  [84.154419, 74.620811, 103.221634],
  [80.547390, 76.596338, 88.449496],
  [69.253816, 74.148830, 59.463787],
  [55.058099, 67.785253, 29.603792],
  [57.218220, 64.262909, 43.128842],
  [68.914711, 65.813510, 75.117113],
  [69.752664, 67.126561, 75.004871],
]

type Bar = { open: number; high: number; low: number; close: number; chartTimeframe?: '1D' | '1W' | '1M' }
const fixtureBars: Bar[] = FIXTURE_OHLC.map(([open, high, low, close]) => ({ open, high, low, close }))

// 月轴 9/3/3 原生口径下，自首柱起的平价柱没有读数：副图路线给 null（图表库显示「--」、不画线）。
type KdjPoint = { k: number | null; d: number | null; j: number | null }
type KdjFn = (bars: Array<Partial<Bar>>, params: number[]) => KdjPoint[]

type RegisteredIndicator = {
  name: string
  shortName?: string
  calcParams?: number[]
  figures?: Array<{ key: string; title?: string; type?: string }>
  calc?: (dataList: Array<Partial<Bar>>, indicator: { calcParams: number[] }) => KdjPoint[]
}

/** 执行 web/src/indicators.ts 真实模块（CommonJS 转译＋桩 klinecharts），返回导出与注册的指标模板 */
async function loadIndicatorsModule(): Promise<{ exports: Record<string, unknown>; registered: RegisteredIndicator[] }> {
  const source = await readFile(new URL('../../web/src/indicators.ts', import.meta.url), 'utf8')
  const js = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS })
  const registered: RegisteredIndicator[] = []
  const exports_: Record<string, unknown> = {}
  const require_ = (name: string): unknown => {
    if (name !== 'klinecharts') throw new Error(`意外的依赖引用：${name}`)
    return { registerIndicator: (indicator: RegisteredIndicator) => { registered.push(indicator) } }
  }
  new Function('require', 'exports', 'module', js)(require_, exports_, { exports: exports_ })
  return { exports: exports_, registered }
}

type NativeBar = { date: string; open: number; high: number; low: number; close: number }

/** 同一组月柱走两条路线：副图经注册模板（带月轴标记），公式经 FormulaEngine 的同周期 "KDJ.K/D/J"(9,3,3) 引用。 */
async function nativeRoutes(bars: NativeBar[]) {
  const { registered } = await loadIndicatorsModule()
  const calc = registered.find(t => t.name === 'KDJ')!.calc!
  const pane = calc(bars.map(b => ({ ...b, chartTimeframe: '1M' })), { calcParams: [9, 3, 3] })
  const market = toMarketData(bars.map(b => ({ ...b, volume: 0, amount: 0 })), undefined, '1M', true)
  const outputs = new FormulaEngine().evaluate('K:"KDJ.K"(9,3,3); D:"KDJ.D"(9,3,3); J:"KDJ.J"(9,3,3);', market,
    { dialect: 'tdx-a-share-v1', seriesTimeframe: '1M' }).outputs
  expect(outputs.map(o => o.name)).toEqual(['K', 'D', 'J'])
  return { pane, formula: outputs.map(o => o.data) }
}

/** 同一组日柱走两条路线：副图经注册模板（带日轴标记），公式经 FormulaEngine 的同周期 "KDJ.K/D/J"(9,3,3) 引用。 */
async function dailyRoutes(bars: NativeBar[]) {
  const { registered } = await loadIndicatorsModule()
  const calc = registered.find(t => t.name === 'KDJ')!.calc!
  const pane = calc(bars.map(b => ({ ...b, chartTimeframe: '1D' })), { calcParams: [9, 3, 3] })
  const market = toMarketData(bars.map(b => ({ ...b, volume: 0, amount: 0 })))
  const outputs = new FormulaEngine().evaluate('K:"KDJ.K"(9,3,3); D:"KDJ.D"(9,3,3); J:"KDJ.J"(9,3,3);', market,
    { dialect: 'tdx-a-share-v1', seriesTimeframe: '1D' }).outputs
  expect(outputs.map(o => o.name)).toEqual(['K', 'D', 'J'])
  return { pane, formula: outputs.map(o => o.data) }
}

/** 原印两位小数：偏差不超过半个末位（0.005）视为相符。与对照器的数值判据相同，这里内联，不依赖对照器。 */
const withinPrint = (print: number, value: number | null): boolean => value !== null && Math.abs(value - print) <= 0.005 + 1e-9

/** 执行 web/src/appSettings.ts 的 KDJ 偏好读写片段（桩 localStorage），返回两个纯函数 */
async function loadKdjPreferenceFunctions(): Promise<{
  read: (storage: Pick<Storage, 'getItem'>) => boolean
  write: (storage: Pick<Storage, 'setItem'>, enabled: boolean) => void
}> {
  const source = await readFile(new URL('../../web/src/appSettings.ts', import.meta.url), 'utf8')
  const start = source.indexOf('const KDJ_SUBCHART_STORAGE_KEY')
  const end = source.indexOf('export const appKdjSubchart')
  if (start < 0 || end < 0 || end <= start) throw new Error('KDJ 偏好读写片段未在 appSettings.ts 中找到')
  const js = ts.transpile(source.slice(start, end), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS })
  const exports_: Record<string, unknown> = {}
  new Function('exports', js)(exports_)
  const read = exports_.readKdjSubchartPref as (storage: Pick<Storage, 'getItem'>) => boolean
  const write = exports_.writeKdjSubchartPref as (storage: Pick<Storage, 'setItem'>, enabled: boolean) => void
  if (typeof read !== 'function' || typeof write !== 'function') throw new Error('KDJ 偏好导出缺失（readKdjSubchartPref/writeKdjSubchartPref）')
  return { read, write }
}

/** 执行 web/src/appSettings.ts 的 VOL/MACD 偏好读写片段（M6-04，与 KDJ 同层同机制），返回四个纯函数 */
async function loadVolMacdPreferenceFunctions(): Promise<{
  readVol: (storage: Pick<Storage, 'getItem'>) => boolean
  writeVol: (storage: Pick<Storage, 'setItem'>, enabled: boolean) => void
  readMacd: (storage: Pick<Storage, 'getItem'>) => boolean
  writeMacd: (storage: Pick<Storage, 'setItem'>, enabled: boolean) => void
}> {
  const source = await readFile(new URL('../../web/src/appSettings.ts', import.meta.url), 'utf8')
  const start = source.indexOf('const VOL_SUBCHART_STORAGE_KEY')
  const end = source.indexOf('export const appVolSubchart')
  if (start < 0 || end < 0 || end <= start) throw new Error('VOL/MACD 偏好读写片段未在 appSettings.ts 中找到')
  const js = ts.transpile(source.slice(start, end), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS })
  const exports_: Record<string, unknown> = {}
  new Function('exports', js)(exports_)
  const readVol = exports_.readVolSubchartPref as (storage: Pick<Storage, 'getItem'>) => boolean
  const writeVol = exports_.writeVolSubchartPref as (storage: Pick<Storage, 'setItem'>, enabled: boolean) => void
  const readMacd = exports_.readMacdSubchartPref as (storage: Pick<Storage, 'getItem'>) => boolean
  const writeMacd = exports_.writeMacdSubchartPref as (storage: Pick<Storage, 'setItem'>, enabled: boolean) => void
  if (typeof readVol !== 'function' || typeof writeVol !== 'function' || typeof readMacd !== 'function' || typeof writeMacd !== 'function') {
    throw new Error('VOL/MACD 偏好导出缺失（readVolSubchartPref/writeVolSubchartPref/readMacdSubchartPref/writeMacdSubchartPref）')
  }
  return { readVol, writeVol, readMacd, writeMacd }
}

function memoryStorage(initial: Record<string, string> = {}): { storage: Storage; items: Record<string, string> } {
  const items: Record<string, string> = { ...initial }
  const storage = {
    getItem: (key: string) => (key in items ? items[key] : null),
    setItem: (key: string, value: string) => { items[key] = String(value) },
  } as unknown as Storage
  return { storage, items }
}

describe('M6-01 KDJ indicator (TDX semantics)', () => {
  it('computes KDJ against the architect oracle table (short windows through the 9-bar window)', async () => {
    const { exports } = await loadIndicatorsModule()
    const computeKdj = exports.computeKdj as KdjFn | undefined
    if (typeof computeKdj !== 'function') throw new Error('computeKdj 未在 indicators.ts 导出')
    const result = computeKdj(fixtureBars, [9, 3, 3])
    expect(result).toHaveLength(EXPECTED_KDJ.length)
    EXPECTED_KDJ.forEach(([k, d, j], index) => {
      expect(result[index].k, `K[${index}]`).toBeCloseTo(k, 4)
      expect(result[index].d, `D[${index}]`).toBeCloseTo(d, 4)
      expect(result[index].j, `J[${index}]`).toBeCloseTo(j, 4)
    })
  })

  it('maps flat bars (HHV=LLV) to RSV=100 and keeps the 50 seeds (hand-derived oracle)', async () => {
    // 独立手算（非实现反推）：两根全平 K 线（H=L=C=5.0）→ RSV=100
    // i0: K=(100+2×50)/3=200/3≈66.666667, D=(200/3+2×50)/3=500/9≈55.555556, J=3K−2D=800/9≈88.888889
    // i1: K=(100+2×200/3)/3=700/9≈77.777778, D=(700/9+2×500/9)/3=1700/27≈62.962963, J=2900/27≈107.407407
    const flat = [{ open: 5, high: 5, low: 5, close: 5 }, { open: 5, high: 5, low: 5, close: 5 }]
    const { exports } = await loadIndicatorsModule()
    const computeKdj = exports.computeKdj as KdjFn
    const result = computeKdj(flat, [9, 3, 3])
    expect(result[0].k).toBeCloseTo(200 / 3, 4)
    expect(result[0].d).toBeCloseTo(500 / 9, 4)
    expect(result[0].j).toBeCloseTo(800 / 9, 4)
    expect(result[1].k).toBeCloseTo(700 / 9, 4)
    expect(result[1].d).toBeCloseTo(1700 / 27, 4)
    expect(result[1].j).toBeCloseTo(2900 / 27, 4)
  })

  it('uses the first nonflat monthly RSV only for the native 9/3/3 pane', async () => {
    const { registered } = await loadIndicatorsModule()
    const calc = registered.find(t => t.name === 'KDJ')!.calc!
    const run = (bars: Partial<Bar>[], params = [9,3,3]) => calc(bars, {calcParams:params})
    const first = {high:14,low:10,close:13}, next = {high:14,low:10,close:10}
    const monthly = (b: Partial<Bar>) => ({...b,chartTimeframe:'1M' as const})
    const assertPoint = (p: KdjPoint, k: number, d: number, j: number) => {
      expect(p.k).toBeCloseTo(k,10); expect(p.d).toBeCloseTo(d,10); expect(p.j).toBeCloseTo(j,10)
    }
    const series = run([monthly(first),monthly(next)])  // two RSVs: 75, 0
    expect(series[0]).toEqual({k:75,d:75,j:75})
    // 月轴 9/3/3 按单精度分项平滑；这里的 D/J 是 IEEE-754 手算值（推导见 KDJ-NATIVE-PRECISION）。
    assertPoint(series[1],50,66.66666412353516,16.666671752929688)
    expect(run([monthly(next)])[0]).toEqual({k:0,d:0,j:0})
    for (const chartTimeframe of [undefined,'1W'] as const) {
      assertPoint(run([{...first,chartTimeframe}])[0],175/3,475/9,625/9)
    }
    // 日轴 9/3/3 以首根 RSV 起算 K/D（双精度，V7.71 001246 日表逐格实证，KDJ-DAY-NATIVE-SEED）。
    expect(run([{...first,chartTimeframe:'1D'}])[0]).toEqual({k:75,d:75,j:75})
    assertPoint(run([monthly(first)], [8,3,3])[0],175/3,475/9,625/9)
    assertPoint(run([monthly(first)], [9,3,4])[0],175/3,625/12,425/6)
    assertPoint(run([monthly(first)], [9,4,3])[0],56.25,625/12,775/12)
    // 平价首月：V7.71 605180 月表证明首月三线为空、首个有价差月以该月 RSV 起算（KDJ-NATIVE-FLAT-LEAD），
    // 取代原先「从 50 平滑、之后不重启」的本地回退。窗含平价首月：最高 9、最低 5、收盘 5 → RSV=0。
    const flatFirst = run([monthly({high:5,low:5,close:5}),monthly({high:9,low:5,close:5})])
    expect(flatFirst[0]).toEqual({k:null,d:null,j:null})
    expect(flatFirst[1]).toEqual({k:0,d:0,j:0})
  })

  it('KDJ-NATIVE-FLAT-LEAD leaves flat opening months blank and seeds the first month with a range (terminal prints 605180, both routes)', async () => {
    // 通达信 V7.71 不复权月线 KDJ(9,3,3) 原表（2026-12-03 采）前四个月的公开 OHLC 与原印两位小数。
    // 原表其余列与本测试无关，不进仓库；这里只有 OHLC 与 K/D/J 打印值。
    const native = [
      { date: '2021-04-30', open: 32.23, high: 32.23, low: 32.23, close: 32.23, print: [null, null, null] },
      { date: '2021-05-31', open: 35.45, high: 42.90, low: 32.38, close: 33.79, print: ['14.62', '14.62', '14.62'] },
      { date: '2021-06-30', open: 33.58, high: 39.54, low: 33.00, close: 37.00, print: ['24.65', '17.96', '38.02'] },
      { date: '2021-07-30', open: 37.00, high: 38.46, low: 29.01, close: 30.97, print: ['21.14', '19.02', '25.37'] },
    ]
    const { pane, formula } = await nativeRoutes(native.map(({ date, open, high, low, close }) => ({ date, open, high, low, close })))
    const lines = ['K', 'D', 'J'] as const
    native.forEach((bar, i) => {
      bar.print.forEach((print, j) => {
        const key = lines[j].toLowerCase() as 'k' | 'd' | 'j'
        const where = `${bar.date} ${lines[j]}`
        if (print === null) {
          expect(pane[i][key], `${where} 副图`).toBeNull()
          expect(formula[j][i], `${where} 公式`).toBeNaN()
        } else {
          expect(pane[i][key], `${where} 副图`).not.toBeNull()
          expect(printedDifference(print, pane[i][key] as number), `${where} 副图`).toBeNull()
          expect(printedDifference(print, formula[j][i]), `${where} 公式`).toBeNull()
        }
      })
    })
  })

  it('KDJ-NATIVE-PRECISION evaluates the monthly 9/3/3 route in single precision with split smoothing (IEEE-754 hand oracle, both routes)', async () => {
    // IEEE-754 单精度手算（与实现无关）。首月 RSV=100×(13−10)/(14−10)=75，首柱以 RSV 起算，K=D=75，J=75。
    // 次月 RSV=0：
    //   K=f32(f32(2×75/3)+f32(0/3))=f32(50+0)=50
    //   f32(50/3)=16.666666030883789（[16,32) 的步长 2^-19，50/3=16.666666…6 取近）
    //   D=f32(50+16.666666030883789)=f32(66.666666030883789)；[64,128) 的步长 2^-17，相邻两格是 66.66666412353516
    //     与 66.66667175292969，取近 → 66.66666412353516
    //   J=f32(150−f32(2×66.66666412353516))=f32(150−133.3333282470703)=16.666671752929688（恰为 2^-19 的整数倍，可精确表示）
    // 双精度会得到 66.66666666666667 与 16.666666666666668（第 6 位小数起不同），所以这一例能区分单/双精度。
    const bars = [
      { date: '2025-01-31', open: 13, high: 14, low: 10, close: 13 },
      { date: '2025-02-28', open: 12, high: 14, low: 10, close: 10 },
    ]
    const expected = [[75, 75, 75], [50, 66.66666412353516, 16.666671752929688]]
    const { pane, formula } = await nativeRoutes(bars)
    expected.forEach(([k, d, j], i) => {
      expect(pane[i]).toEqual({ k, d, j })
      expect(formula.map(line => line[i])).toEqual([k, d, j])
    })
    // 负对照：同一组柱在周轴、未标周期的行情上仍是双精度的既有口径（M6 种子 50）；日轴 9/3/3 以首根 RSV 起算（双精度，KDJ-DAY-NATIVE-SEED）。
    const { registered } = await loadIndicatorsModule()
    const calc = registered.find(t => t.name === 'KDJ')!.calc!
    for (const chartTimeframe of [undefined, '1W'] as const) {
      expect(calc(bars.map(b => ({ ...b, chartTimeframe })), { calcParams: [9, 3, 3] })[0]).toEqual({ k: 175 / 3, d: 475 / 9, j: 625 / 9 })
    }
    expect(calc(bars.map(b => ({ ...b, chartTimeframe: '1D' })), { calcParams: [9, 3, 3] })[0]).toEqual({ k: 75, d: 75, j: 75 })
    // 公式路线的日轴（FIG-KDJ-EXPORT 口径）：双精度，首柱非平价以 RSV 起算，次月 D=(50+2×75)/3=200/3。
    const daily = toMarketData(bars.map(b => ({ ...b, volume: 0, amount: 0 })))
    const dailyD = new FormulaEngine().evaluate('D:"KDJ.D"(9,3,3);', daily, { dialect: 'tdx-a-share-v1', seriesTimeframe: '1D' }).outputs[0].data
    expect(dailyD).toEqual([75, 200 / 3])
    // 负对照：同一组柱标成月轴、但参数不是 9/3/3（取 3/3/3），两条路线都仍是既有口径，不进入原生分支。
    //   副图（M6 种子 50）：K=(75+100)/3=175/3，D=(K+100)/3=475/9；次月 RSV=0：K=2·175/3/3=350/9，D=(K+2·475/9)/3=1300/27。
    //   公式（首柱以 RSV 起算）：次月 K=2·75/3=50，D=(50+2·75)/3=200/3；原生口径会是 66.66666412353516。
    const pane33 = calc(bars.map(b => ({ ...b, chartTimeframe: '1M' })), { calcParams: [3, 3, 3] })
    const pane33Expected = [[175 / 3, 475 / 9, 625 / 9], [350 / 9, 1300 / 27, 550 / 27]]
    pane33.forEach((point, i) => {
      const actual = [point.k, point.d, point.j]
      expect(actual.every(v => typeof v === 'number'), `副图 3/3/3 第 ${i} 柱不应为空`).toBe(true)
      actual.forEach((v, j) => expect(v).toBeCloseTo(pane33Expected[i][j], 12))
    })
    const monthly33 = toMarketData(bars.map(b => ({ ...b, volume: 0, amount: 0 })), undefined, '1M', true)
    const formula33 = new FormulaEngine().evaluate('K:"KDJ.K"(3,3,3); D:"KDJ.D"(3,3,3); J:"KDJ.J"(3,3,3);', monthly33,
      { dialect: 'tdx-a-share-v1', seriesTimeframe: '1M' }).outputs.map(o => o.data)
    const formula33Expected = [[75, 50], [75, 200 / 3], [75, 50 / 3]]
    formula33.forEach((line, i) => line.forEach((v, j) => expect(v).toBeCloseTo(formula33Expected[i][j], 12)))
  })

  it('KDJ-ARCHIVE-MONTH reproduces the archived 600519 month table on every row and rejects a displaced print', async () => {
    // 归档客户端导出（版本未知）已随仓库保存：docs/verification/tdx-export/tdx_{monthly,weekly}_600519.xls（GB18030 文本）。
    // 月表 301 行走显式月轴的原生口径（两条路线逐行同符，修前双精度错 7 格）；周表 420 行仍是公式路线的原口径。
    // 判据沿用原印两位小数的半个末位（printedDifference），不放宽。
    const { readFileSync } = await import('node:fs')
    const read = (name: string) => {
      const lines = new TextDecoder('gb18030', { fatal: true }).decode(readFileSync(new URL(`../../docs/verification/tdx-export/tdx_${name}_600519.xls`, import.meta.url))).split(/\r?\n/)
      const header = lines.find(line => line.trimStart().startsWith('时间'))!.split('\t').map(s => s.trim())
      const cell = (row: string[], column: string) => { const text = row[header.indexOf(column)]; if (!text || !Number.isFinite(Number(text))) throw new Error(`Missing ${column} on ${row[0]}`); return Number(text) }
      return lines.filter(line => /^\s*\d{4}\/\d{2}\/\d{2}\t/.test(line)).map(line => line.split('\t').map(s => s.trim()))
        .map(row => ({ date: row[0].replaceAll('/', '-'), open: cell(row, '开盘'), high: cell(row, '最高'), low: cell(row, '最低'), close: cell(row, '收盘'),
          print: ['KDJ.K', 'KDJ.D', 'KDJ.J'].map(column => row[header.indexOf(column)]) }))
    }
    const monthly = read('monthly'), weekly = read('weekly')
    expect(monthly).toHaveLength(301)
    expect(weekly).toHaveLength(420)
    const prices = (rows: typeof monthly) => rows.map(({ date, open, high, low, close }) => ({ date, open, high, low, close }))
    const against = (triples: ReadonlyArray<ReadonlyArray<number | null>>, rows: typeof monthly) => rows.forEach((row, i) => {
      // 原印两位小数，J 线可以为负。
      expect(row.print.every(print => /^-?\d+\.\d{2}$/.test(print)), `${row.date} 原印格式`).toBe(true)
      row.print.forEach((print, j) => expect(printedDifference(print, triples[j][i] as number), `${row.date} ${['K', 'D', 'J'][j]}`).toBeNull())
    })
    const { pane, formula } = await nativeRoutes(prices(monthly))
    against([pane.map(p => p.k), pane.map(p => p.d), pane.map(p => p.j)], monthly)
    against(formula, monthly)
    const weeklyMarket = toMarketData(prices(weekly).map(b => ({ ...b, volume: 0, amount: 0 })), undefined, '1W', true)
    const weeklyOut = new FormulaEngine().evaluate('K:"KDJ.K"(9,3,3); D:"KDJ.D"(9,3,3); J:"KDJ.J"(9,3,3);', weeklyMarket, { dialect: 'tdx-a-share-v1', seriesTimeframe: '1W' }).outputs.map(o => o.data)
    against(weeklyOut, weekly)
    // 单格负控（内存内，不是新的原印）：把一个原本相符的原印挪动 0.02，必须判为数值超界。
    const at = 150, moved = ((Math.round(Number(monthly[at].print[0]) * 100) + 2) / 100).toFixed(2)
    expect(printedDifference(monthly[at].print[0], formula[0][at])).toBeNull()
    expect(printedDifference(moved, formula[0][at])).toBe('numeric')
  })

  it('KDJ-DAY-NATIVE-SEED seeds the daily 9/3/3 sub-chart from the first bar RSV (hand oracle, untagged and weekly keep the 50 seeds)', async () => {
    // 手算（与实现无关），夹具前三根标成日轴：
    //   i0 最高 10.2、最低 9.8、收 10.1 → RSV=75，K=D=J=75。
    //   i1 窗内最高 10.5、最低 9.8、收 10.4 → RSV=600/7；K=(600/7+2×75)/3=550/7，D=(550/7+2×75)/3=1600/21，J=3K−2D=1750/21。
    //   i2 最高 10.6、最低 9.8、收 10.3 → RSV=62.5；K=(62.5+2×550/7)/3=1537.5/21，D=(1537.5/21+2×1600/21)/3=4737.5/63，J=4362.5/63。
    const { registered } = await loadIndicatorsModule()
    const calc = registered.find(t => t.name === 'KDJ')!.calc!
    const run = (bars: Partial<Bar>[], params = [9, 3, 3]) => calc(bars, { calcParams: params })
    const daily = (b: Partial<Bar>) => ({ ...b, chartTimeframe: '1D' as const })
    const head = run(fixtureBars.map(daily))
    const hand = [[75, 75, 75], [550 / 7, 1600 / 21, 1750 / 21], [1537.5 / 21, 4737.5 / 63, 4362.5 / 63]]
    hand.forEach(([k, d, j], i) => {
      expect(head[i].k, `K[${i}]`).toBeCloseTo(k, 9)
      expect(head[i].d, `D[${i}]`).toBeCloseTo(d, 9)
      expect(head[i].j, `J[${i}]`).toBeCloseTo(j, 9)
    })
    // 未标周期与周轴不变：K=(75+100)/3=175/3，D=(K+100)/3=475/9，J=625/9（M6 种子 50）。
    const first = { high: 14, low: 10, close: 13 }
    for (const chartTimeframe of [undefined, '1W'] as const) {
      expect(run([{ ...first, chartTimeframe }])[0]).toEqual({ k: 175 / 3, d: 475 / 9, j: 625 / 9 })
    }
    // 日轴但参数不是 9/3/3：不进入原生分支（与月轴的参数负对照同一组期望）。
    expect(run([daily(first)], [8, 3, 3])[0]).toEqual({ k: 175 / 3, d: 475 / 9, j: 625 / 9 })
    expect(run([daily(first)], [9, 3, 4])[0]).toEqual({ k: 175 / 3, d: 625 / 12, j: 425 / 6 })
    expect(run([daily(first)], [9, 4, 3])[0]).toEqual({ k: 56.25, d: 625 / 12, j: 775 / 12 })
    // 日轴平价首柱没有客户端样本，保留本地回退（RSV=100，由 50 平滑）：两根全平 → 200/3、500/9、800/9；700/9、1700/27、2900/27。
    const flat = (close: number) => daily({ high: 5, low: 5, close })
    const flatLead = run([flat(5), flat(5)])
    expect(flatLead[0].k).toBeCloseTo(200 / 3, 10); expect(flatLead[0].d).toBeCloseTo(500 / 9, 10); expect(flatLead[0].j).toBeCloseTo(800 / 9, 10)
    expect(flatLead[1].k).toBeCloseTo(700 / 9, 10); expect(flatLead[1].d).toBeCloseTo(1700 / 27, 10); expect(flatLead[1].j).toBeCloseTo(2900 / 27, 10)
    // 平价首柱之后的第一根有价差柱也不重启起算：窗内最高 9、最低 5、收 5 → RSV=0，K=400/9，D=1400/27，J=800/27。
    const afterFlat = run([flat(5), daily({ high: 9, low: 5, close: 5 })])
    expect(afterFlat[1].k).toBeCloseTo(400 / 9, 10); expect(afterFlat[1].d).toBeCloseTo(1400 / 27, 10); expect(afterFlat[1].j).toBeCloseTo(800 / 27, 10)
  })

  it('KDJ-DAY-NATIVE-SEED reproduces the V7.71 001246 daily table on every row (both routes) and rejects a displaced print', async () => {
    // 通达信 V7.71 不复权日线 KDJ(9,3,3) 原表（2026-12-03 收盘后采）42 根的公开 OHLC 与原印两位小数。
    // 原表其余列与本测试无关，不进仓库；这里只有 OHLC 与 K/D/J 打印值。
    const native = [
      { date: '2026-09-30', open: 65.00, high: 84.85, low: 65.00, close: 65.09, print: ['0.45', '0.45', '0.45'] },
      { date: '2026-10-08', open: 60.63, high: 65.00, low: 52.22, close: 53.55, print: ['1.66', '0.86', '3.27'] },
      { date: '2026-10-09', open: 50.90, high: 52.88, low: 45.01, close: 45.05, print: ['1.14', '0.95', '1.52'] },
      { date: '2026-10-12', open: 43.50, high: 44.10, low: 38.98, close: 39.00, print: ['0.78', '0.89', '0.54'] },
      { date: '2026-10-13', open: 37.00, high: 40.37, low: 35.79, close: 36.13, print: ['0.75', '0.84', '0.55'] },
      { date: '2026-10-14', open: 35.81, high: 36.44, low: 33.07, close: 33.12, print: ['0.53', '0.74', '0.11'] },
      { date: '2026-10-15', open: 32.46, high: 33.69, low: 31.61, close: 32.72, print: ['1.05', '0.84', '1.46'] },
      { date: '2026-10-16', open: 33.00, high: 33.10, low: 30.99, close: 31.17, print: ['0.81', '0.83', '0.77'] },
      { date: '2026-10-19', open: 30.99, high: 31.50, low: 30.64, close: 31.20, print: ['0.88', '0.85', '0.96'] },
      { date: '2026-10-20', open: 30.89, high: 31.79, low: 30.66, close: 31.31, print: ['1.24', '0.98', '1.76'] },
      { date: '2026-10-21', open: 31.62, high: 32.11, low: 30.85, close: 31.33, print: ['1.86', '1.27', '3.04'] },
      { date: '2026-10-22', open: 31.22, high: 31.62, low: 29.88, close: 29.88, print: ['1.24', '1.26', '1.20'] },
      { date: '2026-10-23', open: 29.06, high: 30.61, low: 28.47, close: 30.49, print: ['6.49', '3.00', '13.45'] },
      { date: '2026-10-26', open: 30.04, high: 30.15, low: 29.46, close: 29.52, print: ['8.71', '4.91', '16.33'] },
      { date: '2026-10-27', open: 29.71, high: 31.13, low: 29.70, close: 30.11, print: ['16.28', '8.70', '31.45'] },
      { date: '2026-10-28', open: 30.13, high: 30.58, low: 29.31, close: 29.96, print: ['21.58', '12.99', '38.76'] },
      { date: '2026-10-29', open: 29.66, high: 29.85, low: 28.60, close: 28.65, print: ['16.04', '14.01', '20.09'] },
      { date: '2026-10-30', open: 28.09, high: 29.02, low: 27.78, close: 27.78, print: ['10.69', '12.90', '6.27'] },
      { date: '2026-11-02', open: 28.01, high: 28.31, low: 27.31, close: 28.31, print: ['14.07', '13.29', '15.63'] },
      { date: '2026-11-03', open: 28.05, high: 29.08, low: 27.88, close: 28.47, print: ['18.35', '14.98', '25.10'] },
      { date: '2026-11-04', open: 28.65, high: 29.77, low: 28.65, close: 29.70, print: ['33.09', '21.02', '57.24'] },
      { date: '2026-11-05', open: 29.50, high: 31.40, low: 29.36, close: 31.05, print: ['52.54', '31.52', '94.57'] },
      { date: '2026-11-06', open: 30.01, high: 31.66, low: 30.01, close: 30.04, print: ['55.95', '39.67', '88.51'] },
      { date: '2026-11-09', open: 30.41, high: 30.48, low: 29.82, close: 29.86, print: ['56.84', '45.39', '79.74'] },
      { date: '2026-11-10', open: 30.41, high: 30.50, low: 29.75, close: 29.93, print: ['57.97', '49.58', '74.74'] },
      { date: '2026-11-11', open: 29.73, high: 29.84, low: 29.00, close: 29.62, print: ['56.35', '51.84', '65.37'] },
      { date: '2026-11-12', open: 29.54, high: 30.19, low: 29.45, close: 29.47, print: ['54.12', '52.60', '57.16'] },
      { date: '2026-11-13', open: 29.66, high: 29.66, low: 28.11, close: 28.15, print: ['38.46', '47.88', '19.61'] },
      { date: '2026-11-16', open: 27.80, high: 27.94, low: 26.86, close: 26.90, print: ['25.92', '40.56', '-3.37'] },
      { date: '2026-11-17', open: 26.72, high: 27.03, low: 26.31, close: 26.51, print: ['18.52', '33.22', '-10.86'] },
      { date: '2026-11-18', open: 26.99, high: 27.05, low: 25.91, close: 26.19, print: ['13.97', '26.80', '-11.69'] },
      { date: '2026-11-19', open: 25.94, high: 26.15, low: 25.61, close: 25.68, print: ['9.79', '21.13', '-12.89'] },
      { date: '2026-11-20', open: 25.10, high: 25.20, low: 24.29, close: 24.29, print: ['6.53', '16.26', '-12.94'] },
      { date: '2026-11-23', open: 24.06, high: 24.94, low: 23.89, close: 24.92, print: ['9.80', '14.11', '1.19'] },
      { date: '2026-11-24', open: 26.17, high: 26.81, low: 25.25, close: 25.42, print: ['14.63', '14.28', '15.32'] },
      { date: '2026-11-25', open: 25.00, high: 25.59, low: 23.90, close: 23.90, print: ['9.81', '12.79', '3.85'] },
      { date: '2026-11-26', open: 24.08, high: 24.89, low: 23.68, close: 24.07, print: ['9.59', '11.73', '5.33'] },
      { date: '2026-11-27', open: 24.31, high: 26.35, low: 24.15, close: 26.06, print: ['29.94', '17.80', '54.22'] },
      { date: '2026-11-30', open: 25.85, high: 26.77, low: 25.54, close: 26.60, print: ['48.84', '28.14', '90.23'] },
      { date: '2026-12-01', open: 26.27, high: 27.05, low: 26.00, close: 26.41, print: ['59.56', '38.62', '101.45'] },
      { date: '2026-12-02', open: 26.23, high: 26.41, low: 25.83, close: 26.05, print: ['63.15', '46.79', '95.86'] },
      { date: '2026-12-03', open: 25.89, high: 26.50, low: 25.75, close: 26.50, print: ['69.99', '54.53', '100.93'] }
    ]
    expect(native).toHaveLength(42)
    const { pane, formula } = await dailyRoutes(native.map(({ date, open, high, low, close }) => ({ date, open, high, low, close })))
    const lines = ['K', 'D', 'J'] as const
    native.forEach((bar, i) => bar.print.forEach((print, j) => {
      const key = lines[j].toLowerCase() as 'k' | 'd' | 'j'
      const where = `${bar.date} ${lines[j]}`
      expect(withinPrint(Number(print), pane[i][key]), `${where} 副图`).toBe(true)
      expect(withinPrint(Number(print), formula[j][i]), `${where} 公式`).toBe(true)
    }))
    // 两条路线互检（紧容差 1e-9）：同一输入下副图与公式必须给同一个数，不能各自贴着印值容差漂开。
    // 不用精确相等——副图的 RSV 是 ((收−低)/价差)×100，公式路线是 100×(收−低)/价差，乘法顺序可以差 1 个末位。
    pane.forEach((row, i) => lines.forEach((line, j) => {
      const key = line.toLowerCase() as 'k' | 'd' | 'j'
      expect(Math.abs((row[key] ?? NaN) - (formula[j][i] ?? NaN)), `${native[i].date} ${line} 双路线`).toBeLessThanOrEqual(1e-9)
    }))
    // 这张表能区分两种起算：首根原印 0.45，从 50 平滑的旧规则会给 (0.45+100)/3=33.48，偏差 33 个点以上。
    expect(Math.abs((Number(native[0].print[0]) + 100) / 3 - Number(native[0].print[0]))).toBeGreaterThan(30)
    // 单格负控（内存内，不是新的原印）：把首根原印挪动 0.02，必须判为超界。
    expect(withinPrint(Number(native[0].print[0]), pane[0].k)).toBe(true)
    expect(withinPrint(Number(native[0].print[0]) + 0.02, pane[0].k)).toBe(false)
  })

  it('registers the KDJ template with calcParams [9,3,3], K/D/J line figures and a calc wired to computeKdj', async () => {
    const { exports, registered } = await loadIndicatorsModule()
    const template = registered.find(indicator => indicator.name === 'KDJ')
    if (!template) throw new Error('KDJ 指标未通过 registerIndicator 注册')
    expect(template.shortName).toBe('KDJ')
    expect(template.calcParams).toEqual([9, 3, 3])
    expect(template.figures?.map(figure => [figure.key, figure.title, figure.type])).toEqual([
      ['k', 'K: ', 'line'],
      ['d', 'D: ', 'line'],
      ['j', 'J: ', 'line'],
    ])
    // calc 必须复用同一实现（注册口径与纯函数一致，避免两套口径漂移）
    const calc = template.calc
    if (typeof calc !== 'function') throw new Error('KDJ 模板缺少 calc')
    const viaCalc = calc(fixtureBars, { calcParams: [9, 3, 3] })
    const computeKdj = exports.computeKdj as KdjFn
    EXPECTED_KDJ.forEach(([k, d, j], index) => {
      expect(viaCalc[index].k, `calc K[${index}]`).toBeCloseTo(k, 4)
      expect(viaCalc[index].d, `calc D[${index}]`).toBeCloseTo(d, 4)
      expect(viaCalc[index].j, `calc J[${index}]`).toBeCloseTo(j, 4)
      expect(computeKdj(fixtureBars, [9, 3, 3])[index].k).toBeCloseTo(viaCalc[index].k, 10)
    })
  })

  it('persists the KDJ subchart preference in localStorage with default on (appSettings layer)', async () => {
    const { read, write } = await loadKdjPreferenceFunctions()
    // 未设置 / 异常值 → 默认开（M6-01 任务卡：开关默认 true）
    expect(read(memoryStorage().storage)).toBe(true)
    expect(read(memoryStorage({ trainer_kdj_subchart: 'garbage' }).storage)).toBe(true)
    // '1' 开 / '0' 关；写入往返
    expect(read(memoryStorage({ trainer_kdj_subchart: '1' }).storage)).toBe(true)
    expect(read(memoryStorage({ trainer_kdj_subchart: '0' }).storage)).toBe(false)
    const off = memoryStorage()
    write(off.storage, false)
    expect(off.items['trainer_kdj_subchart']).toBe('0')
    expect(read(off.storage)).toBe(false)
    const on = memoryStorage({ trainer_kdj_subchart: '0' })
    write(on.storage, true)
    expect(on.items['trainer_kdj_subchart']).toBe('1')
    expect(read(on.storage)).toBe(true)
  })

  it('persists the VOL and MACD subchart preferences with independent keys, default on (M6-04)', async () => {
    const { readVol, writeVol, readMacd, writeMacd } = await loadVolMacdPreferenceFunctions()
    // 未设置 / 异常值 → 默认开（M6-04 拍板：三开关默认全开＝现状）
    expect(readVol(memoryStorage().storage)).toBe(true)
    expect(readMacd(memoryStorage().storage)).toBe(true)
    expect(readVol(memoryStorage({ trainer_vol_subchart: 'garbage' }).storage)).toBe(true)
    expect(readMacd(memoryStorage({ trainer_macd_subchart: '' }).storage)).toBe(true)
    // 键独立：关掉 VOL 不影响 MACD（反之亦然）；KDJ 键同样不串
    const volOff = memoryStorage({ trainer_vol_subchart: '0' })
    expect(readVol(volOff.storage)).toBe(false)
    expect(readMacd(volOff.storage)).toBe(true)
    const macdOff = memoryStorage({ trainer_macd_subchart: '0' })
    expect(readVol(macdOff.storage)).toBe(true)
    expect(readMacd(macdOff.storage)).toBe(false)
    // 写入往返：'1' 开 / '0' 关
    const off = memoryStorage()
    writeVol(off.storage, false)
    writeMacd(off.storage, false)
    expect(off.items['trainer_vol_subchart']).toBe('0')
    expect(off.items['trainer_macd_subchart']).toBe('0')
    expect(readVol(off.storage)).toBe(false)
    expect(readMacd(off.storage)).toBe(false)
    writeVol(off.storage, true)
    writeMacd(off.storage, true)
    expect(off.items['trainer_vol_subchart']).toBe('1')
    expect(off.items['trainer_macd_subchart']).toBe('1')
    expect(readVol(off.storage)).toBe(true)
    expect(readMacd(off.storage)).toBe(true)
  })
})

// 可选的本机原件见证：原表含私人指标列，只在本机读取，不进仓库，所以不设为常驻用例。
// 设置 M9_NATIVE_KDJ_BATCH（第二批目录，含 originals/ 与 offline/）时才登记；回放工具自带挪动原印的单格负控（month-intake.test.mjs）。
// 归档月表（600519）的原件在仓库里，由上面的常驻用例 KDJ-ARCHIVE-MONTH 逐行对拍。
const nativeBatch = process.env.M9_NATIVE_KDJ_BATCH
if (nativeBatch) {
  describe('M9-NATIVE-PARITY-01 KDJ native month tables (local originals)', () => {
    // 两次回放各打包图表并启动一次 Edge，属真实 I/O：时间预算放宽到 60s（与 setup-api.test.ts 同一先例），断言不变。
    it('KDJ-LOCAL-MONTH-TABLES matches the two local V7.71 month tables on every row, both routes', () => {
      const tools = fileURLToPath(new URL('../../docs/verification/2026-12/M9-NATIVE-PARITY-01/', import.meta.url))
      const run = (script: string, args: string[]) =>
        spawnSync(process.execPath, ['--import', 'tsx', `${tools}${script}`, ...args], { encoding: 'utf8', windowsHide: true })
      for (const code of ['002475', '605180']) {
        const child = run('replay-month-intake.mjs', [nativeBatch, code])
        expect(child.status, `${code} 回放：${child.stderr}`).toBe(0)
        const report = JSON.parse(child.stdout)
        expect(report.state, code).toBe('within-printed-precision')
        for (const route of ['formula', 'pane']) {
          const groups = report.product[route] as Record<string, { rows: number; matchingRows: number }>
          for (const [group, tally] of Object.entries(groups)) expect(tally.matchingRows, `${code} ${route} ${group}`).toBe(tally.rows)
        }
      }
    }, 60_000)
  })
}
