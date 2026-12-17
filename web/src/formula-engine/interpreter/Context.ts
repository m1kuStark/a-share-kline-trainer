import type { FormulaDialect, FormulaTimeframe, MarketData } from '../types/MarketData';
import { DrawingEvent } from '../types/FormulaResult';
import { FunctionRegistry } from './FunctionRegistry';
import { CrossPeriodResolver } from '../crossPeriod';
import { StockContext } from '../marketContext';
import { BlankableStatementError } from '../statementFailures';

const MARKET_DATA_FIELD_NAMES = new Set([
  'OPEN', 'CLOSE', 'HIGH', 'LOW', 'VOLUME', 'VOL', 'V',
  'O', 'C', 'H', 'L', 'AMO',
  'TIMESTAMP', 'AMOUNT', 'TRADABLESHARES', 'ADVANCE', 'DECLINE',
]);

export function isMarketDataFieldName(name: string): boolean {
  return MARKET_DATA_FIELD_NAMES.has(name.toUpperCase());
}

/**
 * V14-FORMULA-10：本机取不到的专有数据调用（按行提示，不阻断其余语句求值）。
 * 这一行留空（NaN），既不返回假值，也不让整条公式失败。
 */
export interface UnsupportedCallDiagnostic {
  /** 触发写法（函数名、FINANCE(n)、带引号的跨品种引用，或出错语句的声明名）。 */
  name: string;
  /** 一基行号；解析器未记录位置时为 null。 */
  line: number | null;
  /** 一基列号；解析器未记录位置时为 null。 */
  column: number | null;
  /** 人话原因：为什么这一行不生效。 */
  reason: string;
  /**
   * V14-FORMULA-CTX-01：这一行为什么不生效。
   * - unsupported：本机取不到的专有数据（既有口径）；
   * - runtime：本行运行期出错（未定义变量、类型不符、上下文缺数据等）；
   * - downstream：本行引用了上游出错行的结果，跟着留空。
   * 缺省按 unsupported 解释（兼容既有调用方）。
   */
  kind?: 'unsupported' | 'runtime' | 'downstream';
  /** downstream 时：上游出错行号。 */
  upstreamLine?: number | null;
}

/**
 * ExecutionContext manages the state during formula interpretation
 * Maintains market data, variables, outputs, and function registry
 */
export class ExecutionContext {
  /** Market data arrays for OHLCV */
  private marketData: MarketData[];

  /** User-defined variables (M9-03 patch: string values allowed — string-typed context intermediates, e.g. STRCAT chains;
   * V14-FORMULA-09: per-bar text series allowed — VAR2STR/VARCAT 的逐根成串结果) */
  private variables: Map<string, number[] | string | string[]>;

  /** Output declarations */
  private outputs: Map<string, number[]>;

  /** Rendering-agnostic drawing events */
  private drawings: DrawingEvent[];

  /** Function registry for built-in functions */
  private functionRegistry: FunctionRegistry;

  /** M9-02 patch: injected cross-period reference resolver (optional) */
  private crossPeriodResolver?: CrossPeriodResolver;

  /** M9-03 patch: injected market context of the evaluated stock (optional) */
  private stockContext?: StockContext;

  /** V14-FORMULA-07: injected cross-symbol daily bars provider (optional) */
  private crossSymbolBars?: (symbol: string, market?: string) => MarketData[] | undefined;

  /** V14-FORMULA-03: injected local finance snapshot reader (optional) */
  private financeValue?: (id: number) => number | undefined;

  /** V14-FORMULA-02: injected block names of the evaluated security (optional) */
  private blockNames?: readonly string[];

  /** 现势数据（本机当前财务快照与板块成员表）能否用于本次求值。 */
  private currentDataAllowed = true;

  /** V14-FORMULA-10：本机取不到的专有数据调用（按行提示）。 */
  private unsupportedCalls: UnsupportedCallDiagnostic[] = [];
  // Sidecar only: the public unsupported array retains its original shape and coordinates.
  readonly callOutcomes = new Map<UnsupportedCallDiagnostic, {
    location?: { line: number; column: number }; hasValue: boolean;
    operand?: { line: number; column: number };
    others?: { line: number; column: number; reason: string }[];
  }>();

