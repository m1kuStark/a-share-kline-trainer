import { version } from '../../package.json'
import skill from '../../skills/formula-migration/SKILL.md?raw'
import { ENGINE_FUNCTION_NAMES } from './formula-engine/capabilities'
import { IMPLEMENTED_FINANCE_IDS } from './formula-engine/financeIds'

// A static payload, deliberately independent of the active editor, formula library and data source.
const rules = skill.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').trim()
export const migrationPrompt = `目标：K 线训练器 v${version} · 新建公式

${rules}

## 本版本能力清单

引擎已登记的函数名（不代表每种参数、数据或绘图都可用，限制以以上规则为准）：
${ENGINE_FUNCTION_NAMES.join(', ')}

除按证券号段判断的 FINANCE(3) 外，已实现的本机快照编号：
${IMPLEMENTED_FINANCE_IDS.join(', ')}

请按上述规则处理以下内容。首块给本证券独立版，未核实的外部数据及其下游输出列入增强清单，不能削减单条信号的条件。发送前对照每条源输出：VOLSTICK、COLORSTICK、STICK 是已支持的输出修饰符，不能漏掉；核对叠画顺序、量纲、NODRAW 和原色。检查变窗：逐柱变化的偏移和统计长度用对应 DYN 函数，固定周期不改。复查异常日期：保留原数值，不猜日期。可在源码前注明来源平台、周期和参数。
原公式源码：
`
