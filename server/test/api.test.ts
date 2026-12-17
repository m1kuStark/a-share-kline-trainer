import Fastify from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 每个用例都做真实文件系统夹具（mkdtemp＋日线/gbbq 写入＋目录与权息扫描）＋十
// 余次 inject：单机串行约 0.4~0.7s，但全量套件 4 并行下真实 IO 的墙钟可被拉长
// 一个数量级，vitest 默认 5s 会随机击中不同用例（门禁两次分别击中 setup-api 与
// 本文件）。统一显式 20s 只是等待预算；所有断言语义不变。
import { registerApi } from '../src/api.js'
import { ensureRecordingNamespace, migrateDatabase } from '../src/db.js'
import type { AppConfig } from '../src/config.js'

const encryptedGbbqRecord = Buffer.from('9a7f1ae8eafde7194156de939ea709c237a8c90d0924e4d63f00000000', 'hex')

function dayRecord(date: number, open: number, high: number, low: number, close: number, amount: number, volume: number): Buffer {
  const buffer = Buffer.alloc(32)
  buffer.writeInt32LE(date, 0)
  buffer.writeInt32LE(Math.round(open * 100), 4)
  buffer.writeInt32LE(Math.round(high * 100), 8)
  buffer.writeInt32LE(Math.round(low * 100), 12)
  buffer.writeInt32LE(Math.round(close * 100), 16)
  buffer.writeFloatLE(amount, 20)
  buffer.writeInt32LE(volume, 24)
  return buffer
}

async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), 'tdx-api-'))
  await mkdir(join(root, 'vipdoc', 'sh', 'lday'), { recursive: true })
  await mkdir(join(root, 'T0002', 'hq_cache'), { recursive: true })
  await writeFile(join(root, 'vipdoc', 'sh', 'lday', 'sh600519.day'), Buffer.concat([
    dayRecord(20020724, 20, 22, 18, 21, 100, 10),
    dayRecord(20020725, 19, 21, 18, 20, 200, 20),
  ]))
  await writeFile(join(root, 'vipdoc', 'sh', 'lday', 'sh000300.day'), Buffer.concat([
    dayRecord(20260831, 4000, 4100, 3950, 4050, 300, 30),
    dayRecord(20260901, 4050, 4120, 4000, 4100, 400, 40),
  ]))
  const gbbq = Buffer.alloc(4 + encryptedGbbqRecord.length)
  gbbq.writeUInt32LE(1, 0)
  encryptedGbbqRecord.copy(gbbq, 4)
  await writeFile(join(root, 'T0002', 'hq_cache', 'gbbq'), gbbq)
  return root
}

async function createApp(root: string) {
  const database = new DatabaseSync(':memory:')
  migrateDatabase(database)
  const app = Fastify()
  const config: AppConfig = { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: root }
  await registerApi(app, config, database)
  return { app, database }
}

