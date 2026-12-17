import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { industryByCode, loadIndustryCatalog } from './industry.js'
import { parseBaseDbfTable } from './names.js'
import { isAShareCode, type TdxMarket } from './stocks.js'

/**
 * 板块归属（INBLOCK 口径）。
 *
 * 本机 T0002/hq_cache 的板块来源：
 * - infoharbor_block.dat：概念（GN_）/风格（FG_）/指数（ZS_）板块，块头给出顺序与成员数；
 * - spblock.dat：成分/交易类板块（融资融券、中证500、沪港通SH…），成员是 7 位「市场前缀 + 6 位代码」；
 * - tdxbk.cfg：把 .dat 块头里的短名还原成全名（短名常被截断，全名才是通达信的展示名）；
 * - tdxzs.cfg：地域板块目录（type=3 行，末列是地域序号）；
 * - 行业板块名沿用 [industry.ts](./industry.ts) 的目录（tdxhy.cfg + tdxzs3.cfg）；
 * - 交易板块（深证A股 等）是通达信客户端内置块，本机 hq_cache 没有成员表，
 *   按「市场 + 代码段」推导，只取能由本机数据唯一确定的几个。
 */

/** 板块大类：概念 / 风格 / 指数 / 交易 / 行业 / 地域 / 其他。 */
export type BlockCategory = 'concept' | 'style' | 'index' | 'trade' | 'industry' | 'region' | 'other'

export interface BlockDefinition {
  /** 展示名：tdxbk.cfg 能还原时为全名，否则是文件里的原始短名。 */
  name: string
  /** 文件里的原始短名。 */
  rawName: string
  category: BlockCategory
  /** 来源文件（相对 T0002/hq_cache）。 */
  source: string
}

export interface BlockSnapshot {
  /** 板块定义：先按 infoharbor_block.dat 的块头顺序，其后是 spblock.dat 里独有的板块。 */
  blocks: readonly BlockDefinition[]
  /** market+code → 板块名（顺序同 blocks）。 */
  membership: ReadonlyMap<string, readonly string[]>
  /** 行业板块名（6 位代码 → 行业名）。 */
  industryNames: ReadonlyMap<string, string>
  /** 地域板块名（6 位代码 → 地域名）。 */
  regionNames: ReadonlyMap<string, string>
  /** 降级说明（缺文件、目录不可用等）。 */
  warnings: readonly string[]
}

/** 通达信成员前缀：0＝深市、1＝沪市、2＝京市。 */
const MARKET_BY_PREFIX: Readonly<Record<string, TdxMarket>> = { '0': 'sz', '1': 'sh', '2': 'bj' }

interface RawBlock {
  rawName: string
  category: BlockCategory
  source: string
  /** 成员，规范化成 market+code。 */
  members: string[]
}

function decodeTdxText(bytes: Uint8Array): string {
  // 通达信本地文件是 GBK/GB18030 文本。
  return new TextDecoder('gb18030').decode(bytes)
}

async function readTextFile(path: string): Promise<string | null> {
  try {
    return decodeTdxText(await readFile(path))
  } catch {
    return null
  }
}

function categoryOfInfoharbor(kind: string): BlockCategory {
  if (kind === 'GN') return 'concept'
  if (kind === 'FG') return 'style'
  if (kind === 'ZS') return 'index'
  return 'other'
}

/**
 * infoharbor_block.dat：块头是 #GN_名称,成员数,指数代码,起始日,更新日,,
 * 成员行是逗号分隔的「市场前缀#6 位代码」（如 0#003010）。
 */
function parseInfoharborBlocks(text: string): RawBlock[] {
  const blocks: RawBlock[] = []
  let current: RawBlock | null = null
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue
    if (line.startsWith('#')) {
      const header = line.slice(1).split(',')[0] ?? ''
      const separator = header.indexOf('_')
      const kind = separator >= 0 ? header.slice(0, separator) : header
      const rawName = separator >= 0 ? header.slice(separator + 1) : header
      current = { rawName, category: categoryOfInfoharbor(kind), source: 'infoharbor_block.dat', members: [] }
      blocks.push(current)
      continue
    }
    if (!current) continue
    for (const token of line.split(',')) {
      const member = token.trim()
      if (member.length !== 8 || member[1] !== '#') continue
      const market = MARKET_BY_PREFIX[member[0] ?? '']
      const code = member.slice(2)
      if (!market || !/^\d{6}$/.test(code)) continue
      current.members.push(market + code)
    }
  }
  return blocks
}

