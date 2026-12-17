// EXIT-SESSION-RACE-01：刷新期间的退出会话登记竞态（真实服务，不用 HTTP mock）。
// 复现口径：服务端已确认登记、但页面还没收到回包时刷新页面 → 旧文档的会话成为
// "幽灵成员"，退出协调把它算进 others → remaining 1 → 退出卡在等待其他页面确认。
// 这里用真实服务 + Playwright 路由在"浏览器收包处"扣住真实登记响应（服务端返回值
// 原样透传，服务端确实完成了登记），制造与服务端已登记、页面未收到完全同构的竞态。
// 每个用例独占一个隔离服务（内核分配随机端口 + 独立 SQLite），退出后断言端口真的释放。
import { test, expect, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runtime, evidencePath } from './runtime'

interface IsolatedServer {
  baseURL: string
  port: number
  stop(): Promise<void>
}

/** 隔离起服：随机端口（内核分配，避开 8787/2606 等固定口）、独立 SQLite、独立 ready 文件。
 * 只关闭本轮自己拉起的子进程，绝不结束任何用户进程。 */
async function startIsolatedServer(): Promise<IsolatedServer> {
  const run = runtime()
  const workDir = await mkdtemp(join(tmpdir(), 'trainer-exit-race-'))
  const readyFile = join(workDir, 'ready.json')
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('TRAINER_') || key === 'TDX_ROOT' || key === 'PORT' || key === 'HOST' || key === 'OPEN_BROWSER') delete env[key]
  }
  Object.assign(env, {
    TRAINER_RUN_ID: `run-${randomUUID()}`,
    TRAINER_DB: join(workDir, 'trainer.sqlite'),
    TRAINER_DATA_DIR: workDir,
    TRAINER_STATIC_DIR: run.webDir,
    TRAINER_READY_FILE: readyFile,
    TDX_ROOT: run.tdxRoot ?? '',
    OPEN_BROWSER: '0',
    HOST: '127.0.0.1',
    PORT: '0',
  })
  const child: ChildProcess = spawn(process.execPath, [join(run.serverDir, 'index.js')], {
    cwd: run.root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout?.on('data', chunk => { log += String(chunk) })
  child.stderr?.on('data', chunk => { log += String(chunk) })
  const closed = new Promise<void>(resolve => child.once('close', () => resolve()))
  let port = 0
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const ready = JSON.parse(await readFile(readyFile, 'utf8')) as { port?: number }
      if (typeof ready.port === 'number' && ready.port > 0) { port = ready.port; break }
    } catch { /* ready 文件尚未落盘 */ }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  if (!port) {
    child.kill('SIGKILL')
    await closed
    await rm(workDir, { recursive: true, force: true })
    throw new Error(`隔离服务未就绪：${log.slice(-2000)}`)
  }
  const stop = async (): Promise<void> => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await closed
    }
    await rm(workDir, { recursive: true, force: true })
  }
  return { baseURL: `http://127.0.0.1:${port}`, port, stop }
}

async function fetchFails(baseURL: string): Promise<boolean> {
  try {
    await fetch(`${baseURL}/api/health`, { signal: AbortSignal.timeout(1500) })
    return false
  } catch {
    return true
  }
}

/** 观测页面退出协调：先抓真实退出请求的应答（remaining/phase），再等 UI 落地。 */
interface ExitObservation {
  scenario: string
  registrations: number
  sessionIds: string[]
  exitPhase: string | null
  remaining: number | null
  portReleased: boolean | null
}

async function requestExit(page: Page): Promise<{ phase: string | null; remaining: number | null }> {
  const exitResponse = page.waitForResponse(response =>
    response.url().includes('/api/lifecycle/exit') && response.request().method() === 'POST', { timeout: 60_000 })
  await page.getByRole('button', { name: '保存并退出训练器' }).click()
  await page.getByRole('button', { name: '保存并退出', exact: true }).click()
  const payload = await (await exitResponse).json() as { phase?: string; remaining?: number }
  return { phase: payload.phase ?? null, remaining: typeof payload.remaining === 'number' ? payload.remaining : null }
}

/** 记录真实登记响应里的会话 ID（证明服务端登记了几次、是否复用了同一会话）。 */
async function trackRegistrations(page: Page): Promise<{ ids: string[]; holdFirst?: () => void }> {
  const ids: string[] = []
  let holdFirst: (() => void) | undefined
  let released = false
  const gate = new Promise<void>(resolve => { holdFirst = resolve })
  await page.route('**/api/lifecycle/session', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    const headers = { ...route.request().headers() }
    delete headers.host
    delete headers['content-length']
    // route.fetch 打到真实服务：服务端真的完成登记，返回值原样带回
    const response = await route.fetch({ headers })
    const body = await response.json().catch(() => ({})) as { sessionId?: string }
    if (body.sessionId) ids.push(body.sessionId)
    if (!released) {
      // 第一次登记：只在"浏览器收包处"扣住回包，服务端已登记、页面未收到
      released = true
      await gate
    }
    await route.fulfill({ response }).catch(() => { /* 页面已刷新，路由被取消 */ })
  })
  return { ids, holdFirst: () => holdFirst?.() }
}

