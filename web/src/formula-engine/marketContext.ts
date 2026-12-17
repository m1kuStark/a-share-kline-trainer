/**
 * Market-context functions core (M9-03 patch layer).
 *
 * Frozen semantics (task card M9-03, 2026-10-28):
 * - Legacy `FINANCE(3)` = instrument board type derived from the security code prefix
 *   (constant series): 60/00 → 1 沪深主板 (frozen workspace convention);
 *   688/689 → 科创板; 300/301 → 创业板; 4/8/92 prefixes → 北交所. The non-main
 *   board values are proposed defaults (speed-reference table has no FINANCE(3)
 *   entry; distinct values enable `<>1` exclusion). FINANCE numbers verified against the local finance snapshot (financeIds.ts) read the injected source; any other FINANCE argument
 *   number raises a human-readable "not implemented" error — no fake values.
 * - `NAMELIKE(s)` / `CODELIKE(s)` = name / code prefix match (boolean constant
 *   series, TDX convention).
 * - `HYBLOCK` = industry name (string constant); missing industry data raises
 *   a human-readable error. `DYBLOCK` / `GNBLOCK` / `FGBLOCK` follow the same
 *   shape for region / concept / style names (corpus 本机公式B-3 support).
 * - `HY_INDEXC/O/H/L/V/A` = industry-index close/open/high/low/volume/amount
 *   series aligned onto the stock daily axis BY CALENDAR DATE: a stock bar
 *   whose date is missing from the index bars yields NaN (comparisons are
 *   false, no crash — same NaN semantics as the cross-period warmup). Index
 *   dates not present on the stock axis are ignored. Misalignment is a defect.
 *
 * Pure functions only: the Interpreter dispatches into these; FormulaEngine
 * injects the StockContext via evaluate options (M9-02 provider precedent).
 */
import type { FormulaDialect, FormulaTimeframe, MarketData } from './types/MarketData';
import { FormulaUsageError } from './statementFailures';

/** Industry attribution of the evaluated stock. */
export interface StockIndustryContext {
  /** 行业名（HYBLOCK 返回值） */
  name: string;
  /** 通达信行业根 blockCode（如 T0305）；显式映射文件路径下可缺省 */
  blockCode?: string;
  /** 行业指数代码（如 sh880380，指向 vipdoc/sh/lday/sh880380.day） */
  indexCode?: string;
}

/**
 * Injected market context of the evaluated security. Calling a market-context
 * function without an injected context raises a human-readable error.
 */
export interface StockContext {
  /** 6 位证券代码（如 600519）——FINANCE(3)/CODELIKE 的派生源 */
  code: string;
  /** Observed venue (sh/sz/bj); never populate this from a bare-code routing default. */
  market?: string;
  /** 证券名称（如 贵州茅台）——NAMELIKE 的匹配主体 */
  name: string;
  /** 所属行业（null＝无行业数据；HYBLOCK 报人话错误） */
  industry: StockIndustryContext | null;
  /** 行业指数日线（HY_INDEXC/O/H/L/V/A 的数据源，按日期对齐到股票日线轴） */
  industryIndexBars?: MarketData[];
  /** 地域名（DYBLOCK） */
  regionName?: string;
  /** 概念名（GNBLOCK） */
  conceptName?: string;
  /** 风格名（FGBLOCK） */
  styleName?: string;
}

/**
 * FINANCE(3) board-type constants.
 * MAIN=1 is the frozen workspace convention (AGENTS.md 公式域口径);
 * CHINEXT/STAR/BSE values are proposed defaults (见文件头注).
 */
export const BOARD_TYPE = {
  /** 沪深主板（60/00 前缀）——工作区冻结口径 */
  MAIN: 1,
  /** 创业板（300/301 前缀）——proposed_default */
  CHINEXT: 2,
  /** 科创板（688/689 前缀）——proposed_default */
  STAR: 3,
  /** 北交所（4/8/92 前缀）——proposed_default */
  BSE: 4,
} as const;

/**
 * Derive the FINANCE(3) board type from a 6-digit security code.
 * Unknown prefixes raise (never fabricate a value).
 */
export function boardTypeOfCode(code: string): number {
  if (/^(688|689)/.test(code)) return BOARD_TYPE.STAR;
  if (/^(300|301)/.test(code)) return BOARD_TYPE.CHINEXT;
  if (/^(60|00)/.test(code)) return BOARD_TYPE.MAIN;
  if (/^(4|8|92)/.test(code)) return BOARD_TYPE.BSE;
  throw new Error(
    `无法识别的证券代码前缀：${code}（FINANCE(3) 品种类型仅支持沪深主板 60/00、创业板 300/301、科创板 688/689、北交所 4/8/92 前缀）`,
  );
}

/** The old enum is a persisted formula contract. The TDX manual uses different numbers.
 * Only classify disclosed identities in documented A-share ranges (see docs/specs/formulas.md).
 * This is a product-range test, not a lookup of listed companies or historical membership. */
export function finance3Type(stock: Pick<StockContext, 'code' | 'market'>, dialect?: FormulaDialect): number {
  const { code, market } = stock;
  if (dialect !== 'tdx-a-share-v1') return boardTypeOfCode(code);
  if (/^\d{6}$/.test(code) && code.length === 6) {
    if (market === 'sh' || market === undefined) {
      if (/^(600|601|603|605)/.test(code)) return 1;
      if (code.startsWith('688')) return 4; // 689 is a depositary receipt, not a STAR A share.
    }
    if (market === 'sz' || market === undefined) {
      // 000 also covers Shanghai index symbols: require a disclosed Shenzhen venue.
      if (market === 'sz' && code > '000000' && code < '001000') return 1;
      if (code >= '001200' && code <= '004999') return 1;
      if (code >= '300000' && code <= '309799') return 3;
    }
    if ((market === 'bj' || market === undefined) && code.startsWith('920')) return 2;
  }
  throw new Error('FINANCE(3) 无法确认该证券所属的 A 股品种（需完整代码、可确认的市场与已核实的股票号段）');
}