  /**
   * Create a new execution context
   * @param marketData - Array of market data records
   * @param functionRegistry - Registry of available functions
   * @param seriesTimeframe - Actual axis of this evaluation, including auxiliary references
   */
  constructor(
    marketData: MarketData[],
    functionRegistry: FunctionRegistry,
    readonly seriesTimeframe: FormulaTimeframe = '1D',
    private readonly parameters?: ReadonlyMap<string, number>,
    readonly dialect: FormulaDialect = 'trainer-legacy',
  ) {
    if (dialect !== 'trainer-legacy' && dialect !== 'tdx-a-share-v1') throw new Error(`未知公式方言：${dialect}`);
    this.marketData = marketData;
    this.variables = new Map();
    this.outputs = new Map();
    this.drawings = [];
    this.functionRegistry = functionRegistry;
  }

  /**
   * M9-02 patch: raw market data access for period resampling / reference broadcast
   */
  getMarketData(): MarketData[] {
    return this.marketData;
  }

  /**
   * M9-02 patch: set the cross-period reference resolver (engine-injected)
   */
  setCrossPeriodResolver(resolver: CrossPeriodResolver): void {
    this.crossPeriodResolver = resolver;
  }

  /**
   * M9-02 patch: get the cross-period reference resolver (undefined when not injected)
   */
  getCrossPeriodResolver(): CrossPeriodResolver | undefined {
    return this.crossPeriodResolver;
  }

  /**
   * M9-03 patch: set the market context of the evaluated stock (engine-injected)
   */
  setStockContext(context: StockContext | undefined): void {
    this.stockContext = context;
  }

  /**
   * M9-03 patch: get the injected market context (undefined when not injected —
   * market-context functions then raise human-readable errors)
   */
  getStockContext(): StockContext | undefined {
    return this.stockContext;
  }

  /**
   * Get market data array for a specific field
   * @param field - Field name (OPEN, CLOSE, HIGH, LOW, VOLUME, AMOUNT, TIMESTAMP, TRADABLESHARES, ADVANCE, DECLINE)
   * @returns Array of values for the field
   */
  getMarketDataField(field: string): number[] {
    const upperField = field.toUpperCase();

    switch (upperField) {
      case 'OPEN':
      case 'O':
        return this.marketData.map((d) => d.open);
      case 'CLOSE':
      case 'C':
        return this.marketData.map((d) => d.close);
      case 'HIGH':
      case 'H':
        return this.marketData.map((d) => d.high);
      case 'LOW':
      case 'L':
        return this.marketData.map((d) => d.low);
      case 'VOLUME':
      case 'VOL':
      case 'V':
        // TDX converts shares to binary32 before dividing, then stores lots as binary32.
        return this.dialect === 'tdx-a-share-v1'
          ? this.marketData.map((d) => Math.fround(Math.fround(d.volume) / 100))
          : this.marketData.map((d) => d.volume);
      case 'TIMESTAMP':
        return this.marketData.map((d) => d.timestamp);
      case 'AMOUNT':
      case 'AMO':
        return this.marketData.map((d) => d.amount ?? NaN);
      case 'TRADABLESHARES':
        return this.marketData.map((d) => d.tradableShares ?? NaN);
      case 'ADVANCE':
        return this.marketData.map((d) => d.advance ?? NaN);
      case 'DECLINE':
        return this.marketData.map((d) => d.decline ?? NaN);
      default:
        throw new Error(`Unknown market data field: ${field}`);
    }
  }

  /** Calendar fields use the already disclosed bar, never the host clock. */
  getCalendarTimestamps(): number[] {
    if (this.dialect === 'trainer-legacy') return this.getMarketDataField('TIMESTAMP');
    return this.marketData.map(bar => {
      if (bar.periodEndTimestamp === null) throw new BlankableStatementError('该周期只保留了图表分组键，缺少已披露的末交易日，无法计算日期字段');
      return bar.periodEndTimestamp ?? bar.timestamp;
    });
  }

  /**
   * Get the length of market data
   * @returns Number of data points
   */
  getDataLength(): number {
    return this.marketData.length;
  }

  /**
   * V14-FORMULA-07: set the cross-symbol daily bars provider (engine-injected).
   * 返回 undefined 表示本机没有该品种的日线；调用方必须如实报缺，不得用空数组冒充。
   */
  setCrossSymbolBars(provider: ((symbol: string, market?: string) => MarketData[] | undefined) | undefined): void {
    this.crossSymbolBars = provider;
  }

