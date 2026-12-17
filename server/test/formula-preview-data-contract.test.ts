import Fastify, { type FastifyInstance } from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { registerApi } from '../src/api.js'
import { migrateDatabase } from '../src/db.js'
import type { AppConfig } from '../src/config.js'

// V14-PREVIEW-02 独立预览取数契约（RED 先行）。
// 用户 2026-12-06 拍板：独立预览任何时候都可用（含随机/盲训进行中）、要日线+周线+月线、
// 行情覆盖该股全部历史。训练页预览与挂图路径仍只许用当前训练已披露行情。
// 期望值由本文件按契约独立推导（周键＝该周周一、月键＝YYYY-MM），不从实现反推。

const CODE = '600519'
const SYMBOL = 'sh600519'
const BAR_COUNT = 30

/** 四个价分别可区分（收盘价＝price）：周/月的开高低收聚合边界才能被断言锁住 */
function dayRecord(date: number, price: number): Buffer {
  const buffer = Buffer.alloc(32)
  buffer.writeInt32LE(date, 0)
  buffer.writeInt32LE(Math.round((price - 0.5) * 100), 4)
  buffer.writeInt32LE(Math.round((price + 1) * 100), 8)
  buffer.writeInt32LE(Math.round((price - 1) * 100), 12)
  buffer.writeInt32LE(Math.round(price * 100), 16)
  buffer.writeFloatLE(price * 100, 20)
  // 成交量与成交额取不同的值：夹具不能让「量」维度出现盲区（成交额＝price×100，成交量另给一套值）
  buffer.writeInt32LE(Math.round(price * 100) + 1000, 24)
  return buffer
}

/** 30 个工作日：2020-01-02（周四）起，跨 7 个自然周与 2 个自然月 */
function fixtureDates(): string[] {
  const dates: string[] = []
  const cursor = new Date(Date.UTC(2020, 0, 2))
  while (dates.length < BAR_COUNT) {
    const day = cursor.getUTCDay()
    if (day !== 0 && day !== 6) dates.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return dates
}

/** 契约口径：周键＝该交易日所在周的周一 */
function weekKey(date: string): string {
  const day = new Date(date + 'T00:00:00Z')
  const offset = (day.getUTCDay() + 6) % 7
  day.setUTCDate(day.getUTCDate() - offset)
  return day.toISOString().slice(0, 10)
}

/** 契约口径：月键＝YYYY-MM */
function monthKey(date: string): string {
  return date.slice(0, 7)
}

async function createFixture(): Promise<{ root: string; dates: string[] }> {
  const root = await mkdtemp(join(tmpdir(), 'tdx-preview-'))
  await mkdir(join(root, 'vipdoc', 'sh', 'lday'), { recursive: true })
  await mkdir(join(root, 'T0002', 'hq_cache'), { recursive: true })
  const dates = fixtureDates()
  await writeFile(join(root, 'vipdoc', 'sh', 'lday', SYMBOL + '.day'), Buffer.concat(
    dates.map((date, index) => dayRecord(Number(date.replaceAll('-', '')), 10 + index)),
  ))
  // 空权息文件：记录数 0 的合法 gbbq（只需目录可读，无权息事件）
  const gbbq = Buffer.alloc(4)
  gbbq.writeUInt32LE(0, 0)
  await writeFile(join(root, 'T0002', 'hq_cache', 'gbbq'), gbbq)
  return { root, dates }
}

/** prepare 在注册 API 之前改库（夹具需要预置权息缓存时用）；不给则按空权息口径。 */
async function withApp(
  run: (context: { app: FastifyInstance; dates: string[]; database: DatabaseSync; root: string }) => Promise<void>,
  prepare?: (context: { database: DatabaseSync; root: string }) => Promise<void>,
): Promise<void> {
  const { root, dates } = await createFixture()
  const database = new DatabaseSync(':memory:')
  migrateDatabase(database)
  if (prepare) await prepare({ database, root })
  const app = Fastify()
  const config: AppConfig = { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: root }
  await registerApi(app, config, database)
  try {
    await run({ app, dates })
  } finally {
    await app.close()
    database.close()
    await rm(root, { recursive: true, force: true })
  }
}

/** 起一局进行中的训练（训练页路径的对照基准） */
async function startTraining(app: FastifyInstance, dates: string[]): Promise<{ id: number; currentDate: string }> {
  const response = await app.inject({
    method: 'POST', url: '/api/trainings',
    payload: { tier: '1M', code: CODE, start_date: dates[0], initial_cash: 1_000_000 },
  })
  expect(response.statusCode).toBe(201)
  return response.json().training
}

it('independent preview covers the whole daily history and reports any truncation', async () => {
  await withApp(async ({ app, dates }) => {
    const response = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:CLOSE;' } })
    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.ok).toBe(true)
    expect(body.axis.dates).toEqual(dates)
    expect(body.axis.count).toBe(BAR_COUNT)
    expect(body.axis.totalBars).toBe(BAR_COUNT)
    expect(body.axis.truncated).toBe(false)
    expect(body.axis.firstDate).toBe(dates[0])
    expect(body.axis.lastDate).toBe(dates.at(-1))
    expect(body.outputs[0].data).toHaveLength(BAR_COUNT)
    // 紧凑响应：日期轴＋数值数组，没有「每根一个对象」，也不夹带 OHLCV
    expect(body).not.toHaveProperty('bars')
    expect(Object.keys(body.axis).sort()).toEqual(['count', 'dates', 'firstDate', 'lastDate', 'totalBars', 'truncated'])
    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('"open"')
    expect(serialized).not.toContain('"volume"')
    // 显式窗口必须自报截断，不得静默截断
    const windowed = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:CLOSE;', limit: 5 } })
    expect(windowed.statusCode).toBe(200)
    const win = windowed.json()
    expect(win.axis.dates).toEqual(dates.slice(-5))
    expect(win.axis.count).toBe(5)
    expect(win.axis.totalBars).toBe(BAR_COUNT)
    expect(win.axis.truncated).toBe(true)
    // 同一口径在 dataSource 里再给一次（总根数与是否截断不得只在轴上出现）
    expect(win.dataSource.kind).toBe('tdx-independent')
    expect(win.dataSource.totalBars).toBe(BAR_COUNT)
    expect(win.dataSource.returnedBars).toBe(5)
    expect(win.dataSource.truncated).toBe(true)
    expect(body.dataSource.totalBars).toBe(BAR_COUNT)
    expect(body.dataSource.truncated).toBe(false)
  })
})

