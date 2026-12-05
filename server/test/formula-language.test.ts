import { expect, it } from 'vitest'
import { createDefaultBuiltinIndicatorProvider, type BuiltinIndicatorProvider } from '../../web/src/formula-engine/crossPeriod'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { scanFutureFunctions } from '../../web/src/formula-engine/futureFunctions'
import { evaluateFormulaChart, toMarketData } from '../../web/src/formulaIndicators'
import type { FormulaView } from '../../web/src/api'
import { evaluateOnBars, validateSource } from '../src/formulas/evaluate.js'
import type { FormulaEngineModule } from '../src/formulas/engine.js'

const engine = new FormulaEngine(), api = {FormulaEngine, scanFutureFunctions} as unknown as FormulaEngineModule
const rows = [2, 5, 3].map((close,i) => ({date:`2026-01-0${5+i}`,open:3,high:6,low:1,close,volume:100+i}))
const bars = toMarketData(rows)
const values = (source:string) => engine.evaluate(source,bars).outputs.map(o=>o.data)

it('LANG-LAYOUT LF and CRLF are trivia between tokens but do not end a statement', () => {
  for (const eol of ['\n','\r\n']) {
    const source = ['候选',' := C>O // do not consume the next token', ' OR C=O;', '净值', ': IF(', '候选, C', '* 2,', ' -C)', ', COLORRED;', '未来: BACKSET(','C>O,1);'].join(eol)
    expect(values(source)[0]).toEqual([-2,10,6]); expect(scanFutureFunctions(source)).toEqual(['BACKSET'])
    expect(engine.parse(source).body).toHaveLength(3)
  }
})
it('LANG-EMPTY semicolons between statements produce neither outputs nor drawing events', () => {
  const r=engine.evaluate(';;甲:C; {a}{b}; ; // gap\r\n乙:O;;;;', bars)
  expect(r.outputs.map(o=>[o.name,o.data])).toEqual([['甲',[2,5,3]],['乙',[3,3,3]]]); expect(r.drawings).toEqual([])
  expect(engine.parse('; {a};\n;;').body).toEqual([])
})
it('LANG-ERROR malformed syntax points to the original token even after a comment or blank lines', () => {
  for (const eol of ['\n','\r\n']) for (const [lines,line,column,kind] of [
    [['X:C', '{ multi', ' line }', '  Y:O;'],4,3,'parser'],
    [['X:C + // operand', '', '  ;'],3,3,'parser'],
    [['X:MA(', ' C,', ' );'],3,2,'parser'],
    [['X:(C;', ');'],1,5,'parser'],
    [['X:C;','  @'],2,3,'lexer'],
    [['X:C', ''],2,1,'parser'],
  ] as const) expect(validateSource(api,lines.join(eol))).toMatchObject({ok:false,error:{kind,line,column}})
})

const params=[{name:'Scale',min:0.25,max:5,defaultValue:2},{name:'Shift',min:-4,max:8,defaultValue:1}]
const helper = {source:'值:C*Scale+Shift; 轴:PERIOD;',parameters:params,dialect:'tdx-a-share-v1' as const}
const view=(id:number,name:string,source:string,enabled=true):FormulaView=>({id,name,source,enabled,parameters:enabled?[]:params,placement:'sub',builtin:false,description:'',futureFunctions:[],createdAt:'',updatedAt:'',dialect:'tdx-a-share-v1'})

