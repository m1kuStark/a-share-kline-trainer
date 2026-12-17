import { expect, it } from 'vitest'
import { appendDraft, formatDraftForCopy, readDrafts, writeDrafts, type FeedbackDraft } from '../../web/src/feedbackDraft'

const key = 'trainer_feedback_drafts_v1'
function storage() {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } }
}
const draft: FeedbackDraft = { id: 'one', createdAt: '2026-12-11T10:00:00Z', symptom: '现象一\n现象二',
  steps: '第一步\n第二步', expected: '原样保留', appVersion: '1.4.0', contact: '用户留下的联系信息' }

it('初次为空，追加不改输入，存储 v1 封套并可原样读回', () => {
  const s = storage(), empty = readDrafts(s), book = appendDraft(empty, draft)
  expect(empty).toEqual({ version: 1, items: [] })
  writeDrafts(s, book)
  expect(JSON.parse(s.getItem(key)!)).toEqual({ version: 1, items: [draft] })
  expect(readDrafts(s)).toEqual(book)
})
it('最多保留 20 条、最近追加在前，丢最旧的不是最新的', () => {
  const s = storage()
  let book = readDrafts(s)
  for (let i = 0; i < 23; i++) book = appendDraft(book, { ...draft, id: String(i) })
  writeDrafts(s, book)
  expect(readDrafts(s).items.map(d => d.id)).toEqual(Array.from({ length: 20 }, (_, i) => String(22 - i)))
})
it('读写外部传入的超长封套也不会超过 20 条', () => {
  const s = storage(), book = { version: 1 as const, items: Array.from({ length: 21 }, (_, i) => ({ ...draft, id: String(i) })) }
  s.setItem(key, JSON.stringify(book))
  expect(readDrafts(s).items).toEqual(book.items.slice(0, 20))
  writeDrafts(s, book)
  expect(JSON.parse(s.getItem(key)!).items).toEqual(book.items.slice(0, 20))
})
it.each(['{', 'null', '[]', '{"version":2,"items":[]}', '{"version":1,"items":null}',
  '{"version":1,"items":[{"id":"x"}]}', JSON.stringify({ version: 1, items: [{ ...draft, steps: false }] }),
])('损坏或不兼容的草稿读作空集合，不擅自回写', raw => {
  const s = storage()
  s.setItem(key, raw)
  expect(readDrafts(s)).toEqual({ version: 1, items: [] })
  expect(s.getItem(key)).toBe(raw)
})
it('写入失败向调用者报错，不伪造一个写入成功的结果', () => {
  expect(() => writeDrafts({ setItem: () => { throw new Error('quota') } }, { version: 1, items: [draft] })).toThrow('quota')
})
it('复制逐字使用五个标签，头两项另起一行，保留字段内的换行', () => {
  expect(formatDraftForCopy(draft)).toBe('【现象】\n现象一\n现象二\n【复现步骤】\n第一步\n第二步\n【期望结果】原样保留\n【版本】1.4.0\n【联系方式】用户留下的联系信息')
})
it('没有填写的选填项逐字使用全角占位', () => {
  expect(formatDraftForCopy({ symptom: '甲', steps: '乙', appVersion: '未知', contact: '  ' }))
    .toBe('【现象】\n甲\n【复现步骤】\n乙\n【期望结果】（未填写）\n【版本】未知\n【联系方式】（未填写）')
})
