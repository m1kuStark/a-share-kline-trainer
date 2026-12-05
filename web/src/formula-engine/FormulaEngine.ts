import { collectDependencies, MissingFormulaDependency, observationContext, visitScopedIndicatorNodes } from './capabilities';
import { projectPlot } from '../formulaPlot';
import { evaluationBuiltins } from './builtinIndicators';
import { ParserError } from './errors';
import { Lexer } from './lexer/Lexer';
import { Parser } from './parser/Parser';
import { Interpreter } from './interpreter/Interpreter';
import { ExecutionContext } from './interpreter/Context';
import { IncrementalContext } from './interpreter/IncrementalContext';
import { FunctionRegistry } from './interpreter/FunctionRegistry';
import { Program, isOutputDeclaration, isPeriodReference } from './parser/ast/nodes';
import { MarketData } from './types/MarketData';
import { FormulaResult, OutputLine, LineStyle } from './types/FormulaResult';
import { assertNoDanglingParameterReferences, resolveFormulaParameters, visitFormulaNodes, type FormulaParameterDefinition } from './parameters';
import {
  AUXILIARY_REFERENCE_DEPTH_LIMIT,
  AuxiliaryFormulaRegistry,
  AuxiliaryReferenceState,
  BuiltinIndicatorProvider,
  CrossPeriodResolver,
  FormulaEvaluationOptions,
  PeriodSuffix,
  createDefaultBuiltinIndicatorProvider,
  normalizeAuxiliaryFormulas,
} from './crossPeriod';

type EvaluationReferences = AuxiliaryReferenceState & {
  helpers?: AuxiliaryFormulaRegistry;
  builtins: BuiltinIndicatorProvider;
  usesTdx: (name: string, line: string) => boolean;
};

// Per call, and per reachable branch: an unrelated TDX definition in the library
// must not change legacy formulas. Parse only referenced legacy wrappers on demand.
function referenceGraph(helpers: AuxiliaryFormulaRegistry | undefined, builtins: BuiltinIndicatorProvider,
  parse: (source: string) => Program): EvaluationReferences {
  const dependencies = new Map<string, string[]>(), decisions = new Map<string, boolean>();
  const hasTdx = helpers && [...helpers.values()].some(h => typeof h !== 'string' && h.dialect === 'tdx-a-share-v1');
  function mayDefer(name: string, line: string, called: boolean): boolean {
    const route = builtins.routeLine?.(name,line,called);
    // Unknown plugins still require the conservative axis guard, not a claim in the static report.
    return route !== 'owned' && route !== 'rejected';
  }
  function usesTdx(name: string, line: string): boolean {
    if (!helpers || !hasTdx || !mayDefer(name,line,false)) return false;
    name = name.toUpperCase();
    const cached = decisions.get(name);
    if (cached !== undefined) return cached;
    const seen = new Set([name]), pending = [{ name, depth: 1 }];
    for (let i = 0; i < pending.length; i++) {
      const { name: next, depth } = pending[i]!;
      const helper = helpers.get(next);
      if (helper === undefined) continue;
      if (typeof helper !== 'string' && helper.dialect === 'tdx-a-share-v1') { decisions.set(name, true); return true; }
      if (depth >= AUXILIARY_REFERENCE_DEPTH_LIMIT) continue; // actual execution enforces the depth guard
      let refs = dependencies.get(next);
      if (!refs) {
        const names = new Set<string>();
        const ast=parse(typeof helper === 'string' ? helper : helper.source);
        visitScopedIndicatorNodes(ast,typeof helper === 'string' ? undefined : helper.parameters,
          typeof helper === 'string' ? undefined : helper.dialect,(_node,ref) => {
          if (ref && mayDefer(ref.indicator,ref.line,ref.called)) names.add(ref.indicator.toUpperCase());
        });
        refs = [...names]; dependencies.set(next, refs);
      }
      for (const ref of refs) if (!seen.has(ref)) {
        seen.add(ref); pending.push({ name: ref, depth: depth + 1 });
      }
    }
    decisions.set(name, false); return false;
  }
  return { stack: [], helpers, builtins, usesTdx };
}