it('LANG-BIND user indicators compose by output and positional arguments without rewriting their definitions', () => {
  for(const name of ['Affine','RENAMED_17']) {
    const source=`倍率:=1+0.5; 甲:"${name}.值"(倍率,-1); 乙:${name.toLowerCase()}.值(2,3); 周:"${name}.轴"(1,0);`
    const options={source,dialect:'tdx-a-share-v1' as const,timeframe:'1W' as const,auxiliaryFormulas:{[name]:helper},bars,dates:rows.map(r=>r.date),limit:3}
    const preview=evaluateOnBars(api,options), [plot]=evaluateFormulaChart({bars:rows,timeframe:'1W',formulas:[view(1,name,helper.source,false),view(2,'组合',source)]})
    const expected=[[2,6.5,3.5],[7,13,9],[6,6,6]]
    if(!preview.ok) throw Error(preview.error.message)
    expect(preview.outputs.map(o=>o.data)).toEqual(expected); expect(plot.error).toBeNull(); expect(plot.lines.map(l=>l.points.map(p=>p.value))).toEqual(expected)
    expect(engine.evaluate(`R:${name}.值#DAY;`,bars,{auxiliaryFormulas:options.auxiliaryFormulas}).outputs[0].data).toEqual([5,11,7])
  }
  const nested={Base:helper,Wrap:{source:'V:"Base.值"(N,1);',parameters:[{name:'N',min:1,max:5,defaultValue:2}]}}
  expect(engine.evaluate('R:Wrap.V(3);',bars,{auxiliaryFormulas:nested}).outputs[0].data).toEqual([7,16,10])
})
it('LANG-GUARD invalid references fail explicitly and do not poison subsequent evaluations', () => {
  const opts={auxiliaryFormulas:{Alpha:helper,Loop:'X:Loop.X();'}}
  for(const [src,re] of [ ['Missing.X()',/未注册/],['Alpha.NotALine(2,1)',/没有输出线/],['Alpha.值(2)',/参数/],['Alpha.值(9,0)',/范围/],['Alpha.值(1/0,0)',/有限|固定/],['Alpha.值(C,1)',/固定/],['Loop.X()',/环/] ] as const)
    expect(()=>engine.evaluate('R:'+src+';',bars.slice(0,1),opts)).toThrow(re)
  for(const expr of ['Alpha.值(,1,2)','Alpha.值(2,)','"Alpha.值#WEEK"(1,2)','Alpha.值#WEEK(1,2)',"'Alpha.值'(1,2)"])
    expect(validateSource(api,'R:'+expr+';')).toMatchObject({ok:false,error:{kind:'parser'}})
  const r=engine.evaluate('DRAWTEXT(1,C,\'Alpha.值\'); R:Alpha.值(1,2);',bars,opts)
  expect(r.drawings?.[0].text).toBe('Alpha.值'); expect(r.outputs[0].data).toEqual([4,7,5])
})
it('LANG-CATALOG builtins and helpers share reference syntax and arguments stay visible to static checks', () => {
  const parsed = (family:string,line:string) => (engine.parse(`R:"${family}.${line}"(2,2,2);`).body[0] as any).value
  for(const [family,line] of [['KDJ','K'],['MACD','DIF'],['Arbitrary','V']]) expect(parsed(family,line)).toMatchObject({type:'PeriodReference',indicator:family,line,arguments:expect.any(Array)})
  // EMA(1) is C; EMA(2) starts at the mean 3.5, then 19/6. K with periods 1/1/1 is this bar's RSV.
  expect(values('K1:KDJ.K(1,1,1);')[0]).toEqual([20,80,40]); const dif=values('D1:"MACD.DIF"(1,2,1);')[0]
  expect(dif[0]).toBeNaN(); expect(dif[1]).toBe(1.5); expect(dif[2]).toBeCloseTo(-1/6,12)
  expect(()=>engine.parse('Y:"KDJ.K"(1,2);')).toThrow(/KDJ.*参数/)
  expect(scanFutureFunctions('R:Alpha.值(BACKSET(C>O,1),0);')).toEqual(['BACKSET'])
  expect(()=>engine.parse('R:Alpha.值(Scale,0);',[],params)).toThrow(/源码仍引用参数 Scale/)
})
it('LANG-DECOR recognized postfix style tokens decorate outputs and drawings but not operands', () => {
  const r=engine.evaluate("R:C {gap} COLORRED, LINETHICK2; DRAWTEXT(1,C,'点') {gap} COLORBLUE;",bars)
  expect(r.outputs[0].style).toMatchObject({color:'COLORRED',size:2}); expect(r.drawings?.map(d=>d.style?.color)).toEqual(['COLORBLUE','COLORBLUE','COLORBLUE'])
  for (const bad of ['X:C Other;','X:C + COLORRED;','X:MA(C COLORRED,2);']) expect(()=>engine.parse(bad)).toThrow()
})
it('LANG-PERIOD bar counts use only the current disclosed prefix with or without parentheses', () => {
  for(const length of [1,2,3]) {
    const expected=Array.from({length},(_,i)=>length-i)
    const r=engine.evaluate('倒:CURRBARSCOUNT; 函:CURRBARSCOUNT(); 总:TOTALBARSCOUNT;',bars.slice(0,length),{dialect:'tdx-a-share-v1'})
    expect(r.outputs.map(o=>o.data)).toEqual([expected,expected,new Array(length).fill(length)])
  }
  // Preserve a local name that previously resolved as a variable, not a new bare alias.
  expect(values('CURRBARSCOUNT:=8; R:CURRBARSCOUNT;')[0]).toEqual([8,8,8])
})