it('independent preview supports daily weekly and monthly periods from the same day file', async () => {
  await withApp(async ({ app, dates }) => {
    const weekly = [...new Set(dates.map(weekKey))]
    const monthly = [...new Set(dates.map(monthKey))]
    for (const [timeframe, expected] of [['1D', dates], ['1W', weekly], ['1M', monthly]] as const) {
      const response = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:CLOSE;', timeframe } })
      expect(response.statusCode, timeframe).toBe(200)
      const body = response.json()
      expect(body.dataSource.timeframe, timeframe).toBe(timeframe)
      expect(body.axis.dates, timeframe).toEqual(expected)
      expect(body.axis.totalBars, timeframe).toBe(expected.length)
      expect(body.axis.truncated, timeframe).toBe(false)
      expect(body.outputs[0].data, timeframe).toHaveLength(expected.length)
    }
  })
})

it('independent preview stays available while a training is running', async () => {
  await withApp(async ({ app, dates }) => {
    const training = await startTraining(app, dates)
    expect(training.currentDate).toBe(dates[0])
    const preview = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:CLOSE;' } })
    expect(preview.statusCode).toBe(200)
    // 覆盖该股全部历史（含训练尚未披露的未来段）：独立预览不回落已披露行情
    expect(preview.json().axis.dates).toEqual(dates)
    const quote = await app.inject({ method: 'GET', url: `/api/kline/${CODE}?scope=independent` })
    expect(quote.statusCode).toBe(200)
    expect(quote.json().bars.map((bar: { date: string }) => bar.date)).toEqual(dates)
  })
})

it('preview axis and independent quotes share the same date keys per period', async () => {
  await withApp(async ({ app }) => {
    for (const timeframe of ['1D', '1W', '1M']) {
      const preview = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:CLOSE;', timeframe } })
      const quote = await app.inject({ method: 'GET', url: `/api/kline/${CODE}?scope=independent&tf=${timeframe}` })
      expect(preview.statusCode, timeframe).toBe(200)
      expect(quote.statusCode, timeframe).toBe(200)
      expect(preview.json().axis.dates, timeframe).toEqual(quote.json().bars.map((bar: { date: string }) => bar.date))
    }
  })
})

