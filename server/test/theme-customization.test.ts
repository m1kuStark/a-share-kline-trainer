import { afterEach, expect, it, vi } from 'vitest'

// THEME-CUSTOM-01 自定义主题配色。
// oracle 口径：经典深/浅的期望值逐键手写自基线 70dec3d 的 web/src/theme.ts 源码，
// 不从本轮实现反推；方向色相带用测试内独立 HSL 换算复核。

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

function stubEnv() {
  const values = new Map<string, string>()
  const classes = new Set<string>()
  const props = new Map<string, string>()
  const fetchCalls: string[] = []
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  })
  vi.stubGlobal('document', {
    createElement: () => ({}),
    body: {
      classList: { toggle: (key: string, on: boolean) => { if (on) classes.add(key); else classes.delete(key) } },
      style: { setProperty: (key: string, value: string) => { props.set(key, value) }, removeProperty: (key: string) => { props.delete(key) } },
    },
  })
  vi.stubGlobal('fetch', (input: unknown) => { fetchCalls.push(String(input)); return Promise.reject(new Error('主题不得发起网络请求')) })
  return { values, classes, props, fetchCalls }
}

/** 函数替换为名字，便于对含回调的样式对象做逐键深比较 */
function snapshot(value: unknown): unknown {
  if (typeof value === 'function') return `fn:${value.name}`
  if (Array.isArray(value)) return value.map(snapshot)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, snapshot(item)]))
  return value
}

// —— 独立 oracle：测试自带的 HSL 换算，不复用实现 —— //
function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const raw = hex.replace('#', '')
  const full = raw.length === 3 ? raw.split('').map(ch => ch + ch).join('') : raw
  const r = parseInt(full.slice(0, 2), 16) / 255
  const g = parseInt(full.slice(2, 4), 16) / 255
  const b = parseInt(full.slice(4, 6), 16) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l: l * 100 }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  h = (h * 60 + 360) % 360
  return { h, s: s * 100, l: l * 100 }
}

function inBand(hue: number, band: [number, number]): boolean {
  const [from, to] = band
  return from <= to ? hue >= from && hue <= to : hue >= from || hue <= to
}

const UP_BAND: [number, number] = [338, 22]
const DOWN_BAND: [number, number] = [96, 164]

// —— 基线 70dec3d 经典样式（逐键手写自基线源码） —— //
const CLASSIC_BAR = {
  compareRule: 'current_open',
  upColor: '#ef4444', downColor: '#16a34a', noChangeColor: '#94a3b8',
  upBorderColor: '#ef4444', downBorderColor: '#16a34a', noChangeBorderColor: '#94a3b8',
  upWickColor: '#ef4444', downWickColor: '#16a34a', noChangeWickColor: '#94a3b8',
}
function classicExpected(mode: 'dark' | 'light') {
  const dark = mode === 'dark'
  const lineColor = dark ? '#292929' : '#e6ebf2'
  const vertical = dark ? '#202020' : '#eef2f6'
  const axisText = dark ? '#adadad' : '#7c8ba0'
  const crossColor = dark ? '#727272' : '#7a8ba0'
  const tooltipText = dark ? '#dedede' : '#2c3c50'
  return {
    grid: { show: true, horizontal: { color: lineColor }, vertical: { color: vertical } },
    separator: { color: lineColor },
    candle: {
      type: 'candle_up_stroke',
      // 每次返回新对象：bar 是模块级常量，调用方按需改写期望值时不得污染下一次调用
      bar: { ...CLASSIC_BAR },
      priceMark: {
        high: { color: axisText },
        low: { color: axisText },
        last: { upColor: '#ef4444', downColor: '#16a34a', noChangeColor: '#94a3b8', text: { paddingLeft: 2, paddingRight: 2, color: '#ffffff' } },
      },
      tooltip: { title: { show: false, color: tooltipText }, legend: { template: 'fn:candleLegendTemplate', color: tooltipText } },
    },
    indicator: {
      tooltip: { title: { color: tooltipText }, legend: { color: tooltipText } },
      lastValueMark: { text: { color: tooltipText } },
      lines: [{ color: '#f5a623' }, { color: '#54b8cc' }, { color: '#c793e0' }],
    },
    xAxis: { axisLine: { color: lineColor }, tickLine: { color: lineColor }, tickText: { color: axisText } },
    yAxis: {
      size: 'auto',
      axisLine: { color: lineColor },
      tickLine: { length: 2, color: lineColor },
      tickText: { marginStart: 1, marginEnd: 1, color: axisText },
    },
    crosshair: {
      horizontal: { line: { color: crossColor }, text: { paddingLeft: 2, paddingRight: 2, backgroundColor: crossColor, color: '#ffffff' } },
      vertical: { line: { color: crossColor }, text: { backgroundColor: crossColor, color: '#ffffff' } },
    },
    overlay: {
      line: { color: '#f5c343', size: 1, style: 'dashed', dashedValue: [4, 4] },
      point: { color: '#f5c343', borderColor: '#ffffff', borderSize: 1, radius: 3, activeColor: '#f5c343', activeBorderColor: '#ffffff', activeBorderSize: 1, activeRadius: 4.5 },
    },
  }
}

