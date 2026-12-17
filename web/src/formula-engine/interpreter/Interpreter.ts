import {
  Program,
  Statement,
  Expression,
  VariableDeclaration,
  OutputDeclaration,
  ExpressionStatement,
  BinaryExpression,
  UnaryExpression,
  FunctionCall,
  Identifier,
  NumberLiteral,
  StringLiteral,
  PeriodReference,
  BinaryOperator,
  UnaryOperator,
  NodeType,
  DrawingStyle,
  CrossSymbolReference,
  isExpressionStatement, isVariableDeclaration, isOutputDeclaration,
  isIdentifier, isBinaryExpression, isUnaryExpression,
} from '../parser/ast/nodes';
import { DrawingEvent } from '../types/FormulaResult';
import { ExecutionContext } from './Context';
import * as functions from './functions';
import * as marketDataFunctions from './functions/marketData';
import * as datetimeFunctions from './functions/datetime';
import * as periodFunctions from './functions/period';
import { isPendingCapability, MissingFormulaDependency, pendingCapabilityReason, readDependency } from '../capabilities';
import { attachStatementPosition, isBlankableStatementFailure, runtimeFailureReason } from '../runtimeFailures';
import { BlankableStatementError } from '../statementFailures';
import { activeProprietaryEntries } from '../proprietaryDataLists';

/**
 * V14-FORMULA-10：专有数据名单里本机取不到的函数名 → 一句话原因。
 * 名单动态读引擎实现集（activeProprietaryEntries）：引擎实现某个名字后，它自动不再提示、也不再留空。
 */
let proprietaryReasons: Map<string, string> | null = null;
function proprietaryReasonOf(name: string): string | undefined {
  if (!proprietaryReasons) {
    proprietaryReasons = new Map(activeProprietaryEntries().map(entry => [entry.name.toUpperCase(), entry.detail]));
  }
  return proprietaryReasons.get(name.toUpperCase());
}
import { tdxEMA, tdxMA } from './functions/math';
import { referencedHistory } from './functions/reference';
import { variableWindow } from './functions/variableWindow';
import * as patternFunctions from './functions/pattern';
import * as chipFunctions from './functions/chip';
import * as technicalFunctions from './functions/technical';
import * as statisticsFunctions from './functions/statistics';
import * as tdxAligned from './functions/tdxAligned';
import {
  MarketData,
} from '../types/MarketData';
import {
  BuiltinIndicatorProvider,
  CrossPeriodResolver,
  PeriodSuffix, referenceAxisGap,
  broadcastReferenceLine,
  createDefaultBuiltinIndicatorProvider,
} from '../crossPeriod';
import {
  MARKET_CONTEXT_BARE_FUNCTIONS,
  StockContext,
  alignIndexField, crossSymbolFields, industryIndexFields, localDateKey,
  finance3Type,
  constantSeries,
  evaluateBareMarketContext,
  marketBlockName,
  prefixMatchSeries,
  requireIndexBars,
} from '../marketContext';

import { builtinBareLine } from '../builtinIndicators';
import { IMPLEMENTED_FINANCE_IDS } from '../financeIds';

const marketFieldsWithReader = new Map(marketDataFunctions.getAllMarketDataFunctions().map(field => [field.name, field]));

/** 语句起始位置（解析器记录；旧 AST 无位置时为 undefined）。 */
function statementLocationOf(statement: Statement): { line: number; column: number } | undefined {
  return (statement as { location?: { line: number; column: number } }).location;
}

/** 语句声明的名字（变量/输出行）；表达式语句没有声明名。 */
function declaredNameOf(statement: Statement): string | null {
  if (statement.type === NodeType.VariableDeclaration || statement.type === NodeType.OutputDeclaration) {
    return (statement as VariableDeclaration | OutputDeclaration).name;
  }
  return null;
}

/** 诊断里指代这条语句的名字：声明名优先，其次是表达式语句的函数名。 */
function statementLabelOf(statement: Statement): string {
  const declared = declaredNameOf(statement);
  if (declared) return declared;
  if (statement.type === NodeType.ExpressionStatement) {
    const expression = (statement as ExpressionStatement).expression;
    if (expression.type === NodeType.FunctionCall) return (expression as FunctionCall).name;
  }
  return '语句';
}

interface PoisonedStatement { line: number | null; column: number | null; reason: string }

// Explicit whitelist: each kernel depends only on its scalar operands (never bars, dates or warmup).
export const fixedPointwise = new Map<string, (...args: number[][]) => number[]>([
  ['MAX', functions.MAX], ['MIN', functions.MIN], ['ABS', functions.ABS], ['ROUND', functions.ROUND],
  ['SQRT', functions.SQRT], ['POW', functions.POW], ['MOD', functions.MOD],
  ['CEILING', functions.CEILING], ['FLOOR', functions.FLOOR], ['INTPART', functions.INTPART],
  ['IF',functions.IF], ['IFF',functions.IF], ['IFN',functions.IFN], ['NOT',functions.NOT],
  ['EXP',functions.EXP], ['LN',functions.LN], ['LOG',functions.LOG], ['SIGN',functions.SIGN], ['FRACPART',functions.FRACPART],
  ['SIN',functions.SIN], ['COS',functions.COS], ['TAN',functions.TAN], ['ASIN',functions.ASIN], ['ACOS',functions.ACOS], ['ATAN',functions.ATAN],
  ['BETWEEN',patternFunctions.BETWEEN], ['RANGE',patternFunctions.RANGE], ['ROUND2',(a,b)=>functions.ROUND2(a,b[0])],
]);
const bareBarCounters = new Map<string,(length: number) => number[]>([
  ['CURRBARSCOUNT',periodFunctions.CURRBARSCOUNT], ['TOTALBARSCOUNT',periodFunctions.TOTALBARSCOUNT],
]);

type DrawingEventList = DrawingEvent[] & { __formulaDrawingEvents: true };
export type EvaluatedValue = number[] | string | string[] | DrawingEventList;

type KernelCall<T> = Pick<FunctionCall, 'name' | 'location'> & { arguments: T[] };
type NameOperand = Pick<Identifier, 'name' | 'location'>;
export interface StatementAction {
  name: string | null;
  output: boolean;
  location?: { line: number; column: number };
  label: string;
  references: () => Iterable<string>;
  directNames: () => Iterable<NameOperand>;
  execute: () => void;
}

/** Shared value kernels and per-statement rollback. An operand is an AST expression or an IR id.
 * Keep resolution lazy: FINANCE, proprietary calls and fixed arguments must not read a series. */
export abstract class FormulaKernels<T, FunctionCall extends KernelCall<T> = KernelCall<T>> {
  protected abstract evaluateOperand(operand: T): EvaluatedValue;
  protected abstract scalarOperand(operand: T, allowPointwise?: boolean): number | undefined;
  // FINANCE identifiers and explicit TDX EMA periods accept pure fixed expressions, never observed series.
  protected readonly pointwiseLocals = new Map<string, number>();
  protected readonly constantLocals = new Map<string, number>();
  private readonly builtins: BuiltinIndicatorProvider;
  protected context: ExecutionContext;
  protected failedOperand?: Identifier['location'];

  /**
   * Create a new interpreter
   * @param context - Execution context with market data and function registry
   */
  constructor(context: ExecutionContext) {
    this.context = context;
    this.builtins = context.getCrossPeriodResolver()?.builtinIndicators ?? createDefaultBuiltinIndicatorProvider();
  }

  protected runStatements(statements: Iterable<StatementAction>): void {
    /** 名称 → 出错行信息；后续引用它的语句按「受上游影响」留空并标出。 */
    const poisoned = new Map<string, PoisonedStatement>();
    for (const statement of statements) {
      const location = statement.location;
      const upstream = this.findPoisonedReference(statement, poisoned);
      if (upstream) {
        const declared = this.leaveStatementBlank(statement, location, {
          name: upstream.name,
          reason: `受第 ${upstream.line ?? '?'} 行影响：${upstream.reason}`,
          kind: 'downstream',
          upstreamLine: upstream.line,
        });
        if (declared) poisoned.set(declared.toUpperCase(), { line: location?.line ?? null, column: location?.column ?? null, reason: upstream.reason });
        continue;
      }
      const drawingsBefore = this.context.getDrawingCount();
      const calls = this.context.getUnsupportedCalls();
      const start = calls.length;
      this.failedOperand = undefined;
      let others: { line: number; column: number; reason: string }[] | undefined;
      try {
        statement.execute();
      } catch (error) {
        // 语法错、未知函数、参数个数错仍然整条报错：这类公式本来就不成立，出一张假图会误导用户。
        if (!isBlankableStatementFailure(error)) {
          attachStatementPosition(error, location);
          throw error;
        }
        this.context.truncateDrawings(drawingsBefore);
        const reason = runtimeFailureReason(error);
        // Snapshot before writing a blank declaration. Only inspect direct arithmetic
        // operands; a skipped call may take names as literals or ignore its arguments.
        others = this.otherUnboundNames(statement);
        const declared = this.leaveStatementBlank(statement, location, {
          name: statement.label,
          reason,
          kind: 'runtime',
        });
        if (declared) poisoned.set(declared.toUpperCase(), { line: location?.line ?? null, column: location?.column ?? null, reason });
      }
      // An unavailable operand can occur in an unselected branch. Inspect the actual
      // statement result once, before a later assignment can replace it. Never re-evaluate.
      if (calls.length > start) {
        const value = statement.name === null ? undefined : this.context.getVariable(statement.name);
        const hasValue = this.context.getDrawingCount() > drawingsBefore || typeof value === 'string'
          || !!value?.some(v => typeof v === 'string' || Number.isFinite(v));
        for (let i = start; i < calls.length; i++) {
          const call = calls[i];
          this.context.callOutcomes.set(call, call.kind === 'runtime'
            ? { location, hasValue, operand: this.failedOperand, others } : { location, hasValue });
        }
      }
    }
  }

  private otherUnboundNames(statement: StatementAction) {
    const first = this.failedOperand;
    const others = [];
    for (const node of statement.directNames()) {
      const at = node.location;
      if (!at || (at.line === first?.line && at.column === first.column) || this.nameReader(node)) continue;
      others.push({ line: at.line, column: at.column, reason: runtimeFailureReason(`Undefined identifier: ${node.name}`) });
    }
    return others;
  }

