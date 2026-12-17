/**
 * Line style configuration for output visualization
 */
export interface LineStyle {
  /** Color of the line (e.g., '#FF0000', 'red') */
  color?: string;
  /** Width of the line in pixels */
  lineWidth?: number;
  /** Style of the line ('solid', 'dashed', 'dotted', etc.) */
  lineStyle?: string;
  /** TDX draw method such as stick/colorstick/volstick */
  drawMethod?: string;
  /** Whether output is hidden from chart drawing */
  hidden?: boolean;
}

/**
 * A single output line representing calculated data
 */
export interface OutputLine {
  /** Name/identifier of the output line */
  name: string;
  /** Data points for the output line */
  data: number[];
  /** Optional style configuration for visualization */
  style?: LineStyle;
}

/**
 * Rendering-agnostic drawing event emitted by formula drawing functions
 */
export interface DrawingEvent {
  /** Builtin function that emitted the event, such as DRAWTEXT or DRAWLINE */
  function: string;
  /** Primary bar index for the event */
  barIndex: number;
  /**
   * Numeric payload used by downstream chart adapters.
   * 固定位置图元（V14-FORMULA-04 的 DRAWTEXT_FIX / DRAWNUMBER_FIX）没有价格坐标：数值位是
   * { x, y, type }，X、Y 为当前指标窗口内相对左上角的百分比（0~1），type 为 0 左对齐、1 右对齐；
   * DRAWNUMBER_FIX 另带 value（定点数字的值）。
   */
  values: Record<string, number>;
  /** Optional text payload */
  text?: string;
  /** Optional non-numeric payload for future adapters */
  meta?: Record<string, string>;
  /**
   * M9-01 patch: style metadata carried from the statement-level modifier
   * (e.g. STICKLINE(...), COLORRED;). Display-only; numeric semantics are unchanged.
   */
  style?: import('../parser/ast/nodes').DrawingStyle;
}

/**
 * Result of formula calculation containing outputs and variables
 */
export interface FormulaResult {
  /** Mark opt-in semantics so an incremental caller cannot silently revert to legacy. */
  dialect?: import('./MarketData').FormulaDialect;
  /** Array of output lines from the formula calculation */
  outputs: OutputLine[];
  /** Calculated variables and their values (arrays of numbers) */
  variables: Record<string, number[]>;
  /** Rendering-agnostic drawing events emitted by formulas */
  drawings?: DrawingEvent[];
  /**
   * V14-FORMULA-10：本机取不到的专有数据调用（按行提示）。
   * 这些行留空（NaN），不返回假值，也不阻断其余语句求值。
   */
  unsupported?: import('../interpreter/Context').UnsupportedCallDiagnostic[];
}
