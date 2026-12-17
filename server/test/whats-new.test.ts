import { readdir, readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import ts from 'typescript'

// Execute the shipped zero-dependency module, following updater-ui.test.ts.
async function loadWhatsNew() {
  const source = await readFile(new URL('../../web/src/whatsNew.ts', import.meta.url), 'utf8')
  const js = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS })
  const exports: Record<string, any> = {}
  new Function('exports', 'require', js)(exports, (name: string) => { throw new Error(`Unexpected dependency: ${name}`) })
  return exports
}

const entry = (version: string, items = [{ type: 'new', text: '新增示例功能。' }]) => ({ version, date: '2026-12-05', items })
const versions = (entries: Array<{ version: string }>) => entries.map(item => item.version)
const entries = [entry('1.4.0'), entry('1.3.8'), entry('1.5.0'), entry('1.4.0-preview.10'), entry('1.3.9', []), entry('1.4.0-preview.2')]

describe('V14-WHATSNEW-01 pure release history', () => {
  it('parses stable and preview versions and orders numeric components', async () => {
    const m = await loadWhatsNew()
    expect(m.parseVersion('1.4.0')).not.toBeNull()
    expect(m.parseVersion('1.4.0-preview.2')).not.toBeNull()
    for (const value of ['', 'v1.4.0', '1.4', '1.4.0-beta.1', '1.4.0-preview.x', '1.4.0-preview.-1', '1.4.0\n', null]) {
      expect(m.parseVersion(value), String(value)).toBeNull()
    }
    expect(m.compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0)
    expect(m.compareVersions('1.4.0-preview.10', '1.4.0-preview.2')).toBeGreaterThan(0)
    expect(m.compareVersions('1.4.0', '1.4.0-preview.10')).toBeGreaterThan(0)
    expect(m.compareVersions('2.0.0', '1.99.99')).toBeGreaterThan(0)
    expect(m.compareVersions('1.4.0', '1.4.0')).toBe(0)
    const original = [...entries]
    expect(versions(m.sortEntriesDesc(entries))).toEqual(['1.5.0', '1.4.0', '1.4.0-preview.10', '1.4.0-preview.2', '1.3.9', '1.3.8'])
    expect(entries).toEqual(original)
  })

  it('bounds history and pending versions, preserving previews and excluding empty automatic entries', async () => {
    const m = await loadWhatsNew()
    expect(versions(m.entriesUpTo(entries, '1.4.0'))).toEqual(['1.4.0', '1.4.0-preview.10', '1.4.0-preview.2', '1.3.9', '1.3.8'])
    expect(versions(m.pendingEntries(entries, null, '1.4.0-preview.2'))).toEqual(['1.4.0-preview.2', '1.3.9', '1.3.8'])
    expect(versions(m.pendingEntries(entries, '1.3.8', '1.4.0'))).toEqual(['1.4.0', '1.4.0-preview.10', '1.4.0-preview.2', '1.3.9'])
    expect(versions(m.visiblePending(entries, '1.3.8', '1.3.9'))).toEqual([])
    expect(versions(m.visiblePending(entries, '1.3.9', '1.4.0'))).toEqual(['1.4.0', '1.4.0-preview.10', '1.4.0-preview.2'])
    expect(m.pendingEntries(entries, '1.4.0', '1.4.0')).toEqual([])
    expect(m.pendingEntries(entries, '1.5.0', '1.4.0')).toEqual([])
    expect(m.pendingEntries(entries, null, 'invalid')).toEqual([])
    expect(m.entriesUpTo(entries, 'invalid')).toEqual([])
    expect(m.pendingEntries(entries, 'broken', '1.4.0')).toEqual(m.entriesUpTo(entries, '1.4.0'))
  })

  it('requires packaged desktop, resolved non-running training, and visible pending changes', async () => {
    const { shouldAutoShowWhatsNew } = await loadWhatsNew()
    const options = { entries, lastSeen: '1.3.9', current: '1.4.0', trainingInProgress: false, desktopChannel: true }
    expect(shouldAutoShowWhatsNew(options)).toBe(true)
    expect(shouldAutoShowWhatsNew({ ...options, trainingInProgress: true })).toBe(false)
    expect(shouldAutoShowWhatsNew({ ...options, desktopChannel: false })).toBe(false)
    expect(shouldAutoShowWhatsNew({ ...options, desktopChannel: undefined })).toBe(false)
    expect(shouldAutoShowWhatsNew({ ...options, lastSeen: '1.4.0' })).toBe(false)
    expect(shouldAutoShowWhatsNew({ ...options, entries: [entry('1.4.0', [])] })).toBe(false)
    expect(shouldAutoShowWhatsNew({ ...options, current: null })).toBe(false)
  })

  it('persists valid seen versions and tolerates unavailable, corrupted, or throwing storage', async () => {
    const m = await loadWhatsNew()
    expect(m.WHATS_NEW_SEEN_KEY).toBe('trainer.whatsNew.seenVersion')
    const values = new Map<string, string>()
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
    expect(m.readSeenVersion(storage)).toBeNull()
    m.writeSeenVersion(storage, '1.4.0-preview.1')
    expect(values.get(m.WHATS_NEW_SEEN_KEY)).toBe('1.4.0-preview.1')
    expect(m.readSeenVersion(storage)).toBe('1.4.0-preview.1')
    m.writeSeenVersion(storage, null)
    m.writeSeenVersion(storage, 'invalid')
    expect(m.readSeenVersion(storage)).toBe('1.4.0-preview.1')
    values.set(m.WHATS_NEW_SEEN_KEY, 'broken')
    expect(m.readSeenVersion(storage)).toBeNull()
    const broken = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('quota') } }
    expect(m.readSeenVersion(broken)).toBeNull()
    expect(() => m.writeSeenVersion(broken, '1.4.0')).not.toThrow()
    expect(m.readSeenVersion(undefined)).toBeNull()
    expect(() => m.writeSeenVersion(undefined, '1.4.0')).not.toThrow()
  })

  it('validates entry shape, limits, types, sentences, addresses, and paths', async () => {
    const m = await loadWhatsNew()
    expect(m.MAX_ITEMS_PER_VERSION).toBe(4)
    expect(m.WHATS_NEW_TYPE_LABELS).toEqual({ new: '新增', fix: '修复', improve: '改进' })
    expect(m.validateEntry(entry('1.4.0'))).toEqual([])
    expect(m.validateEntry(entry('1.4.0', []))).toEqual([])
    const bad = [null, {}, { ...entry('bad') }, { ...entry('1.4.0'), items: null }, entry('1.4.0', Array(5).fill({ type: 'new', text: '条目。' })), entry('1.4.0', [{ type: 'other', text: '条目' }])]
    for (const value of bad) expect(m.validateEntry(value).length).toBeGreaterThan(0)
    for (const text of ['', '  ', '第一行\n第二行', '第一行\r第二行', '第一句。第二句。', 'First. Second.', '一句！再一句', '一句。又一句', ...['http', 'https'].map(protocol => `${protocol}://example.invalid`), 'C:\\private\\file', 'D:/private/file', '\\\\server\\private']) {
      expect(m.validateEntry(entry('1.4.0', [{ type: 'fix', text }])).length, text).toBeGreaterThan(0)
    }
  })
})

