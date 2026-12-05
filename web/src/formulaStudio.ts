import type { Bar, FormulaEvaluationResult, FormulaPreviewContext, FormulaValidationError, Timeframe } from './api'
import { FormulaEngine } from './formula-engine/FormulaEngine'
import { isIdentifier, isOutputDeclaration } from './formula-engine/parser/ast/nodes'
import type { MacdPoint } from './indicators'
import { plotTimestamp } from './formulaPlot'

export const STUDIO_LIMIT = 120
export type PreviewResult = Extract<FormulaEvaluationResult, {ok:true}>
export interface StudioBar { ordinal:number; timestamp:number; bar:Bar; macd:MacdPoint }
export function buildStudioWindow(bars:readonly Bar[], reference:(all:readonly Bar[])=>MacdPoint[]): StudioBar[] {
  const macd = reference(bars), first = Math.max(0, bars.length-STUDIO_LIMIT)
  return bars.slice(first).map((bar,i) => ({bar,ordinal:first+i+1,timestamp:plotTimestamp(bar.date),macd:macd[first+i]}))
}

/** plotTimestamp identifies the plotted period (not necessarily the formula-calendar timestamp). */
export function matchesStudioAxis(result:PreviewResult, tail:readonly StudioBar[], period:Timeframe, count:number):boolean {
  if (!tail.length || result.dataSource.kind !== 'training' || result.dataSource.timeframe !== period ||
      result.dataSource.calculationBars !== count || result.bars.length !== tail.length ||
      result.outputs.some(line=>line.data.length!==tail.length)) return false
  if (!result.bars.every((b,i) => b.date===tail[i].bar.date && b.plotTimestamp===tail[i].timestamp &&
      b.up===(tail[i].bar.close>=tail[i].bar.open))) return false
  const stamps=new Set(tail.map(b=>b.timestamp))
  return stamps.size===tail.length && result.drawings.every(d=>stamps.has(d.timestamp))
}

/** Old blind sessions have no masked calendar. Until the engine can enforce that boundary, admit only
 * direct price/volume reads. No calls, helper references, parameters or date-bearing expressions. */
const disclosedFields=new Set(['OPEN','HIGH','LOW','CLOSE','O','H','L','C','VOL','V','VOLUME','AMOUNT'])
export function studioInputBlock(context:FormulaPreviewContext,source:string):string|null {
  if(!context.hasFrozenHistory) return '本局没有可核验的不可变行情快照。保留已加载行情，不叠加草稿；请在有快照的新训练中试算。'
  const at=context.observation
  if(at.status==='running' && at.blind && at.currentDate===null && at.randomMode===null){
    try {
      const ast=new FormulaEngine().parse(source.trim())
      if(ast.body.length && ast.body.every(node=>isOutputDeclaration(node) && isIdentifier(node.value) &&
        disclosedFields.has(node.value.name.toUpperCase()) && !Object.keys(node.style??{}).length)) return null
    } catch { /* validation owns parse diagnostics; an unproven expression cannot enter blind evaluation */ }
    return '存量盲训没有可用于公式的遮蔽日历。本步仅试算直接量价读数；复杂草稿和辅助公式请在非盲训练中核对。'
  }
  return null
}

export interface SourceLocation { line:number; column:number; offset:number }
/** validateSource strips BOM/outer whitespace. Translate its 1-based UTF-16 locations back into the native textarea (LF). */
export function sourceLocation(raw:string, error?:FormulaValidationError): SourceLocation|null {
  if (!error || error.kind==='runtime' || !Number.isInteger(error.line) || !Number.isInteger(error.column)) return null
  const line=error.line!, col=error.column!, text=raw.replace(/\r\n?/g,'\n'), trimmed=text.trim(), lines=trimmed.split('\n')
  if (!trimmed || line<1 || line>lines.length || col<1 || col>lines[line-1].length+1) return null
  let offset=text.length-text.trimStart().length+col-1
  for(let i=0;i<line-1;i++) offset+=lines[i].length+1
  const prefix=text.slice(0,offset)
  return {line:prefix.split('\n').length,column:offset-prefix.lastIndexOf('\n'),offset}
}