  /**
   * V14-FORMULA-CTX-01：把一条失败的语句整段留空（NaN），记下行列与原因；
   * 返回它声明的名字（没有声明名时为 null），供调用方把下游语句标成「受上游影响」。
   */
  private leaveStatementBlank(
    statement: StatementAction,
    location: { line: number; column: number } | undefined,
    info: { name: string; reason: string; kind: 'runtime' | 'downstream'; upstreamLine?: number | null },
  ): string | null {
    this.context.addUnsupportedCall({
      name: info.name,
      line: location?.line ?? null,
      column: location?.column ?? null,
      reason: info.reason,
      kind: info.kind,
      ...(info.upstreamLine === undefined ? {} : { upstreamLine: info.upstreamLine }),
    });
    const declared = statement.name;
    if (declared === null) return null;
    const blank = new Array<number>(this.context.getDataLength()).fill(NaN);
    this.pointwiseLocals.delete(declared);
    this.constantLocals.delete(declared);
    if (statement.output) this.context.setOutput(declared, blank);
    this.context.setVariable(declared, blank);
    return declared;
  }

  private findPoisonedReference(statement: StatementAction, poisoned: ReadonlyMap<string, PoisonedStatement>) {
    if (!poisoned.size) return;
    const declared = statement.name?.toUpperCase();
    for (const name of statement.references()) {
      const hit = poisoned.get(name.toUpperCase());
      if (hit && name.toUpperCase() !== declared) return { name, line: hit.line, reason: hit.reason };
    }
  }

  /**
   * M9-01 patch: merge statement-level drawing style into each drawing event
   * @param drawings - Drawing events to decorate
   * @param style - Style parsed from the statement modifier
   */
  protected applyStatementStyle(drawings: DrawingEvent[], style: DrawingStyle): void {
    for (const event of drawings) {
      event.style = { ...event.style, ...style };
    }
  }

  private rememberConstant(name: string, expr: T): void {
    const value = this.scalarOperand(expr);
    const fixed = value ?? this.scalarOperand(expr, true);
    if (fixed === undefined) this.pointwiseLocals.delete(name); else this.pointwiseLocals.set(name,fixed);
    if (value === undefined) this.constantLocals.delete(name); else this.constantLocals.set(name, value);
  }

  protected assign(node: {name: string; value: T; style?: DrawingStyle}): void {
    const value = this.evaluateOperand(node.value);
    if (this.isDrawingEventArray(value)) {
      // M9-01 patch: statement-level style also decorates drawings held in variables
      if (node.style) {
        this.applyStatementStyle(value, node.style);
      }
      this.context.addDrawings(value);
      return;
    }
    // V14-FORMULA-09: 逐根文本序列（VAR2STR / VARCAT）同样可入变量
    if (this.isTextSeries(value)) {
      this.constantLocals.delete(node.name); this.pointwiseLocals.delete(node.name);
      this.context.setVariable(node.name, value);
      return;
    }
    // M9-03 patch: string intermediates (STRCAT chains over HYBLOCK etc.) storable in variables
    if (typeof value === 'string') {
      this.constantLocals.delete(node.name); this.pointwiseLocals.delete(node.name);
      this.context.setVariable(node.name, value);
      return;
    }
    this.rememberConstant(node.name, node.value);
    this.context.setVariable(node.name, this.expectNumberArray(value, node.name));
  }

  /**
   * Visit an output declaration
   * @param node - OutputDeclaration node
   */
  protected output(node: {name: string; value: T; style?: DrawingStyle}): void {
    const value = this.evaluateOperand(node.value);
    if (this.isDrawingEventArray(value)) {
      if (node.style) this.applyStatementStyle(value, node.style);
      this.context.addDrawings(value);
      return;
    }
    const numericValue = this.expectNumberArray(value, node.name);
    this.rememberConstant(node.name, node.value);
    this.context.setOutput(node.name, numericValue);
    this.context.setVariable(node.name, numericValue);
  }

  /**
   * M9-02 patch: evaluate a cross-period / cross-formula reference node.
   * The referenced line is computed on the resampled higher-period series and
   * broadcast back onto the daily axis (trailing week/month aggregated as-of
   * each day). Builtin indicators use the TDX convention table; other names go
   * through the injected auxiliary formula registry.
   */
  protected reference(node: Pick<PeriodReference, 'indicator' | 'line' | 'period'> & {arguments?: T[]}): number[] {
    const bars = this.context.getMarketData();
    const resolver = this.context.getCrossPeriodResolver();
    const period = node.period;
    const args = node.arguments?.map(expr => {
      const value = this.scalarOperand(expr);
      if (value === undefined) throw new Error(`${node.indicator} 参数仅接受固定数值，不能使用行情序列`);
      if (!Number.isFinite(value)) throw new Error(`${node.indicator} 参数必须是有限的固定数值`);
      return value;
    });
    const computeLine = (series: MarketData[]): number[] =>
      this.resolveIndicatorLine(node.indicator, node.line, series, period, resolver, args);
    if (period === null) return computeLine(bars);
    if (this.context.seriesTimeframe !== '1D' &&
        (this.context.dialect === 'tdx-a-share-v1' || resolver?.requiresExactAxis?.(node.indicator,node.line))) {
      const gap = referenceAxisGap(this.context.seriesTimeframe, period);
      if (gap) throw new Error(gap);
      return computeLine(bars); // same axis: do not resample the period keys a second time
    }
    return broadcastReferenceLine(bars, period, computeLine);
  }

  /**
   * M9-02 patch: resolve indicator.LINE on the given bar series — builtin table
   * first, then the auxiliary formula registry (human-readable errors when the
   * formula is unregistered or the output line does not exist).
   */
  private resolveIndicatorLine(
    indicator: string,
    line: string,
    bars: MarketData[],
    period: PeriodSuffix | null,
    resolver: CrossPeriodResolver | undefined,
    args?: readonly number[],
  ): number[] {
    const builtinLine = args === undefined ? this.builtins.getLine(indicator, line, bars) : this.builtins.callLine?.(indicator, line, bars, args);
    if (builtinLine !== undefined) {
      return builtinLine;
    }
    if (resolver?.evaluateAuxiliary) {
      const outputs = resolver.evaluateAuxiliary(indicator, bars, period, args);
      if (outputs.has(line)) {
        return outputs.get(line) as number[];
      }
      const caseInsensitive = [...outputs.keys()].find((name) => name.toUpperCase() === line.toUpperCase());
      if (caseInsensitive) {
        return outputs.get(caseInsensitive) as number[];
      }
      throw new Error(
        `辅助公式 ${indicator} 没有输出线 ${line}（可用输出：${[...outputs.keys()].join('、') || '无'}）`,
      );
    }
    throw new Error(
      `跨公式引用失败：辅助公式 ${indicator} 未注册（请在 evaluate 的 options.auxiliaryFormulas 中提供其源码）`,
    );
  }

  /**
   * Evaluate a binary operation on two numbers
   * @param left - Left operand
   * @param operator - Binary operator
   * @param right - Right operand
   * @returns Result of the operation
   */
  protected evaluateBinaryOperation(left: number, operator: BinaryOperator, right: number): number {
    switch (operator) {
      // Arithmetic
      case BinaryOperator.Plus:
        return left + right;
      case BinaryOperator.Minus:
        return left - right;
      case BinaryOperator.Multiply:
        return left * right;
      case BinaryOperator.Divide:
        return left / right;
      case BinaryOperator.Modulo:
        return left % right;
      case BinaryOperator.Power:
        return Math.pow(left, right);

      // Comparison (return 1 for true, 0 for false)
      case BinaryOperator.Equal:
        return left === right ? 1 : 0;
      case BinaryOperator.NotEqual:
        return left !== right ? 1 : 0;
      case BinaryOperator.LessThan:
        return left < right ? 1 : 0;
      case BinaryOperator.LessThanOrEqual:
        return left <= right ? 1 : 0;
      case BinaryOperator.GreaterThan:
        return left > right ? 1 : 0;
      case BinaryOperator.GreaterThanOrEqual:
        return left >= right ? 1 : 0;

      // Logical (treat non-zero as true)
      case BinaryOperator.And:
        return this.isTruthy(left) && this.isTruthy(right) ? 1 : 0;
      case BinaryOperator.Or:
        return this.isTruthy(left) || this.isTruthy(right) ? 1 : 0;

      default:
        throw new Error(`Unknown binary operator: ${operator}`);
    }
  }

  /**
   * Evaluate a unary operation on a number
   * @param operator - Unary operator
   * @param operand - Operand
   * @returns Result of the operation
   */
  protected evaluateUnaryOperation(operator: UnaryOperator, operand: number): number {
    switch (operator) {
      case UnaryOperator.Minus:
        return -operand;
      case UnaryOperator.Not:
        return this.isTruthy(operand) ? 0 : 1;
      default:
        throw new Error(`Unknown unary operator: ${operator}`);
    }
  }

  /**
   * V14-FORMULA-10：本机取不到的专有数据调用——记下提示，该操作数返回 NaN，
   * 其余语句照常求值。不返回假值，也不让整条公式失败（预览不再被这些行阻断）。
   */
  private leaveUnsupported(name: string, location: { line: number; column: number } | undefined, reason: string): number[] {
    this.context.addUnsupportedCall({
      name,
      line: location?.line ?? null,
      column: location?.column ?? null,
      reason,
    });
    return new Array<number>(this.context.getDataLength()).fill(NaN);
  }

