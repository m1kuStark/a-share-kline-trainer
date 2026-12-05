import { describe, expect, it, vi } from 'vitest'
import { chartMacd } from '../../web/src/indicators'
// Node has no canvas. Stub only registration; execute the same MACD calculation as the native chart.
vi.mock('klinecharts',()=>({registerIndicator:vi.fn()}))
import type { Bar, FormulaEvaluationResult } from '../../web/src/api'
import { buildStudioWindow, matchesStudioAxis, sourceLocation } from '../../web/src/formulaStudio'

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
