import Fastify from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { migrateDatabase } from '../src/db.js'
import { registerFormulaRoutes } from '../src/formulas/api.js'
import { FormulaEngine } from '../../web/src/formula-engine/FormulaEngine'
import { evaluateFormulaChart } from '../../web/src/formulaIndicators'
import { formulaPaneNotices } from '../../web/src/formulaStudio'
import type { FormulaView } from '../../web/src/api'

// V14-FORMULA-10「不阻断预览」契约：含本机取不到的专有数据调用的公式，
// 预览按行提示不支持、这些行留空，其余语句照常求值出图（不再整体报错）。
// 夹具全部为合成行情与合成公式，不含任何本机私有公式名、源码或自创变量名。

const dialect = 'tdx-a-share-v1' as const
const CLOSES = [10, 14, 22, 30]
const SOURCE = [
  'MA2:MA(CLOSE,2);',        // 第 1 行：正常语句
  'ADV:HY_INDEXADV;',        // 第 2 行：专有数据名单（本机取不到）
  'SUMX:INSUM(1,2,3);',      // 第 3 行：专有数据名单（本机取不到）
  'FIN:FINANCE(999);',       // 第 4 行：编号未实现
  'XS:"399005$KDJ.K";',      // 第 5 行：跨品种字段未实现
  'CLOSE2:CLOSE*2;',         // 第 6 行：正常语句
].join('\n')

const engineBars = CLOSES.map((close, i) => ({
  timestamp: new Date(2026, 10, 2 + i).getTime(),
  open: close, high: close, low: close, close, volume: 1,
}))
const chartBars = CLOSES.map((close, i) => ({
  date: `2026-11-0${i + 2}`, open: close, high: close, low: close, close, volume: 1, amount: close * 100,
}))

/** 逐行提示：名字与一基行号必须与源码一致。 */
const EXPECTED_UNSUPPORTED = [
  ['HY_INDEXADV', 2],
  ['INSUM', 3],
  ['FINANCE(999)', 4],
  ['"399005$KDJ.K"', 5],
] as const

it('引擎层：专有数据调用按行提示并留空，其余语句照常求值', () => {
  const result = new FormulaEngine().evaluate(SOURCE, engineBars, { dialect })
  expect(result.outputs.map(output => output.name)).toEqual(['MA2', 'ADV', 'SUMX', 'FIN', 'XS', 'CLOSE2'])
  expect(result.outputs.find(output => output.name === 'MA2')?.data).toEqual([NaN, 12, 18, 26])
  expect(result.outputs.find(output => output.name === 'CLOSE2')?.data).toEqual([20, 28, 44, 60])
  for (const name of ['ADV', 'SUMX', 'FIN', 'XS']) {
    expect(result.outputs.find(output => output.name === name)?.data.every(value => Number.isNaN(value)), name).toBe(true)
  }
  expect(result.unsupported?.map(item => [item.name, item.line])).toEqual(EXPECTED_UNSUPPORTED.map(([name, line]) => [name, line]))
  // 不返回假值：这些行只留空，不产生任何数值。
  expect(result.unsupported?.every(item => item.reason.length > 0)).toBe(true)
})

it('训练图挂载：公式不再整体报错，按行提示进 warnings，其余输出线照常渲染', () => {
  const formula = { id: 1, name: 'NONBLOCK', source: SOURCE, enabled: true, placement: 'sub', parameters: [], dialect } as unknown as FormulaView
  const [render] = evaluateFormulaChart({ bars: chartBars, timeframe: '1D', formulas: [formula], contextMode: 'standalone' })
  expect(render.error).toBeNull()
  expect(render.lines.map(line => line.name)).toEqual(['MA2', 'ADV', 'SUMX', 'FIN', 'XS', 'CLOSE2'])
  expect(render.lines.find(line => line.name === 'CLOSE2')?.points.map(point => point.value)).toEqual([20, 28, 44, 60])
  const notes = render.warnings.join('；')
  for (const [name, line] of EXPECTED_UNSUPPORTED) {
    expect(notes, name).toContain(`第 ${line} 行`)
    expect(notes, name).toContain(name)
  }
  // 原始按行诊断随渲染下发（界面按行定位用），不靠解析文案。
  expect(render.unsupported?.map(item => [item.name, item.line])).toEqual(EXPECTED_UNSUPPORTED.map(([name, line]) => [name, line]))
})