  visitFunctionCall(node: FunctionCall): EvaluatedValue {
    const functionName = node.name.toUpperCase();
    // 专有数据名单里的函数（无论带不带括号）本机取不到：按行提示并留空，不整体报错。
    const proprietaryReason = proprietaryReasonOf(functionName);
    if (proprietaryReason !== undefined) {
      return this.leaveUnsupported(node.name, node.location, `本机取不到：${proprietaryReason}`);
    }
    if (functionName === 'FROMOPEN' && node.arguments.length !== 0) throw new Error(`FROMOPEN expects 0 arguments, got ${node.arguments.length}`);
    this.checkIntradayField(functionName);
    if (functionName === 'FINANCE') {
      if (node.arguments.length !== 1) throw new Error(`FINANCE expects 1 argument, got ${node.arguments.length}`);
      const id = this.scalarOperand(node.arguments[0], true);
      if (id === undefined || !Number.isSafeInteger(id) || id < 0) {
        return this.leaveUnsupported('FINANCE(表达式)', node.location,
          'FINANCE 的编号不是固定的非负整数，本训练器无法判断它取哪项数据；请改成固定编号，或删掉这一行');
      }
      if (id === 3) return constantSeries(this.context.getDataLength(), readDependency('FINANCE(3)', () => finance3Type(this.requireStockContext('FINANCE(3)'), this.context.dialect)));
      const financeLabel = `FINANCE(${id})`;
      // 未实现的编号由引擎按已实现集直接判定：与是否注入数据源、是否允许现势数据无关，
      // 也不得退化成「需要注入数据源」让用户以为配好数据源就能用。
      if (!IMPLEMENTED_FINANCE_IDS.includes(id)) {
        return this.leaveUnsupported(financeLabel, node.location,
          `${financeLabel} 的编号未实现：本机财务数据没有这一项（不得改成别的编号或用现势报表代替）`);
      }
      // 以下三种都是「本次取不到」：按行提示并整行留空，不让整条公式失败（V14-FORMULA-10 不阻断预览）。
      if (!this.context.allowsCurrentData()) {
        return this.leaveUnsupported(financeLabel, node.location,
          `${financeLabel} 取本机现势财务数据；本次求值不允许用现势数据补算历史时点（训练推进日、遮蔽与回放），该编号不生效`);
      }
      const financeProvider = this.context.getFinanceValue();
      if (!financeProvider) {
        return this.leaveUnsupported(financeLabel, node.location,
          `${financeLabel} 需要注入本机财务数据源（evaluate 的 options.financeValue）；本次未注入，该编号不生效`);
      }
      const financeResult = readDependency(financeLabel, () => financeProvider(id));
      if (financeResult === undefined || !Number.isFinite(financeResult)) {
        return this.leaveUnsupported(financeLabel, node.location,
          `${financeLabel} 未实现或本机财务数据缺该证券/字段（不得用其他编号或现势报表代替）`);
      }
      return constantSeries(this.context.getDataLength(), financeResult);
    }

    if (functionName === 'EMA' && this.context.dialect === 'tdx-a-share-v1') {
      if (node.arguments.length !== 2) throw new Error(`EMA expects 2 arguments, got ${node.arguments.length}`);
      const period = this.scalarOperand(node.arguments[1], true);
      if (period === undefined) throw new Error('EMA 周期必须是固定正整数');
      return tdxEMA(this.expectNumberArray(this.evaluateOperand(node.arguments[0]), 'EMA argument 1'), period);
    }
    // Evaluate all arguments
    const args = node.arguments.map((arg) => this.evaluateOperand(arg));
    const numericArgs = (): number[][] =>
      args.map((arg, index) => this.expectNumberArray(arg, `${functionName} argument ${index + 1}`));

    const countBars = bareBarCounters.get(functionName);
    if (countBars) {
      if (args.length) throw new Error(`${functionName} expects 0 arguments, got ${args.length}`);
      return countBars(this.context.getDataLength());
    }

    // V14-FORMULA-09：IF/IFF/IFN 的文本分支（通达信允许字符串作第二/三分支）必须在数值派发前拦截。
    if ((functionName === 'IF' || functionName === 'IFF' || functionName === 'IFN') && args.length === 3 &&
        (this.hasTextOperand(args[1]) || this.hasTextOperand(args[2]))) {
      return this.textConditional(functionName, args, functionName === 'IFN');
    }

    // Handle built-in array functions directly
    switch (functionName) {
      case 'MA':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`MA expects 2 arguments, got ${args.length}`);
        }
        if (this.context.dialect === 'tdx-a-share-v1') return tdxMA(values[0], values[1], this.context.getDataLength());
        // Preserve legacy first-period selection and double arithmetic.
        const maPeriod = this.getConstantValue(values[1]);
        return functions.MA(values[0], maPeriod);
        }

      case 'EMA':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`EMA expects 2 arguments, got ${args.length}`);
        }
        const emaPeriod = this.getConstantValue(values[1]);
        return functions.EMA(values[0], emaPeriod);
        }

      case 'SUM':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`SUM expects 2 arguments, got ${args.length}`);
        }
        const sumPeriod = this.getConstantValue(values[1]);
        if (this.context.dialect === 'tdx-a-share-v1') return tdxAligned.tdxSUM(values[0], sumPeriod);
        return functions.SUM(values[0], sumPeriod);
        }

      case 'MAX':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`MAX expects 2 arguments, got ${args.length}`);
        }
        return functions.MAX(values[0], values[1]);
        }

      case 'MIN':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`MIN expects 2 arguments, got ${args.length}`);
        }
        return functions.MIN(values[0], values[1]);
        }

      case 'REF':
      case 'REFV':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`${functionName} expects 2 arguments, got ${args.length}`);
        }
        if (this.context.dialect === 'tdx-a-share-v1') {
          const fixed = this.scalarOperand(node.arguments[1]) !== undefined;
          if (functionName === 'REFV' && !fixed) {
            throw new Error('REFV 的变位平滑规则尚未核对，不能用 REF 冒充');
          }
          return referencedHistory(values[0], values[1], !fixed);
        }
        const refPeriod = this.getConstantValue(values[1]);
        return functions.REF(values[0], refPeriod);
        }

      case 'REFX':
      case 'REFXV':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`${functionName} expects 2 arguments, got ${args.length}`);
        }
        return functions.REFX(values[0], this.getConstantValue(values[1]));
        }

      case 'BACKSET':
        {
        // M9-01 patch: BACKSET(X, N) sets 1 for the N bars ending at each bar where X is true (future function)
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`BACKSET expects 2 arguments, got ${args.length}`);
        }
        return functions.BACKSET(values[0], this.getConstantValue(values[1]));
        }

      case 'HHV':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`HHV expects 2 arguments, got ${args.length}`);
        }
        const hhvPeriod = this.getConstantValue(values[1]);
        return functions.HHV(values[0], hhvPeriod);
        }

      case 'HHVBARS':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`HHVBARS expects 2 arguments, got ${args.length}`);
        }
        return functions.HHVBARS(values[0], this.getConstantValue(values[1]));
        }

      case 'LLV':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`LLV expects 2 arguments, got ${args.length}`);
        }
        const llvPeriod = this.getConstantValue(values[1]);
        return functions.LLV(values[0], llvPeriod);
        }

      case 'LLVBARS':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`LLVBARS expects 2 arguments, got ${args.length}`);
        }
        return functions.LLVBARS(values[0], this.getConstantValue(values[1]));
        }

      case 'IF':
      case 'IFF':
        {
        const values = numericArgs();
        if (args.length !== 3) {
          throw new Error(`${functionName} expects 3 arguments, got ${args.length}`);
        }
        return functions.IF(values[0], values[1], values[2]);
        }

      case 'IFN':
        {
        const values = numericArgs();
        if (args.length !== 3) {
          throw new Error(`IFN expects 3 arguments, got ${args.length}`);
        }
        return functions.IFN(values[0], values[1], values[2]);
        }

      case 'CROSS':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`CROSS expects 2 arguments, got ${args.length}`);
        }
        return functions.CROSS(values[0], values[1]);
        }

      case 'LONGCROSS':
        {
        const values = numericArgs();
        if (args.length !== 3) {
          throw new Error(`LONGCROSS expects 3 arguments, got ${args.length}`);
        }
        return functions.LONGCROSS(values[0], values[1], this.getConstantValue(values[2]));
        }

      case 'ABS':
        {
        const values = numericArgs();
        if (args.length !== 1) {
          throw new Error(`ABS expects 1 argument, got ${args.length}`);
        }
        return functions.ABS(values[0]);
        }

      case 'SQRT':
        {
        const values = numericArgs();
        if (args.length !== 1) {
          throw new Error(`SQRT expects 1 argument, got ${args.length}`);
        }
        return functions.SQRT(values[0]);
        }

      case 'POW':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`POW expects 2 arguments, got ${args.length}`);
        }
        return functions.POW(values[0], values[1]);
        }

      case 'MOD':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`MOD expects 2 arguments, got ${args.length}`);
        }
        return functions.MOD(values[0], values[1]);
        }

      case 'ROUND':
        {
        const values = numericArgs();
        if (args.length !== 1) {
          throw new Error(`ROUND expects 1 argument, got ${args.length}`);
        }
        return functions.ROUND(values[0]);
        }

      case 'EXP':
      case 'LN':
      case 'LOG':
      case 'CEILING':
      case 'FLOOR':
      case 'INTPART':
      case 'FRACPART':
      case 'SIGN':
      case 'SIN':
      case 'COS':
      case 'TAN':
      case 'ASIN':
      case 'ACOS':
      case 'ATAN':
        {
        const values = numericArgs();
        if (args.length !== 1) {
          throw new Error(`${functionName} expects 1 argument, got ${args.length}`);
        }
        switch (functionName) {
          case 'EXP':
            return functions.EXP(values[0]);
          case 'LN':
            return functions.LN(values[0]);
          case 'LOG':
            return functions.LOG(values[0]);
          case 'CEILING':
            return functions.CEILING(values[0]);
          case 'FLOOR':
            return functions.FLOOR(values[0]);
          case 'INTPART':
            return functions.INTPART(values[0]);
          case 'FRACPART':
            return functions.FRACPART(values[0]);
          case 'SIGN':
            return functions.SIGN(values[0]);
          case 'SIN':
            return functions.SIN(values[0]);
          case 'COS':
            return functions.COS(values[0]);
          case 'TAN':
            return functions.TAN(values[0]);
          case 'ASIN':
            return functions.ASIN(values[0]);
          case 'ACOS':
            return functions.ACOS(values[0]);
          case 'ATAN':
            return functions.ATAN(values[0]);
        }
        }

      case 'ROUND2':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`ROUND2 expects 2 arguments, got ${args.length}`);
        }
        return functions.ROUND2(values[0], this.getConstantValue(values[1]));
        }

      case 'DRAWNULL':
        if (args.length !== 0) {
          throw new Error(`DRAWNULL expects 0 arguments, got ${args.length}`);
        }
        return new Array(this.context.getDataLength()).fill(NaN);

      case 'EVERY':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`EVERY expects 2 arguments, got ${args.length}`);
        }
        return functions.EVERY(values[0], this.getConstantValue(values[1]));
        }

      case 'EXIST':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`EXIST expects 2 arguments, got ${args.length}`);
        }
        return functions.EXIST(values[0], this.getConstantValue(values[1]));
        }

      case 'BARSLAST':
        {
        const values = numericArgs();
        if (args.length !== 1) {
          throw new Error(`BARSLAST expects 1 argument, got ${args.length}`);
        }
        return functions.BARSLAST(values[0]);
        }

      case 'BARSLASTCOUNT':
        {
        const values = numericArgs();
        if (args.length !== 1) {
          throw new Error(`BARSLASTCOUNT expects 1 argument, got ${args.length}`);
        }
        return functions.BARSLASTCOUNT(values[0]);
        }

      case 'DYNCOUNT':
      case 'DYNSUM':
      case 'DYNHHV':
      case 'DYNLLV':
      case 'DYNREF': {
        if (args.length !== 2) throw new Error(`${functionName} expects 2 arguments, got ${args.length}`);
        const [series, periods] = numericArgs();
        return variableWindow(functionName, series, periods, this.context.getDataLength());
      }

      case 'COUNT':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`COUNT expects 2 arguments, got ${args.length}`);
        }
        return functions.COUNT(values[0], this.getConstantValue(values[1]));
        }

      case 'FILTER':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`FILTER expects 2 arguments, got ${args.length}`);
        }
        return functions.FILTER(values[0], this.getConstantValue(values[1]));
        }

      case 'FILTERX':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`FILTERX expects 2 arguments, got ${args.length}`);
        }
        return functions.FILTERX(values[0], this.getConstantValue(values[1]));
        }

      case 'NOT':
        {
        const values = numericArgs();
        if (args.length !== 1) {
          throw new Error(`NOT expects 1 argument, got ${args.length}`);
        }
        return functions.NOT(values[0]);
        }

      case 'STD':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`STD expects 2 arguments, got ${args.length}`);
        }
        return statisticsFunctions.STD(values[0], this.getConstantValue(values[1]));
        }

      case 'VAR':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`VAR expects 2 arguments, got ${args.length}`);
        }
        return statisticsFunctions.VAR(values[0], this.getConstantValue(values[1]));
        }

      case 'STDP':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`STDP expects 2 arguments, got ${args.length}`);
        }
        return statisticsFunctions.STDP(values[0], this.getConstantValue(values[1]));
        }

      case 'STDDEV':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`STDDEV expects 2 arguments, got ${args.length}`);
        }
        return statisticsFunctions.STDDEV(values[0], this.getConstantValue(values[1]));
        }

      case 'VARP':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`VARP expects 2 arguments, got ${args.length}`);
        }
        return statisticsFunctions.VARP(values[0], this.getConstantValue(values[1]));
        }

      case 'DEVSQ':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`DEVSQ expects 2 arguments, got ${args.length}`);
        }
        return statisticsFunctions.DEVSQ(values[0], this.getConstantValue(values[1]));
        }

      case 'FORCAST':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`FORCAST expects 2 arguments, got ${args.length}`);
        }
        return statisticsFunctions.FORCAST(values[0], this.getConstantValue(values[1]));
        }

      case 'SLOPE':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`SLOPE expects 2 arguments, got ${args.length}`);
        }
        return statisticsFunctions.SLOPE(values[0], this.getConstantValue(values[1]));
        }

      case 'COVAR':
      case 'RELATE':
      case 'BETA':
        {
        const values = numericArgs();
        if (args.length !== 3) {
          throw new Error(`${functionName} expects 3 arguments, got ${args.length}`);
        }
        const period = this.getConstantValue(values[2]);
        if (functionName === 'COVAR') {
          return statisticsFunctions.COVAR(values[0], values[1], period);
        }
        if (functionName === 'RELATE') {
          return statisticsFunctions.RELATE(values[0], values[1], period);
        }
        return statisticsFunctions.BETA(values[0], values[1], period);
        }

      case 'MEDIAN':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`MEDIAN expects 2 arguments, got ${args.length}`);
        }
        return statisticsFunctions.MEDIAN(values[0], this.getConstantValue(values[1]));
        }

      case 'AVEDEV':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`AVEDEV expects 2 arguments, got ${args.length}`);
        }
        return statisticsFunctions.AVEDEV(values[0], this.getConstantValue(values[1]));
        }

      case 'SMA':
        {
        const values = numericArgs();
        if (args.length !== 2 && args.length !== 3) {
          throw new Error(`SMA expects 2 or 3 arguments, got ${args.length}`);
        }
        if (args.length === 2) {
          return functions.MA(values[0], this.getConstantValue(values[1]));
        }
        return technicalFunctions.SMA(
          values[0],
          this.getConstantValue(values[1]),
          this.getConstantValue(values[2]),
        );
        }

      case 'WMA':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`WMA expects 2 arguments, got ${args.length}`);
        }
        return technicalFunctions.WMA(values[0], this.getConstantValue(values[1]));
        }

      case 'RSI':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`RSI expects 2 arguments, got ${args.length}`);
        }
        return technicalFunctions.RSI(values[0], this.getConstantValue(values[1]));
        }

      case 'DMA':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`DMA expects 2 arguments, got ${args.length}`);
        }
        return technicalFunctions.DMA(values[0], values[1]);
        }

      case 'CONST':
        {
        const values = numericArgs();
        if (args.length !== 1) {
          throw new Error(`CONST expects 1 argument, got ${args.length}`);
        }
        return technicalFunctions.CONST(values[0]);
        }

      // Market data functions
      case 'OPEN':
        if (args.length !== 0) {
          throw new Error(`OPEN expects 0 arguments, got ${args.length}`);
        }
        return marketDataFunctions.OPEN.execute([], this.context);

      case 'HIGH':
        if (args.length !== 0) {
          throw new Error(`HIGH expects 0 arguments, got ${args.length}`);
        }
        return marketDataFunctions.HIGH.execute([], this.context);

      case 'LOW':
        if (args.length !== 0) {
          throw new Error(`LOW expects 0 arguments, got ${args.length}`);
        }
        return marketDataFunctions.LOW.execute([], this.context);

      case 'CLOSE':
        if (args.length !== 0) {
          throw new Error(`CLOSE expects 0 arguments, got ${args.length}`);
        }
        return marketDataFunctions.CLOSE.execute([], this.context);

      case 'VOL':
        if (args.length !== 0) {
          throw new Error(`VOL expects 0 arguments, got ${args.length}`);
        }
        return marketDataFunctions.VOL.execute([], this.context);

      case 'AMOUNT':
        if (args.length !== 0) {
          throw new Error(`AMOUNT expects 0 arguments, got ${args.length}`);
        }
        return marketDataFunctions.AMOUNT.execute([], this.context);

      case 'ADVANCE':
        if (args.length !== 0) {
          throw new Error(`ADVANCE expects 0 arguments, got ${args.length}`);
        }
        return marketDataFunctions.ADVANCE.execute([], this.context);

      case 'DECLINE':
        if (args.length !== 0) {
          throw new Error(`DECLINE expects 0 arguments, got ${args.length}`);
        }
        return marketDataFunctions.DECLINE.execute([], this.context);

      case 'DATE': case 'TIME': case 'YEAR': case 'MONTH':
      case 'DAY': case 'HOUR': case 'MINUTE': case 'WEEKDAY':
      case 'PERIOD':
        if (args.length !== 0) throw new Error(`${functionName} expects 0 arguments, got ${args.length}`);
        return this.calendarField(functionName);

      case 'BARSCOUNT':
        if (args.length !== 0 && args.length !== 1) {
          throw new Error(`BARSCOUNT expects 0 or 1 arguments, got ${args.length}`);
        }
        if (args.length === 1) {
          return periodFunctions.BARSCOUNT(this.expectNumberArray(args[0], 'BARSCOUNT argument 1'));
        }
        return periodFunctions.BARSCOUNT(this.context.getDataLength());

      case 'ISLASTBAR':
        if (args.length !== 0) {
          throw new Error(`ISLASTBAR expects 0 arguments, got ${args.length}`);
        }
        return periodFunctions.ISLASTBAR(this.context.getDataLength());

      case 'BARSTATUS':
        if (args.length !== 0) {
          throw new Error(`BARSTATUS expects 0 arguments, got ${args.length}`);
        }
        return this.barStatus();

      case 'BARSSINCE':
        {
        const values = numericArgs();
        if (args.length !== 1) {
          throw new Error(`BARSSINCE expects 1 argument, got ${args.length}`);
        }
        return periodFunctions.BARSSINCE(values[0]);
        }

      case 'SUMBARS':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`SUMBARS expects 2 arguments, got ${args.length}`);
        }
        return periodFunctions.SUMBARS(values[0], this.getConstantValue(values[1]));
        }

      // Pattern functions
      case 'UPNDAY':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`UPNDAY expects 2 arguments, got ${args.length}`);
        }
        const upndayN = this.getConstantValue(values[1]);
        return patternFunctions.UPNDAY(values[0], upndayN);
        }

      case 'DOWNNDAY':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`DOWNNDAY expects 2 arguments, got ${args.length}`);
        }
        const downndayN = this.getConstantValue(values[1]);
        return patternFunctions.DOWNNDAY(values[0], downndayN);
        }

      case 'NDAY':
        {
        const values = numericArgs();
        if (args.length !== 2 && args.length !== 3) {
          throw new Error(`NDAY expects 2 or 3 arguments, got ${args.length}`);
        }
        if (args.length === 3) {
          return patternFunctions.NDAY_AB(values[0], values[1], this.getConstantValue(values[2]));
        }
        const ndayN = this.getConstantValue(values[1]);
        return patternFunctions.NDAY(values[0], ndayN);
        }

      case 'LAST':
      case 'EXISTR':
        {
        const values = numericArgs();
        if (args.length !== 3) {
          throw new Error(`${functionName} expects 3 arguments, got ${args.length}`);
        }
        const from = this.getConstantValue(values[1]);
        const to = this.getConstantValue(values[2]);
        if (functionName === 'LAST') {
          return patternFunctions.LAST(values[0], from, to);
        }
        return patternFunctions.EXISTR(values[0], from, to);
        }

      case 'RANGE':
        {
        const values = numericArgs();
        if (args.length !== 3) {
          throw new Error(`RANGE expects 3 arguments, got ${args.length}`);
        }
        return patternFunctions.RANGE(values[0], values[1], values[2]);
        }

      case 'BETWEEN':
        {
        const values = numericArgs();
        if (args.length !== 3) {
          throw new Error(`BETWEEN expects 3 arguments, got ${args.length}`);
        }
        return patternFunctions.BETWEEN(values[0], values[1], values[2]);
        }

      // Chip distribution functions
      case 'WINNER':
        {
        const values = numericArgs();
        if (args.length < 3 || args.length > 4) {
          throw new Error(`WINNER expects 3-4 arguments, got ${args.length}`);
        }
        if (args.length === 4) {
          const winnerLookback = this.getConstantValue(values[3]);
          return chipFunctions.WINNER(values[0], values[1], values[2], winnerLookback);
        }
        return chipFunctions.WINNER(values[0], values[1], values[2]);
        }

      case 'LWINNER':
        {
        const values = numericArgs();
        if (args.length < 3 || args.length > 4) {
          throw new Error(`LWINNER expects 3-4 arguments, got ${args.length}`);
        }
        if (args.length === 4) {
          const lwinnerLookback = this.getConstantValue(values[3]);
          return chipFunctions.LWINNER(values[0], values[1], values[2], lwinnerLookback);
        }
        return chipFunctions.LWINNER(values[0], values[1], values[2]);
        }

      case 'COST':
        {
        const values = numericArgs();
        if (args.length < 3 || args.length > 4) {
          throw new Error(`COST expects 3-4 arguments, got ${args.length}`);
        }
        if (args.length === 4) {
          const costLookback = this.getConstantValue(values[3]);
          return chipFunctions.COST(values[0], values[1], values[2], costLookback);
        }
        return chipFunctions.COST(values[0], values[1], values[2]);
        }

      case 'VALUEWHEN':
        {
        const values = numericArgs();
        if (args.length !== 2) {
          throw new Error(`VALUEWHEN expects 2 arguments, got ${args.length}`);
        }
        return chipFunctions.VALUEWHEN(values[0], values[1]);
        }

      case 'TOPRANGE':
        {
        const values = numericArgs();
        if (args.length < 1 || args.length > 2) {
          throw new Error(`TOPRANGE expects 1-2 arguments, got ${args.length}`);
        }
        if (args.length === 2) {
          const toprangePeriod = this.getConstantValue(values[1]);
          return chipFunctions.TOPRANGE(values[0], toprangePeriod);
        }
        return chipFunctions.TOPRANGE(values[0]);
        }

      case 'LOWRANGE':
        {
        const values = numericArgs();
        if (args.length < 1 || args.length > 2) {
          throw new Error(`LOWRANGE expects 1-2 arguments, got ${args.length}`);
        }
        if (args.length === 2) {
          const lowrangePeriod = this.getConstantValue(values[1]);
          return chipFunctions.LOWRANGE(values[0], lowrangePeriod);
        }
        return chipFunctions.LOWRANGE(values[0]);
        }

      case 'DRAWTEXT':
        if (args.length !== 3) {
          throw new Error(`DRAWTEXT expects 3 arguments, got ${args.length}`);
        }
        return this.buildPointDrawings(functionName, args[0], args[1], undefined, args[2]);

      case 'DRAWICON':
        if (args.length !== 3) {
          throw new Error(`DRAWICON expects 3 arguments, got ${args.length}`);
        }
        return this.buildPointDrawings(functionName, args[0], args[1], args[2]);

      case 'DRAWNUMBER': {
        // M9-01 patch: TDX four-arg form DRAWNUMBER(cond, price, number, decimals); three-arg stays compatible
        if (args.length !== 3 && args.length !== 4) {
          throw new Error(`DRAWNUMBER expects 3 or 4 arguments, got ${args.length}`);
        }
        const decimalsArg = args.length === 4 ? args[3] : undefined;
        return this.buildPointDrawings(functionName, args[0], args[1], args[2], undefined, decimalsArg);
      }

      case 'DRAWTEXT_FIX':
        // V14-FORMULA-04: 定点文字（官方五参：DRAWTEXT_FIX(COND,X,Y,TYPE,TEXT)）
        if (args.length !== 5) {
          throw new Error(`DRAWTEXT_FIX expects 5 arguments (COND, X, Y, TYPE, TEXT), got ${args.length}`);
        }
        return this.buildFixedDrawings(functionName, args[0], args[1], args[2], args[3], args[4], undefined);

      case 'DRAWNUMBER_FIX':
        // V14-FORMULA-04: 定点数字（官方五参：DRAWNUMBER_FIX(COND,X,Y,TYPE,NUMBER)）
        if (args.length !== 5) {
          throw new Error(`DRAWNUMBER_FIX expects 5 arguments (COND, X, Y, TYPE, NUMBER), got ${args.length}`);
        }
        return this.buildFixedDrawings(functionName, args[0], args[1], args[2], args[3], undefined, args[4]);

      case 'VARCAT':
      case 'STRCAT':
        {
        // M9-01 patch: string concatenation (TDX VARCAT/STRCAT); usable as DRAWTEXT text argument.
        // Numeric series arguments stringify by their latest bar value (CONST display convention).
        if (args.length !== 2) {
          throw new Error(`${functionName} expects 2 arguments, got ${args.length}`);
        }
        if (functionName === 'VARCAT' && (this.isTextSeries(args[0]) || this.isTextSeries(args[1]))) {
          return this.textSeriesConcat(args[0], args[1]);
        }
        return this.textOperand(args[0], functionName) + this.textOperand(args[1], functionName);
        }

      case 'CON2STR':
      case 'VAR2STR':
        {
        // V14-FORMULA-05: 数值转字符串（通达信官方函数表：CON2STR(A,N) 取 A 最后的值（非序列值）
        // 转为字符串，小数位数 N；VAR2STR(A,N) 取 A 的每一个值转为字符串）。
        // 本引擎的字符串值模型是标量（与既有 STRCAT/VARCAT 一致），两者都取末值成串。
        if (args.length !== 2) {
          throw new Error(`${functionName} expects 2 arguments, got ${args.length}`);
        }
        const digits = this.scalarOperand(node.arguments[1]);
        if (digits === undefined || !Number.isInteger(digits) || digits < 0 || digits > 100) {
          throw new Error(`${functionName} 的小数位数必须是固定的 0~100 整数`);
        }
        if (functionName === 'VAR2STR') return this.numberSeriesToText(args[0], digits, functionName);
        return this.numberToText(args[0], digits, functionName);
        }

      case 'SAR':
        {
        // V14-FORMULA-05: 抛物转向（通达信官方函数表：SAR(N,S,M)，N 为计算周期，S 为步长，
        // M 为极值；SAR(10,2,20) 表示计算 10 日抛物转向、步长为 2%、极限值为 20%）。
        // 递推沿用引擎既有 indicators.SAR 实现（首根取最低价、极点取最高价、加速因子自步长起、
        // 创新高加步长、封顶极值）；本卡只做派发与百分比换算，不改写既有递推。
        if (args.length !== 3) {
          throw new Error(`SAR expects 3 arguments (N 计算周期, S 步长%, M 极值%), got ${args.length}`);
        }
        const period = this.scalarOperand(node.arguments[0]);
        const stepPercent = this.scalarOperand(node.arguments[1]);
        const extremePercent = this.scalarOperand(node.arguments[2]);
        if (period === undefined || !Number.isInteger(period) || period < 1) {
          throw new Error('SAR 的 N（计算周期）必须是固定的正整数');
        }
        if (stepPercent === undefined || !(stepPercent > 0)) {
          throw new Error('SAR 的 S（步长，百分比）必须是固定的正数');
        }
        if (extremePercent === undefined || !(extremePercent > 0)) {
          throw new Error('SAR 的 M（极值，百分比）必须是固定的正数');
        }
        const sarBars = this.context.getMarketData();
        return tdxAligned.tdxSAR(
          sarBars.map(bar => bar.high),
          sarBars.map(bar => bar.low),
          period,
          stepPercent,
          extremePercent,
        );
        }

      case 'CCI':
      case 'PSY':
      case 'ROC':
      case 'MTM':
      case 'WR':
        {
        if (args.length !== 1) {
          throw new Error(`${functionName} expects 1 argument, got ${args.length}`);
        }
        const indicatorPeriod = this.scalarOperand(node.arguments[0], true);
        if (indicatorPeriod === undefined || !Number.isSafeInteger(indicatorPeriod) || indicatorPeriod <= 0) {
          throw new Error(`${functionName} 的周期 N 必须是固定的正整数`);
        }
        const indicatorBars = this.context.getMarketData();
        const highs = indicatorBars.map(bar => bar.high);
        const lows = indicatorBars.map(bar => bar.low);
        const closes = indicatorBars.map(bar => bar.close);
        switch (functionName) {
          case 'CCI': return functions.CCI(highs, lows, closes, indicatorPeriod);
          case 'PSY': return functions.PSY(closes, indicatorPeriod);
          case 'ROC': return functions.ROC(closes, indicatorPeriod);
          case 'MTM': return functions.MTM(closes, indicatorPeriod);
          default: return tdxAligned.tdxWR(highs, lows, closes, indicatorPeriod);
        }
        }

      case 'OBV':
        {
        if (args.length !== 0) {
          throw new Error(`OBV expects 0 arguments, got ${args.length}`);
        }
        return this.tdxObv();
        }

      case 'TR':
        {
        if (args.length !== 0) {
          throw new Error(`TR expects 0 arguments, got ${args.length}`);
        }
        return this.trueRange();
        }

      case 'ZTPRICE':
      case 'DTPRICE':
        {
        if (args.length !== 2) {
          throw new Error(`${functionName} expects 2 arguments, got ${args.length}`);
        }
        const ratio = this.scalarOperand(node.arguments[1], true);
        if (ratio === undefined || !Number.isFinite(ratio)) {
          throw new Error(`${functionName} 的涨跌幅比例必须是固定的有限数值`);
        }
        const basePrice = this.expectNumberArray(args[0], `${functionName} argument 1`);
        return tdxAligned.tdxPriceLimit(basePrice, ratio, functionName === 'ZTPRICE' ? 1 : -1);
        }

      case 'STICKLINE':
        if (args.length !== 5) {
          throw new Error(`STICKLINE expects 5 arguments, got ${args.length}`);
        }
        return this.buildStickLineDrawings(args);

      case 'DRAWLINE':
        if (args.length !== 5) {
          throw new Error(`DRAWLINE expects 5 arguments, got ${args.length}`);
        }
        return this.buildDrawLineEvents(args);

      case 'POLYLINE':
        if (args.length !== 2) {
          throw new Error(`POLYLINE expects 2 arguments, got ${args.length}`);
        }
        return this.buildPointDrawings(functionName, args[0], args[1]);

      case 'DRAWBAND':
        if (args.length !== 4) {
          throw new Error(`DRAWBAND expects 4 arguments, got ${args.length}`);
        }
        return this.buildFullRangeDrawings(functionName, args, [
          'upper',
          'upperColor',
          'lower',
          'lowerColor',
        ]);

      case 'DRAWKLINE':
        if (args.length !== 4) {
          throw new Error(`DRAWKLINE expects 4 arguments, got ${args.length}`);
        }
        return this.buildFullRangeDrawings(functionName, args, ['high', 'open', 'low', 'close']);

      // ---------- M9-03 patch: market-context function family ----------
      case 'NAMELIKE':
      case 'CODELIKE':
        {
        if (args.length !== 1) {
          throw new Error(`${functionName} expects 1 argument, got ${args.length}`);
        }
        if (typeof args[0] !== 'string') {
          throw new Error(`${functionName} 参数须为字符串字面量（前缀），如 ${functionName}('ST')`);
        }
        const likeCtx = this.requireStockContext(functionName);
        const likeSubject = functionName === 'NAMELIKE' ? likeCtx.name : likeCtx.code;
        if (!likeSubject) throw new MissingFormulaDependency(functionName, `${functionName} 需要本步已披露的证券身份`);
        return prefixMatchSeries(this.context.getDataLength(), likeSubject, args[0]);
        }

      case 'HYBLOCK':
      case 'DYBLOCK':
      case 'GNBLOCK':
      case 'FGBLOCK':
        {
        if (args.length !== 0) {
          throw new Error(`${functionName} expects 0 arguments, got ${args.length}`);
        }
        return readDependency(functionName, () => marketBlockName(functionName, this.requireStockContext(functionName)));
        }

      case 'HY_INDEXC':
      case 'HY_INDEXO':
      case 'HY_INDEXH':
      case 'HY_INDEXL':
      case 'HY_INDEXV':
      case 'HY_INDEXA':
        {
        if (args.length !== 0) {
          throw new Error(`${functionName} expects 0 arguments, got ${args.length}`);
        }
        const indexCtx = this.requireStockContext(functionName);
        const indexBars = readDependency(functionName, () => requireIndexBars(functionName, indexCtx, this.context.seriesTimeframe));
        return alignIndexField(this.context.getMarketData(), indexBars, industryIndexFields[functionName]!);
        }

      case 'INBLOCK':
        {
        if (args.length !== 1) {
          throw new Error(`${functionName} expects 1 argument, got ${args.length}`);
        }
        if (typeof args[0] !== 'string') {
          throw new Error(`INBLOCK 的参数须为板块名字符串字面量，如 INBLOCK('沪深300')`);
        }
        if (!this.context.allowsCurrentData()) {
          return this.leaveUnsupported('INBLOCK', node.location,
            'INBLOCK 需要板块成员表；本次求值不允许用现势成员表补算历史时点（训练推进日、遮蔽与回放），该行不生效');
        }
        const blockNames = this.context.getBlockNames();
        if (!blockNames) {
          return this.leaveUnsupported('INBLOCK', node.location,
            'INBLOCK 需要注入本机板块成员表（evaluate 的 options.blockNames）；本次未注入，该行不生效');
        }
        return constantSeries(this.context.getDataLength(), blockNames.includes(args[0]) ? 1 : 0);
        }

      default:
        if (isPendingCapability(functionName)) {
          const pendingReason = pendingCapabilityReason(functionName);
          throw new MissingFormulaDependency(functionName, `${node.name} 暂不支持：${pendingReason}`);
        }
        throw new Error(`Unknown function: ${node.name}`);
    }
  }

  /**
   * M9-03 patch: the injected market context, or a human-readable error when absent.
   */
  private requireStockContext(field: string): StockContext {
    const stockContext = this.context.getStockContext();
    if (!stockContext) {
      throw new MissingFormulaDependency(field,
        `市场上下文函数需要 StockContext：请在 evaluate 的 options.stockContext 注入被评估证券的上下文（code/name/industry/industryIndexBars）`,
      );
    }
    return stockContext;
  }

  /**
   * Get a constant value from an array (all elements should be the same)
   * @param arr - Number array
   * @returns The constant value
   */
  private getConstantValue(arr: number[]): number {
    if (arr.length === 0) {
      throw new Error('Cannot get constant value from empty array');
    }
    // Return the first non-NaN value, or the first value if all are NaN
    const firstValue = arr.find((v) => !isNaN(v));
    return firstValue !== undefined ? firstValue : arr[0];
  }

  protected isNumberArray(value: EvaluatedValue): value is number[] {
    return Array.isArray(value) && value.every((item) => typeof item === 'number');
  }

  private isDrawingEventArray(value: EvaluatedValue): value is DrawingEventList {
    return (
      Array.isArray(value) &&
      (value as Partial<DrawingEventList>).__formulaDrawingEvents === true
    );
  }

  private markDrawingEvents(drawings: DrawingEvent[]): DrawingEventList {
    return Object.assign(drawings, { __formulaDrawingEvents: true as const });
  }

  protected expectNumberArray(value: EvaluatedValue, label: string): number[] {
    if (!this.isNumberArray(value)) {
      throw new Error(`${label} must be numeric`);
    }
    return value;
  }

  private isTruthy(value: number): boolean {
    return value !== 0 && !Number.isNaN(value);
  }

  private scalarOrArrayAt(value: number[], index: number): number {
    return index < value.length ? value[index] : NaN;
  }

  private textValueAt(value: EvaluatedValue, index: number): string {
    if (typeof value === 'string') {
      return value;
    }
    if (this.isNumberArray(value)) {
      return String(this.scalarOrArrayAt(value, index));
    }
    if (this.isTextSeries(value)) {
      return index < value.length ? value[index] : '';
    }
    throw new Error('drawing text argument must be text or numeric');
  }

  private validateDrawingNumericArgs(
    functionName: string,
    length: number,
    values: EvaluatedValue[],
  ): number[][] {
    return values.map((value) => {
      const numeric = this.expectNumberArray(value, `${functionName} arguments`);
      if (numeric.length !== length) {
        throw new Error(`${functionName}: array length mismatch`);
      }
      return numeric;
    });
  }

  private drawingValueLength(functionName: string, values: EvaluatedValue[]): number {
    let length = 0;
    for (const value of values) {
      const numeric = this.expectNumberArray(value, `${functionName} arguments`);
      if (length === 0) {
        length = numeric.length;
      } else if (numeric.length !== length) {
        throw new Error(`${functionName}: array length mismatch`);
      }
    }
    return length || this.context.getDataLength();
  }

  private buildPointDrawings(
    functionName: string,
    conditionValue: EvaluatedValue,
    priceValue: EvaluatedValue,
    numericValue?: EvaluatedValue,
    textValue?: EvaluatedValue,
    decimalsValue?: EvaluatedValue,
  ): DrawingEventList {
    const condition = this.expectNumberArray(conditionValue, `${functionName} first argument`);
    const numericArgs = numericValue === undefined ? [priceValue] : [priceValue, numericValue];
    const [price, numeric] = this.validateDrawingNumericArgs(functionName, condition.length, numericArgs);
    // M9-01 patch: DRAWNUMBER fourth argument (decimals) carried as per-bar metadata
    const decimals =
      decimalsValue === undefined
        ? undefined
        : this.expectNumberArray(decimalsValue, `${functionName} decimals argument`);
    const drawings: DrawingEvent[] = [];

    for (let i = 0; i < condition.length; i++) {
      if (!this.isTruthy(condition[i])) {
        continue;
      }

      const event: DrawingEvent = {
        function: functionName,
        barIndex: i,
        values: {
          price: this.scalarOrArrayAt(price, i),
        },
      };

      if (numeric !== undefined) {
        event.values.value = this.scalarOrArrayAt(numeric, i);
      }
      if (textValue !== undefined) {
        event.text = this.textValueAt(textValue, i);
      }
      if (decimals !== undefined) {
        event.values.decimals = this.scalarOrArrayAt(decimals, i);
      }

      drawings.push(event);
    }

    return this.markDrawingEvents(drawings);
  }

  /**
   * V14-FORMULA-05: stringify a numeric operand with a fixed number of decimals.
   * 口径：官方函数表「小数位数 N」；舍入用 toFixed 语义（半数远离零，但受二进制表示误差影响，
   * 并非对所有 double 成立）；负号保留；空值（NaN）沿用引擎既有的数值转文本口径渲染为 'NaN'；
   * 行情为空（序列长度为 0）时报人话错，不抛裸 TypeError。
   */
  /** V14-FORMULA-09：逐根文本序列判定（长度 0 的数组按数值序列处理，保持既有口径）。 */
  private isTextSeries(value: EvaluatedValue): value is string[] {
    return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string');
  }

  private hasTextOperand(value: EvaluatedValue): boolean {
    return typeof value === 'string' || this.isTextSeries(value);
  }

  /**
   * V14-FORMULA-05/09：数值成串。空值渲染为单个减号 `-`（取样：CON2STR(REF(CLOSE,5000),2) → `-`）；
   * 小数位固定补零到 N 位；按通达信单精度口径成串（取样：CON2STR(1234567.891,2) → `1234567.88`）。
   */
  private formatNumber(value: number, digits: number): string {
    if (Number.isNaN(value)) return '-';
    return Math.fround(value).toFixed(digits);
  }

  /** VAR2STR：取 A 的每一个值转为字符串（官方口径，逐根成串）。 */
  private numberSeriesToText(value: EvaluatedValue, digits: number, functionName: string): string[] {
    if (typeof value === 'string' || this.isTextSeries(value)) {
      throw new Error(`${functionName} 的第一个参数须为数值（通达信语义：${functionName}(A,N) 把数值转成字符串）`);
    }
    if (!this.isNumberArray(value)) {
      throw new Error(`${functionName} 的第一个参数须为数值序列（引擎语义：只接受数值，不接受文本或绘图事件）`);
    }
    if (value.length === 0) {
      throw new Error(`${functionName} 没有可成串的数值（本次没有行情数据）`);
    }
    return value.map((item) => this.formatNumber(item, digits));
  }

  private textLength(value: EvaluatedValue): number {
    return Array.isArray(value) ? value.length : this.context.getDataLength();
  }

  /** VARCAT 逐根拼接（官方口径：每个数据都进行序列运算）。 */
  private textSeriesConcat(left: EvaluatedValue, right: EvaluatedValue): string[] {
    const length = Math.max(this.textLength(left), this.textLength(right));
    const out: string[] = [];
    for (let i = 0; i < length; i++) out.push(this.textValueAt(left, i) + this.textValueAt(right, i));
    return out;
  }

  /** IF/IFF/IFN 的文本分支：逐根按条件选串；数值分支按引擎既有数值转文本口径成串。 */
  private textConditional(functionName: string, args: EvaluatedValue[], inverted: boolean): string[] {
    const condition = this.expectNumberArray(args[0], `${functionName} argument 1`);
    const whenTrue = inverted ? args[2] : args[1];
    const whenFalse = inverted ? args[1] : args[2];
    return condition.map((value, index) =>
      this.isTruthy(value) ? this.textValueAt(whenTrue, index) : this.textValueAt(whenFalse, index));
  }

  /**
   * V14-FORMULA-CTX-01：TR 真实波幅（TCalc.dll 官方文本）：
   * 「求真实波幅, (最高-最低),(最高-昨收),(最低-昨收)三者绝对值中的最大值. 用法: TR,求真实波幅. 例如:ATR:=MA(TR,10);」
   * 首根没有昨收 → 留空（与引擎 REF 口径一致，不伪造数值）。
   */
  private trueRange(): number[] {
    const bars = this.context.getMarketData();
    return bars.map((bar, index) => {
      const previousClose = index > 0 ? bars[index - 1].close : NaN;
      return Math.max(
        Math.abs(bar.high - bar.low),
        Math.abs(bar.high - previousClose),
        Math.abs(bar.low - previousClose),
      );
    });
  }

  /** OBV：成交量取本次方言的 VOL 口径（tdx 方言已是「手」），单精度累加，首根不参与。 */
  private tdxObv(): number[] {
    const bars = this.context.getMarketData();
    return tdxAligned.tdxOBV(bars.map(bar => bar.close), this.context.getMarketDataField('VOL'));
  }

  /**
   * V14-FORMULA-07：跨品种引用 `"399005$CLOSE"`。
   * 按日历日对齐到本次行情轴（缺失日期留空，与 HY_INDEX* 同口径）；字段未实现或本机无该品种日线时如实报缺。
   */
  protected crossSymbol(node: Pick<CrossSymbolReference, 'symbol' | 'market' | 'field' | 'location'>): number[] {
    const field = crossSymbolFields[node.field.toUpperCase()];
    const label = `"${node.market ? node.market.toUpperCase() : ''}${node.symbol}$${node.field}"`;
    if (!field) {
      return this.leaveUnsupported(label, node.location,
        `跨品种引用 ${label} 的字段未实现：官方支持 OPEN/HIGH/LOW/CLOSE/VOL/AMOUNT/VOLINSTK 与指标输出线，本训练器只实现行情字段；「$字段#周期」组合官方未定义`);
    }
    const provider = this.context.getCrossSymbolBars();
    if (!provider) {
      return this.leaveUnsupported(label, node.location,
        `跨品种引用 ${label} 需要注入跨品种日线数据源（evaluate 的 options.crossSymbolBars）；本次未注入，该行不生效`);
    }
    let otherBars: MarketData[] | undefined
    try {
      otherBars = provider(node.symbol, node.market)
    } catch (error) {
      // 数据源如实报错（例如市场不唯一：训练器不猜市场）——按行提示，不让整条公式失败。
      return this.leaveUnsupported(label, node.location, error instanceof Error ? error.message : String(error))
    }
    if (!otherBars) {
      return this.leaveUnsupported(label, node.location,
        `跨品种引用 ${label} 失败：本机没有 ${node.symbol} 的日线数据（官方要求引用品种的对应周期数据必须先下载到本地）`);
    }
    const byDate = new Map<string, number>();
    for (const bar of otherBars) {
      const raw = field === 'amount' ? (bar.amount ?? NaN) : (bar[field] as number);
      const value = field === 'volume' && this.context.dialect === 'tdx-a-share-v1'
        ? Math.fround(Math.fround(raw) / 100)
        : raw;
      byDate.set(localDateKey(bar.timestamp), value);
    }
    return this.context.getMarketData().map((bar) => {
      const value = byDate.get(localDateKey(bar.timestamp));
      return value === undefined ? NaN : value;
    });
  }

  private numberToText(value: EvaluatedValue, digits: number, functionName: string): string {
    if (typeof value === 'string') {
      throw new Error(`${functionName} 的第一个参数须为数值（通达信语义：${functionName}(A,N) 把数值转成字符串）`);
    }
    if (!this.isNumberArray(value)) {
      throw new Error(`${functionName} 的第一个参数须为数值序列（引擎语义：只接受数值，不接受文本或绘图事件）`);
    }
    if (value.length === 0) {
      throw new Error(`${functionName} 没有可成串的数值（本次没有行情数据）`);
    }
    return this.formatNumber(this.scalarOrArrayAt(value, value.length - 1), digits);
  }

  /**
   * M9-01 patch: stringify a VARCAT/STRCAT operand (string as-is; numeric series by latest bar value)
   */
  private textOperand(value: EvaluatedValue, functionName: string): string {
    if (typeof value === 'string') {
      return value;
    }
    if (this.isNumberArray(value)) {
      return String(this.scalarOrArrayAt(value, value.length - 1));
    }
    if (this.isTextSeries(value)) {
      // 非序列化函数（STRCAT）取末根成串；逐根拼接走 textSeriesConcat。
      return value[value.length - 1] ?? '';
    }
    throw new Error(`${functionName} arguments must be text or numeric`);
  }

  /**
   * V14-FORMULA-04: 固定位置绘图（DRAWTEXT_FIX / DRAWNUMBER_FIX）。
   * 官方口径：X、Y 为书写点在当前指标窗口内相对左上角的百分比（0~1），TYPE 0 左对齐、1 右对齐；
   * COND 不满足不绘制，ISLASTBAR 语义沿用既有实现。百分比越界、坐标无效、文本超限的可见告警与
   * 截断由画布投影层（web/src/formulaPlot.ts）给出；解释器只负责派发与逐柱取值，
   * 按价格定位的 DRAWTEXT/DRAWNUMBER/DRAWICON 语义一字不改。
   */
  private buildFixedDrawings(
    functionName: string,
    conditionValue: EvaluatedValue,
    xValue: EvaluatedValue,
    yValue: EvaluatedValue,
    typeValue: EvaluatedValue,
    textValue?: EvaluatedValue,
    numberValue?: EvaluatedValue,
  ): DrawingEventList {
    const condition = this.expectNumberArray(conditionValue, `${functionName} first argument`);
    const [x, y, type] = this.validateDrawingNumericArgs(
      functionName,
      condition.length,
      [xValue, yValue, typeValue],
    );
    const number = numberValue === undefined
      ? undefined
      : this.expectNumberArray(numberValue, `${functionName} fifth argument`);
    const drawings: DrawingEvent[] = [];

    for (let i = 0; i < condition.length; i++) {
      if (!this.isTruthy(condition[i])) {
        continue;
      }
      const event: DrawingEvent = {
        function: functionName,
        barIndex: i,
        values: {
          x: this.scalarOrArrayAt(x, i),
          y: this.scalarOrArrayAt(y, i),
          type: this.scalarOrArrayAt(type, i),
        },
      };
      if (number !== undefined) {
        event.values.value = this.scalarOrArrayAt(number, i);
      }
      if (textValue !== undefined) {
        event.text = this.textValueAt(textValue, i);
      }
      drawings.push(event);
    }

    return this.markDrawingEvents(drawings);
  }

  private buildStickLineDrawings(args: EvaluatedValue[]): DrawingEventList {
    const condition = this.expectNumberArray(args[0], 'STICKLINE first argument');
    const [price1, price2, width, empty] = this.validateDrawingNumericArgs(
      'STICKLINE',
      condition.length,
      args.slice(1),
    );
    const drawings: DrawingEvent[] = [];

    for (let i = 0; i < condition.length; i++) {
      if (!this.isTruthy(condition[i])) {
        continue;
      }
      drawings.push({
        function: 'STICKLINE',
        barIndex: i,
        values: {
          price1: this.scalarOrArrayAt(price1, i),
          price2: this.scalarOrArrayAt(price2, i),
          width: this.scalarOrArrayAt(width, i),
          empty: this.scalarOrArrayAt(empty, i),
        },
      });
    }

    return this.markDrawingEvents(drawings);
  }

  private buildDrawLineEvents(args: EvaluatedValue[]): DrawingEventList {
    const cond1 = this.expectNumberArray(args[0], 'DRAWLINE first argument');
    const cond2 = this.expectNumberArray(args[2], 'DRAWLINE third argument');
    if (cond1.length !== cond2.length) {
      throw new Error('DRAWLINE: condition array length mismatch');
    }

    const [price1, price2, expand] = this.validateDrawingNumericArgs(
      'DRAWLINE',
      cond1.length,
      [args[1], args[3], args[4]],
    );
    const drawings: DrawingEvent[] = [];
    let startIndex = -1;
    let startPrice = NaN;

    for (let i = 0; i < cond1.length; i++) {
      if (this.isTruthy(cond1[i])) {
        startIndex = i;
        startPrice = this.scalarOrArrayAt(price1, i);
      }
      if (startIndex < 0 || !this.isTruthy(cond2[i]) || i < startIndex) {
        continue;
      }

      drawings.push({
        function: 'DRAWLINE',
        barIndex: startIndex,
        values: {
          startBar: startIndex,
          startPrice,
          endBar: i,
          endPrice: this.scalarOrArrayAt(price2, i),
          expand: this.scalarOrArrayAt(expand, i),
        },
      });
      startIndex = -1;
      startPrice = NaN;
    }

    return this.markDrawingEvents(drawings);
  }

  private buildFullRangeDrawings(
    functionName: string,
    args: EvaluatedValue[],
    keys: string[],
  ): DrawingEventList {
    const length = this.drawingValueLength(functionName, args);
    const numericArgs = this.validateDrawingNumericArgs(functionName, length, args);
    const drawings: DrawingEvent[] = [];

    for (let i = 0; i < length; i++) {
      const values: Record<string, number> = {};
      for (let j = 0; j < keys.length; j++) {
        values[keys[j]] = this.scalarOrArrayAt(numericArgs[j], i);
      }
      drawings.push({
        function: functionName,
        barIndex: i,
        values,
      });
    }

    return this.markDrawingEvents(drawings);
  }

  private checkIntradayField(name: string): void {
    if (name === 'FROMOPEN' && this.context.dialect === 'tdx-a-share-v1') {
      this.missingClock();
    }
  }

  private missingClock(): never { throw new MissingFormulaDependency('FROMOPEN', 'FROMOPEN 需要盘中开盘时钟；日、周、月线不提供该数据'); }

  private calendarField(name: keyof typeof datetimeFunctions | 'PERIOD'): number[] {
    const tdx = this.context.dialect === 'tdx-a-share-v1';
    if (name === 'PERIOD') {
      return tdx ? constantSeries(this.context.getDataLength(), { '1D': 5, '1W': 6, '1M': 7 }[this.context.seriesTimeframe])
        : periodFunctions.PERIOD(this.context.getMarketDataField('TIMESTAMP'));
    }
    const values = datetimeFunctions[name](this.context.getCalendarTimestamps());
    if (tdx && name === 'DATE') return values.map(date => date - 19000000);
    if (tdx && name === 'WEEKDAY') return values.map(day => day % 7);
    return values;
  }

  private barStatus(): number[] {
    const length = this.context.getDataLength();
    const result = new Array(length).fill(2);
    if (length > 0) {
      result[0] = 1;
      result[length - 1] = length === 1 ? 1 : 3;
    }
    return result;
  }

  /** Identify fields ahead of local names without reading any bars. Both evaluation and argument binding use this rule. */
  protected priorityFieldReader(name: string): (() => number[]) | undefined {
    const key = name.toUpperCase();
    if (key === 'DRAWNULL') return () => new Array(this.context.getDataLength()).fill(NaN);
    if (key === 'FROMOPEN' && this.context.dialect === 'tdx-a-share-v1') return () => this.missingClock();
    const marketField = marketFieldsWithReader.get(key);
    if (marketField) return () => marketField.execute([], this.context);
    switch (key) {
      case 'DATE': case 'TIME': case 'YEAR': case 'MONTH':
      case 'DAY': case 'HOUR': case 'MINUTE': case 'WEEKDAY': case 'PERIOD':
        return () => this.calendarField(key);
      case 'BARSCOUNT': return () => periodFunctions.BARSCOUNT(this.context.getDataLength());
      case 'ISLASTBAR': return () => periodFunctions.ISLASTBAR(this.context.getDataLength());
    }
    return this.context.isMarketDataField(key) ? () => this.context.getMarketDataField(key) : undefined;
  }

  protected readName(node: NameOperand): EvaluatedValue {
    const value = this.nameReader(node)?.();
    if (value !== undefined) return value;
    this.failedOperand = node.location;
    throw new BlankableStatementError(`Undefined identifier: ${node.name}`);
  }

  // Resolution may be probed after a failed expression. Do not read a provider,
  // compute a series or record a missing dependency until the reader is invoked.
  private nameReader(node: NameOperand): (() => EvaluatedValue | undefined) | undefined {
    const name = node.name;
    const upperName = name.toUpperCase();
    const readField = this.priorityFieldReader(name);
    if (readField) return readField;
    if (this.context.hasVariable(name)) return () => {
      const value = this.context.getVariable(name);
      if (value === undefined) throw new BlankableStatementError(`Variable ${name} is undefined`);
      return value;
    };
    const parameter = this.context.getParameter(name);
    if (parameter !== undefined) return () => new Array<number>(this.context.getDataLength()).fill(parameter);
    const countBars = bareBarCounters.get(upperName);
    if (countBars) return () => countBars(this.context.getDataLength());

    // Formula-local definitions shadow bare market context functions and builtins.
    if (MARKET_CONTEXT_BARE_FUNCTIONS.includes(upperName)) return () => {
      const stockContext = this.requireStockContext(upperName);
      return readDependency(upperName, () => evaluateBareMarketContext(upperName, stockContext, this.context.getMarketData(), this.context.seriesTimeframe));
    };
    const builtinLine = builtinBareLine(upperName);
    if (builtinLine) return () => this.resolveIndicatorLine(builtinLine[0], builtinLine[1], this.context.getMarketData(),
      'DAY', this.context.getCrossPeriodResolver());
    if (upperName === 'OBV') return () => this.tdxObv();
    if (upperName === 'TR') return () => this.trueRange();
    const proprietaryReason = proprietaryReasonOf(upperName);
    if (proprietaryReason !== undefined) return () => this.leaveUnsupported(name, node.location, `本机取不到：${proprietaryReason}`);
    const pendingReason = pendingCapabilityReason(upperName);
    if (pendingReason) return () => { throw new MissingFormulaDependency(upperName, `${name} 暂不支持：${pendingReason}`); };
  }

  /**
   * Get the execution context
   * @returns Execution context
   */
  getContext(): ExecutionContext {
    return this.context;
  }
}