it('经典深色与经典浅色在无自定义时输出与基线 70dec3d 逐键一致', async () => {
  stubEnv()
  const ui = await import('../../web/src/theme')
  expect(snapshot(ui.chartStyles('dark'))).toEqual(classicExpected('dark'))
  expect(snapshot(ui.chartStyles('light'))).toEqual(classicExpected('light'))
  expect(ui.builtinLineStyles('MACD', 'dark').lines.map(line => line.color)).toEqual(['#f2f2f2', '#f5c343'])
  expect(ui.builtinLineStyles('KDJ', 'dark').lines.map(line => line.color)).toEqual(['#f2f2f2', '#f5c343', '#d446d6'])
  expect(ui.builtinLineStyles('MACD', 'light').lines.map(line => line.color)).toEqual(['#000000', '#f5c343'])
  expect(ui.builtinLineStyles('KDJ', 'light').lines.map(line => line.color)).toEqual(['#000000', '#f5c343', '#d446d6'])
})

it('预设主题共五套，应用后立即生效并落盘，重新加载仍是同一预设', async () => {
  const env = stubEnv()
  const tokens = await import('../../web/src/themeTokens')
  expect(tokens.PRESET_ORDER).toEqual(['classic-dark', 'classic-light', 'comfort-dark', 'contrast-dark', 'warm-light'])
  const ui = await import('../../web/src/theme')
  ui.setPreset('comfort-dark')
  expect(ui.themeState.value.presetId).toBe('comfort-dark')
  expect(ui.theme.value).toBe('dark')
  expect(env.classes.has('dark')).toBe(true)
  expect(env.values.get('trainer_theme_state')).toContain('comfort-dark')
  vi.resetModules()
  const reloaded = await import('../../web/src/theme')
  expect(reloaded.themeState.value.presetId).toBe('comfort-dark')
  expect(reloaded.theme.value).toBe('dark')
  reloaded.setPreset('warm-light')
  expect(reloaded.theme.value).toBe('light')
  expect(env.classes.has('dark')).toBe(false)
})

it('逐项自定义只覆盖被指定的那一项，其余保持预设值，单项可恢复', async () => {
  stubEnv()
  const ui = await import('../../web/src/theme')
  ui.setPreset('classic-dark')
  const before = ui.chartPalette()
  ui.setChartColor('background', '#101820')
  const after = ui.chartPalette()
  expect(after.background).toBe('#101820')
  expect(after.up).toBe(before.up)
  expect(after.down).toBe(before.down)
  expect(after.grid).toBe(before.grid)
  expect(ui.chartStyles('dark').candle?.bar).toMatchObject({ upColor: '#ef4444', downColor: '#16a34a' })
  ui.clearChartColor('background')
  expect(ui.chartPalette()).toEqual(before)
  const accentBefore = ui.tokens.value.accent
  ui.setAccent('#3b82f6')
  expect(ui.tokens.value.accent).toBe('#3b82f6')
  ui.resetOverrides()
  expect(ui.tokens.value.accent).toBe(accentBefore)
  expect(ui.themeState.value.overrides).toEqual({})
})