it('训练图窗格提示：出图但不生效的公式留常驻按行提示；求值失败的公式不重复出提示', () => {
  const formula = { id: 1, name: 'NONBLOCK', source: SOURCE, enabled: true, placement: 'sub', parameters: [], dialect } as unknown as FormulaView
  const [render] = evaluateFormulaChart({ bars: chartBars, timeframe: '1D', formulas: [formula], contextMode: 'standalone' })
  const notices = formulaPaneNotices([{ pane: 'sub', slot: 0, formulaId: 1 }], [render])
  expect(notices).toHaveLength(1)
  expect(notices[0].text).toContain('副图 1')
  expect(notices[0].text).toContain('有 4 行不生效')
  for (const [name, line] of EXPECTED_UNSUPPORTED) {
    expect(notices[0].text, name).toContain(name)
    expect(notices[0].text, name).toContain(`第 ${line} 行`)
  }
  // 提示必须写明「可以删掉或注释掉」，否则用户只会看到线没了。
  expect(notices[0].text).toContain('可以删掉或注释掉')
  // 求值失败的公式由失败提示承担（formulaPaneFailures），不得再出一条「不生效」提示。
  const broken = { id: 2, name: 'BROKEN', source: 'A:NOT_A_TDX_FUNCTION(1);', enabled: true, placement: 'sub', parameters: [], dialect } as unknown as FormulaView
  const [failed] = evaluateFormulaChart({ bars: chartBars, timeframe: '1D', formulas: [broken], contextMode: 'standalone' })
  expect(failed.error).toContain('求值失败')
  expect(formulaPaneNotices([{ pane: 'sub', slot: 1, formulaId: 2 }], [failed])).toEqual([])
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'v14-formula-nonblocking-'))
  const dir = join(root, 'vipdoc', 'sh', 'lday')
  await mkdir(dir, { recursive: true })
  const bytes = Buffer.alloc(CLOSES.length * 32)
  CLOSES.forEach((close, i) => {
    const offset = i * 32
    bytes.writeInt32LE(20261102 + i, offset)
    for (const field of [4, 8, 12, 16]) bytes.writeInt32LE(close * 100, offset + field)
    bytes.writeFloatLE(10000, offset + 20)
    bytes.writeInt32LE(1000, offset + 24)
  })
  await writeFile(join(dir, 'sh600519.day'), bytes)
  const databasePath = join(root, 'independent.sqlite')
  const config = { host: '127.0.0.1', port: 0, databasePath, tdxRoot: root }
  const database = new DatabaseSync(databasePath)
  migrateDatabase(database)
  const app = Fastify()
  registerFormulaRoutes(app, config, database)
  const { lastInsertRowid } = database.prepare(`INSERT INTO trainings
    (tier,code,name,market,start_date,planned_end,status,blind,adjust_mode,initial_cash,created_at,current_date,current_close,current_phase,clock_mode)
    VALUES ('1M','600519','合成台架','sh','2026-11-02','2026-12-02','running',1,'none',100000,'2026-11-02T00:00:00Z','2026-11-05',30,'close','open_close')`).run()
  return {
    app, database, trainingId: Number(lastInsertRowid),
    async close() { await app.close(); database.close(); await rm(root, { recursive: true, force: true }) },
  }
}

