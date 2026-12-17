import { afterEach, describe, expect, it, vi } from 'vitest'
import { FormulaEngine } from '../../../web/src/formula-engine/FormulaEngine'
import * as native from '../../../web/src/formula-engine/native'
import {
  analyzeNativeDraft, configureNativeShadow, getNativeShadow, nativeFlags, setNativeFlags,
} from '../../../web/src/formula-engine/native/shadow'
import baseline from './dd2219b5.json'
import { bars, samples, snapshot } from './samples'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  setNativeFlags()
})

const config = { axis: 'DAY' as const, adjustment: 'forward', parameters: [] }

describe('dd2219b5 原始结果，逐柱含 NaN、变量、绘图和 unsupported', () => {
  it.each(samples)('$name', ({ name, source, options }) => {
    const expected = baseline[name as keyof typeof baseline]
    expect(expected.outputs.every(o => o.data.length === bars.length)).toBe(true)
    const engine = new FormulaEngine()
    configureNativeShadow(engine, config)
    const analyze = vi.spyOn(native, 'analyzeFormula')
    for (const flags of [
      { shadow: true, editor: false }, { shadow: false, editor: true },
      { shadow: true, editor: true }, { shadow: false, editor: false },
    ]) {
      setNativeFlags(flags)
      analyze.mockClear()
      const result = engine.evaluate(source, bars, options)
      expect(snapshot(result)).toStrictEqual(expected)
      expect(analyze).toHaveBeenCalledTimes(flags.shadow ? 1 : 0)
      const record = getNativeShadow(engine)
      if (!flags.shadow) expect(record).toBeUndefined()
      else {
        expect(record?.phase).toBe('evaluate')
        expect(record?.analysis?.tokens.map(t => t.raw).join('')).toBe(source)
        if (name === 'gaps') {
          expect(result.unsupported).toHaveLength(3)
          expect(result.outputs[0].data.every(Number.isNaN)).toBe(true)
          expect(record?.analysis?.diagnostics.some(d => d.code === 'CAP007')).toBe(true)
        }
      }
    }
  })
})