it('方向色锁死红涨绿跌：越界色相被夹回带内，方向语义不反转', async () => {
  stubEnv()
  const tokens = await import('../../web/src/themeTokens')
  expect(inBand(hexToHsl('#ef4444').h, UP_BAND)).toBe(true)
  expect(inBand(hexToHsl('#16a34a').h, DOWN_BAND)).toBe(true)
  for (const id of tokens.PRESET_ORDER) {
    const chart = tokens.PRESETS[id].tokens.chart
    expect(inBand(hexToHsl(chart.up).h, UP_BAND)).toBe(true)
    expect(inBand(hexToHsl(chart.down).h, DOWN_BAND)).toBe(true)
    expect(hexToHsl(chart.up).h).not.toBe(hexToHsl(chart.down).h)
  }
  // 上涨给绿色：必须被夹回红系带，且饱和度/明度基本保持
  const clampedUp = tokens.clampDirectionColor('#00ff00', 'up')
  const upHsl = hexToHsl(clampedUp)
  expect(inBand(upHsl.h, UP_BAND)).toBe(true)
  expect(Math.abs(upHsl.s - hexToHsl('#00ff00').s)).toBeLessThanOrEqual(2)
  expect(Math.abs(upHsl.l - hexToHsl('#00ff00').l)).toBeLessThanOrEqual(2)
  // 下跌给红色：必须被夹回绿系带
  const clampedDown = tokens.clampDirectionColor('#ff0000', 'down')
  expect(inBand(hexToHsl(clampedDown).h, DOWN_BAND)).toBe(true)
  // 带内取值原样返回
  expect(tokens.clampDirectionColor('#ef4444', 'up')).toBe('#ef4444')
  expect(tokens.clampDirectionColor('#16a34a', 'down')).toBe('#16a34a')
  const ui = await import('../../web/src/theme')
  ui.setChartColor('up', '#00ff00')
  expect(inBand(hexToHsl(ui.chartPalette().up).h, UP_BAND)).toBe(true)
  ui.setChartColor('down', '#ff0000')
  expect(inBand(hexToHsl(ui.chartPalette().down).h, DOWN_BAND)).toBe(true)
})

it('任何预设与任何自定义下 K 线恒为阳空阴实', async () => {
  stubEnv()
  const tokens = await import('../../web/src/themeTokens')
  const ui = await import('../../web/src/theme')
  for (const id of tokens.PRESET_ORDER) {
    ui.setPreset(id)
    expect(ui.chartStyles(ui.theme.value).candle?.type).toBe('candle_up_stroke')
    ui.setChartColor('up', '#d35b62')
    ui.setChartColor('down', '#278e79')
    ui.setChartColor('background', '#123456')
    expect(ui.chartStyles(ui.theme.value).candle?.type).toBe('candle_up_stroke')
    ui.resetOverrides()
  }
})

it('损坏、越界或未知版本的本机主题数据回退默认，不抛错也不写坏数据', async () => {
  const env = stubEnv()
  const tokens = await import('../../web/src/themeTokens')
  expect(tokens.parseThemeState(null).presetId).toBe('classic-dark')
  expect(tokens.parseThemeState('not json').presetId).toBe('classic-dark')
  expect(tokens.parseThemeState('{"version":1,"presetId":"nope"}').presetId).toBe('classic-dark')
  expect(tokens.parseThemeState('{"version":9,"presetId":"comfort-dark"}').presetId).toBe('classic-dark')
  const dirty = tokens.parseThemeState('{"version":1,"presetId":"comfort-dark","overrides":{"chart":{"up":"#zzzzzz","down":"#00ff00","grid":"#123456"}}}')
  expect(dirty.presetId).toBe('comfort-dark')
  expect(dirty.overrides.chart?.up).toBeUndefined()
  expect(dirty.overrides.chart?.grid).toBe('#123456')
  expect(inBand(hexToHsl(tokens.resolveTokens(dirty).chart.down).h, DOWN_BAND)).toBe(true)
  // 旧版只有 trainer_theme 时按经典预设迁移
  env.values.set('trainer_theme', 'light')
  const ui = await import('../../web/src/theme')
  expect(ui.themeState.value.presetId).toBe('classic-light')
  expect(ui.theme.value).toBe('light')
})

