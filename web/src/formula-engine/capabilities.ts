/** Data and rendering requirements of the formula, never values from the security or the OS clock. */
import type { FormulaEvaluationOptions, BuiltinIndicatorProvider, PeriodSuffix } from './crossPeriod';
import { AUXILIARY_REFERENCE_DEPTH_LIMIT, normalizeAuxiliaryFormulas } from './crossPeriod';
import { MARKET_CONTEXT_BARE_FUNCTIONS, alignIndexField, crossSymbolFields, industryIndexFields, finance3Type, type StockContext } from './marketContext';
import type { FormulaTimeframe, MarketData } from './types/MarketData';
import { isBinaryExpression, isConditionalExpression, isCrossSymbolReference, isUnaryExpression, isExpressionStatement, isFunctionCall, isIdentifier, isNumberLiteral, isOutputDeclaration, isPeriodReference, isVariableDeclaration, type CrossSymbolReference, type Program, type ASTNode } from './parser/ast/nodes';
import { type FormulaParameterDefinition } from './parameters';
import { builtinBareLine } from './builtinIndicators';
import { IMPLEMENTED_FINANCE_IDS } from './financeIds';
import { isDrawingEventFunction } from './interpreter/functions';
import { BlankableStatementError, FormulaUsageError } from './statementFailures';

export type ContextMode = 'provided' | 'standalone' | 'training' | 'masked' | 'replay';
export interface DependencyItem {
  field: string; axis: FormulaTimeframe; origin: 'root' | 'helper'; kind: 'data' | 'drawing';
  state: 'available' | 'unavailable' | 'unsupported' | 'unverified' | 'undetermined';
  purpose: string; source: string; reason: string;
}
export interface DependencyReport { items: DependencyItem[]; firstMissing: string | null; complete: boolean }
export class MissingFormulaDependency extends BlankableStatementError {
  constructor(readonly field: string, message: string) { super(message); this.name = 'MissingFormulaDependency'; }
}
export function readDependency<T>(field: string, read: () => T): T {
  try { return read(); } catch (e) {
    // 已分类的失败原样上抛：数据缺项按行留空，用法错整条报错，都不再二次包装。
    if (e instanceof BlankableStatementError || e instanceof FormulaUsageError) throw e;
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
  // V14-FORMULA-10：行业指数自带的涨跌家数，本机 .day 无该字段；不做按成分股统计的近似实现。
  ['HY_INDEXADV',['行业指数上涨家数','行业指数自带的上涨家数','本机日线无该字段；不做按成分股统计的近似实现']],
  ['HY_INDEXDEC',['行业指数下跌家数','行业指数自带的下跌家数','本机日线无该字段；不做按成分股统计的近似实现']],
]);

/**
 * 现势数据（本机当前财务快照与板块成员表）能否用于本次求值。
 * 训练推进日（tdx 方言）、遮蔽与回放一律不得用现势数据补算历史时点——否则会把推进日之后的信息带进训练。
 */
export function allowsCurrentData(options: FormulaEvaluationOptions, strict: boolean): boolean {
  const mode = options.contextMode;
  if (mode === 'masked' || mode === 'replay') return false;
  return !(strict && mode === 'training');
}

/** 依赖报告与运行期共用的 pending 措辞（供解释器在裸标识符形态下给出人话错）。 */
export function pendingCapabilityReason(name: string): string | undefined {
  const entry = pending.get(name.toUpperCase());
  return entry ? `${entry[0]}（${entry[1]}）：${entry[2]}` : undefined;
}

/** V14-FORMULA-07：跨品种引用的依赖项。字段未实现按 unsupported 报，不静默当字符串。 */
function describeCrossSymbol(node: CrossSymbolReference, axis: FormulaTimeframe, origin: DependencyItem['origin'], options: FormulaEvaluationOptions): DependencyItem {
  const name = `"${node.market ? node.market.toUpperCase() : ''}${node.symbol}$${node.field}"`;
  const entry = (state: DependencyItem['state'], reason: string): DependencyItem => ({
    field: name, axis, origin, kind: 'data', state,
    purpose: '跨品种引用', source: '本机另一品种的日线', reason,
  });
  if (!crossSymbolFields[node.field.toUpperCase()]) {
    return entry('unsupported', `字段 ${node.field} 未实现：官方支持 OPEN/HIGH/LOW/CLOSE/VOL/AMOUNT/VOLINSTK 与指标输出线，本训练器只实现行情字段；「$字段#周期」组合官方未定义`);
  }
  if (!options.crossSymbolBars) return entry('unavailable', '本次求值未注入跨品种日线数据源');
  return entry('undetermined', '需运行期确认本机是否已下载该品种日线；缺失日期按日历日对齐留空');
}
/**
 * 引擎真正派发的函数名（interpreter/Interpreter.ts 的 visitFunctionCall 派发表、两张白名单表与市场上下文函数表）。
 * 未收录的名字在运行时会被引擎以「Unknown function」拒绝：依赖报告必须先把它列为缺项，而不是等运行时才失败。
 * 与解释器派发表的一致性由 server/test/formula-error-visibility-contract.test.ts 钉住（源码提取＋运行期口径双向核对）。
 * FROMOPEN 不在此列：它由 pending 表接管（已实现但日/周/月 K 没有盘中时钟）。
 */
