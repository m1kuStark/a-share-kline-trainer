import { test, expect, type Page } from '@playwright/test'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runtime } from './runtime'

// DATA-HISTORY-BINDING 浏览器验收（由 root 串行执行；本文件只准备，不与其他分支并行跑）。
// 真实页面断言的用户可见事实：
//   1. 新建训练的行情按创建时快照读取，页面无告警横幅；
//   2. 快照缺失时页面展示「创建时的历史行情快照缺失」与持久事实，推进按钮被禁用，接口带 409/code/facts；
//   3. 改造前旧局展示「创建版本不可证」，不补绑当前行情，历史读取仍可用。
// 数据操纵只作用于本 run 的独立库（run.databasePath 与同目录 history-versions），
// 不触碰个人库；接口断言只作旁证，页面可见事实才是验收对象。

const START_DATE = '2026-09-01'

async function cleanActive(page: Page): Promise<void> {
  const active = (await (await page.request.get('/api/trainings/active')).json()).training
  if (active) await page.request.post(`/api/trainings/${active.id}/abandon`)
}

async function createTraining(page: Page): Promise<{ id: number; snapshotId: string }> {
  const response = await page.request.post('/api/trainings', {
    data: { code: '600519', tier: '1M', start_date: START_DATE, initial_cash: 1_000_000 },
  })
  expect(response.status()).toBe(201)
  const body = await response.json() as {
    training: { id: number; snapshot?: { state?: string; id?: string; creationVerification?: string } }
  }
  expect(body.training.snapshot?.creationVerification).toBe('snapshot')
  expect(body.training.snapshot?.state).toBe('ok')
  expect(body.training.snapshot?.id).toMatch(/^[0-9a-f]{64}$/)
  return { id: body.training.id, snapshotId: body.training.snapshot!.id! }
}

function snapshotIdOfTraining(trainingId: number): string | null {
  const run = runtime()
  const database = new DatabaseSync(run.databasePath, { readOnly: true })
  try {
    const row = database.prepare('SELECT snapshot_id FROM trainings WHERE id = ?').get(trainingId) as { snapshot_id: string | null } | undefined
    return row?.snapshot_id ?? null
  } finally {
    database.close()
  }
}

function clearSnapshotId(trainingId: number): void {
  const run = runtime()
  const database = new DatabaseSync(run.databasePath)
  try {
    database.exec('PRAGMA busy_timeout = 5000')
    database.prepare('UPDATE trainings SET snapshot_id = NULL WHERE id = ?').run(trainingId)
  } finally {
    database.close()
  }
}

function deleteSnapshotRow(snapshotId: string): void {
  const run = runtime()
  const sidecar = join(dirname(run.databasePath), 'history-versions', 'history.sqlite')
  const database = new DatabaseSync(sidecar)
  try {
    database.exec('PRAGMA busy_timeout = 5000')
    database.prepare('DELETE FROM training_snapshots WHERE id = ?').run(snapshotId)
  } finally {
    database.close()
  }
}

test.describe('历史行情快照绑定', () => {
  test.beforeEach(async ({ page }) => {
    await cleanActive(page)
  })

  test.afterEach(async ({ page }) => {
    await cleanActive(page)
  })

  test('创建时定格快照：页面直接读取，无缺版横幅', async ({ page }) => {
    const { id, snapshotId } = await createTraining(page)
    const meta = (await (await page.request.get(`/api/trainings/${id}`)).json()).training
    expect(meta.snapshot).toMatchObject({ creationVerification: 'snapshot', state: 'ok', id: snapshotId })
    expect(meta.snapshot.rows).toBeGreaterThan(0)
    expect(meta.snapshot.contentSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(snapshotIdOfTraining(id)).toBe(snapshotId)

    const bars = await page.request.get(`/api/trainings/${id}/bars?tf=1D`)
    expect(bars.status()).toBe(200)
    expect((await bars.json()).bars.length).toBeGreaterThan(0)

    await page.goto('/')
    await expect(page.locator('.training-topbar')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.snapshot-banner')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '推进下一日', exact: true })).toBeEnabled()
  })

  test('快照缺失：展示持久事实并阻断行情派生操作，不回落现势', async ({ page }) => {
    const { id, snapshotId } = await createTraining(page)
    deleteSnapshotRow(snapshotId)

    const meta = (await (await page.request.get(`/api/trainings/${id}`)).json()).training
    expect(meta.snapshot).toMatchObject({ creationVerification: 'snapshot', state: 'missing', id: snapshotId })
    expect(meta.snapshot.reason).toContain('侧车')

    const blocked = await page.request.get(`/api/trainings/${id}/bars?tf=1D`)
    expect(blocked.status()).toBe(409)
    const failure = await blocked.json() as { code?: string; facts?: { trainingId?: number; snapshotId?: string } }
    expect(failure.code).toBe('TRAINING_SNAPSHOT_MISSING')
    expect(failure.facts).toMatchObject({ trainingId: id, snapshotId })

    await page.goto('/')
    const banner = page.locator('.snapshot-banner.snapshot-blocked')
    await expect(banner).toBeVisible({ timeout: 30_000 })
    await expect(banner).toContainText('创建时的历史行情快照缺失')
    await expect(banner).toContainText(snapshotId)
    await expect(banner).toContainText('已阻断 K 线、推进、交易与条件单等行情派生操作')
    await expect(page.getByRole('button', { name: '推进下一日', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: '买入', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: '卖出', exact: true })).toBeDisabled()

    // 不自动延长/不顶替现势：推进接口同样带持久事实拒绝。
    const advance = await page.request.post(`/api/trainings/${id}/next`)
    expect(advance.status()).toBe(409)
    const advanceFailure = await advance.json() as { code?: string }
    expect(advanceFailure.code).toBe('TRAINING_SNAPSHOT_MISSING')
  })

  test('改造前旧局：标记创建版本不可证，保留历史读取且不补绑', async ({ page }) => {
    const { id } = await createTraining(page)
    clearSnapshotId(id)

    const meta = (await (await page.request.get(`/api/trainings/${id}`)).json()).training
    expect(meta.snapshot).toMatchObject({ creationVerification: 'unverifiable', state: 'legacy' })
    expect(meta.snapshot.reason).toContain('创建版本不可证')

    const bars = await page.request.get(`/api/trainings/${id}/bars?tf=1D`)
    expect(bars.status()).toBe(200)

    await page.goto('/')
    const banner = page.locator('.snapshot-banner')
    await expect(banner).toBeVisible({ timeout: 30_000 })
    await expect(banner).toContainText('创建版本不可证')
    await expect(banner).toContainText('不会补绑当前行情')
    await expect(page.getByRole('button', { name: '推进下一日', exact: true })).toBeEnabled()
    expect(snapshotIdOfTraining(id)).toBeNull()
  })
})
