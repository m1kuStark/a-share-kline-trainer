import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DRAW_TOOLBAR_MODE,
  DRAW_TOOLBAR_MODE_STORAGE_KEY,
  loadDrawToolbarMode,
  reconcileDrawToolbarMode,
  saveDrawToolbarMode,
} from '../../web/src/drawToolbarMode'

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => (data.has(key) ? (data.get(key) as string) : null),
    setItem: (key: string, value: string) => { data.set(key, value) },
  }
}

describe('划线工具栏形态：默认竖长条，展开按钮打开矩形面板', () => {
  it('defaults to the vertical strip when nothing is stored', () => {
    expect(DEFAULT_DRAW_TOOLBAR_MODE).toBe('strip')
    expect(loadDrawToolbarMode(memoryStorage())).toBe('strip')
  })

  it('restores the expanded panel only from a stored panel value', () => {
    expect(loadDrawToolbarMode(memoryStorage({ [DRAW_TOOLBAR_MODE_STORAGE_KEY]: '"panel"' }))).toBe('panel')
    expect(loadDrawToolbarMode(memoryStorage({ [DRAW_TOOLBAR_MODE_STORAGE_KEY]: '"strip"' }))).toBe('strip')
  })

  it('falls back to the strip for unknown, malformed or non-string values', () => {
    for (const raw of ['"grid"', 'null', '3', 'not json', '{}']) {
      expect(loadDrawToolbarMode(memoryStorage({ [DRAW_TOOLBAR_MODE_STORAGE_KEY]: raw }))).toBe('strip')
    }
  })

  it('persists the chosen mode and round-trips it', () => {
    const storage = memoryStorage()
    expect(saveDrawToolbarMode(storage, 'panel')).toBe(true)
    expect(loadDrawToolbarMode(storage)).toBe('panel')
    expect(saveDrawToolbarMode(storage, 'strip')).toBe(true)
    expect(loadDrawToolbarMode(storage)).toBe('strip')
  })

  it('reports failure without throwing when storage is unavailable', () => {
    const broken = {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
    }
    expect(saveDrawToolbarMode(broken, 'panel')).toBe(false)
    expect(loadDrawToolbarMode(broken)).toBe('strip')
  })

  it('reconciles only the two known modes', () => {
    expect(reconcileDrawToolbarMode('panel')).toBe('panel')
    expect(reconcileDrawToolbarMode('strip')).toBe('strip')
    expect(reconcileDrawToolbarMode('grid')).toBe('strip')
    expect(reconcileDrawToolbarMode(undefined)).toBe('strip')
  })
})
