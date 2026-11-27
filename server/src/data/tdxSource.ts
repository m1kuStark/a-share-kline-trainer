// TDX 本地数据源：包装 tdx/catalog、tdx/dayfile、tdx/adjustment-cache 的扫描能力。
// 只 import 这些正被并行开发/视为稳定 API 的模块，不修改它们。
// 稳定读取：单文件读取前后 size/mtime 必须一致、字节数必须是 32 的整数倍；
// 失败有限重试一次，仍不稳定则抛错（中文 message 指明文件），绝不返回部分结果。

import { access, readdir, readFile, stat } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { join } from 'node:path'
import { lastDayDateFromBuffer } from '../tdx/dayfile.js'
import { codeFromDayFile } from '../tdx/names.js'
import { isAShareCode, type TdxMarket } from '../tdx/stocks.js'
import { prefixSha256Hex, sha256Hex } from './history/fingerprint.js'
import { diffAgainstBaseline } from './source.js'
import type { DailySource, ScanBaseline, ScannedFileState, ScanOutcome } from './source.js'

const MARKETS: TdxMarket[] = ['sh', 'sz', 'bj']
const RECORD_SIZE = 32
const STABLE_READ_RETRIES = 1

export const TDX_SOURCE_NAME = '通达信本地数据'

/** 目录可传 getter：热切换保存后，后续状态查询/刷新必须读新根，而不是创建时的旧值。 */
export type TdxRootInput = string | null | (() => string | null)
const rootOf = (tdxRoot: TdxRootInput) => typeof tdxRoot === 'function' ? tdxRoot() : tdxRoot

export function createTdxSource(tdxRoot: TdxRootInput): DailySource {
  return {
    kind: 'tdx',
    name: TDX_SOURCE_NAME,
    available: () => isTdxAvailable(rootOf(tdxRoot)),
    probeReadability: () => probeTdxDayDirectories(rootOf(tdxRoot)),
    scan: previous => scanTdx(rootOf(tdxRoot), previous),
  }
}

/** 廉价检查：tdxRoot 可发现且 vipdoc 目录可访问 */
async function isTdxAvailable(tdxRoot: string | null): Promise<boolean> {
  if (!tdxRoot) return false
  try {
    await access(join(tdxRoot, 'vipdoc'))
    return true
  } catch {
    return false
  }
}

/**
 * 廉价结构探测（不读取文件内容，远轻于扫描）：已存在的市场目录必须带可读的 lday 子目录，
 * 容错口径与 scanTdx 一致——市场目录整体缺失＝该市场无数据（正常），lday 缺失/不可读＝失败。
 * 供状态查询在来源结构损坏时把 freshness 降级为"可读性未知"，避免沿用上次扫描宣称已最新。
 */
