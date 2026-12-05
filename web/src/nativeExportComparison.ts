/** Local, daily TDX screen exports. Never fetch a substitute bar or fill an absent output with zero. */
import type { Bar } from './api'
import { FormulaEngine } from './formula-engine/FormulaEngine'
import type { FormulaDialect } from './formula-engine/types/MarketData'
import { visitFormulaNodes, type FormulaParameterDefinition } from './formula-engine/parameters'
import { isExpressionStatement, isFunctionCall, isIdentifier, isOutputDeclaration, isPeriodReference } from './formula-engine/parser/ast/nodes'
import { isDrawingEventFunction } from './formula-engine/interpreter/functions'
import { plotTimestamp, projectPlot } from './formulaPlot'

export const MAX_EXPORT_BYTES = 2 * 1024 * 1024
const MAX_ROWS = 2000, MAX_COLUMNS = 256
const decimal = /^[+-]?\d+(?:\.\d+)?$/
export interface ScreenExport { code:string; headers:string[]; rows:string[][]; bars:Bar[] }
export interface ExportDraft { name:string; source:string; dialect:FormulaDialect; parameters:{name:string;min:number|'';max:number|'';defaultValue:number|'';trial?:number|''}[] }
export interface ExportBasis {code:string;market?:string;terminalVersion?:string;period:string;adjustment:string;seed:string;nativeParameters:string;digits:string;flagMode:string;confirmed:boolean}
export type DifferenceKind = 'numeric'|'missing'|'condition'
export interface Difference {kind:DifferenceKind; index:number; date:string; line:string; native:string|null; calculated:number|boolean|null}
export function decodeScreenExport(bytes:Uint8Array):string {
  if(bytes.length>MAX_EXPORT_BYTES) throw new Error('文件超过 2 MiB；请缩短同一次导出的窗口。')
  try { return new TextDecoder('utf-8',{fatal:true}).decode(bytes) }
  catch { try { return new TextDecoder('gb18030',{fatal:true}).decode(bytes) } catch { throw new Error('文件编码不是 UTF-8 或可识别的通达信 GB 系列文本。') } }
}
const cells=(line:string)=>line.split('\t').map(s=>s.trim())
function dateKey(raw:string){
  const m=/^(\d{4})\/(\d{2})\/(\d{2})$/.exec(raw); if(!m) throw new Error(`日期格式不符：${raw.slice(0,24)}`)
  const key=m.slice(1).join('-'), t=plotTimestamp(key); if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==key) throw new Error(`无效日期：${key}`)
  return key
}
export function parseScreenExport(text:string): ScreenExport {
  if(text.length>MAX_EXPORT_BYTES) throw new Error('导出文本过大。')
  // Leave trailing tabs intact: the last real output may itself be null.
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/).filter(l=>l.trim()!=='');
  const code=lines[0]?.trim().match(/^[^\t()（）]+\s*[(（](\d{6})[)）]$/)?.[1]
  if(!code) throw new Error('找不到含六位证券代码的通达信屏幕导出题头。')
  if(!lines[1] || !/^#\s*数据来源\s*[:：]\s*通达信$/.test(lines.at(-1)!.trim())) throw new Error('缺少表头或通达信数据来源尾注。')
  const headers=cells(lines[1]);if(headers.at(-1)==='') headers.pop()
  if(headers[0]!=='时间'||headers.lastIndexOf('时间')!==0||headers.length>MAX_COLUMNS||headers.some(h=>!h))throw new Error('时间列、表头或列数不符合屏幕导出格式。')
  const market=(name:string,required=true)=>{const at=headers.indexOf(name);if(at<0 && required || at>=0 && headers.lastIndexOf(name)!==at)throw new Error(`缺少或重复行情列：${name}`);return at}
  const [o,h,l,c,v]=['开盘','最高','最低','收盘','成交量'].map(h=>market(h)),amt=market('成交额',false)
  const body=lines.slice(2,-1);if(!body.length||body.length>MAX_ROWS)throw new Error(`需 1 至 ${MAX_ROWS} 根同次导出的日 K。`)
  const rows:string[][]=[],bars:Bar[]=[]
  for(const line of body){
    const row=cells(line);if(row.length===headers.length+1&&row.at(-1)==='')row.pop()
    if(row.length!==headers.length)throw new Error(`第 ${rows.length+1} 条行情的列数与表头不同。`)
    const date=dateKey(row[0]);if(bars.length && date<=bars.at(-1)!.date)throw new Error(`日期重复或不递增：${date}；不替原件排序。`)
    function field(i:number){const s=row[i];if(!decimal.test(s)||!Number.isFinite(Number(s)))throw new Error(`${date} 行情字段 ${headers[i]} 缺失或不是有限数。`);return Number(s)}
    const bar={date,open:field(o),high:field(h),low:field(l),close:field(c),volume:field(v),amount:amt<0||!row[amt]?NaN:field(amt)}
    if(bar.high<Math.max(bar.open,bar.close,bar.low)||bar.low>Math.min(bar.open,bar.close)||bar.volume<0)throw new Error(`${date} 的量价范围不成立。`)
    rows.push(row);bars.push(bar)
  }
  return {code,headers,rows,bars}
}
// Compare decimal identities before IEEE-754 conversion can collapse different literals.
function canonicalDecimal(text:string){
  const [whole,frac='']=text.replace(/^[+-]/,'').split('.'), integer=whole.replace(/^0+/,'')||'0', tail=frac.replace(/0+$/,'')
  return (text.startsWith('-')&&(integer!=='0'||tail)?'-':'')+integer+(tail?'.'+tail:'')
}
// Exact rational for a finite binary64 multiplied by an integer. The buffer is scratch for this synchronous read.
const floatBits=new DataView(new ArrayBuffer(8))
function scaledBinary64(value:number, factor:bigint):[bigint,bigint] {
  if(value===0)return [0n,1n]
  floatBits.setFloat64(0,Math.abs(value));const bits=floatBits.getBigUint64(0),biased=Number(bits>>52n)
  const mantissa=(bits&((1n<<52n)-1n))+(biased===0?0n:1n<<52n),shift=BigInt((biased||1)-1023-52)
  const scaled=(value<0?-mantissa:mantissa)*factor
  return shift>=0n?[scaled<<shift,1n]:[scaled,1n<<(-shift)]
}
/** Accept the user's ordinary decimal spelling, or the exact decimal expansion of the binary64 value.
 * Number(raw) alone would also accept a different external decimal that happens to round to it. */
