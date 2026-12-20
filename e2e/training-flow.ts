import { expect, type APIResponse, type Page } from '@playwright/test'

/** 侧栏在训练中就可见；首页标题才表示放弃流程已走完，可以刷新。 */
export async function waitForAbandonHome(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: '创建训练', exact: true })).toBeVisible()
}

/** 服务器抽股的夹具必须消费真实草稿；确认前没有训练 id。 */
export async function confirmRandomRequest(page: Page, response: APIResponse) {
  expect(response.status()).toBe(201)
  const result = await response.json()
  expect(result).not.toHaveProperty('training')
  expect(result.pending.draftId).toBeTruthy()
  const confirmed = await page.request.post(`/api/trainings/random/${result.pending.draftId}/confirm`)
  expect(confirmed.status()).toBe(201)
  return (await confirmed.json()).training
}

export async function confirmRandomCandidate(page: Page): Promise<void> {
  const panel = page.getByTestId('random-candidate')
  await expect(panel).toBeVisible()
  const confirm = panel.getByRole('button', { name: '开始训练', exact: true })
  await expect(confirm).toBeEnabled()
  const created = page.waitForResponse('**/api/trainings/random/*/confirm')
  await confirm.click()
  expect((await created).status()).toBe(201)
  await expect(page.locator('.training-topbar')).toBeVisible({ timeout: 30_000 })
}

/** Follow the same explicit choice as a user when local-data freshness is unknown. */
export async function startTrainingFromForm(page: Page): Promise<void> {
  const created = page.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/trainings', { timeout: 30_000 })
  await page.getByRole('button', { name: '开始训练', exact: true }).click()
  const guard = page.getByRole('dialog', { name: '建议先更新日线数据' })
  const training = page.locator('.training-topbar')
  await expect(guard.or(training)).toBeVisible({ timeout: 30_000 })
  if (await guard.isVisible()) {
    await guard.getByRole('button', { name: '仍要开始训练', exact: true }).click()
  }
  expect((await created).status()).toBe(201)
  await expect(training).toBeVisible({ timeout: 30_000 })
}

/**
 * 结束训练走显式确认弹窗（2026-09-19 返修合同行为3）：断言「结束训练」弹窗、
 * 「保留到本机训练历史」默认勾选，真实点击「确认结算」一次后出现结算结果面板，
 * 再真实点击出口按钮。禁止 auto accept 处理器或隐藏旁路。
 */
export async function settleThroughConfirmation(page: Page, after: 'home' | 'chart' = 'home'): Promise<void> {
  await page.getByRole('button', { name: '提前结算', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '结束训练' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('checkbox', { name: '保留到本机训练历史' })).toBeChecked()
  const confirm = dialog.getByRole('button', { name: '确认结算', exact: true })
  await expect(confirm).toBeEnabled()
  await confirm.click()
  const results = page.getByRole('dialog', { name: '训练结算' })
  await expect(results).toBeVisible()
  await expect(results.getByRole('checkbox', { name: '保留到本机训练历史' })).toBeChecked()
  // E2E-SPEC-SYNC-01 B-3/B-5：结算面板出口按钮自 a71139a（v1.1.1 反馈轮）起为「留在当前界面」
  await results.getByRole('button', { name: after === 'home' ? '完成，返回首页' : '留在当前界面', exact: true }).click()
  await expect(results).not.toBeVisible()
}

/**
 * 自然到期结算不经「提前结算」入口：结算结果面板自动出现，同样默认保留勾选。
 * 断言面板与勾选后由调用方继续（导出本场录制/完成，返回首页）。
 */
export async function expectSettledResultsDialog(page: Page): Promise<void> {
  const results = page.getByRole('dialog', { name: '训练结算' })
  await expect(results).toBeVisible()
  await expect(results.getByRole('checkbox', { name: '保留到本机训练历史' })).toBeChecked()
}

/** 常用绘图直接点默认竖条；只有完整面板提供吸附、多选和自定义。 */
export function commonDrawingToolbar(page: Page) {
  return page.getByRole('toolbar', { name: '划线工具条（常用工具）', exact: true })
}

export async function openDrawingPanel(page: Page): Promise<void> {
  const panel = page.locator('.draw-toolbar')
  if (!await panel.isVisible()) {
    await commonDrawingToolbar(page).getByRole('button', { name: '展开全部划线工具', exact: true }).click()
  }
  await expect(panel).toBeVisible()
}

type BuiltinPane = 'VOL' | 'MACD' | 'KDJ'
const paneLabel = (name: BuiltinPane) => name === 'VOL' ? '成交量 VOL' : name

export function builtinPaneButton(page: Page, slot: number, name: BuiltinPane) {
  return page.getByRole('button', { name: `切换副图 ${slot}指标，当前 ${paneLabel(name)}`, exact: true })
}

export async function removeBuiltinSubPane(page: Page, slot: number, name: BuiltinPane): Promise<void> {
  const button = builtinPaneButton(page, slot, name)
  await button.click()
  const menu = page.getByRole('menu', { name: `副图 ${slot}指标`, exact: true })
  await expect(menu).toBeVisible()
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await expect(menu.getByRole('menuitemradio', { name: paneLabel(name), exact: true })).toHaveAttribute('aria-checked', 'true')
  await menu.getByRole('menuitemradio', { name: '留空', exact: true }).click()
  await expect(button).toHaveCount(0)
}

export async function addBuiltinSubPane(page: Page, name: BuiltinPane): Promise<void> {
  await page.getByRole('button', { name: '添加副图', exact: true }).click()
  const menu = page.getByRole('menu', { name: '添加副图', exact: true })
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitemradio', { name: paneLabel(name), exact: true }).click()
}

/** A fresh success notification must follow this save, not an earlier PUT or a drawing save. */
export function trainingSettingsSaved(page: Page) {
  return page.locator('.toast-viewport').getByText('已保存：新默认将应用于之后新建的训练，当前训练不受影响', { exact: true })
}

export async function saveTrainingSettings(page: Page, submit: () => Promise<unknown>): Promise<void> {
  const notice = trainingSettingsSaved(page)
  await expect(notice).toHaveCount(0)
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/settings/training'),
    submit(),
  ])
  expect(response.ok()).toBe(true)
  await expect(notice).toBeVisible()
}

/** 不能等成功提示自行消失后才断言。提交前开始观察，直到错误已经呈现。 */
export async function expectRejectedSettings(page: Page, submitAndCheckError: () => Promise<void>): Promise<void> {
  await expect(trainingSettingsSaved(page)).toHaveCount(0)
  const log = await page.locator('.toast-viewport').evaluateHandle(root => {
    const successes: string[] = []
    const observer = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue
        const toast = node.matches('.toast-success') ? node : node.querySelector('.toast-success')
        if (toast) successes.push(toast.textContent ?? '')
      }
    })
    observer.observe(root, { childList: true, subtree: true })
    return { observer, successes }
  })
  try {
    await submitAndCheckError()
    const successes = await log.evaluate(async state => {
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      return state.successes
    })
    expect(successes, '拒绝保存时不能出现成功提示，即便提示随后消失').toEqual([])
    expect(await trainingSettingsSaved(page).count()).toBe(0)
  } finally {
    await log.evaluate(state => state.observer.disconnect())
    await log.dispose()
  }
}
