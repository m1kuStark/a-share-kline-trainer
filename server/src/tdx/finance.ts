import { join } from 'node:path'
import { parseBaseDbfTable, type DbfFieldDescriptor } from './names.js'

/**
 * 通达信 FINANCE(n) ← 本机 base.dbf（T0002/hq_cache/base.dbf）映射。
 *
 * 换算系数由实测比对得出（样本：003010，日线；base.dbf 更新日期 20261028）：
 * - 股本类（ZGB/LTAG/BG/HG）单位是万股，× 10000 得股；
 * - 金额类（ZZC/LDZC/GDZC/…）单位是千元，× 1000 得元；
 * - 每股类（TZMGJZ）本身就是元，× 1；
 * - 股东人数（CQTZ）本身就是户，× 1；市场类型（SC）是字符字段，× 1。
 *
 * base.dbf 的数值字段是定宽十进制文本（股本 2 位小数＝100 股，金额 1 位小数＝100 元），
 * 换算值与通达信显示值之间必然带量化残差；本表只收录换算系数已逐位核对过的编号，
 * 核对不上的编号一律不映射（financeValue 返回 undefined，由引擎按行提示）。
 *
 * base.dbf 字段是拼音缩写，语义与字段名并不同位，以下按实测对齐：
 * ZGB 总股本(万股)、LTAG 流通A股(万股)、BG B股(万股)、HG H股(万股)、CQTZ 股东人数(户)、
 * ZGG 每股收益(报告期累计)、ZZC 资产总额(千元)、LDZC 流动资产、GDZC 固定资产、WXZC 无形资产、
 * LDFZ 流动负债、CQFZ 长期负债、ZBGJJ 资本公积金、JZC 净资产、ZYSY 主营业务收入、
 * ZYLY 营业成本、QTLY 应收账款、YYLY 营业利润、TZSY 投资收益、BTSY 经营活动现金流量净额、
 * YYWSZ 现金流量净额、SNSYTZ 存货、LYZE 利润总额、SHLY 税后利润、JLY 净利润、
 * WFPLY 未分配利润、TZMGJZ 每股净资产(元)、ZBNB 财报月份(3/6/9/12)、SC 市场(0 深/1 沪/2 京)、
 * HY 行业本地序号、DY 地域本地序号、SSDATE 上市日期。
 *
 * 未映射的编号：3（品种类型由号段派生，引擎自行计算）、4（沪深京行业代码是行业 T 码，不是 base.dbf 字段）、
 * 14（通达信编号表无此含义）、16（少数股东权益在 base.dbf 里没有对应字段）、99、102。
 */

/** 万股 → 股。 */
const SHARE_SCALE = 10_000
/** 千元 → 元。 */
const MONEY_SCALE = 1_000

/** 证券的一行字段值（数值字段为 number，字符字段为 string，空值为 null）。 */
export type FinanceFieldValues = ReadonlyMap<string, string | number | null>

export interface FinanceSnapshot {
  /** base.dbf 全部字段描述（字段名、类型、长度、小数位），顺序与文件一致。 */
  fields: readonly DbfFieldDescriptor[]
  /** base.dbf 文件头声明的记录数。 */
  recordCount: number
  /** 证券代码 → 字段值。 */
  records: ReadonlyMap<string, FinanceFieldValues>
}

/** FINANCE(39)/FINANCE(40) 的市值口径需要一个价格基准：通达信按最新价（样本为最新收盘价）计。 */
export interface FinanceValueOptions {
  /** 最新价（元）。缺省时 FINANCE(39)/FINANCE(40) 返回 undefined。 */
  price?: number
}

type FinanceMapping =
  | { kind: 'field'; field: string; scale: number }
  | { kind: 'text'; field: string }
  | { kind: 'derived'; compute: (values: FinanceFieldValues, options: FinanceValueOptions) => number | undefined }

interface FinanceEntry {
  id: number
  label: string
  mapping: FinanceMapping
}