export const ENGINE_FUNCTION_NAMES: readonly string[] = [
  'ABS', 'ACOS', 'ADVANCE', 'AMOUNT', 'ASIN', 'ATAN', 'AVEDEV', 'BACKSET',
  'BARSCOUNT', 'BARSLAST', 'BARSLASTCOUNT', 'BARSSINCE', 'BARSTATUS', 'BETA', 'BETWEEN', 'CCI', 'CEILING',
  'CLOSE', 'CODELIKE', 'CON2STR', 'CONST', 'COS', 'COST', 'COUNT', 'COVAR', 'CROSS',
  'CURRBARSCOUNT', 'DATE', 'DAY', 'DECLINE', 'DEVSQ', 'DMA', 'DOWNNDAY', 'DRAWBAND',
  'DRAWICON', 'DRAWKLINE', 'DRAWLINE', 'DRAWNULL', 'DRAWNUMBER', 'DRAWNUMBER_FIX', 'DRAWTEXT',
  'DRAWTEXT_FIX', 'DTPRICE', 'DYBLOCK', 'DYNCOUNT', 'DYNHHV', 'DYNLLV', 'DYNREF', 'DYNSUM', 'EMA',
  'EVERY', 'EXIST', 'EXISTR', 'EXP', 'FGBLOCK', 'FILTER', 'FILTERX', 'FINANCE', 'FLOOR',
  'FORCAST', 'FRACPART', 'GNBLOCK', 'HHV', 'HHVBARS', 'HIGH', 'HOUR', 'HYBLOCK',
  'HY_INDEXA', 'HY_INDEXC', 'HY_INDEXH', 'HY_INDEXL', 'HY_INDEXO', 'HY_INDEXV', 'IF', 'IFF',
  'IFN', 'INBLOCK', 'INTPART', 'ISLASTBAR', 'LAST', 'LLV', 'LLVBARS', 'LN', 'LOG',
  'LONGCROSS', 'LOW', 'LOWRANGE', 'LWINNER', 'MA', 'MAX', 'MEDIAN', 'MIN',
  'MINUTE', 'MOD', 'MONTH', 'MTM', 'NAMELIKE', 'NDAY', 'NOT', 'OBV', 'OPEN', 'PERIOD',
  'POLYLINE', 'POW', 'PSY', 'RANGE', 'REF', 'REFV', 'REFX', 'REFXV', 'RELATE',
  'ROC', 'ROUND', 'ROUND2', 'RSI', 'SAR', 'SIGN', 'SIN', 'SLOPE', 'SMA', 'SQRT',
  'STD', 'STDDEV', 'STDP', 'STICKLINE', 'STRCAT', 'SUM', 'SUMBARS', 'TAN',
  'TIME', 'TOPRANGE', 'TOTALBARSCOUNT', 'TR', 'UPNDAY', 'VALUEWHEN', 'VAR', 'VAR2STR', 'VARCAT', 'VARP',
  'VOL', 'WEEKDAY', 'WINNER', 'WMA', 'WR', 'YEAR', 'ZTPRICE',
]
const engineFunctions = new Set(ENGINE_FUNCTION_NAMES);
/** 引擎是否派发该函数名（大小写不敏感）。 */
export function isEngineFunction(name: string): boolean {
  return engineFunctions.has(name.toUpperCase())
}
export const isPendingCapability = (name: string) => pending.has(name);
const known = new Set([...MARKET_CONTEXT_BARE_FUNCTIONS, ...pending.keys(), 'NAMELIKE', 'CODELIKE', 'FINANCE', 'INBLOCK']);
const bare = new Set([...MARKET_CONTEXT_BARE_FUNCTIONS, 'FROMOPEN','TOTALFZNUM','ZSBLOCK','HY_INDEXADV','HY_INDEXDEC']);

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
  if (field.startsWith('FINANCE(') && field!=='FINANCE(3)') {
    const id = Number(field.slice('FINANCE('.length, -1));
    const purpose = '按编号取本机财务或证券字段', source = '本机财务数据快照（现势财报，非历史时点）';
    // 未实现的编号与数据源、现势闸门都无关：直接报 unsupported，不退化成 unavailable。
    if (!IMPLEMENTED_FINANCE_IDS.includes(id)) return entry('unsupported', purpose, source, '该编号未实现（本训练器只实现 FINANCE(3) 与本机财务快照已核对的编号），不能用其他编号或现势报表代替');
    if (!allowsCurrentData(options, strict)) return entry('unavailable', purpose, source, '缺少有生效日期的历史财务数据，不以现势报表补算（会带入推进日之后的信息）');
    if (!options.financeValue) return entry('unavailable', purpose, source, '本次求值未注入本机财务数据源');
    const value = options.financeValue(id);
    return value === undefined
      ? entry('unsupported', purpose, source, '该编号未实现或本机财务数据缺该证券/字段，不能用其他编号或现势报表代替')
      : entry('available', purpose, source, '已按本机财务快照取值（现势财报；官方序列型编号在此为常量序列）');
  }
  if (field==='INBLOCK') {
    const purpose = '板块成员判断', source = '本机板块成员表（现势归属，非历史时点）';
    if (!allowsCurrentData(options, strict)) return entry('unavailable', purpose, source, '缺少有生效日期的历史成员表，不以现势目录补算');
    if (!options.blockNames) return entry('unavailable', purpose, source, '本次求值未注入本机板块成员表');
    return entry('available', purpose, source, '已按本机板块成员表判断（现势归属；官方要求板块名准确）');
  }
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

