export type FxHostId = 'chart' | 'character'
export type FxScope = 'training-advance' | 'session-overlay'
export interface FxManifestEntry {
  readonly id: string
  readonly host: FxHostId
  readonly scope: FxScope
  readonly switchKey?: string
  readonly summary: string
}
export interface FxRegistry { get(id: string): FxManifestEntry | undefined; list(): readonly FxManifestEntry[] }

export function createFxRegistry(entries: readonly FxManifestEntry[]): FxRegistry {
  const byId = new Map<string, FxManifestEntry>()
  for (const entry of entries) {
    if (byId.has(entry.id)) throw new Error(`Duplicate effect id: ${entry.id}`)
    byId.set(entry.id, Object.freeze({ ...entry }))
  }
  const ordered = Object.freeze([...byId.values()])
  return { get: id => byId.get(id), list: () => ordered }
}