function numeric(values: FinanceFieldValues, field: string): number | undefined {
  const value = values.get(field)
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** 字符字段里的十进制整数（base.dbf 的 SC 市场字段是字符型）。 */
function textNumber(values: FinanceFieldValues, field: string): number | undefined {
  const value = values.get(field)
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return undefined
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : undefined
}

function divide(numerator: number, denominator: number): number | undefined {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return undefined
  return numerator / denominator
}

/** 每股指标的分母：总股本（股）。 */
function shareCount(values: FinanceFieldValues): number | undefined {
  const shares = numeric(values, 'ZGB')
  return shares === undefined ? undefined : shares * SHARE_SCALE
}

const FINANCE_ENTRIES: readonly FinanceEntry[] = [
  { id: 1, label: '总股本(股)', mapping: { kind: 'field', field: 'ZGB', scale: SHARE_SCALE } },
  { id: 2, label: '市场类型', mapping: { kind: 'text', field: 'SC' } },
  { id: 5, label: 'B股(股)', mapping: { kind: 'field', field: 'BG', scale: SHARE_SCALE } },
  { id: 6, label: 'H股(股)', mapping: { kind: 'field', field: 'HG', scale: SHARE_SCALE } },
  { id: 7, label: '流通股本(股)', mapping: { kind: 'field', field: 'LTAG', scale: SHARE_SCALE } },
  { id: 8, label: '股东人数(户)', mapping: { kind: 'field', field: 'CQTZ', scale: 1 } },
  {
    id: 9,
    label: '资产负债率(%)',
    mapping: {
      kind: 'derived',
      compute: (values) => {
        const total = numeric(values, 'ZZC')
        const equity = numeric(values, 'JZC')
        if (total === undefined || equity === undefined) return undefined
        const ratio = divide(total - equity, total)
        return ratio === undefined ? undefined : ratio * 100
      },
    },
  },
  { id: 10, label: '总资产(元)', mapping: { kind: 'field', field: 'ZZC', scale: MONEY_SCALE } },
  { id: 11, label: '流动资产(元)', mapping: { kind: 'field', field: 'LDZC', scale: MONEY_SCALE } },
  { id: 12, label: '固定资产(元)', mapping: { kind: 'field', field: 'GDZC', scale: MONEY_SCALE } },
  { id: 13, label: '无形资产(元)', mapping: { kind: 'field', field: 'WXZC', scale: MONEY_SCALE } },
  { id: 15, label: '流动负债(元)', mapping: { kind: 'field', field: 'LDFZ', scale: MONEY_SCALE } },
  {
    id: 17,
    label: '资本公积金(元)',
    mapping: { kind: 'field', field: 'ZBGJJ', scale: MONEY_SCALE },
  },
  {
    id: 18,
    label: '每股公积金(元)',
    mapping: {
      kind: 'derived',
      compute: (values) => {
        const reserve = numeric(values, 'ZBGJJ')
        const shares = shareCount(values)
        if (reserve === undefined || shares === undefined) return undefined
        return divide(reserve * MONEY_SCALE, shares)
      },
    },
  },
  { id: 19, label: '股东权益(元)', mapping: { kind: 'field', field: 'JZC', scale: MONEY_SCALE } },
  { id: 20, label: '营业收入(元)', mapping: { kind: 'field', field: 'ZYSY', scale: MONEY_SCALE } },
  { id: 21, label: '营业成本(元)', mapping: { kind: 'field', field: 'ZYLY', scale: MONEY_SCALE } },
  { id: 22, label: '应收账款(元)', mapping: { kind: 'field', field: 'QTLY', scale: MONEY_SCALE } },
  { id: 23, label: '营业利润(元)', mapping: { kind: 'field', field: 'YYLY', scale: MONEY_SCALE } },
  { id: 24, label: '投资收益(元)', mapping: { kind: 'field', field: 'TZSY', scale: MONEY_SCALE } },
  { id: 25, label: '经营现金流量(元)', mapping: { kind: 'field', field: 'BTSY', scale: MONEY_SCALE } },
  { id: 26, label: '总现金流量(元)', mapping: { kind: 'field', field: 'YYWSZ', scale: MONEY_SCALE } },
  { id: 27, label: '存货(元)', mapping: { kind: 'field', field: 'SNSYTZ', scale: MONEY_SCALE } },
  { id: 28, label: '利润总额(元)', mapping: { kind: 'field', field: 'LYZE', scale: MONEY_SCALE } },
  { id: 29, label: '税后利润(元)', mapping: { kind: 'field', field: 'SHLY', scale: MONEY_SCALE } },
  { id: 30, label: '净利润(元)', mapping: { kind: 'field', field: 'JLY', scale: MONEY_SCALE } },
  {
    id: 31,
    label: '未分配利润(元)',
    mapping: { kind: 'field', field: 'WFPLY', scale: MONEY_SCALE },
  },
  {
    id: 32,
    label: '每股未分配利润(元)',
    mapping: {
      kind: 'derived',
      compute: (values) => {
        const retained = numeric(values, 'WFPLY')
        const shares = shareCount(values)
        if (retained === undefined || shares === undefined) return undefined
        return divide(retained * MONEY_SCALE, shares)
      },
    },
  },
  {
    id: 33,
    label: '每股收益(全年折算,元)',
    mapping: {
      kind: 'derived',
      compute: (values) => {
        const profit = numeric(values, 'JLY')
        const shares = shareCount(values)
        const period = numeric(values, 'ZBNB')
        if (profit === undefined || shares === undefined || period === undefined || period <= 0) return undefined
        const perShare = divide(profit * MONEY_SCALE, shares)
        return perShare === undefined ? undefined : perShare * (12 / period)
      },
    },
  },
  { id: 34, label: '每股净资产(元)', mapping: { kind: 'field', field: 'TZMGJZ', scale: 1 } },
  {
    id: 39,
    label: '总市值(元)',
    mapping: {
      kind: 'derived',
      compute: (values, options) => {
        const shares = shareCount(values)
        const price = options.price
        if (shares === undefined || price === undefined || !Number.isFinite(price)) return undefined
        return shares * price
      },
    },
  },
  {
    id: 40,
    label: '流通市值(元)',
    mapping: {
      kind: 'derived',
      compute: (values, options) => {
        const float = numeric(values, 'LTAG')
        const price = options.price
        if (float === undefined || price === undefined || !Number.isFinite(price)) return undefined
        return float * SHARE_SCALE * price
      },
    },
  },
]

const FINANCE_BY_ID = new Map<number, FinanceEntry>(FINANCE_ENTRIES.map(entry => [entry.id, entry]))

/** 已实现（已按实测核对）的 FINANCE 编号。 */
export const FINANCE_MAPPED_IDS: readonly number[] = FINANCE_ENTRIES.map(entry => entry.id)

/** 编号对应的中文口径名；未实现的编号返回 undefined。 */
export function financeLabel(id: number): string | undefined {
  return FINANCE_BY_ID.get(id)?.label
}

/** 证券代码归一：接受 '003010' 或 'sz003010'，一律取 6 位数字代码。 */
function normalizeCode(code: string): string {
  return code.replace(/\D/g, '').slice(-6)
}

/** 读取本机 base.dbf 快照（只读）。 */
export async function loadFinanceSnapshot(tdxRoot: string): Promise<FinanceSnapshot> {
  const table = await parseBaseDbfTable(join(tdxRoot, 'T0002', 'hq_cache', 'base.dbf'))
  return { fields: table.fields, recordCount: table.recordCount, records: table.records }
}

/** 按证券代码取一行字段值；没有该证券时返回 undefined。 */
export function financeRecord(snapshot: FinanceSnapshot, code: string): FinanceFieldValues | undefined {
  return snapshot.records.get(normalizeCode(code))
}

/**
 * 取某个 FINANCE 编号的值。
 * 未实现的编号、快照里没有的证券、以及缺少必要字段的行，一律返回 undefined（不返回 0）。
 */
export function financeValue(
  snapshot: FinanceSnapshot,
  code: string,
  id: number,
  options: FinanceValueOptions = {},
): number | undefined {
  const entry = FINANCE_BY_ID.get(id)
  if (!entry) return undefined
  const values = financeRecord(snapshot, code)
  if (!values) return undefined
  if (entry.mapping.kind === 'field') {
    const raw = numeric(values, entry.mapping.field)
    return raw === undefined ? undefined : raw * entry.mapping.scale
  }
  if (entry.mapping.kind === 'text') return textNumber(values, entry.mapping.field)
  return entry.mapping.compute(values, options)
}