it('LANG-OFFSET backward references use each disclosed offset and never borrow a later bar', () => {
  const formula='距:=BARSLAST(C>4); 触发价:REF(C,距); 变位:REF(C,IF(C=5,0,1));'
  for(const n of [1,2,3]) expect(engine.evaluate(formula,bars.slice(0,n),{dialect:'tdx-a-share-v1'}).outputs.map(o=>o.data)).toEqual([[NaN,5,5].slice(0,n),[NaN,5,5].slice(0,n)])
  expect(engine.evaluate('空:REF(C,99); 旧平滑:REFV(C,1);',bars,{dialect:'tdx-a-share-v1'}).outputs.map(o=>o.data)).toEqual([[NaN,NaN,NaN],[NaN,2,5]])
  for(const expr of ['REF(C,-1)','REF(C,1.5)','REF(C,1/0)','REFV(C,-1)','REFV(C,1.5)']) expect(()=>engine.evaluate('R:'+expr+';',bars,{dialect:'tdx-a-share-v1'})).toThrow(/非负整数/)
  expect(()=>engine.evaluate('R:REFV(C,BARSLAST(C>4));',bars,{dialect:'tdx-a-share-v1'})).toThrow(/REFV.*平滑/)
  expect(engine.evaluate('R:REF(C,IF(C=5,0,1));',bars).outputs[0].data).toEqual([NaN,2,5]) // legacy saved behavior
})

it('LANG-ORIGIN fixed arguments follow the actual identifier binding even on a flat or single bar', () => {
  const flat = bars.map(b => ({...b, close:2}))
  const scale = {source:'值:Factor;', parameters:[{name:'Factor', min:0, max:999, defaultValue:2}]}
  for (const lib of ['Affine_A','Renamed_B']) {
    const opts = {dialect:'tdx-a-share-v1' as const, auxiliaryFormulas:{[lib]:scale}}
    for (const prefix of [flat.slice(0,1), flat]) {
      for (const field of ['C','OPEN','MONTH','PERIOD','BARSCOUNT','ISLASTBAR']) {
        for (const arg of [field, 'LocalCopy']) {
          const source = `${field}:=7; LocalCopy:=${field}+0; R:${lib}.值(${arg});`
          expect(() => engine.evaluate(source,prefix,opts),`${field}/${arg}: ${prefix.length} bars`).toThrow(/固定/)
        }
      }
      // These names really are looked up locally before their bare builtin fallback.
      for (const local of ['CURRBARSCOUNT','TOTALBARSCOUNT','DIF','Multiplier']) {
        expect(engine.evaluate(`${local}:=2; Alias:=${local}+1; R:${lib}.值(Alias);`,prefix,opts).outputs[0].data).toEqual(prefix.map(()=>3))
      }
      expect(()=>engine.evaluate('C:=1; 阶段:REFV(O,C);', prefix,opts)).toThrow(/REFV/)
    }
  }
})

it('LANG-INVALID-OFFSET distinguishes an invalid fixed offset from a missing event', () => {
  const opts = {dialect:'tdx-a-share-v1' as const}
  for (const fn of ['REF','REFV']) for (const offset of ['0/0','Bad']) {
    expect(()=>engine.evaluate(`Bad:=0/0; R:${fn}(C,${offset});`,bars,opts)).toThrow(/非负整数/)
  }
  expect(engine.evaluate('R:REF(C,BARSLAST(C>99));',bars,opts).outputs[0].data).toEqual([NaN,NaN,NaN])
})