/**
 * FormulaEngine - Main entry point for formula compilation and execution
 * Integrates lexer, parser, and interpreter to provide a simple API
 */
export class FormulaEngine {
  private registry: FunctionRegistry;

  projectPlot = projectPlot;

  /** Diagnostics must not turn a syntax error into an apparent missing data field. */
  inspectDependencies(source: string, options: FormulaEvaluationOptions = {}, failure?: unknown, observedBar?: MarketData) {
    const provider = evaluationBuiltins(options.builtinIndicators);
    const report = collectDependencies(source, options, s => this.parse(s, undefined, undefined, provider), provider, observedBar);
    if (failure instanceof MissingFormulaDependency) report.firstMissing = failure.field;
    return report;
  }

  /**
   * Create a new FormulaEngine instance
   * @param registry Optional custom function registry
   */
  constructor(registry?: FunctionRegistry) {
    this.registry = registry || new FunctionRegistry();
  }

  /**
   * Parse a formula string into an AST
   * @param formula Formula source code
   * @returns Parsed AST program
   * @throws {LexerError} If lexical analysis fails
   * @throws {ParserError} If parsing fails
   */
  parse(formula: string, parameters?: unknown, previousParameters?: readonly FormulaParameterDefinition[], builtins = createDefaultBuiltinIndicatorProvider()): Program {
    const lexer = new Lexer(formula);
    const tokens = lexer.tokenize();
    const parser = new Parser(tokens);
    const ast = parser.parse();
    if (builtins.validateCall) visitFormulaNodes(ast.body, node => {
      if (!isPeriodReference(node) || !node.arguments || !node.location) return;
      try { builtins.validateCall!(node.indicator,node.line,node.arguments.length); }
      catch (error) { throw new ParserError(error instanceof Error ? error.message : String(error), node.location.line, node.location.column); }
    });
    const values = resolveFormulaParameters(ast, parameters, undefined, name => this.registry.has(name));
    if (previousParameters?.length) assertNoDanglingParameterReferences(ast, previousParameters, values);
    return ast;
  }

  /**
   * Evaluate a formula with market data
   * @param formula Formula source code
   * @param marketData Array of market data records
   * @param options M9-02: cross-period / cross-formula evaluation options —
   *   `auxiliaryFormulas` registers sources referenced via "NAME.LINE#PERIOD";
   *   `builtinIndicators` overrides the default TDX MACD provider. Omitting
   *   options keeps builtin indicator references working (system definitions);
   *   auxiliary references then raise a human-readable error.
   * @returns Formula result containing outputs and variables
   * @throws {LexerError} If lexical analysis fails
   * @throws {ParserError} If parsing fails
   * @throws {RuntimeError} If execution fails
   */
  evaluate(formula: string, marketData: MarketData[], options?: FormulaEvaluationOptions): FormulaResult {
    const builtins = evaluationBuiltins(options?.builtinIndicators);
    const refs = referenceGraph(normalizeAuxiliaryFormulas(options?.auxiliaryFormulas), builtins, source => this.parse(source, undefined, undefined, builtins));
    return this.evaluateWithReferenceState(formula, marketData, options, refs);
  }