async function writeEvidence(name: string, observation: ExitObservation): Promise<void> {
  await writeFile(evidencePath(name), JSON.stringify(observation, null, 2) + '\n', 'utf8')
}

test.describe('EXIT-SESSION-RACE-01 刷新竞态与多窗口退出协调', () => {
  // 每案另起端口，不能继承普通旅程的首开偏好。
  test.beforeEach(async ({ context }) => {
    await context.addInitScript(() => {
      // Independent origin: same returning-user premise as the normal journey storageState.
      localStorage.setItem('trainer.onboarding.seen', '1')
      localStorage.setItem('trainer_companion_pet', 'off')
    })
  })
  test('竞态：服务端已登记而页面未收到回包时刷新，退出不得等待幽灵会话', async ({ page }) => {
    test.setTimeout(240_000)
    const server = await startIsolatedServer()
    try {
      const tracker = await trackRegistrations(page)
      await page.goto(server.baseURL)
      // 服务端已确认登记（真实响应已生成），此刻页面还没收到回包
      await expect.poll(() => tracker.ids.length, { timeout: 30_000 }).toBe(1)
      await page.reload()
      tracker.holdFirst?.()
      // 刷新后的文档重新登记
      await expect.poll(() => tracker.ids.length, { timeout: 30_000 }).toBe(2)

      // 同窗口的两次登记必须复用同一会话 ID：服务端不留第二个会话，
      // 旧文档的会话被新文档接管，而不是变成一个等不到的"幽灵页面"。
      expect(tracker.ids[0]).toBe(tracker.ids[1])
      const exit = await requestExit(page)
      const observation: ExitObservation = {
        scenario: 'race-refresh-during-registration',
        registrations: tracker.ids.length,
        sessionIds: tracker.ids,
        exitPhase: exit.phase,
        remaining: exit.remaining,
        portReleased: null,
      }
      await writeEvidence(`exit-session-${observation.scenario}.json`, observation)
      expect(exit.phase).toBe('draining')
      expect(exit.remaining).toBe(0)
      await expect(page.getByText('训练器已退出')).toBeVisible({ timeout: 90_000 })
      await expect(page.getByText('端口已释放')).toBeVisible()
      await expect.poll(() => fetchFails(server.baseURL), { timeout: 30_000 }).toBe(true)
      observation.portReleased = true
      await writeEvidence(`exit-session-${observation.scenario}.json`, observation)
    } finally {
      await server.stop()
    }
  })

  test('对照一：不刷新直接退出，remaining 0 且端口释放', async ({ page }) => {
    test.setTimeout(240_000)
    const server = await startIsolatedServer()
    try {
      const tracker = await trackRegistrations(page)
      await page.goto(server.baseURL)
      await expect.poll(() => tracker.ids.length, { timeout: 30_000 }).toBe(1)
      const exit = await requestExit(page)
      const observation: ExitObservation = {
        scenario: 'control-no-refresh', registrations: tracker.ids.length, sessionIds: tracker.ids,
        exitPhase: exit.phase, remaining: exit.remaining, portReleased: null,
      }
      await writeEvidence(`exit-session-${observation.scenario}.json`, observation)
      expect(exit.phase).toBe('draining')
      expect(exit.remaining).toBe(0)
      await expect(page.getByText('训练器已退出')).toBeVisible({ timeout: 90_000 })
      await expect(page.getByText('端口已释放')).toBeVisible()
      await expect.poll(() => fetchFails(server.baseURL), { timeout: 30_000 }).toBe(true)
      observation.portReleased = true
      await writeEvidence(`exit-session-${observation.scenario}.json`, observation)
    } finally {
      await server.stop()
    }
  })

  test('对照二：登记完成后再刷新，退出仍 remaining 0', async ({ page }) => {
    test.setTimeout(240_000)
    const server = await startIsolatedServer()
    try {
      const tracker = await trackRegistrations(page)
      await page.goto(server.baseURL)
      await expect.poll(() => tracker.ids.length, { timeout: 30_000 }).toBe(1)
      tracker.holdFirst?.()
      await page.reload()
      await expect.poll(() => tracker.ids.length, { timeout: 30_000 }).toBe(2)
      // 登记完成后再刷新：同一窗口仍是同一会话（令牌换发，页面照常工作）
      expect(tracker.ids[0]).toBe(tracker.ids[1])
      const exit = await requestExit(page)
      const observation: ExitObservation = {
        scenario: 'control-refresh-after-registration', registrations: tracker.ids.length, sessionIds: tracker.ids,
        exitPhase: exit.phase, remaining: exit.remaining, portReleased: null,
      }
      await writeEvidence(`exit-session-${observation.scenario}.json`, observation)
      expect(exit.phase).toBe('draining')
      expect(exit.remaining).toBe(0)
      await expect(page.getByText('训练器已退出')).toBeVisible({ timeout: 90_000 })
      await expect(page.getByText('端口已释放')).toBeVisible()
      await expect.poll(() => fetchFails(server.baseURL), { timeout: 30_000 }).toBe(true)
      observation.portReleased = true
      await writeEvidence(`exit-session-${observation.scenario}.json`, observation)
    } finally {
      await server.stop()
    }
  })

  test('多窗口退出协调：另一窗口必须显式确认，服务才停止', async ({ page, context }) => {
    test.setTimeout(240_000)
    const server = await startIsolatedServer()
    try {
      const ids: string[] = []
      const track = async (target: Page): Promise<void> => {
        await target.route('**/api/lifecycle/session', async route => {
          if (route.request().method() !== 'POST') return route.fallback()
          const headers = { ...route.request().headers() }
          delete headers.host
          delete headers['content-length']
          const response = await route.fetch({ headers })
          const body = await response.json().catch(() => ({})) as { sessionId?: string }
          if (body.sessionId) ids.push(body.sessionId)
          return route.fulfill({ response })
        })
      }
      await track(page)
      await page.goto(server.baseURL)
      await expect.poll(() => ids.length, { timeout: 30_000 }).toBe(1)

      const other = await context.newPage()
      await track(other)
      await other.goto(server.baseURL)
      await expect.poll(() => ids.length, { timeout: 30_000 }).toBe(2)

      const exit = await requestExit(page)
      const observation: ExitObservation = {
        scenario: 'multi-window-confirm', registrations: ids.length, sessionIds: ids,
        exitPhase: exit.phase, remaining: exit.remaining, portReleased: null,
      }
      await writeEvidence(`exit-session-${observation.scenario}.json`, observation)
      expect(exit.phase).toBe('awaiting')
      expect(exit.remaining).toBe(1)
      await expect(page.getByRole('heading', { name: '等待其他页面确认…' })).toBeVisible()

      // 另一窗口收到退出请求并确认 → 服务才排空停止
      await expect(other.getByRole('heading', { name: '另一页面请求退出训练器' })).toBeVisible({ timeout: 120_000 })
      await other.getByRole('button', { name: '保存并退出', exact: true }).click()
      await expect(page.getByText('训练器已退出')).toBeVisible({ timeout: 120_000 })
      await expect.poll(() => fetchFails(server.baseURL), { timeout: 30_000 }).toBe(true)
      observation.portReleased = true
      await writeEvidence(`exit-session-${observation.scenario}.json`, observation)
      await other.close()
    } finally {
      await server.stop()
    }
  })

  test('抢不到窗口租约：复制页另领键，原页刷新不换会话，退出不等幽灵成员', async ({ page }) => {
    test.setTimeout(240_000)
    const server = await startIsolatedServer()
    try {
      const registerDuring = async (target: Page, navigate: () => Promise<unknown>) => {
        const [response] = await Promise.all([
          target.waitForResponse(res => res.url() === `${server.baseURL}/api/lifecycle/session` && res.request().method() === 'POST'),
          navigate(),
        ])
        expect(response.ok()).toBe(true)
        const { sessionId, windowKey } = await response.json() as { sessionId: string; windowKey: string }
        expect(sessionId).toBeTruthy()
        expect(windowKey).toBeTruthy()
        return { sessionId, windowKey, request: response.request().postDataJSON() }
      }
      let successfulBeats = 0
      await page.route('**/api/lifecycle/heartbeat', async route => {
        const headers = { ...route.request().headers() }
        delete headers.host
        delete headers['content-length']
        const response = await route.fetch({ headers })
        await route.fulfill({ response })
        if (response.ok()) successfulBeats++
      }, { times: 1 })
      const original = await registerDuring(page, () => page.goto(server.baseURL))
      // 只数服务端已接受的心跳；否则未确认的原会话本来就允许被复制页回收。
      await expect.poll(() => successfulBeats, { timeout: 30_000 }).toBeGreaterThan(0)
      // 带 opener 的同源新页由浏览器复制 sessionStorage，原页仍持有真实的独占租约。
      const opened = page.waitForEvent('popup')
      await page.evaluate(() => { window.open('about:blank', '_blank') })
      const copy = await opened
      const duplicate = await registerDuring(copy, () => copy.goto(server.baseURL))
      expect(duplicate.request).toMatchObject({ leaseHeld: false, windowKey: original.windowKey, reclaimWindowKey: original.windowKey })
      expect(duplicate.sessionId).not.toBe(original.sessionId)
      expect.soft(duplicate.windowKey, '复制页应获得独立窗口键').not.toBe(original.windowKey)
      await expect.poll(() => copy.evaluate(() => sessionStorage.getItem('trainer.lifecycle.windowKey'))).toBe(duplicate.windowKey)

      const refreshed = await registerDuring(page, () => page.reload())
      expect(refreshed.request).toMatchObject({ leaseHeld: true, windowKey: original.windowKey })
      expect(refreshed.sessionId, '原页刷新应拿回自己的会话').toBe(original.sessionId)
      const exit = await requestExit(page)
      expect(exit).toEqual({ phase: 'awaiting', remaining: 1 })
      await expect(page.getByRole('heading', { name: '等待其他页面确认…' })).toBeVisible()
      await expect(copy.getByRole('heading', { name: '另一页面请求退出训练器' })).toBeVisible({ timeout: 60_000 })
      await page.screenshot({ path: evidencePath('exit-lease-awaiting.png') })
      await copy.screenshot({ path: evidencePath('exit-lease-confirm.png') })
      const [confirmation] = await Promise.all([
        copy.waitForResponse(res => res.url() === `${server.baseURL}/api/lifecycle/confirm` && res.request().method() === 'POST'),
        copy.getByRole('button', { name: '保存并退出', exact: true }).click(),
      ])
      expect(await confirmation.json()).toMatchObject({ phase: 'draining' })
      await expect(page.getByText('训练器已退出')).toBeVisible({ timeout: 60_000 })
      await expect(page.getByText('端口已释放')).toBeVisible()
      await expect.poll(() => fetchFails(server.baseURL), { timeout: 30_000 }).toBe(true)
      await page.screenshot({ path: evidencePath('exit-lease-released.png') })
      await writeEvidence('exit-lease-contention.json', {
        scenario: 'lease-contention-after-confirmed-heartbeat', registrations: 3,
        sessionIds: [original.sessionId, duplicate.sessionId, refreshed.sessionId],
        exitPhase: exit.phase, remaining: exit.remaining, portReleased: true,
      })
      await copy.close()
    } finally {
      await server.stop()
    }
  })

  test('复制标签页继承 sessionStorage：另起独立会话，两个窗口互不吞掉', async ({ page, context }) => {
    test.setTimeout(240_000)
    const server = await startIsolatedServer()
    try {
      const ids: string[] = []
      const track = async (target: Page): Promise<void> => {
        await target.route('**/api/lifecycle/session', async route => {
          if (route.request().method() !== 'POST') return route.fallback()
          const headers = { ...route.request().headers() }
          delete headers.host
          delete headers['content-length']
          const response = await route.fetch({ headers })
          const body = await response.json().catch(() => ({})) as { sessionId?: string }
          if (body.sessionId) ids.push(body.sessionId)
          return route.fulfill({ response })
        })
      }
      await track(page)
      await page.goto(server.baseURL)
      await expect.poll(() => ids.length, { timeout: 30_000 }).toBe(1)

      // 复制标签页：继承 sessionStorage（含会话与幂等键），必须另起独立会话
      const inherited = await page.evaluate(() => Object.entries(sessionStorage))
      const copy = await context.newPage()
      await copy.addInitScript(items => {
        for (const [key, value] of items) sessionStorage.setItem(key, value)
      }, inherited)
      await track(copy)
      await copy.goto(server.baseURL)
      await expect.poll(() => ids.length, { timeout: 30_000 }).toBe(2)

      const exit = await requestExit(page)
      const observation: ExitObservation = {
        scenario: 'duplicate-tab-inherits-sessionstorage', registrations: ids.length, sessionIds: ids,
        exitPhase: exit.phase, remaining: exit.remaining, portReleased: null,
      }
      await writeEvidence(`exit-session-${observation.scenario}.json`, observation)
      expect(exit.phase).toBe('awaiting')
      expect(exit.remaining).toBe(1)

      await expect(copy.getByRole('heading', { name: '另一页面请求退出训练器' })).toBeVisible({ timeout: 120_000 })
      await copy.getByRole('button', { name: '保存并退出', exact: true }).click()
      await expect(page.getByText('训练器已退出')).toBeVisible({ timeout: 120_000 })
      await expect.poll(() => fetchFails(server.baseURL), { timeout: 30_000 }).toBe(true)
      observation.portReleased = true
      await writeEvidence(`exit-session-${observation.scenario}.json`, observation)
      await copy.close()
    } finally {
      await server.stop()
    }
  })
})
