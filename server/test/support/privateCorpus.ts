import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 私有语料的本机配置（不入库）。
 *
 * 私有公式的名称、文件名、语料块指纹与本机目录都不进仓库；仓库只保留「按内容哈希定位」
 * 的机制与断言口径。本文件缺失时相关用例按既有约定醒目跳过，不静默通过。
 *
 * 路径优先级：环境变量 TRAINER_PRIVATE_CORPUS_CONFIG > server/test/private-corpus.local.json。
 * 该 JSON 已列入 .gitignore；需要跑语料回放的机器自行放置。
 */
export interface PrivateCorpusConfig {
  corpusDir: string
  tdxFormulaDir: string
  /** 私有语料块的 sha256（键为中性标签，如 B1/D2） */
  blockSha256: Record<string, string>
  /** 允许解析失败的语料块（编码伪影），值为文件名或 blockSha256 的键 */
  parseExempt: string[]
  /** 基线执行通过块，值为文件名或 blockSha256 的键 */
  baselineExecOk: string[]
  /** 跨周期支持后新增通过的块，值为文件名或 blockSha256 的键 */
  crossPeriodBlocks: string[]
  singleLineFiles: { main: string; sub: string; marketContext: string }
  weeklyFiles: { helper: string; picker: string; helperAuxName: string }
  /** 公式图形 e2e 见证用私有原件 */
  figuresWitness: { docSha256: string; subName: string }
  /** 含「严格版本/宽松版本」两节的完整公式文稿 */
  strictLooseDoc: string
  /** 私有公式参数区前奏（原文与取值属私有正文，不入库；缺省时相关断言显式失败） */
  paramPrelude?: string
  /** 公式工作台见证用私有原件 */
  studioWitness: Array<{ title: string; sha256: string; missing: string | null }>
  /** 导出对照见证用私有原件 */
  compareWitness: { exportSha256: string; codeSha256: string; columnSuffix: string }
}

const here = dirname(fileURLToPath(import.meta.url))
const DEFAULT_PATH = join(here, '..', 'private-corpus.local.json')

export function privateCorpusConfigPath(): string {
  return process.env.TRAINER_PRIVATE_CORPUS_CONFIG ?? DEFAULT_PATH
}

export function loadPrivateCorpus(): PrivateCorpusConfig | null {
  const path = privateCorpusConfigPath()
  if (!existsSync(path)) return null
  const raw = JSON.parse(readFileSync(path, 'utf8')) as PrivateCorpusConfig
  return {
    ...raw,
    corpusDir: process.env.TRAINER_FORMULA_CORPUS_DIR ?? raw.corpusDir,
    tdxFormulaDir: process.env.TRAINER_TDX_FORMULA_DIR ?? raw.tdxFormulaDir,
  }
}

/** 把「文件名或块键」解析成 readBlock 可用的引用。 */
export function resolveBlockRef(config: PrivateCorpusConfig, ref: string): string {
  return config.blockSha256[ref] ?? ref
}
