/**
 * AST Node Types and Interfaces
 * Defines the structure of the Abstract Syntax Tree for the formula language
 * @packageDocumentation
 */

/**
 * Enumeration of all possible AST node types
 */
export enum NodeType {
  // Program and Statements
  Program = 'Program',
  VariableDeclaration = 'VariableDeclaration',
  OutputDeclaration = 'OutputDeclaration',
  ExpressionStatement = 'ExpressionStatement',

  // Expressions
  BinaryExpression = 'BinaryExpression',
  UnaryExpression = 'UnaryExpression',
  FunctionCall = 'FunctionCall',
  ConditionalExpression = 'ConditionalExpression',

  // M9-02 patch: cross-period / cross-formula reference ("MACD.DEA#WEEK", MACD.DIF#MONTH)
  PeriodReference = 'PeriodReference',

  // V14-FORMULA-07: cross-symbol reference ("399005$CLOSE")
  CrossSymbolReference = 'CrossSymbolReference',

  // Literals and Identifiers
  Identifier = 'Identifier',
  NumberLiteral = 'NumberLiteral',
  StringLiteral = 'StringLiteral',
}

/**
 * Binary operators supported by the language
 */
export enum BinaryOperator {
  // Arithmetic
  Plus = '+',
  Minus = '-',
  Multiply = '*',
  Divide = '/',
  Modulo = '%',
  Power = '^',

  // Comparison
  Equal = '==',
  NotEqual = '!=',
  LessThan = '<',
  LessThanOrEqual = '<=',
  GreaterThan = '>',
  GreaterThanOrEqual = '>=',

  // Logical
  And = '&&',
  Or = '||',
}

/**
 * Unary operators supported by the language
 */
export enum UnaryOperator {
  Minus = '-',
  Not = '!',
}

/**
 * Drawing style configuration for output declarations
 */
export interface DrawingStyle {
  color?: string;
  size?: number;
  lineStyle?: string;
  drawMethod?: string;
  hidden?: boolean;
  bold?: boolean;
  italic?: boolean;
}

/**
 * Base interface for all AST nodes
 * Uses discriminated union pattern with NodeType enum
 */
export interface ASTNode {
  type: NodeType;
}

/**
 * Expression interface - all expressions are also statements
 */
export interface Expression extends ASTNode {}

/**
 * Statement interface
 */
export interface Statement extends ASTNode {}

/**
 * Program node - root of the AST
 */
export interface Program extends ASTNode {
  type: NodeType.Program;
  body: Statement[];
}

/**
 * Variable declaration: var x = 10;
 */
export interface VariableDeclaration extends Statement {
  type: NodeType.VariableDeclaration;
  name: string;
  value: Expression;
  /** M9-01 patch: statement-level drawing style (e.g. X := expr, COLORRED;) */
  style?: DrawingStyle;
  /** 一基行列号（声明名处）：供运行期按行降级与编辑器按行高亮使用。 */
  location?: { line: number; column: number };
}

/**
 * Output declaration: output result = x + y; or output result = x + y; [color: red, size: 14];
 */
export interface OutputDeclaration extends Statement {
  type: NodeType.OutputDeclaration;
  name: string;
  value: Expression;
  style?: DrawingStyle;
  /** 一基行列号（声明名处）：供运行期按行降级与编辑器按行高亮使用。 */
  location?: { line: number; column: number };
}

/**
 * Expression statement: expression;
 */
export interface ExpressionStatement extends Statement {
  type: NodeType.ExpressionStatement;
  expression: Expression;
  /** M9-01 patch: statement-level drawing style (e.g. expr, COLORRED; or STICKLINE(...), COLORRED;) */
  style?: DrawingStyle;
  /** 一基行列号（表达式起始记号）：供运行期按行降级与编辑器按行高亮使用。 */
  location?: { line: number; column: number };
}

/**
 * Binary expression: left operator right
 * Supports arithmetic, comparison, and logical operators
 */
export interface BinaryExpression extends Expression {
  type: NodeType.BinaryExpression;
  left: Expression;
  operator: BinaryOperator;
  right: Expression;
}

/**
 * Unary expression: operator operand
 * Supports unary minus and logical not
 */
export interface UnaryExpression extends Expression {
  type: NodeType.UnaryExpression;
  operator: UnaryOperator;
  operand: Expression;
}

/**
 * Function call: functionName(arg1, arg2, ...)
 */
export interface FunctionCall extends Expression {
  type: NodeType.FunctionCall;
  name: string;
  arguments: Expression[];
  /** 一基行列号：供「本机取不到」按行提示使用。 */
  location?: { line: number; column: number };
}

/**
 * Conditional (ternary) expression: test ? consequent : alternate
 */
