/**
 * V14-FORMULA-CTX-01：语句级失败的分类标记（零依赖叶模块，避免与解释器/能力表互相引用）。
 *
 * 口径（用户 2026-12-08 拍板 + 既有契约）：
 * - BlankableStatementError：这一行只是**取不到数据或引用了未定义的名字** → 该语句整段留空（NaN）并按行标出，
 *   其余语句照常求值；引用了它的下游语句同样留空并标出。
 * - FormulaUsageError：公式本身用法/结构不成立（轴不匹配等）→ 整条公式报错，不得按行留空。
 * - 其余失败（语法错、未知函数、参数个数错、类型错、固定实参口径错、辅助公式引用结构错、零行情等）
 *   一律整条报错：出一张假图会误导用户。
 *
 * 分类按错误类型而不是消息正则：新增抛错点只要选对类型即可；忘记分类时默认整条报错，不会静默留空。
 */
export class BlankableStatementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlankableStatementError';
    Object.setPrototypeOf(this, BlankableStatementError.prototype);
  }
}

export class FormulaUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormulaUsageError';
    Object.setPrototypeOf(this, FormulaUsageError.prototype);
  }
}
