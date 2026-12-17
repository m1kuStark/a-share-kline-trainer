import type { BuiltinIndicatorProvider } from './crossPeriod';
import type { MarketData } from './types/MarketData';
import { MACD_DIF, MACD_DEA, MACD_MACD } from './interpreter/functions/indicators';
import { kdjReference } from './interpreter/functions/kdjReference';

type ReadLine = (line: string) => number[];
interface IndicatorDefinition {
  parameters: readonly string[];
  lines: readonly string[];
  /** Existing unparameterized #PERIOD references use these defaults. No entry means defer to helpers. */
  referenceDefaults?: readonly number[];
  bareAliases?: Readonly<Record<string,string>>;
  makeReader(bars: MarketData[], periods: readonly number[]): ReadLine;
}

// Native numeric kernels are catalog entries, not productions in the language grammar.
const indicators = new Map<string, IndicatorDefinition>([
  ['MACD', {
    parameters:['SHORT','LONG','MID'], lines:['DIF','DEA','MACD'], referenceDefaults:[12,26,9],
    bareAliases:{DIF:'DIF',DEA:'DEA',MACD:'MACD'},
    makeReader(bars, [fast,slow,signal]) {
      const closes = bars.map(b => b.close);
      return line => line === 'DIF' ? MACD_DIF(closes,fast,slow) : line === 'DEA' ? MACD_DEA(closes,fast,slow,signal) : MACD_MACD(closes,fast,slow,signal);
    },
  }],
  ['KDJ', {
    parameters:['N','M1','M2'], lines:['K','D','J'],
    makeReader(bars, [n,m1,m2]) {
      const points = kdjReference(bars,n,m1,m2);
      return line => points.map(p => p[line as keyof typeof p]);
    },
  }],
]);
const bareLines = new Map<string, [string,string]>();
for (const [name,def] of indicators) for (const [alias,line] of Object.entries(def.bareAliases ?? {})) bareLines.set(alias,[name,line]);
export function builtinBareLine(name: string) { return bareLines.get(name.toUpperCase()); }

/** 内置指标名（MACD/KDJ…）：公式参数名不得与系统指标同名（通达信口径）。 */
export function builtinIndicatorNames(): string[] {
  return [...indicators.keys()];
}

function checkCall(def: IndicatorDefinition, name: string, line: string, count: number) {
  if (!def.lines.includes(line.toUpperCase())) throw new Error(`内置指标 ${name} 没有输出线 ${line}（可用 ${def.lines.join('/')}）`);
  if (count !== def.parameters.length) throw new Error(`${name} 需要 ${def.parameters.length} 个参数（${def.parameters.join('、')}），收到 ${count} 个`);
}
type ReaderCache = WeakMap<MarketData[], Map<string, ReadLine>>;

function catalogue(readers?: ReaderCache): BuiltinIndicatorProvider {
  function read(name: string, line: string, bars: MarketData[], args?: readonly number[]) {
    const key = name.toUpperCase(), def = indicators.get(key), periods = args ?? def?.referenceDefaults;
    if (!def || !periods) return undefined;
    checkCall(def, key, line, periods.length);
    if (!periods.every(n => Number.isSafeInteger(n) && n > 0)) throw new Error(`${key} 参数必须是固定正整数`);
    if (!readers) return def.makeReader(bars, periods)(line.toUpperCase());
    const signature = `${key}:${periods.join(',')}`;
    let bank = readers.get(bars);
    if (!bank) { bank = new Map(); readers.set(bars, bank); }
    let reader = bank.get(signature);
    if (!reader) { reader = def.makeReader(bars, periods); bank.set(signature, reader); }
    return reader(line.toUpperCase());
  }
  return {
    getLine: (name,line,bars) => read(name,line,bars),
    callLine: (name,line,bars,args) => read(name,line,bars,args),
    routeLine(name,line,called) {
      const def = indicators.get(name.toUpperCase());
      if (!def || (!called && !def.referenceDefaults)) return 'defer';
      return def.lines.includes(line.toUpperCase()) ? 'owned' : 'rejected';
    },
    ownsLine(name,line,called) {
      const def = indicators.get(name.toUpperCase());
      return !!def && def.lines.includes(line.toUpperCase()) && (called || !!def.referenceDefaults);
    },
    validateCall(name,line,count) { const def = indicators.get(name.toUpperCase()); if (def) checkCall(def,name,line,count); },
  };
}

/** Public reusable reader: callers may mutate or shorten the next input, even with the same array identity. */
export function createDefaultBuiltinIndicatorProvider(): BuiltinIndicatorProvider { return catalogue(); }

/** Cache only within this synchronous top-level evaluation and its child evaluations. */
export function evaluationBuiltins(custom?: BuiltinIndicatorProvider): BuiltinIndicatorProvider {
  const native = catalogue(new WeakMap());
  if (!custom) return native;
  const customRoute = (name: string, line: string, called: boolean) =>
    custom.routeLine?.(name,line,called) ?? (custom.ownsLine?.(name,line,called) ? 'owned' : 'unknown');
  function verifyClaim(value: number[] | undefined, name: string, line: string, called: boolean) {
    const route = customRoute(name,line,called);
    if (route === 'rejected') throw new Error(`指标提供器拒绝 ${name}.${line}，不得转到同名辅助式`);
    if (route === 'owned' && value === undefined) throw new Error(`指标提供器声明负责 ${name}.${line}，但未返回该输出线`);
    if (route === 'defer' && value !== undefined) throw new Error(`指标提供器声明回退 ${name}.${line}，却返回了数值`);
    return value;
  }
  return {
    // The original getLine-only provider contract replaces unparameterized lookup; never pass it ignored arguments.
    getLine(name,line,bars) { return verifyClaim(custom.getLine(name,line,bars), name,line,false); },
    callLine(name,line,bars,args) {
      if (!custom.callLine) return native.callLine!(name,line,bars,args);
      return verifyClaim(custom.callLine(name,line,bars,args), name,line,true) ?? native.callLine!(name,line,bars,args);
    },
    routeLine(name,line,called) {
      if (called && !custom.callLine) return native.routeLine!(name,line,true);
      const route = customRoute(name,line,called);
      return called && route === 'defer' ? native.routeLine!(name,line,true) : route;
    },
    ownsLine: (name,line,called) => !!custom.ownsLine?.(name,line,called) || (called && native.ownsLine!(name,line,true)),
    validateCall(name,line,count) {
      if (!custom.callLine) return native.validateCall!(name,line,count);
      const route = customRoute(name,line,true);
      if (route === 'defer') return native.validateCall!(name,line,count);
      custom.validateCall?.(name,line,count);
    },
  };
}
