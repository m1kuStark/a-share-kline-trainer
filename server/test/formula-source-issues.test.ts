import { describe, expect, it } from 'vitest'
import { formulaSourceZones, offsetToLineColumn, scanFullWidthPunctuation } from '../../web/src/formulaSourceIssues'

describe('源码全角标点', () => {
  it('按原文偏移标出代码、字符串、两种注释和跨行注释', () => {
    const source = "V:'甲：乙'; // ，\r\n{；\r\n。} X:MA(C，5);"
    const issues = scanFullWidthPunctuation(source)
    expect(issues.map(i => [i.char, i.line, i.column, i.zone, i.severity])).toEqual([
      ['：', 1, 5, 'string', 'warning'], ['，', 1, 13, 'comment', 'warning'],
      ['；', 2, 2, 'comment', 'warning'], ['。', 3, 1, 'comment', 'warning'], ['，', 3, 10, 'code', 'error'],
    ])
    for (const i of issues) {
      expect(source.slice(i.from, i.to)).toBe(i.char)
      expect(offsetToLineColumn(source, i.from)).toEqual({ line: i.line, column: i.column })
    }
    expect([...formulaSourceZones("'x'{a}//b")]).toEqual([0, 1, 0, 2, 2, 2, 2, 2, 2])
  })
  it('全字符集逐个报错；半角和空源码不报', () => {
    const chars = '，。；：（）！？、“”‘’【】《》'
    const found = scanFullWidthPunctuation(chars)
    expect(found.map(i => i.char).join('')).toBe(chars)
    found.forEach((i, n) => {
      expect(i).toMatchObject({ from: n, to: n + 1, line: 1, column: n + 1, zone: 'code', severity: 'error' })
      expect(i.name).toBeTruthy()
    })
    expect(scanFullWidthPunctuation('')).toEqual([])
    expect(scanFullWidthPunctuation('V:MA(C,5);')).toEqual([])
  })
  it('LF 与 CRLF 算一次换行，文末与空行保留可定位的列', () => {
    expect(offsetToLineColumn('a\nb', 2)).toEqual({ line: 2, column: 1 })
    expect(offsetToLineColumn('a\r\n\r\nb', 5)).toEqual({ line: 3, column: 1 })
    expect(offsetToLineColumn('a\r\n', 3)).toEqual({ line: 2, column: 1 })
    expect(offsetToLineColumn('', 0)).toEqual({ line: 1, column: 1 })
  })
})

it('双引号与转义引号后的全角标点也在引擎的字符串区', () => {
  const issues = scanFullWidthPunctuation("V:STRCAT(\"甲，\",'a\\'b：');")
  expect(issues.map(i => [i.char, i.zone, i.severity])).toEqual([['，', 'string', 'warning'], ['：', 'string', 'warning']])
})
