import { Token } from '../lexer/Token';
import { TokenType } from '../lexer/TokenType';
import { ParserError } from '../errors';
import {
  Program,
  Statement,
  Expression,
  VariableDeclaration,
  OutputDeclaration,
  BinaryExpression,
  UnaryExpression,
  FunctionCall,
  Identifier,
  NumberLiteral,
  StringLiteral,
  PeriodReference,
  CrossSymbolReference,
  ExpressionStatement,
  NodeType,
  BinaryOperator,
  UnaryOperator,
  DrawingStyle,
} from './ast/nodes';
import { PERIOD_SUFFIXES, PeriodSuffix } from '../crossPeriod';

/** Match whole quoted calls only; an ordinary dotted label remains text. */
const QUOTED_CALL = /^([A-Za-z_][A-Za-z0-9_]*)\.([\p{L}_][\p{L}0-9_]*)$/u;
const QUOTED_REFERENCE_PATTERN = /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)#([A-Za-z0-9_]+)$/;
// V14-FORMULA-07：跨品种引用 "399005$CLOSE" / "SZ000001$CLOSE"（官方要求加双引号）。
const CROSS_SYMBOL_PATTERN = /^(?:(SZ|SH|BJ))?(\d{6})\$(.+)$/i;
const STYLE_TOKENS = new Set([TokenType.COLOR, TokenType.LINETHICK, TokenType.DOTLINE,
  TokenType.STICK, TokenType.COLORSTICK, TokenType.VOLSTICK, TokenType.NODRAW]);

/**
 * Parser for the formula language
 * Converts a sequence of tokens into an Abstract Syntax Tree (AST)
 * Uses recursive descent parsing with operator precedence climbing
 */
export class Parser {
  private tokens: Token[];
  private current: number = 0;

  /**
   * Creates a new Parser instance
   * @param tokens Array of tokens to parse
   */
  constructor(tokens: Token[]) {
    // Layout is trivia, not a statement delimiter. Retain each significant token's source coordinates.
    this.tokens = tokens.filter(token => token.type !== TokenType.NEWLINE);
  }

  /**
   * Parses the tokens and returns a Program AST node
   * @returns The root Program node of the AST
   * @throws {ParserError} If the syntax is invalid
   */
  parse(): Program {
    const statements: Statement[] = [];

    while (!this.isAtEnd()) {
      // An empty statement is legal only at a statement boundary.
      if (this.check(TokenType.SEMICOLON)) this.advance();
      else statements.push(this.parseStatement());
    }

    return {
      type: NodeType.Program,
      body: statements,
    };
  }

  /**
   * Parses a single statement
   * Handles variable declarations and output declarations
   */
  private parseStatement(): Statement {
    // Check if this is a variable declaration (VAR := expr;)
    if (this.check(TokenType.IDENTIFIER) && this.peekNext()?.type === TokenType.ASSIGN) {
      return this.parseVariableDeclaration();
    }

    // Check if this is an output declaration (NAME: expr;)
    if (this.check(TokenType.IDENTIFIER) && this.peekNext()?.type === TokenType.COLON) {
      return this.parseOutputDeclaration();
    }

    const start = this.peek();
    const expression = this.parseExpression();

    const style = this.parseDrawingStyle();

    this.consume(TokenType.SEMICOLON, 'Expected ; after expression statement');
    const statement: ExpressionStatement = {
      type: NodeType.ExpressionStatement,
      expression,
      style,
      location: { line: start.line, column: start.column },
    };
    return statement;
  }

  /**
   * Parses a variable declaration: VAR := expr;
   */
  private parseVariableDeclaration(): VariableDeclaration {
    const nameToken = this.consume(TokenType.IDENTIFIER, 'Expected variable name');
    const name = nameToken.value;

    this.consume(TokenType.ASSIGN, 'Expected := in variable declaration');

    const value = this.parseExpression();

    const style = this.parseDrawingStyle();

    this.consume(TokenType.SEMICOLON, 'Expected ; after variable declaration');

    return {
      type: NodeType.VariableDeclaration,
      name,
      value,
      style,
      location: { line: nameToken.line, column: nameToken.column },
    };
  }

