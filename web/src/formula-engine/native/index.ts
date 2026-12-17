import { IR_VERSION } from './ir'
import { lex } from './lexer'
import { Diagnostics, type NativeConfig, type Target } from './model'
import { parse } from './parser'
import { Analyzer } from './sema'

export type { Axis, Capability, Diagnostic, Expression, NativeConfig, Span, Statement, Target, Token } from './model'
export type { Binding, IR, Node, Operation } from './ir'
export type { Unit, ValueType } from './units'

/** These signatures are selected explicitly, never an implicit fallback for a missing registry. */
export const builtinTargets = {
  MACD: { kind: 'builtin', revision: 'P0', lines: ['DIF', 'DEA', 'MACD'], parameters: ['SHORT', 'LONG', 'MID'], defaults: [12, 26, 9] },
  KDJ: { kind: 'builtin', revision: 'P0', lines: ['K', 'D', 'J'], parameters: ['N', 'M1', 'M2'] },
} as const satisfies Record<string, Target>

/** Pure entry point. A blocked analysis may still describe complete, independent statements for tooling. */
export function analyzeFormula(source: string, config: NativeConfig = {}) {
  const diagnostics = new Diagnostics(config.revision ?? IR_VERSION)
  const tokens = lex(source, 'main', diagnostics)
  const ast = parse(tokens, diagnostics)
  const analyzer = new Analyzer(config, diagnostics)
  const ir = analyzer.run(ast, tokens[0].span)
  return { tokens, ast, ir, symbols: analyzer.symbols, bindings: analyzer.bindings,
    diagnostics: diagnostics.items, blocked: diagnostics.items.some(d => d.severity === 'error') }
}
export type NativeAnalysis = ReturnType<typeof analyzeFormula>
