import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { FormulaEngine, type MarketData, type StockContext } from '../../../web/src/formula-engine/index'
import { loadPrivateCorpus, resolveBlockRef, privateCorpusConfigPath } from '../support/privateCorpus'

// M9-01 语料回放冒烟（FE-CORPUS-SMOKE）。
// 语料＝侦察冻结快照（23 块）＋两个实盘单行版（只读引用）。私有语料的名称、文件名与
// 指纹都不入库，统一由本机配置 server/test/private-corpus.local.json 提供（见
// server/test/support/privateCorpus.ts）；仓库只保留断言口径与「按内容哈希定位」的机制。
// 断言依据（侦察基线＝2026-10-26 在 vendored 未打补丁引擎上于本仓库复现）：
//   解析通过 18/23、执行通过 8/23；补丁后解析应 ≥22/23（唯一豁免＝一块编码伪影语料，
//   其源文件存在 GBK 乱码段，属语料文件损坏而非引擎缺陷）；8 个基线执行通过块零损失。

const config = loadPrivateCorpus()
const CORPUS_DIR = config?.corpusDir ?? ''
const TDX_FORMULA_DIR = config?.tdxFormulaDir ?? ''

/** 块引用＝公开语料的文件名，或私有语料块的 sha256 */
function readBlock(ref: string): string {
  if (!/^[a-f0-9]{64}$/.test(ref)) return readFileSync(join(CORPUS_DIR, ref), 'utf8')
  for (const name of readdirSync(CORPUS_DIR).filter(f => f.startsWith('corpus-') && f.endsWith('.txt'))) {
    const bytes = readFileSync(join(CORPUS_DIR, name))
    if (createHash('sha256').update(bytes).digest('hex') === ref) return bytes.toString('utf8')
  }
  throw new Error(`语料目录缺少哈希 ${ref} 对应的块`)
}

/** 重组块按哈希覆盖原始块文本 */
function blockSource(bytes: Buffer, composed: Map<string, string>): string {
  const sha = createHash('sha256').update(bytes).digest('hex')
  return composed.get(sha) ?? bytes.toString('utf8')
}

const hasCorpus = Boolean(config) && existsSync(CORPUS_DIR) && readdirSync(CORPUS_DIR).some(f => f.startsWith('corpus-'))
if (!hasCorpus) {
  // 环境守卫：语料或本机配置在 CI/他机不存在时醒目跳过（不静默）；缺失数在收尾报告披露
  console.warn(`[corpus-smoke] 私有语料配置或语料目录缺失，跳过回放：${privateCorpusConfigPath()} / ${CORPUS_DIR}（缺失块数 23＋单行版 2）`)
}