it('training page preview and raw quote routes keep the disclosed-history guard', async () => {
  await withApp(async ({ app, dates }) => {
    const training = await startTraining(app, dates)
    // 训练上下文：只用当前训练已披露的行情
    const trainingPreview = await app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { trainingId: training.id, source: 'C:CLOSE;' } })
    expect(trainingPreview.statusCode).toBe(200)
    expect(trainingPreview.json().bars.map((bar: { date: string }) => bar.date)).toEqual([dates[0]])
    // 独立证券的既有口径不变：运行中 409；非日线 400
    const independent = await app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { code: CODE, source: 'C:CLOSE;' } })
    expect(independent.statusCode).toBe(409)
    const weekly = await app.inject({ method: 'POST', url: '/api/formulas/evaluate', payload: { code: CODE, timeframe: '1W', source: 'C:CLOSE;' } })
    expect(weekly.statusCode).toBe(400)
    expect((await app.inject({ method: 'GET', url: `/api/kline/${CODE}` })).statusCode).toBe(409)
    expect((await app.inject({ method: 'GET', url: `/api/formulas/context?code=${CODE}` })).statusCode).toBe(409)
  })
})

it('weekly and monthly preview bars keep their period end trading day for calendar fields', async () => {
  await withApp(async ({ app, dates }) => {
    // 契约口径：周柱的柱末交易日＝该周最后一个交易日；月柱＝该月最后一个交易日（按夹具日期独立推导）
    const periodEndDates = (key: (date: string) => string): number[] => {
      const groups = new Map<string, string[]>()
      for (const date of dates) {
        const groupKey = key(date)
        groups.set(groupKey, [...(groups.get(groupKey) ?? []), date])
      }
      return [...groups.values()].map(group => Number(group.at(-1)!.replaceAll('-', '')) - 19000000)
    }
    for (const [timeframe, key] of [['1W', weekKey], ['1M', monthKey]] as const) {
      const response = await app.inject({
        method: 'POST', url: '/api/formulas/preview',
        payload: { code: CODE, source: 'DT:DATE;', timeframe, dialect: 'tdx-a-share-v1' },
      })
      expect(response.statusCode, timeframe).toBe(200)
      const body = response.json()
      expect(body.ok, timeframe).toBe(true)
      // 通达信方言的日期字段走柱末交易日：没有柱末交易日就没有日期字段，不许静默拿分组键顶替
      expect(body.outputs[0].data, timeframe).toEqual(periodEndDates(key))
    }
  })
})

it('weekly and monthly quotes group the same trading days as the daily file', async () => {
  await withApp(async ({ app }) => {
    type Bar = { date: string; open: number; high: number; low: number; close: number; volume: number }
    const dailyResponse = await app.inject({ method: 'GET', url: `/api/kline/${CODE}?scope=independent` })
    expect(dailyResponse.statusCode).toBe(200)
    const daily = dailyResponse.json().bars as Bar[]
    for (const [timeframe, key] of [['1W', weekKey], ['1M', monthKey]] as const) {
      const response = await app.inject({ method: 'GET', url: `/api/kline/${CODE}?scope=independent&tf=${timeframe}` })
      expect(response.statusCode, timeframe).toBe(200)
      const bars = response.json().bars as Bar[]
      const groups = new Map<string, Bar[]>()
      for (const bar of daily) groups.set(key(bar.date), [...(groups.get(key(bar.date)) ?? []), bar])
      // 分组键＝该周周一／该月 YYYY-MM，成员＝该组内的全部交易日
      expect(bars.map(bar => bar.date), timeframe).toEqual([...groups.keys()])
      bars.forEach(bar => {
        const members = groups.get(bar.date)!
        const label = timeframe + ' ' + bar.date
        expect(bar.open, label).toBe(members[0].open)
        expect(bar.high, label).toBe(Math.max(...members.map(member => member.high)))
        expect(bar.low, label).toBe(Math.min(...members.map(member => member.low)))
        expect(bar.close, label).toBe(members.at(-1)!.close)
        expect(bar.volume, label).toBe(members.reduce((sum, member) => sum + member.volume, 0))
      })
    }
  })
})