export interface ConditionalExpression extends Expression {
  type: NodeType.ConditionalExpression;
  test: Expression;
  consequent: Expression;
  alternate: Expression;
}

/**
 * Identifier: variable or function name reference
 */
export interface Identifier extends Expression {
  type: NodeType.Identifier;
  name: string;
  /** 一基行列号：供「本机取不到」按行提示使用。 */
  location?: { line: number; column: number };
}

/**
 * Number literal: numeric constant
 */
export interface NumberLiteral extends Expression {
  type: NodeType.NumberLiteral;
  value: number;
}

/**
 * String literal: text payload for drawing functions
 */
export interface StringLiteral extends Expression {
  type: NodeType.StringLiteral;
  value: string;
}

/**
 * M9-02 patch: cross-period / cross-formula reference.
 * Both quoted ("MACD.DEA#WEEK") and bare (MACD.DIF#MONTH) forms parse into this
 * node; `period` is validated at parse time to DAY/WEEK/MONTH. `indicator` is a
 * builtin indicator name (MACD) or a registered auxiliary formula name; `line`
 * is the referenced output line of that indicator/formula.
 */
export interface PeriodReference extends Expression {
  type: NodeType.PeriodReference;
  indicator: string;
  line: string;
  /** null = call on the input axis (including an already aggregated week or month), not #DAY. */
  period: 'DAY' | 'WEEK' | 'MONTH' | null;
  arguments?: Expression[];
  location?: { line: number; column: number };
  quoted: boolean;
}

/**
 * V14-FORMULA-07: cross-symbol reference ("399005$CLOSE", "SZ000001$CLOSE").
 * 官方写法（TCalc.dll）：双引号内「六位代码 + $ + 字段」，可在代码前加 SZ/SH/BJ 市场前缀，
 * $ 后支持 OPEN/HIGH/LOW/CLOSE/VOL/AMOUNT/VOLINSTK 等，也支持引用指标输出线（如 KDJ.K）。
 * 本节点只承载识别结果；字段是否实现由解释器与依赖报告判定（未实现的字段按行提示不支持）。
 */
export interface CrossSymbolReference extends Expression {
  type: NodeType.CrossSymbolReference;
  /** 六位代码（不含市场前缀） */
  symbol: string;
  /** 显式市场前缀（sz/sh/bj）；未写时为 undefined，由数据源解析 */
  market?: string;
  /** $ 后的原始字段文本（大小写保留，由消费方归一） */
  field: string;
  quoted: true;
  location?: { line: number; column: number };
}

/**
 * Type guard functions for discriminated unions
 */

export function isProgram(node: ASTNode): node is Program {
  return node.type === NodeType.Program;
}

export function isVariableDeclaration(node: ASTNode): node is VariableDeclaration {
  return node.type === NodeType.VariableDeclaration;
}

export function isOutputDeclaration(node: ASTNode): node is OutputDeclaration {
  return node.type === NodeType.OutputDeclaration;
}

export function isExpressionStatement(node: ASTNode): node is ExpressionStatement {
  return node.type === NodeType.ExpressionStatement;
}

export function isBinaryExpression(node: ASTNode): node is BinaryExpression {
  return node.type === NodeType.BinaryExpression;
}

export function isUnaryExpression(node: ASTNode): node is UnaryExpression {
  return node.type === NodeType.UnaryExpression;
}

export function isFunctionCall(node: ASTNode): node is FunctionCall {
  return node.type === NodeType.FunctionCall;
}

export function isConditionalExpression(node: ASTNode): node is ConditionalExpression {
  return node.type === NodeType.ConditionalExpression;
}

export function isIdentifier(node: ASTNode): node is Identifier {
  return node.type === NodeType.Identifier;
}

export function isNumberLiteral(node: ASTNode): node is NumberLiteral {
  return node.type === NodeType.NumberLiteral;
}

export function isStringLiteral(node: ASTNode): node is StringLiteral {
  return node.type === NodeType.StringLiteral;
}

export function isPeriodReference(node: ASTNode): node is PeriodReference {
  return node.type === NodeType.PeriodReference;
}

export function isCrossSymbolReference(node: ASTNode): node is CrossSymbolReference {
  return node.type === NodeType.CrossSymbolReference;
}

/**
 * Utility type for all possible AST nodes (discriminated union)
 */
export type AnyASTNode =
  | Program
  | VariableDeclaration
  | OutputDeclaration
  | ExpressionStatement
  | BinaryExpression
  | UnaryExpression
  | FunctionCall
  | ConditionalExpression
  | Identifier
  | NumberLiteral
  | StringLiteral
  | PeriodReference
  | CrossSymbolReference;