describe('bundled summaries and App integration contracts', () => {
  it('ships independently validated version JSON and static index imports', async () => {
    const m = await loadWhatsNew()
    const dir = new URL('../../web/src/whats-new/', import.meta.url)
    const names = (await readdir(dir)).filter(name => name.endsWith('.json'))
    expect(names).toContain('1.4.0.json')
    expect(names).toContain('1.3.9.json')
    for (const name of names) {
      const content = JSON.parse(await readFile(new URL(name, dir), 'utf8'))
      expect(m.validateEntry(content), name).toEqual([])
      expect(name).toBe(`${content.version}.json`)
      for (const item of content.items) {
        expect(item.text).not.toMatch(/https?:\/\/|[A-Za-z]:[\\/]|[\r\n]|\\\\/i)
      }
    }
    const source = await readFile(new URL('index.ts', dir), 'utf8')
    expect(source).toContain("'./1.4.0.json'")
    expect(source).toContain("'./1.3.9.json'")
    expect(source).toContain('WHATS_NEW_ENTRIES')
    expect(source).not.toContain('import.meta.glob')
  })

  it('gates automatic presentation on training and desktop and delegates manual entries to App', async () => {
    const app = await readFile(new URL('../../web/src/App.vue', import.meta.url), 'utf8')
    expect(app).toMatch(/shouldAutoShowWhatsNew\(\{[\s\S]*?trainingInProgress:\s*trainingInProgress\.value,[\s\S]*?desktopChannel:\s*detectUpdateChannel\(desktopUpdatesHolder\.desktopUpdates\) === 'desktop'/)
    expect(app).toMatch(/whatsNewEntries\.value = visiblePending\(/)
    expect(app).toContain(':training-in-progress="trainingInProgress"')
    expect(app).toContain('@open-whats-new="openWhatsNewHistory"')
    expect(app).toContain('@open-usage-help="openUsageHelp"')
    expect(app).toContain('whatsNewTrainingReady.value = true')
    expect(app).toContain('if (!whatsNewTrainingReady.value) return')
    expect(app).toContain('<WhatsNewDialog')
    expect(app).toContain('<UsageHelpDialog')
    expect(app).toContain('v-if="currentVersion" class="product-version"')
    const settings = await readFile(new URL('../../web/src/components/TrainingSettings.vue', import.meta.url), 'utf8')
    expect(settings).toContain('trainingInProgress?: boolean')
    expect(settings).toMatch(/:disabled="trainingInProgress"[^>]*@click="emit\('open-whats-new'\)"/)
    expect(settings).toMatch(/:disabled="trainingInProgress"[^>]*@click="emit\('open-usage-help'\)"/)
    expect(settings).toContain('训练进行中不能查看更新日志、使用说明与新手引导')
  })
})
