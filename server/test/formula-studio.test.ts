import { describe, expect, it, vi } from 'vitest'
import { chartMacd } from '../../web/src/indicators'
// Node has no canvas. Stub only registration; execute the same MACD calculation as the native chart.
vi.mock('klinecharts',()=>({registerIndicator:vi.fn()}))
import type { Bar, FormulaEvaluationResult, FormulaUnsupportedCall } from '../../web/src/api'
import { buildStudioWindow, formulaPaneNotices, matchesStudioAxis, sourceLocation, studioFailureLines, studioUnrenderableSummary } from '../../web/src/formulaStudio'

const bars:Bar[]=Array.from({length:240},(_,i)=>{
  const close=i<120?10:20, date=new Date(Date.UTC(2020,0,i+1)).toISOString().slice(0,10)
  return {date,open:close-1,high:close+1,low:close-2,close,volume:100+i,amount:1000+i}
})
type Ok=Extract<FormulaEvaluationResult,{ok:true}>
describe('current-step formula studio',()=>{
  it('keeps the disclosed tail aligned and warms reference MACD before slicing',()=>{
    const tail=buildStudioWindow(bars,chartMacd), diff=10*(25/27-11/13)
    expect(tail).toHaveLength(120); expect(tail[0].ordinal).toBe(121); expect(tail.at(-1)?.ordinal).toBe(240)
    expect(tail[0].bar).toEqual(bars[120]); expect(tail[0].macd.dif).toBeCloseTo(diff,12); expect(tail[0].macd.dea).toBeCloseTo(diff/5,12); expect(tail[0].macd.macd).toBeCloseTo(diff*1.6,12)
    expect(tail[1].macd.dif).toBeCloseTo(10*((25/27)**2-(11/13)**2),12)
    expect(buildStudioWindow([],chartMacd)).toEqual([]); expect(buildStudioWindow(bars.slice(0,3),chartMacd)[0].ordinal).toBe(1)
    const projected=bars.slice(-120).map(b=>({date:b.date,plotTimestamp:Date.parse(b.date+'T00:00:00Z'),timestamp:Date.parse(b.date+'T00:00:00'),up:true}))
    const good:Ok={ok:true,outputs:[{name:'收盘',data:projected.map(()=>20)}],bars:projected,drawings:[],warnings:[],futureFunctions:[],dataSource:{kind:'training',timeframe:'1D',calculationBars:240,note:''}}
    const fits=(r:Ok)=>matchesStudioAxis(r,tail,'1D',bars.length)
    expect(fits(good)).toBe(true)
    for(const mutate of [ (r:Ok)=>{r.bars[50].plotTimestamp++},(r:Ok)=>{r.bars[73].date=r.bars[72].date},(r:Ok)=>{r.bars[61].up=false},(r:Ok)=>{r.bars.pop()},(r:Ok)=>{r.outputs[0].data.shift()},(r:Ok)=>{r.dataSource.calculationBars++},(r:Ok)=>{r.dataSource.kind='tdx'},(r:Ok)=>{r.dataSource.timeframe='1W'},(r:Ok)=>{r.drawings.push({function:'DRAWTEXT',timestamp:Date.parse('1999-01-01T00:00:00Z'),values:{price:1},text:'错轴'})} ]){
      const wrong=structuredClone(good); mutate(wrong); expect(fits(wrong)).toBe(false)
    }
    const month=buildStudioWindow([{...bars[0],date:'2025-01'}],chartMacd); expect(month[0].timestamp).toBe(Date.UTC(2025,0,1))
  })
  it('maps positions from the normalized input without changing the original text or guessing runtime locations',()=>{
    const source='\uFEFF\n   甲:1;\n乙:@;\n  '
    expect(sourceLocation(source,{kind:'lexer',message:'@',line:2,column:3})).toEqual({line:3,column:3,offset:source.indexOf('@')})
    expect(sourceLocation(source,{kind:'parser',message:'甲',line:1,column:1})).toEqual({line:2,column:4,offset:source.indexOf('甲')})
    expect(sourceLocation(source,{kind:'runtime',message:'FROMOPEN',line:1,column:2})).toBeNull()
    expect(sourceLocation(source,{kind:'parser',message:'unlocated'})).toBeNull(); expect(sourceLocation(source,{kind:'lexer',message:'invalid',line:23,column:8})).toBeNull()
  })
})

