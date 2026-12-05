/** Data and rendering requirements of the formula, never values from the security or the OS clock. */
import type { FormulaEvaluationOptions, BuiltinIndicatorProvider, PeriodSuffix } from './crossPeriod';
import { AUXILIARY_REFERENCE_DEPTH_LIMIT, normalizeAuxiliaryFormulas } from './crossPeriod';
import { MARKET_CONTEXT_BARE_FUNCTIONS, alignIndexField, industryIndexFields, finance3Type, type StockContext } from './marketContext';
import type { FormulaTimeframe, MarketData } from './types/MarketData';
import { isBinaryExpression, isConditionalExpression, isUnaryExpression, isExpressionStatement, isFunctionCall, isIdentifier, isNumberLiteral, isOutputDeclaration, isPeriodReference, isVariableDeclaration, type Program, type ASTNode } from './parser/ast/nodes';
import { type FormulaParameterDefinition } from './parameters';
import { builtinBareLine } from './builtinIndicators';
import { isDrawingEventFunction } from './interpreter/functions';

export type ContextMode = 'provided' | 'standalone' | 'training' | 'masked' | 'replay';
export interface DependencyItem {
  field: string; axis: FormulaTimeframe; origin: 'root' | 'helper'; kind: 'data' | 'drawing';
  state: 'available' | 'unavailable' | 'unsupported' | 'unverified' | 'undetermined';
  purpose: string; source: string; reason: string;
}
export interface DependencyReport { items: DependencyItem[]; firstMissing: string | null; complete: boolean }
export class MissingFormulaDependency extends Error {
  constructor(readonly field: string, message: string) { super(message); this.name = 'MissingFormulaDependency'; }
}
export function readDependency<T>(field: string, read: () => T): T {
  try { return read(); } catch (e) {
    if (e instanceof MissingFormulaDependency) throw e;
    throw new MissingFormulaDependency(field, e instanceof Error ? e.message : String(e));
  }
}
const block = new Map<string, [string, (s: StockContext) => unknown]>([
  ['HYBLOCK',['行业',s=>s.industry?.name]], ['DYBLOCK',['地域',s=>s.regionName]],
  ['GNBLOCK',['概念',s=>s.conceptName]], ['FGBLOCK',['风格',s=>s.styleName]],
]);
const pending = new Map<string,[string,string,string]>([
  ['FROMOPEN',['开盘后经过的分钟','盘中交易时钟','日、周、月 K 不包含盘中时钟']],
  ['TOTALFZNUM',['交易时长','当日交易时段表','尚未接入带日期的交易时段']],
  ['DYNAINFO',['即时行情','同一观察时点的盘口','未接入历史盘口，不能用现时报价代替']],
  ['ZSBLOCK',['所属指数','有生效日期的成员表','未接入历史指数归属']],
  ['INBLOCK',['板块成员判断','有生效日期的成员表','未接入历史成员关系']],
  ['ZTPRICE',['计算涨停价','价格与涨跌幅参数、最小价位规则','尚未实现该价格函数']],
  ['DTPRICE',['计算跌停价','价格与涨跌幅参数、最小价位规则','尚未实现该价格函数']],
  ['DRAWTEXT_FIX',['固定位置文字','窗格比例坐标与文字绘制','当前渲染器不支持固定位置文字']],
  ['DRAWNUMBER_FIX',['固定位置数字','窗格比例坐标与数字绘制','当前渲染器不支持固定位置数字']],
  ['HY_INDEXADV',['行业上涨家数','有当日涨跌家数的行业成分宽度','未接入板块宽度数据']],
  ['HY_INDEXDEC',['行业下跌家数','有当日涨跌家数的行业成分宽度','未接入板块宽度数据']],
]);
export const isPendingCapability = (name: string) => pending.has(name);
const known = new Set([...MARKET_CONTEXT_BARE_FUNCTIONS, ...pending.keys(), 'NAMELIKE', 'CODELIKE', 'FINANCE']);
const bare = new Set([...MARKET_CONTEXT_BARE_FUNCTIONS, 'FROMOPEN','TOTALFZNUM','ZSBLOCK']);

/** TDX training has no dated membership producer yet. A live directory is not evidence of an old affiliation.
 * Existing legacy calculations may still consume their directory; replay/masking deny identity for every dialect. */