describe('M9-01 corpus smoke replay', () => {
  // root 合规修复（2026-10-26）：maybeIt 别名链不被 check-binding 索引（skipIf 双括号同族盲区），
  // 按既有解法改普通 it＋内联守卫；守卫语义不变（缺语料＝醒目 console.warn 后跳过断言体，不静默）
  function guardCorpus(): boolean {
    if (!hasCorpus) console.warn(`[corpus-smoke] 语料缺失，本用例跳过断言体：${CORPUS_DIR}`)
    return hasCorpus
  }

  const parseExempt = () => (config?.parseExempt ?? []).map(ref => resolveBlockRef(config!, ref))
  const baselineExecOk = () => (config?.baselineExecOk ?? []).map(ref => resolveBlockRef(config!, ref))
  const crossPeriodBlocks = () => (config?.crossPeriodBlocks ?? []).map(ref => resolveBlockRef(config!, ref))

  it('replays all corpus blocks with parse pass count at least 22 of 23', () => {
    if (!guardCorpus()) return
    const engine = new FormulaEngine()
    const files = readdirSync(CORPUS_DIR).filter(f => f.startsWith('corpus-') && f.endsWith('.txt')).sort()
    expect(files).toHaveLength(23)
    const parseFailed: string[] = []
    for (const f of files) {
      const source = readFileSync(join(CORPUS_DIR, f), 'utf8')
      try {
        engine.parse(source)
      } catch {
        parseFailed.push(f)
      }
    }
    const exempt = parseExempt()
    const unexpected = parseFailed.filter(f => !exempt.includes(f))
    // 解析通过 ≥22/23：唯一允许失败＝编码伪影块
    expect(unexpected, `非豁免解析失败块：${unexpected.join(', ')}`).toEqual([])
    expect(parseFailed.length, `豁免块集合应恰为编码伪影块，实际：${parseFailed.join(', ')}`).toBe(exempt.length)
  })

  it('keeps all eight baseline exec-passing blocks passing with zero loss', () => {
    if (!guardCorpus()) return
    const engine = new FormulaEngine()
    const bars = syntheticBars()
    for (const f of baselineExecOk()) {
      const source = readBlock(f)
      expect(() => engine.evaluate(source, bars), `基线执行块应保持通过：${f}`).not.toThrow()
    }
  })

  it('parses both production single-line formulas', () => {
    if (!guardCorpus()) return
    const engine = new FormulaEngine()
    const files = [
      join(TDX_FORMULA_DIR, config!.singleLineFiles.main),
      join(TDX_FORMULA_DIR, config!.singleLineFiles.sub),
    ]
    for (const file of files) {
      if (!existsSync(file)) {
        console.warn(`[corpus-smoke] 单行版语料缺失，跳过该文件：${file}`)
        continue
      }
      const source = readFileSync(file, 'utf8')
      expect(() => engine.parse(source), `实盘单行版应解析通过：${file}`).not.toThrow()
    }
  })

  // ---------- M9-02（XPER-CORPUS-LIFT）：跨周期支持后的执行提升 ----------
  // 口径披露：三块私有语料为抽取剥离块——除裸 MACD 引用外还依赖 N/M（通达信参数区，
  // 抽取时被剥）与紧邻块 1 的 RED_MAX_144/GRE_MIN_144。此处按「主体块＋前奏」重组重放：
  // 参数前奏 N:=144;M:=144;BIG_RATIO:=0.75;MID_RATIO:=0.3（取自同源文稿的参数区取值与
  // 144 周期主题，N/M 为参数区默认的等价值——proposed_default 待拍板）；块 2/3 另前置块 1
  // 原文（同公式紧邻块，非跨公式）。裸重放口径（无前奏）＝11/23（新增两块），见
  // docs/verification/2026-10/M9-02。不计入执行提升的块：M9-03 板块函数域两块与一块跨块
  // 用户变量定义块（语料抽取伪影，豁免）；语料伪影另含三块 parse 编码伪影。

  const PARAM_PRELUDE = 'N:=144;M:=144;BIG_RATIO:=0.75;MID_RATIO:=0.3;'

  function composedPreludeSources(): Array<{ sha256: string; source: string }> {
    const block1 = readBlock(config!.blockSha256.D1)
    const block2 = readBlock(config!.blockSha256.D2)
    const block3 = readBlock(config!.blockSha256.D3)
    return [
      { sha256: config!.blockSha256.D1, source: PARAM_PRELUDE + block1 },
      { sha256: config!.blockSha256.D2, source: PARAM_PRELUDE + block1 + block2 },
      { sha256: config!.blockSha256.D3, source: PARAM_PRELUDE + block1 + block3 },
    ]
  }

  it('lifts corpus exec passing to at least 13 of 23 with cross period support', () => {
    if (!guardCorpus()) return
    const engine = new FormulaEngine()
    const bars = syntheticBars()
    const files = readdirSync(CORPUS_DIR).filter(f => f.startsWith('corpus-') && f.endsWith('.txt')).sort()
    expect(files).toHaveLength(23)
    const composed = new Map(composedPreludeSources().map(x => [x.sha256, x.source]))
    const failed: string[] = []
    let execOk = 0
    for (const f of files) {
      const source = blockSource(readFileSync(join(CORPUS_DIR, f)), composed)
      try {
        engine.evaluate(source, bars)
        execOk++
      } catch (e) {
        failed.push(`${f} :: ${String((e as Error).message).slice(0, 70)}`)
      }
    }
    // 矩阵口径 XPER-CORPUS-LIFT：≥13/23（基线 9 零损失＋两块裸重放新通过＋三块重组通过）
    expect(execOk, `执行失败明细：\n${failed.join('\n')}`).toBeGreaterThanOrEqual(13)
    // 基线零损失：M9-01 断言的 8 块＋M9-01 实际提升的第 9 块
    for (const f of [...baselineExecOk(), config!.blockSha256.B1]) {
      expect(() => engine.evaluate(readBlock(f), bars), `基线零损失：${f}`).not.toThrow()
    }
    // 跨周期新通过块（裸重放，无前奏）
    for (const ref of crossPeriodBlocks()) {
      expect(() => engine.evaluate(readBlock(ref), bars), `跨周期新通过块：${ref}`).not.toThrow()
    }
  })

  // ---------- M9-03（MC-CORPUS-LIFT）：市场上下文函数后的执行提升 ----------
  // 口径披露：合成 StockContext 注入（600519/贵州茅台/酿酒行业＋按同款生成器另造的
  // 行业指数日线），板块名字符串族与行业指数序列族两块由缺功能失败转为通过 → 执行 14→16/23。
  // 一块跨块用户变量定义块经 M9-03 核实属语料抽取伪影，豁免，不计入 M9-03 失败。
  // 另一块（板块内判断＋指数引用）不在 M9-03 冻结函数清单，维持失败。
  // 额外实盘重放（不计入 /23 分母）：单行版市场上下文语料（FINANCE(3)＋NOT NAMELIKE）。

  function syntheticIndexBars(n = 400): MarketData[] {
    const bars: MarketData[] = []
    let price = 3000
    let seed = 20261027
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
    let day = new Date('2025-01-06').getTime()
    for (let i = 0; i < n; i++) {
      const drift = (rnd() - 0.5) * 20
      const open = price
      const close = Math.max(1000, open + drift)
      const high = Math.max(open, close) + rnd() * 10
      const low = Math.min(open, close) - rnd() * 10
      day += 86400000
      const dow = new Date(day).getDay()
      if (dow === 0) day += 86400000
      if (dow === 6) day += 2 * 86400000
      bars.push({ open, close, high, low, volume: 1e8 + rnd() * 5e8, amount: 1e10, timestamp: day })
      price = close
    }
    return bars
  }

  function syntheticStockContext(): StockContext {
    return {
      code: '600519',
      name: '贵州茅台',
      industry: { name: '酿酒', blockCode: 'T0305', indexCode: 'sh880380' },
      industryIndexBars: syntheticIndexBars(),
      regionName: '浙江',
      conceptName: '白酒',
      styleName: '百元股',
    }
  }

  it('lifts corpus exec passing to at least 16 of 23 with market context injected', () => {
    if (!guardCorpus()) return
    const engine = new FormulaEngine()
    const bars = syntheticBars()
    const stockContext = syntheticStockContext()
    const files = readdirSync(CORPUS_DIR).filter(f => f.startsWith('corpus-') && f.endsWith('.txt')).sort()
    expect(files).toHaveLength(23)
    const composed = new Map(composedPreludeSources().map(x => [x.sha256, x.source]))
    const failed: string[] = []
    let execOk = 0
    for (const f of files) {
      const source = blockSource(readFileSync(join(CORPUS_DIR, f)), composed)
      try {
        engine.evaluate(source, bars, { stockContext })
        execOk++
      } catch (e) {
        failed.push(`${f} :: ${String((e as Error).message).slice(0, 70)}`)
      }
    }
    // 矩阵口径 MC-CORPUS-LIFT：≥16/23（M9-02 组装 14 零损失＋两块上下文函数新通过）
    expect(execOk, `执行失败明细：\n${failed.join('\n')}`).toBeGreaterThanOrEqual(16)
    // 基线零损失：M9-02 组装口径的 14 块（9 基线＋两块裸重放＋三块重组）
    for (const f of [...baselineExecOk(), config!.blockSha256.B1, ...crossPeriodBlocks()]) {
      expect(() => engine.evaluate(readBlock(f), bars, { stockContext }), `基线零损失：${f}`).not.toThrow()
    }
    // M9-03 新通过块：板块名字符串族与行业指数序列族
    expect(() => engine.evaluate(readBlock(config!.blockSha256.B3), bars, { stockContext }), '板块名字符串族块应通过（HYBLOCK/DYBLOCK/GNBLOCK/FGBLOCK）').not.toThrow()
    expect(() => engine.evaluate(readBlock(config!.blockSha256.B7), bars, { stockContext }), '行业指数序列族块应通过（HY_INDEXC/O/L/H）').not.toThrow()
  })

  it('replays market-context single line formula passing mainboard gate', () => {
    if (!guardCorpus()) return
    const file = join(TDX_FORMULA_DIR, config!.singleLineFiles.marketContext)
    if (!existsSync(file)) {
      console.warn(`[corpus-smoke] 市场上下文单行版缺失，跳过该文件：${file}`)
      return
    }
    const engine = new FormulaEngine()
    const bars = syntheticBars()
    const source = readFileSync(file, 'utf8')
    const result = engine.evaluate(source, bars, { stockContext: syntheticStockContext() })
    // 600519 主板非 ST：板块闸门 BD 恒 1（FINANCE(3)=1 AND NOT NAMELIKE ST AND NOT NAMELIKE *ST）
    expect(result.variables['BD']).toEqual(Array(bars.length).fill(1))
  })

  it('replays strict and loose full formula document with cross period references', () => {
    if (!guardCorpus()) return
    const md = readFileSync(join(TDX_FORMULA_DIR, config!.strictLooseDoc), 'utf8')
    const strictStart = md.indexOf('严格版本：')
    const looseStart = md.indexOf('宽松版本：')
    expect(strictStart).toBeGreaterThan(-1)
    expect(looseStart).toBeGreaterThan(strictStart)
    // 剥节标题行（语料抽取同款：注释由 lexer 自行跳过，CODELIKE 行本就是 // 注释）
    const stripSectionHeader = (s: string) =>
      s.split('\n').filter(l => !/^\s*(严格版本|宽松版本)：/.test(l)).join('\n')
    const strict = stripSectionHeader(md.slice(strictStart, looseStart))
    const loose = stripSectionHeader(md.slice(looseStart))
    const engine = new FormulaEngine()
    const bars = syntheticBars()
    expect(() => engine.evaluate(strict, bars), '严格版应执行通过（WEEKDAY/SUMBARS 严格口径）').not.toThrow()
    expect(() => engine.evaluate(loose, bars), '宽松版应执行通过（REF 近似口径）').not.toThrow()
  })
})

/** 侦察 harness 同款合成行情（400 根确定性日线），保证与基线快照同输入 */
function syntheticBars(n = 400): MarketData[] {
  const bars: MarketData[] = []
  let price = 20
  let seed = 20261026
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  let day = new Date('2025-01-06').getTime()
  for (let i = 0; i < n; i++) {
    const drift = (rnd() - 0.48) * 0.6
    const open = price
    const close = Math.max(1, open + drift)
    const high = Math.max(open, close) + rnd() * 0.3
    const low = Math.min(open, close) - rnd() * 0.3
    day += 86400000
    const dow = new Date(day).getDay()
    if (dow === 0) day += 86400000
    if (dow === 6) day += 2 * 86400000
    bars.push({ open, close, high, low, volume: 1e6 + rnd() * 5e6, amount: 0, timestamp: day })
    price = close
  }
  return bars
}
