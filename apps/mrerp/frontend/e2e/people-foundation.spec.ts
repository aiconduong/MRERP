import { expect, test } from '@playwright/test'
import { pickOption } from './helpers/dropdown'

test('HR tạo hồ sơ và gán Team, Leader chuyển lên Chính thức', async ({ page }) => {
  const demoPassword = process.env.E2E_DEMO_PASSWORD ?? 'Playwright-Only-1234!'
  const employeeCode = `MRE${Date.now()}`

  await page.goto('/')
  await page.getByLabel('Tài khoản').fill('hr.demo')
  await page.getByLabel('Mật khẩu', { exact: true }).fill(demoPassword)
  await page.getByRole('button', { name: 'Đăng nhập MRERP' }).click()
  await page.getByRole('button', { name: 'Nhân sự', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Nhân sự' })).toBeVisible()

  await page.getByRole('button', { name: /Thêm nhân sự/ }).click()
  await page.getByLabel('Mã nhân sự').fill(employeeCode)
  await page.getByRole('checkbox').uncheck()
  await page.getByRole('button', { name: 'Tạo Employee' }).click()

  const drawer = page.getByLabel('Hồ sơ nhân sự')
  await expect(drawer.getByText(employeeCode)).toBeVisible()
  await drawer.getByLabel('Họ và tên').fill('Vũ Hoài An')
  await drawer.getByRole('button', { name: 'Lưu hồ sơ chi tiết' }).click()
  await expect(drawer.getByRole('heading', { name: 'Vũ Hoài An' })).toBeVisible()
  // ADR-0084: a Leader sees only the Teams they lead, so HR gives the new profile its Team first.
  await pickOption(page, drawer.getByLabel('Team hiện tại'), 'Alpha')
  await drawer.getByRole('button', { name: 'Cập nhật Team' }).click()
  await expect(drawer.getByText('Alpha', { exact: true }).first()).toBeVisible()
  await drawer.getByRole('button', { name: 'Đóng hồ sơ' }).click()

  await page.getByLabel('Xem theo vai trò debug').selectOption('leader.demo')
  await expect(page.getByRole('button', { name: 'Tài khoản của Lê Quốc Huy' })).toBeVisible()
  await page.getByRole('button', { name: 'Nhân sự', exact: true }).click()
  await page.getByLabel('Tìm nhân sự').fill(employeeCode)
  await page.getByRole('button', { name: new RegExp(employeeCode) }).click()

  await drawer.getByLabel('Ghi chú xác nhận chính thức').fill('Đạt yêu cầu E2E')
  await drawer.getByRole('button', { name: /Chuyển lên Chính thức/ }).click()
  await expect(drawer.getByText('Chính thức', { exact: true })).toBeVisible()

  await page.reload()
  await page.getByRole('button', { name: 'Nhân sự', exact: true }).click()
  await page.getByLabel('Tìm nhân sự').fill(employeeCode)
  await page.getByRole('button', { name: new RegExp(employeeCode) }).click()
  await expect(drawer.getByText('Chính thức', { exact: true })).toBeVisible()
})
