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
} from '../parser/ast/nodes';
import { DrawingEvent } from '../types/FormulaResult';
import { ExecutionContext } from './Context';
import * as functions from './functions';
import * as marketDataFunctions from './functions/marketData';
import * as datetimeFunctions from './functions/datetime';
import * as periodFunctions from './functions/period';
import { isPendingCapability, MissingFormulaDependency, readDependency } from '../capabilities';
import { tdxEMA, tdxMA } from './functions/math';
import { referencedHistory } from './functions/reference';
import * as patternFunctions from './functions/pattern';
import * as chipFunctions from './functions/chip';
import * as technicalFunctions from './functions/technical';
import * as statisticsFunctions from './functions/statistics';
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
  alignIndexField, industryIndexFields,
  finance3Type,
  constantSeries,
  evaluateBareMarketContext,
  marketBlockName,
  prefixMatchSeries,
  requireIndexBars,
} from '../marketContext';

import { builtinBareLine } from '../builtinIndicators';

const marketFieldsWithReader = new Map(marketDataFunctions.getAllMarketDataFunctions().map(field => [field.name, field]));

// Explicit whitelist: each kernel depends only on its scalar operands (never bars, dates or warmup).
const fixedPointwise = new Map<string, (...args: number[][]) => number[]>([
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
type EvaluatedValue = number[] | string | DrawingEventList;

/**
 * Interpreter executes formulas by traversing the AST
 * Uses visitor pattern to evaluate expressions and statements
 */
export class Interpreter {
  // FINANCE identifiers and explicit TDX EMA periods accept pure fixed expressions, never observed series.
  private readonly pointwiseLocals = new Map<string, number>();
  private readonly constantLocals = new Map<string, number>();
  // Output names that only produced drawing events and therefore have no numeric
  // series; compatibility previews skip later arithmetic on them instead of throwing.
  private readonly previewDrawingOnlyNames = new Set<string>();
  private readonly builtins: BuiltinIndicatorProvider;
  private context: ExecutionContext;

  /**
   * Create a new interpreter
   * @param context - Execution context with market data and function registry
   */
  constructor(context: ExecutionContext) {
    this.context = context;
    this.builtins = context.getCrossPeriodResolver()?.builtinIndicators ?? createDefaultBuiltinIndicatorProvider();
  }

  /**
   * Execute a program (root AST node)
   * @param program - Program AST node
   * @param options - Preview compatibility skips a statement whose runtime data is
   *   unavailable and records a warning; strict evaluation remains the default.
   * @returns Compatibility warnings in statement order (empty unless enabled)
   */
  visitProgram(program: Program, options?: { continueOnError?: boolean }): string[] {
    const warnings: string[] = [];
    const skippedNames = new Set<string>();
    for (let index = 0; index < program.body.length; index += 1) {
      const statement = program.body[index];
      if (!options?.continueOnError) {
        this.visitStatement(statement);
        continue;
      }
      try {
        this.visitStatement(statement);
      } catch (error) {
        // Only unavailable data/context may be skipped. Syntax-like or structural
        // errors (reference cycles, invalid arguments) must stay fatal.
        if (error instanceof MissingFormulaDependency) {
          const declared = statement as VariableDeclaration | OutputDeclaration;
          if (declared.type === NodeType.VariableDeclaration || declared.type === NodeType.OutputDeclaration) {
            skippedNames.add(declared.name);
          }
          warnings.push(`兼容预览：第 ${index + 1} 条语句未执行（${error.field}：${error.message}）`);
          continue;
        }
        // A name defined by a skipped statement is unavailable downstream; skip
        // only that exact identifier, never a misspelled or undeclared one.
        const undefinedName = error instanceof Error
          ? /^Undefined identifier: (.+)$/.exec(error.message)?.[1]
          : undefined;
        const drawingOnly = undefinedName !== undefined && this.previewDrawingOnlyNames.has(undefinedName);
        if (undefinedName && (skippedNames.has(undefinedName) || drawingOnly)) {
          const declared = statement as VariableDeclaration | OutputDeclaration;
          if (declared.type === NodeType.VariableDeclaration || declared.type === NodeType.OutputDeclaration) {
            skippedNames.add(declared.name);
          }
          const reason = drawingOnly ? `依赖 ${undefinedName} 只有绘制结果、没有数值序列` : `依赖 ${undefinedName} 来自已跳过的语句`;
          warnings.push(`兼容预览：第 ${index + 1} 条语句未执行（${reason}）`);
          continue;
        }
        throw error;
      }
    }
    return warnings;
  }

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
        const result = this.visitExpression(stmt.expression);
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

  /**
   * M9-01 patch: merge statement-level drawing style into each drawing event
   * @param drawings - Drawing events to decorate
   * @param style - Style parsed from the statement modifier
   */
  private applyStatementStyle(drawings: DrawingEvent[], style: DrawingStyle): void {
    for (const event of drawings) {
      event.style = { ...event.style, ...style };
    }
  }

  /** No observed price is needed to bind a literal, declared parameter or expression of fixed locals. */
  private scalarOperand(expr: Expression, allowPointwise = false): number | undefined {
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

  private rememberConstant(name: string, expr: Expression): void {
    const value = this.scalarOperand(expr);
    const fixed = value ?? this.scalarOperand(expr, true);
    if (fixed === undefined) this.pointwiseLocals.delete(name); else this.pointwiseLocals.set(name,fixed);
    if (value === undefined) this.constantLocals.delete(name); else this.constantLocals.set(name, value);
  }

  visitVariableDeclaration(node: VariableDeclaration): void {
    const value = this.visitExpression(node.value);
    if (this.isDrawingEventArray(value)) {
      // M9-01 patch: statement-level style also decorates drawings held in variables
      if (node.style) {
        this.applyStatementStyle(value, node.style);
      }
      this.context.addDrawings(value);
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
  visitOutputDeclaration(node: OutputDeclaration): void {
    const value = this.visitExpression(node.value);
    if (this.isDrawingEventArray(value)) {
      if (node.style) this.applyStatementStyle(value, node.style);
      this.context.addDrawings(value);
      this.previewDrawingOnlyNames.add(node.name);
      return;
    }
    const numericValue = this.expectNumberArray(value, node.name);
    this.rememberConstant(node.name, node.value);
    this.context.setOutput(node.name, numericValue);
    this.context.setVariable(node.name, numericValue);
  }

  /**
   * Visit an expression node
   * @param expression - Expression node
   * @returns Evaluated value as number array
   */
  private visitExpression(expression: Expression): EvaluatedValue {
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
        return this.visitPeriodReference(expression as PeriodReference);
      default:
        throw new Error(`Unknown expression type: ${expression.type}`);
    }
  }

  /**
   * M9-02 patch: evaluate a cross-period / cross-formula reference node.
   * The referenced line is computed on the resampled higher-period series and
   * broadcast back onto the daily axis (trailing week/month aggregated as-of
   * each day). Builtin indicators use the TDX convention table; other names go
   * through the injected auxiliary formula registry.
   */
  private visitPeriodReference(node: PeriodReference): number[] {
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
   * Visit a binary expression
   * @param node - BinaryExpression node
   * @returns Evaluated value as number array
   */
  visitBinaryExpression(node: BinaryExpression): number[] {
    const left = this.expectNumberArray(this.visitExpression(node.left), 'binary left operand');
    const right = this.expectNumberArray(this.visitExpression(node.right), 'binary right operand');

    // Ensure both arrays have the same length
    const length = Math.min(left.length, right.length);
    const result: number[] = new Array(length);

    for (let i = 0; i < length; i++) {
      result[i] = this.evaluateBinaryOperation(left[i], node.operator, right[i]);
    }

    return result;
  }

  /**
   * Evaluate a binary operation on two numbers
   * @param left - Left operand
   * @param operator - Binary operator
   * @param right - Right operand
   * @returns Result of the operation
   */
  private evaluateBinaryOperation(left: number, operator: BinaryOperator, right: number): number {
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
   * Visit a unary expression
   * @param node - UnaryExpression node
   * @returns Evaluated value as number array
   */
  visitUnaryExpression(node: UnaryExpression): number[] {
    const operand = this.expectNumberArray(this.visitExpression(node.operand), 'unary operand');
    const result: number[] = new Array(operand.length);

    for (let i = 0; i < operand.length; i++) {
      result[i] = this.evaluateUnaryOperation(node.operator, operand[i]);
    }

    return result;
  }

  /**
   * Evaluate a unary operation on a number
   * @param operator - Unary operator
   * @param operand - Operand
   * @returns Result of the operation
   */
  private evaluateUnaryOperation(operator: UnaryOperator, operand: number): number {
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
   * Visit a function call
   * @param node - FunctionCall node
   * @returns Evaluated value as number array
   */
  visitFunctionCall(node: FunctionCall): EvaluatedValue {
    const functionName = node.name.toUpperCase();
    if (functionName === 'FROMOPEN' && node.arguments.length !== 0) throw new Error(`FROMOPEN expects 0 arguments, got ${node.arguments.length}`);
    this.checkIntradayField(functionName);
    // 固定位置文字是纯绘制指令：训练器没有窗格坐标，按“接受但不显示”处理，
    // 不伪造文字，也不因为文字参数里的板块/财务数据缺失而阻断数值预览。
    if (functionName === 'DRAWTEXT_FIX' || functionName === 'DRAWNUMBER_FIX') {
      // TDX fixed-position text takes 5 args; DRAWNUMBER_FIX is documented with 5
      // (condition, x, y, type, number) and some formulas omit the type.
      const valid = functionName === 'DRAWTEXT_FIX'
        ? node.arguments.length === 5
        : node.arguments.length === 4 || node.arguments.length === 5;
      if (!valid) {
        const expected = functionName === 'DRAWTEXT_FIX' ? '5' : '4 or 5';
        throw new Error(`${functionName} expects ${expected} arguments, got ${node.arguments.length}`);
      }
      return this.markDrawingEvents([]);
    }
    if (functionName === 'FINANCE') {
      if (node.arguments.length !== 1) throw new Error(`FINANCE expects 1 argument, got ${node.arguments.length}`);
      const id = this.scalarOperand(node.arguments[0], true);
      if (id === undefined || !Number.isSafeInteger(id) || id < 0) throw new Error('FINANCE 的编号必须是固定的非负整数');
      if (id !== 3) throw new MissingFormulaDependency(`FINANCE(${id})`,
        `FINANCE(N) 仅实现 N=3（品种类型），收到 N=${id}——其余编号显式未实现，不返回假值`);
      return constantSeries(this.context.getDataLength(), readDependency('FINANCE(3)', () => finance3Type(this.requireStockContext('FINANCE(3)'), this.context.dialect)));
    }

    if (functionName === 'EMA' && this.context.dialect === 'tdx-a-share-v1') {
      if (node.arguments.length !== 2) throw new Error(`EMA expects 2 arguments, got ${node.arguments.length}`);
      const period = this.scalarOperand(node.arguments[1], true);
      if (period === undefined) throw new Error('EMA 周期必须是固定正整数');
      return tdxEMA(this.expectNumberArray(this.visitExpression(node.arguments[0]), 'EMA argument 1'), period);
    }
    // Evaluate all arguments
    const args = node.arguments.map((arg) => this.visitExpression(arg));
    const numericArgs = (): number[][] =>
      args.map((arg, index) => this.expectNumberArray(arg, `${functionName} argument ${index + 1}`));

    const countBars = bareBarCounters.get(functionName);
    if (countBars) {
      if (args.length) throw new Error(`${functionName} expects 0 arguments, got ${args.length}`);
      return countBars(this.context.getDataLength());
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
        return this.visitNumberLiteral({ type: NodeType.NumberLiteral, value: NaN });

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

      case 'VARCAT':
      case 'STRCAT':
        {
        // M9-01 patch: string concatenation (TDX VARCAT/STRCAT); usable as DRAWTEXT text argument.
        // Numeric series arguments stringify by their latest bar value (CONST display convention).
        if (args.length !== 2) {
          throw new Error(`${functionName} expects 2 arguments, got ${args.length}`);
        }
        return this.textOperand(args[0], functionName) + this.textOperand(args[1], functionName);
        }

      case 'VAR2STR':
        if (args.length !== 2) {
          throw new Error(`${functionName} expects 2 arguments, got ${args.length}`);
        }
        throw new MissingFormulaDependency('VAR2STR', 'VAR2STR 的逐柱字符串序列语义尚未实现；请改用 CON2STR 取末值文本');

      case 'CON2STR':
        {
        // TDX CON2STR：取序列末值并按固定小数位格式化，供 DRAWTEXT/STRCAT 使用。
        if (args.length !== 2) {
          throw new Error(`${functionName} expects 2 arguments, got ${args.length}`);
        }
        const numeric = this.expectNumberArray(args[0], `${functionName} argument 1`);
        const decimals = this.getConstantValue(this.expectNumberArray(args[1], `${functionName} argument 2`));
        if (!Number.isFinite(decimals) || decimals < 0 || decimals > 6) throw new Error(`${functionName} 小数位必须是 0-6 的固定整数`);
        const latest = numeric.length ? numeric[numeric.length - 1] : NaN;
        return Number.isFinite(latest) ? latest.toFixed(Math.trunc(decimals)) : '';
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

      default:
        if (isPendingCapability(functionName)) throw new MissingFormulaDependency(functionName, `Unknown function: ${node.name}`);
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

  private isNumberArray(value: EvaluatedValue): value is number[] {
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

  private expectNumberArray(value: EvaluatedValue, label: string): number[] {
    if (!this.isNumberArray(value)) {
      throw new Error(`${label} must be numeric`);
    }
    return value;
  }

  private visitStringLiteral(node: StringLiteral): string {
    // TDX external-index references are written as quoted symbols ("999999$CLOSE").
    // They are data, not text; without a provider they must not become a string that
    // later breaks numeric arithmetic with an opaque "binary left operand" error.
    if (/^\d{6}\$[A-Za-z]+$/.test(node.value)) {
      throw new MissingFormulaDependency(node.value, `外部指数引用 ${node.value} 未接入：当前上下文没有其他证券或指数的行情`);
    }
    return node.value;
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
   * M9-01 patch: stringify a VARCAT/STRCAT operand (string as-is; numeric series by latest bar value)
   */
  private textOperand(value: EvaluatedValue, functionName: string): string {
    if (typeof value === 'string') {
      return value;
    }
    if (this.isNumberArray(value)) {
      return String(this.scalarOrArrayAt(value, value.length - 1));
    }
    throw new Error(`${functionName} arguments must be text or numeric`);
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

  /** TDX TR: max(H-L, |prevC-H|, |prevC-L|); the first bar has no previous close. */
  private trueRange(): number[] {
    const high = this.context.getMarketDataField('HIGH');
    const low = this.context.getMarketDataField('LOW');
    const close = this.context.getMarketDataField('CLOSE');
    return high.map((value, index) => {
      const previousClose = index > 0 ? close[index - 1] : NaN;
      const ranges = [value - low[index]];
      if (Number.isFinite(previousClose)) {
        ranges.push(Math.abs(previousClose - value), Math.abs(previousClose - low[index]));
      }
      return Math.max(...ranges);
    });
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
  private priorityFieldReader(name: string): (() => number[]) | undefined {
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

  visitIdentifier(node: Identifier): EvaluatedValue {
    const name = node.name;
    const upperName = name.toUpperCase();
    const readField = this.priorityFieldReader(name);
    if (readField) return readField();

    // Check if it's a variable
    if (this.context.hasVariable(name)) {
      const value = this.context.getVariable(name);
      if (value === undefined) {
        throw new Error(`Variable ${name} is undefined`);
      }
      return value;
    }

    // TDX TR (true range) is a builtin indicator used without parentheses.
    if (upperName === 'TR') return this.trueRange();

    const parameter = this.context.getParameter(name);
    if (parameter !== undefined) return new Array<number>(this.context.getDataLength()).fill(parameter);

    const countBars = bareBarCounters.get(upperName);
    if (countBars) return countBars(this.context.getDataLength());

    // M9-03 patch: market-context block/index functions used without parentheses
    // (e.g. `CCC:=HY_INDEXC;`), resolved AFTER user variables — a formula-local
    // definition takes precedence, same rule as the M9-02 bare builtin lines.
    if ((MARKET_CONTEXT_BARE_FUNCTIONS as readonly string[]).includes(upperName)) {
      const stockContext = this.requireStockContext(upperName);
      const bareValue = readDependency(upperName, () => evaluateBareMarketContext(upperName, stockContext, this.context.getMarketData(), this.context.seriesTimeframe));
      if (bareValue !== undefined) {
        return bareValue;
      }
    }

    // M9-02 patch: bare builtin indicator identifiers (current period, TDX
    // convention) — resolved AFTER user variables so a formula-local
    // `MACD := ...` definition takes precedence (本机公式D full formula shape).
    const builtinLine = builtinBareLine(upperName);
    if (builtinLine) return this.resolveIndicatorLine(builtinLine[0], builtinLine[1], this.context.getMarketData(),
      'DAY', this.context.getCrossPeriodResolver());

    if (upperName === 'HY_INDEXADV' || upperName === 'HY_INDEXDEC') {
      throw new MissingFormulaDependency(upperName, `${name} 需要行业成分当日涨跌家数，当前上下文未提供板块宽度数据`);
    }
    if (['FROMOPEN','TOTALFZNUM','ZSBLOCK'].includes(upperName)) throw new MissingFormulaDependency(upperName, `Undefined identifier: ${name}`);
    throw new Error(`Undefined identifier: ${name}`);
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

  /**
   * Get the execution context
   * @returns Execution context
   */
  getContext(): ExecutionContext {
    return this.context;
  }
}