describe('market-data API', () => {
  it('returns forward-adjusted bars by default and raw bars on request', async () => {
    const root = await createFixture()
    const { app, database } = await createApp(root)
    try {
      const adjusted = await app.inject({ method: 'GET', url: '/api/kline/600519?from=2002-07-24&to=2002-07-25' })
      expect(adjusted.statusCode).toBe(200)
      const adjustedBody = adjusted.json()
      expect(adjustedBody.adjustmentMode).toBe('forward')
      expect(adjustedBody.bars[0].open).toBeCloseTo((20 - 0.8) / 1.1, 12)
      expect(adjustedBody.bars[1].open).toBe(19)

      const raw = await app.inject({ method: 'GET', url: '/api/kline/600519?adjust=raw' })
      expect(raw.statusCode).toBe(200)
      expect(raw.json()).toMatchObject({
        symbol: 'sh600519',
        adjustmentMode: 'raw',
        bars: [{ date: '2002-07-24', open: 20 }, { date: '2002-07-25', open: 19 }],
      })
    } finally {
      await app.close()
      database.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 20_000)

  it('reads a benchmark index using its explicit market symbol', async () => {
    const root = await createFixture()
    const { app, database } = await createApp(root)
    try {
      const response = await app.inject({ method: 'GET', url: '/api/kline/sh000300?tf=1W' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({
        symbol: 'sh000300',
        timeframe: '1W',
        bars: [{ date: '2026-08-31', open: 4000, high: 4120, low: 3950, close: 4100, amount: 700, volume: 70 }],
      })
    } finally {
      await app.close()
      database.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 20_000)

  it('rejects malformed and reversed date ranges with 400 instead of an internal error', async () => {
    const root = await createFixture()
    const { app, database } = await createApp(root)
    try {
      const malformed = await app.inject({ method: 'GET', url: '/api/kline/600519?from=2024-13-99' })
      expect(malformed.statusCode).toBe(400)
      expect(malformed.json().error).toContain('YYYY-MM-DD')

      const reversed = await app.inject({ method: 'GET', url: '/api/kline/600519?from=2024-02-01&to=2024-01-01' })
      expect(reversed.statusCode).toBe(400)
      expect(reversed.json().error).toContain('must not be after')
    } finally {
      await app.close()
      database.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 20_000)

  it('reports cached catalog and adjustment capabilities in the environment endpoint', async () => {
    const root = await createFixture()
    const { app, database } = await createApp(root)
    try {
      const response = await app.inject({ method: 'GET', url: '/api/env' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({
        stockCount: 1,
        dataCutoff: '2002-07-25',
        capabilities: { day: true, forwardAdjust: true, benchmark: true, catalogCache: true, training: true },
      })
      // PORT-01：launcher 块只有数字与原因枚举（无路径）；未回退时 fallback 字段为 null
      expect(response.json().launcher).toMatchObject({ port: 0, fallbackFrom: null, fallbackReason: null })
      expect(JSON.stringify(response.json().launcher)).not.toContain('\\')
    } finally {
      await app.close()
      database.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 20_000)

  it('returns a stable private recording namespace for each database instance', async () => {
    const root = await createFixture()
    const database = new DatabaseSync(':memory:')
    migrateDatabase(database)
    const app = Fastify()
    const config: AppConfig = { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: root }
    await registerApi(app, config, database)
    try {
      const first = await app.inject({ method: 'GET', url: '/api/env' })
      const second = await app.inject({ method: 'GET', url: '/api/env' })
      expect(first.statusCode).toBe(200)
      expect(first.json().recordingNamespace).toMatch(/^[a-f0-9-]{36}$/)
      expect(second.json().recordingNamespace).toBe(first.json().recordingNamespace)
    } finally {
      await app.close()
      database.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 20_000)

  it('preserves recording identity on restart and separates fresh databases', async () => {
    const root = await mkdtemp(join(tmpdir(), 'recording-identity-'))
    const path = join(root, 'trainer.sqlite')
    let database = new DatabaseSync(path)
    try {
      migrateDatabase(database)
      const namespace = ensureRecordingNamespace(database)
      database.close()
      database = new DatabaseSync(path)
      migrateDatabase(database)
      expect(ensureRecordingNamespace(database)).toBe(namespace)
      const fresh = new DatabaseSync(':memory:')
      try {
        migrateDatabase(fresh)
        expect(ensureRecordingNamespace(fresh)).not.toBe(namespace)
      } finally { fresh.close() }
    } finally {
      database.close()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('surfaces the PORT-01 fallback note fields when the launcher moved the default port', async () => {
    const root = await createFixture()
    const database = new DatabaseSync(':memory:')
    migrateDatabase(database)
    const app = Fastify()
    const config: AppConfig = {
      host: '127.0.0.1', port: 8789, databasePath: ':memory:', tdxRoot: root,
      portFallback: { from: 8787, reason: 'reserved' },
    }
    await registerApi(app, config, database)
    try {
      const response = await app.inject({ method: 'GET', url: '/api/env' })
      expect(response.statusCode).toBe(200)
      expect(response.json().launcher).toEqual({ port: 8789, fallbackFrom: 8787, fallbackReason: 'reserved' })
    } finally {
      await app.close()
      database.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 20_000)

  it('refreshes the in-memory catalog after a source day file changes', async () => {
    const root = await createFixture()
    const { app, database } = await createApp(root)
    const file = join(root, 'vipdoc', 'sh', 'lday', 'sh600519.day')
    try {
      const before = await app.inject({ method: 'GET', url: '/api/env' })
      expect(before.json()).toMatchObject({ dataCutoff: '2002-07-25' })

      const original = await import('node:fs/promises').then(({ readFile }) => readFile(file))
      await writeFile(file, Buffer.concat([original, dayRecord(20020726, 21, 23, 20, 22, 250, 25)]))
      const future = new Date(Date.now() + 5_000)
      await utimes(file, future, future)

      const after = await app.inject({ method: 'GET', url: '/api/env' })
      expect(after.json()).toMatchObject({ dataCutoff: '2002-07-26' })
      const stocks = await app.inject({ method: 'GET', url: '/api/stocks?q=600519' })
      expect(stocks.json()).toMatchObject({ items: [{ code: '600519', bars: 3 }] })
    } finally {
      await app.close()
      database.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 20_000)

  it('never serves future bars and closes raw kline while a training is running', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tdx-api-training-'))
    const directory = join(root, 'vipdoc', 'sh', 'lday')
    await mkdir(directory, { recursive: true })
    await mkdir(join(root, 'T0002', 'hq_cache'), { recursive: true })
    // 25 个工作日：2026-07-01 起，收盘 100 + index
    const dates: string[] = []
    const cursor = new Date('2026-07-01T00:00:00Z')
    while (dates.length < 25) {
      const weekday = cursor.getUTCDay()
      if (weekday !== 0 && weekday !== 6) dates.push(cursor.toISOString().slice(0, 10))
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }
    await writeFile(join(directory, 'sh600519.day'), Buffer.concat(dates.map((date, index) =>
      dayRecord(Number(date.replaceAll('-', '')), 100 + index, 100 + index, 100 + index, 100 + index, 1_000_000, 100_000),
    )))
    const gbbq = Buffer.alloc(4 + encryptedGbbqRecord.length)
    gbbq.writeUInt32LE(1, 0)
    encryptedGbbqRecord.copy(gbbq, 4)
    await writeFile(join(root, 'T0002', 'hq_cache', 'gbbq'), gbbq)

    const { app, database } = await createApp(root)
    try {
      const created = await app.inject({
        method: 'POST', url: '/api/trainings',
        payload: { tier: '1M', code: '600519', start_date: '2026-07-01', initial_cash: 1_000_000 },
      })
      expect(created.statusCode).toBe(201)
      const training = created.json().training
      expect(training.currentDate).toBe('2026-07-01')
      expect(training.plannedEnd).toBe('2026-08-01')

      const conflict = await app.inject({
        method: 'POST', url: '/api/trainings',
        payload: { tier: '1M', code: '600519', start_date: '2026-07-01' },
      })
      expect(conflict.statusCode).toBe(409)
      // 业务错误必须保留中文信息，不能被 Fastify 默认错误吞成 "Bad Request"
      expect(conflict.json().error).toBe('已有进行中的训练，请先结算或放弃')

      const badCash = await app.inject({
        method: 'POST', url: '/api/trainings',
        payload: { tier: '1M', code: '600519', start_date: '2026-07-01', initial_cash: 'abc' },
      })
      expect(badCash.statusCode).toBe(400)
      expect(badCash.json().error).toBe('初始资金必须是正数')

      const bought = await app.inject({
        method: 'POST', url: `/api/trainings/${training.id}/trade`,
        payload: { side: 'buy', weightPct: 50 },
      })
      expect(bought.statusCode).toBe(200)
      expect(bought.json().plan).toMatchObject({ side: 'buy', shares: 5_000, amount: 500_000 })

      for (let index = 0; index < 3; index += 1) {
        const advanced = await app.inject({ method: 'POST', url: `/api/trainings/${training.id}/next` })
        expect(advanced.statusCode).toBe(200)
      }
      const current = dates[3]
      const snapshot = await app.inject({ method: 'GET', url: '/api/trainings/active' })
      expect(snapshot.json().training.currentDate).toBe(current)

      for (const tf of ['1D', '1W', '1M']) {
        const bars = await app.inject({ method: 'GET', url: `/api/trainings/${training.id}/bars?tf=${tf}` })
        expect(bars.statusCode).toBe(200)
        const payload = bars.json()
        for (const bar of payload.bars) {
          expect(bar.date <= current).toBe(true)
        }
        expect(payload.bars.at(-1).date <= current).toBe(true)
      }

      // 训练进行中：原始行情接口关闭，前端拿不到任何全量数据
      const blocked = await app.inject({ method: 'GET', url: '/api/kline/600519?adjust=raw' })
      expect(blocked.statusCode).toBe(409)

      const settled = await app.inject({ method: 'POST', url: `/api/trainings/${training.id}/settle` })
      expect(settled.statusCode).toBe(200)
      expect(settled.json().training).toMatchObject({ status: 'settled', earlySettle: true, settleDate: current })

      // 结算后原始行情恢复（复盘数据在 M4 的 replay 接口收口）
      const reopened = await app.inject({ method: 'GET', url: '/api/kline/600519?adjust=raw' })
      expect(reopened.statusCode).toBe(200)

      const tradeAfterSettle = await app.inject({
        method: 'POST', url: `/api/trainings/${training.id}/trade`,
        payload: { side: 'buy', weightPct: 10 },
      })
      expect(tradeAfterSettle.statusCode).toBe(409)
    } finally {
      await app.close()
      database.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 20_000)
})

// ===== REL-LAUNCH-UX-01：页面"保存并退出"生命周期协议 =====
// 与 /api/setup/control/* 共用冻结排空控制器；测试全程注入 stub controller/shutdown，
// 断言：守卫、会话令牌（runId 不可替代）、多标签确认/拒绝/超时、失败不转强制结束、
// 真实监听下的 app.close+database.close 完成与端口释放。
import type { DrainController, PrepareOutcome } from '../src/setup/drain-controller.js'

const EXIT_HOST = { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787', 'sec-fetch-site': 'same-origin' }

interface ControllerSpy {
  prepareCalls: string[]
  prepareOutcome: PrepareOutcome
  prepareGate: (() => void) | null
  shutdownCalls: number
  controller: DrainController
}

function makeControllerSpy(overrides: Partial<Pick<ControllerSpy, 'prepareOutcome'>> = {}): ControllerSpy {
  const spy: ControllerSpy = {
    prepareCalls: [],
    prepareOutcome: { kind: 'prepared', leaseExpiresAtMs: Date.now() + 30_000 },
    prepareGate: null,
    shutdownCalls: 0,
    controller: null as unknown as DrainController,
  }
  if (overrides.prepareOutcome) spy.prepareOutcome = overrides.prepareOutcome
  spy.controller = {
    gate: { isOpen: () => true, admit: () => ({ ok: true, release: () => {} }), registerTaskSource: () => {}, close: () => {} },
    prepare: async attemptId => {
      spy.prepareCalls.push(attemptId)
      if (spy.prepareGate) await new Promise<void>(resolve => { spy.prepareGate = (() => { spy.prepareGate = null; resolve() }) as () => void })
      return spy.prepareOutcome
    },
    cancel: () => ({ kind: 'cancelled' }),
    beginShutdown: () => ({ kind: 'closing' }),
  }
  return spy
}

async function createLifecycleApp(spy: ControllerSpy, options: { now?: () => number } = {}) {
  const database = new DatabaseSync(':memory:')
  migrateDatabase(database)
  const app = Fastify()
  const config: AppConfig = { host: '127.0.0.1', port: 8787, databasePath: ':memory:', tdxRoot: null }
  let clock = options.now ?? (() => Date.now())
  await registerApi(app, config, database, {
    lifecycle: { controller: spy.controller, shutdown: () => { spy.shutdownCalls += 1 }, now: () => clock() },
  })
  return {
    app,
    database,
    setClock: (next: () => number) => { clock = next },
    async createSession(options: { windowKey?: string, instanceId?: string; leaseHeld?: boolean; reclaimWindowKey?: string } = {}): Promise<{ sessionId: string, exitToken: string; windowKey?: string }> {
      // PORT-GHOST-SESSION-QUIT：本 helper 代表当前代际客户端——注册时携带 clientProtocol
      // （与 web/src/api.ts createLifecycleSession 同口径）；v1.2.7 旧页面不带该字段（repro 实证）。
      // EXIT-SESSION-RACE-01：默认每次登记用独立窗口键（不同窗口）；传 windowKey 可测同窗口幂等。
      // 默认持租约（leaseHeld=true）：真实客户端同一窗口刷新后仍持有该窗口键的独占租约。
      const response = await app.inject({
        method: 'POST', url: '/api/lifecycle/session', headers: EXIT_HOST,
        payload: {
          clientProtocol: 3,
          windowKey: options.windowKey ?? `window-${Math.random().toString(36).slice(2)}`,
          instanceId: options.instanceId ?? `instance-${Math.random().toString(36).slice(2)}`,
          leaseHeld: options.leaseHeld ?? true,
          ...(options.reclaimWindowKey ? { reclaimWindowKey: options.reclaimWindowKey } : {}),
        },
      })
      expect(response.statusCode).toBe(200)
      const body = response.json() as { sessionId: string, exitToken: string; windowKey?: string }
      return { sessionId: body.sessionId, exitToken: body.exitToken, windowKey: body.windowKey }
    },
  }
}

describe('lifecycle exit protocol (REL-LAUNCH-UX-01)', () => {
  it('issues per-session random capability tokens and never exposes runId-shaped credentials', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      const first = await createSession()
      const second = await createSession()
      expect(first.sessionId).not.toBe(second.sessionId)
      expect(first.exitToken).not.toBe(second.exitToken)
      // 令牌是随机能力凭证，不是任何可公开获取的 runId/健康字段
      expect(first.exitToken).not.toMatch(/^run-/)
      const health = await app.inject({ method: 'GET', url: '/api/health' })
      expect(health.body).not.toContain(first.exitToken)
    } finally { await app.close() }
  })

  it('rejects cross-origin requests, bad session tokens, and unavailable lifecycle wiring', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      const crossOrigin = await app.inject({
        method: 'POST', url: '/api/lifecycle/session',
        headers: { host: '127.0.0.1:8787', origin: 'http://evil.example:8787' },
      })
      expect(crossOrigin.statusCode).toBe(403)
      expect(crossOrigin.json().error).toBe('ORIGIN_MISMATCH')

      const session = await createSession()
      const badToken = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: session.sessionId, exitToken: 'forged' },
      })
      expect(badToken.statusCode).toBe(403)
      expect(badToken.json().error).toBe('SESSION_TOKEN_INVALID')
      expect(spy.shutdownCalls).toBe(0)
    } finally { await app.close() }

    // 未注入 lifecycle → 503，且不创建任何会话
    const bare = Fastify()
    const database = new DatabaseSync(':memory:')
    migrateDatabase(database)
    const bareConfig: AppConfig = { host: '127.0.0.1', port: 8787, databasePath: ':memory:', tdxRoot: null }
    await registerApi(bare, bareConfig, database)
    try {
      const response = await bare.inject({ method: 'POST', url: '/api/lifecycle/session', headers: EXIT_HOST })
      expect(response.statusCode).toBe(503)
      expect(response.json().error).toBe('LIFECYCLE_UNAVAILABLE')
    } finally { await bare.close() }
  })

  it('single tab: exit drains via the frozen controller then closes the app exactly once', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      const session = await createSession()
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: session.sessionId, exitToken: session.exitToken },
      })
      expect(exit.statusCode).toBe(202)
      expect(exit.json()).toMatchObject({ phase: 'draining', remaining: 0 })
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(spy.prepareCalls).toEqual([expect.stringMatching(/^lifecycle-/)])
      expect(spy.shutdownCalls).toBe(1)
      // 状态保持 draining 直到进程真的退出（页面以端口不可达判定）
      const status = await app.inject({ method: 'GET', url: '/api/lifecycle/status', headers: EXIT_HOST })
      expect(status.json().phase).toBe('draining')
    } finally { await app.close() }
  })

  it('maps honest failures: active training and drain timeout never become a force stop', async () => {
    for (const outcome of [
      { kind: 'active-training' } as PrepareOutcome,
      { kind: 'drain-timeout' } as PrepareOutcome,
    ]) {
      const spy = makeControllerSpy({ prepareOutcome: outcome })
      const { app, createSession } = await createLifecycleApp(spy)
      try {
        const session = await createSession()
        const exit = await app.inject({
          method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
          payload: { sessionId: session.sessionId, exitToken: session.exitToken },
        })
        expect(exit.statusCode).toBe(202)
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(spy.shutdownCalls).toBe(0)
        const status = await app.inject({ method: 'GET', url: '/api/lifecycle/status', headers: EXIT_HOST })
        const body = status.json() as { phase: string, reason: string }
        expect(body.phase).toBe('failed')
        if (outcome.kind === 'active-training') expect(body.reason).toContain('训练')
        else expect(body.reason).toContain('排空')
      } finally { await app.close() }
    }
  })

  it('allows a fresh exit attempt after a failed drain attempt', async () => {
    const spy = makeControllerSpy({ prepareOutcome: { kind: 'drain-timeout' } as PrepareOutcome })
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      const session = await createSession()
      await app.inject({ method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST, payload: session })
      await new Promise(resolve => setTimeout(resolve, 20))
      expect((await app.inject({ method: 'GET', url: '/api/lifecycle/status', headers: EXIT_HOST })).json().phase).toBe('failed')
      spy.prepareOutcome = { kind: 'prepared', leaseExpiresAtMs: Date.now() + 30_000 }
      const retry = await app.inject({ method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST, payload: session })
      expect(retry.json().phase).toBe('draining')
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(spy.prepareCalls).toHaveLength(2)
      expect(spy.shutdownCalls).toBe(1)
    } finally { await app.close() }
  })

  it('EXIT-SESSION-RACE-01: the same window re-registering returns one session, so a refresh during registration leaves no ghost member', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      // 同一窗口的两次登记（刷新竞态：旧文档已登记但没收到回包）
      const first = await createSession({ windowKey: 'window-a', instanceId: 'instance-1' })
      const second = await createSession({ windowKey: 'window-a', instanceId: 'instance-2' })
      // 幂等：同一窗口复用同一会话 ID，不多出一个"幽灵页面"
      expect(second.sessionId).toBe(first.sessionId)
      // 令牌换发：旧文档手里的令牌随即失效（权限不随幂等键共享）
      expect(second.exitToken).not.toBe(first.exitToken)

      // 不同窗口仍是两个独立会话：多窗口退出协调语义不被幂等键破坏
      const other = await createSession({ windowKey: 'window-b', instanceId: 'instance-3' })
      expect(other.sessionId).not.toBe(first.sessionId)

      // 从新实例发起退出：只剩另一个真实窗口这一个待确认成员。
      // 修复前这里会是 remaining 2（同一窗口的旧会话成了幽灵页面）。
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: second.sessionId, exitToken: second.exitToken },
      })
      expect(exit.json()).toMatchObject({ phase: 'awaiting', remaining: 1 })

      // 另一个窗口确认后即排空停止：没有第三个成员在等
      const pending = (await app.inject({
        method: 'POST', url: '/api/lifecycle/heartbeat', headers: EXIT_HOST,
        payload: { sessionId: other.sessionId, exitToken: other.exitToken },
      })).json().pendingExit as { requestId: string }
      const confirm = await app.inject({
        method: 'POST', url: '/api/lifecycle/confirm', headers: EXIT_HOST,
        payload: { sessionId: other.sessionId, exitToken: other.exitToken, requestId: pending.requestId },
      })
      expect(confirm.json().phase).toBe('draining')
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(spy.shutdownCalls).toBe(1)
    } finally { await app.close() }
  })

  it('EXIT-SESSION-RACE-01: unload release only marks the session its own instance still holds', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      const first = await createSession({ windowKey: 'window-a', instanceId: 'instance-1' })
      // 刷新后的新文档接管同一窗口（同一会话 ID，令牌换发）
      const second = await createSession({ windowKey: 'window-a', instanceId: 'instance-2' })
      expect(second.sessionId).toBe(first.sessionId)

      // 旧文档迟到的注销：会话已由新实例接管 → 不动会话
      const stale = await app.inject({
        method: 'POST', url: '/api/lifecycle/unregister', headers: EXIT_HOST,
        payload: { clientProtocol: 3, sessionId: first.sessionId, exitToken: first.exitToken, windowKey: 'window-a', instanceId: 'instance-1' },
      })
      expect(stale.json()).toMatchObject({ released: false })

      // 新实例的注销：仍是当前持有者 → 标记离开（不删除：继任文档仍能接管同一会话 ID）
      const owned = await app.inject({
        method: 'POST', url: '/api/lifecycle/unregister', headers: EXIT_HOST,
        payload: { clientProtocol: 3, sessionId: second.sessionId, exitToken: second.exitToken, windowKey: 'window-a', instanceId: 'instance-2' },
      })
      expect(owned.json()).toMatchObject({ released: true })

      // 标记离开后会话不再计入活跃成员：退出直接排空，不会等一个已离开的页面
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: second.sessionId, exitToken: second.exitToken },
      })
      expect(exit.json()).toMatchObject({ phase: 'draining', remaining: 0 })
    } finally { await app.close() }
  })

  it('EXIT-SESSION-RACE-01: an unregister arriving before the successor registration keeps the same session id', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      // 同一窗口：先登记拿到会话，再由旧文档发出注销（早于继任文档的登记到达）
      const first = await createSession({ windowKey: 'window-race', instanceId: 'instance-old' })
      const unregister = await app.inject({
        method: 'POST', url: '/api/lifecycle/unregister', headers: EXIT_HOST,
        payload: { clientProtocol: 3, sessionId: first.sessionId, exitToken: first.exitToken, windowKey: 'window-race', instanceId: 'instance-old' },
      })
      expect(unregister.json()).toMatchObject({ released: true })

      // 继任文档登记：必须接管同一个会话 ID，而不是另建一个
      const successor = await app.inject({
        method: 'POST', url: '/api/lifecycle/session', headers: EXIT_HOST,
        payload: { clientProtocol: 3, windowKey: 'window-race', instanceId: 'instance-new', leaseHeld: true },
      })
      expect(successor.statusCode).toBe(200)
      expect(successor.json().sessionId).toBe(first.sessionId)
      // 令牌换发：旧文档的令牌随即失效
      expect(successor.json().exitToken).not.toBe(first.exitToken)

      // 只有一个成员 → 退出直接排空，不会等一个永远不会来的页面
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: successor.json().sessionId, exitToken: successor.json().exitToken },
      })
      expect(exit.json()).toMatchObject({ phase: 'draining', remaining: 0 })
    } finally { await app.close() }
  })

  it('EXIT-SESSION-RACE-01: a late unregister from the previous instance never removes the successor session', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      const first = await createSession({ windowKey: 'window-race', instanceId: 'instance-old' })
      // 继任文档先登记（接管同一会话），旧文档的注销随后才到
      const successor = await app.inject({
        method: 'POST', url: '/api/lifecycle/session', headers: EXIT_HOST,
        payload: { clientProtocol: 3, windowKey: 'window-race', instanceId: 'instance-new', leaseHeld: true },
      })
      expect(successor.json().sessionId).toBe(first.sessionId)

      // 迟到的旧注销：实例已不是持有者 → 不动会话
      const late = await app.inject({
        method: 'POST', url: '/api/lifecycle/unregister', headers: EXIT_HOST,
        payload: { clientProtocol: 3, sessionId: first.sessionId, exitToken: first.exitToken, windowKey: 'window-race', instanceId: 'instance-old' },
      })
      expect(late.json()).toMatchObject({ released: false })

      // 会话仍然可用：退出照常排空
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: successor.json().sessionId, exitToken: successor.json().exitToken },
      })
      expect(exit.json()).toMatchObject({ phase: 'draining', remaining: 0 })
    } finally { await app.close() }
  })

  it('EXIT-SESSION-RACE-01: an unregister without an instance id never removes the session', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      const first = await createSession({ windowKey: 'window-race', instanceId: 'instance-old' })
      // 缺 instanceId：不能凭令牌就删——旧文档的注销可能早于新文档的登记到达
      const noInstance = await app.inject({
        method: 'POST', url: '/api/lifecycle/unregister', headers: EXIT_HOST,
        payload: { clientProtocol: 3, sessionId: first.sessionId, exitToken: first.exitToken, windowKey: 'window-race' },
      })
      expect(noInstance.json()).toMatchObject({ released: false })
      // 会话仍在：退出可排空
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: first.sessionId, exitToken: first.exitToken },
      })
      expect(exit.json()).toMatchObject({ phase: 'draining', remaining: 0 })
    } finally { await app.close() }
  })

  it('EXIT-SESSION-RACE-01: the unregister endpoint shares the registration generation gate', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      const first = await createSession({ windowKey: 'window-race', instanceId: 'instance-old' })
      // 与登记端同一口径：旧代际页面（不带 clientProtocol）同样被拒
      const stale = await app.inject({
        method: 'POST', url: '/api/lifecycle/unregister', headers: EXIT_HOST,
        payload: { sessionId: first.sessionId, exitToken: first.exitToken, windowKey: 'window-race', instanceId: 'instance-old' },
      })
      expect(stale.statusCode).toBe(426)
      expect(stale.json().error).toBe('CLIENT_UPGRADE_REQUIRED')
      // 旧代际页面被拒 → 它的会话不被注销删除
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: first.sessionId, exitToken: first.exitToken },
      })
      expect(exit.json()).toMatchObject({ phase: 'draining', remaining: 0 })
    } finally { await app.close() }
  })

  it('EXIT-SESSION-RACE-01: a registration that cannot hold the lease reclaims the stale session instead of leaving a ghost behind', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      // 旧文档登记后没等到心跳就离开（回包前刷新）：会话未确认存活
      const stale = await createSession({ windowKey: 'window-lease', instanceId: 'instance-old', leaseHeld: true })
      // 新文档抢不到租约（另一个活窗口持有原键）：上报原键请求回收
      const reclaimer = await app.inject({
        method: 'POST', url: '/api/lifecycle/session', headers: EXIT_HOST,
        payload: {
          clientProtocol: 3,
          windowKey: 'window-new',
          instanceId: 'instance-new',
          leaseHeld: false,
          reclaimWindowKey: 'window-lease',
        },
      })
      expect(reclaimer.statusCode).toBe(200)
      const reclaimed = reclaimer.json() as { sessionId: string; exitToken: string; windowKey: string }
      // 回收并复用原会话 ID：原键的会话只是残留，不该留下一个幽灵成员
      expect(reclaimed.sessionId).toBe(stale.sessionId)
      expect(reclaimed.windowKey).toBe('window-new')

      // 关键：退出只看到一个成员 ⇒ 不存在幽灵会话把退出拖到超时
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: reclaimed.sessionId, exitToken: reclaimed.exitToken },
      })
      expect(exit.json()).toMatchObject({ phase: 'draining', remaining: 0 })
    } finally { await app.close() }
  })

  it('EXIT-SESSION-RACE-01: a contender gets its own key and confirms exit after the original window refreshes', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      const windowKey = 'window-original'
      const original = await createSession({ windowKey, instanceId: 'instance-original' })
      const beat = await app.inject({
        method: 'POST', url: '/api/lifecycle/heartbeat', headers: EXIT_HOST,
        payload: { sessionId: original.sessionId, exitToken: original.exitToken },
      })
      expect(beat.statusCode).toBe(200)

      const copy = await createSession({ windowKey, instanceId: 'instance-copy', leaseHeld: false, reclaimWindowKey: windowKey })
      expect(copy.sessionId).not.toBe(original.sessionId)
      expect(copy.windowKey).toBeTruthy()
      expect.soft(copy.windowKey).not.toBe(windowKey)
      const refreshed = await createSession({ windowKey, instanceId: 'instance-refresh', leaseHeld: true })
      expect(refreshed).toMatchObject({ windowKey, sessionId: original.sessionId })

      // 复制页刚登记、还没发心跳，也必须列为唯一待确认的页面。
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: refreshed.sessionId, exitToken: refreshed.exitToken },
      })
      expect(exit.json()).toMatchObject({ phase: 'awaiting', remaining: 1 })
      expect(spy.shutdownCalls).toBe(0)
      const confirm = await app.inject({
        method: 'POST', url: '/api/lifecycle/confirm', headers: EXIT_HOST,
        payload: { sessionId: copy.sessionId, exitToken: copy.exitToken, requestId: exit.json().requestId },
      })
      expect(confirm.json().phase).toBe('draining')
      await expect.poll(() => spy.shutdownCalls).toBe(1)
    } finally { await app.close() }
  })

  it('EXIT-SESSION-RACE-01: reclaiming a session preserves another session indexed at the requested key', async () => {
    const { app, createSession } = await createLifecycleApp(makeControllerSpy())
    try {
      const owner = await createSession({ windowKey: 'window-occupied' })
      const stale = await createSession({ windowKey: 'window-stale' })
      // 原地回收不换键；迁移到别人的键时才需要另发，即使对方也尚未心跳。
      const inPlace = await createSession({ windowKey: 'window-stale', leaseHeld: false, reclaimWindowKey: 'window-stale' })
      expect(inPlace).toMatchObject({ sessionId: stale.sessionId, windowKey: 'window-stale' })
      const moved = await createSession({ windowKey: 'window-occupied', leaseHeld: false, reclaimWindowKey: 'window-stale' })
      expect(moved.sessionId).toBe(stale.sessionId)
      expect(moved.windowKey).toBeTruthy()
      expect([owner.windowKey, stale.windowKey]).not.toContain(moved.windowKey)
      expect((await createSession({ windowKey: 'window-occupied' })).sessionId).toBe(owner.sessionId)
      expect((await createSession({ windowKey: moved.windowKey })).sessionId).toBe(stale.sessionId)
      expect((await createSession({ windowKey: 'window-stale' })).sessionId).not.toBe(stale.sessionId)
    } finally { await app.close() }
  })

  it('multi-tab: every live tab must explicitly confirm before draining; refusal cancels', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      const a = await createSession()
      const b = await createSession()
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: a.sessionId, exitToken: a.exitToken },
      })
      expect(exit.json()).toMatchObject({ phase: 'awaiting', remaining: 1 })

      // B 心跳发现退出请求
      const beat = await app.inject({
        method: 'POST', url: '/api/lifecycle/heartbeat', headers: EXIT_HOST,
        payload: { sessionId: b.sessionId, exitToken: b.exitToken },
      })
      const pending = beat.json().pendingExit as { requestId: string, requestedByMe: boolean }
      expect(pending).toMatchObject({ requestedByMe: false })
      expect(pending.requestId).toBeTruthy()

      // 错误 requestId 的确认不生效
      const wrongConfirm = await app.inject({
        method: 'POST', url: '/api/lifecycle/confirm', headers: EXIT_HOST,
        payload: { sessionId: b.sessionId, exitToken: b.exitToken, requestId: 'wrong-id' },
      })
      expect(wrongConfirm.json().phase).toBe('idle')
      expect(spy.shutdownCalls).toBe(0)

      // B 拒绝 → 取消，服务不停止
      const refuse = await app.inject({
        method: 'POST', url: '/api/lifecycle/cancel-exit', headers: EXIT_HOST,
        payload: { sessionId: b.sessionId, exitToken: b.exitToken, requestId: pending.requestId },
      })
      expect(refuse.json().phase).toBe('cancelled')
      const status = await app.inject({ method: 'GET', url: '/api/lifecycle/status', headers: EXIT_HOST })
      expect(status.json()).toMatchObject({ phase: 'cancelled' })
      expect(spy.prepareCalls).toEqual([])
      expect(spy.shutdownCalls).toBe(0)

      // 重新发起：B 确认 → draining
      const retry = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: a.sessionId, exitToken: a.exitToken },
      })
      expect(retry.json()).toMatchObject({ phase: 'awaiting' })
      const confirm = await app.inject({
        method: 'POST', url: '/api/lifecycle/confirm', headers: EXIT_HOST,
        payload: { sessionId: b.sessionId, exitToken: b.exitToken, requestId: (retry.json() as { requestId: string }).requestId },
      })
      expect(confirm.json().phase).toBe('draining')
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(spy.prepareCalls).toEqual([expect.stringMatching(/^lifecycle-/)])
      expect(spy.shutdownCalls).toBe(1)
    } finally { await app.close() }
  })

  it('coordination watchdogs: TTL expiry and a vanished requester cancel instead of stopping', async () => {
    let nowMs = 1_000_000
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy, { now: () => nowMs })
    try {
      const a = await createSession()
      const b = await createSession()
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: a.sessionId, exitToken: a.exitToken },
      })
      expect(exit.json().phase).toBe('awaiting')

      // TTL 超时：B 始终不确认 → 如实失败，不排空
      nowMs += 121_000
      const ttl = await app.inject({ method: 'GET', url: '/api/lifecycle/status', headers: EXIT_HOST })
      expect(ttl.json()).toMatchObject({ phase: 'failed' })
      expect(String(ttl.json().reason)).toContain('秒')
      expect(spy.shutdownCalls).toBe(0)

      // 发起页失联：先让 A/B 都活跃，B 发起退出后 A 停止心跳 → 取消
      await app.inject({
        method: 'POST', url: '/api/lifecycle/heartbeat', headers: EXIT_HOST,
        payload: { sessionId: a.sessionId, exitToken: a.exitToken },
      })
      await app.inject({
        method: 'POST', url: '/api/lifecycle/heartbeat', headers: EXIT_HOST,
        payload: { sessionId: b.sessionId, exitToken: b.exitToken },
      })
      const retry = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: a.sessionId, exitToken: a.exitToken },
      })
      expect(retry.json()).toMatchObject({ phase: 'awaiting', remaining: 1 })
      nowMs += 91_000
      const beat = await app.inject({
        method: 'POST', url: '/api/lifecycle/heartbeat', headers: EXIT_HOST,
        payload: { sessionId: b.sessionId, exitToken: b.exitToken },
      })
      expect(beat.json().phase).toBe('cancelled')
      expect(spy.shutdownCalls).toBe(0)

      // 长时间静默的成员（GC 后）不再阻塞：A 独自请求可进入排空
      nowMs += 300_000
      const solo = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: b.sessionId, exitToken: b.exitToken },
      })
      expect(solo.json()).toMatchObject({ phase: 'draining', remaining: 0 })
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(spy.shutdownCalls).toBe(1)
    } finally { await app.close() }
  })

  it('lifecycle endpoints stay reachable while the business gate is closed', async () => {
    const spy = makeControllerSpy()
    const database = new DatabaseSync(':memory:')
    migrateDatabase(database)
    const app = Fastify()
    const config: AppConfig = { host: '127.0.0.1', port: 8787, databasePath: ':memory:', tdxRoot: null }
    const closedGate = {
      isOpen: () => false,
      admit: () => ({ ok: false as const }),
      registerTaskSource: () => {},
      close: () => {},
    }
    await registerApi(app, config, database, {
      drain: closedGate,
      lifecycle: { controller: spy.controller, shutdown: () => { spy.shutdownCalls += 1 } },
    })
    try {
      const env = await app.inject({ method: 'GET', url: '/api/env' })
      expect(env.statusCode).toBe(503)
      const status = await app.inject({ method: 'GET', url: '/api/lifecycle/status', headers: EXIT_HOST })
      expect(status.statusCode).toBe(200)
    } finally { await app.close() }
  })

  it('real listener: graceful exit completes app.close + database.close and releases the port', async () => {
    const spy = makeControllerSpy()
    const database = new DatabaseSync(':memory:')
    migrateDatabase(database)
    const app = Fastify()
    const config: AppConfig = { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: null }
    await registerApi(app, config, database, {
      lifecycle: {
        controller: spy.controller,
        shutdown: async () => {
          spy.shutdownCalls += 1
          await app.close()
          database.close()
        },
      },
    })
    // /api/health 由 index.ts 注册；此测试为了真实端口/健康复核按同样形状补齐
    app.get('/api/health', async () => ({ status: 'ok' }))
    await app.listen({ port: 0, host: '127.0.0.1' })
    const address = app.server.address()
    expect(address !== null && typeof address === 'object').toBe(true)
    const port = (address as { port: number }).port
    config.port = port
    const origin = `http://127.0.0.1:${port}`
    try {
      const health = await fetch(`${origin}/api/health`)
      expect(health.status).toBe(200)

      // PORT-GHOST-SESSION-QUIT：真实监听用例同样代表当前代际客户端（带代际标记与窗口身份注册）
      const sessionResponse = await fetch(`${origin}/api/lifecycle/session`, {
        method: 'POST', headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ clientProtocol: 3, windowKey: 'window-real-listener', instanceId: 'instance-real-listener' }),
      })
      expect(sessionResponse.status).toBe(200)
      const session = await sessionResponse.json() as { sessionId: string, exitToken: string }

      const exit = await fetch(`${origin}/api/lifecycle/exit`, {
        method: 'POST', headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: session.sessionId, exitToken: session.exitToken }),
      })
      expect(exit.status).toBe(202)

      // 正常退出 = app.close + database.close 完成、端口释放；绝不依赖 SIGKILL
      for (let attempt = 0; attempt < 100 && spy.shutdownCalls === 0; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      expect(spy.shutdownCalls).toBe(1)
      for (let attempt = 0; attempt < 100 && app.server.listening; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      expect(app.server.listening).toBe(false)
      let refused = false
      try { await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1_000) }) } catch { refused = true }
      expect(refused).toBe(true)
      expect(() => database.prepare('SELECT 1').get()).toThrow()
    } finally {
      if (app.server.listening) await app.close()
      try { database.close() } catch { /* 已被退出路径关闭：这正是被验证的行为 */ }
    }
  })
})