  /**
   * M9-02 patch: shared evaluate path carrying the auxiliary-reference stack
   * (cycle detection + depth limit live in one state per top-level call).
   */
  private evaluateWithReferenceState(
    formula: string,
    marketData: MarketData[],
    options: FormulaEvaluationOptions | undefined,
    referenceState: EvaluationReferences,
    inheritedExactAxis = false,
  ): FormulaResult {
    // Parse the formula
    const ast = this.parse(formula, undefined, undefined, referenceState.builtins);

    // Create execution context
    const parameters = resolveFormulaParameters(ast, options?.parameters, options?.parameterOverrides, name => this.registry.has(name));
    const context = new ExecutionContext(marketData, this.registry, options?.seriesTimeframe, parameters, options?.dialect);

    // M9-02 patch: wire the cross-period resolver (registry + builtin table)
    context.setCrossPeriodResolver(
      this.createCrossPeriodResolver(options, referenceState, inheritedExactAxis),
    );

    // M9-03 patch: wire the market context of the evaluated stock (provider-style injection)
    context.setStockContext(observationContext(options?.stockContext, options?.contextMode, inheritedExactAxis || options?.dialect === 'tdx-a-share-v1'));

    // Create interpreter and execute. Compatibility preview is explicit and only
    // skips per-statement runtime blockers; parsing already succeeded above.
    const interpreter = new Interpreter(context);
    const warnings = interpreter.visitProgram(ast, {
      continueOnError: options?.previewCompatibility === true,
    });

    // Collect results
    const outputs: OutputLine[] = [];
    const outputsMap = context.getOutputs();

    for (const [name, data] of outputsMap) {
      const statement = ast.body.find(
        (item) => isOutputDeclaration(item) && item.name === name,
      ) as { style?: LineStyle } | undefined;
      outputs.push({
        name,
        data,
        style: statement?.style,
      });
    }

    // A compatibility preview with no usable output or drawing has nothing to show;
    // surface the original blocking error instead of a silent empty success.
    if (warnings.length > 0 && outputs.length === 0 && context.getDrawings().length === 0) {
      interpreter.visitProgram(ast);
    }

    // Convert variables Map to Record
    // M9-03 patch: string-valued intermediates (STRCAT chains over HYBLOCK etc.)
    // stay context-internal; FormulaResult.variables keeps its numeric shape.
    const variables: Record<string, number[]> = {};
    const variablesMap = context.getVariables();
    for (const [name, value] of variablesMap) {
      if (typeof value !== 'string') {
        variables[name] = value;
      }
    }

    return {
      outputs,
      variables,
      drawings: context.getDrawings(),
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(context.dialect === 'trainer-legacy' ? {} : { dialect: context.dialect }),
    };
  }

  /**
   * Evaluate a formula incrementally with new market data
   * Only calculates values for new data points, reusing previous results
   *
   * @param formula Formula source code (must be the same as previous evaluation)
   * @param newData Complete array of market data (old + new data)
   * @param previousResult Previous formula result to build upon
   * @returns Formula result containing outputs and variables
   * @throws {LexerError} If lexical analysis fails
   * @throws {ParserError} If parsing fails
   * @throws {RuntimeError} If execution fails
   *
   * @example
   * ```typescript
   * // Initial evaluation with 100 data points
   * const result1 = engine.evaluate(formula, marketData.slice(0, 100));
   *
   * // Add 10 new data points and evaluate incrementally
   * const result2 = engine.evaluateIncremental(
   *   formula,
   *   marketData.slice(0, 110),
   *   result1
   * );
   * // Only calculates for the 10 new points, much faster!
   * ```
   */
  evaluateIncremental(
    formula: string,
    newData: MarketData[],
    previousResult: FormulaResult,
    options?: FormulaEvaluationOptions,
  ): FormulaResult {
    // Validate inputs
    if (!previousResult || !previousResult.outputs || previousResult.outputs.length === 0) {
      throw new Error('Previous result is required for incremental evaluation');
    }

    const previousLength = previousResult.outputs[0].data.length;

    if (newData.length < previousLength) {
      throw new Error(
        `New data (${newData.length} points) must have at least as many points as previous data (${previousLength} points)`,
      );
    }

    if (previousResult.dialect && options?.dialect !== previousResult.dialect) {
      throw new Error('增量求值必须提供原公式的方言与求值选项');
    }
    // The legacy incremental path does not carry a registry, timeframe or declarations.
    if (options) return this.evaluate(formula, newData, options);

    // If no new data, return previous result
    if (newData.length === previousLength) {
      return previousResult;
    }

    // Parse the formula
    const ast = this.parse(formula);

    // Create incremental execution context
    const context = new IncrementalContext(newData, this.registry, previousLength);

    // Restore previous variables and outputs into context
    for (const [name, value] of Object.entries(previousResult.variables)) {
      context.restoreVariable(name, value);
    }

    for (const output of previousResult.outputs) {
      context.restoreOutput(output.name, output.data);
    }

    // Create interpreter and execute
    // The interpreter will use the context to only calculate new values
    const interpreter = new Interpreter(context);
    interpreter.visitProgram(ast);

    // Collect results (will include both old and new data)
    const outputs: OutputLine[] = [];
    const outputsMap = context.getOutputs();

    for (const [name, data] of outputsMap) {
      const statement = ast.body.find(
        (item) => isOutputDeclaration(item) && item.name === name,
      ) as { style?: LineStyle } | undefined;
      outputs.push({
        name,
        data,
        style: statement?.style,
      });
    }

    // Convert variables Map to Record
    // M9-03 patch: string-valued intermediates stay context-internal (numeric shape preserved)
    const variables: Record<string, number[]> = {};
    const variablesMap = context.getVariables();
    for (const [name, value] of variablesMap) {
      if (typeof value !== 'string') {
        variables[name] = value;
      }
    }

    return {
      outputs,
      variables,
      drawings: context.getDrawings(),
    };
  }