export async function probeTdxDayDirectories(tdxRoot: string | null): Promise<boolean> {
  if (!tdxRoot) return false
  for (const market of MARKETS) {
    const marketDir = join(tdxRoot, 'vipdoc', market)
    try {
      // readdir 同时验证「是目录」与「可读」：access(F_OK) 会被同名普通文件骗过（ENOTDIR），
      // 权限错误也不得被当作"该市场无数据"。容错口径与 scanTdx 一致。
      await readdir(marketDir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      return false
    }
    try {
      await readdir(join(marketDir, 'lday'))
    } catch {
      return false
    }
  }
  return true
}

async function scanTdx(tdxRoot: string | null, previous?: ScanBaseline): Promise<ScanOutcome> {
  if (!tdxRoot) throw new Error('未检测到通达信数据目录（tdxRoot 为空），请先确认通达信安装路径')
  const files: ScannedFileState[] = []
  for (const market of MARKETS) {
    const marketDir = join(tdxRoot, 'vipdoc', market)
    try {
      await readdir(marketDir)
    } catch (error) {
      // 市场目录整体不存在＝该市场没有数据，属正常；存在但不可读＝磁盘/权限故障，任务失败
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw new Error(`无法读取通达信市场目录 ${marketDir}：${describeFsError(error)}，请检查磁盘与权限后重试`)
    }
    const ldayDir = join(marketDir, 'lday')
    let dayFiles: string[]
    try {
      dayFiles = await readdir(ldayDir)
    } catch (error) {
      throw new Error(`无法读取通达信日线目录 ${ldayDir}：${describeFsError(error)}，请检查磁盘与权限后重试`)
    }
    for (const file of dayFiles.filter(item => item.toLowerCase().endsWith('.day'))) {
      const code = codeFromDayFile(file)
      if (!code || !isAShareCode(market, code)) continue
      const filePath = join(ldayDir, file)
      files.push(await readStableFileState(filePath, previous?.get(filePath)))
    }
  }
  files.sort((left, right) => left.path.localeCompare(right.path))
  const counts = diffAgainstBaseline(previous, files)
  const sourceMaxDate = files.reduce<string | null>((max, file) =>
    file.maxDate && (!max || file.maxDate > max) ? file.maxDate : max, null)
  return {
    kind: 'tdx',
    name: TDX_SOURCE_NAME,
    totalStocks: files.length,
    ...counts,
    sourceMaxDate,
    files,
  }
}

/**
 * 逐文件稳定读取（DATA-03 扩展）：
 * - 元数据复用的前提收紧为「上一版本已有内容指纹且 size+mtime 未变」——
 *   基线尚无指纹（保护库未建立或夹具来源）时全量读取以取得内容指纹（迁移时基线只贵一次）。
 * - 全量读取为单次快照：读前读后 size/mtime 双校验，字节同时用于取末条日期、
 *   计算整文件 SHA-256 与相对上一版本的前缀哈希（追加同时改写历史的判别证据）。
 * 失败有限重试一次，仍不稳定则抛错（中文 message 指明文件），绝不返回部分结果。
 */
async function readStableFileState(filePath: string, previous: ScannedFileState | undefined): Promise<ScannedFileState> {
  const info = await statFileOrThrow(filePath)
  if (previous && previous.sha256 && previous.size === info.size && previous.mtimeMs === info.mtimeMs) {
    return {
      path: filePath, size: info.size, mtimeMs: info.mtimeMs,
      maxDate: previous.maxDate, rows: previous.rows, sha256: previous.sha256,
    }
  }
  let lastError: Error | null = null
  for (let attempt = 0; attempt <= STABLE_READ_RETRIES; attempt += 1) {
    try {
      const before = await statFileOrThrow(filePath)
      if (before.size % RECORD_SIZE !== 0) {
        throw new Error(`文件大小 ${before.size} 字节不是 ${RECORD_SIZE} 的整数倍（记录可能只写入了一半）`)
      }
      const bytes = await readFile(filePath)
      const after = await statFileOrThrow(filePath)
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
        throw new Error('读取前后文件大小或修改时间发生变化（文件可能仍在写入）')
      }
      if (bytes.byteLength !== after.size) {
        throw new Error(`读取字节数 ${bytes.byteLength} 与文件大小 ${after.size} 不一致`)
      }
      const state: ScannedFileState = {
        path: filePath,
        size: after.size,
        mtimeMs: after.mtimeMs,
        maxDate: lastDayDateFromBuffer(bytes),
        rows: after.size / RECORD_SIZE,
        sha256: sha256Hex(bytes),
      }
      if (previous?.sha256) {
        // 相对上一版本的前缀哈希：纯追加（前缀逐字节一致）与追加同时改写的判别证据
        state.prefixRows = previous.rows
        state.prefixSha256 = prefixSha256Hex(bytes, previous.rows)
      }
      return state
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
    }
  }
  throw new Error(`读取日线文件失败：${filePath} —— ${lastError?.message ?? '未知原因'}。文件可能正被通达信写入或已损坏，请稍后重试`)
}

async function statFileOrThrow(filePath: string): Promise<Stats> {
  try {
    return await stat(filePath)
  } catch (error) {
    throw new Error(`无法读取日线文件信息：${filePath} —— ${describeFsError(error)}。文件可能在扫描过程中被移动或删除，请确认通达信数据目录完整后重试`)
  }
}

function describeFsError(error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code
  if (code) return `错误码 ${code}`
  return error instanceof Error ? error.message : String(error)
}