it('顶栏深浅切换在最近使用的深色预设与浅色预设之间切换', async () => {
  stubEnv()
  const ui = await import('../../web/src/theme')
  ui.setPreset('comfort-dark')
  ui.toggleTheme()
  expect(ui.theme.value).toBe('light')
  expect(ui.themeState.value.presetId).toBe('classic-light')
  ui.toggleTheme()
  expect(ui.theme.value).toBe('dark')
  expect(ui.themeState.value.presetId).toBe('comfort-dark')
})

it('主题只写本机浏览器，不发起网络请求，也不进入录像契约', async () => {
  const env = stubEnv()
  const ui = await import('../../web/src/theme')
  ui.setPreset('contrast-dark')
  ui.setChartColor('grid', '#333333')
  ui.setAccent('#3b82f6')
  expect(env.fetchCalls).toEqual([])
  // 均线线色与「MA 设置」共用一份数据：主题切换会把预设色写进 trainer_ma_settings（仍是本机浏览器）
  expect([...env.values.keys()].sort()).toEqual(['trainer_ma_settings', 'trainer_theme', 'trainer_theme_state'])
  const parsed = JSON.parse(env.values.get('trainer_theme_state')!)
  expect(Object.keys(parsed).sort()).toEqual(['lastByMode', 'overrides', 'presetId', 'version'])
  // 均线线色不进主题状态：主题状态里没有 ma 键，颜色只在 trainer_ma_settings
  expect(Object.keys(parsed.overrides)).not.toContain('ma')
  const { readFile } = await import('node:fs/promises')
  const types = await readFile(new URL('../../web/src/recording/types.ts', import.meta.url), 'utf8')
  expect(types).toMatch(/theme: string/)
  expect(types).not.toMatch(/themeState|themeTokens|presetId/)
})

it('MACD 柱配色由外部注入：indicators.ts 保持零外部依赖，默认经典三色，注入后按注入值着色', async () => {
  const { readFile } = await import('node:fs/promises')
  const ts = (await import('typescript')).default
  const source = await readFile(new URL('../../web/src/indicators.ts', import.meta.url), 'utf8')
  const js = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS })
  const registered: Array<Record<string, unknown>> = []
  const exports_: Record<string, unknown> = {}
  // 与 kdj-indicator.test.ts 同一把锁：除 klinecharts 外任何依赖引用都算失败
  const require_ = (name: string): unknown => {
    if (name !== 'klinecharts') throw new Error(`意外的依赖引用：${name}`)
    return { registerIndicator: (indicator: Record<string, unknown>) => { registered.push(indicator) } }
  }
  new Function('require', 'exports', 'module', js)(require_, exports_, { exports: exports_ })
  const macd = registered.find(item => item.name === 'MACD') as unknown as {
    figures: Array<{ key: string; styles: (ctx: { data: { current: { macd: number } } }) => { color: string; borderColor: string } }>
  }
  const bar = macd.figures.find(figure => figure.key === 'macd')!
  const colorOf = (value: number) => bar.styles({ data: { current: { macd: value } } })
  // 未注入：1.4.0 经典三色（红正绿负零灰）
  expect(colorOf(1)).toEqual({ style: 'fill', color: '#ef4444', borderColor: '#ef4444' })
  expect(colorOf(-1)).toEqual({ style: 'fill', color: '#16a34a', borderColor: '#16a34a' })
  expect(colorOf(0)).toEqual({ style: 'fill', color: '#94a3b8', borderColor: '#94a3b8' })
  const inject = exports_.setIndicatorBarPalette as ((palette: { up: string; down: string; flat: string }) => void) | undefined
  if (typeof inject !== 'function') throw new Error('setIndicatorBarPalette 未在 indicators.ts 导出')
  inject({ up: '#d87570', down: '#6fa58f', flat: '#a1a1aa' })
  expect(colorOf(1).color).toBe('#d87570')
  expect(colorOf(-1).color).toBe('#6fa58f')
  expect(colorOf(0).color).toBe('#a1a1aa')
})