it('independent quote rejects a date window on weekly and monthly periods', async () => {
  await withApp(async ({ app, dates }) => {
    for (const timeframe of ['1W', '1M']) {
      const response = await app.inject({ method: 'GET', url: `/api/kline/${CODE}?scope=independent&tf=${timeframe}&from=${dates[0]}&to=${dates.at(-1)}` })
      expect(response.statusCode, timeframe).toBe(400)
      const body = response.json()
      // 错误文案必须说明原因：按日线截取后再聚合成周/月会产生只剩部分交易日的半根柱
      expect(body.error, timeframe).toContain('半根柱')
      expect(body.error, timeframe).toContain('日线')
    }
    // 日线仍允许 from/to 窗口
    const daily = await app.inject({ method: 'GET', url: `/api/kline/${CODE}?scope=independent&tf=1D&from=${dates[0]}&to=${dates.at(-1)}` })
    expect(daily.statusCode).toBe(200)
    expect(daily.json().bars.length).toBe(BAR_COUNT)
  })
})

it('independent quote reports window truncation under its own field name', async () => {
  await withApp(async ({ app, dates }) => {
    const full = await app.inject({ method: 'GET', url: `/api/kline/${CODE}?scope=independent` })
    expect(full.statusCode).toBe(200)
    const fullBody = full.json()
    expect(fullBody.totalBars).toBe(BAR_COUNT)
    expect(fullBody.returnedBars).toBe(BAR_COUNT)
    expect(fullBody.windowTruncated).toBe(false)
    // 截断字段改名后不得再与预览端的 truncated 同名
    expect(fullBody).not.toHaveProperty('truncated')
    const windowed = await app.inject({ method: 'GET', url: `/api/kline/${CODE}?scope=independent&from=${dates[6]}&to=${dates[20]}` })
    expect(windowed.statusCode).toBe(200)
    const body = windowed.json()
    expect(body.bars.map((bar: { date: string }) => bar.date)).toEqual(dates.slice(6, 21))
    expect(body.returnedBars).toBe(15)
    // totalBars 必须与返回序列同一复权口径（这里默认不复权）下的全量根数
    expect(body.totalBars).toBe(BAR_COUNT)
    expect(body.windowTruncated).toBe(true)
    expect(body).not.toHaveProperty('truncated')
  })
})

it('independent preview reports whether an explicit limit made a separate window', async () => {
  await withApp(async ({ app }) => {
    const full = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:CLOSE;' } })
    expect(full.statusCode).toBe(200)
    expect(full.json().dataSource.windowed).toBe(false)
    const limited = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:CLOSE;', limit: 10 } })
    expect(limited.statusCode).toBe(200)
    expect(limited.json().dataSource.windowed).toBe(true)
    expect(limited.json().dataSource.truncated).toBe(true)
    expect(limited.json().dataSource.totalBars).toBe(BAR_COUNT)
    // 显式 limit 是独立窗口重算：同一批日期的同一公式数值与全历史口径不可直接比较（暖机起点改变）
    const emaFull = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:EMA(CLOSE,12);' } })
    const emaWindow = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:EMA(CLOSE,12);', limit: 10 } })
    expect(emaFull.statusCode).toBe(200)
    expect(emaWindow.statusCode).toBe(200)
    expect(emaFull.json().outputs[0].data.length).toBe(BAR_COUNT)
    expect(emaWindow.json().outputs[0].data.length).toBe(10)
    expect(emaWindow.json().outputs[0].data).not.toEqual(emaFull.json().outputs[0].data.slice(-10))
  })
})

it('failed preview evaluation reports the data side truncation and returned bar count', async () => {
  await withApp(async ({ app }) => {
    const failed = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'X:UNKNOWNFUNC(1);' } })
    expect(failed.statusCode).toBe(200)
    const body = failed.json()
    expect(body.ok).toBe(false)
    // 失败分支的 axis 不得与 dataSource 自相矛盾：根数与截断状态都取数据侧
    expect(body.axis.count).toBe(BAR_COUNT)
    expect(body.axis.totalBars).toBe(BAR_COUNT)
    expect(body.axis.truncated).toBe(false)
    expect(body.dataSource.returnedBars).toBe(BAR_COUNT)
    expect(body.dataSource.truncated).toBe(false)
    const windowed = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'X:UNKNOWNFUNC(1);', limit: 5 } })
    expect(windowed.statusCode).toBe(200)
    const win = windowed.json()
    expect(win.ok).toBe(false)
    expect(win.axis.count).toBe(5)
    expect(win.axis.totalBars).toBe(BAR_COUNT)
    expect(win.axis.truncated).toBe(true)
    expect(win.dataSource.returnedBars).toBe(5)
    expect(win.dataSource.truncated).toBe(true)
  })
})

