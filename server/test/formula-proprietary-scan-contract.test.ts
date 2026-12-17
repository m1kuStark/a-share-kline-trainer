import { expect, it } from 'vitest'
import { scanProprietaryData } from '../../web/src/formula-engine/proprietaryDataScan'
import {
  PROPRIETARY_DATA_FUNCTIONS,
  IMPLEMENTED_FINANCE_IDS,
  activeProprietaryEntries,
} from '../../web/src/formula-engine/proprietaryDataLists'
import { ENGINE_FUNCTION_NAMES, isEngineFunction } from '../../web/src/formula-engine/capabilities'
import { FINANCE_MAPPED_IDS } from '../src/tdx/finance.js'

// V14-FORMULA-10 契约：公式 IDE 检出通达信专有数据调用并按行提示（提示级，不改源码、不写公式库）。
// 夹具全部是合成公式，不含任何本机私有公式名、公式源码或自创变量名。

const names = (source: string, options?: Parameters<typeof scanProprietaryData>[1]) =>
  scanProprietaryData(source, options).map(finding => finding.name)

it('PROP-SCAN reports the four unsupported data families with their categories', () => {
  const source = [
    'A:FINVALUE(3);',
    'B:MOREHYBLOCK;',
    'C:INSUM(1,2,3);',
    'D:HY_INDEXADV;',
    'E:INDEXC;',
    'F:CALCSTOCKINDEX(1,\'KDJ\',3);',
  ].join('\n')
  const findings = scanProprietaryData(source)
  expect(findings.map(f => [f.name, f.category])).toEqual([
    ['FINVALUE', 'paid-finance'],
    ['MOREHYBLOCK', 'block-attribute'],
    ['INSUM', 'cross-sectional'],
    ['HY_INDEXADV', 'index-breadth'],
    ['INDEXC', 'market-index'],
    ['CALCSTOCKINDEX', 'cross-symbol-indicator'],
  ])
  for (const finding of findings) {
    expect(finding.message).toContain('这一行不生效')
    expect(finding.message).toContain('可以删掉或注释掉')
  }
})

it('PROP-SCAN never reports what the engine already implements', () => {
  const source = [
    'A:CLOSE; B:REF(C,1); C:MA(C,5); D:SMA(C,5,1); E:EMA(C,5); F:HHV(H,5); G:LLV(L,5);',
    'H:CROSS(C,MA(C,5)); I:COUNT(C>0,5); J:IF(1,1,2); K:OR(1,0);',
    "L:STRCAT('A','B'); M:CON2STR(C,2); N:VAR2STR(C,2); O:VARCAT('A','B');",
    'P:CONST(1); Q:BARSLAST(1); R:SLOPE(C,5); S:CURRBARSCOUNT; T:ISLASTBAR; U:DATE;',
    'V:"KDJ.K"(5,2,3); W:DRAWTEXT(1,C,\'X\'); X:STICKLINE(1,C,C,1,1); Y:DRAWICON(1,C,1);',
    'Z:DRAWKLINE(1,1,1,1); AA:DRAWTEXT_FIX(1,0,0,0,\'X\'); AB:DRAWNUMBER_FIX(1,0,0,0,1);',
    'AC:HYBLOCK; AD:DYBLOCK; AE:GNBLOCK; AF:FGBLOCK; AG:HY_INDEXC; AH:INBLOCK(\'深证A股\');',
    'AI:FINANCE(3); AJ:FINANCE(1); AK:ZTPRICE(C,0.1); AL:CCI(14); AM:OBV; AN:WR(10);',
    'AO:"399005$CLOSE"; AP:"SZ399001$H";',
  ].join('\n')
  expect(scanProprietaryData(source)).toEqual([])
})

it('PROP-SCAN stays silent inside comments and only reads cross-symbol shape inside strings', () => {
  const source = [
    '{ FINVALUE(3); MOREHYBLOCK; "399005$H"; }',
    '// INSUM(1,2,3); HY_INDEXADV;',
    "A:DRAWTEXT(1,C,'FINVALUE(3) 板块 指数 涨跌');",
    'B:INBLOCK(\'沪深300\');',
    'C:FINVALUE(3);',
  ].join('\n')
  const findings = scanProprietaryData(source)
  expect(findings.map(f => f.name)).toEqual(['FINVALUE'])
  expect(findings[0].line).toBe(5)
})