/**
 * 引擎未派发的函数：不是数据缺项，而是「引擎未实现该函数或拼写有误」。
 * 与 pending 表的数据来源类措辞分开，报告里能一眼分清两种缺口。
 */
function describeUnknownFunction(field: string, axis: FormulaTimeframe, origin: DependencyItem['origin']): DependencyItem {
  return { field, axis, origin, kind: 'data', state: 'unsupported',
    purpose: '公式调用了该函数', source: '引擎函数派发表', reason: '引擎未实现该函数或拼写有误' };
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
  function add(item:DependencyItem):void {
    const key=[item.field,item.axis,item.origin,item.state].join('/'), variants=items.get(key);
    if (!variants) items.set(key,[item]);
    else if (!variants.some(v=>v.source===item.source && v.reason===item.reason)) variants.push(item);
  }
  try {
    const helpers=normalizeAuxiliaryFormulas(options.auxiliaryFormulas);
    function visit(src:string, axis:FormulaTimeframe, strict:boolean, dialect:FormulaEvaluationOptions['dialect'], depth:number, parameters:FormulaEvaluationOptions['parameters']) {
      let ast=parsed.get(src); if(!ast){ast=parse(src);parsed.set(src,ast)}
      visitScopedIndicatorNodes(ast,parameters,dialect,(node,ref,shadowed)=>{
          if (isCrossSymbolReference(node)) {
            add(describeCrossSymbol(node,axis,depth?'helper':'root',options));
            return;
          }
          if(ref) {
            const route=provider.routeLine?.(ref.indicator,ref.line,ref.called) ?? 'unknown';
            if(route==='owned'||route==='rejected')return;
            if(route==='unknown'){report.complete=false;return}
            const name=ref.indicator.toUpperCase(), helper=helpers?.get(name);
            if(helper===undefined || active.has(name) || depth>=AUXILIARY_REFERENCE_DEPTH_LIMIT){report.complete=false;return}
            const tf=ref.period==='WEEK'?'1W':ref.period==='MONTH'?'1M':axis;
            const hd=typeof helper==='string'?undefined:helper.dialect, hs=strict||hd==='tdx-a-share-v1';
            const key=`${name}/${tf}/${hs}`;if(expanded.has(key))return;
            active.add(name);
            try{visit(typeof helper==='string'?helper:helper.source,tf,hs,hd,depth+1,typeof helper==='string'?undefined:helper.parameters);expanded.add(key)}catch{report.complete=false}finally{active.delete(name)}
            return;
          }
          if(!isFunctionCall(node)&&!isIdentifier(node))return;
          let field=node.name.toUpperCase();
          // 引擎未派发的函数：运行时才会以「Unknown function」失败，报告必须先写清楚缺的是什么。
          if(isFunctionCall(node)&&!isEngineFunction(field)&&!pending.has(field)){
            add(describeUnknownFunction(field,axis,depth?'helper':'root'));
            return;
          }
          if(!known.has(field))return;
          if(isIdentifier(node)&&(!bare.has(field)||(shadowed&&!(field==='FROMOPEN'&&dialect==='tdx-a-share-v1'))))return;
          if(field==='FINANCE'&&isFunctionCall(node)){const n=node.arguments[0]; field=`FINANCE(${n&&isNumberLiteral(n)?n.value:'表达式'})`}
          add(describe(field,axis,depth?'helper':'root',options,strict,dialect,observedBar));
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
