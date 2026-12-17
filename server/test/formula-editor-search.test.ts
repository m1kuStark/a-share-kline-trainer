import { describe, expect, it } from 'vitest'
import { formulaSearchMatches, formulaSearchRegex, type FormulaSearchOptions } from '../../web/src/formulaEditorSearch'

const normal: FormulaSearchOptions = { caseSensitive: false, wholeWord: false, regexp: false }

describe('formula editor search', () => {
  it('escapes literal queries and respects the case switch', () => {
    expect(formulaSearchMatches('MA(CLOSE) ma(close)', 'MA(CLOSE)', normal).map(x => x.from)).toEqual([0, 10])
    expect(formulaSearchMatches('MA ma', 'MA', { ...normal, caseSensitive: true }).map(x => x.from)).toEqual([0])
  })
  it('uses Unicode-aware identifier boundaries for whole-word search', () => {
    expect(formulaSearchMatches('X:=MA(C); FMA(C); MA1; 中文MA值; MA;', 'MA', { ...normal, wholeWord: true }).map(x => x.from)).toEqual([3, 30])
  })
  it('collects regular-expression matches and reports invalid expressions to its caller', () => {
    expect(formulaSearchMatches('C1 + C22 + C3', 'C\\d+', { ...normal, regexp: true }).map(x => x.text)).toEqual(['C1', 'C22', 'C3'])
    expect(() => formulaSearchRegex('(', { ...normal, regexp: true })).toThrow()
  })
  it('returns no ranges for an empty query', () => {
    expect(formulaSearchMatches('CLOSE', '', normal)).toEqual([])
  })
})