export function observationContext(stock: StockContext | undefined, mode: ContextMode | undefined, strict: boolean): StockContext | undefined {
  if (!stock || mode === 'masked' || mode === 'replay') return undefined;
  // GET /context and old cached training rows use the code as a display label when the name is unknown.
  // Keep the display contract; neither NAMELIKE nor its capability report may consume that fallback.
  const label = stock.name?.trim() ?? '', name = label === stock.code ? '' : label;
  if (strict && mode === 'training') return { code:stock.code, market:stock.market, name, industry:null };
  return name === stock.name ? stock : {...stock,name};
}
function describe(field: string, axis: FormulaTimeframe, origin: DependencyItem['origin'], options: FormulaEvaluationOptions, strict: boolean, dialect: FormulaEvaluationOptions['dialect'], observedBar?: MarketData): DependencyItem {
  const mode=options.contextMode, ctx=observationContext(options.stockContext,mode,strict);
  const entry=(state:DependencyItem['state'],purpose:string,source:string,reason:string,kind:DependencyItem['kind']='data'):DependencyItem=>({field,axis,origin,kind,state,purpose,source,reason});
  const p=pending.get(field);
  if (p) return entry(field==='FROMOPEN'?'unavailable':'unsupported',...p,field.endsWith('_FIX')?'drawing':'data');
  if (field==='FINANCE(表达式)') return entry('undetermined','按编号取财务或证券字段','运行时的编号','源码不是字面编号；不推测其值');
  if (field.startsWith('FINANCE(') && field!=='FINANCE(3)') return entry('unsupported','按编号取财务或证券字段','与编号对应的时点数据及单位','该编号未实现，不能用现势报表或其他编号代替');
  const blocked=mode==='replay'?'录像不提供真实证券上下文':mode==='masked'?'盲训或随机训练不披露证券上下文':'本步未提供证券上下文';
  const membership=block.get(field), index=field.startsWith('HY_INDEX');
  if(membership || index) {
    const purpose=index?'行业指数日线':`${membership![0]}归属`, source=index?'归属成员表与指数日线':'板块成员目录';
    if(!ctx) return entry('unavailable',purpose,source,blocked);
    if(index&&axis!=='1D')return entry('unavailable',purpose,source,'行业指数仅支持日线，不把日值冒充周/月值');
    if(strict&&mode==='training')return entry('unavailable',purpose,source,'缺少有生效日期的历史归属，不以现势目录补算');
    if(!(index?ctx.industryIndexBars?.length:membership![1](ctx)))return entry('unavailable',purpose,source,'本次上下文没有提供该项数据');
    if (index) {
      if (!observedBar) return entry('undetermined',purpose,source,'未提供本步行情柱，无法核对日期与字段');
      const value = alignIndexField([observedBar],ctx.industryIndexBars!,industryIndexFields[field]!)[0];
      if (!Number.isFinite(value)) return entry('unavailable',purpose,source,'本步日期没有该指数数值；该柱留空，不阻断求值');
    }
    if(mode==='training')return entry('unverified',purpose,source,'旧方言可读取当前目录，不证明历史归属');
    return entry('available',purpose,source,index?'本步日期有该字段的日线数值':'已提供本次归属，不代表历史成员表');
  }
  const nativeBoard = field==='FINANCE(3)' && dialect==='tdx-a-share-v1';
  const source=nativeBoard?'本步证券身份与交易所股票号段':field==='NAMELIKE'?'本步证券名称':'本步证券代码';
  const purpose=field==='FINANCE(3)'?'证券品种类型':'证券前缀判断';
  if(!ctx)return entry('unavailable',purpose,source,blocked);
  if(field==='FINANCE(3)') {
    try { finance3Type(ctx,dialect); } catch {
      // A requirement describes the evidence that is missing, not the observed security itself.
      return entry('unavailable',purpose,source,nativeBoard?'无法由完整代码、市场与已核实的 A 股号段确认品种':'证券代码前缀不在旧方言的品种类型规则内');
    }
    return entry('available',purpose,source,nativeBoard?'已按 A 股号段核对通达信公开编号，非终端实测':'依旧方言的代码前缀约定');
  }
  const value=field==='NAMELIKE'?ctx.name:ctx.code;
  return value ? entry('available',purpose,source,'已提供本步身份字段') : entry('unavailable',purpose,source,'本步身份字段为空');
}

type IndicatorReference = { indicator: string; line: string; period: PeriodSuffix | null; called: boolean };
/** Both static consumers use the interpreter's catalog and declaration order. The RHS sees the old scope. */
export function visitScopedIndicatorNodes(ast: Program, parameters: readonly FormulaParameterDefinition[] | undefined,
  dialect: FormulaEvaluationOptions['dialect'], visit: (node: ASTNode, reference: IndicatorReference | undefined, shadowed: boolean) => void): void {
  const locals=new Set<string>(), params=new Set(parameters?.map(p=>p.name.toUpperCase()));
  for (const stmt of ast.body) {
    // Static field mentions survive inside a fixed argument, but its indicator calls do not run.
    // Iterate rather than recurse: formula nesting must not consume the JavaScript call stack.
    const stack: [ASTNode,boolean][]=[[stmt,true]];
    while (stack.length) {
      const [node,execution]=stack.pop()!;
      const shadowed=isIdentifier(node) && (locals.has(node.name) || params.has(node.name.toUpperCase()));
      const alias=isIdentifier(node) && !shadowed ? builtinBareLine(node.name) : undefined;
      const ref=isPeriodReference(node) ? {indicator:node.indicator,line:node.line,period:node.period,called:node.arguments!==undefined}
        : alias ? {indicator:alias[0],line:alias[1],period:null,called:false} : undefined;
      visit(node,execution ? ref : undefined,shadowed);
      if (isVariableDeclaration(node)||isOutputDeclaration(node)) stack.push([node.value,execution]);
      else if (isExpressionStatement(node)) stack.push([node.expression,execution]);
      else if (isBinaryExpression(node)) stack.push([node.left,execution],[node.right,execution]);
      else if (isUnaryExpression(node)) stack.push([node.operand,execution]);
      else if (isConditionalExpression(node)) stack.push([node.test,execution],[node.consequent,execution],[node.alternate,execution]);
      else if (isPeriodReference(node)) for(const arg of node.arguments??[]) stack.push([arg,false]);
      else if (isFunctionCall(node)) {
        const name=node.name.toUpperCase();
        node.arguments.forEach((arg,i) => stack.push([arg, execution && name!=='FINANCE' && name!=='FROMOPEN' &&
          !(name==='EMA' && dialect==='tdx-a-share-v1' && (node.arguments.length!==2 || i===1))]));
      }
    }
    if ((isOutputDeclaration(stmt)||isVariableDeclaration(stmt)) && (!isFunctionCall(stmt.value)||!isDrawingEventFunction(stmt.value.name))) locals.add(stmt.name);
  }
}

