import type { FormulaDialect, FormulaTimeframe, MarketData } from '../types/MarketData';
import { DrawingEvent } from '../types/FormulaResult';
import { FunctionRegistry } from './FunctionRegistry';
import { CrossPeriodResolver } from '../crossPeriod';
import { StockContext } from '../marketContext';

const MARKET_DATA_FIELD_NAMES = new Set([
  'OPEN', 'CLOSE', 'HIGH', 'LOW', 'VOLUME', 'VOL', 'V',
  'O', 'C', 'H', 'L', 'AMO',
  'TIMESTAMP', 'AMOUNT', 'TRADABLESHARES', 'ADVANCE', 'DECLINE',
]);

export function isMarketDataFieldName(name: string): boolean {
  return MARKET_DATA_FIELD_NAMES.has(name.toUpperCase());
}

/**
 * ExecutionContext manages the state during formula interpretation
 * Maintains market data, variables, outputs, and function registry
 */
export class ExecutionContext {
  /** Market data arrays for OHLCV */
  private marketData: MarketData[];

  /** User-defined variables (M9-03 patch: string values allowed — string-typed context intermediates, e.g. STRCAT chains) */
  private variables: Map<string, number[] | string>;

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
      if (bar.periodEndTimestamp === null) throw new Error('该周期只保留了图表分组键，缺少已披露的末交易日，无法计算日期字段');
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
   * Set a variable value
   * @param name - Variable name
   * @param value - Variable value (array; M9-03 patch: string allowed for text intermediates)
   */
  setVariable(name: string, value: number[] | string): void {
    this.variables.set(name, value);
  }

  /**
   * Get a variable value
   * @param name - Variable name
   * @returns Variable value (array or string) or undefined if not found
   */
  getVariable(name: string): number[] | string | undefined {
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
  getVariables(): Map<string, number[] | string> {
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
