/** Structured changelog entries shared by desktop update notices and About history. */
export type WhatsNewItemType = 'new' | 'fix' | 'improve'

export interface WhatsNewItem {
  type: WhatsNewItemType
  text: string
}

export interface WhatsNewEntry {
  version: string
  date: string
  items: WhatsNewItem[]
}

export const MAX_ITEMS_PER_VERSION = 4
export const WHATS_NEW_SEEN_KEY = 'trainer.whatsNew.seenVersion'
export const WHATS_NEW_TYPE_LABELS: Record<WhatsNewItemType, string> = {
  new: '新增',
  fix: '修复',
  improve: '改进',
}

export interface ParsedVersion {
  major: number
  minor: number
  patch: number
  preview: number | null
}

export function parseVersion(version: unknown): ParsedVersion | null {
  if (typeof version !== 'string') return null
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-preview\.(0|[1-9]\d*))?$/.exec(version)
  if (!match || match[0] !== version) return null
  const [major, minor, patch, preview] = match.slice(1).map(value => value === undefined ? null : Number(value))
  if ([major, minor, patch, preview].some(value => value !== null && !Number.isSafeInteger(value))) return null
  return { major: major as number, minor: minor as number, patch: patch as number, preview }
}

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) return 0
  for (const part of ['major', 'minor', 'patch'] as const) {
    if (left[part] !== right[part]) return left[part] < right[part] ? -1 : 1
  }
  if (left.preview === right.preview) return 0
  if (left.preview === null) return 1
  if (right.preview === null) return -1
  return left.preview < right.preview ? -1 : 1
}

export function sortEntriesDesc(entries: readonly WhatsNewEntry[]): WhatsNewEntry[] {
  return [...entries].sort((a, b) => compareVersions(b.version, a.version))
}

export function entriesUpTo(entries: readonly WhatsNewEntry[], version: string): WhatsNewEntry[] {
  if (!parseVersion(version)) return []
  return sortEntriesDesc(entries.filter(entry => parseVersion(entry.version) && compareVersions(entry.version, version) <= 0))
}

export function pendingEntries(entries: readonly WhatsNewEntry[], lastSeen: string | null, current: string): WhatsNewEntry[] {
  if (!parseVersion(current)) return []
  const history = entriesUpTo(entries, current)
  if (!lastSeen || !parseVersion(lastSeen)) return history
  return history.filter(entry => compareVersions(entry.version, lastSeen) > 0)
}

export function visiblePending(entries: readonly WhatsNewEntry[], lastSeen: string | null, current: string): WhatsNewEntry[] {
  return pendingEntries(entries, lastSeen, current).filter(entry => entry.items.length > 0)
}

export function shouldAutoShowWhatsNew(options: {
  entries: readonly WhatsNewEntry[]
  lastSeen: string | null
  current: string | null | undefined
  trainingInProgress: boolean
  desktopChannel: boolean
}): boolean {
  return options.desktopChannel === true
    && options.trainingInProgress === false
    && typeof options.current === 'string'
    && visiblePending(options.entries, options.lastSeen, options.current).length > 0
}

export interface SeenVersionStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): unknown
}

export function readSeenVersion(storage: SeenVersionStorage | null | undefined): string | null {
  try {
    const version = storage?.getItem(WHATS_NEW_SEEN_KEY)
    return typeof version === 'string' && parseVersion(version) ? version : null
  } catch {
    return null
  }
}

export function writeSeenVersion(storage: SeenVersionStorage | null | undefined, version: string | null): void {
  try {
    if (version && parseVersion(version)) storage?.setItem(WHATS_NEW_SEEN_KEY, version)
  } catch {
    // Private browsing, disabled storage, and quota errors must not block dismissal.
  }
}

const SENTENCE_ENDINGS = /[.!?。！？]+/g
const ADDRESS = /https?:\/\//i
const DRIVE_PATH = /[A-Za-z]:[\\/]|\\\\/i

export function validateEntry(entry: unknown): string[] {
  const violations: string[] = []
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return ['版本条目必须是对象']
  const value = entry as Partial<WhatsNewEntry>
  if (!parseVersion(value.version)) violations.push('版本号非法')
  if (typeof value.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.date) || Number.isNaN(Date.parse(`${value.date}T00:00:00Z`))) {
    violations.push('日期必须为有效的 YYYY-MM-DD')
  }
  if (!Array.isArray(value.items)) return [...violations, 'items 必须是数组']
  if (value.items.length > MAX_ITEMS_PER_VERSION) violations.push(`条目不能超过 ${MAX_ITEMS_PER_VERSION} 个`)
  for (const [index, item] of value.items.entries()) {
    if (!item || typeof item !== 'object' || !['new', 'fix', 'improve'].includes(item.type)) {
      violations.push(`第 ${index + 1} 条 type 不合法`)
    }
    if (!item || typeof item !== 'object' || typeof item.text !== 'string' || item.text.trim().length === 0) {
      violations.push(`第 ${index + 1} 条 text 不能为空`)
      continue
    }
    if (/[\r\n]/.test(item.text)) violations.push(`第 ${index + 1} 条 text 不能换行`)
    const endings = item.text.match(SENTENCE_ENDINGS) ?? []
    if (endings.length > 1 || /[.!?。！？](?=\s*\S)/.test(item.text.trim())) violations.push(`第 ${index + 1} 条不能超过一句话`)
    if (ADDRESS.test(item.text)) violations.push(`第 ${index + 1} 条不能含网址`)
    if (DRIVE_PATH.test(item.text)) violations.push(`第 ${index + 1} 条不能含盘符或 UNC 路径`)
  }
  return violations
}
