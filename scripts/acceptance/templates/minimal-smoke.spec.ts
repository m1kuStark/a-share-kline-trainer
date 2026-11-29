import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

/**
 * 最小验收门禁模板：只证明“这一分支能独立构建、用独立数据库/冻结样本启动、页面能挂载”，
 * 不 1:1 复刻用户操作。需要业务断言时用 gate.ts --spec 指向仓库内既有 spec。
 */
test('最小验收冒烟：独立运行健康且应用可挂载', async ({ page }) => {
  test.setTimeout(90_000)
  const manifestPath = process.env.TRAINER_RUN_MANIFEST
  if (!manifestPath) throw new Error('缺少 TRAINER_RUN_MANIFEST：必须由 scripts/acceptance/gate.ts 启动')

  const run = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    schemaVersion: number
    runId: string
    runDir: string
    baseURL: string
    artifactsDir: string
    databasePath: string
  }
  expect(run.schemaVersion).toBe(1)
  expect(run.runId).toMatch(/^run-[0-9a-f-]{36}$/)
  expect(resolve(run.databasePath)).toBe(resolve(run.runDir, 'trainer.sqlite'))

  const healthResponse = await page.request.get(run.baseURL + '/api/health')
  expect(healthResponse.ok()).toBe(true)
  expect(await healthResponse.json()).toMatchObject({ status: 'ok', runId: run.runId })

  const dataResponse = await page.request.get(run.baseURL + '/api/settings/data-dir')
  expect(dataResponse.ok()).toBe(true)
  const dataDir = await dataResponse.json() as { effectiveDir: string; databaseFile: string }
  expect(resolve(dataDir.effectiveDir)).toBe(resolve(run.runDir))
  expect(dataDir.databaseFile).toBe('trainer.sqlite')

  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error instanceof Error ? error.message : String(error)))

  await page.goto(run.baseURL)
  await expect(page.locator('#app')).toBeVisible()
  await expect(page.locator('#app')).not.toBeEmpty()

  await page.screenshot({ path: join(run.artifactsDir, 'gate-smoke.png'), fullPage: true })
  expect(pageErrors).toEqual([])
})