it('independent preview treats a limit that covers the whole history as the full history window', async () => {
  await withApp(async ({ app }) => {
    const full = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:CLOSE;' } })
    expect(full.statusCode).toBe(200)
    const fullBody = full.json()
    // limit 恰等于全量根数：没有真的裁短 → 不是窗口重算
    const covering = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:CLOSE;', limit: BAR_COUNT } })
    expect(covering.statusCode).toBe(200)
    const body = covering.json()
    expect(body.dataSource.windowed).toBe(false)
    expect(body.dataSource.truncated).toBe(false)
    expect(body.axis.truncated).toBe(false)
    expect(body.axis.count).toBe(BAR_COUNT)
    expect(body.axis.totalBars).toBe(BAR_COUNT)
    expect(body.axis.dates).toEqual(fullBody.axis.dates)
    expect(body.outputs[0].data).toEqual(fullBody.outputs[0].data)
    expect(body.dataSource.returnedBars).toBe(fullBody.dataSource.returnedBars)
    // 暖机指标也逐值相同：窗口没裁短 → 暖机起点没变
    const emaFull = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:EMA(CLOSE,12);' } })
    const emaCovering = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:EMA(CLOSE,12);', limit: BAR_COUNT } })
    expect(emaFull.statusCode).toBe(200)
    expect(emaCovering.statusCode).toBe(200)
    expect(emaCovering.json().outputs[0].data).toEqual(emaFull.json().outputs[0].data)
    // limit 大于全量根数同样不是窗口
    const over = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:CLOSE;', limit: BAR_COUNT + 100 } })
    expect(over.statusCode).toBe(200)
    const overBody = over.json()
    expect(overBody.dataSource.windowed).toBe(false)
    expect(overBody.dataSource.truncated).toBe(false)
    expect(overBody.outputs[0].data).toEqual(fullBody.outputs[0].data)
  })
})