  /**
   * Parses an output declaration: NAME: expr, STYLE;
   */
  private parseOutputDeclaration(): OutputDeclaration {
    const nameToken = this.consume(TokenType.IDENTIFIER, 'Expected output name');
    const name = nameToken.value;

    this.consume(TokenType.COLON, 'Expected : in output declaration');

    const value = this.parseExpression();

    const style = this.parseDrawingStyle();

    this.consume(TokenType.SEMICOLON, 'Expected ; after output declaration');

    return {
      type: NodeType.OutputDeclaration,
      name,
      value,
      style,
      location: { line: nameToken.line, column: nameToken.column },
    };
  }

  /**
   * Parses drawing style attributes: COLORRED, LINETHICK2, etc.
   */
  private parseDrawingStyle(): DrawingStyle | undefined {
    if (!this.check(TokenType.COMMA) && !STYLE_TOKENS.has(this.peek().type)) return undefined;
    const style: DrawingStyle = {};

    while (this.check(TokenType.COMMA) || STYLE_TOKENS.has(this.peek().type)) {
      if (this.check(TokenType.COMMA)) this.advance();

      if (this.check(TokenType.COLOR)) {
        const colorToken = this.advance();
        style.color = colorToken.value;
      } else if (this.check(TokenType.LINETHICK)) {
        const thickToken = this.advance();
        // Extract thickness number from LINETHICK1-9
        const thickness = parseInt(thickToken.value.slice(-1), 10);
        style.size = thickness;
      } else if (this.check(TokenType.DOTLINE)) {
        this.advance();
        style.lineStyle = 'dotted';
        style.italic = true;
      } else if (this.check(TokenType.STICK)) {
        this.advance();
        style.drawMethod = 'stick';
        style.bold = true;
      } else if (this.check(TokenType.COLORSTICK)) {
        this.advance();
        style.drawMethod = 'colorstick';
      } else if (this.check(TokenType.VOLSTICK)) {
        this.advance();
        style.drawMethod = 'volstick';
      } else if (this.check(TokenType.NODRAW)) {
        this.advance();
        style.hidden = true;
      } else if (this.check(TokenType.SEMICOLON)) {
        // End of style attributes
        break;
      } else {
        throw this.error('Expected drawing style attribute');
      }
    }

    return style;
  }

  /**
   * Parses an expression
   * Entry point for expression parsing with operator precedence
   */
  private parseExpression(): Expression {
    return this.parseLogicalOr();
  }

  /**
   * Parses logical OR expressions (lowest precedence)
   * LogicalOr -> LogicalAnd (OR LogicalAnd)*
   */
  private parseLogicalOr(): Expression {
    let left = this.parseLogicalAnd();

    while (this.check(TokenType.OR)) {
      this.advance();
      const right = this.parseLogicalAnd();
      const binaryExpr: BinaryExpression = {
        type: NodeType.BinaryExpression,
        left,
        operator: BinaryOperator.Or,
        right,
      };
      left = binaryExpr;
    }

    return left;
  }

  /**
   * Parses logical AND expressions
   * LogicalAnd -> Comparison (AND Comparison)*
   */
  private parseLogicalAnd(): Expression {
    let left = this.parseComparison();

    while (this.check(TokenType.AND)) {
      this.advance();
      const right = this.parseComparison();
      const binaryExpr: BinaryExpression = {
        type: NodeType.BinaryExpression,
        left,
        operator: BinaryOperator.And,
        right,
      };
      left = binaryExpr;
    }

    return left;
  }