it('覆盖项全局生效：切预设后仍在；逐项清空后经典预设恢复零漂移，body 变量交回样式表', async () => {
  const env = stubEnv()
  const ui = await import('../../web/src/theme')
  // 初始无自定义：不写任何 body 变量
  expect(env.props.size).toBe(0)
  ui.setChartColor('grid', '#333333')
  expect(ui.chartStyles('dark').grid?.horizontal?.color).toBe('#333333')
  ui.toggleTheme()
  expect(ui.theme.value).toBe('light')
  // 覆盖是全局的：切到经典浅色后同一项仍生效
  expect(ui.chartStyles('light').grid?.horizontal?.color).toBe('#333333')
  expect(env.props.get('--color-accent')).toBeUndefined()
  // 强调色同样是全局的：跨深浅切换保持
  ui.setAccent('#3b82f6')
  expect(env.props.get('--color-accent')).toBe('#3b82f6')
  ui.toggleTheme()
  expect(ui.theme.value).toBe('dark')
  expect(env.props.get('--color-accent')).toBe('#3b82f6')
  // 逐项清空（最后一项不留空对象）→ 经典深色恢复零漂移
  ui.clearChartColor('grid')
  expect(ui.themeState.value.overrides).toEqual({ accent: '#3b82f6' })
  ui.clearAccent()
  expect(ui.themeState.value.overrides).toEqual({})
  expect(snapshot(ui.chartStyles('dark'))).toEqual(classicExpected('dark'))
  expect(env.props.size).toBe(0)
})

it('指标线逐线覆盖：只钉住被改的那一条，其余线换预设时继续跟随，落盘再读回不变', async () => {
  const env = stubEnv()
  const tokens = await import('../../web/src/themeTokens')
  const ui = await import('../../web/src/theme')
  ui.setPreset('classic-dark')
  ui.setChartLineColor('macd', 0, '#ff0000')
  expect(ui.chartPalette().macd).toEqual(['#ff0000', '#f5c343'])
  // 换预设：被改的 DIF 跟着走，DEA 回到新预设
  ui.setPreset('comfort-dark')
  const comfort = tokens.PRESETS['comfort-dark'].tokens.chart
  expect(ui.chartPalette().macd).toEqual(['#ff0000', comfort.macd[1]])
  ui.clearChartLineColor('macd', 0)
  expect(ui.chartPalette().macd).toEqual([...comfort.macd])
  expect(ui.themeState.value.overrides).toEqual({})
  // 落盘再读回：null 槽位仍是「跟随预设」
  ui.setChartLineColor('kdj', 2, '#123456')
  expect(ui.chartPalette().kdj).toEqual([comfort.kdj[0], comfort.kdj[1], '#123456'])
  expect(env.values.get('trainer_theme_state')).toContain('null')
  vi.resetModules()
  const reloaded = await import('../../web/src/theme')
  expect(reloaded.chartPalette().kdj).toEqual([comfort.kdj[0], comfort.kdj[1], '#123456'])
  // 非法值不改状态
  reloaded.setChartLineColor('kdj', 0, 'not-a-color')
  reloaded.setChartColor('grid', 'not-a-color')
  expect(reloaded.chartPalette().kdj[0]).toBe(comfort.kdj[0])
  expect(reloaded.chartPalette().grid).toBe(comfort.grid)
})

