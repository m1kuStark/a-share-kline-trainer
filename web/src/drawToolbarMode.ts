/**
 * 划线工具栏形态：默认竖长条（只列常用工具、可拖动），展开按钮打开矩形完整面板。
 * 纯模块：只管「当前形态」的判定与持久化，不含 DOM 行为。
 */
export const DRAW_TOOLBAR_MODE_STORAGE_KEY = 'trainer.drawToolbarMode.v1'

export type DrawToolbarMode = 'strip' | 'panel'

export const DEFAULT_DRAW_TOOLBAR_MODE: DrawToolbarMode = 'strip'

/** 只认两种形态；其余（含 undefined、未知字符串、非字符串）一律回默认竖条。 */
export function reconcileDrawToolbarMode(value: unknown): DrawToolbarMode {
  return value === 'panel' || value === 'strip' ? value : DEFAULT_DRAW_TOOLBAR_MODE
}

export function loadDrawToolbarMode(storage: Pick<Storage, 'getItem'>): DrawToolbarMode {
  try {
    const raw = storage.getItem(DRAW_TOOLBAR_MODE_STORAGE_KEY)
    return raw === null ? DEFAULT_DRAW_TOOLBAR_MODE : reconcileDrawToolbarMode(JSON.parse(raw))
  } catch {
    return DEFAULT_DRAW_TOOLBAR_MODE
  }
}

export function saveDrawToolbarMode(storage: Pick<Storage, 'setItem'>, mode: DrawToolbarMode): boolean {
  try {
    storage.setItem(DRAW_TOOLBAR_MODE_STORAGE_KEY, JSON.stringify(mode))
    return true
  } catch {
    return false
  }
}