  /**
   * Parses comparison expressions
   * Comparison -> Addition (ComparisonOp Addition)*
   */
  private parseComparison(): Expression {
    let left = this.parseAddition();

    while (
      this.check(TokenType.GT) ||
      this.check(TokenType.LT) ||
      this.check(TokenType.GTE) ||
      this.check(TokenType.LTE) ||
      this.check(TokenType.EQ) ||
      this.check(TokenType.NEQ)
    ) {
      const operatorToken = this.advance();
      const operator = this.tokenTypeToBinaryOperator(operatorToken.type);
      const right = this.parseAddition();
      const binaryExpr: BinaryExpression = {
        type: NodeType.BinaryExpression,
        left,
        operator,
        right,
      };
      left = binaryExpr;
    }

    return left;
  }

  /**
   * Parses addition and subtraction expressions
   * Addition -> Multiplication ((PLUS | MINUS) Multiplication)*
   */
  private parseAddition(): Expression {
    let left = this.parseMultiplication();

    while (this.check(TokenType.PLUS) || this.check(TokenType.MINUS)) {
      const operatorToken = this.advance();
      const operator =
        operatorToken.type === TokenType.PLUS ? BinaryOperator.Plus : BinaryOperator.Minus;
      const right = this.parseMultiplication();
      const binaryExpr: BinaryExpression = {
        type: NodeType.BinaryExpression,
        left,
        operator,
        right,
      };
      left = binaryExpr;
    }

    return left;
  }

  /**
   * Parses multiplication and division expressions
   * Multiplication -> Unary ((MULTIPLY | DIVIDE) Unary)*
   */
  private parseMultiplication(): Expression {
    let left = this.parseUnary();

    while (this.check(TokenType.MULTIPLY) || this.check(TokenType.DIVIDE)) {
      const operatorToken = this.advance();
      const operator =
        operatorToken.type === TokenType.MULTIPLY ? BinaryOperator.Multiply : BinaryOperator.Divide;
      const right = this.parseUnary();
      const binaryExpr: BinaryExpression = {
        type: NodeType.BinaryExpression,
        left,
        operator,
        right,
      };
      left = binaryExpr;
    }

    return left;
  }

  /**
   * Parses unary expressions
   * Unary -> (MINUS) Unary | Primary
   */
  private parseUnary(): Expression {
    if (this.check(TokenType.MINUS)) {
      this.advance();
      const operand = this.parseUnary();
      const unaryExpr: UnaryExpression = {
        type: NodeType.UnaryExpression,
        operator: UnaryOperator.Minus,
        operand,
      };
      return unaryExpr;
    }

    return this.parsePrimary();
  }

  /**
   * Parses primary expressions
   * Primary -> NUMBER | IDENTIFIER | FunctionCall | LPAREN Expression RPAREN
   */
  private parsePrimary(): Expression {
    // A dotted name selects the indicator namespace even when its family is also a valid style word.
    if (STYLE_TOKENS.has(this.peek().type) && this.peekNext()?.type === TokenType.DOT) {
      return this.parseBarePeriodReference(this.advance());
    }
    // Number literal
    if (this.check(TokenType.NUMBER)) {
      const token = this.advance();
      const numLiteral: NumberLiteral = {
        type: NodeType.NumberLiteral,
        value: parseFloat(token.value),
      };
      return numLiteral;
    }

    // String literal — M9-02 patch: quoted cross-period / cross-formula reference
    // ("MACD.DEA#WEEK", "AUX.UP#WEEK") upgrades to a PeriodReference node; every
    // other string keeps its text-literal semantics (DRAWTEXT payloads etc.).
    if (this.check(TokenType.STRING)) {
      const token = this.advance();
      if (token.quote === '"' && this.check(TokenType.LPAREN)) {
        const target = QUOTED_CALL.exec(token.value);
        if (target) return this.currentAxisCall(target[1], target[2], true, token);
      }
      const crossSymbol = this.tryParseCrossSymbolReference(token.value, token);
      if (crossSymbol) {
        return crossSymbol;
      }
      const quotedReference = this.tryParseQuotedPeriodReference(token.value, token);
      if (quotedReference) {
        return quotedReference;
      }
      const stringLiteral: StringLiteral = {
        type: NodeType.StringLiteral,
        value: token.value,
      };
      return stringLiteral;
    }

    // Identifier or function call
    if (this.check(TokenType.IDENTIFIER) || this.check(TokenType.IF)) {
      const nameToken = this.advance();
      const name = nameToken.value;

      // Check if this is a function call
      if (this.check(TokenType.LPAREN)) {
        return this.parseFunctionCall(name, nameToken);
      }

      // M9-02 patch: bare cross-period reference NAME.LINE#PERIOD (MACD.DIF#MONTH)
      if (this.check(TokenType.DOT)) {
        return this.parseBarePeriodReference(nameToken);
      }

      // It's an identifier
      const identifier: Identifier = {
        type: NodeType.Identifier,
        name,
        location: { line: nameToken.line, column: nameToken.column },
      };
      return identifier;
    }

    // Parenthesized expression
    if (this.check(TokenType.LPAREN)) {
      this.advance(); // consume (
      const expr = this.parseExpression();
      this.consume(TokenType.RPAREN, 'Expected ) after expression');
      return expr;
    }

    throw this.error('Expected expression');
  }

