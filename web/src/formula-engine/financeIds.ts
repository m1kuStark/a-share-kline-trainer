/**
 * V14-FORMULA-ALIGN-01：引擎已实现的 FINANCE 编号集合（叶模块，零依赖）。
 *
 * 拆成独立叶模块的原因：依赖检查（`capabilities.ts`）与运行时（`interpreter/Interpreter.ts`）
 * 都要按同一份集合判定「该编号未实现」，而 `proprietaryDataLists.ts` 反过来依赖
 * `capabilities.ts`（isEngineFunction），两边直接互相 import 会形成循环依赖。
 *
 * 口径（用户 2026-12-08 裁定）：按「数据能否从本机盘后数据取到」划分——
 * 本机财务快照（base.dbf）能取到并已按实测核对的编号在这里实现，其余编号一律报未实现。
 */

/**
 * 本机财务快照已按实测核对、引擎可取值的 FINANCE 编号（不含引擎按号段派生的 3）。
 * 与 server/src/tdx/finance.ts 的 FINANCE_MAPPED_IDS 必须一致，由契约测试钉住。
 */
export const IMPLEMENTED_FINANCE_IDS: readonly number[] = Object.freeze([
  1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 39, 40,
]);

/** 引擎按证券号段派生的 FINANCE 编号（不依赖本机财务快照）。 */
export const DERIVED_FINANCE_IDS: readonly number[] = Object.freeze([3]);