/** Boolean constant series of a prefix test (`subject.startsWith(prefix)`). */
export function prefixMatchSeries(length: number, subject: string, prefix: string): number[] {
  return new Array<number>(length).fill(subject.startsWith(prefix) ? 1 : 0);
}

/** Numeric constant series. */
export function constantSeries(length: number, value: number): number[] {
  return new Array<number>(length).fill(value);
}

/**
 * Local-calendar date key of a bar timestamp (same convention as the
 * cross-period week/month grouping: calendar date via local getters).
 * Bars are expected to carry timestamps whose local calendar date equals the
 * trading date (the server emits local-midnight timestamps).
 */
export function localDateKey(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

type IndexField = 'open' | 'high' | 'low' | 'close' | 'volume' | 'amount';
export const industryIndexFields: Readonly<Record<string, IndexField | undefined>> = Object.freeze({
  HY_INDEXO:'open', HY_INDEXH:'high', HY_INDEXL:'low', HY_INDEXC:'close', HY_INDEXV:'volume', HY_INDEXA:'amount',
});

/**
 * Align an industry-index field onto the stock daily axis by calendar date.
 * Missing index dates → NaN; index dates absent from the stock axis → ignored.
 */
export function alignIndexField(stockBars: MarketData[], indexBars: MarketData[], field: IndexField): number[] {
  const byDate = new Map<string, number>();
  for (const bar of indexBars) {
    byDate.set(localDateKey(bar.timestamp), field === 'amount' ? (bar.amount ?? NaN) : (bar[field] as number));
  }
  return stockBars.map((bar) => {
    const value = byDate.get(localDateKey(bar.timestamp));
    return value === undefined ? NaN : value;
  });
}

/**
 * V14-FORMULA-07：跨品种引用 `"399005$CLOSE"` 的字段表。
 * 官方文本（TCalc.dll）：$ 后支持 OPEN,HIGH,LOW,CLOSE,VOL,AMOUNT,VOLINSTK 等，也支持引用指标输出线。
 * 本训练器只实现行情字段；简称别名（O/H/L/C/V）官方文本未列，按用户公式实际用法支持，登记为训练器扩展。
 */
export const crossSymbolFields: Readonly<Record<string, IndexField | undefined>> = Object.freeze({
  OPEN: 'open', HIGH: 'high', LOW: 'low', CLOSE: 'close', VOL: 'volume', AMOUNT: 'amount',
  O: 'open', H: 'high', L: 'low', C: 'close', V: 'volume',
});

/** Market-context function names usable without parentheses (identifier form). */
export const MARKET_CONTEXT_BARE_FUNCTIONS: readonly string[] = [
  'HYBLOCK',
  'DYBLOCK',
  'GNBLOCK',
  'FGBLOCK',
  'HY_INDEXC',
  'HY_INDEXO',
  'HY_INDEXH',
  'HY_INDEXL',
  'HY_INDEXV',
  'HY_INDEXA',
];

/** Resolve a bare market-context function name to its value, or undefined when unknown. */
export function evaluateBareMarketContext(
  name: string,
  context: StockContext,
  stockBars: MarketData[],
  timeframe: FormulaTimeframe = '1D',
): string | number[] | undefined {
  switch (name) {
    case 'HYBLOCK':
    case 'DYBLOCK':
    case 'GNBLOCK':
    case 'FGBLOCK':
      return marketBlockName(name, context);
    case 'HY_INDEXC': case 'HY_INDEXO': case 'HY_INDEXH': case 'HY_INDEXL': case 'HY_INDEXV': case 'HY_INDEXA':
      return alignIndexField(stockBars, requireIndexBars(name, context, timeframe), industryIndexFields[name]!);
    default:
      return undefined;
  }
}

/** Block-name lookup with human-readable errors on missing context data (no fake values). */
export function marketBlockName(fnName: string, context: StockContext): string {
  switch (fnName) {
    case 'HYBLOCK': {
      const industry = context.industry;
      if (!industry || !industry.name) {
        throw new Error(`HYBLOCK 需要 StockContext.industry 提供所属行业名（当前上下文无行业数据）`);
      }
      return industry.name;
    }
    case 'DYBLOCK':
      if (!context.regionName) {
        throw new Error(`DYBLOCK 需要 StockContext.regionName 提供地域名（当前上下文未提供地域数据）`);
      }
      return context.regionName;
    case 'GNBLOCK':
      if (!context.conceptName) {
        throw new Error(`GNBLOCK 需要 StockContext.conceptName 提供概念名（当前上下文未提供概念数据）`);
      }
      return context.conceptName;
    case 'FGBLOCK':
      if (!context.styleName) {
        throw new Error(`FGBLOCK 需要 StockContext.styleName 提供风格名（当前上下文未提供风格数据）`);
      }
      return context.styleName;
    default:
      throw new Error(`未知板块名函数：${fnName}`);
  }
}

/** Industry index bars with a human-readable error when the context lacks them. */
export function requireIndexBars(fnName: string, context: StockContext, timeframe: FormulaTimeframe = '1D'): MarketData[] {
  if (timeframe !== '1D') {
    throw new FormulaUsageError(`${fnName}：行业指数仅支持日线，周线/月线暂不计算`);
  }
  if (!context.industryIndexBars) {
    throw new Error(
      `${fnName} 需要 StockContext.industryIndexBars 提供行业指数日线（当前上下文未注入行业指数序列）`,
    );
  }
  return context.industryIndexBars;
}
