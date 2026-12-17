import { createQuotePicker } from '../companion'
import type { CompanionQuote } from './quotes.generated'

export interface SceneQuotePicker { pick(topic: string): string | null; count(topic: string): number }
export function createSceneQuotePicker(quotes: readonly CompanionQuote[], random = Math.random): SceneQuotePicker {
  const grouped = new Map<string, string[]>()
  for (const quote of quotes) {
    const bucket = grouped.get(quote.topic) ?? []
    bucket.push(quote.text); grouped.set(quote.topic, bucket)
  }
  const pickers = new Map([...grouped].map(([topic, texts]) => [topic, createQuotePicker(texts, random)]))
  return { pick: topic => pickers.get(topic)?.() ?? null, count: topic => grouped.get(topic)?.length ?? 0 }
}
