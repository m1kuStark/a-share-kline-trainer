// M7-02 随机训练模式·前端接线 e2e：真实 journey 服务＋真实 TDX 数据。
// 覆盖矩阵 RAND-UI-* 六行：首页经典/随机标签切换（RAND-UI-TABS）、维度驱动的控件显隐
// 与 POST /api/trainings/random 载荷（RAND-UI-PANEL-REUSE）、运行中遮蔽呈现（RAND-UI-MASK-STARS）、
// 结算揭晓（RAND-UI-REVEAL-DISPLAY）、两类 422 人话提示（RAND-UI-ERROR-422）、
// 经典面板回归抽查（RAND-UI-CLASSIC-INTACT）。
// RF-04（2026-10-08）：random_time/random_both 的时间选择改为复用经典训练周期档位网格
// （RAND-UI-PERIOD-REUSE）——载荷 window_months（1/3/6/12/24 档），自定义根数档保留旧
// window_bars 口径。
// RF-05（2026-10-08 用户验收反馈）：遮蔽呈现改为密码输入式 * 号＋小眼睛确认揭示
// （RAND-UI-MASK-STARS / RANDOM-REVEAL-MIDRUN）、隐藏日期的会话以剩余未推进根数替代日期
// （RANDOM-HIDE-TIME-REMAINING）、随机训练录像在录像库/回放携带「随机模式」tag 与真实标的
// （RANDOM-REPLAY-TAG）。
// oracle 独立性：期望文案来自用户原话/派发简报字面量（不从 DOM 抄回）；遮蔽/揭晓期望来自
// M7-01 契约（运行中 code/name=null、结束态真实值、非零常量偏移）与 reveal 端点响应。
import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runtime, evidencePath } from './runtime'
import { confirmRandomCandidate, settleThroughConfirmation } from './training-flow'

const CODE_INPUT = '股票代码，如 600519'

// 股票检索 mock（载荷类测试用；真实创建类测试走真实目录检索）
const MAOTAI = { code: '600519', market: 'sh', name: '贵州茅台', bars: 100, lastDate: '2026-09-24' }

// DATA 守卫需要 current 才不打断创建：journey 真实状态可能 stale/unknown，统一 mock。
const CURRENT_DATA_STATUS = {
  state: 'unchanged', needsUpdate: false, reason: '本地数据与数据源一致',
  source: { kind: 'tdx', name: '通达信本地数据', available: true },
  tdx: { available: true, root: 'C:/new_tdx' },
  online: { configured: false, provider: null },
  sourceMaxDate: '2026-09-24', lastCheckedAt: '2026-09-25T01:00:00.000Z', lastResult: null, revisionWarning: null,
  freshness: { state: 'current', expectedDate: '2026-09-24', sourceMaxDate: '2026-09-24', checkedAt: '2026-09-25T01:00:00.000Z', reason: '来源最大日期 2026-09-24 已达到应收收盘日 2026-09-24。' },
  calendar: { id: 'sse-2026-annual', from: '2026-01-01', through: '2026-12-31', version: 'e2e' },
}

// —— 日期推算（spec 本地实现，不 import 应用/服务端代码；UTC 日历日即可，服务端自做交易日对齐）——
function isoDay(date: Date): string { return date.toISOString().slice(0, 10) }
function minusDays(day: string, days: number): string {
  return isoDay(new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000))
}
function minusMonths(day: string, months: number): string {
  const date = new Date(Date.parse(`${day}T00:00:00Z`))
  date.setUTCMonth(date.getUTCMonth() - months)
  return isoDay(date)
}

async function clearActiveTraining(page: Page): Promise<void> {
  const active = await (await page.request.get('/api/trainings/active')).json() as { training?: { id: number } | null }
  if (active.training) await page.request.post(`/api/trainings/${active.training.id}/abandon`)
}

async function openLauncher(page: Page): Promise<void> {
  await clearActiveTraining(page)
  await page.route('**/api/data/status**', route => route.fulfill({ json: CURRENT_DATA_STATUS }))
  await page.goto('/')
  await expect(page.getByText(/数据已最新/)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('创建训练').first()).toBeVisible()
}

async function switchToRandomMode(page: Page): Promise<void> {
  await page.getByRole('tab', { name: '随机模式' }).click()
  await expect(page.getByText('随机维度')).toBeVisible()
}

async function selectMaotaiFromMock(page: Page): Promise<void> {
  await page.route('**/api/stocks**', route => route.fulfill({ json: { items: [MAOTAI], total: 1 } }))
  await page.getByPlaceholder(CODE_INPUT).fill('600519')
  await expect(page.locator('.suggestions button').first()).toBeVisible()
  await page.locator('.suggestions button').first().click()
  await expect(page.getByText(/已选：贵州茅台/)).toBeVisible()
}