it('均线线色与「MA 设置」共用一份数据：预设只套到未自定义的线，主题页取色即标记自定义', async () => {
  const env = stubEnv()
  const tokens = await import('../../web/src/themeTokens')
  const ui = await import('../../web/src/theme')
  const ma = await import('../../web/src/maSettings')
  // 初始：出厂默认八条，前三条即经典均线色，尚无任何自定义标记
  expect(ma.appMaSettings.value.lines.slice(0, 3).map(line => line.color)).toEqual(['#f5a623', '#54b8cc', '#c793e0'])
  expect(ma.appMaSettings.value.custom).toBeUndefined()
  // 换预设：未自定义的前三条换成该预设的均线色，周期一律不动
  ui.setPreset('comfort-dark')
  const comfort = tokens.PRESETS['comfort-dark'].tokens.chart
  expect(ma.appMaSettings.value.lines.slice(0, 3).map(line => line.color)).toEqual([...comfort.ma])
  expect(ma.appMaSettings.value.lines.map(line => line.period)).toEqual([25, 60, 144, 0, 0, 0, 0, 0])
  // 主题页取色：写进 MA 设置并标记自定义
  ma.setMaLineColor(0, '#ff0000')
  expect(ma.appMaSettings.value.lines[0]!.color).toBe('#ff0000')
  expect(ma.appMaSettings.value.custom?.[0]).toBe(true)
  // 再换预设：被改的那条不动，其余两条继续跟随
  ui.setPreset('contrast-dark')
  const contrast = tokens.PRESETS['contrast-dark'].tokens.chart
  expect(ma.appMaSettings.value.lines.slice(0, 3).map(line => line.color)).toEqual(['#ff0000', contrast.ma[1], contrast.ma[2]])
  // 单项恢复预设：回到当前预设色并清掉标记
  ma.resetMaLineColor(0, contrast.ma[0])
  expect(ma.appMaSettings.value.lines[0]!.color).toBe(contrast.ma[0])
  expect(ma.appMaSettings.value.custom?.[0]).toBe(false)
  // 落盘再读回：自定义标记持久化
  ma.setMaLineColor(1, '#00ff00')
  expect(JSON.parse(env.values.get('trainer_ma_settings')!).custom).toEqual([false, true, false, false, false, false, false, false])
  vi.resetModules()
  const reloadedMa = await import('../../web/src/maSettings')
  expect(reloadedMa.appMaSettings.value.lines[1]!.color).toBe('#00ff00')
  expect(reloadedMa.appMaSettings.value.custom?.[1]).toBe(true)
  // 非法值与越界下标不做任何事
  reloadedMa.setMaLineColor(0, 'not-a-color')
  reloadedMa.setMaLineColor(99, '#123456')
  expect(reloadedMa.appMaSettings.value.lines[0]!.color).toBe(contrast.ma[0])
  // 清除全部自定义：标记清零并回到当前预设色
  const reloadedUi = await import('../../web/src/theme')
  reloadedUi.resetOverrides()
  expect(reloadedMa.appMaSettings.value.lines.slice(0, 3).map(line => line.color)).toEqual([...contrast.ma])
  expect(reloadedMa.appMaSettings.value.custom).toEqual([false, false, false, false, false, false, false, false])
})

it('旧均线数据没有自定义标记时按出厂默认推断：改过颜色的线不被预设覆盖', async () => {
  const env = stubEnv()
  env.values.set('trainer_ma_settings', JSON.stringify({
    version: 1,
    lines: [
      { period: 25, color: '#123456' }, { period: 60, color: '#54b8cc' }, { period: 144, color: '#c793e0' },
      { period: 0, color: '#64c978' }, { period: 0, color: '#ed718e' }, { period: 0, color: '#7797ef' },
      { period: 0, color: '#d5bd69' }, { period: 0, color: '#9ca3af' },
    ],
  }))
  const ma = await import('../../web/src/maSettings')
  const ui = await import('../../web/src/theme')
  // 第一条与出厂默认不同 → 视为已自定义；其余与出厂默认相同 → 仍跟随预设
  expect(ma.appMaSettings.value.custom).toEqual([true, false, false, false, false, false, false, false])
  ui.setPreset('warm-light')
  const warm = (await import('../../web/src/themeTokens')).PRESETS['warm-light'].tokens.chart
  expect(ma.appMaSettings.value.lines.slice(0, 3).map(line => line.color)).toEqual(['#123456', warm.ma[1], warm.ma[2]])
})