  getCrossSymbolBars(): ((symbol: string, market?: string) => MarketData[] | undefined) | undefined {
    return this.crossSymbolBars;
  }

  /** V14-FORMULA-03：注入本机财务数据源（engine-injected）。 */
  setFinanceValue(provider: ((id: number) => number | undefined) | undefined): void {
    this.financeValue = provider;
  }

  getFinanceValue(): ((id: number) => number | undefined) | undefined {
    return this.financeValue;
  }

  /** V14-FORMULA-02：注入被评估证券所属的板块名集合（engine-injected）。 */
  setBlockNames(names: readonly string[] | undefined): void {
    this.blockNames = names;
  }

  getBlockNames(): readonly string[] | undefined {
    return this.blockNames;
  }

  /** 现势数据闸门：训练推进日、遮蔽与回放不得用现势数据补算历史时点。 */
  setAllowsCurrentData(allowed: boolean): void {
    this.currentDataAllowed = allowed;
  }

  allowsCurrentData(): boolean {
    return this.currentDataAllowed;
  }

  /** V14-FORMULA-10：记录一条「本机取不到」提示（同一求值内按出现顺序累积）。 */
  addUnsupportedCall(diagnostic: UnsupportedCallDiagnostic): void {
    this.unsupportedCalls.push(diagnostic);
  }

  getUnsupportedCalls(): readonly UnsupportedCallDiagnostic[] {
    return this.unsupportedCalls;
  }

  /**
   * Set a variable value
   * @param name - Variable name
   * @param value - Variable value (array; M9-03 patch: string allowed for text intermediates;
   *   V14-FORMULA-09: per-bar text series allowed)
   */
  setVariable(name: string, value: number[] | string | string[]): void {
    this.variables.set(name, value);
  }

  /**
   * Get a variable value
   * @param name - Variable name
   * @returns Variable value (array, string or per-bar text series) or undefined if not found
   */
  getVariable(name: string): number[] | string | string[] | undefined {
    return this.variables.get(name);
  }

  /**
   * Check if a variable exists
   * @param name - Variable name
   * @returns True if variable exists
   */
  hasVariable(name: string): boolean {
    return this.variables.has(name);
  }

  getParameter(name: string): number | undefined {
    return this.parameters?.get(name.toUpperCase());
  }

  /**
   * Set an output value
   * @param name - Output name
   * @param value - Output value (array)
   */
  setOutput(name: string, value: number[]): void {
    this.outputs.set(name, value);
  }

  /**
   * Append drawing events emitted by a formula function
   * @param drawings - Drawing events to append
   */
  addDrawings(drawings: DrawingEvent[]): void {
    this.drawings.push(...drawings);
  }

  /** 当前已累积的绘图条数（语句级降级用它做回滚点）。 */
  getDrawingCount(): number {
    return this.drawings.length;
  }

  /** V14-FORMULA-CTX-01：丢弃某条语句中途产生的绘图（半句产物不能留在图上）。 */
  truncateDrawings(count: number): void {
    if (this.drawings.length > count) this.drawings.length = count;
  }

  /**
   * Get an output value
   * @param name - Output name
   * @returns Output value (array) or undefined if not found
   */
  getOutput(name: string): number[] | undefined {
    return this.outputs.get(name);
  }

  /**
   * Get all outputs
   * @returns Map of output names to values
   */
  getOutputs(): Map<string, number[]> {
    return this.outputs;
  }

  /**
   * Get all drawing events
   * @returns Rendering-agnostic drawing events
   */
  getDrawings(): DrawingEvent[] {
    return this.drawings;
  }

  /**
   * Get all variables
   * @returns Map of variable names to values (M9-03 patch: string values possible)
   */
  getVariables(): Map<string, number[] | string | string[]> {
    return this.variables;
  }

  /**
   * Get the function registry
   * @returns Function registry
   */
  getFunctionRegistry(): FunctionRegistry {
    return this.functionRegistry;
  }

  /**
   * Check if a name is a market data field
   * @param name - Name to check
   * @returns True if it's a market data field
   */
  isMarketDataField(name: string): boolean {
    return isMarketDataFieldName(name);
  }
}
