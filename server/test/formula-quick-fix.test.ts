import { describe, expect, it } from 'vitest'
import { applyFormulaQuickFix, applyFormulaQuickFixes, formulaQuickFixes } from '../../web/src/formulaQuickFix'
import type { FormulaQuickFix } from '../../web/src/formulaQuickFix'

/**
 * 「语法报错一键修复」的独立 oracle。
 *
 * 期望值全部照规格手写：五种机械模式、字符串/注释内部不报、只改目标区间、幂等。
 * 断言只钉死规格要求死的部分（id、from/to、insert/replaceWith）；
 * title 除规格给出的全角分号示例外，只要求"是一句给用户看的话"。
 */

const SEMICOLON_TITLE = '把全角分号改成半角 ;'

/** 按 from 降序应用一批修复，保证前面的偏移不失效。 */
const applyAll = (source: string, fixes: FormulaQuickFix[]): string => {
  let out = source
  for (const fix of [...fixes].sort((a, b) => b.from - a.from)) out = applyFormulaQuickFix(out, fix)
  return out
}

const byId = (source: string, id: string): FormulaQuickFix[] =>
  formulaQuickFixes(source).filter(fix => fix.id === id)

describe('formula quick fix · 全角标点', () => {
  it('把全角分号改成半角，位置精确', () => {
    const source = 'XG:CLOSE>MA(CLOSE,5)；'
    const fixes = formulaQuickFixes(source)
    expect(fixes).toEqual([
      { id: 'fullwidth-semicolon', title: SEMICOLON_TITLE, from: 20, to: 21, replaceWith: ';' },
    ])
    expect(applyFormulaQuickFix(source, fixes[0]!)).toBe('XG:CLOSE>MA(CLOSE,5);')
  })

  it('把全角逗号改成半角，位置精确', () => {
    const source = 'XG:MA(CLOSE，5);'
    const fixes = formulaQuickFixes(source)
    expect(fixes).toHaveLength(1)
    expect(fixes[0]).toEqual({
      id: 'fullwidth-comma',
      title: expect.any(String),
      from: 11,
      to: 12,
      replaceWith: ',',
    })
    expect(applyFormulaQuickFix(source, fixes[0]!)).toBe('XG:MA(CLOSE,5);')
  })

  it('同一行多个全角逗号按位置升序各报一条', () => {
    const source = 'XG:MA(CLOSE，5，10);'
    const fixes = formulaQuickFixes(source)
    expect(fixes.map(fix => fix.from)).toEqual([11, 13])
    expect(fixes.map(fix => fix.replaceWith)).toEqual([',', ','])
    expect(applyAll(source, fixes)).toBe('XG:MA(CLOSE,5,10);')
  })

  it('把全角左右括号改成半角', () => {
    const source = 'XG:（CLOSE）;'
    const fixes = formulaQuickFixes(source)
    expect(fixes).toHaveLength(2)
    expect(fixes[0]).toEqual({
      id: 'fullwidth-paren',
      title: expect.any(String),
      from: 3,
      to: 4,
      replaceWith: '(',
    })
    expect(fixes[1]).toEqual({
      id: 'fullwidth-paren',
      title: expect.any(String),
      from: 9,
      to: 10,
      replaceWith: ')',
    })
    expect(applyAll(source, fixes)).toBe('XG:(CLOSE);')
  })

  it('修复项按 from 升序返回', () => {
    const source = 'XG:MA（CLOSE，5）;\nA:=1'
    const fixes = formulaQuickFixes(source)
    expect(fixes.map(fix => fix.from)).toEqual([5, 11, 13, 20])
  })
})