/**
 * spblock.dat：块头是 #名称，成员行是 7 位「市场前缀 + 6 位代码」（如 0003010＝sz003010）。
 */
function parseSpblockBlocks(text: string): RawBlock[] {
  const blocks: RawBlock[] = []
  let current: RawBlock | null = null
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue
    if (line.startsWith('#')) {
      current = { rawName: line.slice(1), category: 'other', source: 'spblock.dat', members: [] }
      blocks.push(current)
      continue
    }
    if (!current) continue
    const member = line.trim()
    if (member.length !== 7) continue
    const market = MARKET_BY_PREFIX[member[0] ?? '']
    const code = member.slice(1)
    if (!market || !/^\d{6}$/.test(code)) continue
    current.members.push(market + code)
  }
  return blocks
}

/** tdxbk.cfg：类型|短名|全名|标记，把 .dat 块头里的短名还原成全名。 */
function parseBlockAliases(text: string): Map<string, string> {
  const aliases = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue
    const parts = line.split('|')
    const short = parts[1]?.trim() ?? ''
    const full = parts[2]?.trim() ?? ''
    if (short && full) aliases.set(short, full)
  }
  return aliases
}

/** tdxzs.cfg 的 type=3 行是地域板块目录，末列是地域序号（与 base.dbf 的 DY 对应）。 */
function parseRegionNames(text: string): Map<string, string> {
  const regions = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue
    const parts = line.split('|')
    if (parts[2]?.trim() !== '3') continue
    const name = parts[0]?.trim() ?? ''
    const index = parts[5]?.trim() ?? ''
    if (name && index) regions.set(index, name)
  }
  return regions
}

/**
 * 交易板块：客户端内置块，本机 hq_cache 没有成员表；
 * 这里只给出能由「市场 + 代码段」唯一确定、且不会与其他板块重名的几个。
 * 「全部A股」「沪深A股」「沪深300」「上证指数」「指数」等没有本机成员来源，一律不产出。
 */
function tradeBlockNames(market: TdxMarket, code: string): string[] {
  if (!isAShareCode(market, code)) return []
  if (market === 'sz') {
    const names = ['深证A股']
    if (/^(300|301)\d{3}$/.test(code)) names.push('创业板')
    return names
  }
  if (market === 'sh') {
    const names = ['上证A股']
    if (/^(688|689)\d{3}$/.test(code)) names.push('科创板')
    return names
  }
  return ['北交所']
}

async function loadIndustryBlockNames(tdxRoot: string, warnings: string[]): Promise<Map<string, string>> {
  const catalog = await loadIndustryCatalog({ industryMapPath: null, tdxRoot })
  if (!catalog.ok) {
    warnings.push('行业目录不可读：' + catalog.reason)
    return new Map()
  }
  const names = new Map<string, string>()
  for (const [code, entry] of industryByCode(catalog.catalog)) names.set(code, entry.name)
  return names
}

async function loadRegionBlockNames(
  cache: string,
  zoneText: string | null,
  warnings: string[],
): Promise<Map<string, string>> {
  if (!zoneText) return new Map()
  const regions = parseRegionNames(zoneText)
  if (!regions.size) return new Map()
  let table: Awaited<ReturnType<typeof parseBaseDbfTable>>
  try {
    table = await parseBaseDbfTable(join(cache, 'base.dbf'))
  } catch {
    warnings.push('未找到 T0002/hq_cache/base.dbf，地域板块不可用')
    return new Map()
  }
  const names = new Map<string, string>()
  for (const [code, values] of table.records) {
    const raw = values.get('DY')
    if (typeof raw !== 'string') continue
    const name = regions.get(raw.trim())
    if (name) names.set(code, name)
  }
  return names
}

