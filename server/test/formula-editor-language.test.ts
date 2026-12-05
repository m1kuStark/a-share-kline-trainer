import { describe, expect, it } from 'vitest'
import {
  diagnosticsForSource,
  filterCompletions,
  formulaCompletionOptions,
  futureFunctionDiagnostics,
  tokenizeFormula,
  validationDiagnostics,
} from '../../web/src/formulaEditorLanguage'
import type { FormulaValidationResult } from '../../web/src/api'

const kinds = (source: string) => tokenizeFormula(source)
  .filter(token => token.text.trim() !== '')
  .map(token => [token.text, token.kind])

describe('formula editor language (M9-IDE-02)', () => {
  it('classifies outputs, assignments, functions, variables and styles', () => {
    expect(kinds('MA5:MA(CLOSE,5),COLORRED;')).toEqual([
      ['MA5', 'output'],
      [':', 'punctuation'],
      ['MA', 'function'],
      ['(', 'punctuation'],
      ['CLOSE', 'variable'],
      [',', 'punctuation'],
      ['5', 'number'],
      [')', 'punctuation'],
      [',', 'punctuation'],
      ['COLORRED', 'keyword'],
      [';', 'punctuation'],
    ])
    expect(kinds('倍率:=1+1; 结果:CLOSE*倍率;')).toEqual([
      ['倍率', 'assignment'],
      [':=', 'operator'],
      ['1', 'number'],
      ['+', 'operator'],
      ['1', 'number'],
      [';', 'punctuation'],
      ['结果', 'output'],
      [':', 'punctuation'],
      ['CLOSE', 'variable'],
      ['*', 'operator'],
      ['倍率', 'variable'],
      [';', 'punctuation'],
    ])
  })

  it('keeps comments and quoted references out of code tokens', () => {
    expect(kinds('{ 顶背离\nDRAWTEXT } X:CLOSE; // 行尾\nY:"MACD.DIF#DAY";')).toEqual([
      ['{ 顶背离\nDRAWTEXT }', 'comment'],
      ['X', 'output'],
      [':', 'punctuation'],
      ['CLOSE', 'variable'],
      [';', 'punctuation'],
      ['// 行尾', 'comment'],
      ['Y', 'output'],
      [':', 'punctuation'],
      ['"MACD.DIF#DAY"', 'literal'],
      [';', 'punctuation'],
    ])
    expect(kinds("CODELIKE('688')=0")).toEqual([
      ['CODELIKE', 'function'],
      ['(', 'punctuation'],
      ["'688'", 'literal'],
      [')', 'punctuation'],
      ['=', 'operator'],
      ['0', 'number'],
    ])
  })

  it('tolerates an unterminated comment or literal to end of input', () => {
    expect(kinds('{ never closed')).toEqual([['{ never closed', 'comment']])
    expect(kinds('A:"unterminated')).toEqual([['A', 'output'], [':', 'punctuation'], ['"unterminated', 'literal']])
  })

  it('produces completion options in source order without duplicate labels', () => {
    const options = formulaCompletionOptions({
      parameters: ['N', 'M'],
      formulas: ['WEEK_MACD', 'MA5'],
      builtinIndicators: ['MACD', 'KDJ'],
    })
    const labels = options.map(option => option.label)
    expect(labels.slice(0, 4)).toEqual(['N', 'M', 'WEEK_MACD', 'MA5'])
    expect(new Set(labels).size).toBe(labels.length)
    expect(options.find(option => option.label === 'MA')?.type).toBe('function')
    expect(options.find(option => option.label === 'FILTERX')?.detail).toContain('反向过滤')
    expect(options.find(option => option.label === 'TR')?.detail).toContain('真实波幅')
    expect(options.find(option => option.label === 'CLOSE')?.type).toBe('variable')
    expect(options.find(option => option.label === 'COLORRED')?.type).toBe('keyword')
  })

  it('filters completions case-insensitively but keeps Chinese labels exact', () => {
    const options = formulaCompletionOptions({ parameters: ['量比', 'N'] })
    expect(filterCompletions(options, 'ma').map(option => option.label)).toContain('MA')
    expect(filterCompletions(options, '量').map(option => option.label)).toEqual(['量比'])
    expect(filterCompletions(options, '').length).toBe(options.length)
  })

  it('maps a root-source validation error to the original character offset', () => {
    const source = '\n\nMA5:MA(CLOSE,5);\n坏:;\n'
    const result: FormulaValidationResult = {
      ok: false,
      error: { kind: 'parser', message: '缺少表达式（第 2 行第 3 列）', line: 2, column: 3 },
      warnings: [],
    }
    const [diagnostic] = validationDiagnostics(source, result)
    expect(diagnostic).toMatchObject({ severity: 'error' })
    expect(source.slice(diagnostic!.from, diagnostic!.to)).toBe(';')
    expect(source.slice(0, diagnostic!.from).split('\n')).toHaveLength(4)
  })

  it('does not put a helper or runtime error on the first character', () => {
    const result: FormulaValidationResult = {
      ok: false,
      error: { kind: 'runtime', message: '辅助公式缺少参数' },
      warnings: [],
    }
    expect(validationDiagnostics('X:CLOSE;', result)).toEqual([])
    expect(validationDiagnostics('X:CLOSE;', { ok: true, futureFunctions: [], warnings: [] })).toEqual([])
  })

  it('marks future functions once, with an explicit allowed-but-redrawn note', () => {
    const diagnostics = futureFunctionDiagnostics('X:BACKSET(C>O,3); Y:BACKSET(C>O,2);', ['BACKSET'])
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({ severity: 'warning', from: 2, to: 9 })
    expect(diagnostics[0]!.message).toContain('允许使用')
    const merged = diagnosticsForSource('X:BACKSET(C>O,3);', {
      ok: false,
      error: { kind: 'parser', message: 'x', line: 1, column: 1 },
      warnings: [],
    }, ['BACKSET'])
    expect(merged.map(item => item.severity)).toEqual(['error', 'warning'])
  })
})
