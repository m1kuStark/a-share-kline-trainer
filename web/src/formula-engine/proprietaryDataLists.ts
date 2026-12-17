/**
 * V14-FORMULA-10：通达信专有数据名单（静态）＋训练器已实现集（动态）。
 *
 * 口径（用户 2026-12-08 裁定）：按「数据能否从本机盘后数据取到」划分——
 * 本机可取的（板块名称、财务快照、跨品种日线）由引擎实现，不进本名单；
 * 本机取不到的（需付费的专业财务、需 Level2/云端的横向统计、需全市场当日行情的涨跌家数）
 * 由公式 IDE 按行提示不支持，且不做近似实现。
 *
 * 名单来源：通达信官方函数表（TCalc.dll GBK 字符串表与 ihelp.dat，只读字节取证）与实机取样。
 * 未取到干净用法条目的名字（INSORT）只登记「官方表出现该名称」，不写语义。
 *
 * 名单必须动态减去引擎已实现集：V14-FORMULA-02/03/07 落地后对应名字自动不再提示，
 * 不允许硬编码快照。本模块同时是 V14-CONVERT-01 剥离名单的落点（避免两套名单漂移）。
 */
import { isEngineFunction } from './capabilities';

export type ProprietaryCategory =
  /** 专业财务（需付费账户或 PC 端增强功能集） */
  | 'paid-finance'
  /** 板块专有属性（需通达信板块数据或增强功能集） */
  | 'block-attribute'
  /** 横向统计（需 Level2 行情、云端板块或全市场数据） */
  | 'cross-sectional'
  /** 指数涨跌家数（需全市场当日行情） */
  | 'index-breadth'
  /** 大盘指数族（本机日线可取，本轮未实现） */
  | 'market-index'
  /** 跨品种指标/代码引用 */
  | 'cross-symbol-indicator'
  /** FINANCE 的字面编号未实现 */
  | 'finance-id'
  /** FINANCE 的编号不是字面量 */
  | 'finance-dynamic-id'
  /** 跨品种引用的字段未实现 */
  | 'cross-symbol-field';

export interface ProprietaryEntry {
  /** 官方函数名（整名精确匹配，大小写不敏感）。 */
  name: string;
  category: ProprietaryCategory;
  /** 证据来源的一句话说明；不写未取证的语义。 */
  detail: string;
}