it('预览中本行出错、本机不支持和下游留空都映射回原文，不把专有数据写成运行错误', () => {
  const raw = '\r\n   A:FROMOPEN;\r\nB:FINANCE(41);\r\nC:A;'
  const failures = studioFailureLines(raw, [
    { kind: 'runtime', name: 'A', line: 1, column: 1, reason: '缺上下文' },
    { name: 'FINANCE(41)', line: 2, column: 3, reason: '本机不提供' },
    { kind: 'downstream', name: 'C', line: 3, column: 1, reason: '引用 A', upstreamLine: 1 },
  ])
  expect(failures.map(f => [f.kind, f.line, f.column])).toEqual([['runtime', 2, 4], ['unsupported', 3, 3], ['downstream', 4, 1]])
  expect(failures[1]?.text).toContain('本机不提供')
  expect(failures[1]?.text).not.toContain('计算出错')
  expect(failures[2]?.text).toContain('第 2 行')
})

it('无法定位的预览诊断逐条保留，不沿用列号、不与有位置或同名条目共用 key', () => {
  const raw = '\r\n   A:FROMOPEN;\r\nB:A;'
  const runtime = { kind: 'runtime' as const, name: 'A', column: 2, reason: '缺上下文' }
  const calls: FormulaUnsupportedCall[] = [
    { ...runtime, line: 1 }, { ...runtime, line: null }, { ...runtime, line: null },
    { kind: 'downstream', name: 'B', line: 1.5, column: 1, upstreamLine: 1, reason: '引用 A' },
    { name: 'FINANCE(41)', line: 0, column: 3, reason: '本机不提供' },
    { ...runtime, line: 9 },
  ]
  const failures = studioFailureLines(raw, calls)
  expect(failures).toHaveLength(calls.length)
  expect(failures[0]).toMatchObject({ line: 2, column: 5 })
  for (const [i, item] of failures.slice(1).entries()) {
    expect(item).toMatchObject({ kind: calls[i + 1].kind ?? 'unsupported', line: null, column: null })
    expect(item.text).toContain('位置未知')
  }
  const keys = failures.map(item => item.key)
  expect(new Set(keys).size).toBe(keys.length)
  expect(studioFailureLines(raw, structuredClone(calls)).map(item => item.key)).toEqual(keys)
})

it('留空数按条目计，分别统计有位置和位置未知的条目', () => {
  expect(studioUnrenderableSummary([])).toEqual({ lines: 0, located: 0, unknown: 0 })
  expect(studioUnrenderableSummary([{ line: null }, { line: null }])).toEqual({ lines: 2, located: 0, unknown: 2 })
  expect(studioUnrenderableSummary([{ line: 2 }, { line: null }, { line: 2 }])).toEqual({ lines: 3, located: 2, unknown: 1 })
})

it('同一份含无位置诊断的回执，窗格提示的行数与工作台问题条目数一致', () => {
  const calls: FormulaUnsupportedCall[] = [
    { kind: 'runtime', name: 'A', line: 1, column: 1, reason: '缺上下文' },
    { kind: 'downstream', name: 'B', line: null, column: null, upstreamLine: 1, reason: '引用 A' },
  ]
  const [notice] = formulaPaneNotices([{ pane: 'main', slot: null, formulaId: 1 }], [{
    id: 1, name: '示例', placement: 'main', error: null, lines: [], drawings: [], warnings: [], futureFunctions: [], unsupported: calls,
  }])
  const count = Number(/有 (\d+) 行/.exec(notice.text)?.[1])
  expect(count).toBe(2)
  expect(studioFailureLines('A:FROMOPEN;\nB:A;', calls)).toHaveLength(count)
})