describe('formula quick fix · 缺分号', () => {
  it('语句行末尾补分号，插在有效代码末尾', () => {
    const source = 'A:=1+1'
    const fixes = formulaQuickFixes(source)
    expect(fixes).toHaveLength(1)
    expect(fixes[0]).toEqual({
      id: 'missing-semicolon',
      title: expect.any(String),
      from: 6,
      to: 6,
      insert: ';',
    })
    expect(applyFormulaQuickFix(source, fixes[0]!)).toBe('A:=1+1;')
  })

  it('补分号时跳过行尾空白与行尾注释', () => {
    const source = 'A:=1+1   // 备注'
    const fixes = formulaQuickFixes(source)
    expect(fixes).toHaveLength(1)
    expect(fixes[0]).toEqual({
      id: 'missing-semicolon',
      title: expect.any(String),
      from: 6,
      to: 6,
      insert: ';',
    })
    expect(applyFormulaQuickFix(source, fixes[0]!)).toBe('A:=1+1;   // 备注')
  })

  it('最后一行缺分号同样要报', () => {
    const source = 'XG:CLOSE>MA(CLOSE,5)'
    const fixes = formulaQuickFixes(source)
    expect(fixes).toHaveLength(1)
    expect(fixes[0]).toEqual({
      id: 'missing-semicolon',
      title: expect.any(String),
      from: 20,
      to: 20,
      insert: ';',
    })
    expect(applyFormulaQuickFix(source, fixes[0]!)).toBe('XG:CLOSE>MA(CLOSE,5);')
  })

  it('只补真正缺的那一行', () => {
    const source = 'A:=1\nB:=2;'
    const fixes = formulaQuickFixes(source)
    expect(fixes).toHaveLength(1)
    expect(fixes[0]!.from).toBe(4)
    expect(applyFormulaQuickFix(source, fixes[0]!)).toBe('A:=1;\nB:=2;')
  })
})

describe('formula quick fix · 同一行挤了两条语句', () => {
  it('在分号之后插入换行', () => {
    const source = 'A:=1;B:=2;'
    const fixes = formulaQuickFixes(source)
    expect(fixes).toHaveLength(1)
    expect(fixes[0]).toEqual({
      id: 'glued-statements',
      title: expect.any(String),
      from: 5,
      to: 5,
      insert: '\n',
    })
    expect(applyFormulaQuickFix(source, fixes[0]!)).toBe('A:=1;\nB:=2;')
  })

  it('分号之后只有注释不算挤在一起', () => {
    expect(formulaQuickFixes('A:=1; // 备注')).toEqual([])
    expect(formulaQuickFixes('A:=1; {备注}')).toEqual([])
  })

  it('分号之后只有空白也不算挤在一起', () => {
    expect(formulaQuickFixes('A:=1;   ')).toEqual([])
  })
})

describe('formula quick fix · 字符串与注释内部不报', () => {
  it('单引号字符串里的全角标点不报', () => {
    expect(formulaQuickFixes("XG:IF(CLOSE>0,'x；y','z，w');")).toEqual([])
  })

  it('跨行的大括号注释里不报', () => {
    const source = '{ 第一行；第二行，（）\n第三行；\n}\nA:=1;'
    expect(formulaQuickFixes(source)).toEqual([])
  })

  it('行尾注释里的全角标点不报', () => {
    expect(formulaQuickFixes('A:=1; // 备注；，（）')).toEqual([])
  })

  it('字符串里的 := 不算赋值语句', () => {
    expect(formulaQuickFixes("'a:=b'")).toEqual([])
  })

  it('空源码与纯注释源码不产生任何修复项', () => {
    expect(formulaQuickFixes('')).toEqual([])
    expect(formulaQuickFixes('{ 只有注释 }\n// 另一行')).toEqual([])
  })
})

describe('formula quick fix · 应用修复', () => {
  it('只改目标区间，其余逐字符不变', () => {
    const source = 'A:=1+1'
    const fix: FormulaQuickFix = { id: 'missing-semicolon', title: '给这行补上分号 ;', from: 6, to: 6, insert: ';' }
    const result = applyFormulaQuickFix(source, fix)
    expect(result).toBe('A:=1+1;')
    expect(result.slice(0, 6)).toBe(source.slice(0, 6))
    expect(result.slice(7)).toBe(source.slice(6))
  })

  it('替换区间时前后内容保持原样', () => {
    const source = 'AAA；BBB'
    const fix: FormulaQuickFix = { id: 'fullwidth-semicolon', title: SEMICOLON_TITLE, from: 3, to: 4, replaceWith: ';' }
    const result = applyFormulaQuickFix(source, fix)
    expect(result).toBe('AAA;BBB')
    expect(result.slice(0, 3)).toBe(source.slice(0, 3))
    expect(result.slice(4)).toBe(source.slice(4))
  })

  it('insert 与 replaceWith 同时存在时以 replaceWith 为准', () => {
    const source = 'A:=1+1'
    const fix: FormulaQuickFix = { id: 'x', title: 'x', from: 0, to: 3, insert: 'ZZZ', replaceWith: 'YYY' }
    expect(applyFormulaQuickFix(source, fix)).toBe('YYY1+1')
  })

  it('既没有 insert 也没有 replaceWith 时原样返回', () => {
    const source = 'A:=1+1'
    const fix: FormulaQuickFix = { id: 'x', title: 'x', from: 2, to: 4 }
    expect(applyFormulaQuickFix(source, fix)).toBe(source)
  })
})

