/** 本机草稿格式；存储和复制分开，复制失败不回滚已经保存的条目。 */
export const FEEDBACK_DRAFT_KEY = 'trainer_feedback_drafts_v1'
const LIMIT = 20
export interface FeedbackDraft {
  id: string; createdAt: string; symptom: string; steps: string; expected: string; appVersion: string; contact: string
}
export interface FeedbackDrafts { version: 1; items: FeedbackDraft[] }
function isDraft(item: unknown): item is FeedbackDraft {
  return !!item && typeof item === 'object' && ['id', 'createdAt', 'symptom', 'steps', 'expected', 'appVersion', 'contact']
    .every(key => typeof (item as Record<string, unknown>)[key] === 'string')
}
export function readDrafts(storage: Pick<Storage, 'getItem'>): FeedbackDrafts {
  const raw = storage.getItem(FEEDBACK_DRAFT_KEY)
  if (raw) {
    try {
      const book = JSON.parse(raw)
      if (book?.version === 1 && Array.isArray(book.items) && book.items.every(isDraft)) {
        return { version: 1, items: book.items.slice(0, LIMIT) }
      }
    } catch { /* 损坏的 JSON 按空集合读取；读取本身不更新存储。 */ }
  }
  return { version: 1, items: [] }
}
export function writeDrafts(storage: Pick<Storage, 'setItem'>, drafts: FeedbackDrafts): void {
  storage.setItem(FEEDBACK_DRAFT_KEY, JSON.stringify({ version: 1, items: drafts.items.slice(0, LIMIT) }))
}
export function appendDraft(drafts: FeedbackDrafts, item: FeedbackDraft): FeedbackDrafts {
  return { version: 1, items: [item, ...drafts.items.slice(0, LIMIT - 1)] }
}
type CopyFields = Pick<FeedbackDraft, 'symptom' | 'steps' | 'appVersion'> & Partial<Pick<FeedbackDraft, 'expected' | 'contact'>>
export function formatDraftForCopy({ symptom, steps, expected, appVersion, contact }: CopyFields): string {
  const optional = (value?: string) => value?.trim() ? value : '（未填写）'
  return `【现象】\n${symptom}\n【复现步骤】\n${steps}\n【期望结果】${optional(expected)}\n【版本】${appVersion}\n【联系方式】${optional(contact)}`
}