it('未传标记的调用方按颜色推断：回到出厂默认色不算自定义，改成别的颜色才算；显式标记优先', async () => {
  const env = stubEnv()
  const ma = await import('../../web/src/maSettings')
  const ui = await import('../../web/src/theme')
  // 先让主题把第一条线套成非出厂默认的预设色
  ui.setPreset('comfort-dark')
  const comfort = (await import('../../web/src/themeTokens')).PRESETS['comfort-dark'].tokens.chart
  expect(ma.appMaSettings.value.lines[0]!.color).toBe(comfort.ma[0])
  // 只传 period/color（公式管理器就是这样保存的）：颜色回到出厂默认 → 不算自定义，预设色仍可覆盖
  const back = ma.appMaSettings.value.lines.map(line => ({ ...line }))
  back[0]!.color = '#f5a623'
  ma.saveMaSettings({ version: 1, lines: back })
  expect(ma.appMaSettings.value.custom?.[0]).toBe(false)
  // 改成任意别的颜色 → 视为显式取色
  const other = ma.appMaSettings.value.lines.map(line => ({ ...line }))
  other[0]!.color = '#123456'
  ma.saveMaSettings({ version: 1, lines: other })
  expect(ma.appMaSettings.value.custom?.[0]).toBe(true)
  // 显式标记优先于颜色推断：主题页取色即使取成出厂默认色也保留标记
  ma.saveMaSettings({
    version: 1,
    lines: ma.appMaSettings.value.lines.map((line, index) => (index === 0 ? { ...line, color: '#f5a623' } : line)),
    custom: [true, false, false, false, false, false, false, false],
  })
  expect(ma.appMaSettings.value.custom?.[0]).toBe(true)
  expect(env.values.has('trainer_ma_settings')).toBe(true)
})

it('公式预览图涨跌色取主题令牌，不再按深浅写死两套色', async () => {
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../../web/src/components/FormulaPlotPreview.vue', import.meta.url), 'utf8')
  expect(source).toContain('chartPalette(theme.value)')
  for (const legacy of ['#f36c6c', '#c43a42', '#37b894', '#087e60']) expect(source).not.toContain(legacy)
  // 预览与主图同源：经典深色下就是主图的方向色
  const ui = await import('../../web/src/theme')
  expect(ui.chartPalette('dark').up).toBe('#ef4444')
  expect(ui.chartPalette('dark').down).toBe('#16a34a')
  expect(ui.chartPalette('light').up).toBe('#ef4444')
  expect(ui.chartPalette('light').down).toBe('#16a34a')
})

it('经典预设下只改一项：未暴露的键（网格竖线、tooltip 文字、最新价标记）保持基线值', async () => {
  stubEnv()
  const ui = await import('../../web/src/theme')
  ui.setPreset('classic-dark')
  ui.setChartColor('up', '#d35b62')
  const expected = classicExpected('dark') as Record<string, any>
  expected.candle.bar.upColor = '#d35b62'
  expected.candle.bar.upBorderColor = '#d35b62'
  expected.candle.bar.upWickColor = '#d35b62'
  expected.candle.priceMark.last.upColor = '#d35b62'
  // 除上涨色相关的四个键外，其余（含未暴露键）必须与基线逐键相等
  expect(snapshot(ui.chartStyles('dark'))).toEqual(expected)
  // 换一项覆盖：网格线被改时竖线一并跟随（同一暴露项），其余仍为基线
  ui.clearChartColor('up')
  ui.setChartColor('grid', '#333333')
  const gridExpected = classicExpected('dark') as Record<string, any>
  gridExpected.grid.horizontal.color = '#333333'
  gridExpected.grid.vertical.color = '#333333'
  gridExpected.separator.color = '#333333'
  gridExpected.xAxis.axisLine.color = '#333333'
  gridExpected.xAxis.tickLine.color = '#333333'
  gridExpected.yAxis.axisLine.color = '#333333'
  gridExpected.yAxis.tickLine.color = '#333333'
  expect(snapshot(ui.chartStyles('dark'))).toEqual(gridExpected)
})

it('主题色非法值不写状态也不写界面变量；合法值归一化后生效', async () => {
  const env = stubEnv()
  const ui = await import('../../web/src/theme')
  ui.setAccent('not-a-color')
  expect(ui.themeState.value.overrides.accent).toBeUndefined()
  expect(env.props.get('--color-accent')).toBeUndefined()
  ui.setAccent('#3B82F6')
  expect(ui.themeState.value.overrides.accent).toBe('#3b82f6')
  expect(env.props.get('--color-accent')).toBe('#3b82f6')
})
