import { builtinIndicatorNames } from './builtinIndicators';
import { isPendingCapability } from './capabilities';
import { isMarketDataFieldName } from './interpreter/Context';
import { getAllFunctions, isDrawingEventFunction } from './interpreter/functions';
import { PROPRIETARY_DATA_FUNCTIONS } from './proprietaryDataLists';
import { Lexer } from './lexer/Lexer';
import { TokenType } from './lexer/TokenType';
import { MARKET_CONTEXT_BARE_FUNCTIONS } from './marketContext';
import {
  isBinaryExpression, isConditionalExpression, isExpressionStatement, isFunctionCall, isIdentifier,
  isOutputDeclaration, isPeriodReference, isUnaryExpression, isVariableDeclaration, type ASTNode, type Program,
} from './parser/ast/nodes';

export interface FormulaParameterDefinition {
  name: string;
  min: number;
  max: number;
  defaultValue: number;
}

const MAX_PARAMETERS = 32;

/**
 * 系统保留名称：引擎已派发的函数、市场上下文裸函数、内置指标，以及通达信系统函数里
 * 本机取不到的那批（专有数据名单与 pending 表）——参数名不得与系统函数或指标同名。
 */
const RESERVED_NAMES = new Set([
  ...getAllFunctions(), ...MARKET_CONTEXT_BARE_FUNCTIONS,
  ...builtinIndicatorNames(),
  ...PROPRIETARY_DATA_FUNCTIONS.map(entry => entry.name.toUpperCase()),
  'MACD', 'DIF', 'DEA', 'FINANCE', 'NAMELIKE', 'CODELIKE',
]);

/**
 * 参数名形状（对齐通达信「字母,数字和汉字」，首字符不能为数字）：
 * 首字符＝字母（含汉字）或下划线，后续＝字母（含汉字）、ASCII 数字或下划线。
 * 与词法器的标识符口径同形（Lexer.isIdentifierStart / isIdentifierPart），保证参数名在源码里可被引用。
 */
const PARAMETER_NAME = /^[\p{L}_][\p{L}0-9_]*$/u;

function plainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label}必须是有限数值`);
  return value;
}

export function visitFormulaNodes(root: readonly ASTNode[], visit: (node: ASTNode) => void): void {
  const pending = [...root];
  while (pending.length > 0) {
    const node = pending.pop()!;
    visit(node);
    if (isVariableDeclaration(node) || isOutputDeclaration(node)) pending.push(node.value);
    else if (isExpressionStatement(node)) pending.push(node.expression);
    else if (isBinaryExpression(node)) pending.push(node.left, node.right);
    else if (isUnaryExpression(node)) pending.push(node.operand);
    else if (isConditionalExpression(node)) pending.push(node.test, node.consequent, node.alternate);
    else if (isFunctionCall(node) || isPeriodReference(node)) for (const argument of node.arguments ?? []) pending.push(argument);
  }
}

/** Only direct named MA periods are constrained here, without changing legacy expression semantics. */
function namedMAPeriods(ast: Program, definitions: ReadonlyMap<string, unknown>): Set<string> {
  const names = new Set<string>();
  visitFormulaNodes(ast.body, node => {
    if (!isFunctionCall(node) || node.name.toUpperCase() !== 'MA') return;
    const period = node.arguments[1];
    if (!period || !isIdentifier(period)) return;
    const name = period.name.toUpperCase();
    if (definitions.has(name)) names.add(name);
  });
  return names;
}

/** On a saved update, prevent removing a parameter that would leave a previously bound name unresolved. */
export function assertNoDanglingParameterReferences(
  ast: Program,
  previous: readonly FormulaParameterDefinition[],
  next: ReadonlyMap<string, number> | undefined,
): void {
  const removed = new Map<string, string>();
  for (const { name } of previous) {
    if (!next?.has(name.toUpperCase())) removed.set(name.toUpperCase(), name);
  }
  if (removed.size === 0) return;
  // Source variables (unlike parameters) are case sensitive and defined in execution order.
  const locals = new Set<string>();
  for (const statement of ast.body) {
    visitFormulaNodes([statement], node => {
      if (!isIdentifier(node) || locals.has(node.name)) return;
      const name = removed.get(node.name.toUpperCase());
      if (name !== undefined) throw new Error(`源码仍引用参数 ${name}；移除或改名时请同时修改源码`);
    });
    if (isVariableDeclaration(statement) || isOutputDeclaration(statement)) {
      const { value } = statement;
      if (!isFunctionCall(value) || !isDrawingEventFunction(value.name)) locals.add(statement.name);
    }
  }
}

function assertMAPeriod(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`MA 周期参数 ${name} 必须是正整数`);
}

/** Validate one evaluation's parameter inputs. Do not rewrite the source or mutate either input. */
export function resolveFormulaParameters(
  ast: Program,
  definitions: unknown,
  overrides: unknown,
  isRegistered: (name: string) => boolean,
): ReadonlyMap<string, number> | undefined {
  if (definitions === undefined && overrides === undefined) return undefined;
  if (definitions !== undefined && !Array.isArray(definitions)) throw new Error('公式参数表必须是数组');
  if (overrides !== undefined && !plainRecord(overrides)) throw new Error('试算参数必须是对象');
  if ((definitions?.length ?? 0) > MAX_PARAMETERS) throw new Error(`公式参数最多 ${MAX_PARAMETERS} 个`);

  const declarationNames = new Set(ast.body.flatMap(statement =>
    isOutputDeclaration(statement) || isVariableDeclaration(statement) ? [statement.name.toUpperCase()] : [],
  ));
  const bounds = new Map<string, { min: number; max: number }>();
  const values = new Map<string, number>();
  for (const definition of definitions ?? []) {
    if (!plainRecord(definition)) throw new Error('公式参数定义必须是对象');
    const { name } = definition;
    if (typeof name !== 'string' || name !== name.trim() || !PARAMETER_NAME.test(name)) {
      throw new Error('公式参数名称必须是标识符：字母、数字或汉字，且不能以数字开头');
    }
    const key = name.toUpperCase();
    if (RESERVED_NAMES.has(key) || isPendingCapability(key) || isMarketDataFieldName(key) || isRegistered(key) ||
        new Lexer(name).tokenize()[0]?.type !== TokenType.IDENTIFIER) {
      throw new Error(`参数 ${name} 是系统保留名称`);
    }
    if (bounds.has(key)) throw new Error(`公式参数 ${name} 重复`);
    if (declarationNames.has(key)) throw new Error(`参数 ${name} 已在源码中定义`);
    const min = finiteNumber(definition.min, `参数 ${name} 的最小值`);
    const max = finiteNumber(definition.max, `参数 ${name} 的最大值`);
    const defaultValue = finiteNumber(definition.defaultValue, `参数 ${name} 的缺省值`);
    if (min > max) throw new Error(`参数 ${name} 的最小值不能大于最大值`);
    if (defaultValue < min || defaultValue > max) throw new Error(`参数 ${name} 的缺省值超出范围`);
    bounds.set(key, { min, max });
    values.set(key, defaultValue);
  }

  const maPeriods = bounds.size > 0 ? namedMAPeriods(ast, bounds) : new Set<string>();
  for (const name of maPeriods) assertMAPeriod(name, values.get(name)!);

  const replaced = new Set<string>();
  for (const [name, rawValue] of Object.entries(overrides ?? {})) {
    const key = name.toUpperCase();
    const bound = bounds.get(key);
    if (!bound) throw new Error(`试算参数 ${name} 未声明`);
    if (replaced.has(key)) throw new Error(`试算参数 ${name} 重复`);
    const value = finiteNumber(rawValue, `参数 ${name} 的试算值`);
    if (value < bound.min || value > bound.max) throw new Error(`参数 ${name} 的试算值超出范围`);
    if (maPeriods.has(key)) assertMAPeriod(name, value);
    replaced.add(key);
    values.set(key, value);
  }
  return values.size ? values : undefined;
}
