import { test, expect } from '@playwright/test'

test('Expired ERP session replaces stale CEO screen and preserves report filters', async ({ page, context, baseURL }) => {
  if (new URL(baseURL!).port !== '4197') throw Error('Isolated QA only')
  await page.goto('/crm/reports?report_source=sheet&from=2026-10-01&to=2026-10-31')
  const login = async () => {
    await page.getByLabel('Tài khoản', { exact: true }).fill('ceo.demo')
    await page.getByLabel('Mật khẩu', { exact: true }).fill(process.env.E2E_DEMO_PASSWORD!)
    await page.getByRole('button', { name: 'Đăng nhập MRERP', exact: true }).click()
  }
  await login()
  if (await page.locator('#report-data-panel').isHidden()) await page.getByRole('button', { name: 'Dữ liệu', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Nhập số liệu Sheet', exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Team', exact: true }).selectOption({ label: 'Alpha' })
  await expect(page.locator('.ads-ledger')).toBeVisible()
  await context.clearCookies()
  await page.getByRole('combobox', { name: 'Nguồn báo cáo', exact: true }).selectOption('facebook_sheet')
  await expect(page.getByRole('button', { name: 'Đăng nhập MRERP', exact: true })).toBeVisible()
  await expect(page).toHaveURL(/report_source=facebook_sheet/)
  await login()
  if (await page.locator('#report-data-panel').isHidden()) await page.getByRole('button', { name: 'Dữ liệu', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Nhập số liệu Sheet', exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Nguồn báo cáo', exact: true })).toHaveValue('facebook_sheet')
})