it('PROP-SCAN matches whole names only, so self-invented names never report', () => {
  const source = [
    '指数线:=CLOSE; 板块强度:=1; 涨跌家数:=2; MYFINVALUE:=3;',
    'A:指数线; B:板块强度; C:涨跌家数; D:MYFINVALUE; E:FINVALUEX; F:XFINVALUE;',
  ].join('\n')
  expect(scanProprietaryData(source)).toEqual([])
})

it('PROP-SCAN judges FINANCE by a literal id only and never guesses an expression', () => {
  const source = ['A:FINANCE(41);', 'B:FINANCE(1);', 'C:FINANCE(P0);', 'D:FINANCE(REF(C,1));'].join('\n')
  const findings = scanProprietaryData(source)
  expect(findings.map(f => [f.name, f.category])).toEqual([
    ['FINANCE(41)', 'finance-id'],
    ['FINANCE(表达式)', 'finance-dynamic-id'],
    ['FINANCE(表达式)', 'finance-dynamic-id'],
  ])
  expect(findings[0].message).toContain('不要改成别的编号')
  expect(findings[1].message).toContain('无法判断它取哪项数据')
})

it('PROP-SCAN reports unimplemented cross-symbol fields only', () => {
  const source = ['A:"399005$CLOSE";', 'B:"399005$VOLINSTK";', 'C:"399005$KDJ.K";', 'D:"399005$CLOSE#WEEK";'].join('\n')
  const findings = scanProprietaryData(source)
  expect(findings.map(f => f.name)).toEqual(['"399005$VOLINSTK"', '"399005$KDJ.K"', '"399005$CLOSE#WEEK"'])
  for (const finding of findings) expect(finding.category).toBe('cross-symbol-field')
})

it('PROP-SCAN positions are one-based and slice back to the reported writing', () => {
  const source = 'A:CLOSE;\nB:FINVALUE(3);\nC:INDEXC;'
  const findings = scanProprietaryData(source)
  expect(findings.map(f => [f.line, f.column])).toEqual([[2, 3], [3, 3]])
  expect(findings.map(f => source.slice(f.from, f.to))).toEqual(['FINVALUE', 'INDEXC'])
})

it('PROP-SCAN reads the implemented set dynamically instead of a frozen snapshot', () => {
  // 引擎已实现的名字不得出现在有效名单里；同族的未实现名字仍然提示。
  expect(activeProprietaryEntries().every(entry => !isEngineFunction(entry.name))).toBe(true)
  expect(scanProprietaryData('A:HY_INDEXC; B:HY_INDEXADV;').map(f => f.name)).toEqual(['HY_INDEXADV'])
  // 名单减去的是「已实现集」而不是快照：把某个名字视为已实现后它不再提示。
  expect(names('A:FINVALUE(3); B:INSUM(1);', { implementedNames: ['FINVALUE'] })).toEqual(['INSUM'])
  expect(names('A:FINVALUE(3); B:INSUM(1);')).toEqual(['FINVALUE', 'INSUM'])
  // 已实现编号由调用方注入：注入后该编号不再提示，未注入的编号仍然提示。
  expect(names('A:FINANCE(41); B:FINANCE(40);', { financeIds: [41] })).toEqual(['FINANCE(40)'])
  expect(names('A:FINANCE(41); B:FINANCE(40);')).toEqual(['FINANCE(41)'])
})

it('PROP-SCAN finance ids stay in step with the local finance snapshot mapping', () => {
  expect([...IMPLEMENTED_FINANCE_IDS].sort((a, b) => a - b)).toEqual([...FINANCE_MAPPED_IDS].sort((a, b) => a - b))
  expect(ENGINE_FUNCTION_NAMES).toContain('FINANCE')
  expect(ENGINE_FUNCTION_NAMES).toContain('INBLOCK')
})