it('独立预览路径：/api/formulas/preview 按行提示并照常出数出图', async () => {
  const f = await fixture()
  try {
    const response = await f.app.inject({
      method: 'POST', url: '/api/formulas/preview',
      payload: { code: '600519', source: SOURCE, timeframe: '1D', dialect },
    })
    expect(response.statusCode, response.body).toBe(200)
    const body = response.json()
    expect(body.ok).toBe(true)
    expect(body.outputs.find((line: { name: string }) => line.name === 'CLOSE2')?.data).toEqual([20, 28, 44, 60])
    for (const name of ['ADV', 'SUMX', 'FIN', 'XS']) {
      expect(body.outputs.find((line: { name: string }) => line.name === name)?.data, name).toEqual([null, null, null, null])
    }
    const notes = body.warnings.join('；')
    for (const [name, line] of EXPECTED_UNSUPPORTED) {
      expect(notes, name).toContain(`第 ${line} 行`)
      expect(notes, name).toContain(name)
    }
    // 依赖报告仍如实列出这些缺项（unsupported），不因不阻断而消失。
    for (const name of ['HY_INDEXADV', 'INSUM']) {
      expect(body.dependencies.items.find((item: { field: string }) => item.field === name)?.state, name).toBe('unsupported')
    }
    // 原始按行诊断随响应下发：独立预览悬浮窗按行展示用。
    expect(body.unsupported.map((item: { name: string; line: number }) => [item.name, item.line]))
      .toEqual(EXPECTED_UNSUPPORTED.map(([name, line]) => [name, line]))
    expect(body.unsupported.every((item: { reason: string; column: number | null }) => item.reason.length > 0 && item.column !== null)).toBe(true)
  } finally { await f.close() }
})

it('训练页预览路径：/api/formulas/evaluate（trainingId）同样不阻断', async () => {
  const f = await fixture()
  try {
    const response = await f.app.inject({
      method: 'POST', url: '/api/formulas/evaluate',
      payload: { source: SOURCE, trainingId: f.trainingId, limit: 10, dialect },
    })
    expect(response.statusCode, response.body).toBe(200)
    const body = response.json()
    expect(body.ok).toBe(true)
    expect(body.outputs.find((line: { name: string }) => line.name === 'CLOSE2')?.data).toEqual([20, 28, 44, 60])
    const notes = body.warnings.join('；')
    for (const [name, line] of EXPECTED_UNSUPPORTED) {
      expect(notes, name).toContain(`第 ${line} 行`)
      expect(notes, name).toContain(name)
    }
    expect(body.unsupported.map((item: { name: string; line: number }) => [item.name, item.line]))
      .toEqual(EXPECTED_UNSUPPORTED.map(([name, line]) => [name, line]))
  } finally { await f.close() }
})

it('拼写错误仍整体报错：未知函数不属专有数据名单，不得被静默留空', async () => {
  expect(() => new FormulaEngine().evaluate('A:NOT_A_TDX_FUNCTION(1); B:CLOSE;', engineBars, { dialect })).toThrow(/Unknown function/)
  // 语法错误同样不受影响。
  expect(() => new FormulaEngine().evaluate('A:MA(CLOSE,2)', engineBars, { dialect })).toThrow()
})

it('参数个数或类型错误仍整体报错：不得被「按行留空」吞掉', () => {
  const engine = new FormulaEngine()
  // FINANCE 实参个数不对、INBLOCK 板块名不是字符串字面量：都是写错了，不属「本机取不到」。
  expect(() => engine.evaluate('A:FINANCE(1,2);', engineBars, { dialect })).toThrow(/FINANCE expects 1 argument/)
  expect(() => engine.evaluate("A:INBLOCK(1);", engineBars, { dialect })).toThrow(/板块名字符串字面量/)
  // V14-FORMULA-CTX-01：证券上下文函数在没有上下文时改为按行留空（盲训/随机训练不披露身份）：
  // 不得整体报错，也不得因此给出任何可探测身份的值或文案。
  const blanked = engine.evaluate("A:NAMELIKE('贵');", engineBars, { dialect })
  expect(blanked.outputs[0].data.every(value => Number.isNaN(value))).toBe(true)
  const runtime = blanked.unsupported?.find(item => item.kind === 'runtime')
  expect(runtime?.reason).toMatch(/上下文/)
  expect(JSON.stringify(blanked)).not.toMatch(/贵/)
})
