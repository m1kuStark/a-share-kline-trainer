/**
 * V14-FORMULA-CTX-01：语句级运行期失败的分类与按行降级。
 *
 * 口径（用户 2026-12-08 拍板 + 既有契约）：
 * - 按行留空：这一行只是取不到数据或引用了未定义的名字（BlankableStatementError：本机/上下文数据缺项、
 *   pending 能力、未定义标识符或变量、缺已披露日历）。该语句整段留空（NaN）并记下行列，其余语句照常求值；
 *   引用了该语句结果的下游语句同样留空并标出。
 * - 整条报错（默认）：语法错、未知函数、参数个数错、类型错、固定实参口径错、辅助公式引用结构错、零行情等。
 *   这类公式本身不成立，出一张假图会误导用户。
 *
 * 分类按错误类型（statementFailures.ts），不按消息正则猜：忘记分类时默认整条报错，不会静默留空。
 */
import { BlankableStatementError } from './statementFailures';

/** 该语句的失败是否按行留空（其余一律整条报错）。 */
export function isBlankableStatementFailure(error: unknown): boolean {
  return error instanceof BlankableStatementError;
}

/** 按行留空的人话原因（引擎原始英文消息按已知形状翻成中文，其余原样保留）。 */
export function runtimeFailureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const undefinedIdentifier = /^Undefined identifier: (.+)$/.exec(message);
  if (undefinedIdentifier) {
    return `未定义的变量或函数 ${undefinedIdentifier[1]}：公式里没有给它赋值，请检查拼写或补上赋值语句`;
  }
  const undefinedVariable = /^Variable (.+) is undefined$/.exec(message);
  if (undefinedVariable) return `变量 ${undefinedVariable[1]} 没有取值`;
  return message;
}

/** 整条报错的错误补上语句位置（错误对象本身没有行列时），让界面能定位到行。 */
export function attachStatementPosition(error: unknown, location?: { line: number; column: number }): void {
  if (!location || !error || typeof error !== 'object') return;
  const record = error as { line?: unknown; column?: unknown };
  if (typeof record.line === 'number') return;
  try {
    record.line = location.line;
    record.column = location.column;
  } catch {
    // 冻结的错误对象无法补位置：保持原样，由调用方按无位置处理。
  }
}
