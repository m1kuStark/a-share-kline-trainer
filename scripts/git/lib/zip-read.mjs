// 极简 ZIP 读取：只为中心目录解析 + inflateRaw，不落盘、不依赖第三方包。
// 供 scripts/git/check-privacy.mjs 扫描证据压缩包内部内容。
import { inflateRawSync } from 'node:zlib'

const EOCD_SIG = 0x06054b50
const EOCD64_LOCATOR_SIG = 0x07064b50
const EOCD64_SIG = 0x06064b50
const CD_SIG = 0x02014b50
const LFH_SIG = 0x04034b50

function findEocd(buf) {
  const min = Math.max(0, buf.length - 66000)
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i
  }
  return -1
}

function readZip64(buf, eocd) {
  const loc = eocd - 20
  if (loc < 0 || buf.readUInt32LE(loc) !== EOCD64_LOCATOR_SIG) return null
  const z64 = Number(buf.readBigUInt64LE(loc + 8))
  if (!Number.isFinite(z64) || z64 < 0 || z64 + 56 > buf.length) return null
  if (buf.readUInt32LE(z64) !== EOCD64_SIG) return null
  return { total: Number(buf.readBigUInt64LE(z64 + 32)), cdOffset: Number(buf.readBigUInt64LE(z64 + 48)) }
}

function zip64Extra(extra) {
  const out = {}
  let p = 0
  while (p + 4 <= extra.length) {
    const id = extra.readUInt16LE(p)
    const size = extra.readUInt16LE(p + 2)
    const body = extra.subarray(p + 4, p + 4 + size)
    if (id === 0x0001) {
      let q = 0
      if (q + 8 <= body.length) { out.uncompSize = Number(body.readBigUInt64LE(q)); q += 8 }
      if (q + 8 <= body.length) { out.compSize = Number(body.readBigUInt64LE(q)); q += 8 }
      if (q + 8 <= body.length) { out.localHeaderOffset = Number(body.readBigUInt64LE(q)); q += 8 }
    }
    p += 4 + size
  }
  return out
}

/**
 * 读取 ZIP 的全部条目。
 * @returns {Array<{name:string,method:number,modTime:number,modDate:number,extAttr:number,compSize:number,uncompSize:number,data:Buffer|null,skipped:string|null}>}
 */
export function readZipEntries(buf, { maxEntries = 20000, maxEntryBytes = 32 * 1024 * 1024 } = {}) {
  const eocd = findEocd(buf)
  if (eocd === -1) throw new Error('ZIP 结束记录未找到')
  let total = buf.readUInt16LE(eocd + 10)
  let cdOffset = buf.readUInt32LE(eocd + 16)
  if (total === 0xffff || cdOffset === 0xffffffff) {
    const z = readZip64(buf, eocd)
    if (z) {
      total = z.total
      cdOffset = z.cdOffset
    }
  }
  const entries = []
  let p = cdOffset
  for (let i = 0; i < total && i < maxEntries; i += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CD_SIG) break
    const flags = buf.readUInt16LE(p + 8)
    const method = buf.readUInt16LE(p + 10)
    const modTime = buf.readUInt16LE(p + 12)
    const modDate = buf.readUInt16LE(p + 14)
    let compSize = buf.readUInt32LE(p + 20)
    let uncompSize = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const extAttr = buf.readUInt32LE(p + 38)
    let localOffset = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    const extra = buf.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen)
    if (uncompSize === 0xffffffff || compSize === 0xffffffff || localOffset === 0xffffffff) {
      const z = zip64Extra(extra)
      if (uncompSize === 0xffffffff && z.uncompSize !== undefined) uncompSize = z.uncompSize
      if (compSize === 0xffffffff && z.compSize !== undefined) compSize = z.compSize
      if (localOffset === 0xffffffff && z.localHeaderOffset !== undefined) localOffset = z.localHeaderOffset
    }
    p += 46 + nameLen + extraLen + commentLen

    const entry = { name, method, modTime, modDate, extAttr, compSize, uncompSize, data: null, skipped: null }
    if (flags & 0x1) {
      entry.skipped = '加密条目'
      entries.push(entry)
      continue
    }
    if (uncompSize > maxEntryBytes) {
      entry.skipped = '条目过大（' + uncompSize + ' 字节）'
      entries.push(entry)
      continue
    }
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LFH_SIG) {
      entry.skipped = '本地文件头损坏'
      entries.push(entry)
      continue
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26)
    const localExtraLen = buf.readUInt16LE(localOffset + 28)
    const start = localOffset + 30 + localNameLen + localExtraLen
    const comp = buf.subarray(start, start + compSize)
    try {
      if (method === 0) entry.data = Buffer.from(comp)
      else if (method === 8) entry.data = inflateRawSync(comp, { maxOutputLength: maxEntryBytes })
      else entry.skipped = '不支持的压缩方法 ' + method
    } catch (err) {
      entry.skipped = '解压失败：' + err.message
    }
    entries.push(entry)
  }
  return entries
}
