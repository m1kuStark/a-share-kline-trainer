/**
 * V14-FORMULA-10：公式源码里的通达信专有数据调用检出（纯计算、提示级）。
 *
 * 只回答「哪一行、哪个写法、为什么不生效、可以删掉或注释掉」；不改源码、不写公式库、不拦截预览按钮。
 *
 * 通用规则（不实现就会误报或漏报）：
 *  1. 整名精确匹配（大小写不敏感），不做子串匹配——自创变量名与输出名不得误报。
 *  2. 注释内一律不报：`//` 行注释与 `{}` 块注释（与词法器同口径）。
 *  3. 字符串内只识别跨品种引用形状（代码 + `$` + 字段，可带市场前缀），其余字符串内容不扫。
 *  4. FINANCE 只在第一个实参是字面编号时判定编号；表达式实参按「无法判定」提示，不猜值。
 *  5. 名单动态读引擎实现集（activeProprietaryEntries），不硬编码快照。
 *
 * 位置用一基行号/列号与源码偏移（UTF-16），供编辑器按行/区间标注与点击定位。
 * 扫描对未闭合的注释、字符串与括号保持容错：用户边写边看提示时源码往往不完整。
 */
import { crossSymbolFields } from './marketContext';
import { activeProprietaryEntries, DERIVED_FINANCE_IDS, IMPLEMENTED_FINANCE_IDS, type ProprietaryCategory } from './proprietaryDataLists';

export interface ProprietaryFinding {
  /** 触发写法（函数名、FINANCE(n) 或带引号的跨品种引用）。 */
  name: string;
  category: ProprietaryCategory;
  /** 一基行号。 */
  line: number;
  /** 一基列号。 */
  column: number;
  /** 源码偏移（UTF-16），可直接用于编辑器区间标注。 */
  from: number;
  to: number;
  /** 人话提示：这一行不生效、可以删掉或注释掉、为什么。 */
  message: string;
}

export interface ProprietaryScanOptions {
  /** 视为已实现的 FINANCE 编号；缺省用本机财务快照已核对的编号 + 引擎派生编号。 */
  financeIds?: readonly number[];
  /** 视为已实现的函数名；缺省读引擎派发表（实现落地后对应名字自动不再提示）。 */
  implementedNames?: readonly string[];
}

const IDENT_START = /[\p{L}_]/u;
const IDENT_PART = /[\p{L}\p{N}_]/u;
const CROSS_SYMBOL = /^(?:(SZ|SH|BJ))?(\d{6})\$(.+)$/i;

function messageOf(name: string, category: ProprietaryCategory, detail: string): string {
  switch (category) {
    case 'paid-finance':
      return `${name} 是通达信专业财务数据（${detail}），K 线训练器不提供；这一行不生效，可以删掉或注释掉。`;
    case 'block-attribute':
      return `${name} 取通达信板块属性（${detail}），K 线训练器不提供；这一行不生效，可以删掉或注释掉。`;
    case 'cross-sectional':
      return `${name} 属于通达信横向统计（${detail}），K 线训练器不提供；这一行不生效，可以删掉或注释掉。`;
    case 'index-breadth':
      return `${name} 取指数涨跌家数（${detail}），K 线训练器不提供；这一行不生效，可以删掉或注释掉。`;
    case 'market-index':
      return `${name} 取大盘指数行情（${detail}）；这一行不生效，可以删掉或注释掉，或改用本品种量价。`;
    case 'cross-symbol-indicator':
      return `${name} 取另一只品种的指标或代码（${detail}），K 线训练器不提供；这一行不生效，可以删掉或注释掉。`;
    case 'finance-id':
      return `${name} 的编号未实现：本机财务数据没有这一项，K 线训练器不提供；这一行不生效，可以删掉或注释掉（不要改成别的编号）。`;
    case 'finance-dynamic-id':
      return `FINANCE 的编号不是固定数字，K 线训练器无法判断它取哪项数据；请改成固定编号，或删掉这一行。`;
    case 'cross-symbol-field':
      return `跨品种引用 ${name} 的字段本训练器未实现（${detail}）；这一行不生效，可以删掉或注释掉。`;
  }
}