/** Compatibility visitor. Only this path walks the legacy expression tree. */
export class Interpreter extends FormulaKernels<Expression, FunctionCall> {
  visitProgram(program: Program): void {
    this.runStatements(program.body.map(statement => ({
      name: declaredNameOf(statement), output: statement.type === NodeType.OutputDeclaration,
      location: statementLocationOf(statement), label: statementLabelOf(statement),
      references: () => this.identifiers(statement), directNames: () => this.directNames(statement),
      execute: () => this.visitStatement(statement),
    })));
  }

  private *directNames(statement: Statement) {
    const stack: Expression[] = [];
    if (isExpressionStatement(statement)) stack.push(statement.expression);
    if (isOutputDeclaration(statement) || isVariableDeclaration(statement)) stack.push(statement.value);
    while (stack.length) {
      const node = stack.pop()!;
      if (isIdentifier(node)) yield node;
      if (isBinaryExpression(node)) stack.push(node.right, node.left);
      if (isUnaryExpression(node)) stack.push(node.operand);
    }
  }

  private *identifiers(statement: Statement) {
    const stack: unknown[] = [statement];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      const record = node as Record<string, unknown>;
      if (record.type === NodeType.Identifier) yield String(record.name);
      for (const value of Object.values(record)) if (value && typeof value === 'object') stack.push(value);
    }
  }

  visitVariableDeclaration(node: VariableDeclaration) { this.assign(node); }
  visitOutputDeclaration(node: OutputDeclaration) { this.output(node); }
  visitIdentifier(node: Identifier) { return this.readName(node); }

  /**
   * Visit a statement node
   * @param statement - Statement node
   */
  private visitStatement(statement: Statement): void {
    switch (statement.type) {
      case NodeType.VariableDeclaration:
        this.visitVariableDeclaration(statement as VariableDeclaration);
        break;
      case NodeType.OutputDeclaration:
        this.visitOutputDeclaration(statement as OutputDeclaration);
        break;
      case NodeType.ExpressionStatement: {
        // M9-01 patch: attach statement-level style metadata to drawing events (display-only)
        const stmt = statement as ExpressionStatement;
        const result = this.evaluateOperand(stmt.expression);
        if (Array.isArray(result) && !this.isNumberArray(result)) {
          const drawings = result as DrawingEvent[];
          if (stmt.style) {
            this.applyStatementStyle(drawings, stmt.style);
          }
          this.context.addDrawings(drawings);
        }
        break;
      }
      default:
        throw new Error(`Unknown statement type: ${statement.type}`);
    }
  }

  /** No observed price is needed to bind a literal, declared parameter or expression of fixed locals. */
  protected scalarOperand(expr: Expression, allowPointwise = false): number | undefined {
    switch (expr.type) {
      case NodeType.NumberLiteral: return (expr as NumberLiteral).value;
      case NodeType.Identifier: {
        const name = (expr as Identifier).name;
        if (this.priorityFieldReader(name)) return undefined;
        return this.context.hasVariable(name) ? (allowPointwise ? this.pointwiseLocals : this.constantLocals).get(name) : this.context.getParameter(name);
      }
      case NodeType.UnaryExpression: {
        const op = expr as UnaryExpression, value = this.scalarOperand(op.operand, allowPointwise);
        return value === undefined ? undefined : this.evaluateUnaryOperation(op.operator, value);
      }
      case NodeType.BinaryExpression: {
        const op = expr as BinaryExpression, left = this.scalarOperand(op.left, allowPointwise), right = this.scalarOperand(op.right, allowPointwise);
        return left === undefined || right === undefined ? undefined : this.evaluateBinaryOperation(left, op.operator, right);
      }
      case NodeType.FunctionCall: {
        if (!allowPointwise) return undefined;
        const call = expr as FunctionCall, kernel = fixedPointwise.get(call.name.toUpperCase());
        if (!kernel || kernel.length !== call.arguments.length) return undefined;
        const args = call.arguments.map(arg => this.scalarOperand(arg, true));
        if (args.some(n => n === undefined)) return undefined;
        return kernel(...args.map(n => [n!]))[0]; // same kernel as series evaluation, no market input
      }
      default: return undefined;
    }
  }

  /**
   * Visit an expression node
   * @param expression - Expression node
   * @returns Evaluated value as number array
   */
  protected evaluateOperand(expression: Expression): EvaluatedValue {
    try {
      return this.visitOperand(expression);
    } catch (error) {
      this.failedOperand ??= (expression as { location?: Identifier['location'] }).location;
      throw error;
    }
  }

  private visitOperand(expression: Expression): EvaluatedValue {
    switch (expression.type) {
      case NodeType.BinaryExpression:
        return this.visitBinaryExpression(expression as BinaryExpression);
      case NodeType.UnaryExpression:
        return this.visitUnaryExpression(expression as UnaryExpression);
      case NodeType.FunctionCall:
        return this.visitFunctionCall(expression as FunctionCall);
      case NodeType.Identifier:
        return this.visitIdentifier(expression as Identifier);
      case NodeType.NumberLiteral:
        return this.visitNumberLiteral(expression as NumberLiteral);
      case NodeType.StringLiteral:
        return this.visitStringLiteral(expression as StringLiteral);
      case NodeType.PeriodReference:
        // M9-02 patch: cross-period / cross-formula reference node
        return this.reference(expression as PeriodReference);
      case NodeType.CrossSymbolReference:
        return this.crossSymbol(expression as CrossSymbolReference);
      default:
        throw new Error(`Unknown expression type: ${expression.type}`);
    }
  }

  /**
   * Visit a binary expression
   * @param node - BinaryExpression node
   * @returns Evaluated value as number array
   */
  visitBinaryExpression(node: BinaryExpression): number[] {
    const left = this.expectNumberArray(this.evaluateOperand(node.left), 'binary left operand');
    const right = this.expectNumberArray(this.evaluateOperand(node.right), 'binary right operand');

    // Ensure both arrays have the same length
    const length = Math.min(left.length, right.length);
    const result: number[] = new Array(length);

    for (let i = 0; i < length; i++) {
      result[i] = this.evaluateBinaryOperation(left[i], node.operator, right[i]);
    }

    return result;
  }

  /**
   * Visit a unary expression
   * @param node - UnaryExpression node
   * @returns Evaluated value as number array
   */
  visitUnaryExpression(node: UnaryExpression): number[] {
    const operand = this.expectNumberArray(this.evaluateOperand(node.operand), 'unary operand');
    const result: number[] = new Array(operand.length);

    for (let i = 0; i < operand.length; i++) {
      result[i] = this.evaluateUnaryOperation(node.operator, operand[i]);
    }

    return result;
  }

  private visitStringLiteral(node: StringLiteral): string {
    return node.value;
  }

  /**
   * Visit a number literal
   * @param node - NumberLiteral node
   * @returns Evaluated value as number array (all elements are the same)
   */
  visitNumberLiteral(node: NumberLiteral): number[] {
    // Create an array with the same length as market data, all values are the literal
    const length = this.context.getDataLength();
    return new Array(length).fill(node.value);
  }
}