describe('formula quick fix · 幂等', () => {
  it('全角标点修完不再报', () => {
    const source = 'XG:MA（CLOSE，5）;'
    const fixed = applyAll(source, formulaQuickFixes(source))
    expect(fixed).toBe('XG:MA(CLOSE,5);')
    expect(byId(fixed, 'fullwidth-semicolon')).toEqual([])
    expect(byId(fixed, 'fullwidth-comma')).toEqual([])
    expect(byId(fixed, 'fullwidth-paren')).toEqual([])
  })

  it('缺分号修完不再报', () => {
    const source = 'A:=1\nB:=2\nXG:C>0'
    const fixed = applyAll(source, byId(source, 'missing-semicolon'))
    expect(fixed).toBe('A:=1;\nB:=2;\nXG:C>0;')
    expect(byId(fixed, 'missing-semicolon')).toEqual([])
  })

  it('挤在一起的两条语句修完不再报同一处', () => {
    const source = 'A:=1;B:=2;'
    const fixed = applyAll(source, byId(source, 'glued-statements'))
    expect(fixed).toBe('A:=1;\nB:=2;')
    expect(byId(fixed, 'glued-statements')).toEqual([])
  })
})

describe('formula quick fix · 多行语句与全角符号（M9-IDE-02）', () => {
  it('括号未闭合的跨行表达式只在最后一行补分号', () => {
    const source = 'A:=MA(C,\n  5)'
    const fixes = formulaQuickFixes(source)
    expect(fixes).toHaveLength(1)
    expect(fixes[0]).toMatchObject({ id: 'missing-semicolon', from: source.length, insert: ';' })
    expect(applyFormulaQuickFix(source, fixes[0]!)).toBe('A:=MA(C,\n  5);')
  })

  it('以 AND 开头的续行不单独补分号，只在整条语句末尾补', () => {
    const source = '选股:C>O\n  AND V>REF(V,1)\n  AND C>REF(C,1)'
    const fixes = formulaQuickFixes(source)
    expect(fixes).toHaveLength(1)
    expect(fixes[0]).toMatchObject({ id: 'missing-semicolon', from: source.length, insert: ';' })
  })

  it('跨行语句已经以分号结尾时不再补', () => {
    const source = '选股:C>O\n  AND V>REF(V,1)\n  AND C>REF(C,1);'
    expect(formulaQuickFixes(source)).toEqual([])
  })

  it('下一行开始新语句时，上一行缺分号仍要补', () => {
    const source = 'A:=1\nB:=2;'
    const fixes = formulaQuickFixes(source)
    expect(fixes).toHaveLength(1)
    expect(fixes[0]).toMatchObject({ id: 'missing-semicolon', from: 4, insert: ';' })
  })

  it('全角冒号在代码区改半角，字符串里的不改', () => {
    const source = 'XG:C>O：\nS:STRCAT(\'行业：\',C);'
    const fixes = formulaQuickFixes(source)
    expect(fixes.filter(fix => fix.id === 'fullwidth-colon')).toEqual([
      { id: 'fullwidth-colon', title: '把全角冒号改成半角 :', from: 6, to: 7, replaceWith: ':' },
    ])
    expect(applyFormulaQuickFix(source, fixes.find(fix => fix.id === 'fullwidth-colon')!)).toBe('XG:C>O:\nS:STRCAT(\'行业：\',C);')
  })

  it('全角等号、加号和方括号在代码区改半角', () => {
    const source = 'A:＝1＋［2］;'
    const fixed = applyFormulaQuickFixes(source, formulaQuickFixes(source))
    expect(fixed).toBe('A:=1+[2];')
  })

  it('批量应用按偏移从后往前改，多个修复互不破坏', () => {
    const source = 'A:＝1\nB:=MA（C，5）\nC:=2'
    const fixes = formulaQuickFixes(source)
    expect(fixes.length).toBeGreaterThanOrEqual(5)
    expect(applyFormulaQuickFixes(source, [...fixes].reverse())).toBe('A:=1;\nB:=MA(C,5);\nC:=2;')
  })
})