  /**
   * V14-FORMULA-07: 识别跨品种引用形状（双引号内「六位代码 + $ + 字段」）。
   * 不匹配时返回 null，字符串字面量语义保持不变。
   */
  private tryParseCrossSymbolReference(value: string, token: Token): CrossSymbolReference | null {
    if (token.quote !== '"') return null;
    const match = CROSS_SYMBOL_PATTERN.exec(value);
    if (!match) return null;
    return {
      type: NodeType.CrossSymbolReference,
      market: match[1] ? match[1].toLowerCase() : undefined,
      symbol: match[2],
      field: match[3],
      quoted: true,
      location: { line: token.line, column: token.column },
    };
  }

  /**
   * M9-02 patch: try to interpret a string-literal token as a quoted
   * cross-period / cross-formula reference ("MACD.DEA#WEEK"). Returns null when
   * the text does not match the reference shape (ordinary string payload).
   */
  private tryParseQuotedPeriodReference(value: string, token: Token): PeriodReference | null {
    const match = QUOTED_REFERENCE_PATTERN.exec(value);
    if (!match) {
      return null;
    }
    const period = this.requirePeriodSuffix(match[3], token);
    return {
      type: NodeType.PeriodReference,
      indicator: match[1],
      line: match[2],
      period,
      quoted: true,
    };
  }

  /**
   * M9-02 patch: bare cross-period reference NAME.LINE#PERIOD.
   * Assumes the indicator identifier and the DOT have been recognized.
   */
  private parseBarePeriodReference(nameToken: Token): PeriodReference {
    this.advance(); // consume DOT
    const lineToken = this.consume(
      TokenType.IDENTIFIER,
      `跨周期引用 ${nameToken.spelling}. 后需给出输出线名（如 ${nameToken.spelling}.DIF#WEEK）`,
    );
    if (this.check(TokenType.LPAREN)) return this.currentAxisCall(nameToken.spelling, lineToken.value, false, nameToken);
    this.consume(
      TokenType.HASH,
      `跨周期引用 ${nameToken.spelling}.${lineToken.value} 缺 #周期后缀（DAY/WEEK/MONTH）`,
    );
    const periodToken = this.consume(
      TokenType.IDENTIFIER,
      `跨周期引用 ${nameToken.spelling}.${lineToken.value}# 后需给出周期后缀`,
    );
    const period = this.requirePeriodSuffix(periodToken.value, periodToken);
    return {
      type: NodeType.PeriodReference,
      indicator: nameToken.spelling,
      line: lineToken.value,
      period,
      quoted: false,
    };
  }