it('failed preview evaluation reports an empty date axis beside the data side bar counts', async () => {
  await withApp(async ({ app }) => {
    const failed = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'X:UNKNOWNFUNC(1);' } })
    expect(failed.statusCode).toBe(200)
    const body = failed.json()
    expect(body.ok).toBe(false)
    // 失败分支没有求值点：日期轴为空，首末日期为 null
    expect(body.axis.dates).toEqual([])
    expect(body.axis.firstDate).toBeNull()
    expect(body.axis.lastDate).toBeNull()
    // 根数与截断状态取数据侧，不与同一响应的 dataSource 自相矛盾
    expect(body.axis.count).toBe(BAR_COUNT)
    expect(body.axis.totalBars).toBe(BAR_COUNT)
    expect(body.axis.truncated).toBe(false)
    expect(body.dataSource.returnedBars).toBe(BAR_COUNT)
    expect(body.dataSource.truncated).toBe(false)
  })
})
it('independent preview and independent quotes use the same forward-adjusted basis at the local last daily date', async () => {
  // V14-PREVIEW-MERGE-01（用户 2026-12-08 拍板）：独立预览与本机完整日线前复权同一基准——
  // 基准日＝本机该品种最后一根日线，主证券与公式引用的跨品种同理；不再有「未复权」口径。
  await withApp(async ({ app, dates }) => {
    const raw = (await app.inject({ method: 'GET', url: `/api/kline/${CODE}?scope=independent&adjust=raw` })).json()
    const forward = (await app.inject({ method: 'GET', url: `/api/kline/${CODE}?scope=independent` })).json()
    expect(forward.adjustmentMode, '独立行情默认前复权').toBe('forward')
    expect(raw.adjustmentMode).toBe('raw')
    expect(forward.bars.map((bar: { date: string }) => bar.date)).toEqual(raw.bars.map((bar: { date: string }) => bar.date))
    // 夹具：2020-01-15 一条 10 送 10（m=2、c=0）→ 该日之前的价按 0.5 缩放；该日及以后不变。
    const before = dates.filter(date => date < '2020-01-15')
    const after = dates.filter(date => date >= '2020-01-15')
    expect(before.length).toBeGreaterThan(0)
    expect(after.length).toBeGreaterThan(0)
    before.forEach((date, index) => {
      expect(forward.bars[index].date).toBe(date)
      expect(forward.bars[index].close, date).toBeCloseTo(raw.bars[index].close * 0.5, 6)
      expect(forward.bars[index].open, date).toBeCloseTo(raw.bars[index].open * 0.5, 6)
    })
    after.forEach(date => {
      const index = dates.indexOf(date)
      expect(forward.bars[index].date).toBe(date)
      expect(forward.bars[index].close, date).toBe(raw.bars[index].close)
    })
    // 末日之后的权息事件（2020-03-01）不得提前进入：基准日是本地最后一根日线（`dates.at(-1)`），不是无穷远。
    expect(dates.at(-1)! < '2020-03-01').toBe(true)
    expect(forward.bars.at(-1).close).toBe(raw.bars.at(-1).close)
    // 公式预览与行情同一价格基准：同一日期键上的 CLOSE 必须等于前复权收盘价。
    const preview = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'C:CLOSE;' } })
    expect(preview.statusCode).toBe(200)
    const body = preview.json()
    expect(body.ok).toBe(true)
    expect(body.axis.dates).toEqual(forward.bars.map((bar: { date: string }) => bar.date))
    expect(body.outputs[0].data).toEqual(forward.bars.map((bar: { close: number }) => bar.close))
  }, async ({ database, root }) => {
    // 预置「缓存已与 gbbq 同步」的指纹，避免首次刷新用空 gbbq 把夹具权息删掉。
    const gbbq = await stat(join(root, 'T0002', 'hq_cache', 'gbbq'))
    database.prepare("INSERT INTO cache_meta (key, value) VALUES ('gbbq_fingerprint', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(`${gbbq.size}:${gbbq.mtime.toISOString()}`)
    const insert = database.prepare('INSERT INTO adj_factors (market, code, date, dividend, rights_price, bonus_shares, rights_shares, m, c) VALUES (?,?,?,?,?,?,?,?,?)')
    insert.run('sh', CODE, '2020-01-15', 0, 0, 10, 0, 2, 0)
    insert.run('sh', CODE, '2020-03-01', 0, 0, 30, 0, 4, 0)
  })
})
it('independent preview applies each symbol own forward basis to formula-referenced symbols', async () => {
  // V14-PREVIEW-MERGE-01：跨品种引用也必须与本品种同链前复权，且基准日各取自己最后一根日线。
  const OTHER = '600520'
  await withApp(async ({ app, dates }) => {
    const otherRaw = (await app.inject({ method: 'GET', url: `/api/kline/${OTHER}?scope=independent&adjust=raw` })).json()
    const otherForward = (await app.inject({ method: 'GET', url: `/api/kline/${OTHER}?scope=independent` })).json()
    expect(otherForward.bars.map((bar: { date: string }) => bar.date)).toEqual(dates)
    // 该品种自己的权息在 2020-01-16：之前折半，之后不变（与主证券 01-15 的事件不是同一天）。
    const index = dates.indexOf('2020-01-16')
    expect(index).toBeGreaterThan(0)
    expect(otherForward.bars[0].close).toBeCloseTo(otherRaw.bars[0].close * 0.5, 6)
    expect(otherForward.bars[index].close).toBe(otherRaw.bars[index].close)
    const preview = await app.inject({ method: 'POST', url: '/api/formulas/preview', payload: { code: CODE, source: 'X:"SH' + OTHER + '$CLOSE";' } })
    expect(preview.statusCode).toBe(200)
    const body = preview.json()
    expect(body.ok).toBe(true)
    // 跨品种取值＝该品种自己的前复权收盘价（不是主证券的基准、也不是未复权价）
    expect(body.outputs[0].data).toEqual(otherForward.bars.map((bar: { close: number }) => bar.close))
    expect(body.outputs[0].data[0]).toBeCloseTo(otherRaw.bars[0].close * 0.5, 6)
  }, async ({ database, root }) => {
    const days = fixtureDates()
    await writeFile(join(root, 'vipdoc', 'sh', 'lday', 'sh' + OTHER + '.day'), Buffer.concat(
      days.map((date, position) => dayRecord(Number(date.replaceAll('-', '')), 20 + position)),
    ))
    const gbbq = await stat(join(root, 'T0002', 'hq_cache', 'gbbq'))
    database.prepare("INSERT INTO cache_meta (key, value) VALUES ('gbbq_fingerprint', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(`${gbbq.size}:${gbbq.mtime.toISOString()}`)
    const insert = database.prepare('INSERT INTO adj_factors (market, code, date, dividend, rights_price, bonus_shares, rights_shares, m, c) VALUES (?,?,?,?,?,?,?,?,?)')
    insert.run('sh', CODE, '2020-01-15', 0, 0, 10, 0, 2, 0)
    insert.run('sh', OTHER, '2020-01-16', 0, 0, 10, 0, 2, 0)
  })
})
