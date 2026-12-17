import { expect, test, type Locator, type Page } from '@playwright/test'
import { openStudio } from './support/formula-studio'

const name = 'E2E_FORMULA_EDIT'
const source = 'A:PERIOD=5; B:VOL*100;'

async function cleanup(page: Page) {
  const { training } = await (await page.request.get('/api/trainings/active')).json()
  if (training) expect((await page.request.post(`/api/trainings/${training.id}/abandon`)).ok()).toBe(true)
  const { formulas } = await (await page.request.get('/api/formulas')).json()
  for (const formula of formulas) {
    if (!formula.builtin && formula.name === name) expect((await page.request.delete(`/api/formulas/${formula.id}`)).status()).toBe(204)
  }
}

test.beforeEach(({ page }) => cleanup(page))
test.afterEach(({ page }) => cleanup(page))

async function expectNoDialectUI(studio: Locator) {
  await expect(studio.getByText('口径', { exact: true })).toHaveCount(0)
  await expect(studio.getByLabel('口径')).toHaveCount(0)
  await expect(studio.locator('.dialect-check, .status-dialect')).toHaveCount(0)
  await expect(studio.getByText(/训练器原口径|通达信 A 股 v1|口径体检/)).toHaveCount(0)
}

test('工作台不显示方言选择或提示，新公式仍可校验和保存', async ({ page }) => {
  await page.goto('/')
  const studio = await openStudio(page)
  await studio.getByRole('button', { name: '+ 副图', exact: true }).click()
  await studio.getByLabel('公式名称', { exact: true }).fill(name)
  await studio.getByLabel('公式源码', { exact: true }).fill(source)
  await studio.getByRole('button', { name: '校验', exact: true }).click()
  await expect(studio.locator('.status-validation')).toHaveText('语法通过')
  await studio.getByRole('tab', { name: /^问题/ }).click()
  await expectNoDialectUI(studio)

  const created = page.waitForResponse(r => new URL(r.url()).pathname === '/api/formulas' && r.request().method() === 'POST')
  await studio.getByRole('button', { name: '保存', exact: true }).click()
  const response = await created
  expect(response.status()).toBe(201)
  expect(await response.json()).toMatchObject({ name, source, dialect: 'trainer-legacy', warnings: [] })
  await expect(studio.locator('.library-foot')).toContainText('已保存新公式')
  await expectNoDialectUI(studio)
})

test('只编辑说明时请求、保存结果和公式库都保留旧公式的方言', async ({ page }) => {
  const dialect = 'tdx-a-share-v1'
  const created = await page.request.post('/api/formulas', { data: { name, source, dialect, placement: 'sub' } })
  expect(created.status()).toBe(201)
  const { id } = await created.json()
  await page.goto('/')
  const studio = await openStudio(page)
  await studio.locator('.library-row').filter({ hasText: name }).click()
  await expect(studio.locator('.status-validation')).toHaveText('语法通过')
  await expectNoDialectUI(studio)
  await studio.getByRole('tab', { name: '说明与参数', exact: true }).click()
  const description = '修改说明，保留原来的公式'
  await studio.getByLabel('说明', { exact: true }).fill(description)
  const updated = page.waitForResponse(r => new URL(r.url()).pathname === `/api/formulas/${id}` && r.request().method() === 'PUT')
  await studio.getByRole('button', { name: '保存', exact: true }).click()
  const response = await updated
  expect(response.request().postDataJSON()).toMatchObject({ description, source, dialect })
  expect(response.status()).toBe(200)
  expect(await response.json()).toMatchObject({ id, description, source, dialect })
  await expect(studio.locator('.library-foot')).toContainText('已保存修改')
  const { formulas } = await (await page.request.get('/api/formulas')).json()
  expect(formulas).toContainEqual(expect.objectContaining({ id, description, source, dialect }))
})