/** 读取本机板块快照（只读）。 */
export async function loadBlockSnapshot(tdxRoot: string): Promise<BlockSnapshot> {
  const cache = join(tdxRoot, 'T0002', 'hq_cache')
  const warnings: string[] = []
  const [aliasText, infoharborText, spblockText, zoneText] = await Promise.all([
    readTextFile(join(cache, 'tdxbk.cfg')),
    readTextFile(join(cache, 'infoharbor_block.dat')),
    readTextFile(join(cache, 'spblock.dat')),
    readTextFile(join(cache, 'tdxzs.cfg')),
  ])
  if (!aliasText) warnings.push('未找到 T0002/hq_cache/tdxbk.cfg，板块短名无法还原为全名')
  if (!infoharborText) warnings.push('未找到 T0002/hq_cache/infoharbor_block.dat，概念/风格/指数板块不可用')
  if (!spblockText) warnings.push('未找到 T0002/hq_cache/spblock.dat，成分/交易板块不可用')
  if (!zoneText) warnings.push('未找到 T0002/hq_cache/tdxzs.cfg，地域板块不可用')

  const aliases = aliasText ? parseBlockAliases(aliasText) : new Map<string, string>()
  const definitions: BlockDefinition[] = []
  const indexByName = new Map<string, number>()
  const membersByIndex: string[][] = []

  const pushBlock = (block: RawBlock): void => {
    const name = aliases.get(block.rawName) ?? block.rawName
    const existing = indexByName.get(name)
    if (existing !== undefined) {
      membersByIndex[existing].push(...block.members)
      return
    }
    indexByName.set(name, definitions.length)
    definitions.push({ name, rawName: block.rawName, category: block.category, source: block.source })
    membersByIndex.push([...block.members])
  }

  for (const block of infoharborText ? parseInfoharborBlocks(infoharborText) : []) pushBlock(block)
  for (const block of spblockText ? parseSpblockBlocks(spblockText) : []) pushBlock(block)

  const membership = new Map<string, string[]>()
  definitions.forEach((definition, index) => {
    for (const key of membersByIndex[index]) {
      const names = membership.get(key) ?? []
      if (!names.includes(definition.name)) names.push(definition.name)
      membership.set(key, names)
    }
  })

  const industryNames = await loadIndustryBlockNames(tdxRoot, warnings)
  const regionNames = await loadRegionBlockNames(cache, zoneText, warnings)

  return { blocks: definitions, membership, industryNames, regionNames, warnings }
}

/**
 * 某个证券所属的全部板块名。
 * 顺序：infoharbor/spblock 的块头顺序 → 行业板块 → 地域板块 → 交易板块。
 */
export function blocksOf(snapshot: BlockSnapshot, market: TdxMarket, code: string): readonly string[] {
  const names: string[] = []
  const push = (name: string | undefined): void => {
    if (name && !names.includes(name)) names.push(name)
  }
  for (const name of snapshot.membership.get(market + code) ?? []) push(name)
  push(snapshot.industryNames.get(code))
  push(snapshot.regionNames.get(code))
  for (const name of tradeBlockNames(market, code)) push(name)
  return names
}

/**
 * 按大类取某个证券所属的板块名：概念（GNBLOCK）、风格（FGBLOCK）、地域（DYBLOCK）、行业（HYBLOCK）、交易。
 * 一只证券可能同时属于多个概念/风格板块；调用方若只取一个展示名，需要自己定取舍口径。
 */
export function blockNamesByCategory(
  snapshot: BlockSnapshot,
  market: TdxMarket,
  code: string,
  category: BlockCategory,
): readonly string[] {
  if (category === 'industry') {
    const name = snapshot.industryNames.get(code)
    return name ? [name] : []
  }
  if (category === 'region') {
    const name = snapshot.regionNames.get(code)
    return name ? [name] : []
  }
  if (category === 'trade') return tradeBlockNames(market, code)
  const categoryByName = new Map(snapshot.blocks.map(block => [block.name, block.category]))
  return (snapshot.membership.get(market + code) ?? []).filter(name => categoryByName.get(name) === category)
}