// ===== PORT-GHOST-SESSION-QUIT：v1.2.7 遗留浏览器标签页的僵尸会话治理 =====
// 背景（S1 repro2 实证，2026-10-11）：v1.3.0 桌面接管 8787 后，v1.2.7 遗留页在其心跳
// catch 里以 rc()（POST /api/lifecycle/session，无 body 无任何版本字段——v1.2.7 dist
// 实证）反复重注册为活跃会话；页内退出协调因此冻结进 awaiting，僵尸页永不确认，
// 120s TTL 失败才收场。用户 2026-10-12 拍板：退出不被拖拽；遗留页得到「请刷新」提示
// 而非无限重试。修复面在 v1.3.0 server：注册代际门（缺 clientProtocol＝旧代际，拒绝
// 入活跃集）＋陈旧凭证 403 附刷新提示 message（旧页 Ge 错误链 message??error 会显示）。
describe('PORT-GHOST-SESSION-QUIT: v1.2.7 stale-tab zombie sessions', () => {
  it('PORT-GHOST-SESSION-QUIT: a versionless v1.2.7-style registration is refused with a refresh-required answer and never joins the live set', async () => {
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      // v1.2.7 dist 的 rc() 不带 body；不带代际标记的注册＝旧代际客户端
      const zombie = await app.inject({ method: 'POST', url: '/api/lifecycle/session', headers: EXIT_HOST })
      expect(zombie.statusCode).toBe(426)
      expect(zombie.json().error).toBe('CLIENT_UPGRADE_REQUIRED')
      expect(String(zombie.json().message)).toContain('刷新')

      // 僵尸从未进入活跃集：当前代际单页退出立即 draining（无 awaiting、无 120s TTL）
      const session = await createSession()
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: session.sessionId, exitToken: session.exitToken },
      })
      expect(exit.statusCode).toBe(202)
      expect(exit.json()).toMatchObject({ phase: 'draining', remaining: 0 })
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(spy.shutdownCalls).toBe(1)
    } finally { await app.close() }
  })

  it('PORT-GHOST-SESSION-QUIT: stale pre-takeover credentials get 403 with a refresh hint instead of a bare code', async () => {
    const spy = makeControllerSpy()
    const { app } = await createLifecycleApp(spy)
    try {
      // 接管后僵尸页拿旧会话心跳：403 且 message 可读（v1.2.7 Ge 错误链 message??error）
      const beat = await app.inject({
        method: 'POST', url: '/api/lifecycle/heartbeat', headers: EXIT_HOST,
        payload: { sessionId: 'leftover-from-v1.2.7', exitToken: 'gone-with-old-server' },
      })
      expect(beat.statusCode).toBe(403)
      expect(beat.json().error).toBe('SESSION_TOKEN_INVALID')
      expect(String(beat.json().message)).toContain('刷新')

      // 旧页内发起退出同样得到 403＋刷新提示（旧页退出弹窗按 message 呈现）
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: 'leftover-from-v1.2.7', exitToken: 'gone-with-old-server' },
      })
      expect(exit.statusCode).toBe(403)
      expect(exit.json().error).toBe('SESSION_TOKEN_INVALID')
      expect(String(exit.json().message)).toContain('刷新')
      expect(spy.prepareCalls).toEqual([])
      expect(spy.shutdownCalls).toBe(0)
    } finally { await app.close() }
  })

  it('PORT-GHOST-SESSION-QUIT: current-generation registrations keep the multi-tab confirm protocol intact', async () => {
    // 守门不过度：带标记的多页协调语义与 REL-LAUNCH-UX-01 完全一致（防止把代际门做成一刀切拒绝）
    const spy = makeControllerSpy()
    const { app, createSession } = await createLifecycleApp(spy)
    try {
      const a = await createSession()
      const b = await createSession()
      const exit = await app.inject({
        method: 'POST', url: '/api/lifecycle/exit', headers: EXIT_HOST,
        payload: { sessionId: a.sessionId, exitToken: a.exitToken },
      })
      expect(exit.json()).toMatchObject({ phase: 'awaiting', remaining: 1 })
      const confirm = await app.inject({
        method: 'POST', url: '/api/lifecycle/confirm', headers: EXIT_HOST,
        payload: { sessionId: b.sessionId, exitToken: b.exitToken, requestId: (exit.json() as { requestId: string }).requestId },
      })
      expect(confirm.json().phase).toBe('draining')
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(spy.shutdownCalls).toBe(1)
    } finally { await app.close() }
  })

  it('PORT-GHOST-SESSION-QUIT: real listener exit is not dragged by a stale v1.2.7 tab that keeps polling', async () => {
    // 真实 HTTP 边界（development-principles 4.2）：模拟僵尸页轮询循环与 v1.3.0 页退出并发，
    // 断言 202 应答直接 draining（修复前为 awaiting、被拖到 120s TTL）
    const spy = makeControllerSpy()
    const database = new DatabaseSync(':memory:')
    migrateDatabase(database)
    const app = Fastify()
    const config: AppConfig = { host: '127.0.0.1', port: 0, databasePath: ':memory:', tdxRoot: null }
    await registerApi(app, config, database, {
      lifecycle: {
        controller: spy.controller,
        shutdown: async () => {
          spy.shutdownCalls += 1
          await app.close()
          database.close()
        },
      },
    })
    app.get('/api/health', async () => ({ status: 'ok' }))
    await app.listen({ port: 0, host: '127.0.0.1' })
    const port = (app.server.address() as { port: number }).port
    config.port = port // 与既有真实监听用例同型：origin 守卫按 config.host:config.port 比对
    const origin = `http://127.0.0.1:${port}`
    const zombieReregisterStatuses: number[] = []
    const zombieHeartbeatStatuses: number[] = []
    const unreachable = { count: 0 }
    const safeStatus = async (url: string, init: RequestInit): Promise<number> => {
      try {
        const response = await fetch(url, init)
        await response.json().catch(() => ({}))
        return response.status
      } catch {
        unreachable.count += 1
        return -1
      }
    }
    // 僵尸循环＝v1.2.7 页面行为：旧凭证心跳（403 → catch）→ rc() 重注册（无 body）
    const zombieLoop = (async () => {
      for (let i = 0; i < 3; i++) {
        zombieHeartbeatStatuses.push(await safeStatus(`${origin}/api/lifecycle/heartbeat`, {
          method: 'POST', headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: 'leftover-from-v1.2.7', exitToken: 'gone-with-old-server' }),
        }))
        zombieReregisterStatuses.push(await safeStatus(`${origin}/api/lifecycle/session`, {
          method: 'POST', headers: { origin },
        }))
        await new Promise(resolve => setTimeout(resolve, 25))
      }
    })()
    // 先让僵尸完成第一轮重注册尝试（修复前的活跃集污染时机），再发起当前代际退出
    await new Promise(resolve => setTimeout(resolve, 10))
    const exitStartedAt = Date.now()
    const marked = await fetch(`${origin}/api/lifecycle/session`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ clientProtocol: 3, windowKey: 'window-current-generation', instanceId: 'instance-current-generation' }),
    })
    expect(marked.status).toBe(200)
    const session = await marked.json() as { sessionId: string, exitToken: string }
    const exit = await fetch(`${origin}/api/lifecycle/exit`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: session.sessionId, exitToken: session.exitToken }),
    })
    const exitBody = await exit.json() as { phase: string, remaining?: number }
    expect(exit.status).toBe(202)
    // 核心断言：僵尸重注册全部被拒 → 不进活跃集 → 退出直接 draining（修复前 awaiting remaining>=1）
    expect(exitBody.phase).toBe('draining')
    expect(Date.now() - exitStartedAt).toBeLessThan(5_000) // 宽松上限：远低于 120s TTL，防拖拽回归
    for (let attempt = 0; attempt < 100 && spy.shutdownCalls === 0; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    expect(spy.shutdownCalls).toBe(1)
    await zombieLoop
    // 心跳全部 403；重注册要么被 426 拒绝、要么发生在服务关闭后（-1），绝无 200
    expect(zombieHeartbeatStatuses.every(status => status === 403 || status === -1)).toBe(true)
    expect(zombieReregisterStatuses.every(status => status === 426 || status === -1)).toBe(true)
    expect(zombieReregisterStatuses[0]).toBe(426)
    try {
      if (app.server.listening) await app.close()
    } catch { /* 服务可能已被退出路径关闭 */ }
    try { database.close() } catch { /* 已被退出路径关闭 */ }
  })
})
