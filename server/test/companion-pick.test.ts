import { describe, expect, it } from 'vitest'
import { beginStroke } from '../../web/src/companion/stroke'
import { COMPANION_SCENES } from '../../web/src/companion/scoring'
import { canInvite, createPetVoice, loadPet, storePet } from '../../web/src/companion/pets'

describe('PET-PICK-01', () => {
  it('invites once on the ready launcher, never over another task', () => {
    const ready = { choice: null, version: '1.4.0', ready: true, launcher: true, busy: false }
    expect(canInvite(ready)).toBe(true)
    expect(canInvite({ ...ready, version: '1.5.0' })).toBe(true)
    expect(canInvite({ ...ready, version: '1.3.9' })).toBe(false)
    for (const patch of [{ ready: false }, { launcher: false }, { busy: true }, { choice: 'off' }, { choice: 'peek' }] as const) {
      expect(canInvite({ ...ready, ...patch })).toBe(false)
    }
  })
  it('remembers an explicit choice independently of legacy switches and tolerates broken storage', () => {
    const data = new Map([['trainer_kitten_motion', '0'], ['trainer_companion_enabled', '0']])
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) }
    expect(loadPet(store)).toBeNull()
    for (const pet of ['watch', 'half', 'peek', 'off'] as const) {
      storePet(store, pet)
      expect(data.get('trainer_companion_pet')).toBe(pet)
      expect(loadPet(store)).toBe(pet)
    }
    data.set('trainer_companion_pet', 'constructor')
    expect(loadPet(store)).toBeNull()
    const denied = () => { throw new Error('denied') }
    expect(loadPet({ getItem: denied })).toBeNull()
    expect(() => storePet({ setItem: denied }, 'peek')).not.toThrow()
    expect(data.get('trainer_kitten_motion')).toBe('0')
    expect(data.get('trainer_companion_enabled')).toBe('0')
  })
  it('draws short independent lines for each cat without trading advice or self promotion', () => {
    const seen = new Set<string>()
    for (const id of ['watch', 'half', 'peek'] as const) {
      const pick = createPetVoice(id)
      for (const scene of ['greeting', 'pat', ...COMPANION_SCENES.map(s => s.id)] as const) {
        const pair = [pick(scene), pick(scene)]
        expect(pair[0]).not.toBe(pair[1])
        expect(pick(scene)).not.toBe(pair[1])
        for (const text of pair) {
          expect(text.length).toBeGreaterThan(1)
          expect(text.length).toBeLessThanOrEqual(18)
          expect(text).not.toMatch(/买|卖|赚|亏|涨|跌|仓|止损|追高|抄底|应该|赞助|支持|咖啡|打赏|加油|正确|做得好/)
          expect(seen.has(text)).toBe(false)
          seen.add(text)
        }
      }
    }
  })
})

describe('pet gesture', () => {
  const sample = (timeStamp: number, clientX = 0, clientY = 0) => ({ clientX, clientY, timeStamp })
  it('distinguishes taps, tremor, long holds and out-and-back drags', () => {
    const press = beginStroke(sample(100))
    for (let t = 110; t < 350; t++) expect(press.move(sample(t, t % 2 ? 2 : -2))).toBe(0)
    expect(press.isTap(sample(399, 1))).toBe(true)
    expect(press.isTap(sample(400))).toBe(false)
    expect(press.isTap(sample(390, 10))).toBe(false)
    expect(press.move(sample(410, 12))).toBe(0)
    expect(press.move(sample(420, 8))).toBe(0)
    expect(press.move(sample(430, 6))).toBe(-1)
    expect(press.move(sample(440, 13))).toBe(1)
    const drag = beginStroke(sample(0))
    expect(drag.move(sample(100, 22))).toBe(0)
    expect(drag.move(sample(140, 0))).toBe(0)
    expect(drag.isTap(sample(160))).toBe(false)
  })
  it('also recognizes a vertical stroke from its turning point', () => {
    const press = beginStroke(sample(0, 20, 70))
    for (let i = 1; i <= 12; i++) expect(press.move(sample(300 + i, 21, 70 - i))).toBe(0)
    expect(press.move(sample(320, 18, 64))).toBe(1)
    expect(press.move(sample(340, 20, 57))).toBe(-1)
  })
})

it('三只猫分场景洗牌，连续点击、训练和抚摸各自不重复且互不串词', () => {
  const all = new Set<string>()
  for (const pet of ['watch', 'half', 'peek'] as const) {
    const pick = createPetVoice(pet)
    for (const [occasion, count] of [['pat', 24], ['stroke', 12], ['training', 16], ['greeting', 4], ...COMPANION_SCENES.map(s => [s.id, 4] as const)] as const) {
      const bag = Array.from({ length: count }, () => pick(occasion))
      expect(new Set(bag).size, `${pet}/${occasion}`).toBe(count)
      expect(pick(occasion)).not.toBe(bag.at(-1))
      for (const text of bag) {
        expect(text.length).toBeLessThanOrEqual(18)
        expect(text).not.toMatch(/买|卖|赚|亏|涨|跌|仓|止损|抄底|赞助|打赏|正确|做得好|\d/)
        expect(all.has(text), text).toBe(false)
        all.add(text)
      }
    }
  }
})

it('普通陪伴有最短间隔，慢速不依赖根数，快速不逐根刷屏', async () => {
  const { trainingLineDue } = await import('../../web/src/companion')
  expect(trainingLineDue(0, -Infinity, 1)).toBe(true)
  expect(trainingLineDue(19_999, 0, 500)).toBe(false)
  expect(trainingLineDue(20_000, 0, 8)).toBe(true)
  expect(trainingLineDue(20_000, 0, 7)).toBe(false)
  expect(trainingLineDue(45_000, 0, 1)).toBe(true)
})