describe('独立开关、接入与故障隔离', () => {
  it('模块 API > 浏览器 > 环境变量 > 默认；编辑入口不改变引擎', () => {
    const shadow = 'TRAINER_FORMULA_NATIVE_SHADOW', editor = 'TRAINER_FORMULA_NATIVE_EDITOR'
    vi.stubEnv(shadow, undefined).stubEnv(editor, undefined)
    vi.stubGlobal('localStorage', undefined)
    expect(nativeFlags()).toEqual({ shadow: true, editor: false })
    expect(analyzeNativeDraft('A:C;', config)).toBeUndefined()
    vi.stubEnv(shadow, '0').stubEnv(editor, 'true')
    expect(nativeFlags()).toEqual({ shadow: false, editor: true })
    expect(analyzeNativeDraft('A:C;', config)?.ir.outputs).toHaveLength(1)
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === shadow ? '1' : key === editor ? 'false' : null })
    expect(nativeFlags()).toEqual({ shadow: true, editor: false })
    setNativeFlags({ editor: true })
    expect(nativeFlags()).toEqual({ shadow: true, editor: true })
    setNativeFlags()
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('storage denied') } })
    expect(nativeFlags()).toEqual({ shadow: false, editor: true })
  })
  it('parse 和 evaluate 分别分析，缺配置不伪造，阻断记录不并入旧结果', () => {
    setNativeFlags({ shadow: true })
    const engine = new FormulaEngine()
    engine.parse('A:DATE=241213;')
    expect(getNativeShadow(engine)?.phase).toBe('parse')
    expect(getNativeShadow(engine)?.analysis?.diagnostics.some(d => d.code === 'CFG008')).toBe(true)
    configureNativeShadow(engine, config)
    const result = engine.evaluate('A:DATE=241213;', bars)
    expect(getNativeShadow(engine)?.analysis?.diagnostics.map(d => d.code)).toEqual(['DATE004'])
    expect(result.unsupported).toBeUndefined()
    expect(result.outputs[0].data).toEqual(bars.map(() => 0))
    expect(getNativeShadow(new FormulaEngine())).toBeUndefined()
    setNativeFlags({ shadow: false, editor: false })
    engine.parse('A:C;')
    expect(getNativeShadow(engine)).toBeUndefined()
  })
  it('实际接入读取显式轴、参数和权限，不调用提供器或读取额外行情', () => {
    setNativeFlags({ shadow: true })
    const engine = new FormulaEngine()
    configureNativeShadow(engine, config)
    const financeValue = vi.fn(() => 10)
    const parameters = [{ name: 'N', min: 1, max: 5, defaultValue: 2 }]
    engine.evaluate('A:MA(C,N); B:FINANCE(1);', bars, { seriesTimeframe: '1W', parameters, financeValue, contextMode: 'provided' })
    expect(financeValue).toHaveBeenCalledTimes(1)
    const analysis = getNativeShadow(engine)?.analysis
    expect(analysis?.blocked).toBe(false)
    expect(analysis?.ir.nodes.find(n => n.op === 'window')?.type.axis).toBe('WEEK')
    expect(analysis?.ir.nodes.some(n => n.op === 'readCurrent')).toBe(true)
  })
  it('分析抛错也不吞掉旧语法错误或改变求值，下一次可恢复', () => {
    setNativeFlags({ shadow: true })
    const engine = new FormulaEngine()
    const analyze = vi.spyOn(native, 'analyzeFormula').mockImplementation(() => { throw new Error('shadow fault') })
    expect(engine.parse('A:C;').body).toHaveLength(1)
    expect(engine.evaluate('A:C;', bars).outputs[0].data).toEqual(bars.map(b => b.close))
    expect(getNativeShadow(engine)?.failed).toBe(true)
    expect(() => engine.evaluate('A:;', bars)).toThrow(/expression|表达式|Unexpected/i)
    analyze.mockRestore()
    engine.evaluate('A:C;', bars)
    expect(getNativeShadow(engine)?.failed).toBe(false)
  })
  it('不提前消费旧求值器的惰性选项，关闭与开启时读取次数及结果一致', () => {
    const run = (shadow: boolean) => {
      setNativeFlags({ shadow })
      const engine = new FormulaEngine()
      configureNativeShadow(engine, config)
      let reads = 0
      const result = engine.evaluate('A:FINANCE(1);', bars, {
        contextMode: 'provided', get financeValue() { const order = ++reads; return () => order },
      })
      return { reads, result }
    }
    expect(run(true)).toStrictEqual(run(false))
  })
  it('只在版本和声明都显式绑定时分析实际辅助源码，记录不跟随旧引擎的重采样次数膨胀', () => {
    setNativeFlags({ shadow: true })
    const engine = new FormulaEngine()
    const source = 'X:"AUX.UP#WEEK";'
    const options = { auxiliaryFormulas: { AUX: { parameters: [], source: 'UP:EMA(C,2);' } } }
    configureNativeShadow(engine, config)
    engine.evaluate(source, bars, options)
    expect(getNativeShadow(engine)?.analysis?.diagnostics.some(d => d.code === 'CFG008')).toBe(true)
    configureNativeShadow(engine, { ...config, targetRevisions: { AUX: 'v2' } })
    engine.evaluate(source, bars, options)
    const record = getNativeShadow(engine)
    expect(record?.analysis?.blocked).toBe(false)
    expect(record?.analysis?.ir.nodes.filter(n => n.op === 'recurrence')).toHaveLength(1)
    expect(record?.analysis?.ir.nodes.at(-1)?.data).toMatchObject({ target: 'AUX.UP', revision: 'v2' })
  })
  it('读取参数元数据不额外调用取值器', () => {
    const run = (shadow: boolean) => {
      setNativeFlags({ shadow })
      let reads = 0
      const parameters = [{ name: 'N', min: 1, max: 99, get defaultValue() { return ++reads } }]
      const result = new FormulaEngine().evaluate('X:N;', bars, { parameters })
      return { reads, result }
    }
    expect(run(true)).toStrictEqual(run(false))
  })
})
