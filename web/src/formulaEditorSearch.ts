export type FormulaSearchOptions = { caseSensitive: boolean; wholeWord: boolean; regexp: boolean }
export type FormulaSearchMatch = { from: number; to: number; text: string }

export function formulaSearchRegex(query: string, options: FormulaSearchOptions): RegExp | null {
  if (!query) return null
  const escaped = options.regexp ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = options.wholeWord ? `(?<![\\p{L}\\p{N}_])(?:${escaped})(?![\\p{L}\\p{N}_])` : escaped
  return new RegExp(pattern, `gu${options.caseSensitive ? '' : 'i'}`)
}

export function formulaSearchMatches(text: string, query: string, options: FormulaSearchOptions): FormulaSearchMatch[] {
  const expression = formulaSearchRegex(query, options)
  if (!expression) return []
  return [...text.matchAll(expression)].map(match => ({
    from: match.index!,
    to: match.index! + match[0].length,
    text: match[0],
  }))
}