it('LANG-ROUTE provider fallback on a partial builtin keeps the auxiliary axis guard', () => {
  const partial = {
    getLine: (name:string,line:string,axis:typeof bars) => name==='BAND' && line==='MID' ? axis.map(()=>90) : undefined,
    handlesReference: (name:string) => name==='BAND', // the old, family-only claim is insufficient
    ownsLine: (name:string,line:string,called:boolean) => name==='BAND' && line==='MID' && !called,
  }
  const aux={BAND:{source:'ALT:C;',dialect:'tdx-a-share-v1' as const}, Wrap:'Value:BAND.ALT();', Pure:'Value:BAND.MID#DAY;'}
  const options={builtinIndicators:partial,auxiliaryFormulas:aux,seriesTimeframe:'1W' as const}
  expect(()=>engine.evaluate('R:BAND.ALT#DAY;',bars,options)).toThrow(/已聚合.*#DAY/)
  expect(()=>engine.evaluate('R:Wrap.Value#DAY;',bars,options)).toThrow(/已聚合.*#DAY/)
  expect(engine.evaluate('R:BAND.MID#DAY; P:Pure.Value#DAY; A:BAND.ALT#WEEK;',bars,options).outputs.map(o=>o.data)).toEqual([[90,90,90],[90,90,90],[2,5,3]])
  // A plugin claiming a line must not silently turn an inconsistent result into a different data route.
  const inconsistent={...partial,getLine:()=>undefined}
  expect(()=>engine.evaluate('R:BAND.MID#DAY;',bars,{...options,builtinIndicators:inconsistent,auxiliaryFormulas:{BAND:{source:'MID:C;',dialect:'tdx-a-share-v1'}}})).toThrow(/提供器|注册表/)
})

it('LANG-PROVIDER legacy providers keep native parameterized calls without dropping the arguments', () => {
  const legacy:BuiltinIndicatorProvider={getLine:(n,l,axis)=>n==='MACD'&&l==='DIF'?axis.map(()=>91):undefined}
  const r=engine.evaluate('A:KDJ.K(1,1,1); B:"KDJ.D"(1,1,1); C1:MACD.DIF#DAY;',bars,{builtinIndicators:legacy})
  expect(r.outputs.map(o=>o.data)).toEqual([[20,80,40],[20,80,40],[91,91,91]])
  const injected={getLine:legacy.getLine, callLine:(n:string,l:string,axis:typeof bars,args:readonly number[])=>n==='Custom'&&l==='V'?axis.map(()=>args[0]):undefined}
  expect(engine.evaluate('X:Custom.V(7); Y:KDJ.K(1,1,1);',bars,{builtinIndicators:injected}).outputs.map(o=>o.data)).toEqual([[7,7,7],[20,80,40]])
})

it('LANG-CACHE reused catalogue reads the current bar prefix and same-length price revision', () => {
  const provider=createDefaultBuiltinIndicatorProvider()
  const input=Array.from({length:27},(_,i)=>({...bars[0],close:i+1}))
  const read=() => provider.getLine('MACD','DIF',input)!
  expect(read()).toHaveLength(27); input.pop()
  expect(read()).toHaveLength(26); expect(read()[25]).toBeCloseTo(7,12)
  input[25].close+=26
  // EMA(12) incorporates the revision with alpha 2/13; EMA(26) seeds from its 26 values.
  expect(read()[25]).toBeCloseTo(10,12)
})

it('LANG-NAMESTYLE style-like indicator names stay callable and malformed postfix colors fail', () => {
  for(const name of ['ColorBand','COLORRED']) {
    const opts={auxiliaryFormulas:{[name]:'V:C;'}}
    expect(engine.evaluate(`X:"${name}.V"(); Y:${name}.V();`,bars,opts).outputs.map(o=>o.data)).toEqual([[2,5,3],[2,5,3]])
  }
  // A partially overriding provider is allowed to depend on the spelling offered by the parser.
  for (const name of ['ColorRed','DotLine','LineThick2']) {
    const seen:string[]=[]
    const ext:BuiltinIndicatorProvider={getLine:()=>undefined,callLine:(family,line,axis)=>{
      seen.push(family); return family===name && line==='V' ? axis.map(()=>7) : undefined
    }}
    const r=engine.evaluate(`X:"${name}.V"(); Y:${name} {layout state}\n .V();`,bars,{builtinIndicators:ext,auxiliaryFormulas:{[name]:'V:C;'}})
    expect(seen).toEqual([name,name]); expect(r.outputs.map(o=>o.data)).toEqual([[7,7,7],[7,7,7]])
  }
  expect(validateSource(api,'R:C\n COLORFACTOR;')).toMatchObject({ok:false,error:{kind:'parser',line:2,column:2}})
  expect(engine.evaluate('X:C COLOR00AAFF; Y:C COLORLIGREEN;',bars).outputs.map(o=>o.style?.color)).toEqual(['COLOR00AAFF','COLORLIGREEN'])
})

it('LANG-SCALAR positional scalar binding does not require a price bar', () => {
  const opts={auxiliaryFormulas:{Rate:helper}}
  expect(engine.evaluate('Local:=1+2; R:Rate.值(Local,-1); Default:Rate.值#DAY;',[],opts).outputs.map(o=>o.data)).toEqual([[],[]])
  expect(()=>engine.evaluate('R:Rate.值(C,1);',[],opts)).toThrow(/固定/)
  expect(()=>engine.evaluate('R:Rate.值(1/0,1);',[],opts)).toThrow(/有限/)
  expect(()=>engine.evaluate('R:Rate.值(99,1);',[],opts)).toThrow(/范围/)
})
