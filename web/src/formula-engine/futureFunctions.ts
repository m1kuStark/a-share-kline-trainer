/**
 * Future-function static marking (M9-01 patch layer).
 *
 * Policy (user decision 2026-10-26): future functions are supported and
 * explicitly marked, never forbidden. Marking is a pure static scan over the
 * parsed AST and does not change execution results.
 */
import { Lexer } from './lexer/Lexer';
import { Parser } from './parser/Parser';
import { isFunctionCall } from './parser/ast/nodes';
import { visitFormulaNodes } from './parameters';

/**
 * Metadata table of future-function families (extendable).
 * Starter list per M9-01: BACKSET / REFX / REFXV / ZIG family, plus the
 * matrix-named FILTER and the other TDX future-function names that share the
 * same look-ahead behavior. Membership is a marking decision, not a gate.
 */
export const FUTURE_FUNCTIONS: readonly string[] = [
  'BACKSET',
  'FILTER',
  'FILTERX',
  'REFX',
  'REFXV',
  'ZIG',
  'ZIGA',
  'ZIG3',
  'PEAK',
  'PEAKBARS',
  'TROUGH',
  'TROUGHBARS',
  'FINDHIGH',
  'FINDLOW',
];

/**
 * Statically scan a formula source for future-function usage.
 *
 * @param formula Formula source code
 * @returns Sorted, de-duplicated list of future-function names actually used
 * @throws {LexerError} If lexical analysis fails
 * @throws {ParserError} If parsing fails
 */
export function scanFutureFunctions(formula: string): string[] {
  const tokens = new Lexer(formula).tokenize();
  const program = new Parser(tokens).parse();

  const used = new Set<string>();
  visitFormulaNodes(program.body, node => {
    if (isFunctionCall(node)) used.add(node.name.toUpperCase());
  });

  const table = new Set(FUTURE_FUNCTIONS);
  return [...used].filter((name) => table.has(name)).sort();
}