/** 训练页可交互：顶栏挂载且画线初始化完成（结算前置，避免 preparingRecording 竞态） */
async function waitTrainingInteractive(page: Page): Promise<void> {
  await expect(page.locator('.training-topbar')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.drawing-save-status')).toHaveText('已保存', { timeout: 30_000 })
}

/** 目录检索（真实服务；page.request 不经 route mock，与浏览器侧 mock 互不干扰） */
async function searchRealStocks(page: Page, q: string): Promise<Array<{ code: string; name: string; lastDate: string | null }>> {
  const payload = await (await page.request.get(`/api/stocks?q=${encodeURIComponent(q)}`)).json() as { items: Array<{ code: string; name: string; lastDate: string | null }> }
  return payload.items
}

function mockCandidate(body: Record<string, unknown>) {
  const hideTime = body.dimension === 'random_both'
  return { pending: {
    draftId: 'mock-draft', dimension: body.dimension, hideStock: true, hideTime, code: null, name: null, market: 'sh',
    marketLabel: '沪市', board: 'sh_main', boardLabel: '主板', industryName: null,
    startDate: hideTime ? null : body.start_date ?? '2025-01-02', plannedEnd: hideTime ? null : '2026-09-24', tierLabel: '3个月',
    limitUpStart: false, notices: [],
  } }
}

async function mockDraftBars(page: Page) {
  await page.route('**/api/trainings/random/mock-draft/bars', route => route.fulfill({ json: { bars: [], hasMore: false } }))
  await page.route('**/api/trainings/random/mock-draft', route => route.fulfill({ json: { discarded: true } }))
}

async function returnFromMockDraft(page: Page) {
  await expect(page.getByTestId('random-candidate')).toBeVisible()
  await expect(page.getByText('暂无起始日前的行情')).toBeVisible()
  await page.getByRole('button', { name: '训练', exact: true }).click()
  await switchToRandomMode(page)
}

test.describe('random mode (M7-02)', () => {
  test('home tabs: classic is default, switching to random swaps the panel and back', async ({ page }) => {
    await openLauncher(page)
    const tabs = page.getByRole('tablist', { name: '训练模式' })
    await expect(tabs).toBeVisible()
    await expect(page.getByRole('tab', { name: '经典模式' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tab', { name: '随机模式' })).toHaveAttribute('aria-selected', 'false')

    // 默认经典面板：周期网格＋股票选择器在
    await expect(page.getByRole('button', { name: '3个月', exact: true })).toBeVisible()
    await expect(page.getByPlaceholder(CODE_INPUT)).toBeVisible()

    // 切随机：经典预设起始日行退场、随机维度进场（面板互斥）；RF2-01 random_stock 默认维度
    // 也带训练周期档位网格（复用经典五档＋自定义范围），默认 3个月
    await page.getByRole('tab', { name: '随机模式' }).click()
    await expect(page.getByText('随机维度')).toBeVisible()
    await expect(page.getByText('选择周期后自动从最新数据日回退对应时长')).toHaveCount(0)
    const randomTier3M = page.getByRole('button', { name: '3个月', exact: true })
    await expect(randomTier3M).toBeVisible()
    await expect(randomTier3M).toHaveClass(/selected/)

    // 切回经典：恢复（随机维度退场、经典预设起始日提示回场）
    await page.getByRole('tab', { name: '经典模式' }).click()
    await expect(page.getByText('选择周期后自动从最新数据日回退对应时长')).toBeVisible()
    await expect(page.getByText('随机维度')).toHaveCount(0)
  })

  const DIMENSION_BUTTON = {
    random_stock: '随机股票 · 我选时间段',
    random_time: '随机时间段 · 我选股票',
    random_both: '全随机',
  } as const

  test('random panel: dimension-driven control visibility and payload for random_stock', async ({ page }) => {
    await openLauncher(page)
    await switchToRandomMode(page)
    await mockDraftBars(page)
    const createBodies: Array<Record<string, unknown>> = []
    await page.route('**/api/trainings/random', async route => {
      createBodies.push(JSON.parse(route.request().postData() ?? '{}'))
      await route.fulfill({ status: 201, json: mockCandidate(createBodies.at(-1)!) })
    })

    // RF2-01 默认维度＝随机股票：训练周期档位网格可见且默认 3个月；
    // RF3-01 档位下起始日输入在场（照搬经典 preset start，默认＝锚点回退 3 自然月）；
    // 股票选择器/根数输入隐藏（起止日仅「自定义范围」档显示）
    await expect(page.getByRole('button', { name: DIMENSION_BUTTON.random_stock })).toHaveClass(/selected/)
    await expect(page.getByPlaceholder(CODE_INPUT)).toHaveCount(0)
    await expect(page.getByLabel('训练窗口长度（交易日）')).toHaveCount(0)
    const stockStartInput = page.locator('input[type="date"]')
    await expect(stockStartInput).toHaveCount(1)
    await expect(stockStartInput).toHaveValue('2026-06-24') // 锚点 2026-09-24 回退 3 自然月
    const tier3M = page.getByRole('button', { name: '3个月', exact: true })
    await expect(tier3M).toBeVisible()
    await expect(tier3M).toHaveClass(/selected/)

    // 默认 3个月档 → window_months=3 + start_date（默认起始日）；不带结束日/根数
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await expect.poll(() => createBodies.length).toBe(1)
    expect(createBodies[0].dimension).toBe('random_stock')
    expect(createBodies[0].window_months).toBe(3)
    expect(createBodies[0].start_date).toBe('2026-06-24')
    expect(createBodies[0].end_date).toBeUndefined()
    expect(createBodies[0].code).toBeUndefined()
    expect(createBodies[0].window_bars).toBeUndefined()
    expect(createBodies[0].clock_mode).toBe('close_only')
    expect(createBodies[0].orders_enabled).toBe(false)
    expect(createBodies[0].adjust_mode).toBe('forward')

    await returnFromMockDraft(page)
    // 切 1年 档 → window_months=12，起始日随档位重算（锚点回退 12 自然月，同经典联动）
    await page.getByRole('button', { name: '1年', exact: true }).click()
    await expect(stockStartInput).toHaveValue('2025-09-24')
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await expect.poll(() => createBodies.length).toBe(2)
    expect(createBodies[1].window_months).toBe(12)
    expect(createBodies[1].start_date).toBe('2025-09-24')
    expect(createBodies[1].end_date).toBeUndefined()

    await returnFromMockDraft(page)
    await page.getByRole('button', { name: '1年', exact: true }).click()
    // 手动改起始日后创建：载荷携带用户值（窗口＝起始日起 N 个自然月）
    await stockStartInput.fill('2026-01-05')
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await expect.poll(() => createBodies.length).toBe(3)
    expect(createBodies[2].start_date).toBe('2026-01-05')
    expect(createBodies[2].window_months).toBe(12)

    await returnFromMockDraft(page)
    // 自定义范围档（旧起止日期口径保留）：档位起始日退场，起止日对进场，payload 换 start_date/end_date
    await page.getByRole('button', { name: '自定义范围', exact: true }).click()
    const dates = page.locator('input[type="date"]')
    await expect(dates).toHaveCount(2)
    await dates.nth(0).fill('2026-06-24')
    await dates.nth(1).fill('2026-09-24')
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await expect.poll(() => createBodies.length).toBe(4)
    expect(createBodies[3].dimension).toBe('random_stock')
    expect(createBodies[3].start_date).toBe('2026-06-24')
    expect(createBodies[3].end_date).toBe('2026-09-24')
    expect(createBodies[3].window_months).toBeUndefined()
    expect(createBodies[3].window_bars).toBeUndefined()
  })

  test('random panel: dimension-driven control visibility and payload for random_time', async ({ page }) => {
    await openLauncher(page)
    await switchToRandomMode(page)
    await page.getByRole('button', { name: DIMENSION_BUTTON.random_time }).click()

    // 选股器进场；起止日退场；RF-04 训练周期档位网格可见（默认 3个月＝与经典同款控件与文案）
    await selectMaotaiFromMock(page)
    await expect(page.locator('input[type="date"]')).toHaveCount(0)
    await expect(page.getByLabel('训练窗口长度（交易日）')).toHaveCount(0)
    const tier3M = page.getByRole('button', { name: '3个月', exact: true })
    await expect(tier3M).toBeVisible()
    await expect(tier3M).toHaveClass(/selected/)

    const createBodies: Array<Record<string, unknown>> = []
    await page.route('**/api/trainings/random', async route => {
      createBodies.push(JSON.parse(route.request().postData() ?? '{}'))
      await route.fulfill({ status: 201, json: { training: { id: 9102 } } })
    })
    // 默认 3个月档 → window_months=3，不带 window_bars
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await expect.poll(() => createBodies.length).toBe(1)
    expect(createBodies[0].dimension).toBe('random_time')
    expect(createBodies[0].code).toBe('600519')
    expect(createBodies[0].window_months).toBe(3)
    expect(createBodies[0].window_bars).toBeUndefined()
    expect(createBodies[0].start_date).toBeUndefined()
    expect(createBodies[0].end_date).toBeUndefined()

    // 切 1年 档 → window_months=12
    await page.getByRole('button', { name: '1年', exact: true }).click()
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await expect.poll(() => createBodies.length).toBe(2)
    expect(createBodies[1].window_months).toBe(12)
    expect(createBodies[1].window_bars).toBeUndefined()

    // 自定义根数档（旧 window_bars 口径保留）：根数输入进场，默认 250
    await page.getByRole('button', { name: '自定义根数', exact: true }).click()
    const windowInput = page.getByLabel('训练窗口长度（交易日）')
    await expect(windowInput).toBeVisible()
    expect(await windowInput.inputValue()).toBe('250')
    await windowInput.fill('40')
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await expect.poll(() => createBodies.length).toBe(3)
    expect(createBodies[2].window_bars).toBe(40)
    expect(createBodies[2].window_months).toBeUndefined()
  })

  test('random panel: dimension-driven control visibility and payload for random_both', async ({ page }) => {
    await openLauncher(page)
    await switchToRandomMode(page)
    await page.getByRole('button', { name: DIMENSION_BUTTON.random_both }).click()

    // 全随机：选股器与起止日都退场；训练周期档位网格在（默认 3个月 → window_months=3）
    await expect(page.getByPlaceholder(CODE_INPUT)).toHaveCount(0)
    await expect(page.locator('input[type="date"]')).toHaveCount(0)
    await expect(page.getByLabel('训练窗口长度（交易日）')).toHaveCount(0)
    const tier3M = page.getByRole('button', { name: '3个月', exact: true })
    await expect(tier3M).toBeVisible()
    await expect(tier3M).toHaveClass(/selected/)

    await mockDraftBars(page)
    let createBody: Record<string, unknown> | null = null
    await page.route('**/api/trainings/random', async route => {
      createBody = JSON.parse(route.request().postData() ?? '{}')
      await route.fulfill({ status: 201, json: mockCandidate(createBody!) })
    })
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await expect.poll(() => createBody).toBeTruthy()
    await expect(page.getByTestId('random-candidate').locator('h1')).toHaveText('')
    await expect(page.getByTestId('random-candidate')).not.toContainText('贵州茅台')
    expect(createBody!.dimension).toBe('random_both')
    expect(createBody!.window_months).toBe(3)
    expect(createBody!.window_bars).toBeUndefined()
    expect(createBody!.code).toBeUndefined()
    expect(createBody!.start_date).toBeUndefined()
    expect(createBody!.end_date).toBeUndefined()
  })

  // RF-04 真实创建：档位网格与经典同文案（五档＋自定义根数），选 3个月真实创建成功
  test('random period grid: tier options mirror classic and real creation with 3M succeeds', async ({ page }, testInfo) => {
    const search = await searchRealStocks(page, '600519')
    expect(search.length, '真实目录应能检索到 600519').toBeGreaterThan(0)
    const code = search[0].code

    await openLauncher(page)
    await switchToRandomMode(page)
    await page.getByRole('button', { name: DIMENSION_BUTTON.random_time }).click()

    // 档位网格与经典训练周期同文案：五档＋自定义根数；默认 3个月；根数输入退场
    for (const label of ['1个月', '3个月', '6个月', '1年', '2年', '自定义根数']) {
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible()
    }
    await expect(page.getByRole('button', { name: '3个月', exact: true })).toHaveClass(/selected/)
    await expect(page.getByLabel('训练窗口长度（交易日）')).toHaveCount(0)

    await page.getByPlaceholder(CODE_INPUT).fill(code)
    await expect(page.locator('.suggestions button').first()).toBeVisible()
    await page.locator('.suggestions button').first().click()
    await expect(page.getByText(/已选：/)).toBeVisible()

    const created = page.waitForResponse(response => new URL(response.url()).pathname === '/api/trainings/random' && response.request().method() === 'POST')
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    const creation = await created
    expect(creation.status()).toBe(201)
    expect(creation.request().postDataJSON()).toMatchObject({ dimension: 'random_time', code, window_months: 3 })
    expect(creation.request().postDataJSON().window_bars).toBeUndefined()
    await waitTrainingInteractive(page)

    const active = await (await page.request.get('/api/trainings/active')).json() as {
      training: {
        id: number
        tier: string
        random: { dimension: string; hideStock: boolean; hideTime: boolean }
        range: { mode: string; barCount: number; startDate: string; endDate: string }
      }
    }
    expect(active.training.random).toEqual({ dimension: 'random_time', hideStock: false, hideTime: true, remainingBars: expect.any(Number) })
    // 录制契约冻结：随机训练 tier 恒 RANGE 哨兵（档位口径进 range.notes）
    expect(active.training.tier).toBe('RANGE')
    expect(active.training.range.mode).toBe('random')
    // 独立 oracle：三个自然月内的实际原始日线，停牌/缺口不能套固定根数容差。
    // 只读本 run 的数据库取得随机起点；不用被测解析器、选窗器或偏移日期计算月跨度。
    const run = runtime()
    expect(run.tdxRoot).toBeTruthy()
    const database = new DatabaseSync(run.databasePath, { readOnly: true })
    let stored: { market: string; code: string; range_start: string; range_end: string; random_time_offset_days: number }
    try {
      stored = database.prepare('SELECT market, code, range_start, range_end, random_time_offset_days FROM trainings WHERE id = ?')
        .get(active.training.id) as typeof stored
    } finally { database.close() }
    expect(stored.code).toBe(code)
    const raw = await readFile(join(run.tdxRoot!, 'vipdoc', stored.market, 'lday', `${stored.market}${code}.day`))
    expect(raw.length % 32).toBe(0)
    const dates: string[] = []
    for (let offset = 0; offset < raw.length; offset += 32) {
      const day = String(raw.readUInt32LE(offset))
      dates.push(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`)
    }
    const end = new Date(`${stored.range_start}T00:00:00Z`)
    const startDay = end.getUTCDate()
    end.setUTCDate(1)
    end.setUTCMonth(end.getUTCMonth() + 3)
    const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()
    end.setUTCDate(Math.min(startDay, lastDay))
    const calendarEnd = isoDay(end)
    const expectedDates = dates.filter(day => day >= stored.range_start && day <= calendarEnd)
    expect(dates.indexOf(stored.range_start)).toBeGreaterThanOrEqual(200)
    expect(calendarEnd <= dates[dates.length - 1], '三个自然月完整落在原始数据内').toBe(true)
    expect(expectedDates.length).toBeGreaterThanOrEqual(2)
    expect(stored.range_end).toBe(expectedDates[expectedDates.length - 1])
    expect(active.training.range.barCount).toBe(expectedDates.length)
    expect(stored.random_time_offset_days).not.toBe(0)
    const masked = (day: string) => isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + stored.random_time_offset_days * 86_400_000))
    expect(active.training.range.startDate).toBe(masked(expectedDates[0]))
    expect(active.training.range.endDate).toBe(masked(expectedDates[expectedDates.length - 1]))
    await testInfo.attach('three-calendar-months-oracle', {
      body: JSON.stringify({ code, realStart: stored.range_start, calendarEnd, expectedDates, actualCount: active.training.range.barCount }),
      contentType: 'application/json',
    })
  })

  // RF2-01 真实创建：random_stock 档位网格与经典同文案（五档＋自定义范围，无自定义根数档），
  // 默认 3个月真实创建成功（窗口＝最近 3 个自然月，股票由服务器随机并隐藏）；
  // RF3-01 档位下起始日输入在场（照搬经典），改起始日后真实创建＝起始日起 3 自然月窗口
  test('random stock period grid: tier options mirror classic and real creation with 3M succeeds', async ({ page }) => {
    const liquid = (await searchRealStocks(page, '600519'))[0]
    expect(liquid?.lastDate, '真实目录应给出 600519 的 lastDate').toBeTruthy()

    await openLauncher(page)
    await switchToRandomMode(page)

    // 默认维度＝随机股票：档位网格与经典训练周期同文案（五档＋自定义范围）；根数输入退场
    for (const label of ['1个月', '3个月', '6个月', '1年', '2年', '自定义范围']) {
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible()
    }
    await expect(page.getByRole('button', { name: '自定义根数', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '3个月', exact: true })).toHaveClass(/selected/)
    await expect(page.getByLabel('训练窗口长度（交易日）')).toHaveCount(0)
    // RF3-01 起始日输入在场（单输入，非自定义范围起止对），默认＝锚点回退 3 自然月
    const stockStart = page.locator('input[type="date"]')
    await expect(stockStart).toHaveCount(1)
    await expect(stockStart).toHaveValue('2026-06-24')

    // 改起始日（真实数据窗内、距数据末日约 6.5 自然月 → 3 自然月窗完整落在数据内）后创建
    const userStart = minusDays(liquid.lastDate as string, 200)
    await stockStart.fill(userStart)
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await confirmRandomCandidate(page)
    await waitTrainingInteractive(page)

    const active = await (await page.request.get('/api/trainings/active')).json() as {
      training: {
        tier: string
        startDate: string
        random: { dimension: string; hideStock: boolean; hideTime: boolean }
        range: { mode: string; barCount: number }
      }
    }
    expect(active.training.random).toEqual({ dimension: 'random_stock', hideStock: true, hideTime: false, remainingBars: expect.any(Number) })
    // 录制契约冻结：随机训练 tier 恒 RANGE 哨兵（档位口径进 range.notes）
    expect(active.training.tier).toBe('RANGE')
    expect(active.training.range.mode).toBe('random')
    // 服务端把起始日对齐到前方最近交易日（≤ 用户输入，且不在数据边缘）
    expect(new Date(active.training.startDate).getTime()).toBeLessThanOrEqual(Date.parse(`${userStart}T00:00:00Z`))
    expect(new Date(active.training.startDate).getTime()).toBeGreaterThanOrEqual(Date.parse(`${userStart}T00:00:00Z`) - 10 * 86_400_000)
    // 用户起始日起 3 个自然月 ≈ 40–70 个交易日（真实数据容差口径，同 random_time 档位）
    expect(active.training.range.barCount).toBeGreaterThanOrEqual(40)
    expect(active.training.range.barCount).toBeLessThanOrEqual(70)
  })

  // RF-05 星号遮蔽（RAND-UI-MASK-STARS）：隐藏股票＝密码输入式 * 号（非占位文字）＋徽标＋眼睛按钮；
  // random_stock 日期不隐藏（RANDOM-HIDE-TIME-REMAINING 维度联动），当前日期按服务端下发原样呈现
  test('masked session: hidden stock shows star-masked title and badge while dates render as served', async ({ page }) => {
    // 真实创建（random_stock：隐藏股票、日期真实）；窗口末缘取目录流动股 lastDate 前推 14 天，
    // 保证随机池中 lastDate ≥ end 的股票充足（不依赖冷启慢完成的数据状态扫描）
    const liquid = (await searchRealStocks(page, '600519'))[0]
    expect(liquid?.lastDate, '真实目录应给出 600519 的 lastDate').toBeTruthy()
    const windowEnd = minusDays(liquid.lastDate as string, 14)
    const windowStart = minusMonths(windowEnd, 3)

    await openLauncher(page)
    await switchToRandomMode(page)
    // RF2-01 起随机股票默认档位网格；本用例走旧起止日期口径，先切「自定义范围」档
    await page.getByRole('button', { name: '自定义范围', exact: true }).click()
    const dates = page.locator('input[type="date"]')
    await dates.nth(0).fill(windowStart)
    await dates.nth(1).fill(windowEnd)
    await page.getByRole('button', { name: '开始训练', exact: true }).click()

    await confirmRandomCandidate(page)
    await waitTrainingInteractive(page)
    // 遮蔽态：星号遮蔽标题（不含任何股票名/码）＋徽标＋眼睛按钮；旧占位文字退场
    await expect(page.locator('.workspace-title')).toHaveText('****** · ******')
    await expect(page.locator('.workspace-title')).not.toContainText('随机标的')
    await expect(page.locator('.random-mode-badge')).toBeVisible()
    await expect(page.getByRole('button', { name: '显示被隐藏的信息' })).toBeVisible()
    const active = await (await page.request.get('/api/trainings/active')).json() as {
      training: { code: string | null; name: string | null; currentDate: string | null; random: { dimension: string; hideStock: boolean; hideTime: boolean; remainingBars: number } }
    }
    expect(active.training.code).toBeNull()
    expect(active.training.name).toBeNull()
    expect(active.training.random).toEqual({ dimension: 'random_stock', hideStock: true, hideTime: false, remainingBars: expect.any(Number) })
    // random_stock 维度联动：日期不隐藏，当前日期真实呈现
    await expect(page.locator('.training-current-date strong')).toHaveText(active.training.currentDate ?? '')
    await expect(page.locator('.training-current-date')).toContainText('当前')
  })

  // RF-05 眼睛按钮＋确认揭示（RAND-UI-MASK-STARS / RANDOM-REVEAL-MIDRUN）：全随机会话；
  // 取消维持遮蔽；确认（spoiler 风险自担文案）后显示真实标的与真实日期；再点恢复遮蔽
  test('eye toggle: confirm reveals real stock and dates, cancel keeps mask, re-click restores', async ({ page }) => {
    await openLauncher(page)
    await switchToRandomMode(page)
    await page.getByRole('button', { name: DIMENSION_BUTTON.random_both }).click()
    await page.getByRole('button', { name: '自定义根数', exact: true }).click()
    await page.getByLabel('训练窗口长度（交易日）').fill('20')
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await confirmRandomCandidate(page)
    await waitTrainingInteractive(page)

    // 遮蔽态：标题星号＋日期区显示剩余根数（random_both 双隐藏）
    await expect(page.locator('.workspace-title')).toHaveText('****** · ******')
    await expect(page.locator('.training-current-date')).toContainText('剩余未推进')
    const active = await (await page.request.get('/api/trainings/active')).json() as {
      training: { id: number; random: { remainingBars: number } }
    }
    await expect(page.locator('.training-current-date strong')).toHaveText(String(active.training.random.remainingBars))

    // 取消路径：弹确认框（含剧透风险文案）→ 取消 → 维持遮蔽
    await page.getByRole('button', { name: '显示被隐藏的信息' }).click()
    const dialog = page.getByRole('dialog', { name: '显示随机训练隐藏信息' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('剧透风险')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dialog).not.toBeVisible()
    await expect(page.locator('.workspace-title')).toHaveText('****** · ******')

    // 确认路径：真实信息来自服务端 reveal 端点（oracle 不依赖具体随机结果）
    const revealed = await (await page.request.post(`/api/trainings/${active.training.id}/reveal`)).json() as {
      training: { code: string; name: string; currentDate: string | null; startDate: string }
    }
    await page.getByRole('button', { name: '显示被隐藏的信息' }).click()
    await dialog.getByRole('button', { name: '确认显示', exact: true }).click()
    await expect(page.locator('.workspace-title')).toHaveText(`${revealed.training.name} · ${revealed.training.code}`)
    await expect(page.locator('.training-current-date strong')).toHaveText(revealed.training.currentDate ?? revealed.training.startDate)

    // 再次点击恢复遮蔽（无需确认）
    await page.getByRole('button', { name: '恢复星号遮蔽' }).click()
    await expect(page.locator('.workspace-title')).toHaveText('****** · ******')
    await expect(page.locator('.training-current-date')).toContainText('剩余未推进')
  })

  // RF-05 随机训练录像（RANDOM-REPLAY-TAG）：结算保留录像 → 录像库条目带「随机模式」tag 与真实标的
  // → 回放头部带 tag、真实标的与真实区间（信息隐藏仅限随机训练运行中）
  test('random recording: library item and replay carry random tag with real stock info', async ({ page }) => {
    const search = await searchRealStocks(page, '600519')
    expect(search.length, '真实目录应能检索到 600519').toBeGreaterThan(0)
    const code = search[0].code

    await openLauncher(page)
    await switchToRandomMode(page)
    await page.getByRole('button', { name: DIMENSION_BUTTON.random_time }).click()
    await page.getByPlaceholder(CODE_INPUT).fill(code)
    await expect(page.locator('.suggestions button').first()).toBeVisible()
    await page.locator('.suggestions button').first().click()
    await expect(page.getByText(/已选：/)).toBeVisible()
    await page.getByRole('button', { name: '自定义根数', exact: true }).click()
    await page.getByLabel('训练窗口长度（交易日）').fill('20')

    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await waitTrainingInteractive(page)

    // 结算（默认保留录像），返回首页后进训练录像库
    await page.getByRole('button', { name: '提前结算', exact: true }).click()
    const settleDialog = page.getByRole('dialog', { name: '结束训练' })
    await expect(settleDialog).toBeVisible()
    await settleDialog.getByRole('button', { name: '确认结算', exact: true }).click()
    const results = page.getByRole('dialog', { name: '训练结算' })
    await expect(results).toBeVisible()
    await results.getByRole('button', { name: '完成，返回首页' }).click()
    await expect(results).not.toBeVisible()

    await page.getByRole('button', { name: '训练录像', exact: true }).click()
    const localItem = page.locator('[data-recording-source="local"] .recording-history-item').first()
    await expect(localItem.locator('.random-mode-badge')).toBeVisible({ timeout: 15_000 })
    await expect(localItem).toContainText(code)

    // 回放：头部带「随机模式」tag，真实标的进入标题摘要与账户摘要
    await localItem.click()
    await expect(page.getByRole('button', { name: '关闭回放', exact: true })).toBeVisible()
    await expect(page.locator('.replay-title .random-mode-badge')).toBeVisible()
    await expect(page.locator('.replay-meta')).toContainText(code)
    await expect(page.locator('.replay-account-title')).toContainText(code)
  })

  test('settle reveal: real stock and real date window surface after settlement', async ({ page }) => {
    // 真实创建（random_time：股票可见、日期隐藏）；结算后揭晓真实信息
    const search = await searchRealStocks(page, '600519')
    expect(search.length, '真实目录应能检索到 600519').toBeGreaterThan(0)
    const code = search[0].code

    await openLauncher(page)
    await switchToRandomMode(page)
    await page.getByRole('button', { name: DIMENSION_BUTTON.random_time }).click()
    await page.getByPlaceholder(CODE_INPUT).fill(code)
    await expect(page.locator('.suggestions button').first()).toBeVisible()
    await page.locator('.suggestions button').first().click()
    await expect(page.getByText(/已选：/)).toBeVisible()
    // RF-04：根数输入仅在「自定义根数」档显示；用短窗口加快结算
    await page.getByRole('button', { name: '自定义根数', exact: true }).click()
    await page.getByLabel('训练窗口长度（交易日）').fill('20')

    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await waitTrainingInteractive(page)

    // 运行中：真实名称·代码可见＋徽标（random_time 只隐藏时间）；日期不显示，以剩余根数替代
    await expect(page.locator('.workspace-title')).toHaveText(new RegExp(`· ${code}`))
    await expect(page.locator('.random-mode-badge')).toBeVisible()
    const running = await (await page.request.get('/api/trainings/active')).json() as {
      training: { id: number; startDate: string; currentDate: string; random: { dimension: string; hideStock: boolean; hideTime: boolean; remainingBars: number } }
    }
    expect(running.training.random).toEqual({ dimension: 'random_time', hideStock: false, hideTime: true, remainingBars: expect.any(Number) })
    await expect(page.locator('.training-current-date')).toContainText('剩余未推进')
    await expect(page.locator('.training-current-date strong')).toHaveText(String(running.training.random.remainingBars))
    // 偏移假日期不出现在头部呈现层（RANDOM-HIDE-TIME-REMAINING：日期字段不显示）
    await expect(page.locator('.training-current-date')).not.toContainText(running.training.currentDate ?? '')

    // 结算（显式确认弹窗，真实 settle）
    await page.getByRole('button', { name: '提前结算', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '结束训练' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: '确认结算', exact: true }).click()
    const results = page.getByRole('dialog', { name: '训练结算' })
    await expect(results).toBeVisible()

    // 揭晓：结束态响应为真实信息（random 字段消失、名称/代码非空、真实起始日≠运行中偏移起始日）
    const revealed = await (await page.request.get(`/api/trainings/${running.training.id}`)).json() as {
      training: { code: string; name: string; startDate: string; currentDate: string | null; settleDate: string | null; random?: unknown }
    }
    expect(revealed.training.code).toBe(code)
    expect(revealed.training.name.length).toBeGreaterThan(0)
    expect(revealed.training.random).toBeUndefined()
    expect(revealed.training.startDate).not.toBe(running.training.startDate)

    // 结算面板显示真实训练区间
    await expect(results.getByText('训练区间')).toBeVisible()
    await expect(results.locator('.settle-grid')).toContainText(revealed.training.startDate)

    // 留在图表：徽标退场、真实名称·代码顶上、真实当前日期顶上（结束＝揭晓）
    await results.getByRole('button', { name: '留在当前界面', exact: true }).click()
    await expect(results).not.toBeVisible()
    await expect(page.locator('.random-mode-badge')).toHaveCount(0)
    await expect(page.locator('.workspace-title')).toHaveText(new RegExp(`· ${code}`))
    await expect(page.locator('.training-current-date strong')).toHaveText(revealed.training.currentDate ?? '')
    // 眼睛按钮随 random 字段一起退场
    await expect(page.getByRole('button', { name: '显示被隐藏的信息' })).toHaveCount(0)
  })

  test('error mapping: 422 RANDOM_WINDOW_NOT_FIT and RANDOM_STOCK_UNIVERSE_EMPTY show friendly hints', async ({ page }) => {
    await openLauncher(page)
    await switchToRandomMode(page)
    await page.getByRole('button', { name: DIMENSION_BUTTON.random_time }).click()
    await selectMaotaiFromMock(page)

    let calls = 0
    await page.route('**/api/trainings/random', async route => {
      calls += 1
      if (calls === 1) {
        await route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: '该股票可用日线 150 根，无法在保留 200 根指标预热的前提下随机选取 250 根窗口', code: 'RANDOM_WINDOW_NOT_FIT' }) })
        return
      }
      await route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: '本地数据中没有满足窗口需求的股票', code: 'RANDOM_STOCK_UNIVERSE_EMPTY' }) })
    })

    // 窗口不拟合：人话提示；表单保留用户输入可修正重试
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await expect(page.getByText('该股票数据不足以容纳所选窗口，请缩短窗口或换股票')).toBeVisible()
    await expect(page.getByText(/已选：贵州茅台/)).toBeVisible()
    await expect(page.getByRole('button', { name: '开始训练', exact: true })).toBeEnabled()

    // 换全随机重试：池空文案
    await page.getByRole('button', { name: DIMENSION_BUTTON.random_both }).click()
    await page.getByRole('button', { name: '开始训练', exact: true }).click()
    await expect(page.getByText('本地数据中没有满足窗口的股票，请缩短窗口或更新数据')).toBeVisible()
  })

  test('classic panel spot check: tier grid and stock picker intact with tabs present', async ({ page }) => {
    await openLauncher(page)
    // 标签在场且经典默认；经典行为抽查：周期点击从锚点（mock sourceMaxDate 2026-09-24）回退起始日
    await expect(page.getByRole('tab', { name: '经典模式' })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('button', { name: '2年', exact: true }).click()
    await expect(page.locator('input[type="date"]')).toHaveValue('2024-09-24')
    await page.getByRole('button', { name: '1个月', exact: true }).click()
    await expect(page.locator('input[type="date"]')).toHaveValue('2026-08-24')

    // 股票选择器照常可用（mock 检索）
    await page.route('**/api/stocks**', route => route.fulfill({ json: { items: [MAOTAI], total: 1 } }))
    await page.getByPlaceholder(CODE_INPUT).fill('600519')
    await expect(page.locator('.suggestions button').first()).toBeVisible()
  })
})

for (const [theme, width, height] of [['dark', 1440, 900], ['light', 840, 700]] as const) {
  test(`候选只显示起点前日线，重抽一轮后确认，零成交不进历史 · ${theme}`, async ({ page }) => {
    test.setTimeout(90000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setViewportSize({ width, height })
    await page.addInitScript(value => localStorage.setItem('trainer_theme', value), theme)
    await openLauncher(page)
    // Journey 冻结样本只有两只 A 股，关闭冷却以隔离之前用例的成交。
    const url = '/api/settings/training'
    const { feesEnabled, tPlusOne, initialCash, adjustMode, commissionRate, minimumCommission, stampDutyRate, randomCooldownSessions } = await (await page.request.get(url)).json()
    const defaults = { feesEnabled, tPlusOne, initialCash, adjustMode, commissionRate, minimumCommission, stampDutyRate }
    expect((await page.request.put(url, { data: { ...defaults, randomCooldownSessions: 0 } })).ok()).toBe(true)
    try {
      await switchToRandomMode(page)
      await page.getByRole('button', { name: '全随机', exact: true }).click()
      const before = (await (await page.request.get('/api/trainings/history')).json()).total
      const requests: string[] = []
      page.on('request', req => requests.push(new URL(req.url()).pathname))
      const panel = page.getByTestId('random-candidate')
      const chart = page.getByTestId('candidate-chart')
      let lastDates: string[] = []
      const draw = async (first: boolean) => {
        const response = page.waitForResponse(first ? '**/api/trainings/random' : '**/api/trainings/random/*/reroll')
        const preview = page.waitForResponse('**/api/trainings/random/*/bars')
        await page.getByRole('button', { name: first ? '开始训练' : '重新随机', exact: true }).click()
        const { pending } = await (await response).json()
        expect(pending).toMatchObject({ dimension: 'random_both', tierLabel: '3个月' })
        const { bars } = await (await preview).json()
        const dates: string[] = bars.map((bar: { date: string }) => bar.date)
        lastDates = dates
        expect(dates.length).toBeGreaterThanOrEqual(200)
        expect(dates.every((date, i) => i === 0 || date > dates[i - 1]!)).toBe(true)
        await expect(chart.locator('.chart-host canvas').first()).toBeVisible()
        await expect.poll(() => page.evaluate(() => (window as any).__trainerChart?.bars().map((b: { date: string }) => b.date))).toEqual(dates)
        await expect(chart.locator('.chart-quote-date')).toContainText(dates.at(-1)!)
        await expect(page.locator('.topbar')).not.toContainText(/\d{4}-\d{2}-\d{2}/)
        const axisDates = await page.evaluate(() => ((window as any).__trainerChart.xAxisLabels() as string[])
          .map(label => label.slice(0, 10)).filter(day => /^\d{4}-\d{2}-\d{2}$/.test(day)))
        expect(axisDates.length).toBeGreaterThan(0)
        for (const label of [pending.marketLabel, pending.boardLabel, pending.tierLabel]) {
          await expect(panel).toContainText(label)
        }
        await expect(panel.locator('h1')).toHaveText('')
        await expect(panel).not.toContainText('已隐藏')
        await expect(panel).not.toContainText(/\d{6}|贵州茅台|宁德时代/)
        await expect(panel.getByRole('button')).toHaveText(['开始训练', '重新随机'])
        await expect(page.locator('.training-topbar, .account-panel, .trade-action')).toHaveCount(0)
        await expect(page.locator('.workspace')).not.toContainText(/训练账户|权益|账户统计|下单|买入|卖出|推进|结算|放弃/)
        expect((await (await page.request.get('/api/trainings/active')).json()).training).toBeNull()
        return { pending, dates, bars }
      }
      const first = await draw(true)
      const second = await draw(false)
      expect(JSON.stringify(first.bars)).not.toBe(JSON.stringify(second.bars))
      const third = await draw(false)
      expect(third.pending.draftId).toBe(first.pending.draftId)
      await expect(panel.getByRole('status')).toContainText(/本轮.*放回/)
      expect(requests.filter(path => /^\/api\/trainings\/(?:\d+|active)(?:\/|$)/.test(path))).toEqual([])
      expect(await page.evaluate(() => document.body.classList.contains('dark'))).toBe(theme === 'dark')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: evidencePath(`random-candidate-${theme}.png`), animations: 'disabled' })
      await confirmRandomCandidate(page)
      await waitTrainingInteractive(page)
      const { training } = await (await page.request.get('/api/trainings/active')).json()
      expect(training).toMatchObject({ code: null, name: null, random: { hideStock: true, hideTime: true } })
      await settleThroughConfirmation(page)
      const after = await (await page.request.get('/api/trainings/history')).json()
      expect(after.total).toBe(before)
      expect(after.items.map((item: { id: number }) => item.id)).not.toContain(training.id)
      const revealed = (await (await page.request.get(`/api/trainings/${training.id}`)).json()).training
      expect(revealed.code).not.toBeNull()
      expect(lastDates.every(date => date < revealed.startDate)).toBe(true)
      expect(errors).toEqual([])
    } finally {
      expect((await page.request.put(url, { data: { ...defaults, randomCooldownSessions } })).ok()).toBe(true)
    }
  })
}

test('候选重抽时禁用两种操作，错误不会误确认旧画面，恢复后才允许确认', async ({ page }) => {
  await openLauncher(page)
  await switchToRandomMode(page)
  await mockDraftBars(page)
  const { pending } = mockCandidate({ dimension: 'random_stock' })
  await page.route('**/api/trainings/random', route => route.fulfill({ status: 201, json: {
    pending: { ...pending, notices: ['候选股票均在冷却中，已放回最早的一只。'] },
  } }))
  let resume!: () => void
  const gate = new Promise<void>(resolve => { resume = resolve })
  let attempt = 0
  await page.route('**/api/trainings/random/*/reroll', async route => {
    if (attempt++ === 0) {
      await gate
      await route.fulfill({ status: 409, json: { error: '候选行情已变化，请重新随机' } })
    } else {
      await route.fulfill({ json: { pending: { ...pending, notices: ['候选已更换'] } } })
    }
  })
  await page.route('**/api/trainings/random/*/confirm', route =>
    route.fulfill({ status: 409, json: { error: '已有进行中的训练', code: 'TRAINING_ACTIVE' } }))
  await page.getByRole('button', { name: '开始训练', exact: true }).click()
  const panel = page.getByTestId('random-candidate')
  await expect(panel.getByRole('status')).toContainText('冷却')
  const start = panel.getByRole('button', { name: '开始训练', exact: true })
  const reroll = panel.getByRole('button', { name: '重新随机', exact: true })
  await reroll.click()
  try {
    await expect(start).toBeDisabled()
    await expect(reroll).toBeDisabled()
  } finally { resume() }
  await expect(panel.getByRole('alert')).toContainText('行情已变化')
  await expect(start).toBeDisabled()
  await reroll.click()
  await expect(panel.getByRole('status')).toContainText('候选已更换')
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await start.click()
  await expect(panel.getByRole('alert')).toContainText('已有进行中的训练')
  await expect(page.locator('.training-topbar')).toHaveCount(0)
})