/** 扫描源码，返回按位置排序的专有数据检出项。永不抛错。 */
export function scanProprietaryData(source: string, options: ProprietaryScanOptions = {}): ProprietaryFinding[] {
  const financeIds = new Set<number>([...(options.financeIds ?? IMPLEMENTED_FINANCE_IDS), ...DERIVED_FINANCE_IDS]);
  const entries = new Map(activeProprietaryEntries(options.implementedNames).map(entry => [entry.name.toUpperCase(), entry]));
  const findings: ProprietaryFinding[] = [];

  let index = 0;
  let line = 1;
  let column = 1;
  const advance = (count = 1): void => {
    for (let i = 0; i < count && index < source.length; i++) {
      if (source[index] === '\n') { line++; column = 1; } else { column++; }
      index++;
    }
  };
  const push = (name: string, category: ProprietaryCategory, detail: string, from: number, to: number, atLine: number, atColumn: number): void => {
    findings.push({ name, category, line: atLine, column: atColumn, from, to, message: messageOf(name, category, detail) });
  };

  while (index < source.length) {
    const char = source[index];

    // 行注释：与词法器一致，跳到行尾（不吞换行）。
    if (char === '/' && source[index + 1] === '/') {
      while (index < source.length && source[index] !== '\n') advance();
      continue;
    }
    // 块注释：与词法器一致；未闭合时跳到源码末尾（容错，不抛错）。
    if (char === '{') {
      advance();
      while (index < source.length && source[index] !== '}') advance();
      if (index < source.length) advance();
      continue;
    }
    if (char === '"' || char === "'") {
      const quote = char;
      const from = index;
      const atLine = line;
      const atColumn = column;
      advance();
      let value = '';
      while (index < source.length && source[index] !== quote) {
        if (source[index] === '\\') { advance(2); continue; }
        value += source[index];
        advance();
      }
      if (index < source.length) advance();
      // 官方要求跨品种引用加双引号；单引号串不扫。
      if (quote === '"') {
        const match = CROSS_SYMBOL.exec(value);
        if (match && !crossSymbolFields[match[3].toUpperCase()]) {
          const label = `"${match[1] ? match[1].toUpperCase() : ''}${match[2]}$${match[3]}"`;
          push(label, 'cross-symbol-field', '官方支持 OPEN/HIGH/LOW/CLOSE/VOL/AMOUNT/VOLINSTK 与指标输出线，本训练器只实现行情字段', from, index, atLine, atColumn);
        }
      }
      continue;
    }
    if (IDENT_START.test(char)) {
      const from = index;
      const atLine = line;
      const atColumn = column;
      let name = '';
      while (index < source.length && IDENT_PART.test(source[index])) { name += source[index]; advance(); }
      const upper = name.toUpperCase();
      const entry = entries.get(upper);
      if (entry) {
        push(name, entry.category, entry.detail, from, index, atLine, atColumn);
        continue;
      }
      if (upper !== 'FINANCE') continue;
      let probe = index;
      while (probe < source.length && /\s/.test(source[probe])) probe++;
      if (source[probe] !== '(') continue;
      let cursor = probe + 1;
      let depth = 1;
      let argument = '';
      while (cursor < source.length) {
        const current = source[cursor];
        if (current === '(') depth++;
        else if (current === ')') { depth--; if (depth === 0) break; }
        else if (current === ',' && depth === 1) break;
        argument += current;
        cursor++;
      }
      const to = cursor < source.length && source[cursor] === ')' ? cursor + 1 : cursor;
      const trimmed = argument.trim();
      if (/^\d+$/.test(trimmed)) {
        const id = Number(trimmed);
        if (!financeIds.has(id)) push(`FINANCE(${id})`, 'finance-id', '', from, to, atLine, atColumn);
      } else {
        push('FINANCE(表达式)', 'finance-dynamic-id', '', from, to, atLine, atColumn);
      }
      continue;
    }
    advance();
  }

  return findings.sort((a, b) => a.from - b.from);
}