function sameParameter(raw:string|undefined,value:number):boolean {
  if(raw===undefined || !Number.isFinite(value) || Number(raw)!==value)return false
  // Compare shortest spellings as integer digits times a power of ten (including JS exponential notation).
  const signature=(text:string)=>{const [mant,exp='0']=text.toLowerCase().replace(/^[-+]/,'').split('e'),[int,frac='']=mant.split('.')
    const digits=(int+frac).replace(/^0+/,'');if(!digits)return '0';const sig=digits.replace(/0+$/,'');return sig+'e'+(Number(exp)-frac.length+digits.length-sig.length)}
  if(signature(raw)===signature(String(value)))return true
  // Some dyadic values have an exact printed decimal longer than the shortest round-trip spelling.
  const [whole,fraction='']=raw.replace(/^-/,'').split('.');if(fraction.length>1074)return false
  const [num,den]=scaledBinary64(Math.abs(value),10n**BigInt(fraction.length))
  return num===BigInt(whole+fraction)*den
}
function parameters(draft:ExportDraft,native:string){
  const expected=new Map<string,string>(); const text=native.trim();
  if(text!=='无')for(const pair of text.split(/[,，;]/)){
    const m=/^\s*([^\s=,，;]+)\s*=\s*([+-]?\d+(?:\.\d+)?)\s*$/.exec(pair), key=m?.[1].toUpperCase()
    if(!m||!key||expected.has(key)||!Number.isFinite(+m[2]))throw new Error('原生参数应填「无」或 N=5,M=10；不得留空或重复。');expected.set(key,canonicalDecimal(m[2]))
  }
  const overrides:Record<string,number>=Object.create(null),definitions:FormulaParameterDefinition[]=[]
  for(const {name:raw,min,max,defaultValue,trial} of draft.parameters){
    const name=raw.trim(), key=name.toUpperCase();if(!name||min===''||max===''||defaultValue==='')throw new Error('草稿参数声明不完整。')
    definitions.push({name,min,max,defaultValue});const effective=trial===''||trial===undefined?defaultValue:trial
    if(!sameParameter(expected.get(key),effective))throw new Error(`原生参数与草稿试算值不一致：${name}`);expected.delete(key);if(trial!==''&&trial!==undefined)overrides[name]=trial
  }
  if(expected.size)throw new Error('原生参数与草稿的参数名不一致。')
  return {parameters:definitions,parameterOverrides:overrides}
}
/** `a` is the validated original print (trailing zeros define its quantum). Never round either interval endpoint. */
export function printedDifference(a:string|null,b:number|null):'missing'|'numeric'|null {
  if(a===null || b===null)return a===null && b===null ? null : 'missing'
  if(!Number.isFinite(b))return 'numeric'
  const point=a.indexOf('.'),digits=point<0?0:a.length-point-1
  const center=BigInt(a.replace('.','')), [num,den]=scaledBinary64(b,2n*10n**BigInt(digits))
  // abs(b - center / 10^digits) <= 1 / (2 * 10^digits), including both exactly representable ties.
  const delta=num-2n*center*den
  return delta < -den || delta > den ? 'numeric' : null
}
export function compareScreenExport(file:ScreenExport,draft:ExportDraft,basis:ExportBasis){
  if(!basis.confirmed)throw new Error('请先在通达信核对本次导出的口径。')
  if(basis.code.trim()!==file.code)throw new Error('原生证券代码与文件题头不同。')
  if(basis.period!=='1D')throw new Error('当前仅对照已确认的日线导出。')
  if(!['forward','raw'].includes(basis.adjustment))throw new Error('需确认前复权或不复权口径。')
  if(basis.seed!==file.bars[0].date)throw new Error('暖机首日须等于本表首日；有更早历史参与计算时，请连同暖机行情重导。')
  if(!/^[0-6]$/.test(basis.digits))throw new Error('请确认具名输出的打印小数位（0 至 6）。')
  if(draft.dialect!=='tdx-a-share-v1')throw new Error('请在编辑器选择通达信 A 股 v1 口径。')
  if(!draft.source.trim()||draft.source.length>20000)throw new Error('草稿源码不能为空或超过 20000 字符。')
  const name=draft.name.trim();if(!name)throw new Error('草稿名称须与原表指标前缀一致。')
  const venue=basis.market??''
  if(venue!=='' && !['sh','sz','bj'].includes(venue))throw new Error('证券市场无效，请按原终端核对。')
  // The title identifies a code, not its venue or name history. No directory or other market data is consulted.
  const options={...parameters(draft,basis.nativeParameters), dialect:draft.dialect,seriesTimeframe:'1D' as const,contextMode:'standalone' as const,
    ...(venue?{stockContext:{code:file.code,market:venue,name:'',industry:null}}:{})}
  const effectiveParameters=options.parameters.map(({name,defaultValue})=>({name,value:options.parameterOverrides[name]??defaultValue}))
  const named=new Map<string,number>(),flags:number[]=[];const prefix=name+'.'
  file.headers.forEach((h,i)=>{if(!h.startsWith(prefix))return;const label=h.slice(prefix.length);if(!label){flags.push(i);return}if(named.has(label))throw new Error(`重复具名输出列：${label}`);named.set(label,i)})
  if(!named.size)throw new Error(`没有 ${name} 的具名输出列。请核对公式名称。`)
  const digits=Number(basis.digits),tolerance=0.5*10**-digits,printed=new RegExp(digits?`^[+-]?\\d+\\.\\d{${digits}}$`:'^[+-]?\\d+$')
  const mapped=basis.flagMode==='stickline';if(!mapped && basis.flagMode!=='none')throw new Error('无名列的条件口径不明。')
  for(const [i,row] of file.rows.entries()){
    for(const [label,col] of named){const s=row[col];if(!s)continue
      if(!printed.test(s)||!Number.isFinite(+s))throw new Error(`${file.bars[i].date} ${label} 不是声明的 ${digits} 位打印数，也不是空值。`)
      if(Math.abs(+s)*Number.EPSILON>=tolerance)throw new Error(`${file.bars[i].date} ${label} 超过可区分该打印精度的数值范围。`)
    }
    if(mapped && flags.some(j=>!decimal.test(row[j])||!['0','1'].includes(canonicalDecimal(row[j]))))throw new Error(`${file.bars[i].date} 无名条件列有非 0/1 或缺失值；请检查映射。`)
  }
  const engine=new FormulaEngine(), src=draft.source.trim(), ast=engine.parse(src);let drawingCalls=0
  const declared=new Set<string>();for(const n of ast.body){if(isOutputDeclaration(n)){if(declared.has(n.name))throw new Error(`草稿重复输出名：${n.name}`);declared.add(n.name)}}
  const missingAmount=file.bars.some(b=>!Number.isFinite(b.amount))
  visitFormulaNodes(ast.body,node=>{
    if(isPeriodReference(node))throw new Error('本次导出只核对单式日线，不读取辅助公式或跨周期历史。')
    if(!isIdentifier(node)&&!isFunctionCall(node))return;const field=node.name.toUpperCase()
    if(['TIME','TIME2','TIMESTAMP','HOUR','MINUTE','SECOND'].includes(field))throw new Error(`日线日期不能证明盘中时钟：${field}`)
    if(missingAmount && (field==='AMO'||field==='AMOUNT'))throw new Error('本表缺成交额；不以零或量价乘积代替。')
    if(['TRADABLESHARES','ADVANCE','DECLINE'].includes(field))throw new Error(`同次导出中未提供 ${field} 的原生行情。`)
    if(isFunctionCall(node)&&isDrawingEventFunction(field)) drawingCalls++
  })
  const standaloneSticks=ast.body.filter(n=>isExpressionStatement(n)&&isFunctionCall(n.expression)&&n.expression.name.toUpperCase()==='STICKLINE').length
  if(mapped && (!flags.length||standaloneSticks!==flags.length||drawingCalls!==standaloneSticks))throw new Error('条件列须与无名的独立 STICKLINE 语句逐项对应；其他映射不比较。')
  const dates=file.bars.map(b=>plotTimestamp(b.date));const market=file.bars.map(b=>{const [y,m,d]=b.date.split('-').map(Number);return {open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume,...(Number.isFinite(b.amount)?{amount:b.amount}:{}),timestamp:new Date(y,m-1,d).getTime()}})
  const deps=engine.inspectDependencies(src,options,undefined,market.at(-1));const missing=deps.items.find(item=>item.state!=='available')
  if(missing){
    if(!venue && (missing.field==='FINANCE(3)'||missing.field==='CODELIKE'))throw new Error(`${missing.field} 需要证券身份；请按原终端核对证券市场，不从六位代码猜测。`)
    throw new Error(`${missing.field}：${missing.reason}；不补外部数据。`)
  }
  if(!deps.complete)throw new Error('依赖未能完整核对，不提供逐柱结论。')
  const value=engine.evaluate(src,market,options)
  for(const out of value.outputs){const index=out.data.findIndex(n=>n===Infinity||n===-Infinity);if(index!==-1)throw new Error(`${file.bars[index].date} ${out.name} 数值溢出，不把无穷当空值。`)}
  const plot=projectPlot(value,dates,dates.length), outputs=new Map(plot.outputs.map(o=>[o.name,o.data]))
  if(named.size!==outputs.size || plot.outputs.length!==outputs.size || [...named.keys()].some(k=>!outputs.has(k)) || [...outputs.values()].some(line=>line.length!==dates.length))throw new Error('原表具名输出列与草稿输出名称或长度不同；不按列序猜配。')
  const counts:Record<DifferenceKind,number>={numeric:0,missing:0,condition:0},firstByKind:Partial<Record<DifferenceKind,Difference>>={};let first:Difference|null=null,matchingBars=0
  const fired=new Set((value.drawings??[]).filter(e=>e.function==='STICKLINE').map(e=>e.barIndex)),conditions=mapped?{native:0,calculated:0}:null
  const names=[...named.keys()], columns=names.map(k=>named.get(k)!),series=names.map(k=>outputs.get(k)!)
  const tallies=names.map(name=>({name,finitePairs:0,emptyPairs:0,numericDifferences:0,missingDifferences:0,firstIndex:null as number|null}))
  for(const [i,row] of file.rows.entries()){
    let same=true
    const record=(kind:DifferenceKind,line:string,native:Difference['native'],calculated:Difference['calculated'])=>{const diff={kind,index:i,date:file.bars[i].date,line,native,calculated};counts[kind]++;firstByKind[kind]??=diff;first??=diff}
    for(const [k,col] of columns.entries()){
      const s=row[col]||null,b=series[k][i],kind=printedDifference(s,b)
      const line=tallies[k]
      if(s!==null&&b!==null)line.finitePairs++
      if(s===null&&b===null)line.emptyPairs++
      if(kind){
        same=false;line.firstIndex??=i
        if(kind==='numeric')line.numericDifferences++;else line.missingDifferences++
        record(kind,line.name,s,b)
      }
    }
    if(same)matchingBars++
    if(conditions){const a=flags.some(c=>+row[c]===1),b=fired.has(i);if(a)conditions.native++;if(b)conditions.calculated++;if(a!==b)record('condition','条件日期',a?'触发':'未触发',b)}
  }
  const lineEvidence=tallies.map(line=>({...line,status:line.firstIndex!==null ? 'different' as const : line.finitePairs ? 'within-precision' as const : 'empty-only' as const}))
  const finitePairs=tallies.reduce((n,l)=>n+l.finitePairs,0),emptyPairs=tallies.reduce((n,l)=>n+l.emptyPairs,0)
  return {names,columns,series,plot,flags:mapped?flags:[],fired,dates,matchingBars,finitePairs,emptyPairs,lineEvidence,effectiveParameters,counts,conditions,first:first as Difference|null,firstByKind,tolerance}
}
export type Comparison = ReturnType<typeof compareScreenExport>