  /**
   * Get the function registry
   * @returns Function registry instance
   */
  getRegistry(): FunctionRegistry {
    return this.registry;
  }

  /**
   * M9-02 patch: build the cross-period resolver for one evaluation.
   * Auxiliary sub-evaluations recurse through evaluateWithReferenceState with
   * the SAME reference state, so cycles and depth are caught across levels.
   * Unregistered names and missing output lines raise human-readable errors.
   */
  private createCrossPeriodResolver(
    options: FormulaEvaluationOptions | undefined,
    referenceState: EvaluationReferences,
    inheritedExactAxis: boolean,
  ): CrossPeriodResolver {
    if (!options) {
      return { builtinIndicators: referenceState.builtins };
    }
    const auxiliary = referenceState.helpers;
    const exactAncestor = inheritedExactAxis || options.dialect === 'tdx-a-share-v1';
    const resolver: CrossPeriodResolver = {
      builtinIndicators: referenceState.builtins,
      requiresExactAxis: (name,line) => exactAncestor || referenceState.usesTdx(name,line),
    };
    if (auxiliary) {
      resolver.evaluateAuxiliary = (name: string, bars: MarketData[], period: PeriodSuffix | null, args?: readonly number[]): Map<string, number[]> => {
        name = name.toUpperCase();
        const helper = auxiliary.get(name);
        if (helper === undefined) {
          throw new Error(
            `跨公式引用失败：辅助公式 ${name} 未注册（请在 evaluate 的 options.auxiliaryFormulas 中提供其源码）`,
          );
        }
        if (referenceState.stack.includes(name)) {
          throw new Error(
            `跨公式引用检测到环：${[...referenceState.stack, name].join(' -> ')}（请检查辅助公式之间的相互引用）`,
          );
        }
        if (referenceState.stack.length >= AUXILIARY_REFERENCE_DEPTH_LIMIT) {
          throw new Error(
            `跨公式引用深度超过上限 ${AUXILIARY_REFERENCE_DEPTH_LIMIT} 层：${[...referenceState.stack, name].join(' -> ')}`,
          );
        }
        referenceState.stack.push(name);
        try {
          // #DAY is identity on the input axis; it cannot turn already aggregated bars into daily bars.
          const seriesTimeframe = !period || period === 'DAY' ? options.seriesTimeframe : period === 'WEEK' ? '1W' : '1M';
          const definitions = typeof helper === 'string' ? undefined : helper.parameters;
          if (args && args.length !== (definitions?.length ?? 0)) throw new Error(`辅助公式 ${name} 需要 ${definitions?.length ?? 0} 个参数，收到 ${args.length} 个`);
          const overrides = args?.length ? Object.fromEntries(args.map((v,i) => [definitions![i].name,v])) : undefined;
          const subResult = this.evaluateWithReferenceState(typeof helper === 'string' ? helper : helper.source, bars, {
            ...options, seriesTimeframe,
            dialect: typeof helper === 'string' ? undefined : helper.dialect,
            parameters: definitions,
            parameterOverrides: overrides,
          }, referenceState, exactAncestor);
          return new Map(subResult.outputs.map((output) => [output.name, output.data]));
        } finally {
          referenceState.stack.pop();
        }
      };
    }
    return resolver;
  }
}