  /** Validate a #PERIOD suffix; unknown suffixes get a human-readable parse error. */
  private requirePeriodSuffix(raw: string, token: Token): PeriodSuffix {
    const upper = raw.toUpperCase();
    if (!(PERIOD_SUFFIXES as readonly string[]).includes(upper)) {
      throw new ParserError(
        `未知周期后缀 #${raw}：跨周期引用仅支持 DAY/WEEK/MONTH`,
        token.line,
        token.column,
      );
    }
    return upper as PeriodSuffix;
  }

  /**
   * Parses a function call: NAME(arg1, arg2, ...)
   * Assumes the function name has already been consumed
   */
  private parseFunctionCall(name: string, token: Token): FunctionCall {
    return {type: NodeType.FunctionCall, name, arguments: this.parseArguments(),
      location: {line: token.line, column: token.column}};
  }

  private currentAxisCall(indicator: string, line: string, quoted: boolean, token: Token): PeriodReference {
    return {type: NodeType.PeriodReference, indicator, line, period: null, quoted,
      arguments: this.parseArguments(), location: {line: token.line, column: token.column}};
  }

  private parseArguments(): Expression[] {
    this.consume(TokenType.LPAREN, 'Expected ( after function name');
    const args: Expression[] = [];
    if (!this.check(TokenType.RPAREN)) {
      for (;;) {
        if (this.check(TokenType.COMMA) || this.check(TokenType.RPAREN)) throw this.error('Expected expression in function arguments');
        args.push(this.parseExpression());
        if (!this.check(TokenType.COMMA)) break;
        this.advance();
      }
    }
    this.consume(TokenType.RPAREN, 'Expected ) after function arguments');
    return args;
  }

  /**
   * Converts TokenType to BinaryOperator
   */
  private tokenTypeToBinaryOperator(type: TokenType): BinaryOperator {
    switch (type) {
      case TokenType.PLUS:
        return BinaryOperator.Plus;
      case TokenType.MINUS:
        return BinaryOperator.Minus;
      case TokenType.MULTIPLY:
        return BinaryOperator.Multiply;
      case TokenType.DIVIDE:
        return BinaryOperator.Divide;
      case TokenType.GT:
        return BinaryOperator.GreaterThan;
      case TokenType.LT:
        return BinaryOperator.LessThan;
      case TokenType.GTE:
        return BinaryOperator.GreaterThanOrEqual;
      case TokenType.LTE:
        return BinaryOperator.LessThanOrEqual;
      case TokenType.EQ:
        return BinaryOperator.Equal;
      case TokenType.NEQ:
        return BinaryOperator.NotEqual;
      case TokenType.AND:
        return BinaryOperator.And;
      case TokenType.OR:
        return BinaryOperator.Or;
      default:
        throw this.error(`Unknown binary operator: ${type}`);
    }
  }

  /**
   * Checks if the current token is of the specified type
   */
  private check(type: TokenType): boolean {
    if (this.isAtEnd()) return false;
    return this.peek().type === type;
  }

  /**
   * Advances to the next token and returns the previous one
   */
  private advance(): Token {
    if (!this.isAtEnd()) {
      this.current++;
    }
    return this.previous();
  }

  /**
   * Checks if we're at the end of the token stream
   */
  private isAtEnd(): boolean {
    return this.peek().type === TokenType.EOF;
  }

  /**
   * Returns the current token without consuming it
   */
  private peek(): Token {
    return this.tokens[this.current];
  }

  /**
   * Returns the next token without consuming current
   */
  private peekNext(): Token | undefined {
    if (this.current + 1 < this.tokens.length) {
      return this.tokens[this.current + 1];
    }
    return undefined;
  }

  /**
   * Returns the previous token
   */
  private previous(): Token {
    return this.tokens[this.current - 1];
  }

  /**
   * Consumes a token of the expected type or throws an error
   */
  private consume(type: TokenType, message: string): Token {
    if (this.check(type)) {
      return this.advance();
    }

    throw this.error(message);
  }

  /**
   * Creates a ParserError with the current token's position
   */
  private error(message: string): ParserError {
    const token = this.peek();
    return new ParserError(message, token.line, token.column);
  }
}