export const PROPRIETARY_DATA_FUNCTIONS: readonly ProprietaryEntry[] = Object.freeze([
  // —— 专业财务 ——
  { name: 'FINVALUE', category: 'paid-finance', detail: '通达信专业财务函数（需付费数据）；编号表与 FINANCE 完全不同，不能互换' },
  { name: 'FINONE', category: 'paid-finance', detail: '通达信专业财务同族函数（官方函数表收录），需付费数据' },
  { name: 'SCJYONE', category: 'paid-finance', detail: '通达信专业财务同族函数（官方函数表收录），需付费数据' },
  { name: 'SCJYVALUE', category: 'paid-finance', detail: '通达信专业财务同族函数（官方函数表收录），需付费数据' },
  { name: 'BKJYONE', category: 'paid-finance', detail: '通达信专业财务同族函数（官方函数表收录），需付费数据' },
  { name: 'BKJYVALUE', category: 'paid-finance', detail: '通达信专业财务同族函数（官方函数表收录），需付费数据' },
  { name: 'GPJYONE', category: 'paid-finance', detail: '通达信专业财务同族函数（官方函数表收录），需付费数据' },
  { name: 'GPJYVALUE', category: 'paid-finance', detail: '通达信专业财务同族函数（官方函数表收录），需付费数据' },
  { name: 'SHINESCORE', category: 'paid-finance', detail: '扫雷宝亮点数，官方注明属 PC 端增强功能集' },

  // —— 板块专有属性 ——
  { name: 'MOREHYBLOCK', category: 'block-attribute', detail: '所属细分行业，依赖通达信板块数据' },
  { name: 'LEVEL1HYBLOCK', category: 'block-attribute', detail: '所属一级研究行业，依赖通达信板块数据' },
  { name: 'ZHBLOCK', category: 'block-attribute', detail: '所属组合板块，依赖通达信板块数据' },
  { name: 'ZDBLOCK', category: 'block-attribute', detail: '所属自定义板块，依赖通达信板块数据' },
  { name: 'SIMIBLOCK', category: 'block-attribute', detail: '最相似板块，依赖通达信板块数据' },
  { name: 'MAINBUSINESS', category: 'block-attribute', detail: '主营构成，官方注明需 PC 端增强功能集' },
  { name: 'GNBLOCKNUM', category: 'block-attribute', detail: '所属概念板块个数，依赖通达信板块数据' },
  { name: 'FGBLOCKNUM', category: 'block-attribute', detail: '所属风格板块个数，依赖通达信板块数据' },
  { name: 'GNBKZSCODE', category: 'block-attribute', detail: '所属概念板块的指数代码，依赖通达信板块数据' },
  { name: 'FGBKZSCODE', category: 'block-attribute', detail: '所属风格板块的指数代码，依赖通达信板块数据' },
  { name: 'BLOCKSETNUM', category: 'block-attribute', detail: '板块成分股个数，依赖通达信板块数据' },
  { name: 'ZSBLOCK', category: 'block-attribute', detail: '所属指数，需要有生效日期的指数归属表' },

  // —— 横向统计 ——
  { name: 'INSUM', category: 'cross-sectional', detail: '横向统计（跨品种汇总），官方注明仅对日线分析周期有效' },
  { name: 'HORCALC', category: 'cross-sectional', detail: '依赖 Level2 行情或云端板块排名' },
  { name: 'INSORT', category: 'cross-sectional', detail: '官方函数表中出现该名称，未取到独立用法条目；训练器不提供' },
  { name: 'HYINSORT', category: 'cross-sectional', detail: '行业板块指数排名（HORCALC 的参数取值），需全市场板块指数' },
  { name: 'GNINSORT', category: 'cross-sectional', detail: '概念板块指数排名（HORCALC 的参数取值），需全市场板块指数' },
  { name: 'FGINSORT', category: 'cross-sectional', detail: '风格板块指数排名（HORCALC 的参数取值），需全市场板块指数' },

  // —— 指数涨跌家数 ——
  { name: 'HY_INDEXADV', category: 'index-breadth', detail: '行业指数上涨家数，需要全市场当日行情' },
  { name: 'HY_INDEXDEC', category: 'index-breadth', detail: '行业指数下跌家数，需要全市场当日行情' },
  { name: 'INDEXADV', category: 'index-breadth', detail: '大盘上涨家数，需要全市场当日行情' },
  { name: 'INDEXDEC', category: 'index-breadth', detail: '大盘下跌家数，需要全市场当日行情' },

  // —— 大盘指数族 ——
  { name: 'INDEXC', category: 'market-index', detail: '大盘指数收盘价（对应品种由通达信按市场决定），本轮未实现' },
  { name: 'INDEXO', category: 'market-index', detail: '大盘指数开盘价（对应品种由通达信按市场决定），本轮未实现' },
  { name: 'INDEXH', category: 'market-index', detail: '大盘指数最高价（对应品种由通达信按市场决定），本轮未实现' },
  { name: 'INDEXL', category: 'market-index', detail: '大盘指数最低价（对应品种由通达信按市场决定），本轮未实现' },
  { name: 'INDEXV', category: 'market-index', detail: '大盘指数成交量（对应品种由通达信按市场决定），本轮未实现' },
  { name: 'INDEXA', category: 'market-index', detail: '大盘指数成交额（对应品种由通达信按市场决定），本轮未实现' },

  // —— 跨品种指标/代码 ——
  { name: 'CALCSTOCKINDEX', category: 'cross-symbol-indicator', detail: '取另一只品种的指标值' },
  { name: 'UNDERCODE', category: 'cross-symbol-indicator', detail: '对应标的的代码' },
  { name: 'UNDERLYC', category: 'cross-symbol-indicator', detail: '对应标的的名称' },
  { name: 'DPZSCODE', category: 'cross-symbol-indicator', detail: '所属大盘指数的代码' },
  { name: 'DPZSNAME', category: 'cross-symbol-indicator', detail: '所属大盘指数的名称' },
]);

/**
 * FINANCE 编号集合定义在叶模块 `./financeIds`：依赖检查（capabilities.ts）与运行时
 * （interpreter/Interpreter.ts）都要按同一份集合判定「该编号未实现」，而本模块反过来依赖
 * capabilities.ts（isEngineFunction），两边直接互相 import 会形成循环依赖。
 * 这里只做再导出，既有引用路径不变。
 */
export { DERIVED_FINANCE_IDS, IMPLEMENTED_FINANCE_IDS } from './financeIds';

/**
 * 静态专有名单 − 已实现集：实现落地后对应名字自动不再提示（不硬编码快照）。
 * 缺省用引擎派发表；调用方可传入更宽的已实现集（例如把某个名字临时视为已实现）。
 */
export function activeProprietaryEntries(implementedNames?: readonly string[]): readonly ProprietaryEntry[] {
  const implemented = implementedNames
    ? new Set(implementedNames.map(name => name.toUpperCase()))
    : undefined;
  return PROPRIETARY_DATA_FUNCTIONS.filter(entry =>
    implemented ? !implemented.has(entry.name.toUpperCase()) : !isEngineFunction(entry.name));
}