/** Mentions, not an execution prediction. Scope follows the evaluator; a provider-owned line is not a helper. */
export function collectDependencies(source:string, options:FormulaEvaluationOptions, parse:(s:string)=>Program, provider:BuiltinIndicatorProvider, observedBar?:MarketData):DependencyReport {
  const report:DependencyReport={items:[],firstMissing:null,complete:true};
  const items=new Map<string,DependencyItem[]>(), parsed=new Map<string,Program>(), expanded=new Set<string>(), active=new Set<string>();
  try {
    const helpers=normalizeAuxiliaryFormulas(options.auxiliaryFormulas);
    function visit(src:string, axis:FormulaTimeframe, strict:boolean, dialect:FormulaEvaluationOptions['dialect'], depth:number, parameters:FormulaEvaluationOptions['parameters']) {
      let ast=parsed.get(src); if(!ast){ast=parse(src);parsed.set(src,ast)}
      visitScopedIndicatorNodes(ast,parameters,dialect,(node,ref,shadowed)=>{
          if(ref) {
            const route=provider.routeLine?.(ref.indicator,ref.line,ref.called) ?? 'unknown';
            if(route==='owned'||route==='rejected')return;
            if(route==='unknown'){report.complete=false;return}
            const name=ref.indicator.toUpperCase(), helper=helpers?.get(name);
            if(helper===undefined || active.has(name) || depth>=AUXILIARY_REFERENCE_DEPTH_LIMIT){report.complete=false;return}
            const tf=ref.period==='WEEK'?'1W':ref.period==='MONTH'?'1M':axis;
            // A string helper declares no dialect; it is evaluated in the default dialect.
            const hd=typeof helper==='string'?undefined:helper.dialect, hs=strict||hd==='tdx-a-share-v1';
            const key=`${name}/${tf}/${hs}`;if(expanded.has(key))return;
            active.add(name);
            try{visit(typeof helper==='string'?helper:helper.source,tf,hs,hd,depth+1,typeof helper==='string'?undefined:helper.parameters);expanded.add(key)}catch{report.complete=false}finally{active.delete(name)}
            return;
          }
          if(!isFunctionCall(node)&&!isIdentifier(node))return;
          let field=node.name.toUpperCase(); if(!known.has(field))return;
          if(isIdentifier(node)&&(!bare.has(field)||(shadowed&&!(field==='FROMOPEN'&&dialect==='tdx-a-share-v1'))))return;
          if(field==='FINANCE'&&isFunctionCall(node)){const n=node.arguments[0]; field=`FINANCE(${n&&isNumberLiteral(n)?n.value:'表达式'})`}
          const item=describe(field,axis,depth?'helper':'root',options,strict,dialect,observedBar);
          const key=[field,axis,item.origin,item.state].join('/'), variants=items.get(key);
          if (!variants) items.set(key,[item]);
          else if (!variants.some(v=>v.source===item.source && v.reason===item.reason)) variants.push(item);
      });
    }
    visit(source,options.seriesTimeframe??'1D',options.dialect==='tdx-a-share-v1',options.dialect,0,options.parameters);
  }catch{report.complete=false}
  // Keep the existing UI/API row identity. Equal availability need not mean equal evidence:
  // two helpers with different dialects can legitimately report different bases on the same axis.
  report.items=[...items.values()].map(variants=>{
    if (variants.length===1) return variants[0];
    variants.sort((a,b)=>a.source.localeCompare(b.source,'zh') || a.reason.localeCompare(b.reason,'zh'));
    const join=(field:'source'|'reason')=>[...new Set(variants.map(v=>v[field]))].join('；');
    return {...variants[0],source:join('source'),reason:join('reason')};
  }).sort((a,b)=>a.field.localeCompare(b.field,'en')||a.axis.localeCompare(b.axis)||a.origin.localeCompare(b.origin)||a.state.localeCompare(b.state));
  return report;
}
