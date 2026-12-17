import { createQuotePicker } from '../companion'
import { compareVersions, parseVersion } from '../whatsNew'
import { petLines, type Occasion } from './voice'

export const PETS = {
  watch: { name: '盯盯', intro: '爱扑小箭头', x: 72, y: 72, travel: 5.85, blink: 250 },
  half: { name: '半拍', intro: '慢一拍才回头', x: 68.5, y: 78, travel: 4.6, blink: 520 },
  peek: { name: '探探', intro: '一碰就躲起来', x: 71.5, y: 74, travel: 6.1, blink: 370 },
} as const
export type PetId = keyof typeof PETS
export type PetChoice = PetId | 'off' | null
const KEY = 'trainer_companion_pet'

// 首次安装与跨版升级共用同一个决定。null 是未回答，off 是明确拒绝。
export function loadPet(storage: Pick<Storage, 'getItem'> | null): PetChoice {
  try {
    const value = storage?.getItem(KEY)
    return value === 'watch' || value === 'half' || value === 'peek' || value === 'off' ? value : null
  } catch { return null }
}
export function storePet(storage: Pick<Storage, 'setItem'> | null, choice: NonNullable<PetChoice>): void {
  try { storage?.setItem(KEY, choice) } catch { /* 仍可在本次窗口中使用 */ }
}
export function canInvite(input: { choice: PetChoice; version: string | null; ready: boolean; launcher: boolean; busy: boolean }): boolean {
  const { choice, version, ready, launcher, busy } = input
  // 开发预览没有包版本；已知的旧版不能提前消耗决定。
  return choice === null && ready && launcher && !busy &&
    (!version || (!!parseVersion(version) && compareVersions(version, '1.4.0-preview.0') >= 0))
}

export function createPetVoice(id: PetId) {
  const bags = new Map<Occasion, () => string>()
  return (occasion: Occasion): string => {
    const pick = bags.get(occasion) ?? createQuotePicker(petLines[id][occasion])
    bags.set(occasion, pick)
    return pick()
  }
}
